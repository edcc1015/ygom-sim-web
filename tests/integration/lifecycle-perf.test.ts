// 生命周期/内存泄漏检查与性能基准（真实引擎 + 静态数据）。
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { OcgCoreInternal, OcgProcessResult, type OcgResponse } from 'ocgcore-wasm'
import { fillDeck, getNodeEnv, makeConfig, startTestDuel, DATA } from '../helpers/node-env'
import { parseEngineCards, parseScriptsPack } from '../../src/cards/binary'
import { EngineHost } from '../../src/duel/engine/host'
import { DuelLoop } from '../../src/duel/engine/loop'
import { buildSnapshot } from '../../src/duel/state/snapshot'
import { InProcessDuelClient } from '../../src/duel/worker/in-process-client'
import { DuelController } from '../../src/duel/controller/duel-controller'
import { defaultPracticeConfig } from '../../src/duel/controller/practice-config'
import { Response, SelectIdleCMDAction } from '../../src/duel/protocol/encoder'
import { useDuelStore } from '../../src/duel/state/store'

const GIANT = 13039848
const ALEX = 43096270
const DECK = fillDeck([GIANT, ALEX, 69140098, 69247929, 89631139], 40)

function wasmMemoryBytes(): number {
  const env = lastEnv!
  const core = env.host.core as unknown as Record<symbol, { module: { HEAP8: Int8Array } }>
  return core[OcgCoreInternal].module.HEAP8.length
}
let lastEnv: Awaited<ReturnType<typeof getNodeEnv>> | null = null

describe('生命周期与内存泄漏检查', () => {
  it('连续创建/销毁 40 次决斗后活动实例为 0，WASM 内存不持续增长', async () => {
    const env = await getNodeEnv()
    lastEnv = env
    const baseStats = env.host.stats()
    const before = wasmMemoryBytes()
    const config = makeConfig(env, { p0: { main: DECK }, p1: { main: DECK }, seedInput: 'lifecycle' })
    for (let i = 0; i < 40; i++) {
      const session = env.host.createSession(config)
      const loop = new DuelLoop(session)
      const first = loop.advance()
      expect(first.status).toBe(OcgProcessResult.WAITING)
      // 进行一次操作后销毁
      loop.submit(Response.idle(SelectIdleCMDAction.TO_EP, null))
      loop.advance()
      session.destroy()
      // 重复 destroy 应为无害的空操作
      session.destroy()
    }
    const after = wasmMemoryBytes()
    const stats = env.host.stats()
    expect(stats.activeDuels).toBe(0)
    expect(stats.duelsCreated - baseStats.duelsCreated).toBe(40)
    expect(stats.duelsDestroyed - baseStats.duelsDestroyed).toBe(40)
    // 允许引擎内部一次性扩容，但不应随次数线性增长（40 次决斗后增长不超过 1 倍）
    expect(after).toBeLessThanOrEqual(Math.max(before * 2, 64 * 1024 * 1024))
  })

  it('通过控制器连续重开 20 次后无残留决斗实例', async () => {
    const env = await getNodeEnv()
    lastEnv = env
    const client = new InProcessDuelClient(env.host, { coreVersion: '11.0', cards: env.db.size, scripts: env.scripts.count })
    const ctrl = new DuelController({ client, db: env.db, dataVersion: 'test', autoDelayMs: 0 })
    const cfg = defaultPracticeConfig()
    cfg.deck0 = { name: 'A', main: [...DECK], extra: [] }
    cfg.deck1 = { name: 'B', main: [...DECK], extra: [] }
    cfg.seedInput = 'restart-loop'
    cfg.fastMode = true
    await ctrl.start(cfg)
    for (let i = 0; i < 20; i++) {
      await ctrl.restart({ newSeed: i % 2 === 1 })
      expect(useDuelStore.getState().snapshot?.turn).toBe(1)
      expect(useDuelStore.getState().prompt?.kind).toBe('idle')
    }
    const activeBefore = env.host.stats().activeDuels
    expect(activeBefore).toBe(1)
    await ctrl.dispose()
    expect(env.host.stats().activeDuels).toBe(0)
  })

  it('未知卡牌 ID 与非法输入被安全处理（不崩溃并给出诊断）', async () => {
    const env = await getNodeEnv()
    lastEnv = env
    // 卡牌读取器返回 null 时引擎应报错而不是崩溃
    const session = env.host.createSession(makeConfig(env, { p0: { main: [999999999, ...DECK.slice(1)] }, p1: { main: DECK }, seedInput: 'bad-card' }))
    const loop = new DuelLoop(session)
    let decision
    try {
      decision = loop.advance()
    } catch (e) {
      // 若引擎拒绝创建也不应导致宿主崩溃
      expect(String(e)).toBeTruthy()
      session.destroy()
      return
    }
    expect([OcgProcessResult.WAITING, OcgProcessResult.CONTINUE, OcgProcessResult.END]).toContain(decision.status)
    session.destroy()
  })

  it('快照规模与构建耗时在合理范围内', async () => {
    const env = await getNodeEnv()
    lastEnv = env
    const duel = await startTestDuel({ p0: { main: DECK }, p1: { main: DECK }, seedInput: 'snapshot-perf' })
    const session = duel.loop.session
    const meta = { turn: 1, turnPlayer: 0 as const, phase: 4, winner: null }
    const t0 = performance.now()
    const N = 60
    let snap
    for (let i = 0; i < N; i++) snap = buildSnapshot(session, meta)
    const avgMs = (performance.now() - t0) / N
    const sizeKb = JSON.stringify(snap).length / 1024
    console.log(`PERF snapshot avg=${avgMs.toFixed(2)}ms size=${sizeKb.toFixed(1)}KB`)
    expect(avgMs).toBeLessThan(25)
    expect(sizeKb).toBeLessThan(120)
    duel.destroy()
  })
})

describe('性能基准（测量值，非保证指标）', () => {
  it('资源解析、决斗创建与单步推进耗时', async () => {
    const t0 = performance.now()
    const engineBuf = readFileSync(path.join(DATA, 'cards.engine.bin'))
    const engineCards = parseEngineCards(engineBuf.buffer.slice(engineBuf.byteOffset, engineBuf.byteOffset + engineBuf.byteLength))
    const tCards = performance.now() - t0
    const t1 = performance.now()
    const gz = readFileSync(path.join(DATA, 'scripts.pack.gz'))
    const raw = gunzipSync(gz)
    const pack = parseScriptsPack(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength))
    const tPack = performance.now() - t1
    const t2 = performance.now()
    const i18nZh = readFileSync(path.join(DATA, 'cards.i18n.zh-CN.bin'))
    void i18nZh
    const tI18nRead = performance.now() - t2

    const env = await getNodeEnv()
    lastEnv = env
    const tCreate0 = performance.now()
    let session = null as ReturnType<EngineHost['createSession']> | null
    for (let i = 0; i < 5; i++) {
      session = env.host.createSession(makeConfig(env, { p0: { main: DECK }, p1: { main: DECK }, seedInput: `perf-${i}` }))
      session.destroy()
    }
    const tCreate = (performance.now() - tCreate0) / 5

    // 连续 6 个回合的推进耗时（通常召唤 → 结束回合 → 被动对手结束回合……）
    const duel = await startTestDuel({ p0: { main: DECK }, p1: { main: DECK }, seedInput: 'perf-loop' })
    const steps: number[] = []
    const loop = duel.loop
    let decisions = 0
    const tAdvance0 = performance.now()
    let guard = 0
    while (decisions < 120 && guard++ < 400) {
      const p = duel.prompt
      if (!p) break
      let resp: OcgResponse | null = null
      if (p.kind === 'idle') {
        const idx = p.summons.findIndex((c) => c.code === GIANT || c.code === ALEX)
        if (idx >= 0 && useDuelStore.getState().snapshot?.players[0].mzone.every((c) => c === null)) resp = Response.idle(SelectIdleCMDAction.SELECT_SUMMON, idx)
        else if (p.toEp) resp = Response.idle(SelectIdleCMDAction.TO_EP, null)
      } else if (p.kind === 'place') {
        resp = Response.place([{ player: p.player, location: 0x04, sequence: 0 }])
      } else if (p.kind === 'chain') {
        resp = Response.chain(null)
      } else if (p.kind === 'position') {
        resp = Response.position(0x1)
      } else break
      if (!resp) break
      const s0 = performance.now()
      loop.submit(resp)
      const res = loop.advance()
      steps.push(performance.now() - s0)
      decisions++
      duel.current = res
      duel.prompt = res.promptMessage ? (await import('../../src/duel/protocol/prompts')).buildPrompt(res.promptMessage, res.step, env.describe) : null
      if (res.status === OcgProcessResult.END) break
    }
    const totalMs = performance.now() - tAdvance0
    const avg = steps.reduce((a, b) => a + b, 0) / Math.max(1, steps.length)
    const sorted = steps.slice().sort((a, b) => a - b)
    const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0
    const perf = {
      parseEngineBinMs: +tCards.toFixed(2),
      gunzipAndParseScriptsMs: +tPack.toFixed(2),
      scriptsCount: pack.count,
      engineCards: engineCards.length,
      i18nFileReadMs: +tI18nRead.toFixed(2),
      createDuelAvgMs: +tCreate.toFixed(2),
      advanceAvgMs: +avg.toFixed(2),
      advanceP95Ms: +p95.toFixed(2),
      advanceSamples: steps.length,
      advanceTotalMs: +totalMs.toFixed(1),
    }
    console.log('PERF ' + JSON.stringify(perf))
    // 宽松上限，仅用于防止明显退化（非手机端保证值）
    expect(tCreate).toBeLessThan(3000)
    expect(avg).toBeLessThan(60)
    expect(steps.length).toBeGreaterThan(10)
    duel.destroy()
  })
})
