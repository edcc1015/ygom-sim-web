// 引擎宿主：管理同一个 ocgcore-wasm 实例上的多个决斗会话（同一时刻通常只有一个）。
// 所有方法均为同步（ocgcore-wasm sync 构建）。可在 Node（集成测试）与 Web Worker 中共用。
import type { OcgCoreSync, OcgDuelHandle, OcgMessage, OcgProcessResult, OcgResponse, OcgCardData } from 'ocgcore-wasm'
import { OcgCoreInternal, OcgLocation, OcgPosition } from 'ocgcore-wasm'
import { toOcgCardData, type EngineCard } from '../../cards/binary'
import { CardType } from '../../cards/constants'
import { createRng, shuffleWithRng, type DuelSeed } from './seed'

export interface CardSource {
  get(code: number): EngineCard | undefined
}
export interface ScriptSource {
  read(name: string): string | null
}

export interface TeamSetup {
  startingLP: number
  /** 期望的起手总张数 */
  startingDrawCount: number
  drawCountPerTurn: number
  /** 自定义起手：这些卡直接置入初始手牌，其余张数由引擎正常抽取 */
  customHand?: number[]
}

export interface DeckSetup {
  /** 主卡组，按「卡组顶 → 卡组底」排列 */
  main: number[]
  /** 额外卡组（顺序会被引擎洗切） */
  extra: number[]
}

export interface DuelInitConfig {
  seedInput: string
  seed: DuelSeed
  flags: bigint
  team: [TeamSetup, TeamSetup]
  /**
   * 每方牌堆：数组下标 0 为先攻方，1 为后攻方。
   * main 为「卡组顶 → 卡组底」的初始顺序；当 shuffleDecks 为 true（默认）时，
   * 宿主会用由 seedInput 派生的确定性 PRNG 在开局前洗切主卡组与额外卡组。
   */
  deck: [DeckSetup, DeckSetup]
  /** 是否在开局前洗切牌堆（默认 true；设为 false 时严格按 deck.main 顺序注入，用于特定测试） */
  shuffleDecks?: boolean
}

export type DiagnosticKind =
  | 'unknown-message'
  | 'message-parse-error'
  | 'missing-card'
  | 'missing-script'
  | 'core-error'
  | 'core-log'
  | 'script-load-failed'
  | 'retry'
  | 'lifecycle'

export interface Diagnostic {
  kind: DiagnosticKind
  severity: 'info' | 'warn' | 'error'
  message: string
  detail?: string
  step?: number
}

export interface ProcessOutcome {
  status: OcgProcessResult
  messages: OcgMessage[]
  diagnostics: Diagnostic[]
}

export interface HostStats {
  coresCreated: number
  duelsCreated: number
  duelsDestroyed: number
  activeDuels: number
}

export class EngineHost {
  readonly core: OcgCoreSync
  private cards: CardSource
  private scripts: ScriptSource
  private cardDataCache = new Map<number, OcgCardData | null>()
  private scriptCache = new Map<string, string | null>()
  private active = new Set<EngineSession>()
  private duelsCreated = 0
  private duelsDestroyed = 0
  /** 引擎错误回调（脚本错误等）的全局日志，最近 200 条 */
  readonly coreLogs: { type: number; text: string }[] = []

  constructor(options: { core: OcgCoreSync; cards: CardSource; scripts: ScriptSource }) {
    this.core = options.core
    this.cards = options.cards
    this.scripts = options.scripts
  }

  stats(): HostStats {
    return { coresCreated: 1, duelsCreated: this.duelsCreated, duelsDestroyed: this.duelsDestroyed, activeDuels: this.active.size }
  }

  /** 直接读取脚本（供会话内部/诊断使用） */
  readScript(name: string): string | null {
    if (this.scriptCache.has(name)) return this.scriptCache.get(name) ?? null
    let content: string | null = null
    try {
      content = this.scripts.read(name)
    } catch {
      content = null
    }
    this.scriptCache.set(name, content)
    return content
  }

  private readCard(code: number): OcgCardData | null {
    if (this.cardDataCache.has(code)) return this.cardDataCache.get(code) ?? null
    const card = this.cards.get(code)
    const data = card ? toOcgCardData(card) : null
    this.cardDataCache.set(code, data)
    return data
  }

  /** 通常怪兽 / 衍生物 / 纯 TOKEN 条目没有独立脚本属于正常情况（与 scripts/check-data.mjs 的判定一致） */
  private isScriptOptional(name: string): boolean {
    const m = /^c(\d+)\.lua$/.exec(name)
    if (!m) return false
    const card = this.cards.get(Number(m[1]))
    if (!card) return false
    const t = card.type
    if (t & CardType.TOKEN) return true
    if (!(t & CardType.MONSTER)) return false
    const special = t & (CardType.SPIRIT | CardType.UNION | CardType.GEMINI | CardType.FLIP | CardType.TOON | CardType.PENDULUM | CardType.EFFECT)
    return !special && (t & CardType.NORMAL) !== 0
  }

  createSession(config: DuelInitConfig): EngineSession {
    const pendingDiagnostics: Diagnostic[] = []
    const [t0, t1] = config.team
    const hand0 = t0.customHand ?? []
    const hand1 = t1.customHand ?? []
    if (hand0.length > t0.startingDrawCount || hand1.length > t1.startingDrawCount) {
      pendingDiagnostics.push({
        kind: 'lifecycle', severity: 'warn',
        message: '自定义起手张数超过起手张数设置，超出部分已忽略',
      })
    }

    const handle = this.core.createDuel({
      flags: config.flags,
      seed: config.seed,
      team1: {
        startingLP: t0.startingLP,
        startingDrawCount: Math.max(0, t0.startingDrawCount - Math.min(hand0.length, t0.startingDrawCount)),
        drawCountPerTurn: t0.drawCountPerTurn,
      },
      team2: {
        startingLP: t1.startingLP,
        startingDrawCount: Math.max(0, t1.startingDrawCount - Math.min(hand1.length, t1.startingDrawCount)),
        drawCountPerTurn: t1.drawCountPerTurn,
      },
      cardReader: (code: number) => {
        const data = this.readCard(code)
        if (!data) {
          pendingDiagnostics.push({ kind: 'missing-card', severity: 'error', message: `引擎请求了数据库中不存在的卡牌 ID：${code}` })
        }
        return data
      },
      scriptReader: (name: string) => {
        const content = this.readScript(name)
        if (content == null && !this.isScriptOptional(name)) {
          pendingDiagnostics.push({ kind: 'missing-script', severity: 'warn', message: `引擎请求了不存在的效果脚本：${name}` })
        }
        return content
      },
      errorHandler: (type, text) => {
        this.coreLogs.push({ type, text })
        if (this.coreLogs.length > 200) this.coreLogs.shift()
        pendingDiagnostics.push({
          kind: type === 0 ? 'core-error' : 'core-log',
          severity: type === 0 ? 'error' : 'info',
          message: text,
        })
      },
    })
    if (!handle) {
      throw new Error('OCGCore 创建决斗失败（createDuel 返回 null）')
    }
    this.duelsCreated++

    // 宿主必须预加载基础脚本（Phase 0 已向引擎源码验证）
    for (const base of ['constant.lua', 'utility.lua']) {
      const content = this.readScript(base)
      if (content == null || !this.core.loadScript(handle, base, content)) {
        pendingDiagnostics.push({ kind: 'script-load-failed', severity: 'error', message: `基础脚本加载失败：${base}` })
      }
    }

    // 注入卡牌：自定义起手 → 手牌；主卡组按底→顶注入（sequence=0 将卡放到牌堆顶）；额外卡组
    for (let team = 0 as 0 | 1; team <= 1; team = (team + 1) as 0 | 1) {
      const custom = team === 0 ? hand0 : hand1
      const limit = Math.min(custom.length, config.team[team].startingDrawCount)
      for (let i = 0; i < limit; i++) {
        this.core.duelNewCard(handle, {
          team, duelist: 0, code: custom[i], controller: team,
          location: OcgLocation.HAND, sequence: 0, position: OcgPosition.FACEDOWN,
        })
      }
      const deck = config.deck[team]
      // 开局的卡组洗切由宿主完成：实测本版本 OCGCore 在 StartDuel 时不会自动洗切以 sequence=0 注入的牌堆
      // （Startup 处理器会先清除 shuffle 检查标志）。使用由用户种子派生的确定性 PRNG 洗牌，保证可复现。
      const mainOrder = config.shuffleDecks === false
        ? [...deck.main]
        : shuffleWithRng(deck.main, createRng(`${config.seedInput}:deck:${team}`))
      const extraOrder = config.shuffleDecks === false
        ? [...deck.extra]
        : shuffleWithRng(deck.extra, createRng(`${config.seedInput}:extra:${team}`))
      // sequence=0 将卡牌放到牌堆顶（list_main.back()），因此按「底 → 顶」逆序注入
      for (let i = mainOrder.length - 1; i >= 0; i--) {
        this.core.duelNewCard(handle, {
          team, duelist: 0, code: mainOrder[i], controller: team,
          location: OcgLocation.DECK, sequence: 0, position: OcgPosition.FACEDOWN_DEFENSE,
        })
      }
      for (let i = extraOrder.length - 1; i >= 0; i--) {
        this.core.duelNewCard(handle, {
          team, duelist: 0, code: extraOrder[i], controller: team,
          location: OcgLocation.EXTRA, sequence: 0, position: OcgPosition.FACEDOWN_DEFENSE,
        })
      }
    }
    this.core.startDuel(handle)

    const session = new EngineSession(this, handle, config, pendingDiagnostics)
    this.active.add(session)
    return session
  }

  /** @internal */
  _release(session: EngineSession) {
    if (!this.active.delete(session)) return
    this.core.destroyDuel(session.handle)
    this.duelsDestroyed++
  }
}

export class EngineSession {
  stepCount = 0
  readonly config: DuelInitConfig
  private _destroyed = false
  private carryDiagnostics: Diagnostic[]

  readonly handle: OcgDuelHandle
  private host: EngineHost

  constructor(host: EngineHost, handle: OcgDuelHandle, config: DuelInitConfig, initialDiagnostics: Diagnostic[] = []) {
    this.host = host
    this.handle = handle
    this.config = config
    this.carryDiagnostics = initialDiagnostics
  }

  get destroyed(): boolean {
    return this._destroyed
  }

  /** 执行一次 duelProcess 并取回本步消息（含解码诊断） */
  process(): ProcessOutcome {
    if (this._destroyed) throw new Error('决斗会话已销毁')
    this.stepCount++
    const status = this.host.core.duelProcess(this.handle)
    const diagnostics = this.carryDiagnostics
    this.carryDiagnostics = []

    // 捕获 ocgcore-wasm 解码器的 console.warn 诊断（未知消息、未完全读取等）
    const warnings: string[] = []
    const originalWarn = console.warn
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map((a) => String(a)).join(' '))
    }
    let messages: OcgMessage[]
    try {
      messages = this.host.core.duelGetMessage(this.handle)
    } finally {
      console.warn = originalWarn
    }
    for (const w of warnings) {
      diagnostics.push({ kind: w.includes('failed to parse') ? 'message-parse-error' : 'unknown-message', severity: 'warn', message: w, step: this.stepCount })
    }
    return { status, messages: messages.filter(Boolean), diagnostics }
  }

  respond(response: OcgResponse) {
    if (this._destroyed) throw new Error('决斗会话已销毁')
    this.host.core.duelSetResponse(this.handle, response)
  }

  queryLocation(controller: 0 | 1, location: number, flags: number) {
    if (this._destroyed) throw new Error('决斗会话已销毁')
    return this.host.core.duelQueryLocation(this.handle, { flags: flags as never, controller, location: location as never })
  }

  queryCard(controller: 0 | 1, location: number, sequence: number, flags: number, overlaySequence = 0) {
    if (this._destroyed) throw new Error('决斗会话已销毁')
    return this.host.core.duelQuery(this.handle, { flags: flags as never, controller, location: location as never, sequence, overlaySequence })
  }

  queryField() {
    if (this._destroyed) throw new Error('决斗会话已销毁')
    return this.host.core.duelQueryField(this.handle)
  }

  queryCount(team: 0 | 1, location: number): number {
    if (this._destroyed) throw new Error('决斗会话已销毁')
    return this.host.core.duelQueryCount(this.handle, team, location as never)
  }

  /**
   * 直接调用底层 WASM 导出读取查询缓冲区原始字节（由 protocol/query-codec.ts 自行解码）。
   * 原因：ocgcore-wasm 0.1.7 的 readQuery 解码器缺少 TYPE 分支且 COUNTERS 字节序有误。
   */
  private rawQueryInternal(which: 'card' | 'location', flags: number, controller: 0 | 1, location: number, sequence: number, overlaySequence: number): Uint8Array {
    if (this._destroyed) throw new Error('决斗会话已销毁')
    const handleAny = this.handle as unknown as Record<symbol, { handle: number }>
    const sym = Object.getOwnPropertySymbols(handleAny)[0]
    const rawHandle = handleAny[sym].handle
    const coreAny = this.host.core as unknown as Record<symbol, { module: Record<string, unknown> }>
    const m = coreAny[OcgCoreInternal].module as unknown as {
      stackSave(): number; stackRestore(p: number): void; stackAlloc(n: number): number; getValue(p: number, t: string): number
      HEAP8: Int8Array; HEAPU8: Uint8Array
      _ocgapiDuelQuery(h: number, lenPtr: number, qPtr: number): number
      _ocgapiDuelQueryLocation(h: number, lenPtr: number, qPtr: number): number
    }
    void handleAny
    void sym
    const stack = m.stackSave()
    try {
      const qPtr = m.stackAlloc(20)
      const lenPtr = m.stackAlloc(4)
      const view = new DataView(m.HEAP8.buffer, qPtr, 20)
      view.setUint32(0, flags >>> 0, true)
      view.setUint8(4, controller)
      view.setUint32(8, location >>> 0, true)
      view.setUint32(12, sequence >>> 0, true)
      view.setUint32(16, overlaySequence >>> 0, true)
      const fn = which === 'card' ? m._ocgapiDuelQuery : m._ocgapiDuelQueryLocation
      const ptr = fn(rawHandle, lenPtr, qPtr)
      const len = m.getValue(lenPtr, 'i32')
      if (!ptr || len <= 0) return new Uint8Array(0)
      return m.HEAPU8.slice(ptr, ptr + len)
    } finally {
      m.stackRestore(stack)
    }
  }

  /** 读取某玩家某区域全部卡牌的原始查询缓冲区 */
  rawQueryLocation(controller: 0 | 1, location: number, flags: number): Uint8Array {
    return this.rawQueryInternal('location', flags, controller, location, 0, 0)
  }

  /** 读取单张卡的原始查询缓冲区（overlaySequence 用于超量素材） */
  rawQueryCard(controller: 0 | 1, location: number, sequence: number, flags: number, overlaySequence = 0): Uint8Array {
    return this.rawQueryInternal('card', flags, controller, location, sequence, overlaySequence)
  }

  destroy() {
    if (this._destroyed) return
    this._destroyed = true
    this.host._release(this)
  }
}
