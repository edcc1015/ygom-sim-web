// 决斗引擎客户端抽象：浏览器中使用 Worker，Node 集成测试中使用进程内实现。
import type { OcgResponse } from 'ocgcore-wasm'
import type { DuelInitConfig, HostStats } from '../engine/host'
import type { DecisionPayload, EngineInitInfo, EngineProgress } from '../worker/protocol'

export interface DuelEngineClient {
  init(onProgress?: (p: EngineProgress) => void): Promise<EngineInitInfo>
  create(config: DuelInitConfig): Promise<DecisionPayload>
  respond(response: OcgResponse): Promise<DecisionPayload>
  destroy(): Promise<HostStats>
  /** 终止客户端（关闭 Worker） */
  dispose(): void
}
