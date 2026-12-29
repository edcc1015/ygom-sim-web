// 禁限卡表加载与查询辅助。
import type { Lflist } from './types'

/** 单卡默认允许投入张数（未被禁限卡表列出的卡） */
export const DEFAULT_LIMIT = 3
/** 禁限卡表允许出现的最大限制值（0 禁止 / 1 限制 / 2 准限制 / 3 无限制） */
const MAX_LIMIT = 3

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function toRuleMap(raw: unknown): Record<number, number> {
  const rules: Record<number, number> = {}
  if (!isRecord(raw)) return rules
  for (const [key, value] of Object.entries(raw)) {
    if (!/^\d+$/.test(key)) continue
    const code = Number(key)
    if (!Number.isSafeInteger(code) || code <= 0 || code > 0xffffffff) continue
    if (typeof value !== 'number' || !Number.isFinite(value)) continue
    const limit = Math.trunc(value)
    if (limit < 0 || limit > MAX_LIMIT) continue
    rules[code] = limit
  }
  return rules
}

/**
 * 校验并加载 lflists.json 的内容。结构非法的条目会被跳过，规则中非法的键值会被忽略，
 * 不会抛出异常。
 */
export function loadLflists(json: unknown): Lflist[] {
  if (!Array.isArray(json)) return []
  const out: Lflist[] = []
  const seen = new Set<string>()
  for (const item of json) {
    if (!isRecord(item)) continue
    const id = typeof item.id === 'string' ? item.id.trim() : ''
    if (!id || seen.has(id)) continue
    if (!isRecord(item.rules)) continue
    const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : id
    const date = typeof item.date === 'string' ? item.date.trim() : ''
    seen.add(id)
    out.push({ id, name, date, rules: toRuleMap(item.rules) })
  }
  return out
}

/** 按 ID 查找禁限卡表，找不到返回 null */
export function getLflist(lists: readonly Lflist[], id: string | null | undefined): Lflist | null {
  if (!id) return null
  return lists.find((l) => l.id === id) ?? null
}

/** 某张卡在禁限卡表中的限制张数；未列出（或卡表为空）默认 3 张 */
export function limitOf(lflist: Lflist | null | undefined, code: number): number {
  const v = lflist?.rules[code]
  if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return v
  return DEFAULT_LIMIT
}

/** 禁限卡表的中文摘要，如「2026.10 OCG」 */
export function lflistSummary(lflist: Lflist | null | undefined): string {
  if (!lflist) return ''
  const parts = [lflist.date?.trim() ?? '', lflist.name?.trim() ?? ''].filter(Boolean)
  return parts.join(' ')
}
