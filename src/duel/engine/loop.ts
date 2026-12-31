// DuelLoop：封装「推进引擎直到下一个决策点」的循环，Worker 与 Node 集成测试共用。
import { OcgProcessResult, type OcgMessage, type OcgResponse } from 'ocgcore-wasm'
import { isRequestMessage } from '../protocol/messages'
import { buildSnapshot } from '../state/snapshot'
import { reduceMessages } from '../state/events'
import type { Diagnostic, EngineSession } from './host'
import type { DuelEvent, DuelMeta, DuelSnapshot } from '../state/types'

export interface DecisionResult {
  status: OcgProcessResult
  /** 当前决策步编号（每次 submit 后递增，从 1 开始） */
  step: number
  /** 本批次引擎消息（按顺序） */
  messages: OcgMessage[]
  /** 由消息归约得到的事件（含请求消息之前的全部状态事件） */
  events: DuelEvent[]
  /** 请求前的提示描述编号（十进制字符串） */
  hintsRaw: string[]
  /** 触发本次决策的请求消息（WAITING 且已结束时为 null） */
  promptMessage: OcgMessage | null
  /** 决策点时的引擎权威快照 */
  snapshot: DuelSnapshot
  diagnostics: Diagnostic[]
  meta: DuelMeta
  /** 是否收到过 RETRY（引擎拒绝了上一响应） */
  retried: boolean
}

const MAX_CONTINUE_STEPS = 200000

export class DuelLoop {
  private meta: DuelMeta = { turn: 0, turnPlayer: 0, phase: 0, winner: null }
  private eventSeq = 0
  private step = 0
  private lastRetried = false
  private ended = false
  private lastSnapshot: DuelSnapshot | null = null

  readonly session: EngineSession

  constructor(session: EngineSession) {
    this.session = session
  }

  get currentMeta(): DuelMeta {
    return this.meta
  }

  /** 提交一个响应（不推进引擎） */
  submit(response: OcgResponse) {
    this.session.respond(response)
  }

  /** 推进引擎直到 WAITING 或 END；WAITING 时返回提示与快照 */
  advance(): DecisionResult {
    if (this.ended) throw new Error('决斗已结束，无法继续推进')
    this.step++
    const allMessages: OcgMessage[] = []
    const allEvents: DuelEvent[] = []
    const allHints: string[] = []
    const diagnostics: Diagnostic[] = []
    let status: OcgProcessResult = OcgProcessResult.CONTINUE
    let promptMessage: OcgMessage | null = null
    this.lastRetried = false

    let iterations = 0
    for (;;) {
      if (++iterations > MAX_CONTINUE_STEPS) {
        diagnostics.push({ kind: 'lifecycle', severity: 'error', message: '引擎连续返回 CONTINUE 次数过多，已中止推进', step: this.step })
        break
      }
      const out = this.session.process()
      status = out.status
      diagnostics.push(...out.diagnostics)
      allMessages.push(...out.messages)
      const red = reduceMessages(out.messages, this.eventSeq, this.step, this.meta)
      this.eventSeq += red.events.length
      this.meta = red.meta
      allEvents.push(...red.events)
      allHints.push(...red.hintsRaw)
      for (const n of red.notices) {
        if (n.text) diagnostics.push({ kind: n.type === 3 ? 'retry' : 'core-log', severity: 'warn', message: n.text, step: this.step })
      }
      if (out.messages.some((m) => m.type === 3)) this.lastRetried = true
      if (status === OcgProcessResult.CONTINUE) continue
      break
    }

    // 引擎判定胜负后会持续发送 WIN 消息但不再清空处理器队列（等待客户端结束对局），
    // 因此一旦本批次收到 WIN 消息即按决斗结束处理。
    if (status === OcgProcessResult.WAITING && this.meta.winner) {
      status = OcgProcessResult.END
    }
    if (status === OcgProcessResult.END) {
      this.ended = true
    } else if (status === OcgProcessResult.WAITING) {
      // 最后一个请求类消息即本次需要响应的提示
      for (let i = allMessages.length - 1; i >= 0; i--) {
        if (isRequestMessage(allMessages[i].type)) {
          promptMessage = allMessages[i]
          break
        }
      }
      if (!promptMessage) {
        diagnostics.push({
          kind: 'message-parse-error', severity: 'error', step: this.step,
          message: `引擎进入 WAITING 但本批次未找到可识别的请求消息（共 ${allMessages.length} 条消息），无法继续。`,
        })
      }
    }

    let snapshot: DuelSnapshot
    try {
      snapshot = buildSnapshot(this.session, this.meta)
    } catch (e) {
      diagnostics.push({ kind: 'lifecycle', severity: 'error', message: `构建快照失败：${String(e)}`, step: this.step })
      throw e
    }
    // 攻击/战斗消息只含位置不含卡密：用当前或上一次快照按位置回填卡密（供日志与展开路线使用）
    const findCode = (loc: { controller?: number; location?: number; sequence?: number } | null | undefined): number => {
      if (!loc || loc.controller === undefined || loc.location === undefined || loc.sequence === undefined) return 0
      for (const snap of [snapshot, this.lastSnapshot]) {
        if (!snap) continue
        const p = snap.players[loc.controller]
        if (loc.location === 0x04 || loc.location === 0x100) {
          if (loc.location === 0x100 && p?.fzone) return p.fzone.code
          const inst = p?.mzone?.[loc.sequence]
          if (inst) return inst.code
          if (loc.sequence >= 5 && loc.sequence <= 6) {
            const em = snap.emzone[loc.sequence - 5]
            if (em && em.controller === loc.controller) return em.code
          }
        }
        if (loc.location === 0x08) {
          const inst = p?.szone?.[loc.sequence]
          if (inst) return inst.code
        }
      }
      return 0
    }
    type LocWithCode = { code?: number; controller?: number; location?: number; sequence?: number } | null
    for (const ev of allEvents) {
      if (ev.type === 'attack' || ev.type === 'battle') {
        const c = ev.data.card as LocWithCode
        const t = ev.data.target as LocWithCode
        if (c && !c.code) c.code = findCode(c)
        if (t && !t.code) t.code = findCode(t)
      }
    }
    this.lastSnapshot = snapshot
    return {
      status, step: this.step, messages: allMessages, events: allEvents, hintsRaw: allHints,
      promptMessage, snapshot, diagnostics, meta: this.meta, retried: this.lastRetried,
    }
  }

  /** 最近一次 advance 中是否有 RETRY */
  get retried(): boolean {
    return this.lastRetried
  }
}
