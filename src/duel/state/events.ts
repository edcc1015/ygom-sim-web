// 将引擎消息流归约为决斗事件（用于练习日志、操作记录与辅助展示）。
// 事件只描述“发生了什么”，不参与规则状态计算；规则状态始终来自引擎快照。
import type { OcgMessage } from 'ocgcore-wasm'
import { OcgMessageType } from 'ocgcore-wasm'
import { messageTypeName } from '../protocol/messages'
import type { DuelEvent, DuelMeta, Seat } from './types'

interface LocPos {
  controller: number
  location: number
  sequence: number
  position?: number
  overlay_sequence?: number
}
function loc(l: LocPos) {
  return { controller: l.controller as Seat, location: l.location, sequence: l.sequence, position: l.position ?? 0 }
}

export interface MessageReduction {
  events: DuelEvent[]
  /** 批次结束后的元状态（回合、阶段、回合玩家、胜负） */
  meta: DuelMeta
  /** 需要向用户提示的特殊消息（RETRY 等） */
  notices: { type: number; text: string }[]
  /** 尚未消费的提示描述编号（HINT SELECTMSG 等，十进制字符串），由主线程解析为文本 */
  hintsRaw: string[]
}

/** 解析 HINT 消息中可作为描述文本的数值（MESSAGE / SELECTMSG 等） */
export function hintDescriptionNumber(hintType: number, hint: bigint): bigint | null {
  // 与 OcgHintType 对应：MESSAGE=2, SELECTMSG=3, OPSELECTED=4 的 hint 字段为描述编号
  if (hintType === 2 || hintType === 3 || hintType === 4) return hint
  return null
}

export function reduceMessages(
  messages: OcgMessage[],
  startSeq: number,
  step: number,
  currentMeta: DuelMeta,
): MessageReduction {
  let seq = startSeq
  const events: DuelEvent[] = []
  const meta: DuelMeta = { ...currentMeta }
  const notices: { type: number; text: string }[] = []
  const hintsRaw: string[] = []
  const push = (type: string, data: Record<string, unknown> = {}) => {
    events.push({ seq: seq++, step, type, data })
  }

  for (const m of messages) {
    switch (m.type) {
      case OcgMessageType.START: push('start'); break
      case OcgMessageType.WIN:
        meta.winner = { player: m.player, reason: m.reason }
        push('win', { player: m.player, reason: m.reason })
        break
      case OcgMessageType.NEW_TURN:
        meta.turnPlayer = m.player as Seat
        meta.turn = meta.turn + 1
        push('turn', { player: m.player, turn: meta.turn })
        break
      case OcgMessageType.NEW_PHASE:
        meta.phase = m.phase
        push('phase', { phase: m.phase })
        break
      case OcgMessageType.DRAW:
        push('draw', { player: m.player, cards: m.drawn.map((d) => ({ code: d.code, position: d.position })) })
        break
      case OcgMessageType.MOVE:
        push('move', { card: m.card, from: loc(m.from), to: loc(m.to), reason: m.reason })
        break
      case OcgMessageType.POS_CHANGE:
        push('posChange', { code: m.code, controller: m.controller, location: m.location, sequence: m.sequence, prev: m.prev_position, position: m.position })
        break
      case OcgMessageType.SET:
        push('set', { code: m.code, controller: m.controller, location: m.location, sequence: m.sequence, position: m.position })
        break
      case OcgMessageType.SWAP:
        push('swap', { card1: loc(m.card1), card2: loc(m.card2) })
        break
      case OcgMessageType.FIELD_DISABLED:
        push('fieldDisabled', { fieldMask: m.field_mask })
        break
      case OcgMessageType.SUMMONING:
        push('summoning', { code: m.code, controller: m.controller, location: m.location, sequence: m.sequence, position: m.position, kind: 'normal' })
        break
      case OcgMessageType.SUMMONED: push('summoned', { kind: 'normal' }); break
      case OcgMessageType.SPSUMMONING:
        push('summoning', { code: m.code, controller: m.controller, location: m.location, sequence: m.sequence, position: m.position, kind: 'special' })
        break
      case OcgMessageType.SPSUMMONED: push('summoned', { kind: 'special' }); break
      case OcgMessageType.FLIPSUMMONING:
        push('summoning', { code: m.code, controller: m.controller, location: m.location, sequence: m.sequence, position: m.position, kind: 'flip' })
        break
      case OcgMessageType.FLIPSUMMONED: push('summoned', { kind: 'flip' }); break
      case OcgMessageType.CHAINING:
        push('chaining', {
          code: m.code, controller: m.controller, location: m.location, sequence: m.sequence, position: m.position,
          overlaySequence: m.overlay_sequence ?? 0,
          description: m.description.toString(),
          chainSize: m.chain_size,
          triggeringController: m.triggering_controller, triggeringLocation: m.triggering_location, triggeringSequence: m.triggering_sequence,
        })
        break
      case OcgMessageType.CHAINED: push('chained', { chainSize: m.chain_size }); break
      case OcgMessageType.CHAIN_SOLVING: push('chainSolving', { chainSize: m.chain_size }); break
      case OcgMessageType.CHAIN_SOLVED: push('chainSolved', { chainSize: m.chain_size }); break
      case OcgMessageType.CHAIN_END: push('chainEnd'); break
      case OcgMessageType.CHAIN_NEGATED: push('chainNegated', { chainSize: m.chain_size }); break
      case OcgMessageType.CHAIN_DISABLED: push('chainDisabled', { chainSize: m.chain_size }); break
      case OcgMessageType.CARD_SELECTED: push('cardSelected', { cards: m.cards.map(loc) }); break
      case OcgMessageType.RANDOM_SELECTED: push('randomSelected', { player: m.player, cards: m.cards.map(loc) }); break
      case OcgMessageType.BECOME_TARGET: push('becomeTarget', { cards: m.cards.map(loc) }); break
      case OcgMessageType.DAMAGE: push('damage', { player: m.player, amount: m.amount }); break
      case OcgMessageType.RECOVER: push('recover', { player: m.player, amount: m.amount }); break
      case OcgMessageType.PAY_LPCOST: push('payLpCost', { player: m.player, amount: m.amount }); break
      case OcgMessageType.LPUPDATE: push('lpUpdate', { player: m.player, lp: m.lp }); break
      case OcgMessageType.EQUIP: push('equip', { card: loc(m.card), target: loc(m.target) }); break
      case OcgMessageType.CARD_TARGET: push('cardTarget', { card: loc(m.card), target: loc(m.target) }); break
      case OcgMessageType.CANCEL_TARGET: push('cancelTarget', { card: loc(m.card), target: loc(m.target) }); break
      case OcgMessageType.ADD_COUNTER:
        push('addCounter', { counterType: m.counter_type, controller: m.controller, location: m.location, sequence: m.sequence, count: m.count })
        break
      case OcgMessageType.REMOVE_COUNTER:
        push('removeCounter', { counterType: m.counter_type, controller: m.controller, location: m.location, sequence: m.sequence, count: m.count })
        break
      case OcgMessageType.ATTACK:
        push('attack', { card: loc(m.card), target: m.target ? loc(m.target) : null })
        break
      case OcgMessageType.BATTLE:
        push('battle', { card: { ...loc(m.card), attack: m.card.attack, defense: m.card.defense, destroyed: m.card.destroyed }, target: m.target ? { ...loc(m.target), attack: m.target.attack, defense: m.target.defense, destroyed: m.target.destroyed } : null })
        break
      case OcgMessageType.ATTACK_DISABLED: push('attackDisabled'); break
      case OcgMessageType.DAMAGE_STEP_START: push('damageStepStart'); break
      case OcgMessageType.DAMAGE_STEP_END: push('damageStepEnd'); break
      case OcgMessageType.MISSED_EFFECT:
        push('missedEffect', { code: m.code, controller: m.controller, location: m.location, sequence: m.sequence })
        break
      case OcgMessageType.TOSS_COIN: push('tossCoin', { player: m.player, results: m.results }); break
      case OcgMessageType.TOSS_DICE: push('tossDice', { player: m.player, results: m.results }); break
      case OcgMessageType.ROCK_PAPER_SCISSORS: push('rps', { player: m.player }); break
      case OcgMessageType.HAND_RES: push('handRes', { results: [...m.results] }); break
      case OcgMessageType.CONFIRM_DECKTOP: push('confirmDeckTop', { player: m.player, cards: m.cards.map(loc) }); break
      case OcgMessageType.CONFIRM_CARDS: push('confirmCards', { player: m.player, cards: m.cards.map(loc) }); break
      case OcgMessageType.CONFIRM_EXTRATOP: push('confirmExtraTop', { player: m.player, cards: m.cards.map(loc) }); break
      case OcgMessageType.SHUFFLE_DECK: push('shuffleDeck', { player: m.player }); break
      case OcgMessageType.SHUFFLE_HAND: push('shuffleHand', { player: m.player, cards: m.cards }); break
      case OcgMessageType.SHUFFLE_EXTRA: push('shuffleExtra', { player: m.player, cards: m.cards }); break
      case OcgMessageType.SHUFFLE_SET_CARD:
        push('shuffleSetCard', { location: m.location, cards: m.cards.map((c) => ({ from: loc(c.from), to: loc(c.to) })) })
        break
      case OcgMessageType.REVERSE_DECK: push('reverseDeck'); break
      case OcgMessageType.SWAP_GRAVE_DECK: push('swapGraveDeck', { player: m.player }); break
      case OcgMessageType.DECK_TOP: push('deckTop', { player: m.player, code: m.code }); break
      case OcgMessageType.REMOVE_CARDS: push('removeCards', { cards: m.cards.map(loc) }); break
      case OcgMessageType.HINT:
        if (m.hint_type === 2 || m.hint_type === 3 || m.hint_type === 4) {
          if (m.hint !== 0n) hintsRaw.push(m.hint.toString())
        }
        break
      case OcgMessageType.RETRY:
        notices.push({ type: m.type, text: '引擎拒绝了上一次操作（RETRY），请重新选择。' })
        push('retry')
        break
      case OcgMessageType.RELOAD_FIELD:
        notices.push({ type: m.type, text: '引擎要求重新加载场地（RELOAD_FIELD），快照已刷新。' })
        push('reloadField')
        break
      case OcgMessageType.TAG_SWAP:
        notices.push({ type: m.type, text: '收到 TAG_SWAP 消息：当前模式不支持接力决斗。' })
        push('tagSwap')
        break
      case OcgMessageType.MATCH_KILL:
        notices.push({ type: m.type, text: '收到 MATCH_KILL 消息（比赛结束）。' })
        break
      case OcgMessageType.CUSTOM_MSG:
        notices.push({ type: m.type, text: '收到 CUSTOM_MSG 消息（脚本自定义消息，未解析内容）。' })
        break
      case OcgMessageType.SHOW_HINT: push('showHint', { text: m.hint }); break
      case OcgMessageType.AI_NAME: push('aiName', { name: m.name }); break
      case OcgMessageType.WAITING: break
      default:
        if (!isRequestMessageType(m.type)) {
          notices.push({ type: m.type, text: `收到未专门处理的消息类型 ${messageTypeName(m.type)}，界面状态仍以引擎查询为准。` })
          push('other', { messageType: m.type })
        }
        break
    }
  }
  return { events, meta, notices, hintsRaw }
}

function isRequestMessageType(type: number): boolean {
  // 延迟导入以避免循环依赖
  return REQUEST_SET.has(type)
}
const REQUEST_SET = new Set<number>([
  OcgMessageType.SELECT_BATTLECMD, OcgMessageType.SELECT_IDLECMD, OcgMessageType.SELECT_EFFECTYN,
  OcgMessageType.SELECT_YESNO, OcgMessageType.SELECT_OPTION, OcgMessageType.SELECT_CARD,
  OcgMessageType.SELECT_CHAIN, OcgMessageType.SELECT_PLACE, OcgMessageType.SELECT_POSITION,
  OcgMessageType.SELECT_TRIBUTE, OcgMessageType.SORT_CHAIN, OcgMessageType.SELECT_COUNTER,
  OcgMessageType.SELECT_SUM, OcgMessageType.SELECT_DISFIELD, OcgMessageType.SORT_CARD,
  OcgMessageType.SELECT_UNSELECT_CARD, OcgMessageType.ANNOUNCE_RACE, OcgMessageType.ANNOUNCE_ATTRIB,
  OcgMessageType.ANNOUNCE_CARD, OcgMessageType.ANNOUNCE_NUMBER, OcgMessageType.ROCK_PAPER_SCISSORS,
])
