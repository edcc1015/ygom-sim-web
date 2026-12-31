// 连锁动画队列：把引擎事件（chaining / chainSolving / chainDisabled / chainNegated / chainEnd）
// 转成界面可逐条播放的动画项（纯逻辑，可在 Node 单元测试中直接运行）。
import type { CardDatabase } from '../../cards/card-db'
import type { DuelEvent } from './types'

export type ChainFxKind = 'activate' | 'resolve' | 'negated' | 'disabled' | 'end'

export interface ChainFxLink {
  chainLink: number
  code: number
  controller: number
  location: number
  /** 已替换系统占位符的效果简述（可能为空） */
  description: string
  name: string
}

export interface ChainFxItem {
  id: number
  kind: ChainFxKind
  chainLink?: number
  code?: number
  cardName?: string
  desc?: string
  controller?: number
  /** 当前连锁堆叠快照（按 C1..Cn 顺序），用于右侧连锁列展示 */
  links: ChainFxLink[]
}

export interface ChainFxState {
  links: Map<number, ChainFxLink>
  seq: number
}

export function createChainFxState(): ChainFxState {
  return { links: new Map(), seq: 0 }
}

function cardNameOf(db: CardDatabase, code: number): string {
  if (!code) return '未知卡牌'
  try {
    return db.has(code) ? db.name(code) : `#${code}`
  } catch {
    return `#${code}`
  }
}

function describeOf(db: CardDatabase, rawDesc: unknown, code: number, location: number): string {
  let raw = 0n
  try {
    raw = BigInt(String(rawDesc ?? '0'))
  } catch {
    raw = 0n
  }
  if (raw <= 0n) return ''
  try {
    return db.describeNumber(raw, 'zh-CN', { cardCode: code, location })
  } catch {
    return ''
  }
}

/** 消费一批引擎事件，产出需要播放的连锁动画项（会更新 state 中维护的当前连锁堆叠） */
export function chainFxFromEvents(state: ChainFxState, events: readonly DuelEvent[], db: CardDatabase): ChainFxItem[] {
  const out: ChainFxItem[] = []
  const snapshot = (): ChainFxLink[] => [...state.links.values()].sort((a, b) => a.chainLink - b.chainLink)
  for (const ev of events) {
    const d = ev.data as Record<string, unknown>
    switch (ev.type) {
      case 'chaining': {
        const code = Number(d.code) || 0
        const location = Number(d.location) || 0
        const chainLink = Number(d.chainSize) || state.links.size + 1
        if (chainLink === 1) {
          // 新的一轮连锁：清掉上一轮可能残留的链接
          for (const k of [...state.links.keys()]) if (k > 1) state.links.delete(k)
        }
        const link: ChainFxLink = {
          chainLink,
          code,
          controller: Number(d.controller) || 0,
          location,
          description: describeOf(db, d.description, code, location),
          name: cardNameOf(db, code),
        }
        state.links.set(chainLink, link)
        out.push({
          id: ++state.seq, kind: 'activate', chainLink,
          code: link.code, cardName: link.name, desc: link.description, controller: link.controller,
          links: snapshot(),
        })
        break
      }
      case 'chainSolving': {
        const chainLink = Number(d.chainSize) || 0
        const link = state.links.get(chainLink)
        if (!link) break
        out.push({
          id: ++state.seq, kind: 'resolve', chainLink,
          code: link.code, cardName: link.name, desc: link.description, controller: link.controller,
          links: snapshot(),
        })
        break
      }
      case 'chainDisabled':
      case 'chainNegated': {
        const chainLink = Number(d.chainSize) || 0
        const link = state.links.get(chainLink)
        out.push({
          id: ++state.seq, kind: ev.type === 'chainNegated' ? 'negated' : 'disabled', chainLink,
          code: link?.code, cardName: link?.name, desc: link?.description, controller: link?.controller,
          links: snapshot(),
        })
        break
      }
      case 'chainEnd': {
        out.push({ id: ++state.seq, kind: 'end', links: snapshot() })
        state.links.clear()
        break
      }
      default:
        break
    }
  }
  return out
}
