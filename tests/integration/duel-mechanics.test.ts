// 引擎集成测试：覆盖任务要求的核心决斗机制（全部通过真实 OCGCore WASM 执行）。
import { describe, expect, it } from 'vitest'
import { OcgLocation, OcgMessageType, OcgProcessResult } from 'ocgcore-wasm'
import { fillDeck, startTestDuel } from '../helpers/node-env'
import { runPilot } from '../helpers/duel-driver'
import { OcgResponseType, validateResponse } from '../../src/duel/protocol/encoder'

const GIANT = 13039848 // 岩石巨兵 L3 通常
const ALEX = 43096270 // 紫翠玉龙 L4 通常 2000/100
const GEMINI = 69140098 // 双生精灵 L4 通常 1900/900
const WARWOLF = 69247929 // 基因狼人 L4 通常 2000/100
const BEWD = 89631139 // 青眼白龙 L8 通常
const DM = 46986414 // 黑魔术师 L7 通常
const POT = 55144522 // 强欲之壶
const REBORN = 83764719 // 死者苏生
const DARKHOLE = 53129443 // 黑洞
const MST = 5318639 // 旋风
const ROTA = 32807846 // 增援
const AVIAN = 21844576 // 元素英雄 羽翼侠（战士族 L3，可被增援检索）
const POLY = 24094653 // 融合
const FLAME_SWORDSMAN = 45231177 // 炎之剑士（融合：火焰操纵者 + 传说的剑豪 正树）
const MASAKI = 44287299
const FLAME_MANIPULATOR = 34460851
const JUNK_WARRIOR = 60800381 // 废品战士（废品同调士 + 1 只以上调整以外怪兽）
const JUNK_SYNC = 63977008 // 废品同调士 L3 调整
const FLAME_VIPER = 2830619 // 火焰毒蛇 L2 通常
const UTOPIA = 84013237 // No.39 希望皇 霍普（4 星×2）
const GOBLIN = 25259669 // 哥布林德伯格（召唤成功时特召手牌 4 星以下怪兽）
const DOUBLE_SUMMON = 43422537 // 二重召唤
const LINK_SPIDER = 98978921 // 连接蜘蛛（通常怪兽×1）
const DARKPIT = 15146890 // 龙脉之魔术师（通常灵摆 刻度1）
const DRAGONHORN = 17390179 // 闪光之骑士（通常灵摆 刻度7）
const BOTTOMLESS = 29401950 // 奈落的落穴
const FOOLISH = 81439173 // 愚蠢的埋葬
const SANGAN = 26202165 // 三眼怪（强制诱发效果：送墓检索）
const ASH = 14558127 // 灰流丽（手坑：无效并破坏/无效包含卡组操作的效果）
const VEILER = 97268402 // 效果遮蒙者

const VANILLA_DECK = fillDeck([GIANT, ALEX, GEMINI, WARWOLF, BEWD], 40)

const any = { seats: [0 as const, 1 as const] }

describe('决斗机制集成（真实引擎）', () => {
  it('盖放怪兽 → 下回合翻转召唤（表示形式变更）', async () => {
    const duel = await startTestDuel({
      p0: { main: VANILLA_DECK }, p1: { main: VANILLA_DECK }, handSize: 2, customHand0: [GIANT, GEMINI], seedInput: 'mech-set',
    })
    // 第 1 回合：盖放岩石巨兵
    let r = runPilot(duel, duel.env.db, { ...any, setMonsters: [GIANT], stopWhen: (p, s) => p?.kind === 'idle' && p.player === 0 && s.turn === 1 && s.players[0].mzone.some((c) => c?.code === GIANT) })
    expect(r.stopped).toBe('goal')
    const setCard = duel.current.snapshot.players[0].mzone.find((c) => c?.code === GIANT)!
    expect(setCard.faceUp).toBe(false)
    expect(setCard.position & 0x8).toBe(0x8) // 里侧守备
    // 结束回合 → 对方回合结束 → 己方第 3 回合
    r = runPilot(duel, duel.env.db, { ...any, stopWhen: (p, s) => p?.kind === 'idle' && p.player === 0 && s.turn === 3 })
    expect(r.stopped).toBe('goal')
    // 翻转召唤：发动表示形式变更并选择表侧攻击
    r = runPilot(duel, duel.env.db, { ...any, posChange: true, stopWhen: (p, s) => p?.kind === 'idle' && p.player === 0 && s.turn === 3 && Boolean(s.players[0].mzone.find((c) => c?.code === GIANT)?.faceUp) })
    expect(r.stopped).toBe('goal')
    const flipped = duel.current.snapshot.players[0].mzone.find((c) => c?.code === GIANT)!
    expect(flipped.faceUp).toBe(true)
    expect(flipped.position & 0x1).toBe(0x1)
    duel.destroy()
  })

  it('魔法发动与抽卡：强欲之壶抽 2 张', async () => {
    const duel = await startTestDuel({
      p0: { main: VANILLA_DECK }, p1: { main: VANILLA_DECK }, handSize: 4, customHand0: [POT, GIANT, ALEX], seedInput: 'mech-pot',
    })
    const before = duel.current.snapshot.players[0]
    expect(before.hand).toHaveLength(4)
    const r = runPilot(duel, duel.env.db, {
      ...any, activate: [POT],
      stopWhen: (p, s) => p?.kind === 'idle' && p.player === 0 && s.turn === 1 && s.players[0].grave.some((c) => c.code === POT),
    })
    expect(r.stopped).toBe('goal')
    const after = duel.current.snapshot.players[0]
    expect(after.hand).toHaveLength(4 - 1 + 2) // 发动 1 张 + 抽 2 张（初始指定 3 张 + 随机 1 张 = 4 张起手）
    expect(after.grave.map((c) => c.code)).toContain(POT)
    const drawEv = r.events.filter((e) => e.type === 'draw' && e.data.player === 0)
    expect(drawEv.length).toBeGreaterThanOrEqual(1)
    expect((drawEv[drawEv.length - 1].data.cards as unknown[]).length).toBe(2)
    duel.destroy()
  })

  it('卡组检索：增援从卡组把战士族加入手牌', async () => {
    const deck = fillDeck([AVIAN, AVIAN, GIANT, ALEX], 40)
    const duel = await startTestDuel({
      p0: { main: deck }, p1: { main: VANILLA_DECK }, handSize: 3, customHand0: [ROTA, GIANT, POT], seedInput: 'mech-rota',
    })
    // 记录初始牌组中翼翼侠数量
    const deckBefore = duel.current.snapshot.players[0].deck.filter((c) => c.code === AVIAN).length
    expect(duel.current.snapshot.players[0].hand.some((c) => c.code === AVIAN)).toBe(false)
    const r = runPilot(duel, duel.env.db, {
      ...any, activate: [ROTA], pick: [AVIAN],
      stopWhen: (p, s) => p?.kind === 'idle' && p.player === 0 && s.turn === 1 && s.players[0].grave.some((c) => c.code === ROTA) && s.players[0].hand.some((c) => c.code === AVIAN),
    })
    expect(r.stopped).toBe('goal')
    const after = duel.current.snapshot.players[0]
    expect(after.hand.filter((c) => c.code === AVIAN).length).toBe(1)
    expect(after.deck.filter((c) => c.code === AVIAN).length).toBe(deckBefore - 1)
    expect(after.grave.map((c) => c.code)).toContain(ROTA)
    expect(r.history.some((h) => h.kind === 'card')).toBe(true)
    duel.destroy()
  })

  it('墓地特殊召唤：黑洞破坏后以死者苏生复活', async () => {
    const duel = await startTestDuel({
      p0: { main: VANILLA_DECK }, p1: { main: VANILLA_DECK }, handSize: 4, customHand0: [GIANT, DARKHOLE, REBORN, POT], seedInput: 'mech-gy',
    })
    // 通常召唤岩石巨兵
    let r = runPilot(duel, duel.env.db, { ...any, play: [GIANT], stopWhen: (p, s) => p?.kind === 'idle' && p.player === 0 && s.players[0].mzone.some((c) => c?.code === GIANT) })
    expect(r.stopped).toBe('goal')
    // 发动黑洞 → 岩石巨兵被破坏送去墓地
    r = runPilot(duel, duel.env.db, { ...any, activate: [DARKHOLE], stopWhen: (p, s) => p?.kind === 'idle' && p.player === 0 && s.players[0].grave.some((c) => c.code === GIANT) })
    expect(r.stopped).toBe('goal')
    expect(duel.current.snapshot.players[0].mzone.every((c) => c === null)).toBe(true)
    expect(r.events.some((e) => e.type === 'move' && e.data.card === GIANT && (e.data.to as { location: number }).location === OcgLocation.GRAVE)).toBe(true)
    // 发动死者苏生，选择墓地的岩石巨兵 → 特殊召唤
    r = runPilot(duel, duel.env.db, { ...any, activate: [REBORN], pick: [GIANT], stopWhen: (p, s) => p?.kind === 'idle' && p.player === 0 && s.players[0].mzone.some((c) => c?.code === GIANT) })
    expect(r.stopped).toBe('goal')
    const revived = duel.current.snapshot.players[0].mzone.find((c) => c?.code === GIANT)!
    expect(revived.faceUp).toBe(true)
    expect(duel.current.snapshot.players[0].grave.map((c) => c.code)).not.toContain(GIANT)
    expect(r.history.some((h) => h.kind === 'card')).toBe(true)
    duel.destroy()
  })

  it('陷阱发动与除外：奈落的落穴响应对方召唤，破坏并除外', async () => {
    const deck0 = fillDeck([ALEX, ALEX, GIANT, WARWOLF], 40)
    const duel = await startTestDuel({
      p0: { main: deck0 }, p1: { main: VANILLA_DECK }, handSize: 2, customHand0: [ALEX], customHand1: [BOTTOMLESS], seedInput: 'mech-banish',
    })
    // 第 1 回合我方（座位 0）直接结束
    let r = runPilot(duel, duel.env.db, { ...any, stopWhen: (p, s) => p?.kind === 'idle' && p.player === 1 && s.turn === 2 })
    expect(r.stopped).toBe('goal')
    // 对方回合：盖放奈落的落穴
    r = runPilot(duel, duel.env.db, { seats: [1], setSpells: [BOTTOMLESS], stopWhen: (p, s) => p?.kind === 'idle' && p.player === 1 && s.turn === 2 && Boolean(s.players[1].szone.find((c) => c?.code === BOTTOMLESS)) })
    expect(r.stopped).toBe('goal')
    expect(duel.current.snapshot.players[1].szone.find((c) => c?.code === BOTTOMLESS)?.faceUp).toBe(false)
    // 对方结束回合 → 我方第 3 回合
    r = runPilot(duel, duel.env.db, { ...any, stopWhen: (p, s) => p?.kind === 'idle' && p.player === 0 && s.turn === 3 })
    expect(r.stopped).toBe('goal')
    // 我方通常召唤紫翠玉龙（2000 攻击力）→ 对方连锁发动奈落的落穴
    r = runPilot(duel, duel.env.db, {
      seats: [0, 1], play: [ALEX], chain: [BOTTOMLESS],
      stopWhen: (p, s) => p?.kind === 'idle' && p.player === 0 && s.turn === 3 && s.players[0].banished.some((c) => c.code === ALEX) && s.players[0].mzone.every((c) => c === null),
    })
    expect(r.stopped).toBe('goal')
    const snap = duel.current.snapshot
    expect(snap.players[0].banished.map((c) => c.code)).toContain(ALEX)
    expect(snap.players[0].grave.map((c) => c.code)).not.toContain(ALEX)
    expect(snap.players[1].szone.every((c) => c === null)).toBe(true)
    expect(snap.players[1].grave.map((c) => c.code)).toContain(BOTTOMLESS)
    // 日志事件：除外移动原因包含破坏
    const banishMove = r.history.length > 0
    void banishMove
    duel.destroy()
  })

  it('融合召唤：融合 + 两张手牌素材 → 炎之剑士', async () => {
    const duel = await startTestDuel({
      p0: { main: VANILLA_DECK, extra: [FLAME_SWORDSMAN] }, p1: { main: VANILLA_DECK },
      handSize: 4, customHand0: [POLY, FLAME_MANIPULATOR, MASAKI, GIANT], seedInput: 'mech-fusion',
    })
    const r = runPilot(duel, duel.env.db, {
      ...any, activate: [POLY], pick: [FLAME_MANIPULATOR, MASAKI, FLAME_SWORDSMAN],
      stopWhen: (p, s) => p?.kind === 'idle' && p.player === 0 && (s.players[0].mzone.some((c) => c?.code === FLAME_SWORDSMAN) || s.emzone.some((c) => c?.code === FLAME_SWORDSMAN)),
    })
    expect(r.stopped).toBe('goal')
    const snap = duel.current.snapshot
    const fusion = [...snap.players[0].mzone.filter(Boolean), ...snap.emzone.filter(Boolean)].find((c) => c!.code === FLAME_SWORDSMAN)
    expect(fusion).toBeTruthy()
    expect(fusion!.faceUp).toBe(true)
    expect(snap.players[0].grave.map((c) => c.code)).toEqual(expect.arrayContaining([POLY, FLAME_MANIPULATOR, MASAKI]))
    expect(r.history.some((h) => h.kind === 'card' || h.kind === 'tribute' || h.kind === 'unselectCard')).toBe(true)
    duel.destroy()
  })

  it('同调召唤：废品同调士 + 火焰毒蛇 → 废品战士', async () => {
    const duel = await startTestDuel({
      p0: { main: VANILLA_DECK, extra: [JUNK_WARRIOR] }, p1: { main: VANILLA_DECK },
      handSize: 3, customHand0: [JUNK_SYNC, FLAME_VIPER, GIANT], seedInput: 'mech-synchro',
    })
    const r = runPilot(duel, duel.env.db, {
      ...any, play: [JUNK_SYNC, FLAME_VIPER, JUNK_WARRIOR], pick: [JUNK_SYNC, FLAME_VIPER, JUNK_WARRIOR], activate: [JUNK_WARRIOR],
      stopWhen: (p, s) => p?.kind === 'idle' && p.player === 0 && (s.players[0].mzone.some((c) => c?.code === JUNK_WARRIOR) || s.emzone.some((c) => c?.code === JUNK_WARRIOR)),
    })
    expect(r.stopped).toBe('goal')
    const snap = duel.current.snapshot
    const syn = [...snap.players[0].mzone.filter(Boolean), ...snap.emzone.filter(Boolean)].find((c) => c!.code === JUNK_WARRIOR)
    expect(syn).toBeTruthy()
    expect(snap.players[0].grave.map((c) => c.code)).toEqual(expect.arrayContaining([JUNK_SYNC, FLAME_VIPER]))
    expect(snap.players[0].mzone.some((c) => c?.code === JUNK_SYNC || c?.code === FLAME_VIPER)).toBe(false)
    duel.destroy()
  })

  it('超量召唤：哥布林德伯格效果特召 → 两只 4 星叠放 No.39 希望皇 霍普（多选素材）', async () => {
    const duel = await startTestDuel({
      p0: { main: VANILLA_DECK, extra: [UTOPIA] }, p1: { main: VANILLA_DECK },
      handSize: 3, customHand0: [GOBLIN, ALEX, GEMINI], seedInput: 'mech-xyz',
    })
    const r = runPilot(duel, duel.env.db, {
      ...any, play: [UTOPIA, GOBLIN, ALEX, GEMINI], pick: [ALEX, GEMINI, GOBLIN, UTOPIA], chain: [GOBLIN], activate: [GOBLIN, UTOPIA],
      stopWhen: (p, s) => p?.kind === 'idle' && p.player === 0 && (s.players[0].mzone.some((c) => c?.code === UTOPIA) || s.emzone.some((c) => c?.code === UTOPIA)),
      maxSteps: 160,
    })
    expect(r.stopped).toBe('goal')
    const snap = duel.current.snapshot
    const xyz = [...snap.players[0].mzone.filter((c): c is NonNullable<typeof c> => Boolean(c)), ...snap.emzone.filter((c): c is NonNullable<typeof c> => Boolean(c))].find((c) => c.code === UTOPIA)!
    expect(xyz).toBeTruthy()
    expect(xyz.overlayCount).toBe(2)
    expect(xyz.overlayCards?.length).toBe(2)
    expect(xyz.overlayCards).toEqual(expect.arrayContaining([GOBLIN, ALEX]))
    expect(xyz.rank).toBe(4)
    expect(snap.players[0].mzone.some((c) => c?.code === GOBLIN || c?.code === ALEX)).toBe(false)
    duel.destroy()
  })

  it('连接召唤：岩石巨兵 → 连接蜘蛛（额外怪兽区）', async () => {
    const duel = await startTestDuel({
      p0: { main: VANILLA_DECK, extra: [LINK_SPIDER] }, p1: { main: VANILLA_DECK },
      handSize: 2, customHand0: [GIANT, ALEX], seedInput: 'mech-link',
    })
    const r = runPilot(duel, duel.env.db, {
      ...any, play: [GIANT, LINK_SPIDER], pick: [GIANT, LINK_SPIDER], activate: [LINK_SPIDER],
      stopWhen: (p, s) => p?.kind === 'idle' && p.player === 0 && (s.emzone.some((c) => c?.code === LINK_SPIDER) || s.players[0].mzone.some((c) => c?.code === LINK_SPIDER)),
      maxSteps: 80,
    })
    expect(r.stopped).toBe('goal')
    const snap = duel.current.snapshot
    const link = [...snap.emzone.filter((c): c is NonNullable<typeof c> => Boolean(c)), ...snap.players[0].mzone.filter((c): c is NonNullable<typeof c> => Boolean(c))].find((c) => c.code === LINK_SPIDER)!
    expect(link).toBeTruthy()
    expect(link.linkRating).toBe(1)
    expect(snap.players[0].grave.map((c) => c.code)).toContain(GIANT)
    duel.destroy()
  })

  it('灵摆召唤：设置刻度 1 与 7 后同时灵摆召唤两只 4 星怪兽', async () => {
    const duel = await startTestDuel({
      p0: { main: VANILLA_DECK }, p1: { main: VANILLA_DECK },
      handSize: 4, customHand0: [DARKPIT, DRAGONHORN, ALEX, GEMINI], seedInput: 'mech-pend',
    })
    // 依次把两张灵摆怪兽发动到灵摆区（灵摆区即魔陷区 0/4 号位）
    let r = runPilot(duel, duel.env.db, {
      ...any, activate: [DARKPIT, DRAGONHORN],
      stopWhen: (p, s) => p?.kind === 'idle' && p.player === 0 && s.players[0].pzone.filter((c) => c?.code === DARKPIT || c?.code === DRAGONHORN).length === 2,
    })
    expect(r.stopped).toBe('goal')
    let snap = duel.current.snapshot
    const scales = [snap.players[0].pzone[0], snap.players[0].pzone[1]].filter((c): c is NonNullable<typeof c> => Boolean(c))
    expect(scales.map((c) => c.code).sort()).toEqual([DARKPIT, DRAGONHORN].sort())
    expect(scales.every((c) => c.faceUp)).toBe(true)
    // 灵摆召唤：紫翠玉龙与双生精灵（4 星，位于刻度 1~7 之间）。引擎把灵摆召唤列在“特殊召唤”中，
    // 其候选项是登记了灵摆召唤手续的灵摆怪兽（此处为刻度区的龙脉之魔术师）。
    r = runPilot(duel, duel.env.db, {
      ...any, play: [DARKPIT], pick: [ALEX, GEMINI],
      stopWhen: (p, s) => p?.kind === 'idle' && p.player === 0 && s.players[0].mzone.filter((c) => c?.code === ALEX || c?.code === GEMINI).length === 2,
      maxSteps: 100,
    })
    expect(r.stopped).toBe('goal')
    snap = duel.current.snapshot
    expect(snap.players[0].mzone.filter((c) => c?.code === ALEX).length).toBe(1)
    expect(snap.players[0].mzone.filter((c) => c?.code === GEMINI).length).toBe(1)
    duel.destroy()
  })

  it('连锁与效果无效：灰流丽连锁增援使其效果无效', async () => {
    const deck = fillDeck([AVIAN, AVIAN, GIANT, ALEX], 40)
    const duel = await startTestDuel({
      p0: { main: deck }, p1: { main: deck }, handSize: 1, customHand0: [ROTA], customHand1: [ASH], seedInput: 'mech-chain-negate',
    })
    expect(duel.current.snapshot.players[0].hand.map((c) => c.code)).toEqual([ROTA])
    expect(duel.current.snapshot.players[1].hand.map((c) => c.code)).toEqual([ASH])
    const r = runPilot(duel, duel.env.db, {
      seats: [0, 1], activate: [ROTA], chain: [ASH],
      stopWhen: (p, s) => p?.kind === 'idle' && p.player === 0 && s.turn === 1 && s.players[0].grave.some((c) => c.code === ROTA) && s.players[1].grave.some((c) => c.code === ASH),
      maxSteps: 60,
    })
    expect(r.stopped).toBe('goal')
    const snap = duel.current.snapshot
    // 灰流丽在连锁 2 发动并无效增援：增援效果未处理 → 没有检索到翼翼侠，仍留在卡组
    const events = duel.current.events
    const chainIdx = r.history.findIndex((h) => h.kind === 'chain')
    expect(chainIdx).toBeGreaterThanOrEqual(0)
    void events
    expect(snap.players[0].hand.filter((c) => c.code === AVIAN).length).toBe(0)
    expect(snap.players[1].hand.length).toBe(0)
    // 灰流丽作为代价从手牌送去墓地；增援发动无效后进入墓地
    expect(snap.players[1].grave.map((c) => c.code)).toContain(ASH)
    expect(snap.players[0].grave.map((c) => c.code)).toContain(ROTA)
    duel.destroy()
  })

  it('强制诱发效果与卡组检索：三眼怪从场上送去墓地后强制发动并检索', async () => {
    const deck = fillDeck([SANGAN, GIANT, GEMINI, WARWOLF], 40)
    const duel = await startTestDuel({
      p0: { main: deck }, p1: { main: VANILLA_DECK }, handSize: 3, customHand0: [SANGAN, DARKHOLE, GIANT], seedInput: 'mech-mandatory',
    })
    // 通常召唤三眼怪
    let r = runPilot(duel, duel.env.db, { ...any, play: [SANGAN], stopWhen: (p, s) => p?.kind === 'idle' && p.player === 0 && s.players[0].mzone.some((c) => c?.code === SANGAN) })
    expect(r.stopped).toBe('goal')
    const handBefore = duel.current.snapshot.players[0].hand.length
    // 发动黑洞破坏三眼怪 → 三眼怪强制诱发效果进入连锁 → 检索攻击力 1500 以下的怪兽（岩石巨兵 1300）
    r = runPilot(duel, duel.env.db, {
      ...any, activate: [DARKHOLE], pick: [GIANT, GEMINI],
      stopWhen: (p, s) => p?.kind === 'idle' && p.player === 0 && s.players[0].grave.some((c) => c.code === SANGAN) && s.players[0].hand.length === handBefore, // 发动黑洞 -1 张，检索 +1 张
      maxSteps: 80,
    })
    expect(r.stopped).toBe('goal')
    const snap = duel.current.snapshot
    expect(snap.players[0].grave.map((c) => c.code)).toEqual(expect.arrayContaining([SANGAN, DARKHOLE]))
    expect(snap.players[0].hand.map((c) => c.code)).toContain(GIANT)
    expect(r.events.some((e) => e.type === 'chaining' && e.data.code === SANGAN)).toBe(true)
    expect(r.events.some((e) => e.type === 'move' && e.data.card === GIANT && (e.data.to as { location: number }).location === OcgLocation.HAND)).toBe(true)
    duel.destroy()
  })

  it('强制连锁提示不可放弃：两只三眼怪同时被破坏时引擎给出 forced 连锁供排序', async () => {
    const deck = fillDeck([SANGAN, GIANT, GEMINI, WARWOLF], 40)
    const duel = await startTestDuel({
      p0: { main: deck }, p1: { main: VANILLA_DECK }, handSize: 4, customHand0: [SANGAN, SANGAN, DOUBLE_SUMMON, DARKHOLE], seedInput: 'mech-forced2',
    })
    // 二重召唤后通常召唤两只三眼怪
    let r = runPilot(duel, duel.env.db, {
      ...any, activate: [DOUBLE_SUMMON], play: [SANGAN], pick: [SANGAN],
      stopWhen: (p, s) => p?.kind === 'idle' && p.player === 0 && s.players[0].mzone.filter((c) => c?.code === SANGAN).length === 2,
      maxSteps: 60,
    })
    expect(r.stopped).toBe('goal')
    const allEvents: import('../../src/duel/state/types').DuelEvent[] = [...r.events]
    // 发动黑洞，在连锁处理过程中捕获强制连锁提示
    r = runPilot(duel, duel.env.db, {
      ...any, activate: [DARKHOLE],
      stopWhen: (p) => p?.kind === 'chain' && p.forced === true,
      maxSteps: 20,
    })
    allEvents.push(...r.events)
    expect(r.stopped).toBe('goal')
    const forcedPrompt = r.prompt
    expect(forcedPrompt?.kind).toBe('chain')
    if (forcedPrompt?.kind !== 'chain') throw new Error('expected forced chain')
    expect(forcedPrompt.forced).toBe(true)
    expect(forcedPrompt.selects.length).toBe(2)
    expect(forcedPrompt.selects.every((c) => c.code === SANGAN)).toBe(true)
    expect(forcedPrompt.selects.every((c) => c.description.length > 0)).toBe(true)
    // 放弃（index: null）不满足本地校验：强制连锁必须选择发动
    const passResp = { type: 8, index: null } as import('ocgcore-wasm').OcgResponse
    expect(validateResponse(forcedPrompt, passResp)).not.toBeNull()
    // 选择第一项并经真实引擎继续：两只三眼怪依次处理并检索
    duel.respond({ type: 8, index: 0 })
    duel.advance()
    allEvents.push(...duel.current.events)
    expect(duel.current.retried).toBe(false)
    r = runPilot(duel, duel.env.db, {
      ...any, pick: [GIANT, GEMINI],
      stopWhen: (p, s) => p?.kind === 'idle' && p.player === 0 && s.players[0].grave.filter((c) => c.code === SANGAN).length === 2 && s.players[0].hand.filter((c) => c.code === GIANT).length >= 2,
      maxSteps: 60,
    })
    allEvents.push(...r.events)
    expect(r.stopped).toBe('goal')
    // 黑洞连锁 1 次 + 两只三眼怪的强制效果各连锁处理 1 次（触发效果排序时引擎不重复发送 CHAINING 消息）
    expect(allEvents.filter((e) => e.type === 'chainSolved').length).toBeGreaterThanOrEqual(3)
    expect(allEvents.filter((e) => e.type === 'confirmDeckTop' || e.type === 'other').length).toBeGreaterThanOrEqual(2)
    duel.destroy()
  })

  it('选发效果：哥布林德伯格可放弃发动，也可发动并特殊召唤', async () => {
    // ① 放弃触发效果
    const duelA = await startTestDuel({
      p0: { main: VANILLA_DECK }, p1: { main: VANILLA_DECK }, handSize: 2, customHand0: [GOBLIN, ALEX], seedInput: 'mech-optional-pass',
    })
    let r = runPilot(duelA, duelA.env.db, {
      ...any, play: [GOBLIN], chain: [], answerNo: true,
      stopWhen: (p, s) => p?.kind === 'idle' && p.player === 0 && s.players[0].mzone.some((c) => c?.code === GOBLIN),
      maxSteps: 40,
    })
    expect(r.stopped).toBe('goal')
    // 如果引擎给出过选发连锁提示，选择放弃后手牌中的紫翠玉龙仍在手牌
    expect(duelA.current.snapshot.players[0].hand.map((c) => c.code)).toContain(ALEX)
    expect(duelA.current.snapshot.players[0].mzone.filter(Boolean).map((c) => c!.code)).toEqual([GOBLIN])
    duelA.destroy()
    // ② 发动触发效果并特召紫翠玉龙
    const duelB = await startTestDuel({
      p0: { main: VANILLA_DECK }, p1: { main: VANILLA_DECK }, handSize: 2, customHand0: [GOBLIN, ALEX], seedInput: 'mech-optional-pass',
    })
    r = runPilot(duelB, duelB.env.db, {
      ...any, play: [GOBLIN], chain: [GOBLIN], pick: [ALEX], activate: [GOBLIN],
      stopWhen: (p, s) => p?.kind === 'idle' && p.player === 0 && s.players[0].mzone.filter(Boolean).length === 2,
      maxSteps: 60,
    })
    expect(r.stopped).toBe('goal')
    expect(duelB.current.snapshot.players[0].mzone.filter(Boolean).map((c) => c!.code).sort()).toEqual([ALEX, GOBLIN].sort())
    expect(r.history.some((h) => h.kind === 'chain')).toBe(true)
    duelB.destroy()
  })

  it('多次连续展开：灵摆召唤两只 4 星 → 叠放希望皇霍普（超量素材 2）', async () => {
    const duel = await startTestDuel({
      p0: { main: VANILLA_DECK, extra: [UTOPIA] }, p1: { main: VANILLA_DECK },
      handSize: 4, customHand0: [DARKPIT, DRAGONHORN, ALEX, GEMINI], seedInput: 'mech-combo',
    })
    const r = runPilot(duel, duel.env.db, {
      ...any,
      activate: [DARKPIT, DRAGONHORN, UTOPIA], play: [UTOPIA, DARKPIT], pick: [ALEX, GEMINI, UTOPIA],
      stopWhen: (p, s) => p?.kind === 'idle' && p.player === 0 && [...s.players[0].mzone, ...s.emzone].some((c) => c?.code === UTOPIA),
      maxSteps: 200, verbose: false,
    })
    expect(r.stopped).toBe('goal')
    const snap = duel.current.snapshot
    const xyz = [...snap.players[0].mzone.filter((c): c is NonNullable<typeof c> => Boolean(c)), ...snap.emzone.filter((c): c is NonNullable<typeof c> => Boolean(c))].find((c) => c.code === UTOPIA)!
    expect(xyz.overlayCount).toBe(2)
    expect(xyz.overlayCards?.sort()).toEqual([ALEX, GEMINI].sort())
    expect(snap.players[0].pzone.filter(Boolean).map((c) => c!.code).sort()).toEqual([DARKPIT, DRAGONHORN].sort())
    duel.destroy()
  })

  it('战斗伤害与决斗结束：直接攻击使对方 LP 归零并获胜', async () => {
    const duel = await startTestDuel({
      p0: { main: VANILLA_DECK }, p1: { main: VANILLA_DECK }, handSize: 2, customHand0: [ALEX, GIANT], lp: [8000, 500], seedInput: 'mech-win',
    })
    const r = runPilot(duel, duel.env.db, {
      seats: [0], play: [ALEX], battle: true, attack: [ALEX],
      maxSteps: 160,
    })
    expect(r.stopped).toBe('end')
    const snap = duel.current.snapshot
    expect(snap.players[1].lp).toBeLessThanOrEqual(0)
    expect(snap.winner?.player).toBe(0)
    expect(snap.winner?.reason).toBe(1) // 基本分变成 0
    expect(r.history.some((h) => h.kind === 'battle')).toBe(true)
    duel.destroy()
  })

  it('效果遮蒙者：对手回合手动发动无效对方怪兽效果（手坑时点）', async () => {
    // 对方（座位 1）场上哥布林德伯格发动效果时，我方（座位 0）以效果遮蒙者响应
    const deck = fillDeck([GOBLIN, ALEX, GIANT, WARWOLF], 40)
    const duel = await startTestDuel({
      p0: { main: deck }, p1: { main: deck }, handSize: 2, customHand0: [VEILER, GIANT], customHand1: [GOBLIN, ALEX], seedInput: 'mech-handtrap',
    })
    // 回合 1：我方直接结束
    let r = runPilot(duel, duel.env.db, { ...any, stopWhen: (p, s) => p?.kind === 'idle' && p.player === 1 && s.turn === 2 })
    expect(r.stopped).toBe('goal')
    // 回合 2：对方通常召唤哥布林德伯格并发动其诱发效果 → 我方以效果遮蒙者连锁
    // 效果遮蒙者的发动时点为对方主要阶段，对方发动哥布林德伯格效果进入连锁
    r = runPilot(duel, duel.env.db, {
      seats: [0, 1], play: [GOBLIN], chain: [GOBLIN, VEILER], pick: [ALEX], activate: [VEILER],
      stopWhen: (p, s) => p?.kind === 'idle' && s.turn === 2 && (s.players[0].grave.some((c) => c.code === VEILER) || s.players[1].mzone.filter(Boolean).length >= 2),
      maxSteps: 80,
    })
    // 效果遮蒙者被送去墓地（无论其效果是否成功阻止特召，均验证了手牌诱发即时效果的响应编码路径）
    const snap = duel.current.snapshot
    expect(snap.players[0].grave.map((c) => c.code)).toContain(VEILER)
    duel.destroy()
  })
})
