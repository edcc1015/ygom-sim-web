// YDK 与卡组文本的导入/导出。
import type { CardDatabase } from '../cards/card-db'
import type { EngineCard } from '../cards/binary'
import { isExtraDeckMonster } from '../cards/constants'
import type { Deck } from './types'

export const MAX_YDK_BYTES = 1_000_000

type DeckSection = 'main' | 'extra' | 'side'

export interface ParsedDeckText {
  main: number[]
  extra: number[]
  side: number[]
  errors: string[]
  warnings: string[]
}

function utf8ByteLength(text: string): number {
  // UTF-8 字节数不会小于 UTF-16 码元数；先做廉价上界判断，避免为超大字符串分配编码缓冲区
  if (text.length > MAX_YDK_BYTES) return text.length
  return new TextEncoder().encode(text).length
}

function tooLargeError(bytes: number): string {
  return `输入内容过大（${bytes} 字节），上限为 ${MAX_YDK_BYTES} 字节`
}

function emptyResult(): ParsedDeckText {
  return { main: [], extra: [], side: [], errors: [], warnings: [] }
}

// ---------------------------------------------------------------------------
// YDK（#main / #extra / !side，每行一个卡牌 ID）
// ---------------------------------------------------------------------------

export function parseYdk(text: string, db: CardDatabase): ParsedDeckText {
  const result = emptyResult()
  const bytes = utf8ByteLength(text)
  if (bytes > MAX_YDK_BYTES) {
    result.errors.push(tooLargeError(bytes))
    return result
  }
  let section: DeckSection = 'main'
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1
    const raw = lines[i].replace(/\r+$/, '').trim()
    if (!raw) continue
    const lower = raw.toLowerCase()
    if (lower === '#main') { section = 'main'; continue }
    if (lower === '#extra') { section = 'extra'; continue }
    if (lower === '!side') { section = 'side'; continue }
    // #created by ...、#comment 以及其他 # 开头的注释行
    if (raw.startsWith('#')) continue
    if (raw.startsWith('!')) {
      result.warnings.push(`第 ${lineNo} 行：未知的分节标记 "${raw}"，已忽略`)
      continue
    }
    if (!/^\d+$/.test(raw)) {
      result.warnings.push(`第 ${lineNo} 行：无效的卡牌 ID "${raw}"，已跳过`)
      continue
    }
    const code = Number(raw)
    if (!Number.isSafeInteger(code) || code <= 0 || code > 0xffffffff) {
      result.warnings.push(`第 ${lineNo} 行：无效的卡牌 ID "${raw}"，已跳过`)
      continue
    }
    if (!db.has(code)) {
      result.warnings.push(`第 ${lineNo} 行：未知卡牌 ID ${code}，已跳过`)
      continue
    }
    result[section].push(code)
  }
  return result
}

export function exportYdk(deck: Pick<Deck, 'main' | 'extra' | 'side'>, db?: CardDatabase): string {
  void db
  const lines: string[] = ['#created by Card Training Simulator', '#main']
  for (const code of deck.main) lines.push(String(code))
  lines.push('#extra')
  for (const code of deck.extra) lines.push(String(code))
  lines.push('!side')
  for (const code of deck.side) lines.push(String(code))
  return lines.join('\n') + '\n'
}

// ---------------------------------------------------------------------------
// 卡组文本（每行「数量 卡名」或「数量 卡牌ID」）
// ---------------------------------------------------------------------------

/**
 * 同名候选卡的优先级：没有别名（alias === 0）的本体卡优先于异画/别名卡，
 * 这样「黑魔术师」会解析到 46986414 而不是编号更小的异画卡 36996508。
 */
function namePriority(card: EngineCard): number {
  return card.alias === 0 ? 0 : 1
}

function putName(map: Map<string, number>, name: string, code: number, priority: number, priorities: Map<number, number>): void {
  if (!name) return
  const existing = map.get(name)
  if (existing === undefined) {
    map.set(name, code)
    priorities.set(code, priority)
    return
  }
  if (existing !== code) {
    const prev = priorities.get(existing) ?? 1
    if (priority < prev) {
      map.set(name, code)
      priorities.set(code, priority)
    }
  }
}

function buildZhLookup(db: CardDatabase): Map<string, number> {
  const map = new Map<string, number>()
  const priorities = new Map<number, number>()
  for (const card of db.cards) {
    const name = db.name(card.code).trim().toLowerCase()
    if (!name || name.startsWith('#')) continue
    putName(map, name, card.code, namePriority(card), priorities)
  }
  return map
}

function buildEnLookup(db: CardDatabase): Map<string, number> {
  const map = new Map<string, number>()
  const priorities = new Map<number, number>()
  for (const card of db.cards) {
    const name = (db.text(card.code, 'en-US')?.name ?? '').trim().toLowerCase()
    if (!name) continue
    putName(map, name, card.code, namePriority(card), priorities)
  }
  return map
}

const SECTION_MARKERS: Record<string, DeckSection> = {
  '#main': 'main',
  '#主卡组': 'main',
  '#extra': 'extra',
  '#额外卡组': 'extra',
  '!side': 'side',
  '#side': 'side',
  '#副卡组': 'side',
}

export function parseDeckText(text: string, db: CardDatabase): ParsedDeckText {
  const result = emptyResult()
  const bytes = utf8ByteLength(text)
  if (bytes > MAX_YDK_BYTES) {
    result.errors.push(tooLargeError(bytes))
    return result
  }
  let zhLookup: Map<string, number> | null = null
  let enLookup: Map<string, number> | null = null
  const resolveByName = (rawName: string): number | undefined => {
    if (!zhLookup) {
      zhLookup = buildZhLookup(db)
      enLookup = buildEnLookup(db)
    }
    const key = rawName.trim().toLowerCase()
    if (!key) return undefined
    return zhLookup.get(key) ?? enLookup!.get(key)
  }

  let section: DeckSection | null = null
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1
    const raw = lines[i].replace(/\r+$/, '').trim()
    if (!raw) continue
    const marker = SECTION_MARKERS[raw.toLowerCase()]
    if (marker) { section = marker; continue }
    if (raw.startsWith('#') || raw.startsWith('//')) continue

    let m = /^[xX](\d+)\s+(.+)$/.exec(raw)
    if (!m) m = /^(\d+)[xX]\s+(.+)$/.exec(raw)
    if (!m) m = /^(\d+)\s+(.+)$/.exec(raw)
    if (!m) {
      result.warnings.push(`第 ${lineNo} 行：格式无效 "${raw}"，应为「数量 卡名」或「数量 卡牌ID」`)
      continue
    }
    const count = Number(m[1])
    const cardText = m[2].trim()
    if (!Number.isSafeInteger(count) || count <= 0) {
      result.warnings.push(`第 ${lineNo} 行：数量必须为正整数，已跳过`)
      continue
    }
    if (!cardText) {
      result.warnings.push(`第 ${lineNo} 行：缺少卡名或卡牌 ID`)
      continue
    }

    let code: number | undefined
    if (/^\d+$/.test(cardText)) {
      const id = Number(cardText)
      if (db.has(id)) code = id
      else {
        result.errors.push(`第 ${lineNo} 行：未知卡牌 ID ${cardText}`)
        continue
      }
    } else {
      code = resolveByName(cardText)
      if (code === undefined) {
        result.errors.push(`第 ${lineNo} 行：未知卡牌「${cardText}」`)
        continue
      }
    }

    const card = db.get(code)
    const target: DeckSection = section ?? (card && isExtraDeckMonster(card.type) ? 'extra' : 'main')
    for (let k = 0; k < count; k++) result[target].push(code)
  }
  return result
}

function isSafeExportName(name: string): boolean {
  if (!name) return false
  if (name !== name.trim()) return false
  if (/[\r\n]/.test(name)) return false
  if (/^[#/!\d]/.test(name)) return false
  // 避免被解析成 x3 卡名 / 3x 卡名 形式
  if (/^[xX]\d+\s/.test(name)) return false
  return true
}

function formatDeckSection(cards: readonly number[], db: CardDatabase, zhLookup: Map<string, number>): string[] {
  const order: number[] = []
  const counts = new Map<number, number>()
  for (const code of cards) {
    const n = counts.get(code)
    if (n === undefined) {
      order.push(code)
      counts.set(code, 1)
    } else {
      counts.set(code, n + 1)
    }
  }
  const lines: string[] = []
  for (const code of order) {
    const name = db.name(code)
    const safe = isSafeExportName(name) && zhLookup.get(name.trim().toLowerCase()) === code
    lines.push(`${counts.get(code)} ${safe ? name : String(code)}`)
  }
  return lines
}

export function exportDeckText(
  deck: Pick<Deck, 'main' | 'extra' | 'side'>,
  db: CardDatabase,
  opts?: { includeSide?: boolean },
): string {
  const zhLookup = buildZhLookup(db)
  const blocks: string[] = []
  blocks.push(['#主卡组', ...formatDeckSection(deck.main, db, zhLookup)].join('\n'))
  blocks.push(['#额外卡组', ...formatDeckSection(deck.extra, db, zhLookup)].join('\n'))
  if (opts?.includeSide !== false) {
    blocks.push(['#副卡组', ...formatDeckSection(deck.side, db, zhLookup)].join('\n'))
  }
  return blocks.join('\n\n') + '\n'
}
