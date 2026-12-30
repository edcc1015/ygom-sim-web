// YDKE 卡组码（ydke://）导入导出。
// 格式：ydke://<主卡组 base64>!<额外卡组 base64>!<副卡组 base64>!
// 每段 base64 解码后为若干小端序 uint32 卡牌 ID（每张 4 字节）。空段表示该分区为空。
import type { CardDatabase } from '../cards/card-db'
import type { ParsedDeckText } from './ydk'

export const YDKE_PREFIX = 'ydke://'
/** 卡组码文本长度上限（约可容纳数千张卡，用于限制不受信任输入） */
export const MAX_YDKE_CHARS = 100_000

const EMPTY: ParsedDeckText = { main: [], extra: [], side: [], errors: [], warnings: [] }

/** 判断文本是否为 YDKE 卡组码（忽略首尾空白，不区分前缀大小写） */
export function isYdkeCode(text: string): boolean {
  return /^ydke:\/\//i.test(text.trim())
}

function decodeBase64Flexible(part: string): Uint8Array | null {
  // 兼容标准 base64 与 URL 安全 base64（- _），忽略空白与结尾填充差异
  let s = part.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/')
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s)) return null
  const pad = s.length % 4
  if (pad === 1) return null
  if (pad > 0) s += '='.repeat(4 - pad)
  try {
    const bin = atob(s)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  } catch {
    return null
  }
}

function encodeBase64(bytes: Uint8Array): string {
  let bin = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(bin)
}

function decodeSection(bytes: Uint8Array, label: string, result: ParsedDeckText, db: CardDatabase) {
  if (bytes.length % 4 !== 0) {
    result.errors.push(`${label}数据长度（${bytes.length} 字节）不是 4 的倍数，YDKE 卡组码可能被截断或损坏`)
    return []
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const codes: number[] = []
  for (let off = 0; off < bytes.length; off += 4) {
    const code = view.getUint32(off, true)
    if (code === 0 || code >= 0x10000000) {
      result.warnings.push(`${label}：无效的卡牌 ID ${code}，已跳过`)
      continue
    }
    if (!db.has(code)) {
      result.warnings.push(`${label}：未知卡牌 ID ${code}，已跳过`)
      continue
    }
    codes.push(code)
  }
  return codes
}

/**
 * 解析 YDKE 卡组码。与 parseYdk 返回结构一致：
 *  - 结构性错误（缺少前缀、超长、base64 非法、字节长度不是 4 的倍数、段数不足）写入 errors（此时对应分区为空）
 *  - 无效/未知卡牌 ID 写入 warnings 并跳过
 */
export function parseYdke(input: string, db: CardDatabase): ParsedDeckText {
  const result: ParsedDeckText = { main: [], extra: [], side: [], errors: [], warnings: [] }
  const raw = input.trim()
  if (!raw) {
    result.errors.push('YDKE 卡组码为空')
    return result
  }
  if (raw.length > MAX_YDKE_CHARS) {
    result.errors.push(`YDKE 卡组码过长（${raw.length} 字符），上限为 ${MAX_YDKE_CHARS} 字符`)
    return result
  }
  if (!isYdkeCode(raw)) {
    result.errors.push('YDKE 卡组码应以 ydke:// 开头')
    return result
  }
  let body = raw.slice(YDKE_PREFIX.length)
  // 去掉注释/换行空白（部分聊天软件会在中间插入换行或零宽字符）
  body = body.replace(/[\s\u200b-\u200d\ufeff]+/g, '')
  const parts = body.split('!')
  // 标准格式为 main!extra!side!（结尾的 ! 会多出一个空段）；也容忍省略结尾 ! 或省略空的副卡组
  while (parts.length > 1 && parts[parts.length - 1] === '') parts.pop()
  if (parts.length === 0 || parts.length > 3) {
    result.errors.push(`YDKE 卡组码格式无效：应有 1~3 个以 ! 分隔的分区，实际为 ${parts.length} 个`)
    return result
  }
  const labels = ['主卡组', '额外卡组', '副卡组']
  const sections: number[][] = []
  for (let i = 0; i < parts.length; i++) {
    const bytes = decodeBase64Flexible(parts[i])
    if (bytes === null) {
      result.errors.push(`${labels[i]}的 base64 数据无效，无法解码`)
      sections.push([])
      continue
    }
    sections.push(decodeSection(bytes, labels[i], result, db))
  }
  result.main = sections[0] ?? []
  result.extra = sections[1] ?? []
  result.side = sections[2] ?? []
  return result
}

/** 将卡组编码为 ydke:// 卡组码 */
export function exportYdke(deck: Pick<{ main: number[]; extra: number[]; side: number[] }, 'main' | 'extra' | 'side'>): string {
  const enc = (codes: number[]): string => {
    if (codes.length === 0) return ''
    const bytes = new Uint8Array(codes.length * 4)
    const view = new DataView(bytes.buffer)
    codes.forEach((code, i) => view.setUint32(i * 4, code >>> 0, true))
    return encodeBase64(bytes)
  }
  return `${YDKE_PREFIX}${enc(deck.main)}!${enc(deck.extra)}!${enc(deck.side)}!`
}

export { EMPTY as EMPTY_PARSED_YDKE }
