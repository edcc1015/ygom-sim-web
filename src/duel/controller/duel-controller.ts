// 决斗控制器：编排引擎客户端、提示构建、被动对手自动响应、日志、历史记录与回退重放。
import { OcgMessageType, OcgProcessResult, type OcgResponse } from 'ocgcore-wasm'
import type { CardDatabase } from '../../cards/card-db'
import { isRequestMessage } from '../protocol/messages'
import { buildPrompt } from '../protocol/prompts'
import {
  Response, SelectBattleCMDAction, SelectIdleCMDAction, OcgResponseType, validateResponse,
} from '../protocol/encoder'
import { buildDuelInitConfig, opponentSeatOf, randomSeedString, validatePracticeConfig, type PracticeConfig, type TimingMode } from './practice-config'
import { passiveChoice, type CardNamePicker } from './passive-opponent'
import { formatEvents, type FormatOptions } from '../log/format'
import { useDuelStore, type HistoryPoint, type LogEntry } from '../state/store'
import { chainFxFromEvents, createChainFxState, type ChainFxState } from '../state/chain-fx'
import { useChainFxStore } from '../state/chain-fx-store'
import type { DuelPrompt, Seat } from '../state/types'
import type { DuelEngineClient } from './engine-client'
import type { DecisionPayload, EngineInitInfo, EngineProgress } from '../worker/protocol'
import type { DuelInitConfig, Diagnostic } from '../engine/host'
import { REPLAY_VERSION, deserializeResponse, serializeResponse, type RecordedResponse, type ReplayLog } from './replay'
import { PHASE_NAMES } from '../../cards/constants'
import { ingestRecordingEvents } from '../../recordings/recorder'

const PROMPT_LABELS: Record<string, string> = {
  idle: '主要阶段行动', battle: '战斗阶段行动', chain: '连锁响应', effectYn: '是否发动效果', yesNo: '是 / 否选择',
  option: '选择效果选项', card: '选择卡牌', unselectCard: '选择卡牌', place: '选择区域', disfield: '选择禁止区域',
  position: '选择表示形式', tribute: '选择解放', counter: '取除指示物', sum: '选择卡牌（合计）', sortCard: '排列卡牌顺序',
  sortChain: '排列连锁顺序', announceRace: '宣言种族', announceAttrib: '宣言属性', announceCard: '宣言卡名',
  announceNumber: '宣言数值', rps: '猜拳',
}

function cloneConfig(c: PracticeConfig): PracticeConfig {
  return JSON.parse(JSON.stringify(c)) as PracticeConfig
}

export interface DuelControllerOptions {
  client: DuelEngineClient
  db: CardDatabase
  dataVersion?: string
  engineVersion?: string
  /** 被动对手自动响应的界面停顿（毫秒）；0 表示立即处理 */
  autoDelayMs?: number
}

export class DuelController {
  readonly client: DuelEngineClient
  readonly db: CardDatabase
  private dataVersion: string
  private engineVersion: string
  private autoDelayMs: number
  private config: PracticeConfig | null = null
  private initInfo: EngineInitInfo | null = null
  private initPromise: Promise<EngineInitInfo> | null = null
  private responses: RecordedResponse[] = []
  private history: HistoryPoint[] = []
  private busy = false
  private pickCard: CardNamePicker
  private cardDataList: import('ocgcore-wasm').OcgCardData[] | null = null
  private chainFx: ChainFxState = createChainFxState()

  constructor(opts: DuelControllerOptions) {
    this.client = opts.client
    this.db = opts.db
    this.dataVersion = opts.dataVersion ?? 'unknown'
    this.engineVersion = opts.engineVersion ?? 'unknown'
    this.autoDelayMs = opts.autoDelayMs ?? 320
    this.pickCard = (opcodes) => {
      if (!this.cardDataList) {
        this.cardDataList = this.db.cards.filter((c) => !(c.type & 0x4000)).map((c) => ({
          code: c.code, alias: c.alias, setcodes: c.setcodes, type: c.type, level: c.level, attribute: c.attribute,
          race: c.race as never, attack: c.atk, defense: c.def, lscale: c.lscale, rscale: c.rscale, link_marker: c.linkMarker,
        }))
      }
      for (const c of this.cardDataList) {
        try {
          if (cardMatchesOpcodeSafe(c, opcodes)) return c.code
        } catch { /* ignore */ }
      }
      return null
    }
  }

  get currentConfig(): PracticeConfig | null {
    return this.config
  }

  /** 切换时点提示模式（AUTO / ON / OFF）。立即对之后的连锁时点生效，并同步到 store 中的配置。 */
  setTimingMode(mode: TimingMode): void {
    if (!this.config) return
    this.config = { ...this.config, timingMode: mode }
    const store = useDuelStore.getState()
    if (store.config) store.set({ config: { ...store.config, timingMode: mode } })
  }

  /** 当前时点提示模式 */
  getTimingMode(): TimingMode {
    return this.config?.timingMode ?? 'auto'
  }

  /** 初始化引擎（只执行一次） */
  async ensureInit(onProgress?: (p: EngineProgress) => void): Promise<EngineInitInfo> {
    if (this.initInfo) return this.initInfo
    if (!this.initPromise) {
      this.initPromise = this.client.init((p) => {
        useDuelStore.getState().set({ initProgress: p })
        onProgress?.(p)
      }).then((info) => {
        this.initInfo = info
        useDuelStore.getState().set({ initInfo: info })
        return info
      }).catch((e) => {
        this.initPromise = null
        throw e
      })
    }
    return this.initPromise
  }

  /** 以给定配置开始一场新的练习 */
  async start(config: PracticeConfig): Promise<void> {
    const store = useDuelStore.getState()
    const errors = validatePracticeConfig(config)
    if (errors.length) throw new Error(errors.join('；'))
    this.config = cloneConfig(config)
    this.responses = []
    this.history = []
    this.chainFx = createChainFxState()
    useChainFxStore.getState().clear()
    store.reset()
    store.set({ status: 'initializing', config: this.config, busy: true })
    try {
      const info = await this.ensureInit()
      this.engineVersion = info.coreVersion
      store.set({ status: 'running' })
      const initConfig = buildDuelInitConfig(this.config)
      this.appendLog([{ step: 0, text: '—— 决斗开始 ——', kind: 'system' }])
      let decision = await this.client.create(initConfig)
      // 首步亦可能属于被动对手
      await this.applyDecisionLoop(decision)
    } catch (e) {
      store.set({ status: 'error', error: e instanceof Error ? e.message : String(e), busy: false })
      throw e
    }
  }

  /** 用户提交当前提示的响应 */
  async submit(response: OcgResponse): Promise<void> {
    const store = useDuelStore.getState()
    if (this.busy) throw new Error('正在处理上一步操作，请稍候')
    const prompt = store.prompt
    if (!prompt || store.status !== 'running') throw new Error('当前没有需要响应的操作')
    const err = validateResponse(prompt, response)
    if (err) throw new Error(err)
    this.busy = true
    store.set({ busy: true, error: null })
    try {
      const rec = this.recordResponse(prompt, store.step, response, false)
      const lastHistory = this.history[this.history.length - 1]
      if (lastHistory) {
        lastHistory.responseLabel = rec.label
        this.syncHistory()
      }
      this.appendLog([{ step: store.step, text: `▸ ${this.playerName(prompt.player)}：${rec.label}`, kind: 'action' }])
      const decision = await this.respondWithRecovery(response)
      await this.applyDecisionLoop(decision)
    } catch (e) {
      store.set({ busy: false, error: e instanceof Error ? e.message : String(e) })
      throw e
    } finally {
      this.busy = false
      if (useDuelStore.getState().status !== 'error') useDuelStore.getState().set({ busy: false })
    }
  }

  /**
   * 提交响应；若移动端系统在后台回收了 Worker（导致引擎内决斗状态丢失，报「没有进行中的决斗」/「引擎尚未初始化」），
   * 则用相同配置与种子重建引擎，并按已记录的历史响应快速重放到当前提示后重试本次响应，用户无感继续。
   */
  private async respondWithRecovery(response: OcgResponse): Promise<DecisionPayload> {
    try {
      return await this.client.respond(response)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (!/没有进行中的决斗|引擎尚未初始化/.test(msg)) throw e
      if (!this.config) throw e
      const initConfig = buildDuelInitConfig(this.config, this.currentSeed())
      await this.client.destroy().catch(() => undefined)
      let decision = await this.client.create(initConfig)
      // 最后一条是本次待重试的响应，重放它之前的历史
      const prior = this.responses.slice(0, -1)
      for (let i = 0; i < prior.length; i++) {
        const rec = prior[i]
        this.assertMatches(decision, rec, i)
        decision = await this.client.respond(deserializeResponse(rec.response))
      }
      this.appendLog([{ step: decision.step, text: '后台引擎被系统回收，已自动重建并恢复当前对局。', kind: 'system' }])
      return await this.client.respond(response)
    }
  }

  /** 回退到第 index 个历史点（销毁并重建引擎后重放之前的全部响应） */
  async rewindTo(index: number): Promise<void> {
    const store = useDuelStore.getState()
    if (this.busy) throw new Error('正在处理操作，请稍候')
    if (!this.config) throw new Error('没有可回退的决斗')
    if (index < 0 || index >= this.history.length) throw new Error('无效的回退位置')
    const target = this.history[index]
    if (target.promptKind === 'end') throw new Error('不能回退到决斗结束之后')
    this.busy = true
    this.chainFx = createChainFxState()
    useChainFxStore.getState().clear()
    store.set({ busy: true, error: null, status: 'running' })
    try {
      const initConfig = buildDuelInitConfig(this.config, this.currentSeed())
      // 销毁旧引擎状态
      await this.client.destroy()
      let decision = await this.client.create(initConfig)
      for (let i = 0; i < target.responseIndex; i++) {
        const rec = this.responses[i]
        this.assertMatches(decision, rec, i)
        decision = await this.client.respond(deserializeResponse(rec.response))
      }
      // 校验到达目标提示
      const finalPrompt = decision.promptMessage ? buildPrompt(decision.promptMessage, decision.step, (d, ctx) => this.db.describeNumber(d, 'zh-CN', ctx)) : null
      if (!finalPrompt || finalPrompt.kind !== target.promptKind || finalPrompt.player !== target.player) {
        throw new Error(`重放不一致：期望 ${target.promptKind}（玩家 ${target.player + 1}），实际 ${finalPrompt?.kind ?? '无提示'}（玩家 ${(finalPrompt?.player ?? -1) + 1}）`)
      }
      // 截断历史与响应
      this.responses = this.responses.slice(0, target.responseIndex)
      this.history = this.history.slice(0, index + 1)
      this.history[index].responseLabel = undefined
      // 清理该位置之后的日志
      store.set({
        log: store.log.filter((l) => l.step <= decision.step && !(l.kind === 'action' && l.step === decision.step)),
        history: this.history.map((h) => ({ ...h })),
        currentIndex: this.history.length - 1,
      })
      this.applyDecision(decision, false)
      store.set({ busy: false })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      store.set({ status: 'error', error: msg, busy: false })
      throw e
    } finally {
      this.busy = false
    }
  }

  /** 重新开始：sameSeed=true 时保持相同种子重置；newSeed=true 时生成新随机种子 */
  async restart(opts: { newSeed?: boolean; clearCustomHands?: boolean } = {}): Promise<void> {
    if (!this.config) throw new Error('尚未开始练习')
    const cfg = cloneConfig(this.config)
    if (opts.newSeed) cfg.seedInput = randomSeedString()
    if (opts.clearCustomHands) {
      cfg.customHand0 = []
      cfg.customHand1 = []
    }
    // 若上一次未正常结束，先销毁
    try { await this.client.destroy() } catch { /* ignore */ }
    await this.start(cfg)
  }

  /** 快速结束当前对局（放弃练习） */
  async abort(): Promise<void> {
    const store = useDuelStore.getState()
    this.busy = true
    try {
      const stats = await this.client.destroy()
      this.appendLog([{ step: store.step, text: '■ 已结束本局练习', kind: 'system' }])
      store.set({ status: 'ended', busy: false, prompt: null, winner: null, engineStats: stats })
    } finally {
      this.busy = false
    }
  }

  /** 销毁引擎会话（离开决斗页面时调用） */
  async dispose(): Promise<void> {
    try {
      const stats = await this.client.destroy()
      useDuelStore.getState().set({ engineStats: stats })
    } catch { /* ignore */ }
  }

  /** 生成当前决斗的重放日志 */
  buildReplayLog(): ReplayLog | null {
    if (!this.config) return null
    return {
      version: REPLAY_VERSION,
      dataVersion: this.dataVersion,
      engineVersion: this.engineVersion,
      createdAt: Date.now(),
      config: cloneConfig(this.config),
      seedHex: this.currentSeed().map((v) => '0x' + BigInt.asUintN(64, v).toString(16)),
      responses: this.responses.map((r) => ({ ...r, response: { ...r.response } })),
    }
  }

  /** 用保存的重放日志重建决斗并快速重放全部响应（用于“重新练习此配置”） */
  async startFromReplayLog(log: ReplayLog, runAll: boolean): Promise<void> {
    const cfg = cloneConfig(log.config)
    const errors = validatePracticeConfig(cfg)
    if (errors.length) throw new Error(errors.join('；'))
    this.config = cfg
    this.responses = []
    this.history = []
    this.chainFx = createChainFxState()
    useChainFxStore.getState().clear()
    const store = useDuelStore.getState()
    store.reset()
    store.set({ status: 'initializing', config: cfg, busy: true })
    try {
      const info = await this.ensureInit()
      this.engineVersion = info.coreVersion
      store.set({ status: 'running' })
      const seed = log.seedHex.map((v) => BigInt(v)) as [bigint, bigint, bigint, bigint]
      let decision = await this.client.create(buildDuelInitConfig(cfg, seed))
      if (!runAll) {
        await this.applyDecisionLoop(decision)
        return
      }
      this.applyDecision(decision, true, true, false)
      for (let i = 0; i < log.responses.length; i++) {
        const rec = log.responses[i]
        this.assertMatches(decision, rec, this.responses.length)
        // 直接重放（不经过被动对手策略，保持原始输入）
        this.recordResponseRaw(rec)
        this.syncHistory()
        decision = await this.client.respond(deserializeResponse(rec.response))
        const prompt = this.applyDecision(decision, true, true, false)
        if (decision.status === OcgProcessResult.END || !prompt) break
      }
      store.set({ busy: false, status: decision.status === OcgProcessResult.END ? 'ended' : 'running' })
    } catch (e) {
      store.set({ status: 'error', error: e instanceof Error ? e.message : String(e), busy: false })
      throw e
    }
  }

  // ---------------- 内部实现 ----------------

  private currentSeed(): [bigint, bigint, bigint, bigint] {
    if (!this.config) throw new Error('尚未开始练习')
    return buildDuelInitConfig(this.config).seed
  }

  private assertMatches(decision: DecisionPayload, rec: RecordedResponse, index: number) {
    if (decision.status !== OcgProcessResult.WAITING || !decision.promptMessage) {
      throw new Error(`重放不一致：第 ${index + 1} 条响应时期望等待提示，实际决斗状态 ${decision.status}`)
    }
    const actualPlayer = (decision.promptMessage as { player?: number }).player ?? -1
    if (decision.promptMessage.type !== rec.messageType || actualPlayer !== rec.player) {
      throw new Error(
        `重放不一致：第 ${index + 1} 条响应期望消息 ${OcgMessageType[rec.messageType]}（玩家 ${rec.player + 1}），` +
        `实际为 ${OcgMessageType[decision.promptMessage.type]}（玩家 ${actualPlayer + 1}）。该场景无法可靠重放。`,
      )
    }
  }

  private formatOptions(): FormatOptions {
    const cfg = this.config!
    const opp = opponentSeatOf(cfg)
    const hide = !cfg.revealOpponentHand && cfg.opponentMode !== 'manual' ? opp : null
    return { playerLabel: (p) => this.playerName(p as Seat), hideDrawOf: hide }
  }

  private playerName(p: number): string {
    if (!this.config) return `玩家${p + 1}`
    return p === this.config.seat ? '我方' : '对方'
  }

  private appendLog(entries: Omit<LogEntry, 'id'>[]) {
    useDuelStore.getState().appendLogs(entries)
  }

  private resolvePrompt(decision: DecisionPayload): { prompt: DuelPrompt | null; hint: string } {
    const hints = decision.hintsRaw.map((h) => this.db.describeNumber(BigInt(h), 'zh-CN')).filter(Boolean)
    const hint = hints.length ? hints[hints.length - 1] : ''
    const describe = (d: bigint, ctx?: { cardCode?: number; location?: number; number?: number }) => this.db.describeNumber(d, 'zh-CN', ctx)
    if (!decision.promptMessage) return { prompt: null, hint }
    const prompt = buildPrompt(decision.promptMessage, decision.step, (d, ctx) => this.db.describeNumber(d, 'zh-CN', ctx))
    if (prompt && hint) prompt.hint = hint
    return { prompt, hint }
  }

  /**
   * 应用一次决策结果到界面状态（不处理自动对手）。
   * exposePrompt=false 时仅更新快照/日志/历史而不把本次提示暴露给界面（用于即将被自动处理的提示，避免界面闪烁）。
   */
  private applyDecision(decision: DecisionPayload, pushHistory = true, exposePrompt = true, animateFx = pushHistory): DuelPrompt | null {
    const store = useDuelStore.getState()
    const formatted = formatEvents(decision.events, this.db, this.formatOptions())
    if (formatted.length) {
      this.appendLog(formatted.map((f) => ({ step: f.step, text: f.text, kind: 'log' as const })))
    }
    // 若正在录制展开路线，把本次事件整理为路线节点（未录制时为空操作）
    if (decision.events.length) ingestRecordingEvents(decision.events)
    // 连锁动画：把 chaining / chainSolving / chainDisabled / chainNegated / chainEnd 事件排入动画队列
    if (animateFx && decision.events.length) {
      const cfg = this.config
      const allowAnim = !cfg || (cfg.animations !== false && !cfg.fastMode)
      if (allowAnim) {
        const fxItems = chainFxFromEvents(this.chainFx, decision.events, this.db)
        if (fxItems.length) useChainFxStore.getState().enqueue(fxItems)
      }
    }
    if (decision.diagnostics?.length) store.pushDiagnostics(decision.diagnostics)
    const { prompt, hint } = this.resolvePrompt(decision)
    const ended = decision.status === OcgProcessResult.END
    store.set({
      snapshot: decision.snapshot,
      prompt: ended || !exposePrompt ? null : prompt,
      promptHint: ended || !exposePrompt ? '' : hint,
      step: decision.step,
      retried: decision.retried,
      winner: decision.snapshot.winner,
      status: ended ? 'ended' : 'running',
      opponentAutoFailed: false,
      updatedAt: Date.now(),
    })
    if (pushHistory) {
      if (ended) this.pushEndHistory()
      else if (prompt) {
        const labels: Record<string, string> = {}
        void labels
        const turn = decision.snapshot.turn
        const phaseText = PHASE_NAMES[decision.snapshot.phase] ?? ''
        this.history.push({
          responseIndex: this.responses.length,
          step: decision.step,
          player: prompt.player,
          promptKind: prompt.kind,
          label: `${this.playerName(prompt.player)} · 第${turn}回合 ${phaseText} · ${PROMPT_LABELS[prompt.kind] ?? prompt.kind}`,
          turn,
          auto: false,
        })
        this.syncHistory()
      }
    }
    return prompt
  }

  private pushEndHistory() {
    if (this.history.length && this.history[this.history.length - 1].promptKind === 'end') return
    const store = useDuelStore.getState()
    this.history.push({
      responseIndex: this.responses.length,
      step: store.step,
      player: -1,
      promptKind: 'end',
      label: store.winner ? `决斗结束（${this.playerName(store.winner.player)}获胜）` : '决斗结束',
    })
    this.syncHistory()
  }

  private syncHistory() {
    useDuelStore.getState().set({ history: this.history.map((h) => ({ ...h })), currentIndex: this.history.length - 1 })
  }

  private recordResponse(prompt: DuelPrompt, step: number, response: OcgResponse, auto: boolean): RecordedResponse {
    const rec: RecordedResponse = {
      step,
      messageType: prompt.messageType,
      promptKind: prompt.kind,
      player: prompt.player,
      auto,
      label: this.describeResponse(prompt, response),
      response: serializeResponse(response),
    }
    this.responses.push(rec)
    return rec
  }

  private recordResponseRaw(rec: RecordedResponse) {
    this.responses.push({ ...rec, response: { ...rec.response } })
    const lastPoint = this.history[this.history.length - 1]
    if (lastPoint && lastPoint.promptKind !== 'end') lastPoint.auto = rec.auto
    if (rec.auto) {
      if (lastPoint && lastPoint.promptKind !== 'end') lastPoint.responseLabel = rec.label
      this.appendLog([{ step: rec.step, text: `▸ ${this.playerName(rec.player)}（自动）：${rec.label}`, kind: 'auto' }])
    } else if (lastPoint && lastPoint.promptKind !== 'end') {
      lastPoint.responseLabel = rec.label
      this.appendLog([{ step: rec.step, text: `▸ ${this.playerName(rec.player)}：${rec.label}`, kind: 'action' }])
    }
  }

  /** 处理一次决策并在需要时自动推进被动对手 / 自动跳过的时点，直到轮到用户或决斗结束 */
  private async applyDecisionLoop(decision: DecisionPayload): Promise<void> {
    const store = useDuelStore.getState()
    let current = decision
    let autoCount = 0
    for (;;) {
      const prompt = this.resolvePrompt(current).prompt
      const ended = current.status === OcgProcessResult.END || !prompt
      if (ended || !prompt) {
        this.applyDecision(current, true, true)
        store.set({ busy: false })
        return
      }
      const cfg = this.config!
      const timing: TimingMode = cfg.timingMode ?? 'auto'
      const isPassiveOpponentTurn = cfg.opponentMode === 'passive' && prompt.player === opponentSeatOf(cfg)
      const isChainPrompt = prompt.kind === 'chain'
      const isOptionalChain = isChainPrompt && !prompt.forced
      const isEmptyChainWindow = isOptionalChain && prompt.selects.length === 0
      // 时点提示策略（仅作用于不由被动对手策略处理的提示；强制连锁永不跳过）：
      //   ON  ：空连锁窗口也停下，由玩家确认「不发动（放弃连锁）」
      //   AUTO：空连锁窗口自动放弃；存在可发动选项时停下
      //   OFF ：所有非强制连锁窗口一律自动放弃（不询问速攻/诱发响应）
      const autoPassByTiming =
        !isPassiveOpponentTurn && (
          (isOptionalChain && timing === 'off') ||
          (isEmptyChainWindow && timing === 'auto')
        )
      if (!isPassiveOpponentTurn && !autoPassByTiming) {
        // 需要用户决策：暴露提示并结束自动循环
        this.applyDecision(current, true, true)
        store.set({ busy: false })
        return
      }
      // ---- 自动处理路径：先确定自动响应（无法自动处理时再暴露提示交给用户） ----
      if (++autoCount > 400) {
        this.applyDecision(current, true, true)
        store.set({ busy: false, opponentAutoFailed: true })
        return
      }
      let choice: { response: OcgResponse; note?: string } | null
      if (isPassiveOpponentTurn) {
        choice = passiveChoice(prompt, current.snapshot, this.pickCard)
      } else if (isEmptyChainWindow) {
        choice = { response: Response.chain(null), note: '无可用连锁，自动放弃' }
      } else {
        // OFF：自动放弃包含可发动选项的连锁时点
        const canAct = prompt.kind === 'chain' ? prompt.selects.map((c) => `「${this.db.name(c.code)}」`).join('、') : ''
        choice = { response: Response.chain(null), note: `时点 OFF：自动放弃连锁响应${canAct ? `（可发动：${canAct}）` : ''}` }
      }
      const err = choice ? validateResponse(prompt, choice.response) : '没有可用的自动响应'
      if (!choice || err) {
        // 无法自动处理：暴露提示，由用户代为选择
        this.applyDecision(current, true, true)
        if (choice && err) this.appendLog([{ step: current.step, text: `自动策略生成了非法响应（${err}），请手动选择。`, kind: 'error' }])
        else this.appendLog([{ step: current.step, text: isPassiveOpponentTurn ? '被动对手无法自动处理当前提示，请代为选择。' : '无法自动处理当前提示，请手动选择。', kind: 'system' }])
        store.set({ busy: false, opponentAutoFailed: true })
        return
      }
      // 记录该自动决策：快照/日志/历史更新，但不把提示暴露给界面（避免自动跳过的时点在界面上闪现）
      this.applyDecision(current, true, false)
      const rec = this.recordResponse(prompt, current.step, choice.response, true)
      const lastPoint = this.history[this.history.length - 1]
      lastPoint.auto = true
      lastPoint.responseLabel = rec.label + (choice.note ? `（${choice.note}）` : '')
      this.syncHistory()
      this.appendLog([{ step: current.step, text: `▸ ${this.playerName(prompt.player)}（自动）：${rec.label}${choice.note ? ` · ${choice.note}` : ''}`, kind: 'auto' }])
      const delay = cfg.fastMode ? 0 : this.autoDelayMs
      if (delay > 0) await sleep(delay)
      current = await this.client.respond(choice.response)
    }
  }

  private describeResponse(prompt: DuelPrompt, response: OcgResponse): string {
    const name = (r: { code: number }) => `「${this.db.name(r.code)}」`
    switch (prompt.kind) {
      case 'idle': {
        if (response.type !== OcgResponseType.SELECT_IDLECMD) return '（未知操作）'
        switch (response.action) {
          case SelectIdleCMDAction.SELECT_SUMMON: return `通常召唤 ${name(prompt.summons[response.index ?? 0])}`
          case SelectIdleCMDAction.SELECT_SPECIAL_SUMMON: return `特殊召唤 ${name(prompt.specialSummons[response.index ?? 0])}`
          case SelectIdleCMDAction.SELECT_POS_CHANGE: return `变更表示形式 ${name(prompt.posChanges[response.index ?? 0])}`
          case SelectIdleCMDAction.SELECT_MONSTER_SET: return `盖放怪兽 ${name(prompt.monsterSets[response.index ?? 0])}`
          case SelectIdleCMDAction.SELECT_SPELL_SET: return `盖放魔陷 ${name(prompt.spellSets[response.index ?? 0])}`
          case SelectIdleCMDAction.SELECT_ACTIVATE: {
            const a = prompt.activates[response.index ?? 0]
            return `发动 ${name(a)}${a?.description ? `（${a.description}）` : ''}`
          }
          case SelectIdleCMDAction.TO_BP: return '进入战斗阶段'
          case SelectIdleCMDAction.TO_EP: return '结束回合'
          case SelectIdleCMDAction.SHUFFLE: return '洗切手牌'
          default: return '（空闲操作）'
        }
      }
      case 'battle': {
        if (response.type !== OcgResponseType.SELECT_BATTLECMD) return '（未知操作）'
        switch (response.action) {
          case SelectBattleCMDAction.SELECT_CHAIN: {
            const a = prompt.chains[response.index ?? 0]
            return `发动 ${name(a)}${a?.description ? `（${a.description}）` : ''}`
          }
          case SelectBattleCMDAction.SELECT_BATTLE: return `攻击宣言 ${name(prompt.attacks[response.index ?? 0])}`
          case SelectBattleCMDAction.TO_M2: return '进入主要阶段 2'
          case SelectBattleCMDAction.TO_EP: return '结束回合'
          default: return '（战斗操作）'
        }
      }
      case 'chain': {
        if (response.type !== OcgResponseType.SELECT_CHAIN) return '（未知操作）'
        if (response.index === null) return '不发动连锁（放弃）'
        const c = prompt.selects[response.index]
        return `连锁 ${name(c)}${c?.description ? `（${c.description}）` : ''}`
      }
      case 'effectYn':
        return response.type === OcgResponseType.SELECT_EFFECTYN && response.yes ? `发动效果 ${name(prompt.card)}${prompt.description ? `（${prompt.description}）` : ''}` : '不发动'
      case 'yesNo':
        return response.type === OcgResponseType.SELECT_YESNO && response.yes ? '选择：是' : '选择：否'
      case 'option':
        return `选择选项：${prompt.options[(response as { index?: number }).index ?? 0] ?? ''}`
      case 'card': {
        if (response.type !== OcgResponseType.SELECT_CARD) return '选择卡牌'
        if (!response.indicies) return '取消选择'
        return `选择 ${response.indicies.map((i) => name(prompt.selects[i])).join('、')}`
      }
      case 'unselectCard': {
        if (response.type !== OcgResponseType.SELECT_UNSELECT_CARD) return '选择卡牌'
        if (response.index === null) return '完成 / 取消选择'
        const idx = response.index
        if (idx < prompt.selectCards.length) return `选择 ${name(prompt.selectCards[idx])}`
        return `取消选择 ${name(prompt.unselectCards[idx - prompt.selectCards.length])}`
      }
      case 'place':
      case 'disfield': {
        if (response.type !== OcgResponseType.SELECT_PLACE && response.type !== OcgResponseType.SELECT_DISFIELD) return '选择区域'
        const locName = (l: number) => (l === 0x04 ? '怪兽区' : '魔陷区')
        return `选择区域：${(response.places as { player: number; location: number; sequence: number }[]).map((pl) => `${this.playerName(pl.player)}${locName(pl.location)}${pl.sequence + 1}`).join('、')}`
      }
      case 'position': {
        const pos = (response as { position?: number }).position ?? 0
        const t = pos === 1 ? '表侧攻击' : pos === 4 ? '表侧守备' : pos === 8 ? '里侧守备' : pos === 2 ? '里侧攻击' : '?'
        return `选择表示形式：${t}`
      }
      case 'tribute': {
        const idx = (response as { indicies?: number[] | null }).indicies
        if (!idx) return '取消解放'
        return `解放 ${idx.map((i) => name(prompt.selects[i])).join('、')}`
      }
      case 'counter':
        return `取除指示物：${(response as { counters?: number[] }).counters?.join('/') ?? ''}`
      case 'sum': {
        const idx = (response as { indicies?: number[] }).indicies ?? []
        return `选择 ${idx.map((i) => name(prompt.selects[i])).join('、')}`
      }
      case 'sortCard':
      case 'sortChain':
        return `排列顺序：${((response as { order?: number[] | null }).order ?? []).map((i) => (prompt.cards[i] ? name(prompt.cards[i]) : '?')).join(' → ')}`
      case 'announceRace':
        return '宣言种族'
      case 'announceAttrib':
        return '宣言属性'
      case 'announceCard': {
        const c = (response as { card?: number }).card ?? 0
        return `宣言卡名：${name({ code: c })}`
      }
      case 'announceNumber':
        return `宣言数值：${(response as { value?: number }).value}`
      case 'rps':
        return '猜拳'
      default:
        return '响应'
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// 动态引用以避免未使用告警；cardMatchesOpcode 从 ocgcore-wasm 导入
import { cardMatchesOpcode } from 'ocgcore-wasm'
function cardMatchesOpcodeSafe(card: import('ocgcore-wasm').OcgCardData, opcodes: bigint[]): boolean {
  return cardMatchesOpcode(card, opcodes as never)
}
