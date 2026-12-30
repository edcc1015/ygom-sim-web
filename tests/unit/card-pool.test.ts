// 卡池数据回归：BabelCDB release-*.cdb（已正式发售但尚未并入 cards.cdb 的卡包）中的卡牌应可被导入/检索/对局使用。
import { describe, expect, it } from 'vitest'
import { getNodeEnv } from '../helpers/node-env'
import { parseYdk } from '../../src/decks/ydk'
import { exportYdke, parseYdke } from '../../src/decks/ydke'

const SHATTERING_SWORD = 77456448 // 魔法效果之剑（release-betb.cdb）

describe('卡池更新：release-*.cdb 卡包', () => {
  it('77456448「魔法效果之剑」已收录：数据库、中文文本与效果脚本齐备', async () => {
    const { db, scripts } = await getNodeEnv()
    expect(db.has(SHATTERING_SWORD)).toBe(true)
    expect(db.name(SHATTERING_SWORD)).toContain('魔法效果之剑')
    expect(db.desc(SHATTERING_SWORD)).toContain('对方场上的表侧表示的魔法卡')
    const card = db.get(SHATTERING_SWORD)!
    expect(card.type & 0x2).toBeTruthy() // 魔法卡
    expect(db.text(SHATTERING_SWORD, 'en-US')?.name).toContain('Spell Shattering Sword')
    expect(scripts.has('c77456448.lua')).toBe(true)
    expect(db.has(77456448)).toBe(true)
  })

  it('YDK / YDKE 卡组码导入均能识别该卡（不再报未知卡牌）', async () => {
    const { db } = await getNodeEnv()
    const ydk = parseYdk(`#created by test\n#main\n${SHATTERING_SWORD}\n${SHATTERING_SWORD}\n${SHATTERING_SWORD}\n#extra\n!side\n`, db)
    expect(ydk.errors).toEqual([])
    expect(ydk.main).toEqual([SHATTERING_SWORD, SHATTERING_SWORD, SHATTERING_SWORD])
    expect(ydk.warnings.filter((w) => w.includes(String(SHATTERING_SWORD)))).toEqual([])
    const code = exportYdke({ main: [SHATTERING_SWORD], extra: [], side: [] })
    const ydke = parseYdke(code, db)
    expect(ydke.errors).toEqual([])
    expect(ydke.main).toEqual([SHATTERING_SWORD])
  })

  it('卡图中已包含 77456448（若本地已运行过 images:fetch）', async () => {
    const fs = await import('node:fs')
    if (!fs.existsSync('public/data/card-images.json')) return // CI 中测试先于卡图下载运行
    const manifest = JSON.parse(fs.readFileSync('public/data/card-images.json', 'utf-8')) as { codes: number[] }
    expect(manifest.codes).toContain(SHATTERING_SWORD)
  })
})
