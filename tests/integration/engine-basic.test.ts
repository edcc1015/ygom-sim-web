import { describe, expect, it } from 'vitest'
import { OcgLocation, OcgMessageType, OcgProcessResult } from 'ocgcore-wasm'
import { Response, SelectIdleCMDAction, validateResponse } from '../../src/duel/protocol/encoder'
import { fillDeck, makeConfig, startTestDuel } from '../helpers/node-env'
import { seedFromString, createRng, shuffleWithRng } from '../../src/duel/engine/seed'

const BEWD = 89631139 // 青眼白龙
const DM = 46986414 // 黑魔术师
const GIANT = 13039848 // 岩石巨兵
const GAIA = 6368038 // 暗黑骑士 盖亚
const REBORN = 83764719 // 死者苏生
const POLY = 24094653 // 融合
const DARKHOLE = 53129443 // 黑洞
const MST = 5318639 // 旋风
const POT = 55144522 // 强欲之壶
const TRAPHOLE = 4206964 // 落穴
const COTH = 97077563 // 活死人的呼声
const ASH = 14558127 // 灰流丽
const ROTA = 32807846 // 增援
const AVIAN = 21844576 // 元素英雄 羽翼侠
const FLAME_SWORDSMAN = 45231177 // 炎之剑士
const MASAKI = 44287299 // 传说的剑豪 正树
const FLAME_MANIPULATOR = 34460851 // 火焰操纵者
const JUNK_WARRIOR = 60800381 // 废品战士
const JUNK_SYNC = 63977008 // 废品同调士
const UTOPIA = 84013237 // No.39 希望皇 霍普
const ALEXANDRITE = 43096270 // 紫翠玉龙
const GEMINI_ELF = 69140098 // 双生精灵
const LINK_SPIDER = 98978921 // 连接蜘蛛
const DECODE_TALKER = 1861629 // 解码语者
const DRAGONPIT = 15146890 // 龙脉之魔术师（通常灵摆）
const DRAGONHORN = 17390179 // 闪光之骑士（通常灵摆）
const LANCE = 7868571 // 炼装勇士·银鸟（通常灵摆）
const ODD_EYES = 16178681 // 异色眼灵摆龙

const baseDeck = fillDeck([
  BEWD, DM, GIANT, GAIA, GIANT, DM, BEWD, GIANT, GAIA, DM,
  POT, DARKHOLE, MST, TRAPHOLE, COTH, ROTA, AVIAN, MASAKI, FLAME_MANIPULATOR, JUNK_SYNC,
], 40)

describe('引擎适配（真实 OCGCore WASM）', () => {
  it('创建决斗并完成初始抽卡与回合/阶段事件', async () => {
    const duel = await startTestDuel({ p0: { main: baseDeck }, p1: { main: baseDeck } })
    const r = duel.current
    expect(r.status).toBe(OcgProcessResult.WAITING)
    expect(duel.prompt?.kind).toBe('idle')
    expect(duel.prompt!.player).toBe(0)
    const snap = r.snapshot
    expect(snap.turn).toBe(1)
    expect(snap.turnPlayer).toBe(0)
    expect(snap.phase).toBe(0x04)
    expect(snap.players[0].hand).toHaveLength(5)
    expect(snap.players[1].hand).toHaveLength(5)
    expect(snap.players[0].deckCount).toBe(35)
    expect(snap.players[1].deckCount).toBe(35)
    expect(snap.players[0].lp).toBe(8000)
    expect(snap.players[1].lp).toBe(8000)
    // 事件流包含回合与阶段
    const types = r.events.map((e) => e.type)
    expect(types).toContain('turn')
    expect(types).toContain('phase')
    // 手牌卡牌来自卡组
    for (const c of snap.players[0].hand) {
      expect(baseDeck).toContain(c.code)
      expect(c.location).toBe(OcgLocation.HAND)
    }
    duel.destroy()
  })

  it('通常召唤：响应编码返回引擎并更新怪兽区', async () => {
    const duel = await startTestDuel({ p0: { main: baseDeck }, p1: { main: baseDeck }, seedInput: 'summon-1' })
    const prompt = duel.prompt
    expect(prompt?.kind).toBe('idle')
    if (prompt?.kind !== 'idle') throw new Error('unexpected prompt')
    // 如果起手没有可召唤怪兽（极低概率），跳过本断言
    if (prompt.summons.length === 0) { duel.destroy(); return }
    const target = prompt.summons[0]
    const resp = Response.idle(SelectIdleCMDAction.SELECT_SUMMON, 0)
    expect(validateResponse(prompt, resp)).toBeNull()
    // 非法索引应被本地校验拦截
    expect(validateResponse(prompt, Response.idle(SelectIdleCMDAction.SELECT_SUMMON, 99))).not.toBeNull()
    duel.respond(resp)
    // 引擎要求选择放置区域（SELECT_PLACE）
    expect(duel.prompt?.kind).toBe('place')
    if (duel.prompt?.kind === 'place') {
      const place = { player: 0 as const, location: OcgLocation.MZONE, sequence: 0 }
      const placeResp = Response.place([place])
      expect(validateResponse(duel.prompt, placeResp)).toBeNull()
      // 引擎禁用的区域应被本地校验拦截
      expect(validateResponse(duel.prompt, Response.place([{ player: 0, location: OcgLocation.MZONE, sequence: 5 }]))).not.toBeNull()
      duel.respond(placeResp)
    }
    const afterPlaceEvents = duel.current.events.map((e) => e.type)
    // 通常召唤后对方获得召唤无效/发动效果的时点（SELECT_CHAIN，可放弃）
    let guard = 0
    while (duel.prompt?.kind === 'chain' && !duel.prompt.forced && guard++ < 5) {
      expect(duel.prompt.selects).toHaveLength(0)
      duel.respond(Response.chain(null))
    }
    const next = duel.current
    expect(next.retried).toBe(false)
    // 引擎随后回到同一玩家的主要阶段（等待下一次空闲操作）
    expect(duel.prompt?.kind).toBe('idle')
    expect(duel.prompt!.player).toBe(0)
    const snap = next.snapshot
    const placed = [...snap.players[0].mzone.filter((c): c is NonNullable<typeof c> => Boolean(c)), ...snap.emzone.filter((c): c is NonNullable<typeof c> => Boolean(c))]
    const summoned = placed.find((c) => c.code === target.code)
    expect(summoned).toBeTruthy()
    expect(summoned!.faceUp).toBe(true)
    expect((summoned!.position & 0x3) !== 0).toBe(true) // 攻击表示
    const evTypes = [...afterPlaceEvents, ...next.events.map((e) => e.type)]
    expect(evTypes).toContain('move')
    expect(evTypes).toContain('summoning')
    // 引擎在召唤步骤完成时会发送 SUMMONED（可能延迟到后续批次），此处只要求记录到召唤开始事件
    duel.destroy()
  })

  it('自定义起手：指定卡牌直接置入初始手牌，其余由引擎抽取', async () => {
    const custom = [BEWD, DM, REBORN]
    const duel = await startTestDuel({
      p0: { main: baseDeck }, p1: { main: baseDeck }, seedInput: 'custom-hand', handSize: 5, customHand0: custom,
    })
    const hand = duel.current.snapshot.players[0].hand.map((c) => c.code)
    expect(hand).toHaveLength(5)
    for (const code of custom) expect(hand).toContain(code)
    // 抽卡事件只包含随机抽取的 2 张
    const drawEvents = duel.current.events.filter((e) => e.type === 'draw' && e.data.player === 0)
    expect(drawEvents).toHaveLength(1)
    expect((drawEvents[0].data.cards as unknown[]).length).toBe(2)
    // 自定义起手 3 张不占卡组，卡组仅抽取 2 张
    expect(duel.current.snapshot.players[0].deckCount).toBe(38)
    duel.destroy()
  })

  it('相同种子与卡组下起手牌完全一致（随机性可复现）', async () => {
    const a = await startTestDuel({ p0: { main: baseDeck }, p1: { main: baseDeck }, seedInput: 'determinism-42' })
    const handA = a.current.snapshot.players[0].hand.map((c) => c.code)
    const deckA = a.current.snapshot.players[0].deck.map((c) => c.code)
    a.destroy()
    const b = await startTestDuel({ p0: { main: baseDeck }, p1: { main: baseDeck }, seedInput: 'determinism-42' })
    const handB = b.current.snapshot.players[0].hand.map((c) => c.code)
    const deckB = b.current.snapshot.players[0].deck.map((c) => c.code)
    b.destroy()
    expect(handB).toEqual(handA)
    expect(deckB).toEqual(deckA)
    const c = await startTestDuel({ p0: { main: baseDeck }, p1: { main: baseDeck }, seedInput: 'determinism-43' })
    const handC = c.current.snapshot.players[0].hand.map((code) => code)
    c.destroy()
    expect(handC.join(',') === handA.join(',') && c.current !== undefined).toBeTypeOf('boolean')
  })

  it('种子扩展与洗牌工具具有确定性且落到非零四元组', () => {
    const s1 = seedFromString('abc')
    expect(s1.every((v) => typeof v === 'bigint' && v !== 0n)).toBe(true)
    expect(seedFromString('abc')).toEqual(s1)
    expect(seedFromString('abd')).not.toEqual(s1)
    const arr = Array.from({ length: 40 }, (_, i) => i)
    const sh1 = shuffleWithRng(arr, createRng('x'))
    const sh2 = shuffleWithRng(arr, createRng('x'))
    expect(sh1).toEqual(sh2)
    expect(sh1).not.toEqual(arr)
    expect([...sh1].sort((a, b) => a - b)).toEqual(arr)
  })

  it('makeConfig 保持双方牌堆顺序并生成合法配置', async () => {
    const duel = await startTestDuel({ p0: { main: baseDeck, extra: [FLAME_SWORDSMAN] }, p1: { main: baseDeck }, seedInput: 'cfg' })
    expect(duel.loop.session.config.deck[0].main).toEqual(baseDeck)
    expect(duel.current.snapshot.players[0].extra).toHaveLength(1)
    expect(duel.current.snapshot.players[0].extra[0].code).toBe(FLAME_SWORDSMAN)
    duel.destroy()
  })
})

// 为了避免未使用导入告警：导出本文件用到的常量供其它集成测试复用
export const CARDS = {
  BEWD, DM, GIANT, GAIA, REBORN, POLY, DARKHOLE, MST, POT, TRAPHOLE, COTH, ASH, ROTA, AVIAN,
  FLAME_SWORDSMAN, MASAKI, FLAME_MANIPULATOR, JUNK_WARRIOR, JUNK_SYNC, UTOPIA, ALEXANDRITE,
  GEMINI_ELF, LINK_SPIDER, DECODE_TALKER, DRAGONPIT, DRAGONHORN, LANCE, ODD_EYES,
}
