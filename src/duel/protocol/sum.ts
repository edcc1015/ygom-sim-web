// SELECT_SUM（合计等级选择，如仪式召唤祭品）相关工具：数值含义、可选张数、与引擎一致的合法性预判。
import type { SumPrompt } from '../state/types'

/** SELECT_SUM 中单张卡的数值含义：低 16 位为等级（或整只祭品时可视为的等级），高 16 位非 0 时表示自身等级（如「栗球兽卫」：等级 1，可作等级 8 的整只祭品 → 65544 = 8 | 1<<16） */
export function sumAmountLabel(amount: number): string {
  const low = amount & 0xffff
  const high = (amount >>> 16) & 0xffff
  if (high > 0) return `等级 ${high}（可作等级 ${low} 的祭品）`
  return `等级 ${low}`
}

/** 与引擎 select_sum 校验一致的可选值统计（每张卡可取低/高 16 位两个可选等级） */
export function sumStats(amounts: number[]): { sumMin: number; sumMax: number; minOne: number } {
  let sumMin = 0, sumMax = 0, minOne = 0x7fffffff
  for (const a of amounts) {
    const o1 = a & 0xffff
    const o2 = (a >>> 16) & 0xffff
    const ms = o2 && o2 < o1 ? o2 : o1
    sumMin += ms
    sumMax += o2 > o1 ? o2 : o1
    if (ms < minOne) minOne = ms
  }
  return { sumMin, sumMax, minOne }
}

/** 合计选择最多可选张数：纯合计模式（selectMax=1，引擎 max=0）不限制张数（最多全部候选）；张数受限模式为 max */
export function sumPickLimit(prompt: SumPrompt): number {
  return prompt.selectMax === 1 ? prompt.selects.length : Math.max(prompt.max, 1)
}

/** 镜像引擎的 SELECT_SUM 校验，用于提前提示/禁用确认按钮（引擎仍为最终权威） */
export function isSumSelectionValid(prompt: SumPrompt, selectedIdx: number[]): boolean {
  const must = prompt.selectsMust.map((c) => c.amount)
  const chosen = selectedIdx.map((i) => prompt.selects[i]?.amount ?? 0)
  if (prompt.selectMax === 0) {
    const n = selectedIdx.length
    if (n < prompt.min || n > prompt.max) return false
    const amounts = [...must, ...chosen]
    if (amounts.length === 0) return false
    const acc0 = prompt.amount
    const dfs = (i: number, acc: number): boolean => {
      if (acc <= 0 || i >= amounts.length) return false
      const o1 = amounts[i] & 0xffff
      const o2 = (amounts[i] >>> 16) & 0xffff
      if (i === amounts.length - 1) return acc === o1 || acc === o2
      return (acc > o1 && dfs(i + 1, acc - o1)) || (o2 > 0 && acc > o2 && dfs(i + 1, acc - o2))
    }
    return dfs(0, acc0)
  }
  // 纯合计模式（引擎 selectMax=1）：maxSum >= 目标 且 去掉最小的一张后合计最小和 < 目标
  const amounts = [...must, ...chosen]
  if (amounts.length === 0) return false
  const { sumMin, sumMax, minOne } = sumStats(amounts)
  return !(sumMax < prompt.amount || sumMin - minOne >= prompt.amount)
}
