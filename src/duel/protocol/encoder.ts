// 响应构造与校验。二进制编码由 ocgcore-wasm 的 createResponse 完成（与引擎版本绑定）。
// 校验规则对照 ygopro-core playerop.cpp 中各 Select* 处理器的返回值检查逻辑。
import {
  OcgResponseType, SelectIdleCMDAction, SelectBattleCMDAction, OcgLocation,
  type OcgResponse, type SelectFieldPlace,
} from 'ocgcore-wasm'
import type { DuelPrompt, Seat } from '../state/types'

export { OcgResponseType, SelectIdleCMDAction, SelectBattleCMDAction }

export type Place = { player: Seat; location: number; sequence: number }

export const Response = {
  idle(action: SelectIdleCMDAction, index: number | null = null): OcgResponse {
    return { type: OcgResponseType.SELECT_IDLECMD, action, index }
  },
  battle(action: SelectBattleCMDAction, index: number | null = null): OcgResponse {
    return { type: OcgResponseType.SELECT_BATTLECMD, action, index }
  },
  chain(index: number | null): OcgResponse {
    return { type: OcgResponseType.SELECT_CHAIN, index }
  },
  effectYn(yes: boolean): OcgResponse {
    return { type: OcgResponseType.SELECT_EFFECTYN, yes }
  },
  yesNo(yes: boolean): OcgResponse {
    return { type: OcgResponseType.SELECT_YESNO, yes }
  },
  option(index: number): OcgResponse {
    return { type: OcgResponseType.SELECT_OPTION, index }
  },
  card(indices: number[] | null): OcgResponse {
    return { type: OcgResponseType.SELECT_CARD, indicies: indices }
  },
  cardCodes(codes: number[] | null): OcgResponse {
    return { type: OcgResponseType.SELECT_CARD_CODES, codes }
  },
  unselectCard(index: number | null): OcgResponse {
    return { type: OcgResponseType.SELECT_UNSELECT_CARD, index }
  },
  place(places: Place[]): OcgResponse {
    return { type: OcgResponseType.SELECT_PLACE, places: places as SelectFieldPlace[] }
  },
  disfield(places: Place[]): OcgResponse {
    return { type: OcgResponseType.SELECT_DISFIELD, places: places as SelectFieldPlace[] }
  },
  position(position: number): OcgResponse {
    return { type: OcgResponseType.SELECT_POSITION, position: position as never }
  },
  tribute(indices: number[] | null): OcgResponse {
    return { type: OcgResponseType.SELECT_TRIBUTE, indicies: indices }
  },
  counter(counts: number[]): OcgResponse {
    return { type: OcgResponseType.SELECT_COUNTER, counters: counts }
  },
  sum(indices: number[]): OcgResponse {
    return { type: OcgResponseType.SELECT_SUM, indicies: indices }
  },
  sortCard(order: number[] | null): OcgResponse {
    return { type: OcgResponseType.SORT_CARD, order }
  },
  announceRace(races: bigint[]): OcgResponse {
    return { type: OcgResponseType.ANNOUNCE_RACE, races: races as never }
  },
  announceAttrib(attributes: number[]): OcgResponse {
    return { type: OcgResponseType.ANNOUNCE_ATTRIB, attributes: attributes as never }
  },
  announceCard(card: number): OcgResponse {
    return { type: OcgResponseType.ANNOUNCE_CARD, card }
  },
  announceNumber(value: number): OcgResponse {
    return { type: OcgResponseType.ANNOUNCE_NUMBER, value }
  },
  rps(value: 1 | 2 | 3): OcgResponse {
    return { type: OcgResponseType.ROCK_PAPER_SCISSORS, value }
  },
}

function inRange(i: number | null | undefined, len: number): boolean {
  return typeof i === 'number' && Number.isInteger(i) && i >= 0 && i < len
}

function uniqueInRange(arr: number[], len: number): boolean {
  if (!Array.isArray(arr)) return false
  const seen = new Set<number>()
  for (const i of arr) {
    if (!inRange(i, len) || seen.has(i)) return false
    seen.add(i)
  }
  return true
}

/** SELECT_PLACE / SELECT_DISFIELD 的 field_mask 位定义（见 playerop.cpp SelectPlace） */
export function placeBit(player: Seat, location: number, sequence: number, owner: Seat): number {
  const isMzone = (location & OcgLocation.MZONE) !== 0
  const isSzone = (location & OcgLocation.SZONE) !== 0
  const shift = (player === owner ? 0 : 16) + (isMzone ? 0 : 8)
  return 1 << (shift + sequence)
}

export function isPlaceDisabled(fieldMask: number, place: Place, owner: Seat): boolean {
  return (fieldMask & placeBit(place.player, place.location, place.sequence, owner)) !== 0
}

/** 校验响应是否满足当前提示。返回 null 表示合法，否则返回中文错误说明 */
export function validateResponse(prompt: DuelPrompt, response: OcgResponse): string | null {
  switch (prompt.kind) {
    case 'idle': {
      if (response.type !== OcgResponseType.SELECT_IDLECMD) return '响应类型不匹配（应为 SELECT_IDLECMD）'
      switch (response.action) {
        case SelectIdleCMDAction.SELECT_SUMMON:
          return inRange(response.index, prompt.summons.length) ? null : '通常召唤的卡牌索引无效'
        case SelectIdleCMDAction.SELECT_SPECIAL_SUMMON:
          return inRange(response.index, prompt.specialSummons.length) ? null : '特殊召唤的卡牌索引无效'
        case SelectIdleCMDAction.SELECT_POS_CHANGE:
          return inRange(response.index, prompt.posChanges.length) ? null : '表示形式变更的卡牌索引无效'
        case SelectIdleCMDAction.SELECT_MONSTER_SET:
          return inRange(response.index, prompt.monsterSets.length) ? null : '盖放怪兽的卡牌索引无效'
        case SelectIdleCMDAction.SELECT_SPELL_SET:
          return inRange(response.index, prompt.spellSets.length) ? null : '盖放魔陷的卡牌索引无效'
        case SelectIdleCMDAction.SELECT_ACTIVATE:
          return inRange(response.index, prompt.activates.length) ? null : '发动效果的索引无效'
        case SelectIdleCMDAction.TO_BP:
          return prompt.toBp ? null : '当前不能进入战斗阶段'
        case SelectIdleCMDAction.TO_EP:
          return prompt.toEp ? null : '当前不能结束回合'
        case SelectIdleCMDAction.SHUFFLE:
          return prompt.shuffle ? null : '当前不能洗切卡组'
        default:
          return '未知的操作类型'
      }
    }
    case 'battle': {
      if (response.type !== OcgResponseType.SELECT_BATTLECMD) return '响应类型不匹配（应为 SELECT_BATTLECMD）'
      switch (response.action) {
        case SelectBattleCMDAction.SELECT_CHAIN:
          return inRange(response.index, prompt.chains.length) ? null : '发动效果的索引无效'
        case SelectBattleCMDAction.SELECT_BATTLE:
          return inRange(response.index, prompt.attacks.length) ? null : '攻击宣言的索引无效'
        case SelectBattleCMDAction.TO_M2:
          return prompt.toM2 ? null : '当前不能进入主要阶段 2'
        case SelectBattleCMDAction.TO_EP:
          return prompt.toEp ? null : '当前不能结束回合'
        default:
          return '未知的战斗阶段操作'
      }
    }
    case 'chain': {
      if (response.type !== OcgResponseType.SELECT_CHAIN) return '响应类型不匹配（应为 SELECT_CHAIN）'
      if (response.index === null) return prompt.forced ? '必须发动一个效果作为连锁' : null
      return inRange(response.index, prompt.selects.length) ? null : '连锁索引无效'
    }
    case 'effectYn':
      return response.type === OcgResponseType.SELECT_EFFECTYN ? null : '响应类型不匹配（应为 SELECT_EFFECTYN）'
    case 'yesNo':
      return response.type === OcgResponseType.SELECT_YESNO ? null : '响应类型不匹配（应为 SELECT_YESNO）'
    case 'option':
      return response.type === OcgResponseType.SELECT_OPTION && inRange(response.index, prompt.options.length) ? null : '选项索引无效'
    case 'card': {
      if (response.type !== OcgResponseType.SELECT_CARD) return '响应类型不匹配（应为 SELECT_CARD）'
      if (response.indicies === null) return prompt.canCancel ? null : '该选择不可取消'
      const n = response.indicies.length
      if (n < prompt.min || n > prompt.max) return `需要选择 ${prompt.min}~${prompt.max} 张卡牌`
      return uniqueInRange(response.indicies, prompt.selects.length) ? null : '所选卡牌索引无效或重复'
    }
    case 'unselectCard': {
      if (response.type !== OcgResponseType.SELECT_UNSELECT_CARD) return '响应类型不匹配（应为 SELECT_UNSELECT_CARD）'
      if (response.index === null) return prompt.canCancel || prompt.canFinish ? null : '当前不可取消或结束选择'
      const total = prompt.selectCards.length + prompt.unselectCards.length
      return inRange(response.index, total) ? null : '所选卡牌索引无效'
    }
    case 'place':
    case 'disfield': {
      const expected = prompt.kind === 'place' ? OcgResponseType.SELECT_PLACE : OcgResponseType.SELECT_DISFIELD
      if (response.type !== expected) return '响应类型不匹配'
      const places = response.places as Place[]
      if (places.length !== prompt.count) return `需要选择 ${prompt.count} 个区域`
      const used = new Set<string>()
      for (const pl of places) {
        if (pl.player !== 0 && pl.player !== 1) return '区域所属玩家无效'
        const mz = pl.location === OcgLocation.MZONE
        const sz = pl.location === OcgLocation.SZONE
        if (!mz && !sz) return '区域类型无效'
        if (mz && (pl.sequence < 0 || pl.sequence > 6)) return '怪兽区编号无效'
        if (sz && (pl.sequence < 0 || pl.sequence > 4)) return '魔陷区编号无效'
        const key = `${pl.player}:${pl.location}:${pl.sequence}`
        if (used.has(key)) return '不能重复选择同一区域'
        used.add(key)
        if (isPlaceDisabled(prompt.fieldMask, pl, prompt.player)) return '该区域不可选择'
      }
      return null
    }
    case 'position': {
      if (response.type !== OcgResponseType.SELECT_POSITION) return '响应类型不匹配（应为 SELECT_POSITION）'
      const pos = response.position
      if (pos !== 0x1 && pos !== 0x2 && pos !== 0x4 && pos !== 0x8) return '表示形式无效'
      return (pos & prompt.positions) !== 0 ? null : '引擎不允许选择该表示形式'
    }
    case 'tribute': {
      if (response.type !== OcgResponseType.SELECT_TRIBUTE) return '响应类型不匹配（应为 SELECT_TRIBUTE）'
      if (response.indicies === null) return prompt.canCancel ? null : '必须选择解放的卡牌'
      const n = response.indicies.length
      if (n < prompt.min || n > prompt.max) return `需要解放 ${prompt.min}~${prompt.max} 张卡牌`
      return uniqueInRange(response.indicies, prompt.selects.length) ? null : '所选卡牌索引无效或重复'
    }
    case 'counter': {
      if (response.type !== OcgResponseType.SELECT_COUNTER) return '响应类型不匹配（应为 SELECT_COUNTER）'
      if (response.counters.length !== prompt.cards.length) return '指示物数量列表长度不匹配'
      let total = 0
      for (let i = 0; i < response.counters.length; i++) {
        const c = response.counters[i]
        if (!Number.isInteger(c) || c < 0 || c > prompt.cards[i].count) return '指示物数量超出范围'
        total += c
      }
      return total === prompt.count ? null : `需要取除共计 ${prompt.count} 个指示物`
    }
    case 'sum': {
      if (response.type !== OcgResponseType.SELECT_SUM) return '响应类型不匹配（应为 SELECT_SUM）'
      if (!uniqueInRange(response.indicies, prompt.selects.length)) return '所选卡牌索引无效或重复'
      if (prompt.selectMax === 0) {
        const n = response.indicies.length
        if (n < prompt.min || n > prompt.max) return `需要选择 ${prompt.min}~${prompt.max} 张卡牌`
      }
      return null
    }
    case 'sortCard':
    case 'sortChain': {
      if (response.type !== OcgResponseType.SORT_CARD) return '响应类型不匹配（应为 SORT_CARD）'
      if (response.order === null) return '必须给出排列顺序'
      const n = prompt.cards.length
      if (response.order.length !== n) return '排列顺序长度不匹配'
      const seen = new Set(response.order)
      if (seen.size !== n || response.order.some((i) => !inRange(i, n))) return '排列顺序无效'
      return null
    }
    case 'announceRace': {
      if (response.type !== OcgResponseType.ANNOUNCE_RACE) return '响应类型不匹配（应为 ANNOUNCE_RACE）'
      if (response.races.length !== prompt.count) return `需要宣言 ${prompt.count} 个种族`
      let mask = 0n
      for (const r of response.races) mask |= r
      return mask !== 0n && (mask & ~BigInt(prompt.available)) === 0n && response.races.every((r) => (r & (r - 1n)) === 0n) ? null : '宣言的种族无效'
    }
    case 'announceAttrib': {
      if (response.type !== OcgResponseType.ANNOUNCE_ATTRIB) return '响应类型不匹配（应为 ANNOUNCE_ATTRIB）'
      if (response.attributes.length !== prompt.count) return `需要宣言 ${prompt.count} 个属性`
      let mask = 0
      for (const a of response.attributes) {
        if ((a & (a - 1)) !== 0) return '属性必须是单个属性'
        mask |= a
      }
      return mask !== 0 && (mask & ~prompt.available) === 0 ? null : '宣言的属性无效'
    }
    case 'announceCard': {
      if (response.type !== OcgResponseType.ANNOUNCE_CARD) return '响应类型不匹配（应为 ANNOUNCE_CARD）'
      return response.card > 0 ? null : '宣言的卡牌无效'
    }
    case 'announceNumber': {
      if (response.type !== OcgResponseType.ANNOUNCE_NUMBER) return '响应类型不匹配（应为 ANNOUNCE_NUMBER）'
      return prompt.options.includes(response.value) ? null : '宣言的数值不在可选范围内'
    }
    case 'rps': {
      if (response.type !== OcgResponseType.ROCK_PAPER_SCISSORS) return '响应类型不匹配'
      return response.value === 1 || response.value === 2 || response.value === 3 ? null : '猜拳值无效'
    }
  }
}

/** 判断响应是否构成“放弃/跳过”语义（被动对手策略和日志使用） */
export function isPassResponse(prompt: DuelPrompt, response: OcgResponse): boolean {
  if (prompt.kind === 'chain') return response.type === OcgResponseType.SELECT_CHAIN && response.index === null
  if (prompt.kind === 'idle') {
    return response.type === OcgResponseType.SELECT_IDLECMD && (response.action === SelectIdleCMDAction.TO_EP || response.action === SelectIdleCMDAction.TO_BP)
  }
  if (prompt.kind === 'battle') {
    return response.type === OcgResponseType.SELECT_BATTLECMD && (response.action === SelectBattleCMDAction.TO_EP || response.action === SelectBattleCMDAction.TO_M2)
  }
  if (prompt.kind === 'effectYn') return response.type === OcgResponseType.SELECT_EFFECTYN && !response.yes
  if (prompt.kind === 'yesNo') return response.type === OcgResponseType.SELECT_YESNO && !response.yes
  return false
}
