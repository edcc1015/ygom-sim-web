// 被动对手策略：当引擎请求被动对手操作时，仅在引擎允许的范围内选择放弃/跳过/结束。
// 对引擎强制要求的操作（强制连锁、必须选择等），按合法规则给出默认响应并在日志中注明，绝不伪造响应。
import { OcgLocation, cardMatchesOpcode, type OcgCardData } from 'ocgcore-wasm'
import {
  Response, SelectBattleCMDAction, SelectIdleCMDAction, isPlaceDisabled,
  type Place,
} from '../protocol/encoder'
import type { DuelPrompt, DuelSnapshot, Seat } from '../state/types'

export interface PassiveChoice {
  response: import('ocgcore-wasm').OcgResponse
  /** 当被动对手被迫做出非“放弃”操作时，给用户的说明 */
  note?: string
}

/** 被动对手在选择区域时的优先顺序 */
function pickPlaces(prompt: Extract<DuelPrompt, { kind: 'place' | 'disfield' }>): Place[] | null {
  const owner = prompt.player
  const out: Place[] = []
  const tryAdd = (player: Seat, location: number, sequence: number) => {
    if (out.length >= prompt.count) return
    const pl: Place = { player, location, sequence }
    if (!isPlaceDisabled(prompt.fieldMask, pl, owner)) out.push(pl)
  }
  // 优先额外怪兽区（若可选），再主要怪兽区 0..4，再魔陷区 0..4，最后对方场地（极少见）
  for (const seq of [5, 6]) tryAdd(owner, OcgLocation.MZONE, seq)
  for (let seq = 0; seq <= 4; seq++) tryAdd(owner, OcgLocation.MZONE, seq)
  for (let seq = 0; seq <= 4; seq++) tryAdd(owner, OcgLocation.SZONE, seq)
  for (const seq of [5, 6]) tryAdd((1 - owner) as Seat, OcgLocation.MZONE, seq)
  for (let seq = 0; seq <= 4; seq++) tryAdd((1 - owner) as Seat, OcgLocation.MZONE, seq)
  for (let seq = 0; seq <= 4; seq++) tryAdd((1 - owner) as Seat, OcgLocation.SZONE, seq)
  return out.length === prompt.count ? out : null
}

export type CardNamePicker = (opcodes: bigint[]) => number | null

/**
 * 计算被动对手对当前提示的响应。
 * 返回 null 表示不存在可自动化的安全合法响应（此时应由用户手动决定）。
 */
export function passiveChoice(prompt: DuelPrompt, _snapshot: DuelSnapshot, pickCard?: CardNamePicker): PassiveChoice | null {
  switch (prompt.kind) {
    case 'idle': {
      if (prompt.toEp) return { response: Response.idle(SelectIdleCMDAction.TO_EP, null) }
      if (prompt.toBp) return { response: Response.idle(SelectIdleCMDAction.TO_BP, null) }
      // 引擎不允许结束阶段/进入战斗（极少数强制进行操作的场合）：选择第一个合法操作
      if (prompt.summons.length) return { response: Response.idle(SelectIdleCMDAction.SELECT_SUMMON, 0), note: '被动对手被要求进行通常召唤，自动选择第一项' }
      if (prompt.specialSummons.length) return { response: Response.idle(SelectIdleCMDAction.SELECT_SPECIAL_SUMMON, 0), note: '被动对手被要求进行特殊召唤，自动选择第一项' }
      if (prompt.activates.length) return { response: Response.idle(SelectIdleCMDAction.SELECT_ACTIVATE, 0), note: '被动对手必须发动效果，自动选择第一项' }
      if (prompt.spellSets.length) return { response: Response.idle(SelectIdleCMDAction.SELECT_SPELL_SET, 0), note: '被动对手必须盖放卡牌，自动选择第一项' }
      if (prompt.monsterSets.length) return { response: Response.idle(SelectIdleCMDAction.SELECT_MONSTER_SET, 0), note: '被动对手必须盖放怪兽，自动选择第一项' }
      return null
    }
    case 'battle': {
      if (prompt.toEp) return { response: Response.battle(SelectBattleCMDAction.TO_EP, null) }
      if (prompt.toM2) return { response: Response.battle(SelectBattleCMDAction.TO_M2, null) }
      if (prompt.chains.length) return { response: Response.battle(SelectBattleCMDAction.SELECT_CHAIN, 0), note: '被动对手必须发动效果，自动选择第一项' }
      if (prompt.attacks.length) return { response: Response.battle(SelectBattleCMDAction.SELECT_BATTLE, 0), note: '被动对手被要求进行攻击宣言，自动选择第一项' }
      return null
    }
    case 'chain': {
      if (!prompt.forced) return { response: Response.chain(null) }
      if (prompt.selects.length === 0) return null
      return { response: Response.chain(0), note: `被动对手必须处理强制效果（${prompt.selects[0].description || '强制发动'}），自动选择第一项` }
    }
    case 'effectYn':
      return { response: Response.effectYn(false) }
    case 'yesNo':
      return { response: Response.yesNo(false) }
    case 'option':
      return { response: Response.option(0), note: '被动对手需要选择效果选项，自动选择第一项' }
    case 'card': {
      if (prompt.canCancel) return { response: Response.card(null) }
      const n = Math.min(prompt.max, Math.max(prompt.min, 0))
      if (n > prompt.selects.length) return null
      const indices = Array.from({ length: n }, (_, i) => i)
      return { response: Response.card(indices), note: '被动对手必须选择卡牌，自动选择前几项' }
    }
    case 'unselectCard': {
      if (prompt.canCancel || prompt.canFinish) return { response: Response.unselectCard(null) }
      const total = prompt.selectCards.length + prompt.unselectCards.length
      if (total === 0) return null
      return { response: Response.unselectCard(0), note: '被动对手必须选择卡牌，自动选择第一项' }
    }
    case 'place':
    case 'disfield': {
      const places = pickPlaces(prompt)
      if (!places) return null
      return {
        response: prompt.kind === 'place' ? Response.place(places) : Response.disfield(places),
        note: '被动对手需要选择区域，自动按顺序选择合法区域',
      }
    }
    case 'position': {
      for (const pos of [0x1, 0x4, 0x8, 0x2]) {
        if (prompt.positions & pos) return { response: Response.position(pos) }
      }
      return null
    }
    case 'tribute': {
      if (prompt.canCancel) return { response: Response.tribute(null) }
      const n = Math.max(prompt.min, 0)
      if (n > prompt.selects.length || n > prompt.max) return null
      return { response: Response.tribute(Array.from({ length: n }, (_, i) => i)), note: '被动对手必须解放怪兽，自动选择前几项' }
    }
    case 'counter': {
      let remain = prompt.count
      const counts: number[] = []
      for (const c of prompt.cards) {
        const take = Math.min(c.count, remain)
        counts.push(take)
        remain -= take
      }
      if (remain !== 0) return null
      return { response: Response.counter(counts), note: '被动对手需要取除指示物，自动选择' }
    }
    case 'sum': {
      if (prompt.selectMax !== 0) return null
      const n = Math.max(prompt.min, 0)
      if (n > prompt.selects.length || n > prompt.max) return null
      return { response: Response.sum(Array.from({ length: n }, (_, i) => i)), note: '被动对手需要选择卡牌，自动选择前几项' }
    }
    case 'sortCard':
    case 'sortChain': {
      const n = prompt.cards.length
      return { response: Response.sortCard(Array.from({ length: n }, (_, i) => i)), note: '被动对手需要排列卡牌顺序，自动按原顺序' }
    }
    case 'announceRace': {
      const bits: bigint[] = []
      for (let i = 0; i < 32 && bits.length < prompt.count; i++) {
        const b = 1n << BigInt(i)
        if ((BigInt(prompt.available) & b) !== 0n) bits.push(b)
      }
      if (bits.length < prompt.count) return null
      return { response: Response.announceRace(bits), note: '被动对手需要宣言种族，自动选择第一项' }
    }
    case 'announceAttrib': {
      const attrs: number[] = []
      for (let i = 0; i < 8 && attrs.length < prompt.count; i++) {
        const b = 1 << i
        if ((prompt.available & b) !== 0) attrs.push(b)
      }
      if (attrs.length < prompt.count) return null
      return { response: Response.announceAttrib(attrs), note: '被动对手需要宣言属性，自动选择第一项' }
    }
    case 'announceCard': {
      const code = pickCard?.(prompt.opcodes) ?? null
      if (!code) return null
      return { response: Response.announceCard(code), note: '被动对手需要宣言卡名，自动选择第一张符合条件的卡' }
    }
    case 'announceNumber': {
      if (!prompt.options.length) return null
      return { response: Response.announceNumber(prompt.options[0]), note: '被动对手需要宣言数值，自动选择第一项' }
    }
    case 'rps':
      return { response: Response.rps(2) }
    default:
      return null
  }
}

/** 基于卡牌数据库构造“宣言卡名”选择器（选择第一张匹配 opcode 且可用的卡） */
export function makeCardNamePicker(cards: OcgCardData[]): CardNamePicker {
  return (opcodes) => {
    for (const c of cards) {
      try {
        if (cardMatchesOpcode(c, opcodes)) return c.code
      } catch {
        // 忽略无法求值的 opcode 序列
      }
    }
    return null
  }
}
