// 练习配置：启动一场决斗所需的全部初始参数（也可完整保存/复现到重放记录中）。
import { OcgDuelMode } from 'ocgcore-wasm'
import type { DuelInitConfig, DeckSetup, TeamSetup } from '../engine/host'
import { seedFromString, seedFromHex, randomSeedString, type DuelSeed } from '../engine/seed'

export { randomSeedString }

export type OpponentMode = 'passive' | 'manual' | 'handtrap'

/**
 * 时点提示模式（类似 Master Duel 的时点 AUTO / ON / OFF 切换）：
 *  - 'auto'：仅当存在可发动的效果（或强制连锁）时在连锁时点停下询问（默认）
 *  - 'on'  ：每个连锁时点都停下，即使当前没有可发动的效果（由玩家确认放弃）
 *  - 'off' ：自动跳过所有非强制的连锁时点（不询问速攻/诱发响应）；强制连锁不受影响
 * 被动对手的时点处理不受此设置影响。
 */
export type TimingMode = 'auto' | 'on' | 'off'

export interface PracticeDeck {
  name: string
  main: number[]
  extra: number[]
}

export interface PracticeConfig {
  /** 练习者座位：0 = 先攻（第一回合玩家），1 = 后攻 */
  seat: 0 | 1
  deck0: PracticeDeck
  deck1: PracticeDeck
  /** 期望初始手牌张数（1..15） */
  handSize: number
  lp: [number, number]
  /** 用户输入的随机种子（任意字符串） */
  seedInput: string
  /** 自定义起手卡牌 ID（直接置入初始手牌，其余由引擎随机抽取；长度 ≤ handSize） */
  customHand0: number[]
  customHand1: number[]
  opponentMode: OpponentMode
  /** 是否在界面展示对方手牌 */
  revealOpponentHand: boolean
  /** 是否展示卡组剩余顺序 */
  revealDecks: boolean
  /** 快速模式（跳过动画/延迟） */
  fastMode: boolean
  animations: boolean
  /** 第一回合玩家是否抽卡（默认 false，即标准大师规则） */
  firstTurnDraw: boolean
  /** 时点提示模式（默认 'auto'） */
  timingMode: TimingMode
  /** 可选：记录所用禁限卡表（仅展示用途） */
  lflistId?: string | null
  deckName0?: string
  deckName1?: string
}

export function defaultPracticeConfig(): PracticeConfig {
  return {
    seat: 0,
    deck0: { name: '我的卡组', main: [], extra: [] },
    deck1: { name: '对手卡组', main: [], extra: [] },
    handSize: 5,
    lp: [8000, 8000],
    seedInput: '20260101',
    customHand0: [],
    customHand1: [],
    opponentMode: 'passive',
    revealOpponentHand: false,
    revealDecks: false,
    fastMode: false,
    animations: true,
    firstTurnDraw: false,
    timingMode: 'auto',
    lflistId: null,
  }
}

/** 对手座位 */
export function opponentSeatOf(config: Pick<PracticeConfig, 'seat'>): 0 | 1 {
  return config.seat === 0 ? 1 : 0
}

/** 根据配置构造引擎初始化参数（可复现：同一配置必然得到同一 DuelInitConfig） */
export function buildDuelInitConfig(config: PracticeConfig, seedOverride?: DuelSeed): DuelInitConfig {
  const seed = seedOverride ?? seedFromString(config.seedInput)
  const handSize = Math.max(1, Math.min(15, Math.round(config.handSize)))
  const custom0 = config.customHand0.slice(0, handSize)
  const custom1 = config.customHand1.slice(0, handSize)
  let flags: bigint = OcgDuelMode.MODE_MR5 as bigint
  if (config.firstTurnDraw) flags |= OcgDuelMode.FIRST_TURN_DRAW as bigint
  const team: [TeamSetup, TeamSetup] = [
    { startingLP: config.lp[0], startingDrawCount: handSize, drawCountPerTurn: 1, customHand: custom0 },
    { startingLP: config.lp[1], startingDrawCount: handSize, drawCountPerTurn: 1, customHand: custom1 },
  ]
  const deck: [DeckSetup, DeckSetup] = [
    { main: [...config.deck0.main], extra: [...config.deck0.extra] },
    { main: [...config.deck1.main], extra: [...config.deck1.extra] },
  ]
  return { seedInput: config.seedInput, seed, flags, team, deck }
}

export function seedHexFromConfig(config: PracticeConfig): string[] {
  return seedFromString(config.seedInput).map((v) => '0x' + BigInt.asUintN(64, v).toString(16))
}

export function configFromSeedHex(seedHex: string[]): DuelSeed {
  return seedFromHex(seedHex)
}

export function validatePracticeConfig(config: PracticeConfig): string[] {
  const errors: string[] = []
  if (config.deck0.main.length === 0) errors.push('己方主卡组不能为空')
  if (config.deck1.main.length === 0) errors.push('对方主卡组不能为空')
  const handSize = Math.round(config.handSize)
  if (handSize < 1 || handSize > 15) errors.push('初始手牌张数需在 1~15 之间')
  if (config.customHand0.length > handSize) errors.push('己方自定义起手张数不能超过初始手牌张数')
  if (config.customHand1.length > handSize) errors.push('对方自定义起手张数不能超过初始手牌张数')
  for (const [i, lp] of config.lp.entries()) {
    if (!Number.isFinite(lp) || lp < 1 || lp > 999999) errors.push(`${i === 0 ? '玩家 1' : '玩家 2'} 的生命值需在 1~999999 之间`)
  }
  if (config.seedInput.trim() === '') errors.push('随机种子不能为空')
  // 自定义起手 + 牌堆可抽张数需满足初始抽卡
  for (const [i, deck] of [config.deck0, config.deck1].entries()) {
    const customLen = Math.min((i === 0 ? config.customHand0 : config.customHand1).length, handSize)
    const need = handSize - customLen
    if (deck.main.length < need) errors.push(`${i === 0 ? '己方' : '对方'}主卡组张数不足以抽取剩余起手（需要至少 ${need} 张）`)
  }
  return errors
}
