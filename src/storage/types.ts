// 存储层共享类型（练习记录、结果摘要）。

export type PracticeResult = 'win' | 'lose' | 'draw' | 'aborted'

/** 练习结果摘要 */
export interface PracticeSummary {
  result: PracticeResult
  turns: number
  actions: number
  deckName0?: string
  deckName1?: string
  note?: string
}

export interface PracticeRecord {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  /** 完整重放数据（由回放模块写入；此处只做不透明存储） */
  replay: unknown
  /** 结果摘要 */
  summary: PracticeSummary
  /** 操作日志文本（可选） */
  log?: string[]
}
