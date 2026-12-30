// 墓地中可发动的效果：进入墓地后应出现在闲置提示的 activates（location=GRAVE）中，可被点选发动。
import { beforeEach, describe, expect, it } from 'vitest'
import { OcgLocation } from 'ocgcore-wasm'
import { getNodeEnv, fillDeck, type NodeEnv } from '../helpers/node-env'
import { InProcessDuelClient } from '../../src/duel/worker/in-process-client'
import { DuelController } from '../../src/duel/controller/duel-controller'
import { defaultPracticeConfig, type PracticeConfig } from '../../src/duel/controller/practice-config'
import { Response, SelectIdleCMDAction, validateResponse } from '../../src/duel/protocol/encoder'
import { useDuelStore } from '../../src/duel/state/store'

const GLOW_UP_BULB = 67441435 // 成长的鳞茎：墓地发动，从墓地特殊召唤
const FOOLISH_BURIAL = 81439173 // 愚蠢的埋葬：从卡组把 1 只怪兽送去墓地
const GIANT = 13039848 // 岩石巨兵（通常怪兽）

let env: NodeEnv

beforeEach(async () => {
  env = await getNodeEnv()
})

const st = () => useDuelStore.getState()

function makeConfig(): PracticeConfig {
  const cfg = defaultPracticeConfig()
  const main = fillDeck([GIANT, GLOW_UP_BULB, GIANT, 43096270, 69140098, 69247929], 40)
  cfg.deck0 = { name: 'A', main, extra: [] }
  cfg.deck1 = { name: 'B', main: [...main], extra: [] }
  cfg.seedInput = 'grave-actions-seed'
  cfg.opponentMode = 'passive'
  cfg.seat = 0
  cfg.handSize = 2
  cfg.customHand0 = [FOOLISH_BURIAL, GIANT]
  cfg.fastMode = true
  return cfg
}

/** 在若干常见提示下自动推进（选卡优先选 pick 中的卡） */
async function autoAdvance(ctrl: DuelController, pick: number[], stop: () => boolean, maxSteps = 40) {
  for (let i = 0; i < maxSteps; i++) {
    if (stop()) return
    const p = st().prompt
    if (!p) throw new Error('提示意外为空')
    let resp: ReturnType<typeof Response.idle> | null = null
    if (p.kind === 'idle') {
      // 默认推进到结束阶段，避免误触其他效果
      resp = p.toEp ? Response.idle(SelectIdleCMDAction.TO_EP, null) : null
    } else if (p.kind === 'chain') {
      if (p.forced && p.selects.length) resp = Response.chain(p.selects.findIndex((s) => pick.includes(s.code)) >= 0 ? p.selects.findIndex((s) => pick.includes(s.code)) : 0)
      else resp = Response.chain(null)
    } else if (p.kind === 'card') {
      const idx: number[] = []
      for (let k = 0; k < p.selects.length && idx.length < Math.max(p.min, 1); k++) idx.push(k)
      // 优先按 pick 顺序挑选
      const chosen: number[] = []
      for (const code of pick) {
        for (let k = 0; k < p.selects.length && chosen.length < Math.max(p.min, 1); k++) {
          if (p.selects[k].code === code && !chosen.includes(k)) chosen.push(k)
        }
      }
      for (let k = 0; k < p.selects.length && chosen.length < Math.max(p.min, 1); k++) if (!chosen.includes(k)) chosen.push(k)
      resp = Response.card(chosen.length ? chosen : null)
    } else if (p.kind === 'place') {
      const cand: { player: 0 | 1; location: number; sequence: number }[] = []
      for (const location of [OcgLocation.SZONE, OcgLocation.MZONE]) {
        for (const sequence of [0, 1, 2, 3, 4]) if (cand.length === 0 && validateResponse(p, Response.place([{ player: p.player, location, sequence }])) === null) cand.push({ player: p.player, location, sequence })
      }
      resp = cand.length ? Response.place(cand) : null
    } else if (p.kind === 'position') {
      resp = Response.position(0x1)
    } else if (p.kind === 'effectYn') {
      resp = Response.effectYn(true)
    } else if (p.kind === 'yesNo') {
      resp = Response.yesNo(true)
    }
    if (!resp) throw new Error(`自动推进遇到未处理的提示 ${p.kind}`)
    await ctrl.submit(resp)
  }
  if (!stop()) throw new Error('自动推进未达到目标')
}

describe('墓地发动的效果（真实引擎）', () => {
  it('愚蠢的埋葬把成长的鳞茎送去墓地后，闲置提示出现墓地可发动项，发动后可从墓地特殊召唤', async () => {
    const client = new InProcessDuelClient(env.host, { coreVersion: '11.0', cards: env.db.size, scripts: env.scripts.count })
    const ctrl = new DuelController({ client, db: env.db, dataVersion: 'test', autoDelayMs: 0 })
    await ctrl.start(makeConfig())
    try {
      // 发动愚蠢的埋葬
      const p0 = st().prompt
      expect(p0?.kind).toBe('idle')
      if (p0?.kind !== 'idle') throw new Error('expected idle')
      const fbIdx = p0.activates.findIndex((a) => a.code === FOOLISH_BURIAL)
      expect(fbIdx).toBeGreaterThanOrEqual(0)
      await ctrl.submit(Response.idle(SelectIdleCMDAction.SELECT_ACTIVATE, fbIdx))

      // 推进到把鳞茎送去墓地后回到我方闲置提示
      await autoAdvance(ctrl, [GLOW_UP_BULB], () => {
        const s = st().snapshot
        return st().prompt?.kind === 'idle' && Boolean(s?.players[0].grave.some((c) => c?.code === GLOW_UP_BULB))
      })

      const p1 = st().prompt
      if (p1?.kind !== 'idle') throw new Error('expected idle')
      const gyActs = p1.activates.filter((a) => a.location === OcgLocation.GRAVE && a.controller === 0)
      const bulbAct = gyActs.find((a) => a.code === GLOW_UP_BULB)
      expect(bulbAct, `墓地可发动项应包含成长的鳞茎：${JSON.stringify(p1.activates.map((a) => `${a.code}@${a.location}:${a.sequence} ${a.description}`))}`).toBeTruthy()
      expect(bulbAct!.description.length).toBeGreaterThan(0)

      // 点选墓地中的鳞茎发动（与界面：区域查看器 → 卡牌操作面板「发动」→ SELECT_ACTIVATE 一致）
      const idx = p1.activates.indexOf(bulbAct!)
      await ctrl.submit(Response.idle(SelectIdleCMDAction.SELECT_ACTIVATE, idx))

      // 推进到鳞茎出现在我方主要怪兽区
      await autoAdvance(ctrl, [GLOW_UP_BULB], () => {
        const s = st().snapshot
        return Boolean(s?.players[0].mzone.some((c) => c?.code === GLOW_UP_BULB))
      }, 60)
      const snap = st().snapshot
      const onField = snap?.players[0].mzone.find((c) => c?.code === GLOW_UP_BULB)
      expect(onField).toBeTruthy()
      expect(snap?.players[0].grave.some((c) => c?.code === GLOW_UP_BULB)).toBe(false)
    } finally {
      ctrl.dispose()
    }
  })
})
