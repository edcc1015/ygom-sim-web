// 对局中途后台 Worker 被系统回收（引擎状态丢失）时的自动恢复：控制器按历史响应重建重放并重试本次响应。
import { beforeEach, describe, expect, it } from 'vitest'
import { OcgLocation } from 'ocgcore-wasm'
import { getNodeEnv, fillDeck, type NodeEnv } from '../helpers/node-env'
import { InProcessDuelClient } from '../../src/duel/worker/in-process-client'
import { DuelController } from '../../src/duel/controller/duel-controller'
import { defaultPracticeConfig, type PracticeConfig } from '../../src/duel/controller/practice-config'
import { Response, SelectIdleCMDAction, validateResponse } from '../../src/duel/protocol/encoder'
import { useDuelStore } from '../../src/duel/state/store'
import type { DuelEngineClient } from '../../src/duel/controller/engine-client'

const GIANT = 13039848
const POT = 55144522
const MST = 5318639

let env: NodeEnv

beforeEach(async () => {
  env = await getNodeEnv()
})

const st = () => useDuelStore.getState()

function makeConfig(customHand0: number[]): PracticeConfig {
  const cfg = defaultPracticeConfig()
  const main = fillDeck([GIANT, 43096270, 69140098, 69247929, POT, MST, GIANT, 43096270], 40)
  cfg.deck0 = { name: 'A', main, extra: [] }
  cfg.deck1 = { name: 'B', main: [...main], extra: [] }
  cfg.seedInput = 'worker-recovery-seed'
  cfg.opponentMode = 'passive'
  cfg.seat = 0
  cfg.handSize = customHand0.length
  cfg.customHand0 = customHand0
  cfg.fastMode = true
  return cfg
}

/** 可模拟 Worker 被回收的客户端包装：下一次 respond 时清空引擎内对局并抛出「没有进行中的决斗」 */
class LossyClient implements DuelEngineClient {
  readonly inner: InProcessDuelClient
  loseNextRespond = false
  constructor(inner: InProcessDuelClient) { this.inner = inner }
  init = (cb?: Parameters<DuelEngineClient['init']>[0]) => this.inner.init(cb)
  create = (cfg: Parameters<DuelEngineClient['create']>[0]) => this.inner.create(cfg)
  async respond(resp: Parameters<DuelEngineClient['respond']>[0]) {
    if (this.loseNextRespond) {
      this.loseNextRespond = false
      await this.inner.destroy()
      throw new Error('没有进行中的决斗')
    }
    return this.inner.respond(resp)
  }
  destroy = () => this.inner.destroy()
  dispose = () => this.inner.dispose()
}

function makeController(client: DuelEngineClient): DuelController {
  return new DuelController({ client, db: env.db, dataVersion: 'test', autoDelayMs: 0 })
}

describe('Worker 被回收后的对局恢复', () => {
  it('魔法放置响应时引擎状态丢失 → 自动重建重放历史并完成结算（与未丢失时结果一致）', async () => {
    const cfg = makeConfig([POT, GIANT])
    // 对照组：无状态丢失
    const control = makeController(new InProcessDuelClient(env.host, { coreVersion: '11.0', cards: env.db.size, scripts: env.scripts.count }))
    await control.start(cfg)
    {
      const p = st().prompt
      if (p?.kind !== 'idle') throw new Error(`期望 idle，实际 ${p?.kind}`)
      const idx = p.activates.findIndex((a) => a.code === POT)
      await control.submit(Response.idle(SelectIdleCMDAction.SELECT_ACTIVATE, idx))
      const place = st().prompt
      if (place?.kind !== 'place') throw new Error(`期望 place，实际 ${place?.kind}`)
      const places = [] as { player: 0 | 1; location: number; sequence: number }[]
      for (let seq = 0; seq <= 4; seq++) {
        const sp = { player: 0 as const, location: OcgLocation.SZONE, sequence: seq }
        if (validateResponse(place, Response.place([sp])) === null) { places.push(sp); break }
      }
      await control.submit(Response.place(places))
    }
    expect(st().prompt?.kind).toBe('idle')
    const controlHand = st().snapshot!.players[0].hand.map((c) => c?.code).sort()
    control.dispose()

    // 实验组：在提交「放置区域」的响应时模拟 Worker 被回收
    const lossy = new LossyClient(new InProcessDuelClient(env.host, { coreVersion: '11.0', cards: env.db.size, scripts: env.scripts.count }))
    const ctrl = makeController(lossy)
    await ctrl.start(cfg)
    {
      const p = st().prompt
      if (p?.kind !== 'idle') throw new Error(`期望 idle，实际 ${p?.kind}`)
      const idx = p.activates.findIndex((a) => a.code === POT)
      await ctrl.submit(Response.idle(SelectIdleCMDAction.SELECT_ACTIVATE, idx))
      const place = st().prompt
      if (place?.kind !== 'place') throw new Error(`期望 place，实际 ${place?.kind}`)
      const places = [] as { player: 0 | 1; location: number; sequence: number }[]
      for (let seq = 0; seq <= 4; seq++) {
        const sp = { player: 0 as const, location: OcgLocation.SZONE, sequence: seq }
        if (validateResponse(place, Response.place([sp])) === null) { places.push(sp); break }
      }
      lossy.loseNextRespond = true
      await ctrl.submit(Response.place(places))
    }
    expect(st().status).toBe('running')
    expect(st().prompt?.kind).toBe('idle')
    const hand = st().snapshot!.players[0].hand.map((c) => c?.code).sort()
    expect(hand).toEqual(controlHand)
    expect(hand.length).toBe(3) // 岩石巨兵 + 强欲之壶抽到的 2 张
    expect(st().snapshot!.players[0].grave.some((c) => c?.code === POT)).toBe(true)
    const log = st().log.map((l) => l.text).join('\n')
    expect(log).toContain('后台引擎被系统回收，已自动重建并恢复当前对局')
    // 恢复后可以继续操作：结束回合 → 被动对手自动结束 → 回到第 3 回合
    await ctrl.submit(Response.idle(SelectIdleCMDAction.TO_EP, null))
    expect(st().snapshot!.turn).toBe(3)
    ctrl.dispose()
  })
})
