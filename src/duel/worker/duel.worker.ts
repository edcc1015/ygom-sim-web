/// <reference lib="webworker" />
// 决斗 Worker：在后台线程运行 OCGCore WASM（sync 构建）与全部决斗计算，主线程只接收快照与提示。
import createCore, { type OcgCoreSync } from 'ocgcore-wasm'
import { parseEngineCards, parseScriptsPack, type EngineCard, type ParsedScriptsPack } from '../../cards/binary'
import { EngineHost, type DuelInitConfig } from '../engine/host'
import { DuelLoop, type DecisionResult } from '../engine/loop'
import {
  deserializeConfig, type DecisionPayload, type EngineInitInfo, type EngineProgress,
  type WorkerEvent, type WorkerRequest, type WorkerResponse,
} from './protocol'

// 避免与 DOM lib 的 postMessage 签名冲突
const ctx = self as unknown as {
  postMessage(message: WorkerResponse | WorkerEvent, transfer?: Transferable[]): void
  onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null
}

let core: OcgCoreSync | null = null
let host: EngineHost | null = null
let loop: DuelLoop | null = null
let cardsByCode: Map<number, EngineCard> | null = null
let scripts: ParsedScriptsPack | null = null
let initPromise: Promise<EngineInitInfo> | null = null
let lastUrls: { wasm: string; cards: string; scripts: string } | null = null

function progress(phase: EngineProgress['phase'], ratio: number, label: string) {
  ctx.postMessage({ type: 'progress', progress: { phase, ratio, label } })
}

/** 部分静态服务器会对 .gz 文件自动附加 Content-Encoding 并在传输层解压，因此先按魔数判断是否已是解压后的脚本包 */
async function ensurePackBuffer(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const head = new Uint8Array(buf, 0, Math.min(4, buf.byteLength))
  if (head.length >= 4 && head[0] === 0x4f && head[1] === 0x43 && head[2] === 0x47 && head[3] === 0x53) return buf
  return await gunzip(buf)
}

async function gunzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  // 优先使用原生 DecompressionStream；不可用时退回到手动解析（仅 gzip，所有现代浏览器均支持前者）
  if (typeof DecompressionStream !== 'undefined') {
    const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))
    return await new Response(stream).arrayBuffer()
  }
  throw new Error('当前浏览器不支持 DecompressionStream，无法解压脚本包')
}

async function fetchBuffer(url: string, onRatio?: (loaded: number, total: number) => void): Promise<ArrayBuffer> {
  let res: Response
  try {
    res = await fetch(url)
  } catch (e) {
    throw new Error(`加载资源失败：${url}（${e instanceof Error ? e.message : String(e)}）`)
  }
  if (!res.ok) throw new Error(`加载资源失败：${url}（HTTP ${res.status}）`)
  const total = Number(res.headers.get('content-length') ?? 0)
  if (!res.body || !onRatio || !total) return await res.arrayBuffer()
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let loaded = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    loaded += value.byteLength
    onRatio(loaded, total)
  }
  const out = new Uint8Array(loaded)
  let off = 0
  for (const c of chunks) {
    out.set(c, off)
    off += c.byteLength
  }
  return out.buffer
}

function typeofUrl(url: string): string {
  try {
    return new URL(url, self.location.href).href
  } catch {
    return url
  }
}

async function step<T>(name: string, fn: () => Promise<T> | T): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    throw new Error(`[${name}] ${msg}${e instanceof Error && e.stack ? `\n${e.stack}` : ''}`)
  }
}

async function doInit(urls: { wasm: string; cards: string; scripts: string }): Promise<EngineInitInfo> {
  progress('wasm', 0.05, '加载决斗引擎（WASM）')
  const wasmBinary = await step('fetch-wasm', () => fetchBuffer(typeofUrl(urls.wasm)))
  dbg('wasm loaded', wasmBinary.byteLength)
  progress('cards', 0.2, '加载卡牌数据库')
  const cardsBuf = await step('fetch-cards', () => fetchBuffer(typeofUrl(urls.cards)))
  const cards = await step('parse-cards', () => parseEngineCards(cardsBuf))
  cardsByCode = new Map(cards.map((c) => [c.code, c]))
  progress('scripts', 0.4, '加载效果脚本包')
  const gz = await step('fetch-scripts', () => fetchBuffer(typeofUrl(urls.scripts), (loaded, total) => {
    progress('scripts', 0.4 + 0.4 * Math.min(1, loaded / total), `加载效果脚本包 ${(loaded / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB`)
  }))
  const packBuf = await step('gunzip', () => ensurePackBuffer(gz))
  scripts = await step('parse-pack', () => parseScriptsPack(packBuf))
  progress('core', 0.85, '初始化 OCGCore')
  core = await step('createCore', () => createCore({ sync: true, wasmBinary }))
  const [maj, min] = core.getVersion()
  host = new EngineHost({
    core,
    cards: { get: (code: number) => cardsByCode!.get(code) },
    scripts: { read: (name: string) => scripts!.read(name) },
  })
  progress('ready', 1, '引擎就绪')
  return { coreVersion: `${maj}.${min}`, cards: cards.length, scripts: scripts.count }
}

function dbg(...a: unknown[]) {
  // 仅在开发模式输出，便于排查 Worker 初始化问题
  if (import.meta.env.DEV) console.log('[duel.worker]', ...a)
  void a
}

function toPayload(d: DecisionResult): DecisionPayload {
  return {
    status: d.status, step: d.step, messages: d.messages, events: d.events, hintsRaw: d.hintsRaw,
    promptMessage: d.promptMessage, snapshot: d.snapshot, diagnostics: d.diagnostics, meta: d.meta, retried: d.retried,
  }
}

ctx.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data
  try {
    switch (req.type) {
      case 'init': {
        lastUrls = req.urls
        if (!initPromise) {
          // 失败后清空，允许用户再次点击「开始练习」重试初始化
          initPromise = doInit(req.urls).catch((e) => {
            initPromise = null
            throw e
          })
        }
        const info = await initPromise
        ctx.postMessage({ id: req.id, ok: true, type: 'init', info } satisfies WorkerResponse)
        break
      }
      case 'create': {
        // 初始化仍在进行（或上次失败后重试）时先等待/重新初始化，避免误报「引擎尚未初始化」
        if (!host) {
          if (initPromise) {
            try { await initPromise } catch { /* 继续尝试重新初始化 */ }
          }
          if (!host && lastUrls) {
            if (!initPromise) {
              initPromise = doInit(lastUrls).catch((e) => {
                initPromise = null
                throw e
              })
            }
            await initPromise
          }
        }
        if (!host) throw new Error('引擎尚未初始化')
        if (loop) {
          loop.session.destroy()
          loop = null
        }
        const config: DuelInitConfig = deserializeConfig(req.config)
        const session = host.createSession(config)
        loop = new DuelLoop(session)
        const decision = loop.advance()
        ctx.postMessage({ id: req.id, ok: true, type: 'decision', decision: toPayload(decision) } satisfies WorkerResponse)
        break
      }
      case 'respond': {
        if (!loop) throw new Error('没有进行中的决斗')
        loop.submit(req.response)
        const decision = loop.advance()
        ctx.postMessage({ id: req.id, ok: true, type: 'decision', decision: toPayload(decision) } satisfies WorkerResponse)
        break
      }
      case 'destroy': {
        if (loop) {
          loop.session.destroy()
          loop = null
        }
        const stats = host ? host.stats() : { coresCreated: 0, duelsCreated: 0, duelsDestroyed: 0, activeDuels: 0 }
        ctx.postMessage({ id: req.id, ok: true, type: 'destroyed', stats } satisfies WorkerResponse)
        break
      }
    }
  } catch (e) {
    ctx.postMessage({ id: req.id, ok: false, error: e instanceof Error ? `${e.message}\n${e.stack ?? ''}` : String(e) } satisfies WorkerResponse)
  }
}
