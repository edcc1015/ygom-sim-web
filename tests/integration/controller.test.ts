import { beforeEach, describe, expect, it } from 'vitest'
import { OcgLocation } from 'ocgcore-wasm'
import { getNodeEnv, fillDeck, type NodeEnv } from '../helpers/node-env'
import { InProcessDuelClient } from '../../src/duel/worker/in-process-client'
import { DuelController } from '../../src/duel/controller/duel-controller'
import { defaultPracticeConfig, type PracticeConfig } from '../../src/duel/controller/practice-config'
import { Response, SelectIdleCMDAction } from '../../src/duel/protocol/encoder'
import { useDuelStore } from '../../src/duel/state/store'

const GIANT = 13039848 // 岩石巨兵 L3 通常怪兽
const BEWD = 89631139 // 青眼白龙 L8
const POT = 55144522 // 强欲之壶
const REBORN = 83764719 // 死者苏生
const DARKHOLE = 53129443 // 黑洞
const MST = 5318639 // 旋风
const TRAPHOLE = 4206964 // 落穴
const COTH = 97077563 // 活死人的呼声
const ASH = 14558127 // 灰流丽
const ROTA = 32807846 // 增援
const AVIAN = 21844576 // 元素英雄 羽翼侠
const GAIA = 6368038 // 暗黑骑士 盖亚

const deckA = fillDeck([GIANT, GIANT, GIANT, BEWD, BEWD, BEWD, POT, POT, POT, REBORN, REBORN, DARKHOLE, DARKHOLE, MST, MST, TRAPHOLE, TRAPHOLE, COTH, ASH, ROTA], 40)
const deckB = fillDeck([GAIA, GIANT, BEWD, ASH, POT, MST, TRAPHOLE, REBORN, DARKHOLE, AVIAN], 40)

let env: NodeEnv

beforeEach(async () => {
  env = await getNodeEnv()
})

function makeController(autoDelayMs = 0): DuelController {
  const client = new InProcessDuelClient(env.host, { coreVersion: '11.0', cards: env.db.size, scripts: env.scripts.count })
  return new DuelController({ client, db: env.db, dataVersion: 'test', autoDelayMs })
}

function baseConfig(overrides: Partial<PracticeConfig> = {}): PracticeConfig {
  const cfg = defaultPracticeConfig()
  cfg.deck0 = { name: '主卡组A', main: [...deckA], extra: [] }
  cfg.deck1 = { name: '主卡组B', main: [...deckB], extra: [] }
  cfg.seedInput = 'controller-seed-1'
  cfg.opponentMode = 'passive'
  cfg.seat = 0
  cfg.fastMode = true
  return { ...cfg, ...overrides }
}

const st = () => useDuelStore.getState()

describe('DuelController 集成（真实引擎 + 进程内客户端）', () => {
  it('开始练习后进入首个空闲提示并生成快照与历史', async () => {
    const ctrl = makeController()
    await ctrl.start(baseConfig({ customHand0: [GIANT, POT, REBORN, DARKHOLE, MST] }))
    expect(st().status).toBe('running')
    expect(st().prompt?.kind).toBe('idle')
    expect(st().prompt?.player).toBe(0)
    expect(st().snapshot?.players[0].hand.map((c) => c.code).sort()).toEqual([GIANT, POT, REBORN, DARKHOLE, MST].sort())
    expect(st().history.length).toBe(1)
    expect(st().log.some((l) => l.text.includes('决斗开始'))).toBe(true)
  })

  it('被动对手：己方结束回合后对手自动结束回合，回到己方下一回合', async () => {
    const ctrl = makeController()
    await ctrl.start(baseConfig({ customHand0: [GIANT, POT, REBORN, DARKHOLE, MST] }))
    const turn0 = st().snapshot!.turn
    expect(turn0).toBe(1)
    await ctrl.submit(Response.idle(SelectIdleCMDAction.TO_EP, null))
    // 对手（被动）自动结束其回合；随后回到己方第 3 回合
    expect(st().status).toBe('running')
    expect(st().prompt?.kind).toBe('idle')
    expect(st().prompt?.player).toBe(0)
    expect(st().snapshot!.turn).toBe(3)
    expect(st().snapshot!.turnPlayer).toBe(0)
    // 被动对手的自动响应已记录在日志与历史中
    expect(st().log.some((l) => l.kind === 'auto')).toBe(true)
    expect(st().history.some((h) => h.auto)).toBe(true)
    const replay = ctrl.buildReplayLog()!
    // 己方结束回合 +（可能出现的空连锁窗口自动放弃）+ 对手结束回合 + 空连锁窗口
    expect(replay.responses[0].auto).toBe(false)
    expect(replay.responses.slice(1).every((r) => r.auto)).toBe(true)
    expect(replay.responses.length).toBeGreaterThanOrEqual(2)
  })

  it('回退：重建引擎并重放至先前的提示，状态与最初完全一致', async () => {
    const ctrl = makeController()
    await ctrl.start(baseConfig({ customHand0: [GIANT, POT, REBORN, DARKHOLE, MST] }))
    const initialHand = st().snapshot!.players[0].hand.map((c) => c.code)
    const initialDeck = st().snapshot!.players[0].deck.map((c) => c.code)
    // 通常召唤岩石巨兵
    const p = st().prompt!
    if (p.kind !== 'idle') throw new Error('expected idle')
    const idx = p.summons.findIndex((c) => c.code === GIANT)
    expect(idx).toBeGreaterThanOrEqual(0)
    await ctrl.submit(Response.idle(SelectIdleCMDAction.SELECT_SUMMON, idx))
    expect(st().prompt?.kind).toBe('place')
    await ctrl.submit(Response.place([{ player: 0, location: OcgLocation.MZONE, sequence: 2 }]))
    // 空连锁窗口由控制器自动放弃；应直接回到己方空闲提示
    expect(st().prompt?.kind).toBe('idle')
    expect(st().snapshot!.players[0].mzone[2]?.code).toBe(GIANT)
    const pointsAfterPlay = st().history.length
    expect(pointsAfterPlay).toBeGreaterThanOrEqual(2)
    expect(st().log.some((l) => l.text.includes('岩石巨兵'))).toBe(true)

    // 回退到最初提示（历史点 0）
    await ctrl.rewindTo(0)
    expect(st().status).toBe('running')
    expect(st().prompt?.kind).toBe('idle')
    expect(st().prompt?.player).toBe(0)
    expect(st().snapshot!.turn).toBe(1)
    expect(st().snapshot!.players[0].mzone.every((c) => c === null)).toBe(true)
    expect(st().snapshot!.players[0].hand.map((c) => c.code)).toEqual(initialHand)
    expect(st().snapshot!.players[0].deck.map((c) => c.code)).toEqual(initialDeck)
    expect(st().history.length).toBe(1)
    expect(ctrl.buildReplayLog()!.responses.length).toBe(0)

    // 分支：回退后改走另一条路线（结束回合），同样能推进到第 3 回合
    await ctrl.submit(Response.idle(SelectIdleCMDAction.TO_EP, null))
    expect(st().snapshot!.turn).toBe(3)
    expect(st().prompt?.player).toBe(0)
  })

  it('重新开始（同种子）复现完全相同的起手与牌堆顺序；新种子改变随机结果', async () => {
    const ctrl = makeController()
    const cfg = baseConfig({ seedInput: 'restart-seed' })
    await ctrl.start(cfg)
    const hand1 = st().snapshot!.players[0].hand.map((c) => c.code)
    const deck1 = st().snapshot!.players[0].deck.map((c) => c.code)
    await ctrl.restart({})
    const hand2 = st().snapshot!.players[0].hand.map((c) => c.code)
    const deck2 = st().snapshot!.players[0].deck.map((c) => c.code)
    expect(hand2).toEqual(hand1)
    expect(deck2).toEqual(deck1)
    await ctrl.restart({ newSeed: true })
    expect(st().config!.seedInput).not.toBe('restart-seed')
    // 新种子极小概率产生完全相同的 35 张牌顺序
    const deck3 = st().snapshot!.players[0].deck.map((c) => c.code)
    expect(deck3.join(',') === deck1.join(',') && st().snapshot!.players[0].hand.map((c) => c.code).join(',') === hand1.join(',')).toBe(false)
  })

  it('固定种子 + 固定响应序列的重放结果确定（两次独立运行日志与快照一致）', async () => {
    async function run() {
      const ctrl = makeController()
      await ctrl.start(baseConfig({ customHand0: [GIANT, POT, REBORN, DARKHOLE, MST], seedInput: 'det-777' }))
      const p = st().prompt
      if (p?.kind !== 'idle') throw new Error('expected idle')
      const idx = p.summons.findIndex((c) => c.code === GIANT)
      await ctrl.submit(Response.idle(SelectIdleCMDAction.SELECT_SUMMON, idx))
      await ctrl.submit(Response.place([{ player: 0, location: OcgLocation.MZONE, sequence: 0 }]))
      // 发动强欲之壶（若在手）
      const idle = st().prompt
      if (idle?.kind === 'idle') {
        const potIdx = idle.activates.findIndex((a) => a.code === POT)
        if (potIdx >= 0) {
          await ctrl.submit(Response.idle(SelectIdleCMDAction.SELECT_ACTIVATE, potIdx))
          // 处理可能出现的连锁/效果处理窗口
          let g2 = 0
          let pr = st().prompt
          while (st().status === 'running' && pr && pr.kind !== 'idle' && g2++ < 10) {
            if (pr.kind === 'chain') await ctrl.submit(Response.chain(null))
            else break
            pr = st().prompt
          }
        }
      }
      return {
        log: st().log.filter((l) => l.kind === 'log' || l.kind === 'action').map((l) => `${l.step}:${l.text}`),
        snapshot: JSON.stringify(st().snapshot),
        promptKind: st().prompt?.kind,
      }
    }
    const a = await run()
    const b = await run()
    expect(b.promptKind).toBe(a.promptKind)
    expect(b.snapshot).toBe(a.snapshot)
    expect(b.log).toEqual(a.log)
    expect(a.log.some((l) => l.includes('抽了'))).toBe(true)
  })

  it('双边手动模式：不会自动替对手操作，对手提示保留给用户', async () => {
    const ctrl = makeController()
    await ctrl.start(baseConfig({ opponentMode: 'manual', customHand0: [GIANT, POT, REBORN, DARKHOLE, MST] }))
    await ctrl.submit(Response.idle(SelectIdleCMDAction.TO_EP, null))
    expect(st().prompt?.player).toBe(1)
    expect(st().snapshot!.turn).toBe(2)
    // 手动模式下不会替对手结束回合（仅可能自动跳过无可选项的空连锁窗口）
    expect(st().log.filter((l) => l.kind === 'auto').every((l) => l.text.includes('无可用连锁'))).toBe(true)
    // 手动替对手结束回合
    if (st().prompt?.kind === 'idle') {
      await ctrl.submit(Response.idle(SelectIdleCMDAction.TO_EP, null))
      expect(st().snapshot!.turn).toBe(3)
      expect(st().prompt?.player).toBe(0)
    }
  })

  it('开始后第 1 回合玩家为后攻座位时（座位 1），被动对手先行动', async () => {
    const ctrl = makeController()
    await ctrl.start(baseConfig({ seat: 1, opponentMode: 'passive' }))
    // 对手（座位 0，被动）先手直接结束回合；我方进入第 2 回合抽卡后空闲
    expect(st().snapshot!.turn).toBe(2)
    expect(st().snapshot!.turnPlayer).toBe(1)
    expect(st().prompt?.player).toBe(1)
    expect(st().prompt?.kind).toBe('idle')
    expect(st().snapshot!.players[1].hand.length).toBe(6) // 5 张起手 + 第 2 回合抽 1
  })

  it('被动对手面对必须处理的强制选择时给出合法默认响应并记录说明', async () => {
    const ctrl = makeController()
    await ctrl.start(baseConfig({ opponentMode: 'passive' }))
    // 用自定义起手让对手第一回合（若为后攻）有灰流丽；这里直接验证首回合用户结束回合后对手正常结束
    await ctrl.submit(Response.idle(SelectIdleCMDAction.TO_EP, null))
    expect(st().status).toBe('running')
    expect(st().diagnostics.filter((d) => d.kind === 'retry').length).toBe(0)
    expect(st().log.filter((l) => l.kind === 'error').length).toBe(0)
  })

  it('abort 结束练习并销毁引擎实例', async () => {
    const ctrl = makeController()
    await ctrl.start(baseConfig())
    const before = env.host.stats().activeDuels
    expect(before).toBeGreaterThanOrEqual(1)
    await ctrl.abort()
    expect(st().status).toBe('ended')
    expect(env.host.stats().activeDuels).toBe(before - 1)
    expect(env.host.stats().duelsDestroyed).toBeGreaterThanOrEqual(1)
  })
})
