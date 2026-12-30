// 主线程侧的 Worker 客户端：把请求封装为带 id 的 Promise RPC。
// 移动端浏览器（尤其 iOS Safari）可能在内存紧张或页面切到后台时回收 Web Worker：
// Worker 被回收后再次 postMessage 会以全新的模块作用域重新启动，引擎状态（host/loop）全部丢失。
// 因此这里记录初始化状态并在 create 遇到「引擎尚未初始化」时自动重新初始化并重试一次；
// 对局中途丢失状态由 DuelController 依据历史响应重建重放（见 duel-controller.ts）。
import type { OcgResponse } from 'ocgcore-wasm'
import type { DuelInitConfig, HostStats } from '../engine/host'
import type { DuelEngineClient } from '../controller/engine-client'
import {
  serializeConfig, type DecisionPayload, type EngineInitInfo, type EngineProgress,
  type WorkerRequest, type WorkerResponse, type WorkerEvent,
} from './protocol'

export interface WorkerUrls {
  wasm: string
  cards: string
  scripts: string
}

type Pending = { resolve: (v: WorkerResponse) => void; reject: (e: Error) => void }

const ERR_NOT_INITIALIZED = /引擎尚未初始化/

export class WorkerDuelClient implements DuelEngineClient {
  private worker: Worker
  private nextId = 1
  private pending = new Map<number, Pending>()
  private progressCb: ((p: EngineProgress) => void) | null = null
  private urls: WorkerUrls
  /** Worker 发生未捕获错误后标记为失效，下次请求前重建 Worker */
  private dead = false
  private initInfo: EngineInitInfo | null = null

  constructor(urls: WorkerUrls) {
    this.urls = urls
    this.worker = this.spawn()
  }

  private spawn(): Worker {
    const worker = new Worker(new URL('./duel.worker.ts', import.meta.url), { type: 'module', name: 'duel-engine' })
    worker.onmessage = (ev: MessageEvent<WorkerResponse | WorkerEvent>) => {
      const data = ev.data
      if ('type' in data && data.type === 'progress') {
        if (import.meta.env.DEV) console.debug('[duel-worker]', data.progress.phase, data.progress.label)
        this.progressCb?.(data.progress)
        return
      }
      const resp = data as WorkerResponse
      const p = this.pending.get(resp.id)
      if (p) {
        this.pending.delete(resp.id)
        p.resolve(resp)
      }
    }
    worker.onerror = (ev) => {
      const err = new Error(`决斗 Worker 发生错误：${ev.message ?? '未知错误'}`)
      this.dead = true
      this.initInfo = null
      for (const p of this.pending.values()) p.reject(err)
      this.pending.clear()
    }
    worker.onmessageerror = () => {
      const err = new Error('决斗 Worker 消息解析失败')
      for (const p of this.pending.values()) p.reject(err)
      this.pending.clear()
    }
    return worker
  }

  private ensureAlive() {
    if (!this.dead) return
    try { this.worker.terminate() } catch { /* ignore */ }
    this.worker = this.spawn()
    this.dead = false
    this.initInfo = null
  }

  private call<T extends WorkerResponse>(req: WorkerRequest): Promise<T> {
    this.ensureAlive()
    return new Promise<T>((resolve, reject) => {
      this.pending.set(req.id, { resolve: (v) => (v.ok ? resolve(v as T) : reject(new Error(v.error))), reject })
      this.worker.postMessage(req)
    })
  }

  async init(onProgress?: (p: EngineProgress) => void): Promise<EngineInitInfo> {
    this.progressCb = onProgress ?? null
    const res = await this.call<Extract<WorkerResponse, { type: 'init' }>>({ id: this.nextId++, type: 'init', urls: this.urls })
    this.initInfo = res.info
    return res.info
  }

  async create(config: DuelInitConfig): Promise<DecisionPayload> {
    const serialized = serializeConfig(config)
    const send = () => this.call<Extract<WorkerResponse, { type: 'decision' }>>({ id: this.nextId++, type: 'create', config: serialized })
    let lastErr: unknown = null
    // 移动端（iOS 页面缓存恢复 / 后台内存回收）可能在初始化完成后回收 Worker，导致引擎状态丢失：
    // 遇到「引擎尚未初始化」时自动重新初始化并重试（最多 2 次重新初始化）
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return (await send()).decision
      } catch (e) {
        lastErr = e
        if (!(e instanceof Error) || !ERR_NOT_INITIALIZED.test(e.message)) throw e
        if (attempt === 2) break
        this.initInfo = null
        const cb = this.progressCb
        await this.init(cb ?? undefined)
      }
    }
    const firstLine = lastErr instanceof Error ? (lastErr.message.split('\n')[0] || lastErr.message) : String(lastErr)
    throw new Error(`决斗引擎后台线程被系统回收后重新初始化仍失败，请刷新页面后重试（${firstLine}）`)
  }

  async respond(response: OcgResponse): Promise<DecisionPayload> {
    const res = await this.call<Extract<WorkerResponse, { type: 'decision' }>>({ id: this.nextId++, type: 'respond', response })
    return res.decision
  }

  async destroy(): Promise<HostStats> {
    const res = await this.call<Extract<WorkerResponse, { type: 'destroyed' }>>({ id: this.nextId++, type: 'destroy' })
    return res.stats
  }

  /** 是否已完成过一次引擎初始化（用于诊断/测试） */
  get initialized(): boolean {
    return this.initInfo !== null && !this.dead
  }

  dispose(): void {
    try { this.worker.terminate() } catch { /* ignore */ }
    this.dead = true
    this.initInfo = null
    for (const p of this.pending.values()) p.reject(new Error('Worker 已终止'))
    this.pending.clear()
  }
}
