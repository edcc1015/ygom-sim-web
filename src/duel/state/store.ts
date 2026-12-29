// 决斗界面状态（Zustand）。由 DuelController 写入；React 组件按选择器订阅。
import { create } from 'zustand'
import type { Diagnostic, HostStats } from '../engine/host'
import type { EngineInitInfo, EngineProgress } from '../worker/protocol'
import type { PracticeConfig } from '../controller/practice-config'
import type { DuelPrompt, DuelSnapshot, PromptKind, Seat, WinnerInfo } from './types'

export interface LogEntry {
  id: number
  /** 所属引擎决策步 */
  step: number
  text: string
  kind: 'log' | 'system' | 'auto' | 'error' | 'action'
}

export interface HistoryPoint {
  /** 到达该提示前已提交的响应数量（回退时需要重放的响应数） */
  responseIndex: number
  /** 引擎决策步编号 */
  step: number
  /** 提示所属玩家；决斗结束条目为 -1 */
  player: number
  promptKind: PromptKind | 'end'
  label: string
  /** 用户在该提示处提交的响应描述 */
  responseLabel?: string
  auto?: boolean
  /** 该条目的回合数（展示用） */
  turn?: number
}

export interface DuelStoreState {
  status: 'idle' | 'initializing' | 'running' | 'ended' | 'error'
  initProgress: EngineProgress | null
  initInfo: EngineInitInfo | null
  initError: string | null
  config: PracticeConfig | null
  snapshot: DuelSnapshot | null
  prompt: DuelPrompt | null
  promptHint: string
  step: number
  retried: boolean
  log: LogEntry[]
  history: HistoryPoint[]
  /** 当前所处历史点下标（history 最后一项） */
  currentIndex: number
  winner: WinnerInfo | null
  error: string | null
  engineStats: HostStats | null
  /** 控制器正在等待引擎或自动对手处理中 */
  busy: boolean
  /** 被动对手无法自动处理当前提示，需要用户代为选择 */
  opponentAutoFailed: boolean
  /** 显示用的最近一次快照时间戳 */
  updatedAt: number
  diagnostics: Diagnostic[]
  nextLogId: number
  /** 重置为初始状态 */
  reset: () => void
  set: (partial: Partial<DuelStoreState>) => void
  appendLogs: (entries: Omit<LogEntry, 'id'>[]) => void
  pushDiagnostics: (diags: Diagnostic[]) => void
}

export const useDuelStore = create<DuelStoreState>((set) => ({
  status: 'idle',
  initProgress: null,
  initInfo: null,
  initError: null,
  config: null,
  snapshot: null,
  prompt: null,
  promptHint: '',
  step: 0,
  retried: false,
  log: [],
  history: [],
  currentIndex: -1,
  winner: null,
  error: null,
  engineStats: null,
  busy: false,
  opponentAutoFailed: false,
  updatedAt: 0,
  diagnostics: [],
  nextLogId: 1,
  reset: () =>
    set({
      status: 'idle', initProgress: null, initError: null, config: null, snapshot: null, prompt: null, promptHint: '',
      step: 0, retried: false, log: [], history: [], currentIndex: -1, winner: null, error: null, engineStats: null,
      busy: false, opponentAutoFailed: false, updatedAt: 0, diagnostics: [], nextLogId: 1,
    }),
  set: (partial) => set(partial),
  appendLogs: (entries) =>
    set((s) => {
      let id = s.nextLogId
      const next = entries.map((e) => ({ ...e, id: id++ }))
      const log = [...s.log, ...next]
      // 限制内存中的日志条数
      const MAX = 1500
      const trimmed = log.length > MAX ? log.slice(log.length - MAX) : log
      return { log: trimmed, nextLogId: id }
    }),
  pushDiagnostics: (diags) =>
    set((s) => {
      if (!diags.length) return {}
      const merged = [...s.diagnostics, ...diags].slice(-120)
      return { diagnostics: merged }
    }),
}))

/** 供非 React 环境（测试）读取状态 */
export function getDuelState(): DuelStoreState {
  return useDuelStore.getState()
}
