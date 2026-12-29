// 进程内引擎客户端（Node 集成测试 / 无 Worker 环境）：与 Worker 客户端接口一致，直接调用 EngineHost + DuelLoop。
import type { OcgResponse } from 'ocgcore-wasm'
import type { DuelEngineClient } from '../controller/engine-client'
import type { DuelInitConfig, EngineHost, HostStats } from '../engine/host'
import { DuelLoop, type DecisionResult } from '../engine/loop'
import type { DecisionPayload, EngineInitInfo, EngineProgress } from './protocol'

export function decisionToPayload(d: DecisionResult): DecisionPayload {
  return {
    status: d.status, step: d.step, messages: d.messages, events: d.events, hintsRaw: d.hintsRaw,
    promptMessage: d.promptMessage, snapshot: d.snapshot, diagnostics: d.diagnostics, meta: d.meta, retried: d.retried,
  }
}

export class InProcessDuelClient implements DuelEngineClient {
  private host: EngineHost
  private info: EngineInitInfo
  private loop: DuelLoop | null = null

  constructor(host: EngineHost, info: EngineInitInfo) {
    this.host = host
    this.info = info
  }

  async init(onProgress?: (p: EngineProgress) => void): Promise<EngineInitInfo> {
    onProgress?.({ phase: 'ready', ratio: 1, label: '引擎就绪' })
    return this.info
  }

  async create(config: DuelInitConfig): Promise<DecisionPayload> {
    if (this.loop) {
      this.loop.session.destroy()
      this.loop = null
    }
    const session = this.host.createSession(config)
    this.loop = new DuelLoop(session)
    return decisionToPayload(this.loop.advance())
  }

  async respond(response: OcgResponse): Promise<DecisionPayload> {
    if (!this.loop) throw new Error('没有进行中的决斗')
    this.loop.submit(response)
    return decisionToPayload(this.loop.advance())
  }

  async destroy(): Promise<HostStats> {
    if (this.loop) {
      this.loop.session.destroy()
      this.loop = null
    }
    return this.host.stats()
  }

  dispose(): void {
    void this.destroy()
  }
}
