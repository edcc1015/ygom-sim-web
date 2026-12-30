// 中文效果简述（texts.str1..str16）与英文效果简述的对齐。
//
// 背景：效果提示文本（aux.Stringid(id, k) → texts.str{k+1}）以 BabelCDB/当前脚本为准；
// 第三方简体中文库（mycard）的部分卡牌译文落后于脚本更新，会出现“整组后移”——例如新脚本在编号 0
// 新增了一条“特殊召唤”描述，而中文译文仍按旧编号存了 3 条（检索 / 交换位置 / 是否回到手卡），
// 直接按相同下标读取就会把“检索怪兽”显示成“交换位置”。
//
// 本模块基于两份字符串表的结构线索（问句标点 ？/? ）判断中文表是否发生整体位移：
//  - positional：按相同下标使用中文（绝大多数卡牌；无位移证据时优先保持原位）
//  - remap     ：问句位置证明中文表相对英文表整体后移/前移，给出 zh 下标 → en 下标的映射
//  - english   ：存在冲突（无法用任何保持顺序的映射让问句位置一致）或无法唯一确定时，回退英文简述

export type EffectStringAlignment =
  | { mode: 'positional' }
  | { mode: 'remap'; zhToEn: Record<number, number> }
  | { mode: 'english' }

/** 是否为向玩家提问的“是/否”式简述（中英文分别以 ？ / ? 结尾） */
export function isQuestionString(s: string): boolean {
  const t = s.trim()
  return t.endsWith('?') || t.endsWith('？')
}

export function alignZhEffectStrings(zh: string[], en: string[]): EffectStringAlignment {
  const len = Math.max(zh.length, en.length)
  const Z: number[] = []
  const E: number[] = []
  for (let i = 0; i < len; i++) {
    const z = zh[i] ?? ''
    const e = en[i] ?? ''
    if (z.trim()) Z.push(i)
    if (e.trim()) E.push(i)
  }
  if (Z.length === 0) return { mode: 'english' }
  if (E.length === 0) return { mode: 'positional' } // 只有中文译文：按原位使用（无法进一步校验）

  const cands: { name: string; map: Record<number, number> }[] = []
  const push = (name: string, pairs: [number, number][]) => {
    const map: Record<number, number> = {}
    for (const [z, e] of pairs) map[z] = e
    const sig = JSON.stringify(map)
    if (!cands.some((c) => JSON.stringify(c.map) === sig)) cands.push({ name, map })
  }
  // 候选 1：原位（中文下标 = 英文下标）
  if (Z.every((i) => E.includes(i))) push('identity', Z.map((z) => [z, z]))
  // 候选 2/3：按顺序把中文条目映射到英文表的末尾 |Z| 项（整体后移）或开头 |Z| 项（整体前移）
  if (Z.length <= E.length && Z.length !== E.length) {
    const k = E.length - Z.length
    push('suffix', Z.map((z, j) => [z, E[k + j]]))
    push('prefix', Z.map((z, j) => [z, E[j]]))
  }

  // 问句标点一致性：只要任一方的字符串表里存在问句式简述，就用它过滤候选映射
  const hasQuestionCue = E.some((i) => isQuestionString(en[i])) || Z.some((j) => isQuestionString(zh[j]))
  const valid = hasQuestionCue
    ? cands.filter((c) => Object.entries(c.map).every(([z, e]) => isQuestionString(zh[Number(z)]) === isQuestionString(en[e])))
    : cands
  if (valid.length === 0) return { mode: 'english' }
  // 原位映射仍成立（或存在歧义但无证据表明位移）：保持原位
  if (valid.some((c) => c.name === 'identity')) return { mode: 'positional' }
  // 原位被问句证据否定且仅剩唯一映射（如 花诗：zh[0..2] → en[1..3]）：采用重映射
  if (valid.length === 1) return { mode: 'remap', zhToEn: valid[0].map }
  return { mode: 'english' }
}
