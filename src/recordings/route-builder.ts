// 决斗事件 → 展开路线节点（纯逻辑，可在 Node 单元测试中直接运行）。
// 将引擎事件流整理为人能看懂的高层操作：发动效果、通常/特殊/同调/融合/超量/连接/仪式/灵摆召唤、
// 盖放、送去墓地/丢弃/解放/除外/加入手牌/返回卡组、抽卡、攻击、战斗结算、伤害/回复/支付 LP、决斗结束。
import type { CardDatabase } from '../cards/card-db'
import { CardType, PHASE_NAMES, positionLabel } from '../cards/constants'
import type { DuelEvent } from '../duel/state/types'
import { reasonText, locationText } from '../duel/log/format'
import type { RouteCard, RouteNode, RouteNodeKind } from './types'

export interface RouteBuilderOptions {
  playerLabel?: (p: number) => string
  /** 该玩家抽卡不公开卡名（隐藏对手抽到的卡） */
  hideDrawOf?: number | null
}

const LOC_NAME: Record<number, string> = {
  0x01: '卡组', 0x02: '手牌', 0x04: '怪兽区', 0x08: '魔陷区', 0x10: '墓地', 0x20: '除外区', 0x40: '额外卡组', 0x100: '场地区',
}
function locName(loc: number): string { return LOC_NAME[loc & 0xff] ?? locationText(loc) }

const REASON_DRAW = 0x2000000
const REASON_DISCARD = 0x4000
const REASON_RELEASE = 0x2
const MATERIAL_MASK = 0x80000 | 0x40000 | 0x200000 | 0x10000000 | 0x100000 | 0x2 // 同调/融合/超量/连接/仪式/解放
// 不打断挂起素材的引擎噪声事件（阶段切换/连锁处理中间态等）
const NOISE_EVENTS = new Set([
  'phase', 'chained', 'chainSolving', 'chainSolved', 'chainEnd', 'chainNegated', 'chainDisabled',
  'summoned', 'cardTarget', 'cancelTarget', 'becomeTarget', 'cardSelected', 'randomSelected', 'hint',
  'shuffleDeck', 'shuffleHand', 'shuffleExtra', 'deckTop', 'start', 'retry', 'reloadField', 'missedEffect',
])
function sameCardCodes(a: { code: number }[], b: { code: number }[]): boolean {
  const x = a.map((c) => c.code).sort((p, q) => p - q).join(',')
  const y = b.map((c) => c.code).sort((p, q) => p - q).join(',')
  return x === y
}

export class RouteBuilder {
  private db: CardDatabase
  private opts: RouteBuilderOptions
  private nodes: RouteNode[] = []
  private pendingMats: { card: RouteCard; player: number; reason: number }[] = []
  private seq = 0
  private turn = 0

  constructor(db: CardDatabase, opts: RouteBuilderOptions = {}) {
    this.db = db
    this.opts = opts
  }

  getNodes(): RouteNode[] {
    return this.nodes
  }

  private label(p?: number): string {
    if (p === undefined || p === null) return ''
    return this.opts.playerLabel ? this.opts.playerLabel(p) : `玩家${p + 1}`
  }

  private card(code: number, fallbackName?: string): RouteCard {
    const name = code && this.db.has(code) ? this.db.name(code) : (fallbackName ?? (code ? `#${code}` : '未知卡牌'))
    return { code, name }
  }

  private push(partial: Omit<RouteNode, 'id' | 'turn'> & { turn?: string }): RouteNode {
    const node: RouteNode = {
      ...partial,
      id: `n${++this.seq}`,
      turn: partial.turn ?? (this.turn ? `第${this.turn}回合` : undefined),
    }
    this.nodes.push(node)
    return node
  }

  private takePendingMats(): RouteCard[] {
    if (!this.pendingMats.length) return []
    const seen = new Set<number>()
    const out: RouteCard[] = []
    for (const m of this.pendingMats) {
      if (m.card.code && seen.has(m.card.code)) continue
      seen.add(m.card.code)
      out.push(m.card)
    }
    this.pendingMats = []
    return out
  }

  private flushPendingMats(): void {
    if (!this.pendingMats.length) return
    const mats = this.pendingMats
    const cards = this.takePendingMats()
    const reason = mats[0].reason
    const title = reason & REASON_DISCARD ? '丢弃' : reason & REASON_RELEASE ? '解放' : '作为素材'
    this.push({
      kind: reason & REASON_RELEASE ? 'release' : 'toGrave',
      title,
      text: `${cards.map((c) => `「${c.name}」`).join('、')} 送去墓地`,
      player: mats[0].player,
      cards,
      dest: '墓地',
    })
  }

  /** 追加一批引擎事件并生成对应节点（自动合并同调/融合/超量/连接/仪式/解放召唤的素材） */
  ingest(events: DuelEvent[]): RouteNode[] {
    const before = this.nodes.length
    for (const ev of events) this.handle(ev)
    return this.nodes.slice(before)
  }

  /** 结束录制时调用：把仍挂起的素材/祭品送墓事件输出为节点 */
  finish(): RouteNode[] {
    this.flushPendingMats()
    return this.nodes
  }

  private handle(ev: DuelEvent): void {
    // 引擎可能把「素材送墓」与「召唤」拆在相邻两批事件里：素材挂起等待随后的召唤；
    // 若中间出现其他有意义的操作（发动效果/抽卡/回合切换等）则先把挂起素材输出，避免误附着到之后的召唤上。
    if (this.pendingMats.length && ev.type !== 'move' && ev.type !== 'summoning' && !NOISE_EVENTS.has(ev.type)) {
      this.flushPendingMats()
    }
    const d = ev.data
    switch (ev.type) {
      case 'turn': {
        this.turn = Number(d.turn) || this.turn
        return
      }
      case 'chaining': {
        const code = Number(d.code) || 0
        const ctrl = Number(d.controller)
        const loc = Number(d.location) || 0
        const chainSize = Number(d.chainSize) || 1
        const rawDesc = BigInt(String(d.description ?? '0'))
        const desc = rawDesc > 0n ? this.db.describeNumber(rawDesc, 'zh-CN', { cardCode: code, location: loc }) : ''
        const type = this.db.get(code)?.type ?? 0
        const isSpell = (type & CardType.SPELL) !== 0
        const isTrap = (type & CardType.TRAP) !== 0
        const title = isSpell ? '发动魔法' : isTrap ? '发动陷阱' : '发动效果'
        this.push({
          kind: 'activate',
          title,
          text: `${this.label(ctrl)} ${title}「${this.card(code).name}」${desc ? ` — ${desc}` : ''}${chainSize > 1 ? `（连锁 ${chainSize}）` : ''}`,
          player: ctrl,
          cards: [this.card(code)],
          chain: chainSize,
        })
        return
      }
      case 'summoning': {
        const code = Number(d.code) || 0
        const ctrl = Number(d.controller)
        const kindRaw = String(d.kind ?? 'normal')
        const pos = Number(d.position) || 0
        const type = this.db.get(code)?.type ?? 0
        let kind: RouteNodeKind = 'summon'
        let title = '通常召唤'
        if (kindRaw === 'flip') { kind = 'summon'; title = '反转召唤' }
        else if (kindRaw === 'special') {
          if (type & CardType.FUSION) { kind = 'fusion'; title = '融合召唤' }
          else if (type & CardType.SYNCHRO) { kind = 'synchro'; title = '同调召唤' }
          else if (type & CardType.XYZ) { kind = 'xyz'; title = '超量召唤' }
          else if (type & CardType.LINK) { kind = 'link'; title = '连接召唤' }
          else if (type & CardType.RITUAL) { kind = 'ritual'; title = '仪式召唤' }
          else if (type & CardType.PENDULUM) { kind = 'pendulum'; title = '灵摆召唤' }
          else { kind = 'special'; title = '特殊召唤' }
        }
        const mats = this.takePendingMats()
        const c = this.card(code)
        // 引擎偶尔重复派发同一只怪兽的召唤事件：连续相同卡牌/相同素材的召唤合并
        const prevNode = this.nodes[this.nodes.length - 1]
        if (prevNode && prevNode.kind === kind && prevNode.cards?.[0]?.code === code &&
            (mats.length === 0 || sameCardCodes(mats, prevNode.materials ?? []))) {
          return
        }
        this.push({
          kind, title,
          text: `${this.label(ctrl)} ${title}「${c.name}」（${positionLabel(pos)}）${mats.length ? ` · 素材：${mats.map((m) => `「${m.name}」`).join(' + ')}` : ''}`,
          player: ctrl,
          cards: [c],
          materials: mats.length ? mats : undefined,
        })
        return
      }
      case 'set': {
        const code = Number(d.code) || 0
        const ctrl = Number(d.controller)
        const loc = Number(d.location) || 0
        const cards = code ? [this.card(code)] : []
        this.push({
          kind: 'set', title: '盖放',
          text: `${this.label(ctrl)} 盖放${cards.length ? `「${cards[0].name}」` : ' 1 张卡'}（${locName(loc)}）`,
          player: ctrl, cards,
        })
        return
      }
      case 'posChange': {
        const code = Number(d.code) || 0
        const ctrl = Number(d.controller)
        const c = this.card(code)
        this.push({
          kind: 'posChange', title: '变更表示形式',
          text: `「${c.name}」 变为 ${positionLabel(Number(d.position) || 0)}`,
          player: ctrl, cards: [c],
        })
        return
      }
      case 'move': {
        const code = Number(d.card) || 0
        const from = d.from as { controller: number; location: number; sequence: number } | undefined
        const to = d.to as { controller: number; location: number; sequence: number } | undefined
        const reason = Number(d.reason) || 0
        if (!from || !to || !code) return
        if (from.location === 0x01 && to.location === 0x01) return
        if (reason & REASON_DRAW) return // 抽卡由 draw 事件单独记录
        if (from.location & 0x80) return // 超量素材取除等不单独记录
        if (to.location & 0x80) {
          // 卡牌变为超量素材（叠放）
          this.pendingMats.push({ card: this.card(code), player: to.controller, reason })
          return
        }
        // 素材/祭品（同调·融合·超量·连接·仪式·解放）先暂存，附加到随后的召唤节点
        if ((reason & MATERIAL_MASK) !== 0 && (to.location === 0x10 || to.location === 0x20)) {
          this.pendingMats.push({ card: this.card(code), player: to.controller, reason })
          return
        }
        // 召唤/盖放/放置到场上由 summoning/set 事件记录，避免重复
        if (to.location === 0x04 || to.location === 0x08 || to.location === 0x100) return
        if (this.pendingMats.length) this.flushPendingMats()
        const c = this.card(code)
        const fromN = locName(from.location)
        const why = reasonText(reason)
        const player = to.controller
        if (to.location === 0x10) {
          const title = reason & REASON_DISCARD ? '丢弃' : reason & REASON_RELEASE ? '解放' : '送去墓地'
          this.push({
            kind: reason & REASON_DISCARD ? 'discard' : reason & REASON_RELEASE ? 'release' : 'toGrave',
            title,
            text: `「${c.name}」从${fromN}${title === '丢弃' ? '丢弃' : `${title}`}${why ? `（${why}）` : ''}`,
            player, cards: [c], dest: '墓地',
          })
          return
        }
        if (to.location === 0x20) {
          this.push({
            kind: 'banish', title: '除外',
            text: `「${c.name}」从${fromN}除外${why ? `（${why}）` : ''}`,
            player, cards: [c], dest: '除外区',
          })
          return
        }
        if (to.location === 0x02) {
          if (from.location === 0x01 && this.opts.hideDrawOf === player) {
            this.push({ kind: 'toHand', title: '加入手牌', text: `${this.label(player)} 将 1 张卡加入手牌`, player, cards: [], dest: '手牌' })
            return
          }
          const title = from.location === 0x04 || from.location === 0x08 ? '返回手牌' : '加入手牌'
          this.push({
            kind: 'toHand', title,
            text: `「${c.name}」从${fromN}${title}${why && title === '加入手牌' ? `（${why}）` : ''}`,
            player, cards: [c], dest: '手牌',
          })
          return
        }
        if (to.location === 0x01 || to.location === 0x40) {
          const title = to.location === 0x40 ? '返回额外卡组' : '返回卡组'
          this.push({
            kind: 'toDeck', title,
            text: `「${c.name}」从${fromN}${title}${why ? `（${why}）` : ''}`,
            player, cards: [c], dest: to.location === 0x40 ? '额外卡组' : '卡组',
          })
          return
        }
        if (to.location === 0x80) return
        this.push({
          kind: 'move', title: '移动',
          text: `「${c.name}」从${fromN}移动到${locName(to.location)}${why ? `（${why}）` : ''}`,
          player, cards: [c], dest: locName(to.location),
        })
        return
      }
      case 'draw': {
        const player = Number(d.player)
        const cardsRaw = (d.cards as { code: number }[] | undefined) ?? []
        const hidden = this.opts.hideDrawOf === player
        const cards = hidden ? [] : cardsRaw.map((x) => this.card(Number(x.code) || 0))
        this.push({
          kind: 'draw', title: '抽卡',
          text: `${this.label(player)} 抽了 ${cardsRaw.length} 张卡${cards.length ? `：${cards.map((c) => `「${c.name}」`).join('、')}` : ''}`,
          player, cards,
        })
        return
      }
      case 'attack': {
        const cardRaw = d.card as { code?: number; controller?: number } | undefined
        const targetRaw = d.target as { code?: number; controller?: number } | null | undefined
        const code = Number(cardRaw?.code) || 0
        const targetCode = Number(targetRaw?.code) || 0
        const c = this.card(code)
        const t = targetCode ? this.card(targetCode) : null
        this.push({
          kind: 'attack', title: '攻击宣言',
          text: `${this.label(cardRaw?.controller)}「${c.name}」${t ? `攻击「${t.name}」` : '直接攻击'}`,
          player: cardRaw?.controller, cards: [c], targets: t ? [t] : undefined,
        })
        return
      }
      case 'battle': {
        const a = d.card as { code?: number; controller?: number; attack?: number; defense?: number; destroyed?: boolean } | undefined
        const b = d.target as { code?: number; controller?: number; attack?: number; defense?: number; destroyed?: boolean } | null | undefined
        const ac = this.card(Number(a?.code) || 0)
        const bc = b && Number(b.code) ? this.card(Number(b.code)) : null
        const notes: string[] = []
        if (b) {
          notes.push(`${this.label(a?.controller)}「${ac.name}」（${a?.attack}/${a?.defense}）对「${bc?.name}」（${b.attack}/${b.defense}）`)
          if (b.destroyed) notes.push(`「${bc?.name}」被战斗破坏`)
          if (a?.destroyed) notes.push(`「${ac.name}」被战斗破坏`)
        } else {
          notes.push(`「${ac.name}」的直接攻击结算`)
        }
        this.push({
          kind: 'battle', title: '战斗结算',
          text: notes.join('，'),
          player: a?.controller, cards: [ac], targets: bc ? [bc] : undefined,
        })
        return
      }
      case 'damage': {
        const player = Number(d.player)
        this.push({ kind: 'damage', title: '受到伤害', text: `${this.label(player)} 受到 ${Number(d.amount) || 0} 点伤害`, player, cards: [] })
        return
      }
      case 'recover': {
        const player = Number(d.player)
        this.push({ kind: 'recover', title: '回复生命', text: `${this.label(player)} 回复 ${Number(d.amount) || 0} 点生命值`, player, cards: [] })
        return
      }
      case 'payLpCost': {
        const player = Number(d.player)
        this.push({ kind: 'payLp', title: '支付生命', text: `${this.label(player)} 支付了 ${Number(d.amount) || 0} 点生命值`, player, cards: [] })
        return
      }
      case 'win': {
        const player = Number(d.player)
        this.push({
          kind: 'win', title: '决斗结束',
          text: `${this.label(player)} 获胜（${this.db.victoryText(Number(d.reason) || 0)}）`,
          player, cards: [],
        })
        return
      }
      case 'phase':
      case 'chained':
      case 'chainSolving':
      case 'chainSolved':
      case 'chainEnd':
      case 'chainNegated':
      case 'chainDisabled':
      case 'summoned':
      case 'cardTarget':
      case 'cancelTarget':
      case 'becomeTarget':
      case 'cardSelected':
      case 'randomSelected':
      case 'hint':
      case 'shuffleDeck':
      case 'shuffleHand':
      case 'shuffleExtra':
      case 'deckTop':
      case 'start':
      case 'retry':
      case 'reloadField':
      case 'missedEffect':
        return
      default:
        void PHASE_NAMES
        return
    }
  }
}
