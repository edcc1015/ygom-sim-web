// 主线程 ↔ 决斗 Worker 的消息协议（全部可结构化克隆；bigint 字段保持 bigint）。
import type { OcgMessage, OcgResponse } from 'ocgcore-wasm'
import type { DeckSetup, Diagnostic, DuelInitConfig, HostStats, TeamSetup } from '../engine/host'
import type { DuelEvent, DuelMeta, DuelSnapshot } from '../state/types'

export interface EngineInitInfo {
  coreVersion: string
  cards: number
  scripts: number
}

export interface EngineProgress {
  phase: 'wasm' | 'cards' | 'scripts' | 'core' | 'ready'
  ratio: number
  label: string
}

export interface DecisionPayload {
  status: number
  step: number
  messages: OcgMessage[]
  events: DuelEvent[]
  hintsRaw: string[]
  promptMessage: OcgMessage | null
  snapshot: DuelSnapshot
  diagnostics: Diagnostic[]
  meta: DuelMeta
  retried: boolean
}

/** 可序列化的决斗初始化配置（种子以十六进制字符串传输） */
export interface SerializedDuelConfig {
  seedInput: string
  seedHex: [string, string, string, string]
  flags: string
  team: [TeamSetup, TeamSetup]
  deck: [DeckSetup, DeckSetup]
}

export function serializeConfig(config: DuelInitConfig): SerializedDuelConfig {
  return {
    seedInput: config.seedInput,
    seedHex: config.seed.map((v) => '0x' + BigInt.asUintN(64, v).toString(16)) as [string, string, string, string],
    flags: '0x' + config.flags.toString(16),
    team: config.team,
    deck: config.deck,
  }
}

export function deserializeConfig(s: SerializedDuelConfig): DuelInitConfig {
  const seed = s.seedHex.map((v) => BigInt(v)) as [bigint, bigint, bigint, bigint]
  return { seedInput: s.seedInput, seed, flags: BigInt(s.flags), team: s.team, deck: s.deck }
}

export type WorkerRequest =
  | { id: number; type: 'init'; urls: { wasm: string; cards: string; scripts: string } }
  | { id: number; type: 'create'; config: SerializedDuelConfig }
  | { id: number; type: 'respond'; response: OcgResponse }
  | { id: number; type: 'destroy' }

export type WorkerResponse =
  | { id: number; ok: true; type: 'init'; info: EngineInitInfo }
  | { id: number; ok: true; type: 'decision'; decision: DecisionPayload }
  | { id: number; ok: true; type: 'destroyed'; stats: HostStats }
  | { id: number; ok: false; error: string }

export type WorkerEvent = { type: 'progress'; progress: EngineProgress }
