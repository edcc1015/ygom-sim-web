// 消息类型元数据：名称、分类、是否请求响应等。枚举值来自 ocgcore-wasm（与 ygopro-core @ 1e3bcfd 的 MSG_* 定义一致）。
import { OcgMessageType } from 'ocgcore-wasm'

export type MessageCategory =
  | 'request' // 引擎等待玩家响应
  | 'state' // 改变可见决斗状态的事件
  | 'turn' // 回合/阶段
  | 'lifecycle' // 开始/结束
  | 'hint' // 提示信息（不影响规则状态）
  | 'hidden' // 公开/确认信息
  | 'diagnostic' // 需要向用户/开发人员提示的异常或特殊消息

const REQUEST_TYPES = new Set<number>([
  OcgMessageType.SELECT_BATTLECMD,
  OcgMessageType.SELECT_IDLECMD,
  OcgMessageType.SELECT_EFFECTYN,
  OcgMessageType.SELECT_YESNO,
  OcgMessageType.SELECT_OPTION,
  OcgMessageType.SELECT_CARD,
  OcgMessageType.SELECT_CHAIN,
  OcgMessageType.SELECT_PLACE,
  OcgMessageType.SELECT_POSITION,
  OcgMessageType.SELECT_TRIBUTE,
  OcgMessageType.SORT_CHAIN,
  OcgMessageType.SELECT_COUNTER,
  OcgMessageType.SELECT_SUM,
  OcgMessageType.SELECT_DISFIELD,
  OcgMessageType.SORT_CARD,
  OcgMessageType.SELECT_UNSELECT_CARD,
  OcgMessageType.ANNOUNCE_RACE,
  OcgMessageType.ANNOUNCE_ATTRIB,
  OcgMessageType.ANNOUNCE_CARD,
  OcgMessageType.ANNOUNCE_NUMBER,
  OcgMessageType.ROCK_PAPER_SCISSORS,
])

const TURN_TYPES = new Set<number>([OcgMessageType.NEW_TURN, OcgMessageType.NEW_PHASE])

const LIFECYCLE_TYPES = new Set<number>([OcgMessageType.START, OcgMessageType.WIN])

const HINT_TYPES = new Set<number>([
  OcgMessageType.HINT, OcgMessageType.WAITING, OcgMessageType.AI_NAME, OcgMessageType.SHOW_HINT,
  OcgMessageType.PLAYER_HINT, OcgMessageType.CARD_HINT, OcgMessageType.MATCH_KILL,
])

const HIDDEN_TYPES = new Set<number>([
  OcgMessageType.CONFIRM_DECKTOP, OcgMessageType.CONFIRM_CARDS, OcgMessageType.CONFIRM_EXTRATOP,
  OcgMessageType.SHUFFLE_HAND, OcgMessageType.SHUFFLE_EXTRA, OcgMessageType.DECK_TOP,
  OcgMessageType.CARD_SELECTED, OcgMessageType.RANDOM_SELECTED, OcgMessageType.REMOVE_CARDS,
  OcgMessageType.SHUFFLE_DECK, OcgMessageType.SHUFFLE_SET_CARD, OcgMessageType.REVERSE_DECK,
  OcgMessageType.SWAP_GRAVE_DECK, OcgMessageType.SWAP,
])

const DIAGNOSTIC_TYPES = new Set<number>([
  OcgMessageType.RETRY, OcgMessageType.TAG_SWAP, OcgMessageType.RELOAD_FIELD,
  OcgMessageType.CUSTOM_MSG, OcgMessageType.UPDATE_DATA, OcgMessageType.UPDATE_CARD,
  OcgMessageType.REQUEST_DECK, OcgMessageType.REFRESH_DECK,
])

export function isRequestMessage(type: number): boolean {
  return REQUEST_TYPES.has(type)
}

export function messageTypeName(type: number): string {
  const name = (OcgMessageType as unknown as Record<number, string>)[type]
  return name ?? `UNKNOWN_${type}`
}

export function categorizeMessage(type: number): MessageCategory {
  if (REQUEST_TYPES.has(type)) return 'request'
  if (TURN_TYPES.has(type)) return 'turn'
  if (LIFECYCLE_TYPES.has(type)) return 'lifecycle'
  if (HINT_TYPES.has(type)) return 'hint'
  if (HIDDEN_TYPES.has(type)) return 'hidden'
  if (DIAGNOSTIC_TYPES.has(type)) return 'diagnostic'
  if (type in OcgMessageType) return 'state'
  return 'diagnostic'
}

/** 返回该消息可能需要的诊断说明（无异常时返回 null） */
export function describeSpecialMessage(type: number): string | null {
  switch (type) {
    case OcgMessageType.RETRY:
      return '引擎拒绝了上一次响应（RETRY），请检查或重新选择。'
    case OcgMessageType.TAG_SWAP:
      return '收到 TAG_SWAP 消息（接力决斗切换），当前训练模式不支持接力决斗。'
    case OcgMessageType.RELOAD_FIELD:
      return '引擎要求重新加载场地状态（RELOAD_FIELD），已通过查询刷新快照。'
    case OcgMessageType.MATCH_KILL:
      return '收到 MATCH_KILL 消息（比赛结束）。'
    case OcgMessageType.CUSTOM_MSG:
      return '收到 CUSTOM_MSG 消息（自定义消息，由脚本产生）。'
    case OcgMessageType.UPDATE_DATA:
    case OcgMessageType.UPDATE_CARD:
    case OcgMessageType.REQUEST_DECK:
    case OcgMessageType.REFRESH_DECK:
      return `收到已废弃/未使用的消息类型 ${messageTypeName(type)}。`
    default:
      return null
  }
}

export { OcgMessageType }
