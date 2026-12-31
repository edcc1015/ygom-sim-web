// 决斗展示状态类型（由引擎查询结果生成的快照 + 提示模型 + 事件）。

export type Seat = 0 | 1

/** 由引擎查询结果得到的单张卡牌实例状态（全部来自 duelQueryLocation，除 overlayCount 外） */
export interface CardInstance {
  /** 稳定键：controller-location-sequence(-overlay) */
  key: string
  code: number
  controller: Seat
  location: number
  sequence: number
  position: number
  overlaySequence: number
  owner: Seat
  faceUp: boolean
  attack: number
  defense: number
  baseAttack: number
  baseDefense: number
  level: number
  rank: number
  linkRating: number
  linkMarker: number
  attribute: number
  race: number
  type: number
  lscale: number
  rscale: number
  counters: Record<number, number> | null
  /** 超量素材的卡牌 ID 列表（来自 QUERY_OVERLAY_CARD） */
  overlayCards: number[] | null
  /** 超量素材数量（来自 duelQueryField 的 materials） */
  overlayCount: number
  isPublic: boolean
  isHidden: boolean
  status: number
  reason: number
}

export interface PlayerSnapshot {
  lp: number
  hand: CardInstance[]
  /** 主卡组，下标 0 为卡组顶（训练辅助信息，UI 按模式决定是否展示） */
  deck: CardInstance[]
  deckCount: number
  extra: CardInstance[]
  extraFaceUpCount: number
  grave: CardInstance[]
  banished: CardInstance[]
  /** 主要怪兽区 0..4 */
  mzone: (CardInstance | null)[]
  /** 魔法与陷阱区 0..4（MR5 中 0 与 4 同时是灵摆区） */
  szone: (CardInstance | null)[]
  /** 场地魔法区 */
  fzone: CardInstance | null
  /** 灵摆区（MR5 下即 szone[0] 与 szone[4] 的引用） */
  pzone: [CardInstance | null, CardInstance | null]
}

export interface ChainLinkSnapshot {
  /** 连锁序号，从 1 开始（CL1 最先发动） */
  chainLink: number
  code: number
  controller: Seat
  location: number
  sequence: number
  position: number
  description: string // bigint 的十进制字符串
  triggeringController: Seat
  triggeringLocation: number
  triggeringSequence: number
}

export interface WinnerInfo {
  /** 获胜方：0/1，平局为 -1 */
  player: number
  reason: number
}

export interface DuelMeta {
  turn: number
  turnPlayer: Seat
  phase: number
  winner: WinnerInfo | null
}

export interface DuelSnapshot extends DuelMeta {
  players: [PlayerSnapshot, PlayerSnapshot]
  /** 额外怪兽区 2 格（双方共用） */
  emzone: [CardInstance | null, CardInstance | null]
  chain: ChainLinkSnapshot[]
  flags: string
}

/** 提示消息的规范化描述（protocol/prompts.ts 生成） */
export interface CardRef {
  code: number
  controller: Seat
  location: number
  sequence: number
  position?: number
  overlaySequence?: number
  /** 卡牌专属效果简述编号（引擎 description 低位；用于在卡牌完整效果文本中高亮对应段落） */
  descIndex?: number
}

export interface PromptBase {
  /** 提示消息类型（OcgMessageType 数值） */
  messageType: number
  player: Seat
  /** 所属决策步 */
  step: number
  /** 引擎在请求前给出的提示文本（HINT SELECTMSG / MESSAGE 等，已解析为中文） */
  hint?: string
}

export interface IdleAction {
  kind: 'summon' | 'spsummon' | 'poschange' | 'mset' | 'sset' | 'activate'
  card: CardRef
  description?: string
}

export interface IdlePrompt extends PromptBase {
  kind: 'idle'
  summons: CardRef[]
  specialSummons: CardRef[]
  posChanges: CardRef[]
  monsterSets: CardRef[]
  spellSets: CardRef[]
  activates: (CardRef & { description: string })[]
  toBp: boolean
  toEp: boolean
  shuffle: boolean
}

export interface BattleAction {
  kind: 'activate' | 'attack'
  card: CardRef
  description?: string
  canDirect?: boolean
}

export interface BattlePrompt extends PromptBase {
  kind: 'battle'
  chains: (CardRef & { description: string })[]
  attacks: (CardRef & { canDirect: boolean })[]
  toM2: boolean
  toEp: boolean
}

export interface ChainPrompt extends PromptBase {
  kind: 'chain'
  selects: (CardRef & { description: string })[]
  forced: boolean
  /** 仅剩一个可选发动（spe_count == 0x7f 表示触发效果选择，0 表示强制连锁） */
  speCount: number
  hintTiming: number
  hintTimingOther: number
}

export interface EffectYnPrompt extends PromptBase {
  kind: 'effectYn'
  card: CardRef
  description: string
  descIndex?: number
}

export interface YesNoPrompt extends PromptBase {
  kind: 'yesNo'
  description: string
}

export interface OptionPrompt extends PromptBase {
  kind: 'option'
  options: string[]
}

export interface CardPrompt extends PromptBase {
  kind: 'card'
  canCancel: boolean
  min: number
  max: number
  selects: CardRef[]
  /** 提示文案（例如效果文本解析） */
  hint?: string
}

export interface UnselectCardPrompt extends PromptBase {
  kind: 'unselectCard'
  canFinish: boolean
  canCancel: boolean
  min: number
  max: number
  selectCards: CardRef[]
  unselectCards: CardRef[]
}

export interface PlacePrompt extends PromptBase {
  kind: 'place' | 'disfield'
  count: number
  fieldMask: number
}

export interface PositionPrompt extends PromptBase {
  kind: 'position'
  code: number
  positions: number
}

export interface TributePrompt extends PromptBase {
  kind: 'tribute'
  canCancel: boolean
  min: number
  max: number
  selects: (CardRef & { releaseParam: number })[]
}

export interface CounterPrompt extends PromptBase {
  kind: 'counter'
  counterType: number
  count: number
  cards: (CardRef & { count: number })[]
}

export interface SumPrompt extends PromptBase {
  kind: 'sum'
  /** 引擎原始字节：0 = 张数受限模式（min..max 张且合计 amount），1 = 纯合计模式（累计达到 amount） */
  selectMax: number
  amount: number
  min: number
  max: number
  selectsMust: (CardRef & { amount: number })[]
  selects: (CardRef & { amount: number })[]
}

export interface SortCardPrompt extends PromptBase {
  kind: 'sortCard' | 'sortChain'
  cards: CardRef[]
}

export interface AnnounceRacePrompt extends PromptBase {
  kind: 'announceRace'
  count: number
  available: number
}

export interface AnnounceAttribPrompt extends PromptBase {
  kind: 'announceAttrib'
  count: number
  available: number
}

export interface AnnounceCardPrompt extends PromptBase {
  kind: 'announceCard'
  opcodes: bigint[]
}

export interface AnnounceNumberPrompt extends PromptBase {
  kind: 'announceNumber'
  options: number[]
}

export interface RpsPrompt extends PromptBase {
  kind: 'rps'
}

export type DuelPrompt =
  | IdlePrompt
  | BattlePrompt
  | ChainPrompt
  | EffectYnPrompt
  | YesNoPrompt
  | OptionPrompt
  | CardPrompt
  | UnselectCardPrompt
  | PlacePrompt
  | PositionPrompt
  | TributePrompt
  | CounterPrompt
  | SumPrompt
  | SortCardPrompt
  | AnnounceRacePrompt
  | AnnounceAttribPrompt
  | AnnounceCardPrompt
  | AnnounceNumberPrompt
  | RpsPrompt

export type PromptKind = DuelPrompt['kind']

/** 决斗日志/事件（由消息流归约得到，用于记录与展示） */
export interface DuelEvent {
  seq: number
  step: number
  type: string
  /** 文本参数：卡牌 ID、玩家、数值等，渲染在 UI 层完成以保持与语言/名称表解耦 */
  data: Record<string, unknown>
}
