// 内置示例卡组回归测试：数量、OCG 禁限合规、卡牌存在性。
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import { getNodeEnv } from '../helpers/node-env'
import { PRESET_DECKS, presetToDeck } from '../../src/decks/presets'
import { checkDeck } from '../../src/decks/legality'
import { loadLflists } from '../../src/decks/lflist'

describe('内置示例卡组', () => {
  it('全部示例卡组卡牌均存在于数据库，且在标准构筑 + OCG 禁限卡表下合规', async () => {
    const env = await getNodeEnv()
    const lflists = loadLflists(JSON.parse(fs.readFileSync('public/data/lflists.json', 'utf-8')))
    const ocg = lflists.find((l) => l.id === 'OCG')
    expect(ocg).toBeTruthy()
    for (const p of PRESET_DECKS) {
      for (const code of [...p.main, ...p.extra]) expect(env.db.has(code), `${p.key} 引用了不存在的卡牌 ${code}`).toBe(true)
      const d = presetToDeck(p)
      const r = checkDeck(d, env.db, { mode: 'standard', lflist: ocg! })
      expect(r.errors.map((e) => e.message), `${p.key} 应合规`).toEqual([])
      expect(d.main.length).toBe(40)
      expect(d.extra.length).toBeLessThanOrEqual(15)
    }
  })
})
