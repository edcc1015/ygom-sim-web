// 重放记录格式：初始配置（含卡组牌堆顺序与种子）+ 全部响应日志。
// 回退/重放通过销毁并重建引擎后按序提交相同响应实现，不保留任何旧引擎状态。
import { OcgResponseType, type OcgResponse } from 'ocgcore-wasm'
import type { PracticeConfig } from './practice-config'
import type { PromptKind, Seat } from '../state/types'

export const REPLAY_VERSION = 1

export type SerializedResponse = Record<string, unknown>

export interface RecordedResponse {
  step: number
  /** 触发该响应的提示消息类型（OcgMessageType） */
  messageType: number
  promptKind: PromptKind
  player: Seat
  auto: boolean
  /** 用户/策略对该响应的文字说明（日志用） */
  label: string
  response: SerializedResponse
}

export interface ReplayLog {
  version: number
  dataVersion: string
  engineVersion: string
  createdAt: number
  /** 完整练习配置（卡组牌堆顺序、自定义起手、座位、手牌数、LP、种子输入等） */
  config: PracticeConfig
  /** 实际使用的引擎随机种子（4×u64 十六进制） */
  seedHex: string[]
  responses: RecordedResponse[]
}

export function serializeResponse(r: OcgResponse): SerializedResponse {
  const o: Record<string, unknown> = { ...(r as unknown as Record<string, unknown>) }
  if (r.type === OcgResponseType.ANNOUNCE_RACE) {
    o.races = r.races.map((x) => '0x' + BigInt(x).toString(16))
  }
  return o
}

export function deserializeResponse(s: SerializedResponse): OcgResponse {
  const o: Record<string, unknown> = { ...s }
  if (o.type === OcgResponseType.ANNOUNCE_RACE && Array.isArray(o.races)) {
    o.races = (o.races as string[]).map((x) => BigInt(x))
  }
  return o as unknown as OcgResponse
}

export function validateReplayLog(data: unknown): { ok: true; log: ReplayLog } | { ok: false; error: string } {
  if (!data || typeof data !== 'object') return { ok: false, error: '重放记录不是对象' }
  const d = data as Partial<ReplayLog>
  if (d.version !== REPLAY_VERSION) return { ok: false, error: `不支持的重放版本：${String(d.version)}` }
  if (!d.config || typeof d.config !== 'object') return { ok: false, error: '重放记录缺少初始配置' }
  if (!Array.isArray(d.responses)) return { ok: false, error: '重放记录缺少响应列表' }
  if (!Array.isArray(d.seedHex) || d.seedHex.length !== 4) return { ok: false, error: '重放记录缺少完整随机种子' }
  for (const r of d.responses) {
    if (!r || typeof r !== 'object' || typeof r.messageType !== 'number' || typeof r.player !== 'number' || !r.response) {
      return { ok: false, error: '重放记录中的响应条目格式无效' }
    }
  }
  return { ok: true, log: d as ReplayLog }
}

export function summarizeReplay(log: ReplayLog): { actions: number; userActions: number; turns: number } {
  let userActions = 0
  for (const r of log.responses) if (!r.auto) userActions++
  return { actions: log.responses.length, userActions, turns: 0 }
}
