// 集成测试用的“脚本化驾驶员”：按策略自动选择响应，驱动真实引擎完成指定操作序列。
import { OcgLocation, OcgProcessResult, cardMatchesOpcode, type OcgResponse } from 'ocgcore-wasm'
import type { TestDuel } from './node-env'
import type { CardDatabase } from '../../src/cards/card-db'
import { toOcgCardData } from '../../src/cards/binary'
import { Response, SelectBattleCMDAction, SelectIdleCMDAction, isPlaceDisabled, validateResponse, type Place } from '../../src/duel/protocol/encoder'
import type { CardRef, DuelEvent, DuelPrompt, DuelSnapshot, Seat } from '../../src/duel/state/types'

export interface PilotPolicy {
  /** 按优先顺序尝试发动的卡牌 ID */
  activate?: number[]
  /** 按优先顺序尝试通常召唤 / 特殊召唤 / 盖放的卡牌 ID */
  play?: number[]
  /** 优先盖放怪兽的卡牌 ID（在 play 之前尝试） */
  setMonsters?: number[]
  /** 优先盖放魔陷的卡牌 ID（在 play 之前尝试） */
  setSpells?: number[]
  /** 选择卡牌类提示（SELECT_CARD / SELECT_TRIBUTE / SELECT_SUM）时优先选择的卡牌 ID */
  pick?: number[]
  /** 非强制连锁响应时优先发动的卡牌 ID */
  chain?: number[]
  /** 是否进入战斗阶段并攻击 */
  battle?: boolean
  /** 攻击者优先顺序 */
  attack?: number[]
  /** 对效果是否发动 / 是否确认类提示统一回答“否” */
  answerNo?: boolean
  option?: number
  /** 改动表示形式（若有可选） */
  posChange?: boolean
  /** 达到该条件时停止 */
  stopWhen?: (prompt: DuelPrompt | null, snapshot: DuelSnapshot, duel: TestDuel) => boolean
  /** 仅当提示属于这些玩家时按策略操作；其他玩家一律放弃（默认双方都按策略操作） */
  seats?: Seat[]
  maxSteps?: number
  verbose?: boolean
}

export interface PilotResult {
  stopped: 'goal' | 'end' | 'stuck' | 'max'
  steps: number
  prompt: DuelPrompt | null
  snapshot: DuelSnapshot
  history: { kind: string; label: string; step: number }[]
  /** 本次 runPilot 过程中累积的全部引擎事件与消息类型 */
  events: DuelEvent[]
  messageTypes: number[]
}

function pickPlaces(mask: number, owner: Seat, count: number): Place[] | null {
  const out: Place[] = []
  const tryAdd = (player: Seat, location: number, sequence: number) => {
    if (out.length >= count) return
    const pl: Place = { player, location, sequence }
    if (!isPlaceDisabled(mask, pl, owner)) out.push(pl)
  }
  for (const seq of [5, 6]) tryAdd(owner, OcgLocation.MZONE, seq)
  for (let seq = 0; seq <= 4; seq++) tryAdd(owner, OcgLocation.MZONE, seq)
  for (let seq = 0; seq <= 4; seq++) tryAdd(owner, OcgLocation.SZONE, seq)
  tryAdd(owner, OcgLocation.SZONE, 5)
  for (const seq of [5, 6]) tryAdd((1 - owner) as Seat, OcgLocation.MZONE, seq)
  for (let seq = 0; seq <= 4; seq++) tryAdd((1 - owner) as Seat, OcgLocation.MZONE, seq)
  for (let seq = 0; seq <= 4; seq++) tryAdd((1 - owner) as Seat, OcgLocation.SZONE, seq)
  return out.length === count ? out : null
}

function firstMatches(refs: CardRef[], order: number[] | undefined): number {
  if (!order?.length) return -1
  for (const code of order) {
    const i = refs.findIndex((r) => r.code === code)
    if (i >= 0) return i
  }
  return -1
}

/** 从 refs 中按优先卡牌代码挑选 min..max 张（优先码不足时用其余候选补足到 min） */
function chooseIndices(refs: CardRef[], min: number, max: number, prefer: number[] | undefined): number[] | null {
  const chosen: number[] = []
  if (prefer?.length) {
    for (const code of prefer) {
      if (chosen.length >= max) break
      const i = refs.findIndex((r, idx) => r.code === code && !chosen.includes(idx))
      if (i >= 0) chosen.push(i)
    }
  }
  for (let i = 0; i < refs.length && chosen.length < min; i++) {
    if (!chosen.includes(i)) chosen.push(i)
  }
  if (chosen.length < min || chosen.length > max) return null
  return chosen
}

export function decide(prompt: DuelPrompt, snap: DuelSnapshot, policy: PilotPolicy, db: CardDatabase): OcgResponse | null {
  const seats = policy.seats
  if (seats && !seats.includes(prompt.player)) {
    // 非策略控制的玩家：放弃/结束
    switch (prompt.kind) {
      case 'chain': return prompt.forced && prompt.selects.length ? Response.chain(0) : Response.chain(null)
      case 'idle': return prompt.toEp ? Response.idle(SelectIdleCMDAction.TO_EP, null) : null
      case 'battle': return prompt.toEp ? Response.battle(SelectBattleCMDAction.TO_EP, null) : null
      case 'effectYn': return Response.effectYn(false)
      case 'yesNo': return Response.yesNo(false)
      default: return null
    }
  }
  switch (prompt.kind) {
    case 'idle': {
      // 1) 优先发动
      const act = firstMatches(prompt.activates, policy.activate)
      if (act >= 0) return Response.idle(SelectIdleCMDAction.SELECT_ACTIVATE, act)
      // 2) 优先盖放（显式指定时先于召唤）
      const setM = firstMatches(prompt.monsterSets, policy.setMonsters)
      if (setM >= 0) return Response.idle(SelectIdleCMDAction.SELECT_MONSTER_SET, setM)
      const setS = firstMatches(prompt.spellSets, policy.setSpells)
      if (setS >= 0) return Response.idle(SelectIdleCMDAction.SELECT_SPELL_SET, setS)
      // 3) 优先召唤/特召/盖放
      for (const key of ['SELECT_SUMMON', 'SELECT_SPECIAL_SUMMON', 'SELECT_MONSTER_SET', 'SELECT_SPELL_SET'] as const) {
        const list = key === 'SELECT_SUMMON' ? prompt.summons : key === 'SELECT_SPECIAL_SUMMON' ? prompt.specialSummons : key === 'SELECT_MONSTER_SET' ? prompt.monsterSets : prompt.spellSets
        const idx = firstMatches(list, policy.play)
        if (idx >= 0) return Response.idle(SelectIdleCMDAction[key], idx)
      }
      if (policy.posChange && prompt.posChanges.length) return Response.idle(SelectIdleCMDAction.SELECT_POS_CHANGE, 0)
      if (policy.battle && prompt.toBp) return Response.idle(SelectIdleCMDAction.TO_BP, null)
      // 3) 没有指定优先项时，若仍有可执行操作（且未要求结束）则执行第一个
      if (prompt.toEp) return Response.idle(SelectIdleCMDAction.TO_EP, null)
      if (prompt.toBp) return Response.idle(SelectIdleCMDAction.TO_BP, null)
      if (prompt.summons.length) return Response.idle(SelectIdleCMDAction.SELECT_SUMMON, 0)
      if (prompt.specialSummons.length) return Response.idle(SelectIdleCMDAction.SELECT_SPECIAL_SUMMON, 0)
      if (prompt.activates.length) return Response.idle(SelectIdleCMDAction.SELECT_ACTIVATE, 0)
      return null
    }
    case 'battle': {
      const ch = firstMatches(prompt.chains, policy.chain ?? policy.activate)
      if (ch >= 0) return Response.battle(SelectBattleCMDAction.SELECT_CHAIN, ch)
      if (policy.battle && prompt.attacks.length) {
        const idx = firstMatches(prompt.attacks, policy.attack)
        return Response.battle(SelectBattleCMDAction.SELECT_BATTLE, idx >= 0 ? idx : 0)
      }
      if (prompt.toM2) return Response.battle(SelectBattleCMDAction.TO_M2, null)
      if (prompt.toEp) return Response.battle(SelectBattleCMDAction.TO_EP, null)
      if (prompt.chains.length) return Response.battle(SelectBattleCMDAction.SELECT_CHAIN, 0)
      return null
    }
    case 'chain': {
      const idx = firstMatches(prompt.selects, policy.chain ?? policy.activate)
      if (prompt.forced) return prompt.selects.length ? Response.chain(idx >= 0 ? idx : 0) : null
      if (idx >= 0) return Response.chain(idx)
      return Response.chain(null)
    }
    case 'effectYn':
      return Response.effectYn(!policy.answerNo)
    case 'yesNo':
      return Response.yesNo(!policy.answerNo)
    case 'option':
      return Response.option(Math.min(policy.option ?? 0, Math.max(0, prompt.options.length - 1)))
    case 'card': {
      if (prompt.min === 0 && prompt.canCancel && !(policy.pick?.some((c) => prompt.selects.some((r) => r.code === c)))) return Response.card(null)
      const idx = chooseIndices(prompt.selects, prompt.min, prompt.max, policy.pick)
      return idx ? Response.card(idx) : null
    }
    case 'tribute': {
      if (prompt.canCancel && prompt.min === 0) return Response.tribute(null)
      const idx = chooseIndices(prompt.selects, prompt.min, prompt.max, policy.pick)
      return idx ? Response.tribute(idx) : null
    }
    case 'unselectCard': {
      if (prompt.canFinish) return Response.unselectCard(null)
      if (prompt.selectCards.length) {
        // 优先选择 pick 列表中靠前且尚未被选中的候选卡
        let idx = -1
        if (policy.pick?.length) {
          for (const code of policy.pick) {
            idx = prompt.selectCards.findIndex((r) => r.code === code)
            if (idx >= 0) break
          }
        }
        return Response.unselectCard(idx >= 0 ? idx : 0)
      }
      return prompt.canCancel ? Response.unselectCard(null) : null
    }
    case 'place':
    case 'disfield': {
      const places = pickPlaces(prompt.fieldMask, prompt.player, prompt.count)
      if (!places) return null
      return prompt.kind === 'place' ? Response.place(places) : Response.disfield(places)
    }
    case 'position': {
      for (const pos of [0x1, 0x4, 0x8, 0x2]) if (prompt.positions & pos) return Response.position(pos)
      return null
    }
    case 'counter': {
      let remain = prompt.count
      const counts: number[] = []
      for (const c of prompt.cards) { const take = Math.min(c.count, remain); counts.push(take); remain -= take }
      return remain === 0 ? Response.counter(counts) : null
    }
    case 'sum': {
      const idx = chooseIndices(prompt.selects, prompt.min, Math.max(prompt.max, prompt.min), policy.pick)
      return idx ? Response.sum(idx) : null
    }
    case 'sortCard':
    case 'sortChain':
      return Response.sortCard(prompt.cards.map((_, i) => i))
    case 'announceRace': {
      const bits: bigint[] = []
      for (let i = 0; i < 32 && bits.length < prompt.count; i++) { const b = 1n << BigInt(i); if ((BigInt(prompt.available) & b) !== 0n) bits.push(b) }
      return bits.length === prompt.count ? Response.announceRace(bits) : null
    }
    case 'announceAttrib': {
      const attrs: number[] = []
      for (let i = 0; i < 8 && attrs.length < prompt.count; i++) { const b = 1 << i; if ((prompt.available & b) !== 0) attrs.push(b) }
      return attrs.length === prompt.count ? Response.announceAttrib(attrs) : null
    }
    case 'announceCard': {
      for (const c of db.cards) {
        if (c.type & 0x4000) continue
        try { if (cardMatchesOpcode(toOcgCardData(c), prompt.opcodes as never)) return Response.announceCard(c.code) } catch { /* ignore */ }
      }
      return null
    }
    case 'announceNumber':
      return prompt.options.length ? Response.announceNumber(prompt.options[0]) : null
    case 'rps':
      return Response.rps(2)
    default:
      return null
  }
}

/** 驱动决斗直到 goal 满足 / 决斗结束 / 无法继续 */
export function runPilot(duel: TestDuel, db: CardDatabase, policy: PilotPolicy): PilotResult {
  const history: PilotResult['history'] = []
  const events: DuelEvent[] = []
  const messageTypes: number[] = []
  const maxSteps = policy.maxSteps ?? 120
  let steps = 0
  const collect = () => {
    events.push(...duel.current.events)
    for (const m of duel.current.messages) messageTypes.push(m.type)
  }
  for (;;) {
    // 每个决策点的消息/事件在进入循环时收集一次（此时 duel.current 对应本次推进结果）
    collect()
    const snap = duel.current.snapshot
    if (policy.stopWhen?.(duel.prompt, snap, duel)) return { stopped: 'goal', steps, prompt: duel.prompt, snapshot: snap, history, events, messageTypes }
    if (duel.current.status === OcgProcessResult.END) return { stopped: 'end', steps, prompt: null, snapshot: snap, history, events, messageTypes }
    if (steps >= maxSteps) return { stopped: 'max', steps, prompt: duel.prompt, snapshot: snap, history, events, messageTypes }
    const prompt = duel.prompt
    if (!prompt) return { stopped: 'stuck', steps, prompt: null, snapshot: snap, history, events, messageTypes }
    const resp = decide(prompt, snap, policy, db)
    if (!resp) return { stopped: 'stuck', steps, prompt, snapshot: snap, history, events, messageTypes }
    const err = validateResponse(prompt, resp)
    if (err) throw new Error(`驾驶策略生成了非法响应（${prompt.kind}）：${err}`)
    if (policy.verbose) console.log(`[pilot ${steps}] ${prompt.kind} P${prompt.player + 1}`, JSON.stringify(summarizePrompt(prompt)), '->', JSON.stringify(resp, (_, v) => (typeof v === 'bigint' ? v.toString() : v)))
    history.push({ kind: prompt.kind, label: `${prompt.kind}:${JSON.stringify(resp, (_, v) => (typeof v === 'bigint' ? v.toString() : v)).slice(0, 100)}`, step: duel.current.step })
    const before = duel.current.step
    duel.respond(resp)
    steps++
    if (duel.current.step <= before) throw new Error('引擎步数未推进')
    if (duel.current.retried) throw new Error(`引擎返回 RETRY：${prompt.kind} -> ${JSON.stringify(resp)}`)
  }
}

function summarizePrompt(p: DuelPrompt): unknown {
  if (p.kind === 'card') return { kind: p.kind, min: p.min, max: p.max, canCancel: p.canCancel, selects: p.selects.map((r) => `${r.code}@${r.controller}:${r.location}:${r.sequence}`), hint: p.hint }
  if (p.kind === 'chain') return { kind: p.kind, forced: p.forced, spe: p.speCount, selects: p.selects.map((r) => `${r.code}@${r.controller}:${r.location}:${r.sequence} ${r.description}`) }
  if (p.kind === 'unselectCard') return { kind: p.kind, canFinish: p.canFinish, sel: p.selectCards.map((r) => r.code), unsel: p.unselectCards.map((r) => r.code) }
  if (p.kind === 'idle') return { kind: p.kind, summons: p.summons.map((r) => r.code), sp: p.specialSummons.map((r) => r.code), acts: p.activates.map((r) => `${r.code}:${r.description}`), ms: p.monsterSets.map((r) => r.code), ss: p.spellSets.map((r) => r.code), toBp: p.toBp, toEp: p.toEp }
  if (p.kind === 'effectYn') return { kind: p.kind, card: p.card.code, desc: p.description }
  if (p.kind === 'yesNo') return { kind: p.kind, desc: p.description }
  return { kind: p.kind }
}
