// 时点提示模式（AUTO / ON / OFF）与「回退上一步」规则的控制器集成测试（真实引擎）。
import { beforeEach, describe, expect, it } from 'vitest'
import { OcgLocation } from 'ocgcore-wasm'
import { getNodeEnv, fillDeck, type NodeEnv } from '../helpers/node-env'
import { InProcessDuelClient } from '../../src/duel/worker/in-process-client'
import { DuelController } from '../../src/duel/controller/duel-controller'
import { defaultPracticeConfig, type PracticeConfig, type TimingMode } from '../../src/duel/controller/practice-config'
import { Response, SelectIdleCMDAction, validateResponse } from '../../src/duel/protocol/encoder'
import { useDuelStore } from '../../src/duel/state/store'

const GIANT = 13039848 // 岩石巨兵（通常怪兽）
const POT = 55144522 // 强欲之壶（通常魔法）
const MST = 5318639 // 旋风（速攻魔法，可在自己的连锁上响应）

const DECK = fillDeck([GIANT, 13039848, 43096270, 69140098, 69247929, POT, MST, GIANT, 43096270, 69140098], 40)

let env: NodeEnv

beforeEach(async () => {
  env = await getNodeEnv()
})

const st = () => useDuelStore.getState()

function makeController(): DuelController {
  const client = new InProcessDuelClient(env.host, { coreVersion: '11.0', cards: env.db.size, scripts: env.scripts.count })
  return new DuelController({ client, db: env.db, dataVersion: 'test', autoDelayMs: 0 })
}

function configWith(timingMode: TimingMode, customHand0: number[], handSize: number): PracticeConfig {
  const cfg = defaultPracticeConfig()
  cfg.deck0 = { name: 'A', main: [...DECK], extra: [] }
  cfg.deck1 = { name: 'B', main: [...DECK], extra: [] }
  cfg.seedInput = 'timing-mode-seed'
  cfg.opponentMode = 'passive'
  cfg.seat = 0
  cfg.handSize = handSize
  cfg.customHand0 = customHand0
  cfg.fastMode = true
  cfg.timingMode = timingMode
  return cfg
}

/** 发动一张通常魔法并选择放置区域，返回放置后的提示状态 */
async function activateSpellAndPlace(ctrl: DuelController, code: number) {
  const p = st().prompt
  if (p?.kind !== 'idle') throw new Error(`期望 idle，实际 ${p?.kind}`)
  const idx = p.activates.findIndex((a) => a.code === code)
  expect(idx).toBeGreaterThanOrEqual(0)
  await ctrl.submit(Response.idle(SelectIdleCMDAction.SELECT_ACTIVATE, idx))
  const place = st().prompt
  expect(place?.kind).toBe('place')
  const zones: { player: 0 | 1; location: number; sequence: number }[] = []
  for (let seq = 0; seq <= 4; seq++) {
    const resp = Response.place([{ player: 0, location: OcgLocation.SZONE, sequence: seq }])
    if (validateResponse(place!, resp) === null) {
      const pl = (resp as unknown as { places: { player: 0 | 1; location: number; sequence: number }[] }).places[0]
      zones.push(pl)
      break
    }
  }
  expect(zones.length).toBe(1)
  await ctrl.submit(Response.place(zones))
}

describe('时点提示模式（AUTO / ON / OFF）', () => {
  it('AUTO：持有速攻魔法（旋风）时，发动强欲之壶后在自己的连锁时点停下询问', async () => {
    const ctrl = makeController()
    await ctrl.start(configWith('auto', [POT, MST], 2))
    expect(st().prompt?.kind).toBe('idle')
    await activateSpellAndPlace(ctrl, POT)
    // 对手（被动）自动放弃其空连锁窗口后，轮到持有旋风的我方：AUTO 下应停下询问
    {
      const p = st().prompt
      expect(p?.kind).toBe('chain')
      if (p?.kind !== 'chain') throw new Error('expected chain prompt')
      expect(p.player).toBe(0)
      expect(p.forced).toBe(false)
      expect(p.selects.some((c) => c.code === MST)).toBe(true)
      // 该提示在界面上以 MD 风格小弹窗呈现（title = 是否连锁发动效果？[发动][不发动]）
      expect(st().history[st().history.length - 1].auto).toBe(false)
    }
    // 放弃连锁后连锁结算：强欲之壶抽 2 张
    await ctrl.submit(Response.chain(null))
    for (let i = 0; i < 4 && st().prompt?.kind === 'chain'; i++) await ctrl.submit(Response.chain(null))
    expect(st().prompt?.kind).toBe('idle')
    expect(st().snapshot!.players[0].hand.map((c) => c.code).filter((c) => c === MST).length).toBeGreaterThanOrEqual(1)
    expect(st().snapshot!.players[0].hand).toHaveLength(3) // 起手 2 - 发动强欲之壶 1 + 抽 2
    expect(st().snapshot!.players[0].grave.map((c) => c.code)).toContain(POT)
    ctrl.dispose()
  })

  it('OFF：自动跳过非强制连锁时点（含可发动的速攻魔法窗口），不再询问', async () => {
    const ctrl = makeController()
    await ctrl.start(configWith('off', [POT, MST], 2))
    await activateSpellAndPlace(ctrl, POT)
    // OFF 下不出现连锁提示：自动放弃我方速攻魔法窗口、被动对手放弃其窗口，直接完成连锁结算回到空闲提示
    expect(st().prompt?.kind).toBe('idle')
    expect(st().prompt?.player).toBe(0)
    expect(st().snapshot!.players[0].hand).toHaveLength(3)
    expect(st().snapshot!.players[0].hand.some((c) => c.code === MST)).toBe(true) // 旋风未被使用，仍在手牌
    expect(st().snapshot!.players[0].grave.map((c) => c.code)).toContain(POT)
    // 自动响应已记录在日志与历史中，并注明时点 OFF 与可发动的卡牌
    const autoLogs = st().log.filter((l) => l.kind === 'auto')
    expect(autoLogs.some((l) => l.text.includes('时点 OFF') && l.text.includes('旋风'))).toBe(true)
    // 历史中不存在需要用户确认的连锁提示点（所有连锁窗口均为自动响应）
    expect(st().history.filter((h) => h.promptKind === 'chain' && !h.auto)).toHaveLength(0)
    ctrl.dispose()
  })

  it('ON：即使当前没有可发动的效果，也在每个连锁时点停下由用户确认放弃', async () => {
    const ctrl = makeController()
    await ctrl.start(configWith('on', [GIANT], 1))
    expect(st().prompt?.kind).toBe('idle')
    // 结束回合：回合结束时的连锁时点（当前手牌无可发动效果）在 ON 下应停下
    await ctrl.submit(Response.idle(SelectIdleCMDAction.TO_EP, null))
    let chainPrompts = 0
    for (let i = 0; i < 12; i++) {
      const p = st().prompt
      if (p?.kind !== 'chain') break
      expect(p.forced).toBe(false)
      expect(p.selects).toHaveLength(0)
      expect(p.player).toBe(0) // 对方为被动对手，其窗口由策略自动处理，不打扰用户
      // 空连锁窗口：唯一合法响应为放弃
      expect(validateResponse(p!, Response.chain(null))).toBeNull()
      chainPrompts++
      await ctrl.submit(Response.chain(null))
    }
    expect(chainPrompts).toBeGreaterThanOrEqual(1)
    // 继续推进到第 3 回合的我方空闲提示（对方回合由被动策略自动结束）
    expect(st().prompt?.kind).toBe('idle')
    expect(st().prompt?.player).toBe(0)
    expect(st().snapshot!.turn).toBe(3)
    // ON 模式下出现的空时点确认在历史中标记为用户决策点（可被「回退上一步」回退）
    expect(st().history.some((h) => h.promptKind === 'chain' && !h.auto)).toBe(true)
    ctrl.dispose()
  })

  it('决斗中切换时点模式（setTimingMode）立即对后续时点生效', async () => {
    const ctrl = makeController()
    await ctrl.start(configWith('on', [GIANT], 1))
    expect(ctrl.getTimingMode()).toBe('on')
    await ctrl.submit(Response.idle(SelectIdleCMDAction.TO_EP, null))
    // ON 下先出现空连锁时点
    expect(st().prompt?.kind).toBe('chain')
    ctrl.setTimingMode('auto')
    expect(ctrl.getTimingMode()).toBe('auto')
    expect(st().config?.timingMode).toBe('auto')
    // 以 AUTO 放弃当前窗口后，后续空连锁窗口不再打扰用户，直接推进到第 3 回合
    await ctrl.submit(Response.chain(null))
    expect(st().prompt?.kind).toBe('idle')
    expect(st().snapshot!.turn).toBe(3)
    // 再切换为 OFF：状态同步
    ctrl.setTimingMode('off')
    expect(st().config?.timingMode).toBe('off')
    ctrl.dispose()
  })

  it('被动对手的时点处理不受时点模式影响（ON 下也不显示对方空时点，OFF 下对方仍正常结束回合）', async () => {
    for (const mode of ['on', 'off'] as TimingMode[]) {
      const ctrl = makeController()
      await ctrl.start(configWith(mode, [GIANT], 1))
      await ctrl.submit(Response.idle(SelectIdleCMDAction.TO_EP, null))
      for (let i = 0; i < 12 && st().prompt?.kind === 'chain'; i++) {
        expect(st().prompt!.player).toBe(0) // 不会出现对方的空时点提示
        await ctrl.submit(Response.chain(null))
      }
      expect(st().prompt?.kind).toBe('idle')
      expect(st().prompt?.player).toBe(0)
      expect(st().snapshot!.turn).toBe(3)
      // 对方回合的自动结束记录仍在
      expect(st().log.some((l) => l.kind === 'auto' && l.text.includes('结束回合'))).toBe(true)
      ctrl.dispose()
    }
  })

  it('「回退上一步」目标规则：取当前点之前最近的非自动、非结束历史点', async () => {
    const ctrl = makeController()
    await ctrl.start(configWith('auto', [GIANT, POT], 2))
    // 第 1 回合：结束回合 → 被动对手自动结束 → 第 3 回合空闲
    await ctrl.submit(Response.idle(SelectIdleCMDAction.TO_EP, null))
    expect(st().prompt?.kind).toBe('idle')
    expect(st().snapshot!.turn).toBe(3)
    const h = st().history
    // 按界面的「回退上一步」规则计算目标：从倒数第二个历史点向前找第一个非自动、非结束的点
    let prev = -1
    for (let i = h.length - 2; i >= 0; i--) {
      if (h[i].promptKind !== 'end' && !h[i].auto) { prev = i; break }
    }
    expect(prev).toBe(0)
    expect(h[prev].promptKind).toBe('idle')
    await ctrl.rewindTo(prev)
    expect(st().snapshot!.turn).toBe(1)
    expect(st().prompt?.kind).toBe('idle')
    expect(st().prompt?.player).toBe(0)
    expect(st().history).toHaveLength(1)
    // 回退到最初的提示后，不再存在更早的用户决策点（界面「回退上一步」按钮变为禁用）
    expect(st().history.slice(0, st().history.length - 1).filter((x) => x.promptKind !== 'end' && !x.auto)).toHaveLength(0)
    ctrl.dispose()
  })
})
