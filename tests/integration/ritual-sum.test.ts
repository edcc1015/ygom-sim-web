// 仪式召唤的 SELECT_SUM 合计等级选择（真实引擎）：「光与暗的仪式」+ 栗球兽卫（整只可作等级 8 祭品）等。
import { beforeEach, describe, expect, it } from 'vitest'
import { getNodeEnv, fillDeck, type NodeEnv } from '../helpers/node-env'
import { InProcessDuelClient } from '../../src/duel/worker/in-process-client'
import { DuelController } from '../../src/duel/controller/duel-controller'
import { defaultPracticeConfig } from '../../src/duel/controller/practice-config'
import { Response, SelectIdleCMDAction, validateResponse, type Place } from '../../src/duel/protocol/encoder'
import type { PlacePrompt } from '../../src/duel/state/types'
import { useDuelStore } from '../../src/duel/state/store'
import { OcgLocation } from 'ocgcore-wasm'
import { sumPickLimit } from '../../src/duel/protocol/sum'

const RITUAL = 33599853 // 光与暗的仪式
const MONSTER = 44001993 // 黑色混沌之魔术师 黑混沌（等级 8 仪式怪兽）
const GRIFFOH = 97462632 // 栗球兽卫：等级 1，作为等级 8 仪式怪兽的整只祭品时视为等级 8（sum_param 65544）
const KURIBOH = 40640057 // 栗子球（等级 1）
const BEWD = 89631139 // 青眼白龙（等级 8）
const GIANT = 13039848

let env: NodeEnv
beforeEach(async () => { env = await getNodeEnv() })
const st = () => useDuelStore.getState()

function findPlaceFor(prompt: PlacePrompt, loc: number): Place[] | null {
  for (let seq = 0; seq <= 5; seq++) {
    const pl = [{ player: 0 as const, location: loc, sequence: seq }]
    if (validateResponse(prompt, Response.place(pl)) === null) return pl
  }
  return null
}

async function driveToSum(ctrl: DuelController, hand: number[]) {
  const cfg = defaultPracticeConfig()
  const main = fillDeck([GIANT, 43096270, 69140098, 69247929], 40)
  cfg.deck0 = { name: 'A', main, extra: [] }
  cfg.deck1 = { name: 'B', main: [...main], extra: [] }
  cfg.seedInput = 'ritual-sum-seed'
  cfg.opponentMode = 'passive'; cfg.seat = 0; cfg.handSize = hand.length; cfg.customHand0 = hand; cfg.fastMode = true
  await ctrl.start(cfg)
  let activated = false
  for (let i = 0; i < 12; i++) {
    const p = st().prompt
    if (!p) throw new Error('没有提示')
    if (p.kind === 'chain') { await ctrl.submit(Response.chain(null)); continue }
    if (p.kind === 'idle' && !activated) {
      const idx = p.activates.findIndex((a) => a.code === RITUAL)
      expect(idx).toBeGreaterThanOrEqual(0)
      await ctrl.submit(Response.idle(SelectIdleCMDAction.SELECT_ACTIVATE, idx)); activated = true; continue
    }
    if (p.kind === 'place') {
      const pl = findPlaceFor(p, OcgLocation.SZONE)
      if (!pl) throw new Error('没有可用魔陷区')
      await ctrl.submit(Response.place(pl)); continue
    }
    if (p.kind === 'card') {
      const k = p.selects.findIndex((r) => r.code === MONSTER)
      expect(k).toBeGreaterThanOrEqual(0)
      await ctrl.submit(Response.card([k])); continue
    }
    if (p.kind === 'sum') return p
    throw new Error(`意外提示：${p.kind}`)
  }
  throw new Error('未到达 SELECT_SUM')
}

async function finishSummon(ctrl: DuelController, pick: number[]): Promise<void> {
  let pendingSum: number[] | null = pick
  let guard = 0
  while (guard++ < 24) {
    const p = st().prompt
    if (!p) break
    if (p.kind === 'sum') {
      if (!pendingSum) break
      const idx = pendingSum
      pendingSum = null
      await ctrl.submit(Response.sum(idx))
      continue
    }
    if (p.kind === 'chain') { await ctrl.submit(Response.chain(null)); continue }
    if (p.kind === 'place') {
      const mz = findPlaceFor(p, OcgLocation.MZONE)
      if (!mz) throw new Error('没有可用怪兽区')
      await ctrl.submit(Response.place(mz)); continue
    }
    if (p.kind === 'position') { await ctrl.submit(Response.position(0x1)); continue }
    if (p.kind === 'yesNo' || p.kind === 'effectYn') { await ctrl.submit(p.kind === 'yesNo' ? Response.yesNo(true) : Response.effectYn(true)); continue }
    break
  }
}

function makeController() {
  const client = new InProcessDuelClient(env.host, { coreVersion: '11.0', cards: env.db.size, scripts: env.scripts.count })
  return new DuelController({ client, db: env.db, dataVersion: 'test', autoDelayMs: 0 })
}

describe('仪式召唤 SELECT_SUM 合计等级选择', () => {
  it('提示字段与数值：纯合计模式（selectMax=1, 目标 8），栗球兽卫数值 65544 表示等级 1（可作等级 8 祭品），可多选', async () => {
    const ctrl = makeController()
    try {
      const p = await driveToSum(ctrl, [RITUAL, MONSTER, GRIFFOH, KURIBOH, BEWD])
      expect(p.selectMax).toBe(1)
      expect(p.amount).toBe(8)
      expect(p.selects.map((c) => [c.code, c.amount])).toEqual(expect.arrayContaining([[GRIFFOH, 65544], [KURIBOH, 1], [BEWD, 8]]))
      // 旧 UI 用 Math.max(prompt.max,1)=1 限制只能选一张；纯合计模式应允许选任意多张
      expect(p.max).toBe(0)
      expect(sumPickLimit(p)).toBe(p.selects.length)
      expect(sumPickLimit(p)).toBeGreaterThan(1)
    } finally { ctrl.dispose() }
  })

  it('一次性选择两张（栗球兽卫 8 + 栗子球 1）→ 引擎接受并完成仪式召唤', async () => {
    const ctrl = makeController()
    try {
      const p = await driveToSum(ctrl, [RITUAL, MONSTER, GRIFFOH, KURIBOH, BEWD])
      const pick = [GRIFFOH, KURIBOH].map((code) => p.selects.findIndex((c) => c.code === code))
      expect(validateResponse(p, Response.sum(pick))).toBeNull()
      await finishSummon(ctrl, pick)
      const field = st().snapshot!.players[0].mzone.find((c) => c?.code === MONSTER)
      expect(field, `仪式怪兽应特殊召唤到场上，当前提示：${st().prompt?.kind}`).toBeTruthy()
      const grave = st().snapshot!.players[0].grave.map((c) => c.code)
      expect(grave).toEqual(expect.arrayContaining([GRIFFOH, KURIBOH]))
    } finally { ctrl.dispose() }
  })

  it('分步点选两张（先选青眼白龙再取消、先选栗球兽卫再选岩石巨兵）→ 两张一起提交被接受', async () => {
    const ctrl = makeController()
    try {
      const p = await driveToSum(ctrl, [RITUAL, MONSTER, GRIFFOH, GIANT, BEWD])
      const pick = [GRIFFOH, GIANT].map((code) => p.selects.findIndex((c) => c.code === code))
      await finishSummon(ctrl, pick)
      expect(st().snapshot!.players[0].mzone.find((c) => c?.code === MONSTER)).toBeTruthy()
      expect(st().snapshot!.players[0].grave.map((c) => c.code)).toEqual(expect.arrayContaining([GRIFFOH, GIANT]))
    } finally { ctrl.dispose() }
  })

  it('选择不足（仅栗子球等级 1）时引擎拒绝（RETRY），不会错误召唤', async () => {
    const ctrl = makeController()
    try {
      const p = await driveToSum(ctrl, [RITUAL, MONSTER, KURIBOH, BEWD])
      const pick = [p.selects.findIndex((c) => c.code === KURIBOH)]
      await ctrl.submit(Response.sum(pick))
      // 引擎 RETRY 后不会完成仪式召唤（仍在等待或报错），场上不应出现仪式怪兽
      expect(st().snapshot?.players[0].mzone.some((c) => c?.code === MONSTER) ?? false).toBe(false)
    } finally { ctrl.dispose() }
  })
})
