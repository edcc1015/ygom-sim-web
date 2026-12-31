import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { getNodeEnv, DATA, type NodeEnv } from '../helpers/node-env'
import { isSameCardName, type CardDatabase } from '../../src/cards/card-db'
import type { EngineCard } from '../../src/cards/binary'
import { CardType, isExtraDeckMonster } from '../../src/cards/constants'
import type { Deck, LegalityReport, Lflist } from '../../src/decks/types'
import { loadLflists, getLflist, limitOf, lflistSummary } from '../../src/decks/lflist'
import {
  MAX_YDK_BYTES,
  parseYdk,
  exportYdk,
  parseDeckText,
  exportDeckText,
} from '../../src/decks/ydk'
import { checkDeck } from '../../src/decks/legality'
import {
  createDeck,
  renameDeck,
  duplicateDeck,
  touchDeck,
  addCardToDeck,
  removeCardFromDeck,
  setCardCountInDeck,
  moveCardBetweenSections,
  sortDeckSection,
  deckSummary,
} from '../../src/decks/deck-utils'

// 已知卡牌
const BEWD = 89631139 // 青眼白龙（本体）
const BEWD_ALT = 89631133 // 青眼白龙（异画，alias 指向本体）
const DM = 46986414 // 黑魔术师
const ROCK = 13039848 // 岩石巨兵
const GAIA = 6368038 // 暗黑骑士 盖亚
const MONSTER_REBORN = 83764719 // 死者苏生
const POLY = 24094653 // 融合
const FLAME_SWORDSMAN = 45231177 // 炎之剑士（融合怪兽）
const MST = 5318639 // 旋风
const TRAP_HOLE = 4206964 // 落穴
const ASH = 14558127 // 灰流丽（OCG 准限制 2）
const FORBIDDEN_OCG = 1041278 // 分离的烙印（OCG 禁止 0）
const LIMITED_OCG = 572850 // 珠泪哀歌族·塞壬人鱼（OCG 限制 1）
const TOKEN_CARD = 176393 // 核成衍生物（衍生物）
const WEIRD_NAME_1 = 11714098 // 「3万年的白龟」：卡名以数字开头
const WEIRD_NAME_2 = 67048711 // 「7」：卡名本身是数字

let env: NodeEnv
let lflists: Lflist[]
let ocg: Lflist

beforeAll(async () => {
  env = await getNodeEnv()
  const raw = JSON.parse(readFileSync(path.join(DATA, 'lflists.json'), 'utf-8')) as unknown
  lflists = loadLflists(raw)
  ocg = getLflist(lflists, 'OCG')!
})

function makeDeck(main: number[], extra: number[] = [], side: number[] = []): Deck {
  return createDeck({ name: '测试卡组', main, extra, side })
}

function errorCodes(r: LegalityReport): string[] {
  return r.errors.map((e) => e.code)
}

function warningCodes(r: LegalityReport): string[] {
  return r.warnings.map((w) => w.code)
}

/** 从真实卡池挑选 n 张互不同名、可放入主卡组的合法卡 */
function pickMainCards(n: number, excludeRules: Lflist | null, excludeCodes: number[] = []): number[] {
  const db = env.db
  const out: number[] = []
  for (const card of db.cards) {
    if (out.length >= n) break
    const t = card.type
    if ((t & (CardType.MONSTER | CardType.SPELL | CardType.TRAP)) === 0) continue
    if ((t & CardType.TOKEN) !== 0) continue
    if (isExtraDeckMonster(t)) continue
    if ((card.ot & 0x3) === 0) continue
    if (excludeRules && excludeRules.rules[card.code] !== undefined) continue
    if (excludeCodes.some((c) => isSameCardName(db, c, card.code))) continue
    if (out.some((c) => isSameCardName(db, c, card.code))) continue
    out.push(card.code)
  }
  if (out.length < n) throw new Error(`可用主卡组卡牌不足：${out.length}/${n}`)
  return out
}

/** 从真实卡池挑选 n 张互不同名的合法额外卡组怪兽 */
function pickExtraCards(n: number, excludeRules: Lflist | null, excludeCodes: number[] = []): number[] {
  const db = env.db
  const out: number[] = []
  for (const card of db.cards) {
    if (out.length >= n) break
    if (!isExtraDeckMonster(card.type)) continue
    if ((card.ot & 0x3) === 0) continue
    if (excludeRules && excludeRules.rules[card.code] !== undefined) continue
    if (excludeCodes.some((c) => isSameCardName(db, c, card.code))) continue
    if (out.some((c) => isSameCardName(db, c, card.code))) continue
    out.push(card.code)
  }
  if (out.length < n) throw new Error(`可用额外卡组卡牌不足：${out.length}/${n}`)
  return out
}

/** 合法的 40 张标准主卡组：37 张互不同名的合法卡 + 3 张青眼白龙 */
function validStandardMain(): number[] {
  return [...pickMainCards(37, ocg, [BEWD]), BEWD, BEWD, BEWD]
}

// ---------------------------------------------------------------------------
// 禁限卡表
// ---------------------------------------------------------------------------

describe('lflist', () => {
  it('加载真实 lflists.json 并查询限制张数', () => {
    expect(lflists.length).toBe(9)
    expect(getLflist(lflists, 'OCG')).not.toBeNull()
    expect(getLflist(lflists, '0TCG')).not.toBeNull()
    const md = getLflist(lflists, 'MasterDuel')
    expect(md).not.toBeNull()
    expect(md!.name).toBe('Master Duel')
    expect(Object.keys(md!.rules).length).toBeGreaterThan(50)
    expect(Object.values(md!.rules).every((v) => v >= 0 && v <= 2)).toBe(true)
    expect(lflistSummary(md)).toMatch(/Master Duel$/)
    expect(getLflist(lflists, '不存在')).toBeNull()
    expect(getLflist(lflists, null)).toBeNull()
    expect(ocg.name).toBe('OCG')
    expect(ocg.date).toBe('2026.10')

    expect(limitOf(ocg, FORBIDDEN_OCG)).toBe(0)
    expect(limitOf(ocg, LIMITED_OCG)).toBe(1)
    expect(limitOf(ocg, ASH)).toBe(2)
    expect(limitOf(ocg, BEWD)).toBe(3)
    expect(limitOf(null, BEWD)).toBe(3)
    expect(limitOf(undefined, ASH)).toBe(3)

    expect(lflistSummary(ocg)).toBe('2026.10 OCG')
    expect(lflistSummary(null)).toBe('')
  })

  it('防御性地校验非法结构', () => {
    expect(loadLflists(null)).toEqual([])
    expect(loadLflists('nope')).toEqual([])
    expect(loadLflists({ id: 'OCG' })).toEqual([])

    const loaded = loadLflists([
      null,
      42,
      { id: '', name: '空 ID', date: '2020', rules: {} },
      { id: 'no-rules', name: '缺规则', date: '2020' },
      {
        id: 'X',
        name: '测试表',
        date: '2026.01',
        rules: { '123': 1, '456': 'abc', bad: 2, '789': 0, '-5': 1, '321': 9 },
      },
      { id: 'X', name: '重复 ID', date: '2026.02', rules: { '1': 1 } },
      { id: 'Y', date: 123, rules: { '42': 2 } },
    ])
    expect(loaded.map((l) => l.id)).toEqual(['X', 'Y'])
    expect(loaded[0].name).toBe('测试表')
    expect(loaded[0].rules).toEqual({ 123: 1, 789: 0 })
    expect(loaded[1].name).toBe('Y')
    expect(loaded[1].date).toBe('')
    expect(loaded[1].rules).toEqual({ 42: 2 })
  })
})

// ---------------------------------------------------------------------------
// YDK
// ---------------------------------------------------------------------------

describe('YDK 导入导出', () => {
  it('解析合法 YDK（分节顺序任意、容忍注释/空行/CRLF/隐式 #main）', () => {
    const text = [
      '#created by YGOPro',
      '#comment 注释',
      '',
      '89631139',
      '46986414\r',
      '#extra',
      '45231177',
      '#main',
      '  13039848  ',
      '!side',
      '14558127',
      '5318639',
    ].join('\r\n')
    const parsed = parseYdk(text, env.db)
    expect(parsed.errors).toEqual([])
    expect(parsed.warnings).toEqual([])
    expect(parsed.main).toEqual([BEWD, DM, ROCK])
    expect(parsed.extra).toEqual([FLAME_SWORDSMAN])
    expect(parsed.side).toEqual([ASH, MST])
  })

  it('未知 ID、非法行、负数 ID 进入 warnings 并跳过', () => {
    const text = [
      '89631139',
      'abc',
      '-5',
      '999999999',
      '#extra',
      '45231177',
      '!bogus',
    ].join('\n')
    const parsed = parseYdk(text, env.db)
    expect(parsed.main).toEqual([BEWD])
    expect(parsed.extra).toEqual([FLAME_SWORDSMAN])
    expect(parsed.errors).toEqual([])
    expect(parsed.warnings.length).toBe(4)
    expect(parsed.warnings[0]).toContain('第 2 行')
    expect(parsed.warnings[1]).toContain('第 3 行')
    expect(parsed.warnings[2]).toContain('第 4 行')
    expect(parsed.warnings[2]).toContain('999999999')
    expect(parsed.warnings[3]).toContain('第 7 行')
  })

  it('超过 MAX_YDK_BYTES 报错并返回空列表', () => {
    const huge = 'a'.repeat(MAX_YDK_BYTES + 1)
    const parsed = parseYdk(huge, env.db)
    expect(parsed.errors.length).toBe(1)
    expect(parsed.warnings).toEqual([])
    expect(parsed.main).toEqual([])
    expect(parsed.extra).toEqual([])
    expect(parsed.side).toEqual([])
  })

  it('exportYdk 产物格式固定且可往返', () => {
    const deck = { main: [BEWD, BEWD, DM], extra: [FLAME_SWORDSMAN], side: [ASH] }
    const out = exportYdk(deck, env.db)
    expect(out).toBe(
      '#created by Card Training Simulator\n#main\n89631139\n89631139\n46986414\n#extra\n45231177\n!side\n14558127\n',
    )
    const parsed = parseYdk(out, env.db)
    expect(parsed.errors).toEqual([])
    expect(parsed.warnings).toEqual([])
    expect(parsed.main).toEqual(deck.main)
    expect(parsed.extra).toEqual(deck.extra)
    expect(parsed.side).toEqual(deck.side)
  })

  it('空分节可往返', () => {
    const out = exportYdk({ main: [], extra: [], side: [] })
    expect(out).toBe('#created by Card Training Simulator\n#main\n#extra\n!side\n')
    const parsed = parseYdk(out, env.db)
    expect(parsed).toEqual({ main: [], extra: [], side: [], errors: [], warnings: [] })
  })
})

// ---------------------------------------------------------------------------
// 卡组文本
// ---------------------------------------------------------------------------

describe('卡组文本导入导出', () => {
  it('解析中文名、英文名、卡牌 ID、x3/3x 形式与注释', () => {
    const text = [
      '// 卡组说明',
      '# 井号注释',
      '3 青眼白龙',
      '1 89631139',
      'x2 黑魔术师',
      '2x 岩石巨兵',
      '1 blue-eyes white dragon',
      '1  灰流丽  ',
      '',
    ].join('\r\n')
    const parsed = parseDeckText(text, env.db)
    expect(parsed.errors).toEqual([])
    expect(parsed.warnings).toEqual([])
    // 3 + 1 + 1(英文名) = 5
    expect(parsed.main.filter((c) => c === BEWD).length).toBe(5)
    expect(parsed.main.filter((c) => c === DM).length).toBe(2)
    expect(parsed.main.filter((c) => c === ROCK).length).toBe(2)
    expect(parsed.main.filter((c) => c === ASH).length).toBe(1)
    expect(parsed.main.length).toBe(10)
    expect(parsed.extra).toEqual([])
    expect(parsed.side).toEqual([])
  })

  it('无分节标记时按卡牌类型自动分流到额外卡组', () => {
    const text = ['1 炎之剑士', '1 青眼白龙', '1 旋风', '1 落穴'].join('\n')
    const parsed = parseDeckText(text, env.db)
    expect(parsed.errors).toEqual([])
    expect(parsed.extra).toEqual([FLAME_SWORDSMAN])
    expect(parsed.main).toEqual([BEWD, MST, TRAP_HOLE])
  })

  it('显式分节标记（#main/#extra/!side/中文标题）优先于自动分流', () => {
    const text = [
      '#main',
      '1 青眼白龙',
      '#extra',
      '1 炎之剑士',
      '1 青眼白龙',
      '!side',
      '1 灰流丽',
      '#副卡组',
      '1 落穴',
    ].join('\n')
    const parsed = parseDeckText(text, env.db)
    expect(parsed.errors).toEqual([])
    expect(parsed.warnings).toEqual([])
    expect(parsed.main).toEqual([BEWD])
    expect(parsed.extra).toEqual([FLAME_SWORDSMAN, BEWD])
    expect(parsed.side).toEqual([ASH, TRAP_HOLE])
  })

  it('未知卡名/未知 ID 报错并带行号，非法行给 warning', () => {
    const text = [
      '1 青眼白龙',
      '1 不存在的卡牌',
      '2 999999999',
      '3x???',
      '0 黑魔术师',
      'abc def',
    ].join('\n')
    const parsed = parseDeckText(text, env.db)
    expect(parsed.main).toEqual([BEWD])
    expect(parsed.errors.length).toBe(2)
    expect(parsed.errors[0]).toContain('第 2 行')
    expect(parsed.errors[0]).toContain('不存在的卡牌')
    expect(parsed.errors[1]).toContain('第 3 行')
    expect(parsed.errors[1]).toContain('999999999')
    expect(parsed.warnings.length).toBe(3)
    expect(parsed.warnings[0]).toContain('第 4 行') // 3x??? 格式无效
    expect(parsed.warnings[1]).toContain('第 5 行') // 零张
    expect(parsed.warnings[1]).toContain('正整数')
    expect(parsed.warnings[2]).toContain('第 6 行')
  })

  it('超过 MAX_YDK_BYTES 报错并返回空列表', () => {
    const parsed = parseDeckText('1 青眼白龙\n'.repeat(200_000), env.db)
    expect(parsed.errors.length).toBe(1)
    expect(parsed.main).toEqual([])
    expect(parsed.extra).toEqual([])
    expect(parsed.side).toEqual([])
  })

  it('exportDeckText 合并同名卡、中文节标题，且可与 parseDeckText 往返', () => {
    const deck = makeDeck(
      [BEWD, BEWD, BEWD, DM, DM, ROCK, MST, TRAP_HOLE],
      [FLAME_SWORDSMAN, FLAME_SWORDSMAN],
      [ASH],
    )
    const text = exportDeckText(deck, env.db)
    expect(text).toBe(
      [
        '#主卡组',
        '3 青眼白龙',
        '2 黑魔术师',
        '1 岩石巨兵',
        '1 旋风',
        '1 落穴',
        '',
        '#额外卡组',
        '2 炎之剑士',
        '',
        '#副卡组',
        '1 灰流丽',
        '',
      ].join('\n'),
    )
    const parsed = parseDeckText(text, env.db)
    expect(parsed.errors).toEqual([])
    expect(parsed.warnings).toEqual([])
    expect(parsed.main).toEqual(deck.main)
    expect(parsed.extra).toEqual(deck.extra)
    expect(parsed.side).toEqual(deck.side)
  })

  it('includeSide=false 时省略副卡组', () => {
    const deck = makeDeck([BEWD], [FLAME_SWORDSMAN], [ASH])
    const text = exportDeckText(deck, env.db, { includeSide: false })
    expect(text).not.toContain('#副卡组')
    expect(text).not.toContain('灰流丽')
    const parsed = parseDeckText(text, env.db)
    expect(parsed.main).toEqual([BEWD])
    expect(parsed.extra).toEqual([FLAME_SWORDSMAN])
    expect(parsed.side).toEqual([])
  })

  it('会混淆解析器的中文卡名（数字开头）与重名异画卡回退为卡牌 ID，仍可精确往返', () => {
    expect(env.db.name(WEIRD_NAME_1).startsWith('3')).toBe(true)
    expect(env.db.name(WEIRD_NAME_2)).toBe('7')
    expect(env.db.name(BEWD_ALT)).toBe('青眼白龙')
    const main = [WEIRD_NAME_1, WEIRD_NAME_2, BEWD_ALT, BEWD]
    const text = exportDeckText(makeDeck(main, [FLAME_SWORDSMAN], []), env.db)
    const mainLines = text.split('\n\n')[0].split('\n').slice(1)
    expect(mainLines).toEqual([
      `1 ${WEIRD_NAME_1}`,
      `1 ${WEIRD_NAME_2}`,
      `1 ${BEWD_ALT}`,
      `1 青眼白龙`, // 本体卡正常导出中文名
    ])
    expect(text).not.toContain('3万年')

    const parsed = parseDeckText(text, env.db)
    expect(parsed.errors).toEqual([])
    expect(parsed.warnings).toEqual([])
    expect(parsed.main).toEqual(main)
    expect(parsed.extra).toEqual([FLAME_SWORDSMAN])
  })
})

// ---------------------------------------------------------------------------
// 合法性
// ---------------------------------------------------------------------------

describe('checkDeck - standard', () => {
  it('合法的 standard 卡组（OCG 卡表）', () => {
    const main = validStandardMain()
    const report = checkDeck(makeDeck(main, [FLAME_SWORDSMAN], [ASH, ASH]), env.db, { mode: 'standard', lflist: ocg })
    expect(report.ok).toBe(true)
    expect(report.errors).toEqual([])
    expect(report.warnings).toEqual([])
    expect(report.mode).toBe('standard')
    expect(report.lflistId).toBe('OCG')
    expect(report.stats).toEqual({ main: 40, extra: 1, side: 2, maxCopies: 3 })
  })

  it('不传卡表时仅检查结构与同名限制', () => {
    const report = checkDeck(makeDeck(validStandardMain(), [FLAME_SWORDSMAN]), env.db, { mode: 'standard' })
    expect(report.ok).toBe(true)
    expect(report.lflistId).toBeNull()
    expect(report.errors).toEqual([])
  })

  it('主卡组不足 40 张 / 超过 60 张', () => {
    const tooFew = checkDeck(makeDeck(validStandardMain().slice(0, 39), [FLAME_SWORDSMAN], [ASH, ASH]), env.db, { mode: 'standard', lflist: ocg })
    expect(tooFew.ok).toBe(false)
    expect(errorCodes(tooFew)).toEqual(['main-too-few'])

    const tooMany = checkDeck(makeDeck(pickMainCards(61, ocg)), env.db, { mode: 'standard', lflist: ocg })
    expect(tooMany.ok).toBe(false)
    expect(errorCodes(tooMany)).toEqual(['main-too-many'])
  })

  it('同名 4 张报 too-many-copies', () => {
    const main = [...pickMainCards(37, ocg, [BEWD]), BEWD, BEWD, BEWD, BEWD]
    const report = checkDeck(makeDeck(main, [FLAME_SWORDSMAN]), env.db, { mode: 'standard', lflist: ocg })
    expect(report.ok).toBe(false)
    expect(errorCodes(report)).toEqual(['too-many-copies'])
    expect(report.errors[0].cardCode).toBe(BEWD)
    expect(report.errors[0].message).toContain('青眼白龙')
    expect(report.stats.maxCopies).toBe(4)
  })

  it('异画卡（|alias-code|<10）与本体计为同名', () => {
    expect(isSameCardName(env.db, BEWD, BEWD_ALT)).toBe(true)
    expect(env.db.get(BEWD_ALT)!.alias).toBe(BEWD)

    // 2 本体 + 1 异画 = 3 张：合法
    const okMain = [...pickMainCards(38, ocg, [BEWD]), BEWD, BEWD, BEWD_ALT]
    const okReport = checkDeck(makeDeck(okMain, [FLAME_SWORDSMAN]), env.db, { mode: 'standard', lflist: ocg })
    expect(okReport.ok).toBe(true)
    expect(okReport.errors).toEqual([])
    expect(okReport.stats.maxCopies).toBe(3)

    // 2 本体 + 2 异画 = 4 张：同名超限
    const badMain = [...pickMainCards(37, ocg, [BEWD]), BEWD, BEWD, BEWD_ALT, BEWD_ALT]
    const badReport = checkDeck(makeDeck(badMain, [FLAME_SWORDSMAN]), env.db, { mode: 'standard', lflist: ocg })
    expect(badReport.ok).toBe(false)
    expect(errorCodes(badReport)).toEqual(['too-many-copies'])
    expect(badReport.stats.maxCopies).toBe(4)
  })

  it('同名限制跨主卡组/额外卡组/副卡组累计', () => {
    const main = [...pickMainCards(38, ocg, [BEWD]), BEWD, BEWD]
    const report = checkDeck(makeDeck(main, [FLAME_SWORDSMAN], [BEWD, BEWD]), env.db, { mode: 'standard', lflist: ocg })
    expect(report.ok).toBe(false)
    expect(errorCodes(report)).toEqual(['too-many-copies'])
    expect(report.stats.maxCopies).toBe(4)

    const extraReport = checkDeck(
      makeDeck(validStandardMain(), [FLAME_SWORDSMAN, FLAME_SWORDSMAN, FLAME_SWORDSMAN, FLAME_SWORDSMAN]),
      env.db,
      { mode: 'standard', lflist: ocg },
    )
    expect(errorCodes(extraReport)).toEqual(['too-many-copies'])
    expect(extraReport.errors[0].cardCode).toBe(FLAME_SWORDSMAN)
  })

  it('OCG 禁止卡在 deck 中触发 lflist-violation（limit 0）', () => {
    expect(limitOf(ocg, FORBIDDEN_OCG)).toBe(0)
    const main = [...pickMainCards(39, ocg, [FORBIDDEN_OCG]), FORBIDDEN_OCG]
    const report = checkDeck(makeDeck(main, [FLAME_SWORDSMAN]), env.db, { mode: 'standard', lflist: ocg })
    expect(report.ok).toBe(false)
    expect(errorCodes(report)).toEqual(['lflist-violation'])
    const msg = report.errors[0].message
    expect(msg).toContain(env.db.name(FORBIDDEN_OCG))
    expect(msg).toContain('0')
    expect(msg).toContain('1')
    expect(report.errors[0].cardCode).toBe(FORBIDDEN_OCG)

    // 不带卡表时不禁
    const noList = checkDeck(makeDeck(main, [FLAME_SWORDSMAN]), env.db, { mode: 'standard' })
    expect(noList.ok).toBe(true)
  })

  it('限制卡（limit 1）与准限制卡（limit 2）超量触发 lflist-violation', () => {
    expect(limitOf(ocg, LIMITED_OCG)).toBe(1)
    const main1 = [...pickMainCards(38, ocg, [LIMITED_OCG]), LIMITED_OCG, LIMITED_OCG]
    const r1 = checkDeck(makeDeck(main1, [FLAME_SWORDSMAN]), env.db, { mode: 'standard', lflist: ocg })
    expect(errorCodes(r1)).toEqual(['lflist-violation'])
    expect(r1.errors[0].message).toContain(env.db.name(LIMITED_OCG))
    expect(r1.errors[0].message).toContain('1')
    expect(r1.errors[0].message).toContain('2')

    expect(limitOf(ocg, ASH)).toBe(2)
    const main2 = [...pickMainCards(37, ocg, [ASH]), ASH, ASH, ASH]
    const r2 = checkDeck(makeDeck(main2, [FLAME_SWORDSMAN]), env.db, { mode: 'standard', lflist: ocg })
    expect(errorCodes(r2)).toEqual(['lflist-violation'])
    expect(r2.errors[0].message).toContain('灰流丽')
    expect(r2.errors[0].message).toContain('2')
    expect(r2.errors[0].message).toContain('3')

    // 2 张准限制卡合法
    const mainOk = [...pickMainCards(38, ocg, [ASH]), ASH, ASH]
    const rOk = checkDeck(makeDeck(mainOk, [FLAME_SWORDSMAN]), env.db, { mode: 'standard', lflist: ocg })
    expect(rOk.ok).toBe(true)
    expect(rOk.errors).toEqual([])
  })

  it('额外卡组怪兽放入主卡组 / 非额外怪兽放入额外卡组', () => {
    const r1 = checkDeck(
      makeDeck([...pickMainCards(39, ocg, [FLAME_SWORDSMAN]), FLAME_SWORDSMAN], [FLAME_SWORDSMAN]),
      env.db,
      { mode: 'standard', lflist: ocg },
    )
    expect(errorCodes(r1)).toEqual(['extra-monster-in-main'])
    expect(r1.errors[0].cardCode).toBe(FLAME_SWORDSMAN)
    expect(r1.errors[0].section).toBe('main')

    const r2 = checkDeck(makeDeck(validStandardMain(), [MONSTER_REBORN]), env.db, { mode: 'standard', lflist: ocg })
    expect(errorCodes(r2)).toEqual(['non-extra-in-extra'])
    expect(r2.errors[0].cardCode).toBe(MONSTER_REBORN)
    expect(r2.errors[0].section).toBe('extra')

    const r3 = checkDeck(makeDeck(validStandardMain(), [POLY]), env.db, { mode: 'standard', lflist: ocg })
    expect(errorCodes(r3)).toEqual(['non-extra-in-extra'])
  })

  it('额外卡组 > 15 / 副卡组 > 15', () => {
    const r1 = checkDeck(makeDeck(validStandardMain(), pickExtraCards(16, ocg)), env.db, { mode: 'standard', lflist: ocg })
    expect(errorCodes(r1)).toEqual(['extra-too-many'])
    expect(r1.ok).toBe(false)

    const r2 = checkDeck(makeDeck(validStandardMain(), [FLAME_SWORDSMAN], pickMainCards(16, ocg)), env.db, { mode: 'standard', lflist: ocg })
    expect(errorCodes(r2)).toEqual(['side-too-many'])
    expect(r2.ok).toBe(false)
  })

  it('未知卡牌与衍生物', () => {
    const r1 = checkDeck(
      makeDeck([...validStandardMain().slice(0, 39), 999999999], [FLAME_SWORDSMAN]),
      env.db,
      { mode: 'standard', lflist: ocg },
    )
    expect(errorCodes(r1)).toEqual(['unknown-card'])
    expect(r1.errors[0].cardCode).toBe(999999999)
    expect(r1.errors[0].section).toBe('main')

    const r2 = checkDeck(
      makeDeck([...validStandardMain().slice(0, 39), TOKEN_CARD], [FLAME_SWORDSMAN]),
      env.db,
      { mode: 'standard', lflist: ocg },
    )
    expect(errorCodes(r2)).toEqual(['token-not-allowed'])
    expect(r2.errors[0].cardCode).toBe(TOKEN_CARD)
    expect((env.db.get(TOKEN_CARD)!.type & CardType.TOKEN) !== 0).toBe(true)
  })

  it('非 OCG/TCG 官方卡给出 unofficial-card 警告', () => {
    // 真实数据中唯一的 ot=0 卡是衍生物，这里使用合成卡验证警告分支
    const fake: EngineCard = {
      code: 100000001, alias: 0, type: CardType.MONSTER | CardType.NORMAL,
      levelPacked: 4, level: 4, lscale: 0, rscale: 0, attribute: 1, linkMarker: 0,
      atk: 1500, def: 1000, race: 1n, ot: 0x4, category: 0, setcodes: [],
    }
    const fakeDb = {
      cards: [fake],
      get: (c: number) => (c === fake.code ? fake : undefined),
      has: (c: number) => c === fake.code,
      name: (c: number) => (c === fake.code ? '动漫卡' : `#${c}`),
      text: () => null,
    } as unknown as CardDatabase
    const report = checkDeck(makeDeck([fake.code]), fakeDb, { mode: 'unlimited', maxSameName: 0 })
    expect(report.ok).toBe(true)
    expect(warningCodes(report)).toContain('unofficial-card')
    expect(report.warnings.filter((w) => w.code === 'unofficial-card').length).toBe(1)
  })
})

describe('checkDeck - unlimited', () => {
  it('maxSameName=0 时允许 4 张以上同名卡，且忽略禁限卡表', () => {
    const main = [...pickMainCards(35, ocg, [BEWD, FORBIDDEN_OCG]), BEWD, BEWD, BEWD, BEWD, FORBIDDEN_OCG]
    const report = checkDeck(makeDeck(main, [FLAME_SWORDSMAN]), env.db, {
      mode: 'unlimited',
      maxSameName: 0,
      lflist: ocg,
    })
    expect(report.ok).toBe(true)
    expect(report.errors).toEqual([])
    expect(report.warnings).toEqual([])
    expect(report.lflistId).toBeNull()
    expect(report.stats.maxCopies).toBe(4)
  })

  it('默认同名上限仍为 3', () => {
    const main = [...pickMainCards(36, ocg, [BEWD]), BEWD, BEWD, BEWD, BEWD]
    const report = checkDeck(makeDeck(main, [FLAME_SWORDSMAN]), env.db, { mode: 'unlimited' })
    expect(report.ok).toBe(false)
    expect(errorCodes(report)).toEqual(['too-many-copies'])
    expect(report.lflistId).toBeNull()

    const custom = checkDeck(makeDeck(main, [FLAME_SWORDSMAN]), env.db, { mode: 'unlimited', maxSameName: 5 })
    expect(custom.ok).toBe(true)
  })

  it('主卡组张数只警告不报错', () => {
    const small = checkDeck(makeDeck([BEWD, DM]), env.db, { mode: 'unlimited', lflist: ocg })
    expect(small.ok).toBe(true)
    expect(small.errors).toEqual([])
    expect(warningCodes(small)).toEqual(['main-size'])

    const huge = checkDeck(makeDeck(pickMainCards(61, ocg)), env.db, { mode: 'unlimited' })
    expect(huge.ok).toBe(true)
    expect(huge.errors).toEqual([])
    expect(warningCodes(huge)).toEqual(['main-size'])
  })

  it('仍检查额外/副卡组张数、去向、未知卡与衍生物', () => {
    expect(errorCodes(checkDeck(makeDeck(validStandardMain(), pickExtraCards(16, ocg)), env.db, { mode: 'unlimited' })))
      .toEqual(['extra-too-many'])
    expect(errorCodes(checkDeck(makeDeck(validStandardMain(), [FLAME_SWORDSMAN], pickMainCards(16, ocg)), env.db, { mode: 'unlimited' })))
      .toEqual(['side-too-many'])
    expect(errorCodes(checkDeck(makeDeck([FLAME_SWORDSMAN]), env.db, { mode: 'unlimited', maxSameName: 0 })))
      .toContain('extra-monster-in-main')
    expect(errorCodes(checkDeck(makeDeck([BEWD], [BEWD]), env.db, { mode: 'unlimited' })))
      .toContain('non-extra-in-extra')
    expect(errorCodes(checkDeck(makeDeck([BEWD, 999999999]), env.db, { mode: 'unlimited' })))
      .toContain('unknown-card')
    expect(errorCodes(checkDeck(makeDeck([BEWD, TOKEN_CARD]), env.db, { mode: 'unlimited' })))
      .toContain('token-not-allowed')
  })
})

describe('checkDeck - custom', () => {
  it('小卡组合法，不做同名/禁限/去向检查', () => {
    const report = checkDeck(makeDeck([BEWD]), env.db, { mode: 'custom', lflist: ocg })
    expect(report.ok).toBe(true)
    expect(report.errors).toEqual([])
    expect(report.lflistId).toBeNull()
    expect(report.stats).toEqual({ main: 1, extra: 0, side: 0, maxCopies: 1 })

    const wild = makeDeck(
      [BEWD, BEWD, BEWD, BEWD, FLAME_SWORDSMAN, FORBIDDEN_OCG],
      [BEWD, MONSTER_REBORN, FORBIDDEN_OCG],
      [ASH, ASH, ASH, ASH],
    )
    const r2 = checkDeck(wild, env.db, { mode: 'custom', lflist: ocg })
    expect(r2.ok).toBe(true)
    expect(r2.errors).toEqual([])
    expect(r2.stats).toEqual({ main: 6, extra: 3, side: 4, maxCopies: 5 })
  })

  it('主卡组为空报 main-empty；额外卡组 > 15 报错；衍生物仍报错', () => {
    const empty = checkDeck(makeDeck([]), env.db, { mode: 'custom' })
    expect(empty.ok).toBe(false)
    expect(errorCodes(empty)).toEqual(['main-empty'])

    const bigExtra = checkDeck(makeDeck([BEWD], Array(16).fill(FLAME_SWORDSMAN)), env.db, { mode: 'custom' })
    expect(bigExtra.ok).toBe(false)
    expect(errorCodes(bigExtra)).toEqual(['extra-too-many'])

    const token = checkDeck(makeDeck([BEWD, TOKEN_CARD]), env.db, { mode: 'custom' })
    expect(token.ok).toBe(false)
    expect(errorCodes(token)).toEqual(['token-not-allowed'])
  })
})

// ---------------------------------------------------------------------------
// card-utils
// ---------------------------------------------------------------------------

describe('deck-utils', () => {
  it('每份卡组保存自己的检查模式与禁限卡表，创建/复制时保留', () => {
    const deck = createDeck({ name: 'MD 卡组', main: [BEWD], legalityMode: 'standard', lflistId: 'MasterDuel' })
    expect(deck.legalityMode).toBe('standard')
    expect(deck.lflistId).toBe('MasterDuel')
    const dup = duplicateDeck(deck)
    expect(dup.legalityMode).toBe('standard')
    expect(dup.lflistId).toBe('MasterDuel')
    // 未指定时不写入可选字段（旧卡组与旧备份保持不变）
    const plain = createDeck({ name: '旧卡组' })
    expect('legalityMode' in plain).toBe(false)
    expect('lflistId' in plain).toBe(false)
  })

  it('createDeck / renameDeck / duplicateDeck / touchDeck / deckSummary', () => {
    const deck = createDeck({ name: '初始', main: [BEWD, BEWD] })
    expect(typeof deck.id).toBe('string')
    expect(deck.id.length).toBeGreaterThan(0)
    expect(deck.name).toBe('初始')
    expect(deck.coverCode).toBe(0)
    expect(deck.main).toEqual([BEWD, BEWD])
    expect(deck.extra).toEqual([])
    expect(deck.side).toEqual([])
    expect(deck.createdAt).toBe(deck.updatedAt)

    const blank = createDeck()
    expect(blank.name).toBeTruthy()
    expect(blank.coverCode).toBe(0)
    expect(blank.id).not.toBe(deck.id)

    const renamed = renameDeck(deck, '  新名字  ')
    expect(renamed.name).toBe('新名字')
    expect(renamed.id).toBe(deck.id)
    expect(renamed.updatedAt).toBeGreaterThan(deck.updatedAt)
    expect(renamed.main).not.toBe(deck.main)
    expect(deck.name).toBe('初始')

    const dup = duplicateDeck(deck)
    expect(dup.id).not.toBe(deck.id)
    expect(dup.name).toBe('初始 (副本)')
    expect(dup.main).toEqual(deck.main)
    expect(dup.main).not.toBe(deck.main)
    expect(dup.coverCode).toBe(deck.coverCode)

    const dup2 = duplicateDeck(deck, '指定名')
    expect(dup2.name).toBe('指定名')

    const touched = touchDeck(deck)
    expect(touched.updatedAt).toBeGreaterThan(deck.updatedAt)
    expect(touched.id).toBe(deck.id)
    expect(touched.main).not.toBe(deck.main)
    expect(touched.main).toEqual(deck.main)

    expect(deckSummary(makeDeck([BEWD, DM], [FLAME_SWORDSMAN], [ASH, ASH]))).toEqual({ main: 2, extra: 1, side: 2 })
  })

  it('addCardToDeck：未知卡、同名上限、异画同名、maxCopies=0、封面', () => {
    const empty = createDeck({ name: 'a' })

    const unknown = addCardToDeck(empty, 999999999, 'main', env.db)
    expect(unknown.added).toBe(false)
    expect(unknown.reason).toBeTruthy()
    expect(unknown.deck).toBe(empty)

    let deck = empty
    for (let i = 0; i < 3; i++) {
      const r = addCardToDeck(deck, BEWD, 'main', env.db)
      expect(r.added).toBe(true)
      deck = r.deck
    }
    expect(deck.main).toEqual([BEWD, BEWD, BEWD])
    expect(deck.coverCode).toBe(BEWD)
    expect(deck.updatedAt).toBeGreaterThan(empty.updatedAt)

    const fourth = addCardToDeck(deck, BEWD, 'main', env.db)
    expect(fourth.added).toBe(false)
    expect(fourth.deck).toBe(deck)
    expect(fourth.reason).toContain('青眼白龙')
    expect(fourth.reason).toContain('3')

    // 异画与本体同名：第 4 张（异画）被拒
    const alt = addCardToDeck(deck, BEWD_ALT, 'main', env.db)
    expect(alt.added).toBe(false)
    expect(alt.reason).toContain('青眼白龙')

    // 另一个分节独立计数；已设置的封面不被覆盖
    const side = addCardToDeck(deck, BEWD, 'side', env.db)
    expect(side.added).toBe(true)
    expect(side.deck.side).toEqual([BEWD])
    expect(side.deck.coverCode).toBe(BEWD)

    const withCover = addCardToDeck({ ...deck, coverCode: DM }, DM, 'main', env.db)
    expect(withCover.added).toBe(true)
    expect(withCover.deck.coverCode).toBe(DM)

    // maxCopies = 0 表示不限
    let unlimited = deck
    for (let i = 0; i < 5; i++) {
      const r = addCardToDeck(unlimited, BEWD, 'main', env.db, { maxCopies: 0 })
      expect(r.added).toBe(true)
      unlimited = r.deck
    }
    expect(unlimited.main.filter((c) => c === BEWD).length).toBe(8)

    // 自定义上限 2
    let custom = addCardToDeck(empty, DM, 'main', env.db, { maxCopies: 2 }).deck
    expect(addCardToDeck(custom, DM, 'main', env.db, { maxCopies: 2 }).added).toBe(true)
    custom = addCardToDeck(custom, DM, 'main', env.db, { maxCopies: 2 }).deck
    expect(custom.main).toEqual([DM, DM])
    expect(addCardToDeck(custom, DM, 'main', env.db, { maxCopies: 2 }).added).toBe(false)
  })

  it('removeCardFromDeck 每次移除一张，未找到时原样返回', () => {
    const deck = makeDeck([BEWD, DM, BEWD, ROCK])
    const once = removeCardFromDeck(deck, BEWD, 'main')
    expect(once.main).toEqual([DM, BEWD, ROCK])
    expect(once.updatedAt).toBeGreaterThan(deck.updatedAt)
    const twice = removeCardFromDeck(once, BEWD, 'main')
    expect(twice.main).toEqual([DM, ROCK])
    const missing = removeCardFromDeck(twice, BEWD, 'main')
    expect(missing).toBe(twice)
    expect(missing.main).toEqual([DM, ROCK])
  })

  it('setCardCountInDeck 保留首次出现位置并受同名上限约束', () => {
    const deck = makeDeck([BEWD, DM, BEWD, ROCK])
    const three = setCardCountInDeck(deck, BEWD, 'main', 3, env.db)
    expect(three.main).toEqual([BEWD, BEWD, BEWD, DM, ROCK])

    const zero = setCardCountInDeck(deck, BEWD, 'main', 0, env.db)
    expect(zero.main).toEqual([DM, ROCK])

    const appended = setCardCountInDeck(makeDeck([ROCK]), DM, 'main', 2, env.db)
    expect(appended.main).toEqual([ROCK, DM, DM])

    // 默认上限 3
    const clamped = setCardCountInDeck(makeDeck([BEWD]), BEWD, 'main', 5, env.db)
    expect(clamped.main).toEqual([BEWD, BEWD, BEWD])

    // 异画占用同名额度：已有 1 张异画，本体最多再加 2 张
    const aliasClamped = setCardCountInDeck(makeDeck([BEWD_ALT, ROCK]), BEWD, 'main', 3, env.db)
    expect(aliasClamped.main).toEqual([BEWD_ALT, ROCK, BEWD, BEWD])

    // maxCopies = 0 不限
    const unlimited = setCardCountInDeck(makeDeck([BEWD]), BEWD, 'main', 5, env.db, { maxCopies: 0 })
    expect(unlimited.main).toEqual([BEWD, BEWD, BEWD, BEWD, BEWD])

    // 无变化时返回原对象
    const noChange = setCardCountInDeck(makeDeck([BEWD, DM]), BEWD, 'main', 1, env.db)
    expect(noChange).toEqual(expect.objectContaining({ main: [BEWD, DM] }))
    expect(noChange.main).toEqual([BEWD, DM])
  })

  it('moveCardBetweenSections 移动一张并追加到目标分节末尾', () => {
    const deck = makeDeck([BEWD, DM], [FLAME_SWORDSMAN], [ASH])
    const moved = moveCardBetweenSections(deck, DM, 'main', 'side')
    expect(moved.main).toEqual([BEWD])
    expect(moved.side).toEqual([ASH, DM])
    expect(moved.extra).toEqual([FLAME_SWORDSMAN])
    expect(moved.updatedAt).toBeGreaterThan(deck.updatedAt)
    expect(deck.main).toEqual([BEWD, DM])

    expect(moveCardBetweenSections(deck, DM, 'main', 'main')).toBe(deck)
    expect(moveCardBetweenSections(deck, ROCK, 'main', 'side')).toBe(deck)
  })

  it('sortDeckSection 按不同键升序稳定排序并返回新数组', () => {
    const input = [BEWD, DM, ROCK, GAIA]
    const snapshot = [...input]

    expect(sortDeckSection(input, env.db, 'code')).toEqual([GAIA, ROCK, DM, BEWD])
    expect(sortDeckSection(input, env.db, 'atk')).toEqual([ROCK, GAIA, DM, BEWD]) // 1300, 2300, 2500, 3000
    // def: ROCK 2000, DM 2100(idx1), GAIA 2100(idx3), BEWD 2500；同值保持原相对顺序
    expect(sortDeckSection(input, env.db, 'def')).toEqual([ROCK, DM, GAIA, BEWD])
    // level: ROCK 3, DM 7(idx1), GAIA 7(idx3), BEWD 8（同值保持 DM 在 GAIA 前）
    expect(sortDeckSection(input, env.db, 'level')).toEqual([ROCK, DM, GAIA, BEWD])
    // type: 怪兽均为 17，保持原顺序
    expect(sortDeckSection(input, env.db, 'type')).toEqual(input)
    expect(sortDeckSection([MST, TRAP_HOLE, BEWD, MONSTER_REBORN, FLAME_SWORDSMAN, DM], env.db, 'type'))
      .toEqual([MONSTER_REBORN, TRAP_HOLE, BEWD, DM, FLAME_SWORDSMAN, MST])

    // 同名同数值异画卡：完全同键时保持原相对顺序
    expect(sortDeckSection([BEWD_ALT, BEWD], env.db, 'atk')).toEqual([BEWD_ALT, BEWD])
    expect(sortDeckSection([BEWD, BEWD_ALT], env.db, 'atk')).toEqual([BEWD, BEWD_ALT])

    // 按卡名（中文拼音排序）：黑魔术师 < 青眼白龙
    const byName = sortDeckSection([BEWD_ALT, DM, BEWD], env.db, 'name')
    expect(byName).toEqual([DM, BEWD_ALT, BEWD])

    // 原数组不被修改，返回新数组
    expect(input).toEqual(snapshot)
    expect(sortDeckSection(input, env.db, 'code')).not.toBe(input)
  })
})
