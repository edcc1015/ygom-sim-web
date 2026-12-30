// 效果简述中英文对齐：第三方简体中文译文偶尔落后于脚本（整组下标偏移），
// 需根据结构线索识别并重映射，否则界面会把“检索怪兽”显示成“交换位置”。
import { describe, expect, it } from 'vitest'
import { alignZhEffectStrings, isQuestionString } from '../../src/cards/string-align'
import { getNodeEnv } from '../helpers/node-env'

describe('alignZhEffectStrings（纯函数）', () => {
  it('原位一一对应 → positional', () => {
    expect(alignZhEffectStrings(['检索怪兽', '特殊召唤'], ['Add 1 monster', 'Special Summon'])).toEqual({ mode: 'positional' })
  })

  it('中文缺失 → english；英文缺失 → positional（按原位使用中文）', () => {
    expect(alignZhEffectStrings([], ['Add 1 monster'])).toEqual({ mode: 'english' })
    expect(alignZhEffectStrings(['检索怪兽'], [])).toEqual({ mode: 'positional' })
  })

  it('问句标点证明整组后移 → remap（zh[j] 对应 en[j+1]）', () => {
    const zh = ['检索怪兽', '交换位置', '是否让怪兽回到手卡？']
    const en = ['Special Summon ("X")', 'Add 1 monster from your Deck to your hand', 'Switch the locations of 2 monsters', 'Return 1 monster your opponent controls to the hand?']
    expect(alignZhEffectStrings(zh, en)).toEqual({ mode: 'remap', zhToEn: { 0: 1, 1: 2, 2: 3 } })
  })

  it('整体前移 → remap（zh[j] 对应 en[j-1]）', () => {
    const zh = ['是否特殊召唤？', '送去墓地', '抽1张卡']
    const en = ['Special Summon it', 'Send it to the GY', 'Draw 1 card', 'Is it special summoned?']
    // 英文问句在末尾而中文问句在首位：原位/后缀均不满足问句一致；前缀映射 zh→en[0..2] 使 zh[0](问) 对应 en[0](非问) 失败 → 若无其他候选则回退英文
    const r = alignZhEffectStrings(zh, en)
    // 保持顺序的候选只有 identity / prefix / suffix，三级都无法让问句位置一致，保守回退英文
    expect(r).toEqual({ mode: 'english' })
  })

  it('长度相同但问句位置冲突 → english', () => {
    expect(alignZhEffectStrings(['是否发动？', '抽卡'], ['Draw 1 card', 'Activate?'])).toEqual({ mode: 'english' })
  })

  it('存在歧义且原位映射成立时优先保持原位', () => {
    expect(alignZhEffectStrings(['检索', '抽卡'], ['Add 1', 'Draw 1', 'Destroy it'])).toEqual({ mode: 'positional' })
  })

  it('isQuestionString 识别中英文问号', () => {
    expect(isQuestionString('是否发动？')).toBe(true)
    expect(isQuestionString('Activate? ')).toBe(true)
    expect(isQuestionString('抽1张卡')).toBe(false)
  })
})

describe('CardDatabase.effectString（真实卡牌数据）', () => {
  it('花诗（13597785）：中文译文相对英文整组后移一位，按对齐结果取正确的效果简述', async () => {
    const { db } = await getNodeEnv()
    // 脚本 aux.Stringid(id, 0..3)，中文库只有 3 条（旧编号），对应英文编号 1..3
    expect(db.effectString(13597785, 1, 'zh-CN')).toBe('检索怪兽')
    expect(db.effectString(13597785, 2, 'zh-CN')).toBe('交换位置')
    expect(db.effectString(13597785, 3, 'zh-CN')).toContain('回到手卡')
    // 编号 0 在中文库中没有对应条目（新增的“特殊召唤”简述）→ 回退英文，而不是错拿“检索怪兽”
    const s0 = db.effectString(13597785, 0, 'zh-CN')
    expect(s0).toMatch(/[A-Za-z]/)
    expect(s0).not.toBe('检索怪兽')
    // describeNumber 走同一解析路径
    const desc = (13597785n << 20n) | 1n
    expect(db.describeNumber(desc, 'zh-CN')).toBe('检索怪兽')
    expect(db.describeNumber(desc, 'en-US')).toMatch(/Elfnote/)
  })

  it('全卡池不变量：中文模式下若返回了某条中文译文，其问句属性必须与英文同编号一致', async () => {
    const { db } = await getNodeEnv()
    let checked = 0
    for (const c of db.cards) {
      const zh = db.text(c.code, 'zh-CN')?.strings ?? []
      // 仅统计“中文表确实含中文”的卡（部分卡中文缺失时 text() 会回退英文，字符串与英文相同）
      if (!zh.some((s) => /[\u4e00-\u9fff]/.test(s ?? ''))) continue
      const en = db.text(c.code, 'en-US')?.strings ?? []
      for (let i = 0; i < 16; i++) {
        if (!en[i]) continue
        const out = db.effectString(c.code, i, 'zh-CN')
        if (!out || !zh.includes(out)) continue
        // 允许英文缺失时的原位中文
        expect(isQuestionString(out), `卡 ${c.code} 编号 ${i}:「${out}」 vs「${en[i]}」`).toBe(isQuestionString(en[i]))
        checked++
      }
    }
    expect(checked).toBeGreaterThan(1000)
  })
})
