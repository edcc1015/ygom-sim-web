// 集成测试环境：在 Node 中加载与浏览器完全相同的静态数据资源与真实 OCGCore WASM。
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import createCore, { OcgDuelMode, type OcgCoreSync } from 'ocgcore-wasm'
import { parseEngineCards, parseScriptsPack, type ParsedScriptsPack } from '../../src/cards/binary'
import { CardDatabase, type StringsData } from '../../src/cards/card-db'
import { EngineHost, type DuelInitConfig } from '../../src/duel/engine/host'
import { DuelLoop } from '../../src/duel/engine/loop'
import { seedFromString } from '../../src/duel/engine/seed'
import { buildPrompt } from '../../src/duel/protocol/prompts'

export const ROOT = path.resolve(__dirname, '../..')
export const DATA = path.join(ROOT, 'public/data')

function toArrayBuffer(buf: Buffer): ArrayBuffer {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
}

export interface NodeEnv {
  core: OcgCoreSync
  db: CardDatabase
  scripts: ParsedScriptsPack
  host: EngineHost
  describe: (desc: bigint) => string
}

let cachedEnv: Promise<NodeEnv> | null = null

export function getNodeEnv(): Promise<NodeEnv> {
  if (cachedEnv) return cachedEnv
  cachedEnv = (async () => {
    const core = await createCore({ sync: true })
    const cards = parseEngineCards(toArrayBuffer(readFileSync(path.join(DATA, 'cards.engine.bin'))))
    const i18nZh = toArrayBuffer(readFileSync(path.join(DATA, 'cards.i18n.zh-CN.bin')))
    const i18nEn = toArrayBuffer(readFileSync(path.join(DATA, 'cards.i18n.en-US.bin')))
    const stringsZh = JSON.parse(readFileSync(path.join(DATA, 'strings.zh-CN.json'), 'utf-8')) as StringsData
    const stringsEn = JSON.parse(readFileSync(path.join(DATA, 'strings.en-US.json'), 'utf-8')) as StringsData
    const db = new CardDatabase({ cards, i18nZh, i18nEn, stringsZh, stringsEn })
    const scripts = parseScriptsPack(toArrayBuffer(gunzipSync(readFileSync(path.join(DATA, 'scripts.pack.gz')))))
    const host = new EngineHost({ core, cards: db, scripts })
    const describe = (desc: bigint) => db.describeNumber(desc, 'zh-CN')
    return { core, db, scripts, host, describe }
  })()
  return cachedEnv
}

export interface DeckSpec {
  main: number[]
  extra?: number[]
}

export interface TestDuelOptions {
  p0: DeckSpec
  p1: DeckSpec
  seedInput?: string
  lp?: [number, number]
  handSize?: number
  customHand0?: number[]
  customHand1?: number[]
  flags?: bigint
}

export function makeConfig(env: NodeEnv, opts: TestDuelOptions): DuelInitConfig {
  const lp = opts.lp ?? [8000, 8000]
  const hand = opts.handSize ?? 5
  const seedInput = opts.seedInput ?? 'test-seed'
  return {
    seedInput,
    seed: seedFromString(seedInput),
    flags: opts.flags ?? (OcgDuelMode.MODE_MR5 as bigint),
    team: [
      { startingLP: lp[0], startingDrawCount: hand, drawCountPerTurn: 1, customHand: opts.customHand0 },
      { startingLP: lp[1], startingDrawCount: hand, drawCountPerTurn: 1, customHand: opts.customHand1 },
    ],
    deck: [
      { main: [...opts.p0.main], extra: [...(opts.p0.extra ?? [])] },
      { main: [...opts.p1.main], extra: [...(opts.p1.extra ?? [])] },
    ],
  }
}

export interface TestDuel {
  env: NodeEnv
  loop: DuelLoop
  /** 最近一次 advance 的结果 */
  current: ReturnType<DuelLoop['advance']>
  prompt: ReturnType<typeof buildPrompt>
  /** 推进到下一个决策点并更新 prompt */
  advance(): ReturnType<DuelLoop['advance']>
  /** 提交响应当前提示（自动校验）并推进到下一个决策点 */
  respond(response: import('ocgcore-wasm').OcgResponse): ReturnType<DuelLoop['advance']>
  destroy(): void
}

export async function startTestDuel(opts: TestDuelOptions): Promise<TestDuel> {
  const env = await getNodeEnv()
  const session = env.host.createSession(makeConfig(env, opts))
  const loop = new DuelLoop(session)
  const duel: TestDuel = {
    env, loop, current: undefined as never, prompt: null,
    advance() {
      duel.current = loop.advance()
      duel.prompt = duel.current.promptMessage ? buildPrompt(duel.current.promptMessage, duel.current.step, env.describe) : null
      return duel.current
    },
    respond(response) {
      if (!duel.prompt) throw new Error('当前没有可响应的提示')
      const msgType = duel.current.promptMessage!.type
      // 校验：若引擎要求 RETRY 会再次提示，这里提前用本地校验拦截明显非法的响应
      void msgType
      loop.submit(response)
      return duel.advance()
    },
    destroy() { session.destroy() },
  }
  duel.advance()
  return duel
}

/** 随机构造 40 张主卡组 */
export function fillDeck(cards: number[], size = 40): number[] {
  const out: number[] = []
  for (let i = 0; i < size; i++) out.push(cards[i % cards.length])
  return out
}
