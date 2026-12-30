// OCGCore 查询缓冲区（duelQuery / duelQueryLocation）解码器。
//
// 为什么不用 ocgcore-wasm 0.1.7 自带的 readQuery：
//   该版本解码器缺少 QUERY_TYPE(0x8) 分支（上游 main 分支已修复），任何包含 TYPE 标志的查询都会
//   因 4 字节未消费而错位并返回 null；同时其 COUNTERS 字段的 kind/count 顺序与引擎实际写出相反。
// 本解码器直接针对 ocgcore-wasm@0.1.7 所编译的 WASM 二进制实测输出格式编写（见
// tests/unit/query-codec.test.ts 中的原始字节样本），并按 size 字段跳过未知属性，向前兼容。

export const QUERY_FLAG = {
  CODE: 0x1,
  POSITION: 0x2,
  ALIAS: 0x4,
  TYPE: 0x8,
  LEVEL: 0x10,
  RANK: 0x20,
  ATTRIBUTE: 0x40,
  RACE: 0x80,
  ATTACK: 0x100,
  DEFENSE: 0x200,
  BASE_ATTACK: 0x400,
  BASE_DEFENSE: 0x800,
  REASON: 0x1000,
  REASON_CARD: 0x2000,
  EQUIP_CARD: 0x4000,
  TARGET_CARD: 0x8000,
  OVERLAY_CARD: 0x10000,
  COUNTERS: 0x20000,
  OWNER: 0x40000,
  STATUS: 0x80000,
  IS_PUBLIC: 0x100000,
  LSCALE: 0x200000,
  RSCALE: 0x400000,
  LINK: 0x800000,
  IS_HIDDEN: 0x1000000,
  COVER: 0x2000000,
} as const

export const QUERY_END = 0x80000000
export const ALL_QUERY_FLAGS = Object.values(QUERY_FLAG).reduce((a, b) => a | b, 0)

export interface QueryLocPos {
  controller: number
  location: number
  sequence: number
  position: number
}

export interface DecodedCardQuery {
  code?: number
  position?: number
  alias?: number
  type?: number
  level?: number
  rank?: number
  attribute?: number
  race?: number
  attack?: number
  defense?: number
  baseAttack?: number
  baseDefense?: number
  reason?: number
  cover?: number
  reasonCard?: QueryLocPos | null
  equipCard?: QueryLocPos | null
  targetCards?: QueryLocPos[]
  overlayCards?: number[]
  /** 指示物：key 为指示物种类，value 为数量 */
  counters?: Record<number, number>
  owner?: number
  status?: number
  isPublic?: boolean
  leftScale?: number
  rightScale?: number
  link?: { rating: number; marker: number }
  isHidden?: boolean
  /** 解码器不认识的属性（已按 size 跳过） */
  unknownFlags?: number[]
}

class Cursor {
  private view: DataView
  private bytes: Uint8Array
  off = 0
  constructor(buf: Uint8Array) {
    this.bytes = buf
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  }
  get avail(): number {
    return this.bytes.byteLength - this.off
  }
  u8(): number {
    if (this.avail < 1) throw new Error('query buffer eof')
    const v = this.view.getUint8(this.off)
    this.off += 1
    return v
  }
  u16(): number {
    if (this.avail < 2) throw new Error('query buffer eof')
    const v = this.view.getUint16(this.off, true)
    this.off += 2
    return v
  }
  u32(): number {
    if (this.avail < 4) throw new Error('query buffer eof')
    const v = this.view.getUint32(this.off, true)
    this.off += 4
    return v
  }
  u64(): bigint {
    if (this.avail < 8) throw new Error('query buffer eof')
    const v = this.view.getBigUint64(this.off, true)
    this.off += 8
    return v
  }
  skip(n: number) {
    if (n < 0 || this.avail < n) throw new Error('query buffer eof')
    this.off += n
  }
  seek(pos: number) {
    this.off = Math.max(0, Math.min(this.bytes.byteLength, pos))
  }
}

function readLocPos(c: Cursor): QueryLocPos {
  const controller = c.u8()
  const location = c.u8()
  const sequence = c.u32()
  const position = c.u32()
  return { controller, location, sequence, position }
}

function isEmptyLocPos(l: QueryLocPos): boolean {
  return !l.controller && !l.location && !l.sequence && !l.position
}

/** 解析单张卡的属性记录；遇到空槽（size=0）返回 null */
export function decodeCardQueryFrom(c: Cursor): DecodedCardQuery | null {
  const out: DecodedCardQuery = {}
  try {
    return decodeCardQueryLoop(c, out)
  } catch {
    // 截断/异常的缓冲区：返回已解析出的部分，避免抛出异常
    return out
  }
}

function decodeCardQueryLoop(c: Cursor, out: DecodedCardQuery): DecodedCardQuery | null {
  for (;;) {
    if (c.avail < 2) break
    const size = c.u16()
    if (size === 0) {
      // 空槽占位：引擎只写入一个 u16 的 0（共 2 字节）
      return null
    }
    if (size < 4) break
    const flag = c.u32()
    const payload = size - 4
    const start = c.off
    if (flag === QUERY_END) break
    try {
      switch (flag) {
        case QUERY_FLAG.CODE:
          if (payload === 4) out.code = c.u32(); else c.skip(payload)
          break
        case QUERY_FLAG.POSITION:
          if (payload === 4) out.position = c.u32(); else c.skip(payload)
          break
        case QUERY_FLAG.ALIAS:
          if (payload === 4) out.alias = c.u32(); else c.skip(payload)
          break
        case QUERY_FLAG.TYPE:
          if (payload === 4) out.type = c.u32(); else c.skip(payload)
          break
        case QUERY_FLAG.LEVEL:
          if (payload === 4) out.level = c.u32(); else c.skip(payload)
          break
        case QUERY_FLAG.RANK:
          if (payload === 4) out.rank = c.u32(); else c.skip(payload)
          break
        case QUERY_FLAG.ATTRIBUTE:
          if (payload === 4) out.attribute = c.u32(); else c.skip(payload)
          break
        case QUERY_FLAG.RACE:
          if (payload === 8) out.race = Number(c.u64() & 0xffffffffn) >>> 0; else c.skip(payload)
          break
        case QUERY_FLAG.ATTACK:
          if (payload === 4) out.attack = c.u32(); else c.skip(payload)
          break
        case QUERY_FLAG.DEFENSE:
          if (payload === 4) out.defense = c.u32(); else c.skip(payload)
          break
        case QUERY_FLAG.BASE_ATTACK:
          if (payload === 4) out.baseAttack = c.u32(); else c.skip(payload)
          break
        case QUERY_FLAG.BASE_DEFENSE:
          if (payload === 4) out.baseDefense = c.u32(); else c.skip(payload)
          break
        case QUERY_FLAG.REASON:
          if (payload === 4) out.reason = c.u32(); else c.skip(payload)
          break
        case QUERY_FLAG.COVER:
          if (payload === 4) out.cover = c.u32(); else c.skip(payload)
          break
        case QUERY_FLAG.REASON_CARD:
        case QUERY_FLAG.EQUIP_CARD: {
          if (payload >= 10) {
            const lp = readLocPos(c)
            if (!isEmptyLocPos(lp)) {
              if (flag === QUERY_FLAG.REASON_CARD) out.reasonCard = lp
              else out.equipCard = lp
            }
          }
          break
        }
        case QUERY_FLAG.TARGET_CARD: {
          if (payload >= 4) {
            const n = c.u32()
            out.targetCards = []
            for (let i = 0; i < n && c.off - start + 10 <= payload; i++) {
              const lp = readLocPos(c)
              if (!isEmptyLocPos(lp)) out.targetCards.push(lp)
            }
          }
          break
        }
        case QUERY_FLAG.OVERLAY_CARD: {
          if (payload >= 4) {
            const n = c.u32()
            out.overlayCards = []
            for (let i = 0; i < n && c.off - start + 4 <= payload; i++) out.overlayCards.push(c.u32())
          }
          break
        }
        case QUERY_FLAG.COUNTERS: {
          if (payload >= 4) {
            const n = c.u32()
            out.counters = {}
            for (let i = 0; i < n && c.off - start + 4 <= payload; i++) {
              // 引擎实际格式（实测）：u32 = kind(low16) | count(high16)
              const v = c.u32()
              const kind = v & 0xffff
              const count = (v >>> 16) & 0xffff
              out.counters[kind] = (out.counters[kind] ?? 0) + count
            }
          }
          break
        }
        case QUERY_FLAG.OWNER:
          if (payload === 1) out.owner = c.u8(); else c.skip(payload)
          break
        case QUERY_FLAG.STATUS:
          if (payload === 4) out.status = c.u32(); else c.skip(payload)
          break
        case QUERY_FLAG.IS_PUBLIC:
          if (payload === 1) out.isPublic = c.u8() !== 0; else c.skip(payload)
          break
        case QUERY_FLAG.LSCALE:
          if (payload === 4) out.leftScale = c.u32(); else c.skip(payload)
          break
        case QUERY_FLAG.RSCALE:
          if (payload === 4) out.rightScale = c.u32(); else c.skip(payload)
          break
        case QUERY_FLAG.LINK:
          if (payload === 8) {
            const rating = c.u32()
            const marker = c.u32()
            out.link = { rating, marker }
          } else c.skip(payload)
          break
        case QUERY_FLAG.IS_HIDDEN:
          if (payload === 1) out.isHidden = c.u8() !== 0; else c.skip(payload)
          break
        default:
          ;(out.unknownFlags ??= []).push(flag)
          c.skip(payload)
          break
      }
    } finally {
      // 无论分支读取多少，都对齐到声明的 payload 边界，避免错位
      c.seek(start + payload)
    }
  }
  return out
}

export function decodeCardQuery(buf: Uint8Array): DecodedCardQuery | null {
  return decodeCardQueryFrom(new Cursor(buf))
}

/** 解析 duelQueryLocation 返回的缓冲区：u32 字节长度 + 连续卡片记录 */
export function decodeQueryLocation(buf: Uint8Array): (DecodedCardQuery | null)[] {
  if (buf.byteLength < 4) return []
  const c = new Cursor(buf)
  c.u32() // 数据区字节长度（不用于定位）
  const out: (DecodedCardQuery | null)[] = []
  while (c.avail > 0) {
    const before = c.off
    const r = decodeCardQueryFrom(c)
    out.push(r)
    if (c.off === before) break // 防御：避免死循环
  }
  return out
}
