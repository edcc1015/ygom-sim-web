// 卡组对象（Deck）的纯函数操作：创建、重命名、增删卡、排序、统计。
import type { CardDatabase } from '../cards/card-db'
import { isSameCardName } from '../cards/card-db'
import type { Deck } from './types'

export type DeckSection = 'main' | 'extra' | 'side'
export type DeckSortKey = 'code' | 'name' | 'type' | 'level' | 'atk' | 'def'

export interface CardMutationOptions {
  /** 同名卡上限；默认 3，0 表示不限 */
  maxCopies?: number
}

export interface AddCardResult {
  deck: Deck
  added: boolean
  reason?: string
}

const SECTION_LABELS: Record<DeckSection, string> = {
  main: '主卡组',
  extra: '额外卡组',
  side: '副卡组',
}

function generateId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID()
    }
  } catch {
    // 非安全上下文等情况下回退到时间戳 + 随机数
  }
  return `deck-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function cloneDeck(deck: Deck): Deck {
  return {
    ...deck,
    main: [...deck.main],
    extra: [...deck.extra],
    side: [...deck.side],
  }
}

/** 生成严格大于当前 updatedAt 的时间戳，避免同一毫秒内的连续操作无法区分 */
function nextTimestamp(deck: Deck): number {
  return Math.max(Date.now(), deck.updatedAt + 1)
}

export function createDeck(partial?: Partial<Deck>): Deck {
  const now = Date.now()
  return {
    id: partial?.id ?? generateId(),
    name: partial?.name ?? '未命名卡组',
    coverCode: partial?.coverCode ?? 0,
    main: [...(partial?.main ?? [])],
    extra: [...(partial?.extra ?? [])],
    side: [...(partial?.side ?? [])],
    ...(partial?.legalityMode !== undefined ? { legalityMode: partial.legalityMode } : {}),
    ...(partial?.lflistId !== undefined ? { lflistId: partial.lflistId } : {}),
    createdAt: partial?.createdAt ?? now,
    updatedAt: partial?.updatedAt ?? now,
  }
}

export function renameDeck(deck: Deck, name: string): Deck {
  const next = cloneDeck(deck)
  const trimmed = name.trim()
  next.name = trimmed || deck.name
  next.updatedAt = nextTimestamp(deck)
  return next
}

export function duplicateDeck(deck: Deck, name?: string): Deck {
  const now = Date.now()
  return {
    ...cloneDeck(deck),
    id: generateId(),
    name: name ?? `${deck.name} (副本)`,
    createdAt: now,
    updatedAt: now,
  }
}

export function touchDeck(deck: Deck): Deck {
  return { ...cloneDeck(deck), updatedAt: nextTimestamp(deck) }
}

export function addCardToDeck(
  deck: Deck,
  code: number,
  section: DeckSection,
  db: CardDatabase,
  opts?: CardMutationOptions,
): AddCardResult {
  if (!db.has(code)) {
    return { deck, added: false, reason: `未知卡牌 ID ${code}` }
  }
  const maxCopies = opts?.maxCopies ?? 3
  if (maxCopies > 0) {
    const count = deck[section].filter((c) => isSameCardName(db, c, code)).length
    if (count >= maxCopies) {
      return {
        deck,
        added: false,
        reason: `${SECTION_LABELS[section]}中同名卡「${db.name(code)}」最多投入 ${maxCopies} 张`,
      }
    }
  }
  const next = cloneDeck(deck)
  next[section].push(code)
  if (next.coverCode === 0) next.coverCode = code
  next.updatedAt = nextTimestamp(deck)
  return { deck: next, added: true }
}

/** 从指定分节移除一张该卡（仅移除首个匹配项）；未找到时原样返回 */
export function removeCardFromDeck(deck: Deck, code: number, section: DeckSection): Deck {
  const idx = deck[section].indexOf(code)
  if (idx < 0) return deck
  const next = cloneDeck(deck)
  next[section].splice(idx, 1)
  next.updatedAt = nextTimestamp(deck)
  return next
}

/**
 * 将分节中该精确卡牌 ID 的所有副本替换为 count 张（保留首次出现位置）。
 * 受同名卡上限约束（默认 3，0 表示不限）：计算上限时会扣除分节中其他同名卡。
 */
export function setCardCountInDeck(
  deck: Deck,
  code: number,
  section: DeckSection,
  count: number,
  db: CardDatabase,
  opts?: CardMutationOptions,
): Deck {
  const desired = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0
  const cards = deck[section]
  let target = desired
  const maxCopies = opts?.maxCopies ?? 3
  if (target > 0 && maxCopies > 0) {
    const others = cards.filter((c) => c !== code && isSameCardName(db, c, code)).length
    target = Math.min(target, Math.max(0, maxCopies - others))
  }

  const firstIdx = cards.indexOf(code)
  let nextCards: number[]
  if (firstIdx >= 0) {
    nextCards = []
    for (let i = 0; i < cards.length; i++) {
      if (i === firstIdx) {
        for (let k = 0; k < target; k++) nextCards.push(code)
      } else if (cards[i] !== code) {
        nextCards.push(cards[i])
      }
    }
  } else if (target > 0) {
    nextCards = [...cards]
    for (let k = 0; k < target; k++) nextCards.push(code)
  } else {
    return deck
  }

  if (nextCards.length === cards.length && nextCards.every((c, i) => c === cards[i])) return deck
  const next = cloneDeck(deck)
  next[section] = nextCards
  next.updatedAt = nextTimestamp(deck)
  return next
}

/** 将一张该卡从 from 分节移动到 to 分节（追加到末尾）；找不到时原样返回 */
export function moveCardBetweenSections(
  deck: Deck,
  code: number,
  from: DeckSection,
  to: DeckSection,
): Deck {
  if (from === to) return deck
  const idx = deck[from].indexOf(code)
  if (idx < 0) return deck
  const next = cloneDeck(deck)
  next[from].splice(idx, 1)
  next[to].push(code)
  next.updatedAt = nextTimestamp(deck)
  return next
}

/** 稳定排序（保持相同键值的原相对顺序），返回新数组；未知卡牌按 0 / '#code' 处理 */
export function sortDeckSection(
  cards: readonly number[],
  db: CardDatabase,
  by: DeckSortKey,
): number[] {
  const keyOf = (code: number): number | string => {
    if (by === 'code') return code
    if (by === 'name') return db.name(code)
    const card = db.get(code)
    if (!card) return 0
    switch (by) {
      case 'type': return card.type
      case 'level': return card.level
      case 'atk': return card.atk
      case 'def': return card.def
    }
  }
  const keys = cards.map((code) => keyOf(code))
  const indices = cards.map((_, i) => i)
  indices.sort((a, b) => {
    const ka = keys[a]
    const kb = keys[b]
    let d: number
    if (typeof ka === 'string' && typeof kb === 'string') {
      d = ka.localeCompare(kb, 'zh-Hans-CN')
    } else {
      d = (ka as number) - (kb as number)
    }
    return d !== 0 ? d : a - b
  })
  return indices.map((i) => cards[i])
}

export function deckSummary(deck: Pick<Deck, 'main' | 'extra' | 'side'>): { main: number; extra: number; side: number } {
  return { main: deck.main.length, extra: deck.extra.length, side: deck.side.length }
}
