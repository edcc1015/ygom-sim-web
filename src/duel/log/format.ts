// 决斗事件 → 中文日志文本。
import type { CardDatabase } from '../../cards/card-db'
import { DuelPhase, PHASE_NAMES, positionLabel } from '../../cards/constants'
import type { DuelEvent, Seat } from '../state/types'

const LOCATION_TEXT: Record<number, string> = {
  0x01: '主卡组', 0x02: '手牌', 0x04: '怪兽区', 0x08: '魔陷区', 0x10: '墓地', 0x20: '除外区',
  0x40: '额外卡组', 0x80: '超量素材', 0x100: '场地区', 0x200: '灵摆区',
}

export function locationText(loc: number): string {
  return LOCATION_TEXT[loc] ?? `区域(${loc})`
}

const REASONS: [number, string][] = [
  [0x1, '破坏'], [0x2, '解放'], [0x4, '暂时除外'], [0x8, '作为素材'], [0x10, '召唤'], [0x20, '战斗'],
  [0x40, '效果'], [0x80, '代价'], [0x100, '调整'], [0x200, '失去对象'], [0x400, '规则'], [0x800, '特殊召唤'],
  [0x1000, '召唤无效'], [0x2000, '反转'], [0x4000, '丢弃'], [0x8000, '战斗伤害'], [0x20000, '返回'],
  [0x40000, '融合'], [0x80000, '同调'], [0x100000, '仪式'], [0x200000, '超量'], [0x1000000, '代替'],
  [0x2000000, '抽卡'], [0x4000000, '转移'], [0x10000000, '连接'],
]

export function reasonText(reason: number): string {
  const parts = REASONS.filter(([bit]) => (reason & bit) !== 0).map(([, t]) => t)
  return parts.join('·')
}

export interface FormatOptions {
  /** 玩家显示名，默认「玩家1 / 玩家2」 */
  playerLabel?: (player: number) => string
  /** 该玩家的抽卡不显示具体卡名（隐藏信息） */
  hideDrawOf?: Seat | null
  /** 该玩家的检索/公开类信息是否隐藏 */
  hideHandOf?: Seat | null
}

interface LocData {
  controller: number
  location: number
  sequence: number
  position?: number
}

function cardName(db: CardDatabase, code: number): string {
  return code ? `「${db.name(code)}」` : '未知卡牌'
}

export function formatEvent(ev: DuelEvent, db: CardDatabase, opts: FormatOptions = {}): string | null {
  const label = opts.playerLabel ?? ((p: number) => `玩家${p + 1}`)
  const d = ev.data
  switch (ev.type) {
    case 'start': return '决斗开始'
    case 'turn': return `—— 第 ${d.turn} 回合 · ${label(d.player as number)} 的回合 ——`
    case 'phase': {
      const p = d.phase as number
      if (p === DuelPhase.BATTLE_STEP || p === DuelPhase.DAMAGE || p === DuelPhase.DAMAGE_CAL) return null
      return `【${PHASE_NAMES[p] ?? '阶段'}】`
    }
    case 'win': return `决斗结束：${label(d.player as number)} 获胜（${db.victoryText(d.reason as number)}）`
    case 'draw': {
      const cards = d.cards as { code: number }[]
      if (opts.hideDrawOf === d.player) return `${label(d.player as number)} 抽了 ${cards.length} 张卡`
      return `${label(d.player as number)} 抽了 ${cards.length} 张卡：${cards.map((c) => cardName(db, c.code)).join('、')}`
    }
    case 'move': {
      const from = d.from as LocData
      const to = d.to as LocData
      const verb = to.location === 0x10 ? '送去墓地' : to.location === 0x20 ? '除外' : to.location === 0x02 ? '加入手牌' : to.location === 0x01 || to.location === 0x40 ? '返回卡组' : `移动到${locationText(to.location)}`
      const why = reasonText((d.reason as number) ?? 0)
      const hidden = to.location === 0x01 || (to.location === 0x40 && !(to.position && (to.position & 0x5))) || (from.location === 0x01)
      const name = hidden ? '1 张卡' : cardName(db, d.card as number)
      const fromText = from.location === 0x01 ? '卡组' : locationText(from.location)
      const extra = to.location === 0x08 || to.location === 0x04 ? '' : ''
      void extra
      return `${label(to.controller as number)} 的${name}从${fromText}${verb}${why && (to.location === 0x10 || to.location === 0x20 || to.location === 0x01 || to.location === 0x40) ? `（${why}）` : ''}`
    }
    case 'summoning': {
      const kind = d.kind as string
      const verb = kind === 'normal' ? '召唤' : kind === 'special' ? '特殊召唤' : '反转召唤'
      return `${label(d.controller as number)} ${verb}了${cardName(db, d.code as number)}（${positionLabel(d.position as number)}）`
    }
    case 'summoned': return null
    case 'posChange':
      return `${cardName(db, d.code as number)} 表示形式变更为 ${positionLabel(d.position as number)}`
    case 'set': {
      const loc = d.location as number
      return `${label(d.controller as number)} 盖放了 1 张卡（${locationText(loc)}）`
    }
    case 'swap': return '双方场上的卡交换了控制权'
    case 'chaining': {
      const desc = db.describeNumber(BigInt((d.description as string) ?? '0'))
      const size = d.chainSize as number
      const who = label(d.controller as number)
      return `连锁 ${size}：${who} 发动${cardName(db, d.code as number)}${desc ? `（${desc}）` : ''}`
    }
    case 'chained': return null
    case 'chainSolving': return null
    case 'chainSolved': return `连锁 ${d.chainSize} 处理`
    case 'chainEnd': return '连锁处理完毕'
    case 'chainNegated': return `连锁 ${d.chainSize} 的发动被无效`
    case 'chainDisabled': return `连锁 ${d.chainSize} 的效果被无效`
    case 'damage': return `${label(d.player as number)} 受到 ${d.amount} 点伤害`
    case 'recover': return `${label(d.player as number)} 回复 ${d.amount} 点生命值`
    case 'payLpCost': return `${label(d.player as number)} 支付了 ${d.amount} 点生命值`
    case 'lpUpdate': return `${label(d.player as number)} 的生命值变为 ${d.lp}`
    case 'attack': {
      const card = d.card as LocData & { code: number }
      const target = d.target as (LocData & { code: number }) | null
      return `${cardName(db, card.code)} 攻击${target ? ` ${cardName(db, target.code)}` : '（直接攻击）'}`
    }
    case 'battle': {
      const a = d.card as LocData & { code: number; attack: number; defense: number; destroyed: boolean }
      const b = d.target as (LocData & { code: number; attack: number; defense: number; destroyed: boolean }) | null
      if (!b) return `${cardName(db, a.code)} 的直接攻击结算`
      return `战斗结算：${cardName(db, a.code)}（${a.attack}/${a.defense}）对 ${cardName(db, b.code)}（${b.attack}/${b.defense}）${b.destroyed ? `，${cardName(db, b.code)} 被战斗破坏` : ''}${a.destroyed ? `，${cardName(db, a.code)} 被战斗破坏` : ''}`
    }
    case 'attackDisabled': return '攻击被无效'
    case 'addCounter': return `${cardName(db, d.code as number)} 放置了 ${d.count} 个指示物` // 事件不含 code 时走默认
    case 'removeCounter': return `取除了 ${d.count} 个指示物`
    case 'confirmDeckTop':
    case 'confirmExtraTop': {
      const cards = d.cards as { code: number }[]
      return `确认了${d.player === 1 ? '对方' : '己方'}卡组顶的 ${cards.length} 张卡：${cards.map((c) => cardName(db, c.code)).join('、')}`
    }
    case 'confirmCards': {
      const cards = d.cards as (LocData & { code: number })[]
      const locName = cards.length ? locationText(cards[0].location) : '卡'
      return `确认了${label(d.player as number)}的${locName}中的 ${cards.length} 张卡：${cards.map((c) => cardName(db, c.code)).join('、')}`
    }
    case 'shuffleDeck': return `${label(d.player as number)} 洗切了卡组`
    case 'shuffleHand': return `${label(d.player as number)} 洗切了手牌`
    case 'shuffleExtra': return `${label(d.player as number)} 洗切了额外卡组`
    case 'shuffleSetCard': return '场上的里侧卡牌被洗切'
    case 'reverseDeck': return '卡组顺序被反转'
    case 'swapGraveDeck': return `${label(d.player as number)} 的墓地与卡组交换`
    case 'deckTop': return null
    case 'cardSelected': {
      const cards = d.cards as LocData[]
      return `选择了 ${cards.length} 张卡`
    }
    case 'randomSelected': return `${label(d.player as number)} 随机选择了 ${(d.cards as unknown[]).length} 张卡`
    case 'becomeTarget': return `卡牌成为效果对象`
    case 'cardTarget': return null
    case 'cancelTarget': return null
    case 'equip': return `${cardName(db, (d.card as { code: number }).code)} 装备给 ${cardName(db, (d.target as { code: number }).code)}`
    case 'tossCoin': return `${label(d.player as number)} 投掷硬币：${(d.results as boolean[]).map((r) => (r ? '正面' : '反面')).join('、')}`
    case 'tossDice': return `${label(d.player as number)} 投掷骰子：${(d.results as number[]).join('、')}`
    case 'rps': return `${label(d.player as number)} 进行猜拳`
    case 'handRes': return `猜拳结果：${(d.results as number[]).map((r) => (r === 1 ? '剪刀' : r === 2 ? '石头' : '布')).join(' vs ')}`
    case 'missedEffect': return `${cardName(db, d.code as number)} 的诱发效果错过时点`
    case 'fieldDisabled': return '场上部分区域变为不可用'
    case 'removeCards': return `卡牌被移除/回到卡组`
    case 'retry': return null
    case 'reloadField': return null
    case 'tagSwap': return null
    default: return null
  }
}

/** 批量格式化一批事件，跳过无文本事件 */
export function formatEvents(events: DuelEvent[], db: CardDatabase, opts?: FormatOptions): { seq: number; text: string; type: string; step: number }[] {
  const out: { seq: number; text: string; type: string; step: number }[] = []
  for (const ev of events) {
    const text = formatEvent(ev, db, opts)
    if (text) out.push({ seq: ev.seq, text, type: ev.type, step: ev.step })
  }
  return out
}
