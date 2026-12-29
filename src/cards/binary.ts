// 静态数据二进制格式解析（格式定义与 scripts/build-data.mjs 一一对应）。
import type { OcgCardData } from 'ocgcore-wasm'

export interface EngineCard {
  code: number
  alias: number
  type: number
  /** 与 CDB `level` 字段一致：bit0-7 等级/阶级/连接值，bit16-23 右刻度，bit24-31 左刻度 */
  levelPacked: number
  level: number
  lscale: number
  rscale: number
  attribute: number
  linkMarker: number
  atk: number
  def: number
  race: bigint
  ot: number
  category: number
  setcodes: number[]
}

export const ENGINE_RECORD_SIZE = 48

export function parseEngineCards(buf: ArrayBuffer): EngineCard[] {
  const view = new DataView(buf)
  const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3))
  if (magic !== 'OCGE') throw new Error('cards.engine.bin 文件头无效')
  const version = view.getUint32(4, true)
  if (version !== 1) throw new Error(`不支持的 cards.engine.bin 版本: ${version}`)
  const count = view.getUint32(8, true)
  if (buf.byteLength < 16 + count * ENGINE_RECORD_SIZE) throw new Error('cards.engine.bin 长度不足')
  const cards: EngineCard[] = new Array(count)
  for (let i = 0; i < count; i++) {
    const o = 16 + i * ENGINE_RECORD_SIZE
    const levelPacked = view.getUint32(o + 12, true) >>> 0
    const setcodes: number[] = []
    for (let k = 0; k < 4; k++) {
      const v = view.getUint16(o + 40 + k * 2, true)
      if (v !== 0) setcodes.push(v)
    }
    cards[i] = {
      code: view.getUint32(o, true),
      alias: view.getUint32(o + 4, true),
      type: view.getUint32(o + 8, true),
      levelPacked,
      level: levelPacked & 0xff,
      lscale: (levelPacked >>> 24) & 0xff,
      rscale: (levelPacked >>> 16) & 0xff,
      attribute: view.getUint16(o + 16, true),
      linkMarker: view.getUint16(o + 18, true),
      atk: view.getInt32(o + 20, true),
      def: view.getInt32(o + 24, true),
      race: BigInt(view.getUint32(o + 28, true)),
      ot: view.getUint32(o + 32, true),
      category: view.getUint32(o + 36, true),
      setcodes,
    }
  }
  return cards
}

/** 转换为 ocgcore-wasm cardReader 所需的 OcgCardData */
export function toOcgCardData(card: EngineCard): OcgCardData {
  return {
    code: card.code,
    alias: card.alias,
    setcodes: card.setcodes,
    type: card.type,
    level: card.level,
    attribute: card.attribute,
    race: card.race as never,
    attack: card.atk,
    defense: card.def,
    lscale: card.lscale,
    rscale: card.rscale,
    link_marker: card.linkMarker,
  }
}

export interface CardText {
  name: string
  desc: string
  strings: string[]
}

/** 解析 cards.i18n.<lang>.bin，按卡牌在 engine.bin 中的序号随机访问文本（惰性 UTF-8 解码） */
export class I18nBlob {
  private view: DataView
  private bytes: Uint8Array
  private headerSize: number
  private tableOffset: number
  readonly count: number
  private decoder = new TextDecoder('utf-8')
  private cache = new Map<number, CardText>()

  constructor(buf: ArrayBuffer) {
    this.view = new DataView(buf)
    this.bytes = new Uint8Array(buf)
    const magic = String.fromCharCode(this.bytes[0], this.bytes[1], this.bytes[2], this.bytes[3])
    if (magic !== 'OCGI') throw new Error('i18n 文件头无效')
    this.count = this.view.getUint32(8, true)
    this.headerSize = this.view.getUint32(12, true)
    this.tableOffset = this.headerSize
  }

  get(index: number): CardText | null {
    if (index < 0 || index >= this.count) return null
    const cached = this.cache.get(index)
    if (cached) return cached
    const start = this.view.getUint32(this.tableOffset + index * 4, true)
    const end = this.view.getUint32(this.tableOffset + (index + 1) * 4, true)
    const dataStart = this.tableOffset + (this.count + 1) * 4
    const slice = this.bytes.subarray(dataStart + start, dataStart + end)
    const fields: string[] = []
    let p = 0
    for (let i = 0; i < 18 && p < slice.length; i++) {
      let q = p
      while (q < slice.length && slice[q] !== 0) q++
      fields.push(this.decoder.decode(slice.subarray(p, q)))
      p = q + 1
    }
    const text: CardText = { name: fields[0] ?? '', desc: fields[1] ?? '', strings: fields.slice(2, 18) }
    this.cache.set(index, text)
    return text
  }
}

export interface ParsedScriptsPack {
  count: number
  names: string[]
  /** 按名称读取 Lua 源文本（同步） */
  read(name: string): string | null
  has(name: string): boolean
}

/** 解析 scripts.pack（未压缩形式），支持按名同步读取 */
export function parseScriptsPack(buf: ArrayBuffer): ParsedScriptsPack {
  const view = new DataView(buf)
  const bytes = new Uint8Array(buf)
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3])
  if (magic !== 'OCGS') throw new Error('scripts.pack 文件头无效')
  const count = view.getUint32(8, true)
  const index = new Map<string, { offset: number; length: number }>()
  const decoder = new TextDecoder('utf-8')
  let tp = 16
  const names: string[] = []
  for (let i = 0; i < count; i++) {
    const nl = view.getUint16(tp, true); tp += 2
    const name = decoder.decode(bytes.subarray(tp, tp + nl)); tp += nl
    const ol = view.getUint16(tp, true); tp += 2
    tp += ol // origin
    const offset = view.getUint32(tp, true); tp += 4
    const length = view.getUint32(tp, true); tp += 4
    index.set(name, { offset, length })
    names.push(name)
  }
  const textDecoder = new TextDecoder('utf-8')
  return {
    count,
    names,
    has: (name) => index.has(name),
    read(name) {
      const e = index.get(name)
      if (!e) return null
      return textDecoder.decode(bytes.subarray(e.offset, e.offset + e.length))
    },
  }
}

/** 对 scripts.pack 的原始（解压后）字节解析；Worker 中通过 DecompressionStream('gzip') 得到 */
export function parseVersionJson(json: string): Record<string, unknown> {
  return JSON.parse(json)
}
