// 将引擎的请求类消息转换为与 UI 解耦的提示模型（DuelPrompt）。
// 只做字段重命名与描述文本解析，不改变任何规则含义。
import type { OcgMessage } from 'ocgcore-wasm'
import { OcgMessageType } from 'ocgcore-wasm'
import type {
  AnnounceAttribPrompt, AnnounceCardPrompt, AnnounceNumberPrompt, AnnounceRacePrompt, BattlePrompt,
  CardPrompt, CardRef, ChainPrompt, CounterPrompt, DuelPrompt, EffectYnPrompt, IdlePrompt, OptionPrompt,
  PlacePrompt, PositionPrompt, RpsPrompt, Seat, SortCardPrompt, SumPrompt, TributePrompt, UnselectCardPrompt, YesNoPrompt,
} from '../state/types'

export type DescriptionResolver = (desc: bigint, ctx?: { cardCode?: number; location?: number; number?: number }) => string

type Loc = { code: number; controller: number; location: number; sequence: number; position?: number; overlay_sequence?: number }

function ref(c: Loc): CardRef {
  return {
    code: c.code,
    controller: c.controller as Seat,
    location: c.location,
    sequence: c.sequence,
    position: c.position,
    overlaySequence: c.overlay_sequence,
  }
}

/** 卡牌专属效果简述编号（description 高位为卡密且等于该卡时，低位即 strings 编号） */
function descIndexFor(desc: bigint | undefined, code: number): number | undefined {
  if (!desc) return undefined
  const cardCode = Number(desc >> 20n)
  if (cardCode === 0 || cardCode !== code) return undefined
  return Number(desc & 0xfffffn)
}

/** 将请求类消息转换为提示；非请求消息返回 null */
export function buildPrompt(msg: OcgMessage, step: number, describe: DescriptionResolver): DuelPrompt | null {
  switch (msg.type) {
    case OcgMessageType.SELECT_IDLECMD: {
      const p: IdlePrompt = {
        kind: 'idle', messageType: msg.type, player: msg.player as Seat, step,
        summons: msg.summons.map(ref),
        specialSummons: msg.special_summons.map(ref),
        posChanges: msg.pos_changes.map(ref),
        monsterSets: msg.monster_sets.map(ref),
        spellSets: msg.spell_sets.map(ref),
        activates: msg.activates.map((c) => ({ ...ref(c), description: describe(c.description, { cardCode: c.code, location: c.location }), descIndex: descIndexFor(c.description, c.code) })),
        toBp: msg.to_bp, toEp: msg.to_ep, shuffle: msg.shuffle,
      }
      return p
    }
    case OcgMessageType.SELECT_BATTLECMD: {
      const p: BattlePrompt = {
        kind: 'battle', messageType: msg.type, player: msg.player as Seat, step,
        chains: msg.chains.map((c) => ({ ...ref(c), description: describe(c.description, { cardCode: c.code, location: c.location }), descIndex: descIndexFor(c.description, c.code) })),
        attacks: msg.attacks.map((c) => ({ ...ref(c), canDirect: c.can_direct })),
        toM2: msg.to_m2, toEp: msg.to_ep,
      }
      return p
    }
    case OcgMessageType.SELECT_CHAIN: {
      const p: ChainPrompt = {
        kind: 'chain', messageType: msg.type, player: msg.player as Seat, step,
        selects: msg.selects.map((c) => ({ ...ref(c), description: describe(c.description, { cardCode: c.code, location: c.location }), descIndex: descIndexFor(c.description, c.code) })),
        forced: msg.forced, speCount: msg.spe_count, hintTiming: msg.hint_timing, hintTimingOther: msg.hint_timing_other,
      }
      return p
    }
    case OcgMessageType.SELECT_EFFECTYN: {
      const p: EffectYnPrompt = {
        kind: 'effectYn', messageType: msg.type, player: msg.player as Seat, step,
        card: ref(msg), description: describe(msg.description, { cardCode: msg.code, location: msg.location }), descIndex: descIndexFor(msg.description, msg.code),
      }
      return p
    }
    case OcgMessageType.SELECT_YESNO: {
      const p: YesNoPrompt = { kind: 'yesNo', messageType: msg.type, player: msg.player as Seat, step, description: describe(msg.description) }
      return p
    }
    case OcgMessageType.SELECT_OPTION: {
      const p: OptionPrompt = { kind: 'option', messageType: msg.type, player: msg.player as Seat, step, options: msg.options.map((o) => describe(o)) }
      return p
    }
    case OcgMessageType.SELECT_CARD: {
      const p: CardPrompt = {
        kind: 'card', messageType: msg.type, player: msg.player as Seat, step,
        canCancel: msg.can_cancel, min: msg.min, max: msg.max, selects: msg.selects.map(ref),
      }
      return p
    }
    case OcgMessageType.SELECT_UNSELECT_CARD: {
      const p: UnselectCardPrompt = {
        kind: 'unselectCard', messageType: msg.type, player: msg.player as Seat, step,
        canFinish: msg.can_finish, canCancel: msg.can_cancel, min: msg.min, max: msg.max,
        selectCards: msg.select_cards.map(ref), unselectCards: msg.unselect_cards.map(ref),
      }
      return p
    }
    case OcgMessageType.SELECT_PLACE:
    case OcgMessageType.SELECT_DISFIELD: {
      const p: PlacePrompt = {
        kind: msg.type === OcgMessageType.SELECT_PLACE ? 'place' : 'disfield',
        messageType: msg.type, player: msg.player as Seat, step, count: msg.count, fieldMask: msg.field_mask,
      }
      return p
    }
    case OcgMessageType.SELECT_POSITION: {
      const p: PositionPrompt = { kind: 'position', messageType: msg.type, player: msg.player as Seat, step, code: msg.code, positions: msg.positions }
      return p
    }
    case OcgMessageType.SELECT_TRIBUTE: {
      const p: TributePrompt = {
        kind: 'tribute', messageType: msg.type, player: msg.player as Seat, step,
        canCancel: msg.can_cancel, min: msg.min, max: msg.max,
        selects: msg.selects.map((c) => ({ ...ref(c), releaseParam: c.release_param })),
      }
      return p
    }
    case OcgMessageType.SELECT_COUNTER: {
      const p: CounterPrompt = {
        kind: 'counter', messageType: msg.type, player: msg.player as Seat, step,
        counterType: msg.counter_type, count: msg.count,
        cards: msg.cards.map((c) => ({ ...ref(c), count: c.count })),
      }
      return p
    }
    case OcgMessageType.SELECT_SUM: {
      const p: SumPrompt = {
        kind: 'sum', messageType: msg.type, player: msg.player as Seat, step,
        selectMax: msg.select_max, amount: msg.amount, min: msg.min, max: msg.max,
        selectsMust: msg.selects_must.map((c) => ({ ...ref(c), amount: c.amount })),
        selects: msg.selects.map((c) => ({ ...ref(c), amount: c.amount })),
      }
      return p
    }
    case OcgMessageType.SORT_CARD: {
      const p: SortCardPrompt = { kind: 'sortCard', messageType: msg.type, player: msg.player as Seat, step, cards: msg.cards.map(ref) }
      return p
    }
    case OcgMessageType.SORT_CHAIN: {
      const p: SortCardPrompt = { kind: 'sortChain', messageType: msg.type, player: msg.player as Seat, step, cards: msg.cards.map(ref) }
      return p
    }
    case OcgMessageType.ANNOUNCE_RACE: {
      const p: AnnounceRacePrompt = { kind: 'announceRace', messageType: msg.type, player: msg.player as Seat, step, count: msg.count, available: Number(msg.available) }
      return p
    }
    case OcgMessageType.ANNOUNCE_ATTRIB: {
      const p: AnnounceAttribPrompt = { kind: 'announceAttrib', messageType: msg.type, player: msg.player as Seat, step, count: msg.count, available: Number(msg.available) }
      return p
    }
    case OcgMessageType.ANNOUNCE_CARD: {
      const p: AnnounceCardPrompt = { kind: 'announceCard', messageType: msg.type, player: msg.player as Seat, step, opcodes: msg.opcodes }
      return p
    }
    case OcgMessageType.ANNOUNCE_NUMBER: {
      const p: AnnounceNumberPrompt = { kind: 'announceNumber', messageType: msg.type, player: msg.player as Seat, step, options: msg.options.map((o) => Number(o)) }
      return p
    }
    case OcgMessageType.ROCK_PAPER_SCISSORS: {
      const p: RpsPrompt = { kind: 'rps', messageType: msg.type, player: msg.player as Seat, step }
      return p
    }
    default:
      return null
  }
}
