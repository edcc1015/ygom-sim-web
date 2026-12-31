// 系统提示占位符替换（[%ls] / %d）与「诱発类效果」确认框文案（真实引擎）。
import { beforeEach, describe, expect, it } from 'vitest'
import { getNodeEnv, fillDeck, type NodeEnv } from '../helpers/node-env'
import { InProcessDuelClient } from '../../src/duel/worker/in-process-client'
import { DuelController } from '../../src/duel/controller/duel-controller'
import { defaultPracticeConfig } from '../../src/duel/controller/practice-config'
import { Response, SelectIdleCMDAction } from '../../src/duel/protocol/encoder'
import { useDuelStore } from '../../src/duel/state/store'

const SKULL = 24088928 // 混沌之魔王-骸骨恶魔：被送去墓地时诱发，选发效果
const CARD_DESTRUCTION = 72892473 // 手札抹杀
const RITUAL = 33599853 // 光与暗的仪式（供骸骨恶魔的检索/加入手牌效果作为对象）
const RITUAL_MONSTER = 70405001 // 光与暗之战士 混沌战士（仪式怪兽）
const GIANT = 13039848

let env: NodeEnv
beforeEach(async () => { env = await getNodeEnv() })
const st = () => useDuelStore.getState()

describe('系统提示占位符替换（[%ls] / %d）', () => {
  it('CardDatabase.describeNumber：按系统字符串编号替换场所与卡名，不残留 [%ls]', async () => {
    expect(env.db.describeNumber(221n, 'zh-CN', { cardCode: SKULL, location: 0x10 })).toBe('是否在墓地发动「混沌之魔王-骸骨恶魔」的诱发类效果？')
    expect(env.db.describeNumber(200n, 'zh-CN', { cardCode: SKULL, location: 0x10 })).toBe('是否在墓地发动「混沌之魔王-骸骨恶魔」的效果？')
    expect(env.db.describeNumber(95n, 'zh-CN', { cardCode: SKULL, location: 0x02 })).toBe('是否使用「混沌之魔王-骸骨恶魔」的效果？')
    expect(env.db.describeNumber(204n, 'zh-CN', { number: 2, cardName: '指示物' })).toBe('请取除2个指示物')
    // 无上下文兜底也不出现原始占位符
    const fallback = env.db.describeNumber(221n, 'zh-CN')
    expect(fallback).not.toContain('%ls')
    expect(fallback).not.toContain('[%')
    // 普通系统字符串不受影响
    expect(env.db.describeNumber(501n, 'zh-CN')).toBe('请选择要丢弃的手卡')
  })

  it('真实引擎：丢弃「混沌之魔王-骸骨恶魔」触发的是否发动提示为完整中文句子（含「墓地」与卡名）', async () => {
    const cfg = defaultPracticeConfig()
    const main = fillDeck([RITUAL, RITUAL_MONSTER, GIANT, 43096270, 69140098, 69247929], 40)
    cfg.deck0 = { name: 'A', main, extra: [] }
    cfg.deck1 = { name: 'B', main: [...main], extra: [] }
    cfg.seedInput = 'desc-format-seed'; cfg.opponentMode = 'passive'; cfg.seat = 0
    cfg.handSize = 2; cfg.customHand0 = [SKULL, CARD_DESTRUCTION]; cfg.fastMode = true
    const client = new InProcessDuelClient(env.host, { coreVersion: '11.0', cards: env.db.size, scripts: env.scripts.count })
    const ctrl = new DuelController({ client, db: env.db, dataVersion: 'test', autoDelayMs: 0 })
    await ctrl.start(cfg)
    try {
      let p = st().prompt
      expect(p?.kind).toBe('idle')
      if (p?.kind !== 'idle') throw new Error('expected idle')
      const idx = p.activates.findIndex((a) => a.code === CARD_DESTRUCTION)
      expect(idx).toBeGreaterThanOrEqual(0)
      await ctrl.submit(Response.idle(SelectIdleCMDAction.SELECT_ACTIVATE, idx))
      p = st().prompt
      expect(p?.kind).toBe('place')
      await ctrl.submit(Response.place([{ player: 0, location: 0x08, sequence: 0 }]))
      // 自动跳过空连锁后，骸骨恶魔的诱发效果确认
      p = st().prompt
      expect(p?.kind).toBe('effectYn')
      if (p?.kind !== 'effectYn') throw new Error('expected effectYn')
      expect(p.card.code).toBe(SKULL)
      expect(p.description).toBe('是否在墓地发动「混沌之魔王-骸骨恶魔」的诱发类效果？')
      expect(p.description).not.toContain('%ls')
      await ctrl.submit(Response.effectYn(false))
      expect(st().prompt?.kind).toBe('idle')
    } finally { ctrl.dispose() }
  })
})
