// YDKE 卡组码（ydke://）解析与导出单元测试。
import { describe, expect, it } from 'vitest'
import { exportYdke, isYdkeCode, MAX_YDKE_CHARS, parseYdke } from '../../src/decks/ydke'
import { getNodeEnv } from '../helpers/node-env'

const BEWD = 89631139 // 青眼白龙
const GIANT = 13039848 // 岩石巨兵
const FLAME_SWORDSMAN = 45231177 // 炎之剑士
const REBORN = 83764719 // 死者苏生（其小端编码的 base64 含 '+'）

describe('ydke 卡组码', () => {
  it('isYdkeCode 识别前缀（忽略首尾空白与大小写）', () => {
    expect(isYdkeCode('ydke://abc')).toBe(true)
    expect(isYdkeCode('  YDKE://abc!')).toBe(true)
    expect(isYdkeCode('#main\n89631139')).toBe(false)
    expect(isYdkeCode('')).toBe(false)
  })

  it('解析标准卡组码：小端 uint32 解码与分区拆分', async () => {
    const { db } = await getNodeEnv()
    // 主卡组 [89631139, 13039848]，额外 [45231177]，副卡组空
    const code = 'ydke://o6lXBej4xgA=!SSyyAg==!!'
    const r = parseYdke(code, db)
    expect(r.errors).toEqual([])
    expect(r.warnings).toEqual([])
    expect(r.main).toEqual([BEWD, GIANT])
    expect(r.extra).toEqual([FLAME_SWORDSMAN])
    expect(r.side).toEqual([])
  })

  it('容忍省略末尾 !、省略空的副卡组分区、换行/空白与 URL 安全 base64', async () => {
    const { db } = await getNodeEnv()
    // 仅主卡组一个分区、无结尾 !
    const onlyMain = parseYdke('ydke://o6lXBej4xgA=', db)
    expect(onlyMain.errors).toEqual([])
    expect(onlyMain.main).toEqual([BEWD, GIANT])
    expect(onlyMain.extra).toEqual([])
    expect(onlyMain.side).toEqual([])
    // 两个分区（主 + 额外）
    const two = parseYdke('ydke://o6lXBej4xgA=!SSyyAg==', db)
    expect(two.errors).toEqual([])
    expect(two.extra).toEqual([FLAME_SWORDSMAN])
    // 中间插入换行 / 零宽字符
    const messy = parseYdke('  ydke://o6lX\nBej4\txgA= !SSyy\u200bAg==!!  ', db)
    expect(messy.errors).toEqual([])
    expect(messy.main).toEqual([BEWD, GIANT])
    // URL 安全 base64：83764719 → 标准 "7yX+BA=="，URL 安全 "7yX-BA=="
    const urlSafe = parseYdke('ydke://7yX-BA==!!!', db)
    expect(urlSafe.errors).toEqual([])
    expect(urlSafe.main).toEqual([REBORN])
    const std = parseYdke('ydke://7yX+BA==!!!', db)
    expect(std.main).toEqual([REBORN])
  })

  it('exportYdke 与 parseYdke 往返一致', async () => {
    const { db } = await getNodeEnv()
    const deck = {
      main: [BEWD, BEWD, BEWD, GIANT, REBORN, 13039848, 43096270, 69140098],
      extra: [FLAME_SWORDSMAN, 45231177],
      side: [REBORN],
    }
    const code = exportYdke(deck)
    expect(code.startsWith('ydke://')).toBe(true)
    expect(code.endsWith('!')).toBe(true)
    // 与独立的显式小端编码结果对比（不依赖实现内部逻辑）
    const enc = (arr: number[]) => {
      const b = new Uint8Array(arr.length * 4)
      const v = new DataView(b.buffer)
      arr.forEach((c, i) => v.setUint32(i * 4, c, true))
      return Buffer.from(b).toString('base64')
    }
    expect(code).toBe(`ydke://${enc(deck.main)}!${enc(deck.extra)}!${enc(deck.side)}!`)
    const back = parseYdke(code, db)
    expect(back.errors).toEqual([])
    expect(back.warnings).toEqual([])
    expect(back.main).toEqual(deck.main)
    expect(back.extra).toEqual(deck.extra)
    expect(back.side).toEqual(deck.side)
    // 空卡组
    expect(exportYdke({ main: [], extra: [], side: [] })).toBe('ydke://!!!')
    expect(parseYdke('ydke://!!!', db).errors).toEqual([])
  })

  it('未知卡牌 ID 与非法 ID 跳过并给出警告', async () => {
    const { db } = await getNodeEnv()
    // 在有效卡牌 ID 范围内找一个数据库中不存在的 ID（≥1e8 且 <0x10000000）
    let unknownId = 0
    for (let c = 0x0fffffff; c > 0x0ffff000; c--) { if (!db.has(c)) { unknownId = c; break } }
    expect(unknownId).toBeGreaterThan(0)
    // 主卡组: [未知ID, 89631139] → 未知 ID 警告并跳过，其余正常解析
    const bytes = new Uint8Array(8)
    new DataView(bytes.buffer).setUint32(0, unknownId, true)
    new DataView(bytes.buffer).setUint32(4, BEWD, true)
    const r = parseYdke(`ydke://${Buffer.from(bytes).toString('base64')}!!!`, db)
    expect(r.errors).toEqual([])
    expect(r.main).toEqual([BEWD])
    expect(r.warnings.some((w) => w.includes(`未知卡牌 ID ${unknownId}`))).toBe(true)
    // 0 与非卡牌范围内的大数 → 无效 ID 警告
    const bad = new Uint8Array(8)
    new DataView(bad.buffer).setUint32(0, 0, true)
    new DataView(bad.buffer).setUint32(4, 0x20000000, true)
    const r2 = parseYdke(`ydke://${Buffer.from(bad).toString('base64')}!!!`, db)
    expect(r2.errors).toEqual([])
    expect(r2.main).toEqual([])
    expect(r2.warnings.filter((w) => w.includes('无效的卡牌 ID')).length).toBe(2)
  })

  it('结构性错误：空输入、缺少前缀、非法 base64、字节长度非 4 的倍数、分区过多、超长', async () => {
    const { db } = await getNodeEnv()
    expect(parseYdke('', db).errors[0]).toContain('为空')
    expect(parseYdke('not-a-code', db).errors[0]).toContain('ydke:// 开头')
    expect(parseYdke('ydke://***!!!', db).errors[0]).toContain('base64 数据无效')
    // "QQ==" 解码为 1 字节 → 不是 4 的倍数
    const truncated = parseYdke('ydke://QQ==!!!', db)
    expect(truncated.errors.some((e) => e.includes('不是 4 的倍数'))).toBe(true)
    expect(truncated.main).toEqual([])
    // 4 个非空分区
    const tooMany = parseYdke('ydke://o6lXBQ==!o6lXBQ==!o6lXBQ==!o6lXBQ==', db)
    expect(tooMany.errors.some((e) => e.includes('格式无效'))).toBe(true)
    // 超长输入
    const huge = 'ydke://' + 'A'.repeat(MAX_YDKE_CHARS + 10)
    expect(parseYdke(huge, db).errors[0]).toContain('过长')
    // 一个分区损坏不影响其它分区的解析结果（额外卡组段损坏时，主卡组与副卡组仍正常解析）
    const partial = parseYdke('ydke://o6lXBQ==!***!SSyyAg==!', db)
    expect(partial.main).toEqual([BEWD])
    expect(partial.extra).toEqual([])
    expect(partial.side).toEqual([FLAME_SWORDSMAN])
    expect(partial.errors.some((e) => e.includes('额外卡组'))).toBe(true)
  })
})
