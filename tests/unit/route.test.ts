// 展开路线录制：事件 → 路线节点整理、路线记录文件导出/导入校验、录制存储。
import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { getNodeEnv } from '../helpers/node-env'
import { RouteBuilder } from '../../src/recordings/route-builder'
import { parseRouteFileText, serializeRouteFile, buildRouteFile, safeRecordingFileName } from '../../src/recordings/route-file'
import { buildRouteGraph } from '../../src/recordings/route-graph'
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


describe('route-graph：展开节点 → 树状路线图（卡牌节点 + 分类边）', () => {
  const card = (code: number, name: string) => ({ code, name })
  const node = (id: string, partial: Record<string, unknown>) => ({ id, title: '', text: '', turn: '第1回合', player: 0, ...partial }) as never

  it('效果链：发动增援 → 检索羽翼侠（黄）；发动强欲之壶 → 抽 2 张（各自连到发动节点）；规则送墓不入图', () => {
    const g = buildRouteGraph([
      node('n1', { kind: 'activate', title: '发动魔法', cards: [card(32807846, '增援')] }),
      node('n2', { kind: 'toHand', title: '加入手牌', cards: [card(21844576, '元素英雄 羽翼侠')] }),
      node('n3', { kind: 'toGrave', title: '送去墓地', text: '「增援」从魔陷区送去墓地（规则）', cards: [card(32807846, '增援')] }),
      node('n4', { kind: 'activate', title: '发动魔法', cards: [card(POT, '强欲之壶')] }),
      node('n5', { kind: 'draw', title: '抽卡', cards: [card(GIANT, '岩石巨兵'), card(SCRAP_TUNER, '废品同调士')] }),
    ])
    expect(g.nodes.filter((n) => n.type === 'card').length).toBe(5)
    const search = g.edges.find((e) => e.label === '检索')
    expect(search?.tone).toBe('search')
    expect(g.byId.get(search!.to)?.card?.name).toBe('元素英雄 羽翼侠')
    // 规则送墓不产生边/节点
    expect(g.edges.some((e) => e.label === '送墓')).toBe(false)
    // 抽 2 张：两条黄色「抽卡」边，来自强欲之壶的发动节点
    const draws = g.edges.filter((e) => e.label === '抽卡')
    expect(draws.length).toBe(2)
    expect(draws.every((e) => e.tone === 'search')).toBe(true)
    const pot = g.nodes.find((n) => n.card?.code === POT)!
    expect(draws.every((e) => e.from === pot.id)).toBe(true)
    // 抽到的卡 → 通常召唤时连线为红色召唤边
    const g2 = buildRouteGraph([
      node('n1', { kind: 'draw', title: '抽卡', cards: [card(SCRAP_TUNER, '废品同调士')] }),
      node('n2', { kind: 'summon', title: '通常召唤', cards: [card(SCRAP_TUNER, '废品同调士')] }),
    ])
    const sum = g2.edges.find((e) => e.label === '通常召唤')
    expect(sum?.tone).toBe('summon')
    expect(g2.byId.get(sum!.from)?.type).toBe('card')
    expect(g2.byId.get(sum!.to)?.rootLabel).toBeUndefined()
  })

  it('同调召唤：两张素材分别以红色「同调召唤」边汇合到废品战士（多父节点），素材缺失时自动补卡牌节点', () => {
    const g = buildRouteGraph([
      node('n1', { kind: 'summon', title: '通常召唤', cards: [card(SCRAP_TUNER, '废品同调士')] }),
      node('n2', { kind: 'summon', title: '通常召唤', cards: [card(2830619, '火焰毒蛇')] }),
      node('n3', {
        kind: 'synchro', title: '同调召唤', cards: [card(JUNK_WARRIOR, '废品战士')],
        materials: [card(SCRAP_TUNER, '废品同调士'), card(2830619, '火焰毒蛇')],
      }),
    ])
    const edges = g.edges.filter((e) => e.to === g.nodes.find((n) => n.card?.code === JUNK_WARRIOR)!.id)
    expect(edges.length).toBe(2)
    expect(edges.every((e) => e.label === '同调召唤' && e.tone === 'summon')).toBe(true)
    const fromCodes = edges.map((e) => g.byId.get(e.from)?.card?.code).sort()
    expect(fromCodes).toEqual([2830619, SCRAP_TUNER].sort())
    expect(g.nodes.filter((n) => n.card?.code === SCRAP_TUNER).length).toBe(1)
    // 素材没有更早记录时自动作为根卡牌节点
    const g2 = buildRouteGraph([
      node('n1', { kind: 'fusion', title: '融合召唤', cards: [card(45231177, '炎之剑士')], materials: [card(1, '素材甲'), card(2, '素材乙')] }),
    ])
    expect(g2.nodes.filter((n) => n.type === 'card').length).toBe(3)
    expect(g2.edges.length).toBe(2)
  })

  it('送墓/丢弃/除外以「小卡批注」挂在导致它的卡上（不重复画大卡、不占步数）；墓地发动/特召/回手/战斗/表示形式/回合切换', () => {
    const g = buildRouteGraph([
      node('n1', { kind: 'activate', title: '发动魔法', cards: [card(81439173, '愚蠢的埋葬')] }),
      node('n2', { kind: 'toGrave', title: '送去墓地', text: '「成长的鳞茎」从卡组送去墓地（效果）', cards: [card(67441435, '成长的鳞茎')] }),
      node('n3', { kind: 'activate', title: '发动效果', cards: [card(67441435, '成长的鳞茎')] }),
      node('n4', { kind: 'special', title: '特殊召唤', cards: [card(67441435, '成长的鳞茎')] }),
      node('n5', { kind: 'discard', title: '丢弃', cards: [card(SKULL, '混沌之魔王-骸骨恶魔')] }),
      node('n6', { kind: 'banish', title: '除外', cards: [card(SKULL, '混沌之魔王-骸骨恶魔')] }),
      node('n7', { kind: 'toHand', title: '返回手牌', cards: [card(2830619, '火焰毒蛇')] }),
      node('n8', { kind: 'summon', title: '通常召唤', cards: [card(SCRAP_TUNER, '废品同调士')] }),
      node('n9', { kind: 'attack', title: '攻击宣言', cards: [card(SCRAP_TUNER, '废品同调士')], targets: [card(2830619, '火焰毒蛇')] }),
      node('n10', { kind: 'battle', title: '战斗结算', text: '「废品同调士」对「火焰毒蛇」，被战斗破坏', cards: [card(SCRAP_TUNER, '废品同调士')] }),
      node('n11', { kind: 'damage', title: '受到伤害', text: '玩家2 受到 500 点伤害', player: 1 }),
      node('n12', { kind: 'posChange', title: '变更表示形式', text: '「废品同调士」 变为 表侧守备表示', cards: [card(SCRAP_TUNER, '废品同调士')] }),
      node('n13', { kind: 'activate', title: '发动魔法', cards: [card(POT, '强欲之壶')], turn: '第2回合' }),
    ])
    const pid = (code: number) => g.nodes.find((n) => n.card?.code === code)!.id
    // 送墓不再生成大卡节点，而是在「愚蠢的埋葬」上批注「成长的鳞茎 送墓·效果」
    expect(g.nodes.some((n) => n.card?.code === 67441435 && n.tone === 'effect' && n.rootLabel)).toBe(false)
    const burial = g.nodes.find((n) => n.card?.code === 81439173)!
    expect(burial.step).toBe(1)
    expect(burial.moves).toEqual([{ card: card(67441435, '成长的鳞茎'), label: '送墓', why: '效果', kind: 'toGrave' }])
    // 墓地发动「成长的鳞茎」连到批注它的卡（愚蠢的埋葬）
    const bulbAct = g.nodes.find((n) => n.card?.code === 67441435 && n.tone === 'effect')!
    expect(bulbAct.step).toBe(2)
    expect(g.edges.find((e) => e.to === bulbAct.id)).toMatchObject({ from: burial.id, label: '发动效果', tone: 'effect' })
    // 特殊召唤由「成长的鳞茎」自身效果触发：从发动节点连到特召节点；效果引发的特召不覆盖当前效果来源
    const spec = g.nodes.find((n) => n.card?.code === 67441435 && n.tone === 'summon')!
    expect(spec.step).toBe(3)
    expect(g.edges.find((e) => e.to === spec.id)).toMatchObject({ from: bulbAct.id, label: '特殊召唤', tone: 'summon' })
    // 丢弃/除外批注仍归属当前效果来源（发动效果的卡），不占步数
    expect(spec.moves).toEqual([])
    expect(bulbAct.moves.map((m) => [m.label, m.why])).toEqual([['丢弃', ''], ['除外', '']])
    // 回手为黄色检索类边，同样严格从当前效果来源连出（而不是从火焰毒蛇此前的节点），步数为 4
    const back = g.edges.find((e) => e.label === '回手')
    expect(back?.tone).toBe('search')
    expect(back?.from).toBe(bulbAct.id)
    expect(g.byId.get(back!.to)?.step).toBe(4)
    // 攻击（橙）→ 战斗（橙）→ 伤害（橙）：伤害取「500 点」而非「玩家2」
    const atk = g.nodes.find((n) => n.tone === 'battle' && n.type === 'card')!
    expect(g.edges.find((e) => e.label === '攻击')).toMatchObject({ from: pid(SCRAP_TUNER), to: atk.id, tone: 'battle' })
    expect(atk.note).toContain('火焰毒蛇')
    const battle = g.nodes.find((n) => n.type === 'pill' && n.pill === '战斗结算')!
    expect(g.edges.find((e) => e.to === battle.id)).toMatchObject({ from: atk.id, label: '战斗', tone: 'battle' })
    const dmg = g.nodes.find((n) => n.type === 'pill' && (n.pill ?? '').startsWith('伤害'))!
    expect(dmg.pill).toBe('伤害 -500')
    expect(g.edges.find((e) => e.to === dmg.id)?.from).toBe(battle.id)
    // 表示形式：灰色 pill 连到该卡最新节点
    const pos = g.nodes.find((n) => n.type === 'pill' && n.pill === '变更表示形式')!
    expect(pos.note).toBe('表侧守备表示')
    expect(g.edges.find((e) => e.to === pos.id)?.tone).toBe('misc')
    // 步数：送墓/丢弃/除外批注不占步数（1..9），第 2 回合的发动为第 10 步且成为根节点
    const pot = g.nodes.find((n) => n.card?.code === POT)!
    expect(pot.step).toBe(10)
    expect(g.stepCount).toBe(10)
    expect(g.roots).toContain(pot.id)
    expect(pot.rootLabel).toBe('发动魔法')
  })

  it('严格归因：A 送墓/回手之后由 B 的效果特殊召唤 A → 箭头从 B 连到 A，而不是从 A 之前的送墓/回手节点接续', () => {
    const g = buildRouteGraph([
      node('n1', { kind: 'activate', title: '发动效果', cards: [card(97556336, '无垢者 米底乌斯')] }),
      node('n2', { kind: 'toHand', title: '加入手牌', text: '「耀圣之花诗 卢西娜」从卡组加入手牌（效果）', cards: [card(13597785, '耀圣之花诗 卢西娜')] }),
      node('n3', { kind: 'special', title: '特殊召唤', cards: [card(13597785, '耀圣之花诗 卢西娜')] }), // 同一效果：检索后特召，来源仍是米底乌斯
      node('n4', { kind: 'activate', title: '发动效果', cards: [card(13597785, '耀圣之花诗 卢西娜')] }),
      node('n5', { kind: 'toDeck', title: '返回卡组', text: '「耀圣之花诗 卢西娜」从怪兽区返回卡组（效果）', cards: [card(13597785, '耀圣之花诗 卢西娜')] }),
      node('n6', { kind: 'activate', title: '发动效果', cards: [card(5559570, '高傲自豪之耀圣诗')] }),
      node('n7', { kind: 'toDeck', title: '返回额外卡组', text: '「高傲自豪之耀圣诗」从怪兽区返回额外卡组（效果）', cards: [card(5559570, '高傲自豪之耀圣诗')] }),
      node('n8', { kind: 'special', title: '特殊召唤', cards: [card(13597785, '耀圣之花诗 卢西娜')] }), // B 的效果把 A 从卡组/额外特召
      node('n9', { kind: 'special', title: '特殊召唤', cards: [card(56651978, '耀圣之风诗 蕾吉娜')] }), // 同一 B 效果连续特召第二张
      node('n10', { kind: 'toGrave', title: '送去墓地', text: '「耀圣之花诗 卢西娜」从手牌送去墓地（效果）', cards: [card(13597785, '耀圣之花诗 卢西娜')] }),
    ])
    const n = (id: string) => g.byId.get(g.nodes.find((x) => x.id === id)!.id)!
    void n
    const nodesOf = (code: number, tone?: string) => g.nodes.filter((x) => x.card?.code === code && (!tone || x.tone === tone))
    const m1 = nodesOf(97556336, 'effect')[0]
    const search = nodesOf(13597785, 'search')[0]
    const sp1 = nodesOf(13597785, 'summon')[0]
    const actA = nodesOf(13597785, 'effect')[0]
    const backDeck = nodesOf(13597785, 'effect').find((x) => x.id !== actA.id)!
    // 检索与特召都从效果来源米底乌斯连出（特召不再接在检索节点之后）
    expect(g.edges.find((e) => e.to === search.id)?.from).toBe(m1.id)
    expect(g.edges.find((e) => e.to === sp1.id)).toMatchObject({ from: m1.id, label: '特殊召唤', tone: 'summon' })
    // 返回卡组从发动效果的卢西娜连出（不是从卢西娜之前的节点）
    expect(g.edges.find((e) => e.to === backDeck.id)?.from).toBe(actA.id)
    // B（高傲自豪之耀圣诗 的发动节点）→ 卢西娜 特召 / 蕾吉娜 特召（同一效果连续特召都连到 B）
    const actB = nodesOf(5559570, 'effect')[0]
    const sp2 = nodesOf(13597785, 'summon')[1]
    const sp3 = nodesOf(56651978, 'summon')[0]
    expect(g.edges.find((e) => e.to === sp2.id)).toMatchObject({ from: actB.id, label: '特殊召唤', tone: 'summon' })
    expect(g.edges.find((e) => e.to === sp3.id)).toMatchObject({ from: actB.id, label: '特殊召唤', tone: 'summon' })
    // 不应存在从旧「检索/返回卡组」节点连到特召的假因果
    expect(g.edges.some((e) => (e.from === search.id || e.from === backDeck.id) && /特殊召唤/.test(e.label))).toBe(false)
    // 之后由 B 效果送去墓地的卢西娜：小卡批注挂在 B 的发动节点上
    expect(actB.moves.some((m) => m.card.code === 13597785 && m.label === '送墓')).toBe(true)
    void n
  })

  it('旧录制/引擎分批事件兼容：作为素材节点合并到随后的同调召唤（素材从场上怪兽以红色箭头汇合），连续重复召唤合并，步数连续', () => {
    const g = buildRouteGraph([
      node('n1', { kind: 'activate', title: '发动魔法', cards: [card(32807846, '增援')] }),
      node('n2', { kind: 'toHand', title: '加入手牌', cards: [card(97556336, '无垢者 米底乌斯')] }),
      node('n3', { kind: 'summon', title: '通常召唤', cards: [card(97556336, '无垢者 米底乌斯')] }),
      node('n4', { kind: 'activate', title: '发动效果', cards: [card(97556336, '无垢者 米底乌斯')] }),
      node('n5', { kind: 'special', title: '特殊召唤', cards: [card(12375297, '耀圣诗之狱神精')] }),
      // 引擎把素材送墓拆到独立的「作为素材」节点
      node('n6', { kind: 'toGrave', title: '作为素材', text: '「无垢者 米底乌斯」、「耀圣诗之狱神精」 送去墓地', cards: [card(97556336, '无垢者 米底乌斯'), card(12375297, '耀圣诗之狱神精')] }),
      node('n7', { kind: 'synchro', title: '同调召唤', cards: [card(37675907, '加速同调士')] }),
      // 同一次召唤被重复派发（召唤 + 素材 + 再次召唤）
      node('n8', { kind: 'synchro', title: '同调召唤', cards: [card(37675907, '加速同调士')] }),
      node('n9', { kind: 'toGrave', title: '作为素材', text: '「无垢者 米底乌斯」、「耀圣诗之狱神精」 送去墓地', cards: [card(97556336, '无垢者 米底乌斯'), card(12375297, '耀圣诗之狱神精')] }),
      node('n10', { kind: 'synchro', title: '同调召唤', cards: [card(37675907, '加速同调士')] }),
      node('n11', { kind: 'activate', title: '发动效果', text: '玩家1 发动效果「加速同调士」 — 等级改变', cards: [card(37675907, '加速同调士')] }),
      node('n12', { kind: 'toGrave', title: '送去墓地', text: '「喷气同调士」从卡组送去墓地（代价）', cards: [card(9742784, '喷气同调士')] }),
    ])
    const syn = g.nodes.filter((n) => n.card?.code === 37675907 && n.tone === 'summon')
    expect(syn.length).toBe(1) // 重复的 3 次同调召唤合并为 1 次
    expect(syn[0].step).toBe(6)
    expect(syn[0].note).toContain('素材')
    // 素材从场上的怪兽节点（g3 通常召唤 / g5 特殊召唤）连到同调怪兽
    const matEdges = g.edges.filter((e) => e.to === syn[0].id)
    expect(matEdges.length).toBe(2)
    expect(matEdges.every((e) => e.label === '同调召唤' && e.tone === 'summon')).toBe(true)
    const fromCodes = matEdges.map((e) => g.byId.get(e.from)?.card?.code).sort()
    expect(fromCodes).toEqual([97556336, 12375297].sort())
    for (const e of matEdges) expect(g.byId.get(e.from)?.tone).toBe('summon')
    // 作为素材的节点不再单独出现（没有「作为素材」的送墓小卡批注）
    expect(g.nodes.every((n) => !n.moves.some((m) => m.label === '送墓' && m.card.code === 12375297))).toBe(true)
    // 加速同调士发动的代价送墓：即使之后不再使用，也以小卡批注「喷气同调士 送墓·代价」挂在发动节点上
    const eff = g.nodes.find((n) => n.card?.code === 37675907 && n.tone === 'effect')!
    expect(eff.step).toBe(7)
    expect(eff.moves).toEqual([{ card: card(9742784, '喷气同调士'), label: '送墓', why: '代价', kind: 'toGrave' }])
    expect(g.nodes.some((n) => n.card?.code === 9742784)).toBe(false)
    expect(g.stepCount).toBe(7)
  })

})
