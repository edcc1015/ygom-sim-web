// 卡组与合法性相关类型（存储层、卡组层与 UI 层共享）。

export interface Deck {
  id: string
  name: string
  /** 卡组封面卡牌 ID（0 表示未设置，使用默认封面） */
  coverCode: number
  /** 主卡组卡牌 ID 列表（保持用户顺序；允许重复） */
  main: number[]
  /** 额外卡组 */
  extra: number[]
  /** 副卡组 */
  side: number[]
  /** 该卡组保存的合法性检查模式（缺省按 standard 处理） */
  legalityMode?: LegalityMode
  /** 该卡组标准构筑使用的禁限卡表 ID（如 OCG / MasterDuel；缺省回退 OCG） */
  lflistId?: string | null
  createdAt: number
  updatedAt: number
}

export type LegalityMode = 'standard' | 'unlimited' | 'custom'

export interface Lflist {
  id: string
  name: string
  date: string
  /** 卡牌 ID → 限制张数（0 禁止 / 1 限制 / 2 准限制）；未列出的卡默认 3 张 */
  rules: Record<number, number>
}

export interface LegalityIssue {
  severity: 'error' | 'warning'
  /** 机器可读代码 */
  code: string
  message: string
  /** 相关卡牌 ID（可选） */
  cardCode?: number
  section?: 'main' | 'extra' | 'side'
}

export interface LegalityReport {
  ok: boolean
  mode: LegalityMode
  lflistId: string | null
  errors: LegalityIssue[]
  warnings: LegalityIssue[]
  stats: {
    main: number
    extra: number
    side: number
    /** 同名卡最大投入数 */
    maxCopies: number
  }
}

export interface DeckLegalityOptions {
  mode: LegalityMode
  /** standard/unlimited 模式下可选的禁限卡表 */
  lflist?: Lflist | null
  /** 同名卡上限；standard 固定为 3，unlimited 默认 3（0 表示不限） */
  maxSameName?: number
}
