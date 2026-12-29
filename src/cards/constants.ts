// 卡牌数据位标志与中文名称表。位值来源：vendors/ygopro-core ocgapi_constants.h 与 ocgcore-wasm type_core.ts。

export const CardType = {
  MONSTER: 0x1,
  SPELL: 0x2,
  TRAP: 0x4,
  NORMAL: 0x10,
  EFFECT: 0x20,
  FUSION: 0x40,
  RITUAL: 0x80,
  TRAPMONSTER: 0x100,
  SPIRIT: 0x200,
  UNION: 0x400,
  GEMINI: 0x800,
  TUNER: 0x1000,
  SYNCHRO: 0x2000,
  TOKEN: 0x4000,
  MAXIMUM: 0x8000,
  QUICKPLAY: 0x10000,
  CONTINUOUS: 0x20000,
  EQUIP: 0x40000,
  FIELD: 0x80000,
  COUNTER: 0x100000,
  FLIP: 0x200000,
  TOON: 0x400000,
  XYZ: 0x800000,
  PENDULUM: 0x1000000,
  SPSUMMON: 0x2000000,
  LINK: 0x4000000,
} as const

export const DuelLocation = {
  DECK: 0x01,
  HAND: 0x02,
  MZONE: 0x04,
  SZONE: 0x08,
  GRAVE: 0x10,
  REMOVED: 0x20,
  EXTRA: 0x40,
  OVERLAY: 0x80,
  FZONE: 0x100,
  PZONE: 0x200,
  ONFIELD: 0x0c,
} as const

export const DuelPosition = {
  FACEUP_ATTACK: 0x1,
  FACEDOWN_ATTACK: 0x2,
  FACEUP_DEFENSE: 0x4,
  FACEDOWN_DEFENSE: 0x8,
  FACEUP: 0x5,
  FACEDOWN: 0xa,
  ATTACK: 0x3,
  DEFENSE: 0xc,
} as const

export const DuelPhase = {
  DRAW: 0x01,
  STANDBY: 0x02,
  MAIN1: 0x04,
  BATTLE_START: 0x08,
  BATTLE_STEP: 0x10,
  DAMAGE: 0x20,
  DAMAGE_CAL: 0x40,
  BATTLE: 0x80,
  MAIN2: 0x100,
  END: 0x200,
} as const

export const PHASE_NAMES: Record<number, string> = {
  [DuelPhase.DRAW]: '抽卡阶段',
  [DuelPhase.STANDBY]: '准备阶段',
  [DuelPhase.MAIN1]: '主要阶段 1',
  [DuelPhase.BATTLE_START]: '战斗阶段',
  [DuelPhase.BATTLE_STEP]: '战斗步骤',
  [DuelPhase.DAMAGE]: '伤害步骤',
  [DuelPhase.DAMAGE_CAL]: '伤害计算',
  [DuelPhase.BATTLE]: '战斗阶段',
  [DuelPhase.MAIN2]: '主要阶段 2',
  [DuelPhase.END]: '结束阶段',
}

export interface FlagLabel {
  bit: number
  zh: string
}

/** 怪兽属性（与 OcgAttribute 一致） */
export const ATTRIBUTE_LIST: FlagLabel[] = [
  { bit: 0x01, zh: '地' },
  { bit: 0x02, zh: '水' },
  { bit: 0x04, zh: '炎' },
  { bit: 0x08, zh: '风' },
  { bit: 0x10, zh: '光' },
  { bit: 0x20, zh: '暗' },
  { bit: 0x40, zh: '神' },
]

/** 怪兽种族（与 OcgRace 一致；前 26 种为 OCG/TCG 常规种族，其后为 Rush Duel 追加） */
export const RACE_LIST: { bit: bigint; zh: string }[] = [
  { bit: 0x1n, zh: '战士族' },
  { bit: 0x2n, zh: '魔法师族' },
  { bit: 0x4n, zh: '天使族' },
  { bit: 0x8n, zh: '恶魔族' },
  { bit: 0x10n, zh: '不死族' },
  { bit: 0x20n, zh: '机械族' },
  { bit: 0x40n, zh: '水族' },
  { bit: 0x80n, zh: '炎族' },
  { bit: 0x100n, zh: '岩石族' },
  { bit: 0x200n, zh: '鸟兽族' },
  { bit: 0x400n, zh: '植物族' },
  { bit: 0x800n, zh: '昆虫族' },
  { bit: 0x1000n, zh: '雷族' },
  { bit: 0x2000n, zh: '龙族' },
  { bit: 0x4000n, zh: '兽族' },
  { bit: 0x8000n, zh: '兽战士族' },
  { bit: 0x10000n, zh: '恐龙族' },
  { bit: 0x20000n, zh: '鱼族' },
  { bit: 0x40000n, zh: '海龙族' },
  { bit: 0x80000n, zh: '爬虫类族' },
  { bit: 0x100000n, zh: '念动力族' },
  { bit: 0x200000n, zh: '幻神兽族' },
  { bit: 0x400000n, zh: '创造神族' },
  { bit: 0x800000n, zh: '幻龙族' },
  { bit: 0x1000000n, zh: '电子界族' },
  { bit: 0x2000000n, zh: '幻想魔族' },
  { bit: 0x4000000n, zh: '塞伯格族' },
  { bit: 0x8000000n, zh: '魔导骑士族' },
  { bit: 0x10000000n, zh: '高龙族' },
  { bit: 0x20000000n, zh: '欧米伽念动力族' },
  { bit: 0x40000000n, zh: '天界战士族' },
  { bit: 0x80000000n, zh: '银河族' },
]

/** 可以在卡组编辑器里筛选的常规种族（26 种） */
export const STANDARD_RACES = RACE_LIST.slice(0, 26)

export const LINK_MARKERS: { bit: number; zh: string; col: number; row: number }[] = [
  { bit: 0o100, zh: '左上', col: 0, row: 0 },
  { bit: 0o200, zh: '上', col: 1, row: 0 },
  { bit: 0o400, zh: '右上', col: 2, row: 0 },
  { bit: 0o010, zh: '左', col: 0, row: 1 },
  { bit: 0o040, zh: '右', col: 2, row: 1 },
  { bit: 0o001, zh: '左下', col: 0, row: 2 },
  { bit: 0o002, zh: '下', col: 1, row: 2 },
  { bit: 0o004, zh: '右下', col: 2, row: 2 },
]

export const MONSTER_ABILITY_FLAGS: FlagLabel[] = [
  { bit: CardType.NORMAL, zh: '通常' },
  { bit: CardType.EFFECT, zh: '效果' },
  { bit: CardType.FUSION, zh: '融合' },
  { bit: CardType.RITUAL, zh: '仪式' },
  { bit: CardType.SYNCHRO, zh: '同调' },
  { bit: CardType.XYZ, zh: '超量' },
  { bit: CardType.LINK, zh: '连接' },
  { bit: CardType.PENDULUM, zh: '灵摆' },
  { bit: CardType.TUNER, zh: '调整' },
  { bit: CardType.FLIP, zh: '反转' },
  { bit: CardType.SPIRIT, zh: '灵魂' },
  { bit: CardType.UNION, zh: '同盟' },
  { bit: CardType.GEMINI, zh: '二重' },
  { bit: CardType.TOON, zh: '卡通' },
  { bit: CardType.TOKEN, zh: '衍生物' },
]

export const SPELL_SUBTYPE_MAP: Record<number, string> = {
  [CardType.NORMAL]: '通常魔法',
  [CardType.QUICKPLAY]: '速攻魔法',
  [CardType.CONTINUOUS]: '永续魔法',
  [CardType.EQUIP]: '装备魔法',
  [CardType.FIELD]: '场地魔法',
  [CardType.RITUAL]: '仪式魔法',
}

export const TRAP_SUBTYPE_MAP: Record<number, string> = {
  [CardType.NORMAL]: '通常陷阱',
  [CardType.CONTINUOUS]: '永续陷阱',
  [CardType.COUNTER]: '反击陷阱',
}

export const OT_FLAGS: FlagLabel[] = [
  { bit: 0x1, zh: 'OCG' },
  { bit: 0x2, zh: 'TCG' },
  { bit: 0x4, zh: '动漫' },
  { bit: 0x8, zh: '不可用' },
  { bit: 0x10, zh: '游戏原创' },
  { bit: 0x20, zh: '自制' },
  { bit: 0x40, zh: '高速决斗' },
  { bit: 0x100, zh: '预发布' },
  { bit: 0x200, zh: 'Rush' },
]

export function isMonster(type: number): boolean {
  return (type & CardType.MONSTER) !== 0
}
export function isSpell(type: number): boolean {
  return (type & CardType.SPELL) !== 0
}
export function isTrap(type: number): boolean {
  return (type & CardType.TRAP) !== 0
}
export function isExtraDeckMonster(type: number): boolean {
  if (!isMonster(type)) return false
  return (type & (CardType.FUSION | CardType.SYNCHRO | CardType.XYZ | CardType.LINK)) !== 0
}

/** 生成卡牌类型的中文名称，例如「融合/效果」「速攻魔法」「反击陷阱」 */
export function cardTypeLabel(type: number): string {
  if (isMonster(type)) {
    const parts: string[] = []
    const spirit = type & CardType.SPIRIT
    const union = type & CardType.UNION
    const gemini = type & CardType.GEMINI
    const flip = type & CardType.FLIP
    const toon = type & CardType.TOON
    const tuner = type & CardType.TUNER
    const normal = type & CardType.NORMAL
    const effect = type & CardType.EFFECT
    const extra: string[] = []
    if (type & CardType.FUSION) extra.push('融合')
    if (type & CardType.SYNCHRO) extra.push('同调')
    if (type & CardType.XYZ) extra.push('超量')
    if (type & CardType.LINK) extra.push('连接')
    if (type & CardType.RITUAL) extra.push('仪式')
    if (type & CardType.PENDULUM) extra.push('灵摆')
    if (type & CardType.MAXIMUM) extra.push('极大')
    if (normal && !effect && !spirit && !union && !gemini && !flip && !toon) {
      parts.push(extra.length ? `通常${extra.join('')}` : '通常')
    } else {
      if (effect) parts.push('效果')
      if (spirit) parts.push('灵魂')
      if (union) parts.push('同盟')
      if (gemini) parts.push('二重')
      if (flip) parts.push('反转')
      if (toon) parts.push('卡通')
      parts.push(...extra)
      if (!parts.length) parts.push('通常')
    }
    if (tuner) parts.push('调整')
    return parts.join('/')
  }
  if (isSpell(type)) {
    for (const [bit, label] of Object.entries(SPELL_SUBTYPE_MAP)) {
      if (type & Number(bit)) return label
    }
    return '魔法'
  }
  if (isTrap(type)) {
    for (const [bit, label] of Object.entries(TRAP_SUBTYPE_MAP)) {
      if (type & Number(bit)) return label
    }
    return '陷阱'
  }
  return '未知'
}

export function attributeLabel(attr: number): string {
  const list = ATTRIBUTE_LIST.filter((a) => attr & a.bit).map((a) => a.zh)
  return list.length ? list.join('·') : ''
}

export function raceLabel(race: bigint): string {
  const list = RACE_LIST.filter((r) => (race & r.bit) !== 0n).map((r) => r.zh)
  return list.length ? list.join('·') : ''
}

export function positionLabel(position: number): string {
  const faceUp = (position & DuelPosition.FACEUP) !== 0
  const attack = (position & DuelPosition.ATTACK) !== 0
  return `${faceUp ? '表侧' : '里侧'}${attack ? '攻击' : '守备'}表示`
}
