// WorkerDuelClient 容错：移动端系统回收 Web Worker 后（引擎状态丢失）自动重新初始化并重试。
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WorkerDuelClient } from '../../src/duel/worker/worker-client'
import type { DuelInitConfig } from '../../src/duel/engine/host'

interface FakeDecision {
  status: number
  step: number
  messages: unknown[]
  events: unknown[]
  hintsRaw: string[]
  promptMessage: { type: number; player: number } | null
  snapshot: Record<string, unknown>
  diagnostics: unknown[]
  meta: Record<string, unknown>
  retried: boolean
}

const DECISION: FakeDecision = {
  status: 1, step: 0, messages: [], events: [], hintsRaw: [],
  promptMessage: { type: 11, player: 0 }, snapshot: {}, diagnostics: [], meta: {}, retried: false,
}

class FakeWorker {
  static instances: FakeWorker[] = []
  onmessage: ((ev: { data: unknown }) => void) | null = null
  onerror: ((ev: { message?: string }) => void) | null = null
  onmessageerror: (() => void) | null = null
  terminated = false
  initialized = false
  loop = false
  initCount = 0
  createCount = 0
  respondCount = 0
  /** 模拟 Worker 被系统回收：下一次 create 时以全新作用域启动（引擎未初始化） */
  loseStateBeforeNextCreate = false
  url: unknown
  opts: unknown

  constructor(url: unknown, opts?: unknown) {
    this.url = url
    this.opts = opts
    FakeWorker.instances.push(this)
  }

  postMessage(req: { id: number; type: string; config?: unknown; response?: unknown }) {
    setTimeout(() => {
      if (this.terminated) return
      switch (req.type) {
        case 'init':
          this.initCount++
          setTimeout(() => {
            if (this.terminated) return
            this.initialized = true
            this.onmessage?.({ data: { id: req.id, ok: true, type: 'init', info: { coreVersion: '11.0', cards: 14794, scripts: 13785 } } })
          }, 1)
          break
        case 'create':
          this.createCount++
          if (this.loseStateBeforeNextCreate) {
            this.loseStateBeforeNextCreate = false
            this.initialized = false
            this.loop = false
          }
          if (!this.initialized) {
            this.onmessage?.({ data: { id: req.id, ok: false, error: '引擎尚未初始化\nError: at ctx.onmessage' } })
            break
          }
          this.loop = true
          this.onmessage?.({ data: { id: req.id, ok: true, type: 'decision', decision: DECISION } })
          break
        case 'respond':
          this.respondCount++
          if (!this.loop) {
            this.onmessage?.({ data: { id: req.id, ok: false, error: '没有进行中的决斗' } })
            break
          }
          this.onmessage?.({ data: { id: req.id, ok: true, type: 'decision', decision: { ...DECISION, step: 1 } } })
          break
        case 'destroy':
          this.loop = false
          this.onmessage?.({ data: { id: req.id, ok: true, type: 'destroyed', stats: { coresCreated: 0, duelsCreated: 0, duelsDestroyed: 0, activeDuels: 0 } } })
          break
      }
    }, 0)
  }

  terminate() { this.terminated = true }

  /** 模拟 Worker 内未捕获异常 */
  crash(message = 'boom') {
    this.initialized = false
    this.loop = false
    this.onerror?.({ message })
  }
}

const ORIGINAL_WORKER = (globalThis as { Worker?: unknown }).Worker
const CONFIG = {
  seedInput: 's', seed: [1n, 2n, 3n, 4n], flags: 0n,
  team: [{ startingLP: 8000, startingDrawCount: 5, drawCountPerTurn: 1 }, { startingLP: 8000, startingDrawCount: 5, drawCountPerTurn: 1 }],
  deck: [{ main: [], extra: [] }, { main: [], extra: [] }],
} as unknown as DuelInitConfig

beforeEach(() => {
  FakeWorker.instances = []
  ;(globalThis as { Worker?: unknown }).Worker = FakeWorker
})

afterEach(() => {
  ;(globalThis as { Worker?: unknown }).Worker = ORIGINAL_WORKER
})

describe('WorkerDuelClient 容错', () => {
  it('正常初始化后 create 直接成功，不重复初始化', async () => {
    const client = new WorkerDuelClient({ wasm: '/w.wasm', cards: '/c.bin', scripts: '/s.gz' })
    const info = await client.init()
    expect(info.cards).toBe(14794)
    const d = await client.create(CONFIG)
    expect(d.promptMessage).toEqual({ type: 11, player: 0 })
    const w = FakeWorker.instances[0]
    expect(w.initCount).toBe(1)
    expect(w.createCount).toBe(1)
    expect(client.initialized).toBe(true)
    expect(w.url).toBeInstanceOf(URL)
    client.dispose()
  })

  it('Worker 被系统回收丢失引擎状态（create 报「引擎尚未初始化」）→ 自动重新 init 并重试 create', async () => {
    const client = new WorkerDuelClient({ wasm: '/w.wasm', cards: '/c.bin', scripts: '/s.gz' })
    await client.init()
    const w = FakeWorker.instances[0]
    expect(w.initCount).toBe(1)
    w.loseStateBeforeNextCreate = true
    const d = await client.create(CONFIG)
    expect(d.promptMessage).toEqual({ type: 11, player: 0 })
    expect(w.initCount).toBe(2)
    expect(w.createCount).toBe(2)
    expect(w.initialized).toBe(true)
    client.dispose()
  })

  it('Worker 崩溃（onerror）→ 重建 Worker 并自动重新初始化后完成 create', async () => {
    const client = new WorkerDuelClient({ wasm: '/w.wasm', cards: '/c.bin', scripts: '/s.gz' })
    await client.init()
    const first = FakeWorker.instances[0]
    first.crash('out of memory')
    expect(client.initialized).toBe(false)
    const d = await client.create(CONFIG)
    expect(d.promptMessage).toEqual({ type: 11, player: 0 })
    expect(first.terminated).toBe(true)
    expect(FakeWorker.instances.length).toBe(2)
    const second = FakeWorker.instances[1]
    expect(second.initCount).toBe(1)
    // 新 Worker 首次 create 报未初始化 → 自动 init 后重试成功
    expect(second.createCount).toBe(2)
    client.dispose()
  })

  it('重新初始化后仍持续报未初始化 → 抛出带提示的错误（不无限重试）', async () => {
    const client = new WorkerDuelClient({ wasm: '/w.wasm', cards: '/c.bin', scripts: '/s.gz' })
    await client.init()
    const w = FakeWorker.instances[0]
    // 让 Worker 永远停在未初始化状态（模拟引擎被反复回收）
    const origPost = w.postMessage.bind(w)
    w.postMessage = (req) => {
      if (req.type === 'init') {
        // 假装初始化「成功」但引擎状态立即丢失
        w.initCount++
        setTimeout(() => {
          w.onmessage?.({ data: { id: req.id, ok: true, type: 'init', info: { coreVersion: '11.0', cards: 1, scripts: 1 } } })
          w.initialized = false
        }, 0)
        return
      }
      origPost(req)
    }
    w.initialized = false // 模拟引擎状态已丢失
    await expect(client.create(CONFIG)).rejects.toThrow(/重新初始化仍失败|引擎尚未初始化/)
    expect(w.initCount).toBe(3) // 初始 1 次 + 2 次重新初始化
    client.dispose()
  })

  it('respond 遇到「没有进行中的决斗」直接抛出（交由 DuelController 重建重放恢复）', async () => {
    const client = new WorkerDuelClient({ wasm: '/w.wasm', cards: '/c.bin', scripts: '/s.gz' })
    await client.init()
    await client.create(CONFIG)
    await expect(client.respond({ type: 1 } as never)).resolves.toBeTruthy()
    // 模拟对局中途 Worker 状态丢失
    FakeWorker.instances[0].loop = false
    await expect(client.respond({ type: 1 } as never)).rejects.toThrow(/没有进行中的决斗/)
    client.dispose()
  })
})
