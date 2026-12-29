// 引擎快照构建：在决策点通过引擎查询获得权威状态。
// 所有区域内容、表示形式、攻守、素材、指示物、连锁均直接来自 OCGCore 查询原始缓冲区，
// 由 protocol/query-codec.ts 解码（不依赖 ocgcore-wasm 0.1.7 中有缺陷的 readQuery）。
import { OcgLocation, OcgPosition } from 'ocgcore-wasm'
import type { EngineSession } from '../engine/host'
import { ALL_QUERY_FLAGS, decodeQueryLocation, type DecodedCardQuery } from '../protocol/query-codec'
import type { CardInstance, ChainLinkSnapshot, DuelMeta, DuelSnapshot, PlayerSnapshot, Seat } from './types'

/** 查询卡牌的全部属性（含 TYPE；解码由本项目的 query-codec 完成） */
export const FULL_QUERY_FLAGS: number = ALL_QUERY_FLAGS

function toInstance(info: DecodedCardQuery | null | undefined, controller: Seat, location: number, sequence: number, overlayCount: number, overlaySequence = 0): CardInstance | null {
  if (!info || info.code === undefined) return null
  const position = info.position ?? 0
  const counters = info.counters && Object.keys(info.counters).length ? { ...info.counters } : null
  return {
    key: `${controller}:${location}:${sequence}${overlaySequence ? `:${overlaySequence}` : ''}`,
    code: info.code,
    controller,
    location,
    sequence,
    position,
    overlaySequence,
    owner: (info.owner ?? controller) as Seat,
    faceUp: (position & OcgPosition.FACEUP) !== 0,
    attack: info.attack ?? 0,
    defense: info.defense ?? 0,
    baseAttack: info.baseAttack ?? info.attack ?? 0,
    baseDefense: info.baseDefense ?? info.defense ?? 0,
    level: info.level ?? 0,
    rank: info.rank ?? 0,
    linkRating: info.link?.rating ?? 0,
    linkMarker: info.link?.marker ?? 0,
    attribute: info.attribute ?? 0,
    race: info.race ?? 0,
    type: info.type ?? 0,
    lscale: info.leftScale ?? 0,
    rscale: info.rightScale ?? 0,
    counters,
    overlayCards: info.overlayCards ? [...info.overlayCards] : null,
    overlayCount,
    isPublic: info.isPublic ?? false,
    isHidden: info.isHidden ?? false,
    status: info.status ?? 0,
    reason: info.reason ?? 0,
  }
}

function queryZone(session: EngineSession, controller: Seat, location: number): (DecodedCardQuery | null)[] {
  try {
    const buf = session.rawQueryLocation(controller, location, FULL_QUERY_FLAGS)
    return decodeQueryLocation(buf)
  } catch {
    return []
  }
}

export function buildSnapshot(session: EngineSession, meta: DuelMeta, typeOf?: (code: number) => number | undefined): DuelSnapshot {
  const field = session.queryField()
  const players: PlayerSnapshot[] = []
  let emzone: [CardInstance | null, CardInstance | null] = [null, null]

  for (let p = 0 as Seat; p <= 1; p = (p + 1) as Seat) {
    const fp = field.players[p] as unknown as {
      lp?: number
      monsters: ({ position: number; materials: number } | null)[]
      spells: ({ position: number; materials: number } | null)[]
      deck_size: number
      hand_size: number
      grave_size: number
      banish_size: number
      extra_size: number
      extra_faceup_count: number
    }

    // 手牌
    const handRaw = queryZone(session, p, OcgLocation.HAND)
    const hand: CardInstance[] = []
    handRaw.forEach((info, i) => {
      const inst = toInstance(info, p, OcgLocation.HAND, i, 0)
      if (inst) hand.push(inst)
    })

    // 主卡组（引擎 list_main 顺序为底→顶，展示为顶→底）
    const deckRaw = queryZone(session, p, OcgLocation.DECK)
    const deck: CardInstance[] = []
    for (let i = deckRaw.length - 1; i >= 0; i--) {
      const inst = toInstance(deckRaw[i], p, OcgLocation.DECK, i, 0)
      if (inst) {
        inst.sequence = deckRaw.length - 1 - i
        inst.key = `${p}:${OcgLocation.DECK}:${inst.sequence}`
        deck.push(inst)
      }
    }

    // 额外卡组
    const extraRaw = queryZone(session, p, OcgLocation.EXTRA)
    const extra: CardInstance[] = []
    extraRaw.forEach((info, i) => {
      const inst = toInstance(info, p, OcgLocation.EXTRA, i, 0)
      if (inst) extra.push(inst)
    })

    // 墓地 / 除外
    const grave = queryZone(session, p, OcgLocation.GRAVE).map((info, i) => toInstance(info, p, OcgLocation.GRAVE, i, 0)).filter(Boolean) as CardInstance[]
    const banished = queryZone(session, p, OcgLocation.REMOVED).map((info, i) => toInstance(info, p, OcgLocation.REMOVED, i, 0)).filter(Boolean) as CardInstance[]

    // 怪兽区（0..4 主要怪兽区，5..6 额外怪兽区，双方共用同一物理格）
    const mzoneRaw = queryZone(session, p, OcgLocation.MZONE)
    const mzone: (CardInstance | null)[] = [null, null, null, null, null]
    const em: [CardInstance | null, CardInstance | null] = [null, null]
    for (let seq = 0; seq < 7; seq++) {
      const info = mzoneRaw[seq]
      const materials = fp.monsters?.[seq]?.materials ?? 0
      if (seq < 5) {
        mzone[seq] = toInstance(info, p, OcgLocation.MZONE, seq, materials)
      } else if (info) {
        em[seq - 5] = toInstance(info, p, OcgLocation.MZONE, seq, materials)
      }
    }
    if (p === 0) emzone = [em[0], em[1]]
    else emzone = [emzone[0] ?? em[0], emzone[1] ?? em[1]]

    // 魔陷区（0..4 为魔陷/灵摆区，5 为场地魔法区，存放在 engine 的 spells[5]）
    const szoneRaw = queryZone(session, p, OcgLocation.SZONE)
    const szone: (CardInstance | null)[] = [null, null, null, null, null]
    let fzone: CardInstance | null = null
    for (let seq = 0; seq < Math.min(8, szoneRaw.length); seq++) {
      const info = szoneRaw[seq]
      const materials = fp.spells?.[seq]?.materials ?? 0
      if (seq < 5) szone[seq] = toInstance(info, p, OcgLocation.SZONE, seq, materials)
      else if (seq === 5 && info) {
        const inst = toInstance(info, p, OcgLocation.FZONE, seq, materials)
        if (inst) {
          inst.sequence = 0
          inst.key = `${p}:${OcgLocation.FZONE}:0`
        }
        fzone = inst
      }
    }

    players.push({
      // 引擎以 u32 返回 LP；转换为有符号整数（伤害溢出时可能为负值）
      lp: (fp.lp ?? 0) | 0,
      hand,
      deck,
      deckCount: fp.deck_size,
      extra,
      extraFaceUpCount: fp.extra_faceup_count ?? 0,
      grave,
      banished,
      mzone,
      szone,
      fzone,
      // MR5 规则下灵摆区即魔陷区 0、4 号位
      pzone: [szone[0], szone[4]],
    })
  }

  const chain: ChainLinkSnapshot[] = field.chain.map((c, i) => ({
    chainLink: i + 1,
    code: c.code,
    controller: c.controller,
    location: c.location,
    sequence: c.sequence,
    position: c.position ?? 0,
    description: c.description?.toString() ?? '0',
    triggeringController: c.triggering_controller,
    triggeringLocation: c.triggering_location,
    triggeringSequence: c.triggering_sequence,
  }))
  void typeOf
  return {
    turn: meta.turn,
    turnPlayer: meta.turnPlayer,
    phase: meta.phase,
    winner: meta.winner,
    players: [players[0], players[1]],
    emzone,
    chain,
    flags: '0x' + field.flags.toString(16),
  }
}

export function emptyPlayerSnapshot(lp = 8000): PlayerSnapshot {
  return {
    lp,
    hand: [],
    deck: [],
    deckCount: 0,
    extra: [],
    extraFaceUpCount: 0,
    grave: [],
    banished: [],
    mzone: [null, null, null, null, null],
    szone: [null, null, null, null, null],
    fzone: null,
    pzone: [null, null],
  }
}

export function emptySnapshot(lp0 = 8000, lp1 = 8000): DuelSnapshot {
  return {
    turn: 0,
    turnPlayer: 0,
    phase: 0,
    winner: null,
    players: [emptyPlayerSnapshot(lp0), emptyPlayerSnapshot(lp1)],
    emzone: [null, null],
    chain: [],
    flags: '0x0',
  }
}
