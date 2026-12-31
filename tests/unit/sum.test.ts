// SELECT_SUM（合计等级选择，如仪式召唤祭品）工具测试
import { describe, expect, it } from 'vitest'
import { isSumSelectionValid, sumAmountLabel, sumPickLimit, sumStats } from '../../src/duel/protocol/sum'
import type { SumPrompt } from '../../src/duel/state/types'

function prompt(partial: Partial<SumPrompt> & { amounts: number[] }): SumPrompt {
  const base: SumPrompt = {
    kind: 'sum', messageType: 23, player: 0, step: 0,
    selectMax: 1, amount: 8, min: 0, max: 0, selectsMust: [],
    selects: partial.amounts.map((amount, i) => ({ code: 1000 + i, controller: 0, location: 2, sequence: i, amount })),
  }
  const { amounts: _am, ...rest } = partial
  return { ...base, ...rest }
}

describe('SELECT_SUM 合计等级工具', () => {
  it('数值含义：普通等级与「整只祭品」双值（栗球兽卫 65544 = 8 | 1<<16）', () => {
    expect(sumAmountLabel(1)).toBe('等级 1')
    expect(sumAmountLabel(8)).toBe('等级 8')
    expect(sumAmountLabel(65544)).toBe('等级 1（可作等级 8 的祭品）')
    const s = sumStats([65544, 1, 8, 3])
    expect(s).toEqual({ sumMin: 1 + 1 + 8 + 3, sumMax: 8 + 1 + 8 + 3, minOne: 1 })
  })

  it('可选张数：纯合计模式（selectMax=1）不受 max=0 限制，可多选；张数受限模式取 max', () => {
    expect(sumPickLimit(prompt({ amounts: [1, 8, 3, 2] }))).toBe(4)
    expect(sumPickLimit(prompt({ amounts: [1, 2, 3], selectMax: 0, min: 1, max: 2 }))).toBe(2)
  })

  it('纯合计模式合法性（镜像引擎）：可多选，但必须达标且不过量', () => {
    const p = prompt({ amounts: [65544, 1, 8, 3] }) // 栗球兽卫(1/8)、栗子球(1)、青眼白龙(8)、岩石巨兵(3)
    expect(isSumSelectionValid(p, [])).toBe(false)
    expect(isSumSelectionValid(p, [0])).toBe(true) // 栗球兽卫整只作为等级 8 祭品
    expect(isSumSelectionValid(p, [2])).toBe(true) // 青眼白龙等级 8
    expect(isSumSelectionValid(p, [1])).toBe(false) // 栗子球等级 1 不足
    expect(isSumSelectionValid(p, [1, 2])).toBe(false) // 1+8 过量（去掉最小的 1 仍达标）
    expect(isSumSelectionValid(p, [0, 3])).toBe(true) // 栗球兽卫(8) + 岩石巨兵(3)
    expect(isSumSelectionValid(p, [0, 1])).toBe(true) // 栗球兽卫(8) + 栗子球(1)
  })

  it('张数受限模式合法性：张数范围 + 合计恰好等于目标（含必须选择的卡）', () => {
    const p = prompt({ amounts: [1, 2, 3, 4], selectMax: 0, amount: 3, min: 2, max: 2 })
    expect(isSumSelectionValid(p, [0, 1])).toBe(true) // 1+2=3
    expect(isSumSelectionValid(p, [2])).toBe(false) // 张数不足
    expect(isSumSelectionValid(p, [0, 2])).toBe(false) // 1+3=4
    const withMust = prompt({ amounts: [1, 2], selectMax: 0, amount: 3, min: 1, max: 1, selectsMust: [{ code: 9, controller: 0, location: 2, sequence: 9, amount: 2 }] })
    expect(isSumSelectionValid(withMust, [0])).toBe(true) // 必须(2)+所选(1)=3
    expect(isSumSelectionValid(withMust, [1])).toBe(false)
  })
})
