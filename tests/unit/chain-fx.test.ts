import { describe, expect, it } from 'vitest'
import { chainFxFromEvents, createChainFxState } from '../../src/duel/state/chain-fx'
import { useChainFxStore } from '../../src/duel/state/chain-fx-store'
import type { DuelEvent } from '../../src/duel/state/types'

const ROTA = 32807846
const ASH = 14558127
const fakeDb = {
  has: (code: number) => code === ROTA || code === ASH,
  name: (code: number) => (code === ROTA ? '增援' : code === ASH ? '灰流丽' : `#${code}`),
  describeNumber: (d: bigint, lang: string, ctx?: { cardCode?: number }) => `desc:${d}:${ctx?.cardCode ?? 0}:${lang}`,
} as never

let seq = 0
const ev = (type: string, data: Record<string, unknown> = {}): DuelEvent => ({ seq: seq++, step: 1, type, data })

describe('连锁动画队列：引擎事件 → 动画项', () => {
  it('发动连锁 → 逐条处理 → 效果无效 → 连锁结束（真实事件序列）', () => {
    const st = createChainFxState()
    const events = [
      ev('chaining', { code: ROTA, controller: 0, location: 0x08, sequence: 0, description: '0', chainSize: 1 }),
      ev('chained', { chainSize: 1 }),
      ev('chaining', { code: ASH, controller: 1, location: 0x02, sequence: 0, description: '15265302577152', chainSize: 2 }),
      ev('chained', { chainSize: 2 }),
      ev('chainSolving', { chainSize: 2 }),
      ev('chainDisabled', { chainSize: 1 }),
      ev('chainSolved', { chainSize: 2 }),
      ev('chainSolving', { chainSize: 1 }),
      ev('chainSolved', { chainSize: 1 }),
      ev('chainEnd'),
    ]
    const items = chainFxFromEvents(st, events, fakeDb)
    expect(items.map((i) => i.kind)).toEqual(['activate', 'activate', 'resolve', 'disabled', 'resolve', 'end'])
    // 发动 C1 / C2：右侧连锁堆叠逐步增长
    expect(items[0]).toMatchObject({ kind: 'activate', chainLink: 1, code: ROTA, cardName: '增援', controller: 0 })
    expect(items[0].links.map((l) => l.chainLink)).toEqual([1])
    expect(items[1]).toMatchObject({ kind: 'activate', chainLink: 2, code: ASH, cardName: '灰流丽', controller: 1 })
    expect(items[1].desc).toBe('desc:15265302577152:14558127:zh-CN')
    expect(items[1].links.map((l) => l.name)).toEqual(['增援', '灰流丽'])
    // C2 先处理 → C1 效果被无效 → C1 处理 → 连锁结束
    expect(items[2]).toMatchObject({ kind: 'resolve', chainLink: 2, code: ASH, cardName: '灰流丽' })
    expect(items[3]).toMatchObject({ kind: 'disabled', chainLink: 1, code: ROTA, cardName: '增援' })
    expect(items[4]).toMatchObject({ kind: 'resolve', chainLink: 1, code: ROTA, cardName: '增援' })
    expect(items[5]).toMatchObject({ kind: 'end' })
    expect(items[5].links.map((l) => l.chainLink)).toEqual([1, 2])
    // 连锁结束后堆叠清空；下一轮连锁从 C1 重新开始
    expect(st.links.size).toBe(0)
    const next = chainFxFromEvents(st, [ev('chaining', { code: ROTA, controller: 0, location: 0x08, description: '0', chainSize: 1 }), ev('chainEnd')], fakeDb)
    expect(next.map((i) => i.kind)).toEqual(['activate', 'end'])
    expect(next[0].links.map((l) => l.chainLink)).toEqual([1])
  })

  it('发动被无效（chainNegated）与未知卡牌/非法描述兜底', () => {
    const st = createChainFxState()
    const items = chainFxFromEvents(st, [
      ev('chaining', { code: 999, controller: 1, location: 0x02, description: 'not-a-number', chainSize: 1 }),
      ev('chainNegated', { chainSize: 1 }),
      ev('chainSolving', { chainSize: 9 }), // 不存在的连锁序号不产生动画
      ev('chainEnd'),
    ], fakeDb)
    expect(items.map((i) => i.kind)).toEqual(['activate', 'negated', 'end'])
    expect(items[0]).toMatchObject({ code: 999, cardName: '#999', desc: '' })
    expect(items[1]).toMatchObject({ kind: 'negated', chainLink: 1, code: 999, cardName: '#999' })
  })

  it('动画队列 store：入队、取出一条、清空', () => {
    useChainFxStore.getState().clear()
    const st = createChainFxState()
    const items = chainFxFromEvents(st, [
      ev('chaining', { code: ROTA, controller: 0, location: 0x08, description: '0', chainSize: 1 }),
      ev('chainSolving', { chainSize: 1 }),
      ev('chainEnd'),
    ], fakeDb)
    useChainFxStore.getState().enqueue(items)
    expect(useChainFxStore.getState().queue.map((i) => i.kind)).toEqual(['activate', 'resolve', 'end'])
    useChainFxStore.getState().shift()
    expect(useChainFxStore.getState().queue.map((i) => i.kind)).toEqual(['resolve', 'end'])
    useChainFxStore.getState().enqueue([])
    expect(useChainFxStore.getState().queue.length).toBe(2)
    useChainFxStore.getState().clear()
    expect(useChainFxStore.getState().queue).toEqual([])
  })
})
