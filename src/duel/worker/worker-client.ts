// 主线程侧的 Worker 客户端：把请求封装为带 id 的 Promise RPC。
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

export class WorkerDuelClient implements DuelEngineClient {
  private worker: Worker
  private nextId = 1
  private pending = new Map<number, Pending>()
  private progressCb: ((p: EngineProgress) => void) | null = null
  private urls: WorkerUrls

  constructor(urls: WorkerUrls) {
    this.urls = urls
    this.worker = new Worker(new URL('./duel.worker.ts', import.meta.url), { type: 'module', name: 'duel-engine' })
    this.worker.onmessage = (ev: MessageEvent<WorkerResponse | WorkerEvent>) => {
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
    this.worker.onerror = (ev) => {
      const err = new Error(`决斗 Worker 发生错误：${ev.message ?? '未知错误'}`)
      for (const p of this.pending.values()) p.reject(err)
      this.pending.clear()
    }
  }

  private call<T extends WorkerResponse>(req: WorkerRequest): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.pending.set(req.id, { resolve: (v) => (v.ok ? resolve(v as T) : reject(new Error(v.error))), reject })
      this.worker.postMessage(req)
    })
  }

  async init(onProgress?: (p: EngineProgress) => void): Promise<EngineInitInfo> {
    this.progressCb = onProgress ?? null
    const res = await this.call<Extract<WorkerResponse, { type: 'init' }>>({ id: this.nextId++, type: 'init', urls: this.urls })
    return res.info
  }

  async create(config: DuelInitConfig): Promise<DecisionPayload> {
    const res = await this.call<Extract<WorkerResponse, { type: 'decision' }>>({ id: this.nextId++, type: 'create', config: serializeConfig(config) })
    return res.decision
  }

  async respond(response: OcgResponse): Promise<DecisionPayload> {
    const res = await this.call<Extract<WorkerResponse, { type: 'decision' }>>({ id: this.nextId++, type: 'respond', response })
    return res.decision
  }

  async destroy(): Promise<HostStats> {
    const res = await this.call<Extract<WorkerResponse, { type: 'destroyed' }>>({ id: this.nextId++, type: 'destroy' })
    return res.stats
  }

  dispose(): void {
    this.worker.terminate()
    for (const p of this.pending.values()) p.reject(new Error('Worker 已终止'))
    this.pending.clear()
  }
}
