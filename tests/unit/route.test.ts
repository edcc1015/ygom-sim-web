// 展开路线录制：事件 → 路线节点整理、路线记录文件导出/导入校验、录制存储。
import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { getNodeEnv } from '../helpers/node-env'
import { RouteBuilder } from '../../src/recordings/route-builder'
import { parseRouteFileText, serializeRouteFile, buildRouteFile, safeRecordingFileName } from '../../src/recordings/route-file'
import { recordingRepo } from '../../src/storage'
import type { DuelEvent } from '../../src/duel/state/types'
import type { RouteRecording } from '../../src/recordings/types'

const SCRAP_TUNER = 63977008 // 废品同调士（调整，等级 3）
const JUNK_WARRIOR = 60800381 // 废品战士（同调，等级 5）
const POT = 55144522 // 强欲之壶
const GRIFFOH = 97462632 // 栗球兽卫
const SKULL = 24088928 // 混沌之魔王-骸骨恶魔
const GIANT = 13039848

let seq = 0
function ev(type: string, data: Record<string, unknown> = {}): DuelEvent {
  return { seq: seq++, step: 1, type, data }
}

describe('RouteBuilder：引擎事件 → 展开路线节点', () => {
  it('同调召唤：素材先送墓再召唤 → 合并为带素材的同调召唤节点（不重复记录素材送墓）', async () => {
    const { db } = await getNodeEnv()
    const b = new RouteBuilder(db, { playerLabel: (p) => (p === 0 ? '我方' : '对方') })
    b.ingest([ev('turn', { player: 0, turn: 2 })])
    const nodes = b.ingest([
      ev('move', { card: SCRAP_TUNER, from: { controller: 0, location: 0x04, sequence: 0 }, to: { controller: 0, location: 0x10, sequence: 1 }, reason: 0x80000 | 0x400 }),
      ev('move', { card: GIANT, from: { controller: 0, location: 0x04, sequence: 1 }, to: { controller: 0, location: 0x10, sequence: 2 }, reason: 0x80000 }),
      ev('summoning', { code: JUNK_WARRIOR, controller: 0, location: 0x04, sequence: 5, position: 0x1, kind: 'special' }),
    ])
    expect(nodes).toHaveLength(1)
    expect(nodes[0].kind).toBe('synchro')
    expect(nodes[0].title).toBe('同调召唤')
    expect(nodes[0].turn).toBe('第2回合')
    expect(nodes[0].cards.map((c) => c.name)).toEqual([db.name(JUNK_WARRIOR)])
    expect(nodes[0].materials?.map((c) => c.name)).toEqual([db.name(SCRAP_TUNER), db.name(GIANT)])
    expect(nodes[0].text).toContain('同调召唤')
    expect(nodes[0].text).toContain('素材')
  })

  it('融合/超量/连接/仪式/灵摆/特殊召唤按怪兽类型归类', async () => {
    const { db } = await getNodeEnv()
    const typeOf = (code: number) => db.get(code)?.type ?? 0
    // 用合成卡牌类型构造数据库代理，验证分类逻辑
    const fakeDb = {
      has: () => true,
      name: (code: number) => `卡${code}`,
      get: (code: number) => ({ type: typeOf(code) }),
      describeNumber: () => '',
      victoryText: () => '胜利',
    } as unknown as typeof db
    const typeFor: Record<number, number> = {
      101: 0x40 | 0x21, // 融合
      102: 0x800000 | 0x21, // 超量
      103: 0x4000000 | 0x21, // 连接
      104: 0x80 | 0x21, // 仪式
      105: 0x1000000 | 0x21, // 灵摆
      106: 0x21, // 效果
    }
    ;(fakeDb as unknown as { get: (c: number) => { type: number } }).get = (code: number) => ({ type: typeFor[code] ?? 0x21 })
    const b = new RouteBuilder(fakeDb, { playerLabel: (p) => (p === 0 ? '我方' : '对方') })
    const nodes = b.ingest(Object.keys(typeFor).map((k) => ev('summoning', { code: Number(k), controller: 0, location: 0x04, sequence: 0, position: 0x1, kind: 'special' })))
    expect(nodes.map((n) => n.kind)).toEqual(['fusion', 'xyz', 'link', 'ritual', 'pendulum', 'special'])
    expect(nodes.map((n) => n.title)).toEqual(['融合召唤', '超量召唤', '连接召唤', '仪式召唤', '灵摆召唤', '特殊召唤'])
  })

  it('发动效果/陷阱/魔法、抽卡（隐藏对手抽卡）、丢弃、盖放、除外、加入手牌、攻击与战斗、伤害、胜负', async () => {
    const { db } = await getNodeEnv()
    const b = new RouteBuilder(db, { playerLabel: (p) => (p === 0 ? '我方' : '对方'), hideDrawOf: 1 })
    const nodes = b.ingest([
      ev('chaining', { code: POT, controller: 0, location: 0x02, sequence: 0, description: '0', chainSize: 1 }),
      ev('move', { card: POT, from: { controller: 0, location: 0x08, sequence: 0 }, to: { controller: 0, location: 0x10, sequence: 1 }, reason: 0x40 }),
      ev('draw', { player: 0, cards: [{ code: GIANT, position: 0 }] }),
      ev('draw', { player: 1, cards: [{ code: GIANT, position: 0 }, { code: POT, position: 0 }] }),
      ev('move', { card: SKULL, from: { controller: 0, location: 0x02, sequence: 1 }, to: { controller: 0, location: 0x10, sequence: 2 }, reason: 0x4000 | 0x40 }),
      ev('move', { card: GRIFFOH, from: { controller: 0, location: 0x04, sequence: 0 }, to: { controller: 0, location: 0x20, sequence: 0 }, reason: 0x40 }),
      ev('move', { card: GIANT, from: { controller: 0, location: 0x01, sequence: 0 }, to: { controller: 0, location: 0x02, sequence: 2 }, reason: 0x40 }),
      ev('set', { code: POT, controller: 0, location: 0x08, sequence: 1, position: 0x8 }),
      ev('attack', { card: { controller: 0, location: 0x04, sequence: 0, code: GIANT }, target: null }),
      ev('battle', { card: { controller: 0, location: 0x04, sequence: 0, code: GIANT, attack: 1300, defense: 2000, destroyed: false }, target: { controller: 1, location: 0x04, sequence: 0, code: 43096270, attack: 1000, defense: 1000, destroyed: true } }),
      ev('damage', { player: 1, amount: 300 }),
      ev('win', { player: 0, reason: 1 }),
    ])
    expect(nodes.map((n) => n.kind)).toEqual(['activate', 'toGrave', 'draw', 'draw', 'discard', 'banish', 'toHand', 'set', 'attack', 'battle', 'damage', 'win'])
    expect(nodes[0].title).toBe('发动魔法')
    expect(nodes[2].cards.map((c) => c.name)).toEqual([db.name(GIANT)])
    expect(nodes[3].cards).toEqual([]) // 隐藏对手抽卡
    expect(nodes[3].text).toContain('抽了 2 张卡')
    expect(nodes[4].title).toBe('丢弃')
    expect(nodes[4].cards[0].name).toBe(db.name(SKULL))
    expect(nodes[5].dest).toBe('除外区')
    expect(nodes[6].title).toBe('加入手牌')
    expect(nodes[9].targets?.[0].code).toBe(43096270)
    expect(nodes[9].text).toContain('被战斗破坏')
  })
})

describe('展开路线记录文件（导出 / 导入校验）', () => {
  const sample: RouteRecording = {
    id: 'route-1', name: '示例展开', createdAt: 1700000000000, updatedAt: 1700000001000,
    deckName0: '卡组A', deckName1: '卡组B', startTurn: 2, endTurn: 2,
    nodes: [
      { id: 'n1', kind: 'activate', title: '发动魔法', text: '我方 发动魔法「强欲之壶」', player: 0, cards: [{ code: POT, name: '强欲之壶' }], chain: 1, turn: '第2回合' },
      { id: 'n2', kind: 'synchro', title: '同调召唤', text: '我方 同调召唤「废品战士」', player: 0, cards: [{ code: JUNK_WARRIOR, name: '废品战士' }], materials: [{ code: SCRAP_TUNER, name: '废品调谐士' }], turn: '第2回合' },
    ],
  }

  it('序列化 → 解析往返一致，并生成新的导入 id（source=imported）', () => {
    const text = serializeRouteFile(sample, 'd-test')
    const file = JSON.parse(text)
    expect(file.format).toBe('cts-route')
    expect(file.version).toBe(1)
    expect(file.dataVersion).toBe('d-test')
    const r = parseRouteFileText(text)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.recording.id).not.toBe(sample.id)
    expect(r.recording.id.startsWith('route-import-')).toBe(true)
    expect(r.recording.source).toBe('imported')
    expect(r.recording.name).toBe(sample.name)
    expect(r.recording.nodes).toEqual(sample.nodes)
    expect(r.recording.deckName0).toBe('卡组A')
  })

  it('拒绝非法文件并给出中文错误', () => {
    expect(parseRouteFileText('').ok).toBe(false)
    expect(parseRouteFileText('{not json').ok).toBe(false)
    expect(parseRouteFileText(JSON.stringify({ format: 'other', version: 1, recording: { nodes: [] } })).ok).toBe(false)
    expect(parseRouteFileText(JSON.stringify({ format: 'cts-route', version: 99, recording: { nodes: [] } })).ok).toBe(false)
    const noNodes = parseRouteFileText(JSON.stringify({ format: 'cts-route', version: 1, recording: { name: 'x' } }))
    expect(noNodes.ok).toBe(false)
    const badNode = parseRouteFileText(JSON.stringify({ format: 'cts-route', version: 1, recording: { name: 'x', nodes: [null] } }))
    expect(badNode.ok).toBe(false)
    const tooMany = parseRouteFileText(JSON.stringify({ format: 'cts-route', version: 1, recording: { name: 'x', nodes: Array.from({ length: 700 }, () => ({ kind: 'other', title: 't', text: '' })) } }))
    expect(tooMany.ok).toBe(false)
  })

  it('导入时净化节点字段（未知 kind → other、超量卡牌截断、缺名兜底）', () => {
    const raw = {
      format: 'cts-route', version: 1,
      recording: {
        name: '   ',
        nodes: [{
          id: 'x', kind: 'evil-kind', title: '发动', text: 't'.repeat(5000), player: 9, chain: -3,
          cards: Array.from({ length: 80 }, (_, i) => ({ code: 100 + i, name: '' })),
          materials: [{ code: 'bad' }], extraUnknown: { huge: true },
        }],
      },
    }
    const r = parseRouteFileText(JSON.stringify(raw))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.recording.name).toBe('导入的展开路线')
    const n = r.recording.nodes[0]
    expect(n.kind).toBe('other')
    expect(n.text.length).toBe(1000)
    expect(n.player).toBeUndefined()
    expect(n.chain).toBe(0)
    expect(n.cards.length).toBe(30)
    expect(n.cards[0].name).toBe('#100')
    expect(n.materials).toBeUndefined()
    expect((n as unknown as Record<string, unknown>).extraUnknown).toBeUndefined()
  })

  it('文件名清理', () => {
    expect(safeRecordingFileName('我方 vs 对方: 测试/路线?')).toBe('展开路线-我方 vs 对方_ 测试_路线_')
    expect(buildRouteFile(sample).recording.id).toBe('route-1')
  })
})

describe('录制存储（IndexedDB recordings 存储）', () => {
  it('保存 / 列表（按创建时间倒序）/ 删除', async () => {
    await recordingRepo.clear()
    const a: RouteRecording = { id: 'a', name: 'A', createdAt: 100, updatedAt: 100, nodes: [] }
    const b: RouteRecording = { id: 'b', name: 'B', createdAt: 200, updatedAt: 200, nodes: [] }
    await recordingRepo.save(a)
    await recordingRepo.save(b)
    expect((await recordingRepo.list()).map((r) => r.id)).toEqual(['b', 'a'])
    expect((await recordingRepo.get('a'))?.name).toBe('A')
    await recordingRepo.remove('b')
    expect((await recordingRepo.list()).map((r) => r.id)).toEqual(['a'])
  })
})
