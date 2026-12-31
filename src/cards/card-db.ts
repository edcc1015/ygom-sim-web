// 卡牌元数据库：引擎数值（engine.bin）+ 中英文文本（i18n）+ strings.conf 系统字符串 + 检索。
import { I18nBlob, type CardText, type EngineCard } from './binary'
import { alignZhEffectStrings, type EffectStringAlignment } from './string-align'
import {
  ATTRIBUTE_LIST, CardType, STANDARD_RACES, cardTypeLabel, isExtraDeckMonster, isMonster, isSpell, isTrap,
} from './constants'

export interface StringsData {
  system: Record<string, string>
  victory: Record<string, string>
  setname: Record<string, string>
  counter: Record<string, string>
}

export const EMPTY_STRINGS: StringsData = { system: {}, victory: {}, setname: {}, counter: {} }

export type Lang = 'zh-CN' | 'en-US'

/** 系统字符串占位符替换上下文（如「是否在[%ls]发动[%ls]的诱发类效果？」） */
export interface DescribeContext {
  cardCode?: number
  location?: number
  number?: number
  cardName?: string
  locationName?: string
}

const LOCATION_NAMES_ZH: Record<number, string> = {
  0x01: '卡组', 0x02: '手卡', 0x04: '怪兽区', 0x08: '魔法与陷阱区域', 0x10: '墓地', 0x20: '除外区', 0x40: '额外卡组', 0x100: '场地魔法区域',
}
const LOCATION_NAMES_EN: Record<number, string> = {
  0x01: 'Deck', 0x02: 'Hand', 0x04: 'Monster Zone', 0x08: 'Spell & Trap Zone', 0x10: 'GY', 0x20: 'Banished', 0x40: 'Extra Deck', 0x100: 'Field Zone',
}

/** 用参数依次替换 [%ls] / %d 占位符（不足时替换为空，确保界面不出现原始占位符） */
function fillPlaceholders(text: string, lsArgs: string[], numArgs: (number | string)[]): string {
  let i = 0, j = 0
  return text
    .replace(/\[%ls\]/g, () => (i < lsArgs.length ? lsArgs[i++] : ''))
    .replace(/%d/g, () => (j < numArgs.length ? String(numArgs[j++]) : ''))
    .replace(/%ls/g, () => '')
}

export interface CardDatabaseInput {
  cards: EngineCard[]
  i18nZh: ArrayBuffer | null
  i18nEn: ArrayBuffer | null
  stringsZh?: StringsData
  stringsEn?: StringsData
}

export interface CardSearchFilter {
  /** 卡名 / 英文名 / 卡密 模糊匹配（不区分大小写） */
  text?: string
  /** 大类 */
  kinds?: ('monster' | 'spell' | 'trap')[]
  /** 怪兽能力/召唤类型位（可与运算），如 FUSION|EFFECT */
  monsterTypes?: number[]
  /** 任意一个匹配的怪兽种族位 */
  races?: bigint[]
  /** 任意一个匹配的属性位 */
  attributes?: number[]
  /** 等级/阶级/连接值范围（对超量取阶级、连接取连接值、灵摆/通常取等级） */
  rankExtentMin?: number
  rankExtentMax?: number
  levelMin?: number
  levelMax?: number
  atkMin?: number
  atkMax?: number
  defMin?: number
  defMax?: number
  /** 魔法子类型位（任意匹配） */
  spellSubtypes?: number[]
  /** 陷阱子类型位（任意匹配） */
  trapSubtypes?: number[]
  scaleMin?: number
  scaleMax?: number
  /** 系列（12 位 setcode，可带子系列掩码） */
  setcodes?: number[]
  /** 系列/字段名（中文，模糊） */
  archetypeName?: string
  /** 效果文本关键词（中文或英文） */
  keyword?: string
  /** ot 位（任意匹配） */
  ot?: number
  /** 排除衍生物/不可用卡片（默认 true） */
  excludeTokens?: boolean
}

export type CardSort = 'code' | 'code_desc' | 'name' | 'atk' | 'def' | 'level' | 'rankExtent'

export interface CardSearchResult {
  total: number
  codes: number[]
}

/** 检索时使用的“有效等级/阶级/连接值” */
export function rankExtent(card: EngineCard): number {
  if (card.type & CardType.LINK) return card.level
  if (card.type & CardType.XYZ) return card.level
  return card.level
}

export class CardDatabase {
  readonly cards: EngineCard[]
  private readonly byCode = new Map<number, EngineCard>()
  private readonly indexOf = new Map<number, number>()
  private readonly i18nZh: I18nBlob | null
  private readonly i18nEn: I18nBlob | null
  readonly stringsZh: StringsData
  readonly stringsEn: StringsData
  private lowerTextCache: { zh: string[]; en: string[] } | null = null
  private nameCacheZh = new Map<number, string>()
  private alignCache = new Map<number, EffectStringAlignment>()

  constructor(input: CardDatabaseInput) {
    this.cards = input.cards
    this.cards.forEach((c, i) => {
      this.byCode.set(c.code, c)
      this.indexOf.set(c.code, i)
    })
    this.i18nZh = input.i18nZh ? new I18nBlob(input.i18nZh) : null
    this.i18nEn = input.i18nEn ? new I18nBlob(input.i18nEn) : null
    this.stringsZh = input.stringsZh ?? EMPTY_STRINGS
    this.stringsEn = input.stringsEn ?? EMPTY_STRINGS
  }

  get size(): number {
    return this.cards.length
  }

  get(code: number): EngineCard | undefined {
    return this.byCode.get(code)
  }

  has(code: number): boolean {
    return this.byCode.has(code)
  }

  private recordIndex(code: number): number {
    return this.indexOf.get(code) ?? -1
  }

  /** 获取某语言文本，缺失时回退到另一语言 */
  text(code: number, lang: Lang = 'zh-CN'): CardText | null {
    const idx = this.recordIndex(code)
    if (idx < 0) return null
    const primary = lang === 'zh-CN' ? this.i18nZh : this.i18nEn
    const fallback = lang === 'zh-CN' ? this.i18nEn : this.i18nZh
    const t = primary?.get(idx)
    if (t && t.name) return t
    return fallback?.get(idx) ?? t ?? null
  }

  name(code: number, lang: Lang = 'zh-CN'): string {
    if (!code) return '未知卡牌'
    if (lang === 'zh-CN') {
      const c = this.nameCacheZh.get(code)
      if (c !== undefined) return c
      const t = this.text(code, 'zh-CN')
      const name = t?.name || `#${code}`
      this.nameCacheZh.set(code, name)
      return name
    }
    return this.text(code, lang)?.name || `#${code}`
  }

  desc(code: number, lang: Lang = 'zh-CN'): string {
    return this.text(code, lang)?.desc ?? ''
  }

  typeLabel(code: number): string {
    const c = this.byCode.get(code)
    return c ? cardTypeLabel(c.type) : ''
  }

  /**
   * 卡牌专属效果简述（引擎 description 低位编号，对应 texts.str{index+1}）。
   * 中文译文可能落后于脚本（整组下标偏移），因此中文优先走对齐结果（见 string-align.ts），
   * 中文表不可靠时回退英文，绝不把偏移的条目张冠李戴。
   */
  effectString(code: number, index: number, lang: Lang = 'zh-CN'): string {
    const idx = this.recordIndex(code)
    if (idx < 0 || index < 0) return ''
    const zh = this.i18nZh?.get(idx)?.strings ?? []
    const en = this.i18nEn?.get(idx)?.strings ?? []
    if (lang === 'zh-CN') {
      let al = this.alignCache.get(code)
      if (!al) {
        al = alignZhEffectStrings(zh, en)
        this.alignCache.set(code, al)
      }
      if (al.mode === 'positional') return zh[index] || en[index] || ''
      if (al.mode === 'remap') {
        for (const k of Object.keys(al.zhToEn)) {
          if (al.zhToEn[Number(k)] === index) {
            const s = zh[Number(k)]
            if (s) return s
            break
          }
        }
        return en[index] || ''
      }
      return en[index] || zh[index] || ''
    }
    return en[index] || zh[index] || ''
  }

  /** 解析引擎消息中的 description（64 位）：高位为卡牌专属文本编号，否则为系统字符串编号（含 [%ls] / %d 占位符替换） */
  describeNumber(description: bigint, lang: Lang = 'zh-CN', ctx?: DescribeContext): string {
    if (description === 0n) return ''
    const cardCode = Number(description >> 20n)
    const index = Number(description & 0xfffffn)
    const primary: Lang = lang
    const secondary: Lang = lang === 'zh-CN' ? 'en-US' : 'zh-CN'
    if (cardCode !== 0) {
      const s = this.effectString(cardCode, index, primary)
      if (s) return s
      // 主语言在对应编号无文本时尝试原文（英文优先），最后再退回另一语言同编号
      if (primary === 'zh-CN') {
        const raw = this.effectString(cardCode, index, 'en-US')
        if (raw) return raw
      }
      const t2 = this.text(cardCode, secondary)
      return t2?.strings?.[index] ?? ''
    }
    const s1 = (primary === 'zh-CN' ? this.stringsZh : this.stringsEn).system?.[String(index)]
    const raw = s1 || (secondary === 'zh-CN' ? this.stringsZh : this.stringsEn).system?.[String(index)] || ''
    if (!raw) return ''
    if (!raw.includes('[%ls]') && !raw.includes('%d')) return raw
    const effLang: Lang = s1 ? primary : secondary
    const cardName = ctx?.cardName ?? (ctx?.cardCode ? this.name(ctx.cardCode, effLang) : '')
    const locMap = effLang === 'zh-CN' ? LOCATION_NAMES_ZH : LOCATION_NAMES_EN
    const locationName = ctx?.locationName ?? (ctx?.location !== undefined ? (locMap[ctx.location] ?? '') : '')
    const quoted = cardName ? `「${cardName}」` : ''
    const num = ctx?.number ?? ''
    if (index === 200 || index === 221) return fillPlaceholders(raw, [locationName, quoted], [num])
    if (index === 95 || index === 96 || index === 97 || index === 218 || index === 219 || index === 220) return fillPlaceholders(raw, [quoted], [num])
    if (index === 217) return fillPlaceholders(raw, [quoted], [num])
    if (index === 204) return fillPlaceholders(raw, [cardName], [num])
    if (index === 225) return fillPlaceholders(raw, [quoted], [num])
    // 兜底：依次填入 位置、卡名，清除剩余占位符，避免界面出现原始 [%ls] / %d
    return fillPlaceholders(raw, [locationName, quoted], [num])
  }

  victoryText(reason: number, lang: Lang = 'zh-CN'): string {
    const key = String(reason)
    const s = lang === 'zh-CN' ? this.stringsZh : this.stringsEn
    return s.victory?.[key] ?? s.system?.[key] ?? `原因 ${reason}`
  }

  setLabel(setcode: number): string {
    const id = setcode & 0xfff
    return this.stringsZh.setname?.[String(id)] ?? `系列 #${id}`
  }

  /** 卡牌的系列标签（去重） */
  setLabels(card: EngineCard): string[] {
    const out = new Set<string>()
    for (const sc of card.setcodes) out.add(this.setLabel(sc))
    return [...out]
  }

  private ensureLowerTexts() {
    if (this.lowerTextCache) return this.lowerTextCache
    const zh: string[] = new Array(this.cards.length)
    const en: string[] = new Array(this.cards.length)
    for (let i = 0; i < this.cards.length; i++) {
      const tz = this.i18nZh?.get(i)
      const te = this.i18nEn?.get(i)
      zh[i] = `${tz?.name ?? ''}\n${tz?.desc ?? ''}`.toLowerCase()
      en[i] = `${te?.name ?? ''}\n${te?.desc ?? ''}`.toLowerCase()
    }
    this.lowerTextCache = { zh, en }
    return this.lowerTextCache
  }

  /** 判断单张卡是否满足筛选条件（不含排序） */
  private matches(card: EngineCard, idx: number, f: CardSearchFilter, lowered: { zh: string[]; en: string[] } | null, q: string): boolean {
    const t = card.type
    if (f.excludeTokens !== false && t & CardType.TOKEN) return false
    if (!t) return false
    if (f.kinds?.length) {
      const ok = f.kinds.some((k) => (k === 'monster' ? isMonster(t) : k === 'spell' ? isSpell(t) : isTrap(t)))
      if (!ok) return false
    }
    if (f.monsterTypes?.length) {
      if (!isMonster(t)) return false
      if (!f.monsterTypes.some((m) => (t & m) !== 0)) return false
    }
    if (f.races?.length) {
      if (!isMonster(t)) return false
      if (!f.races.some((r) => (card.race & r) !== 0n)) return false
    }
    if (f.attributes?.length) {
      if (!isMonster(t)) return false
      if (!f.attributes.some((a) => (card.attribute & a) !== 0)) return false
    }
    if (f.levelMin !== undefined || f.levelMax !== undefined) {
      if (!isMonster(t)) return false
      // 等级筛选项对超量/连接不生效（避免混淆），仅比较非超量非连接怪兽
      if (f.levelMin !== undefined && card.level < f.levelMin) return false
      if (f.levelMax !== undefined && card.level > f.levelMax) return false
    }
    if (f.rankExtentMin !== undefined || f.rankExtentMax !== undefined) {
      if (!isMonster(t)) return false
      const ext = rankExtent(card)
      if (f.rankExtentMin !== undefined && ext < f.rankExtentMin) return false
      if (f.rankExtentMax !== undefined && ext > f.rankExtentMax) return false
    }
    if (f.atkMin !== undefined && card.atk < f.atkMin) return false
    if (f.atkMax !== undefined && card.atk > f.atkMax) return false
    if (f.defMin !== undefined || f.defMax !== undefined) {
      if (!isMonster(t) || (t & CardType.LINK) !== 0) return false
      if (f.defMin !== undefined && card.def < f.defMin) return false
      if (f.defMax !== undefined && card.def > f.defMax) return false
    }
    if (f.spellSubtypes?.length) {
      if (!isSpell(t)) return false
      if (!f.spellSubtypes.some((s) => (t & s) !== 0)) return false
    }
    if (f.trapSubtypes?.length) {
      if (!isTrap(t)) return false
      if (!f.trapSubtypes.some((s) => (t & s) !== 0)) return false
    }
    if (f.scaleMin !== undefined || f.scaleMax !== undefined) {
      if (!(t & CardType.PENDULUM)) return false
      if (f.scaleMin !== undefined && card.lscale < f.scaleMin && card.rscale < f.scaleMin) return false
      if (f.scaleMax !== undefined && card.lscale > f.scaleMax && card.rscale > f.scaleMax) return false
    }
    if (f.setcodes?.length) {
      const ok = f.setcodes.some((sc) => card.setcodes.some((cs) => (cs & 0xf000) === (sc & 0xf000) && (cs & 0xfff) === (sc & 0xfff)))
      if (!ok) return false
    }
    if (f.ot !== undefined && (card.ot & f.ot) === 0) return false
    if (f.archetypeName) {
      const q2 = f.archetypeName.toLowerCase()
      const hit = card.setcodes.some((sc) => this.setLabel(sc).toLowerCase().includes(q2))
      if (!hit) return false
    }
    if (q) {
      // 卡密/卡名/英文名
      if (String(card.code) !== q && !String(card.code).startsWith(q)) {
        const tz = this.i18nZh?.get(idx)
        const te = this.i18nEn?.get(idx)
        const nameHit = (tz?.name ?? '').toLowerCase().includes(q) || (te?.name ?? '').toLowerCase().includes(q)
        if (!nameHit) {
          if (f.keyword && lowered) {
            const kw = f.keyword.toLowerCase()
            const kwHit = lowered.zh[idx].includes(kw) || lowered.en[idx].includes(kw)
            // 当同时给出文本和关键词时：文本只匹配卡名/卡密，关键词匹配效果文本
            if (!kwHit) return false
          } else return false
        }
      }
    }
    if (f.keyword) {
      if (!lowered) return false
      const kw = f.keyword.toLowerCase()
      if (!lowered.zh[idx].includes(kw) && !lowered.en[idx].includes(kw)) return false
    }
    return true
  }

  search(filter: CardSearchFilter, opts?: { sort?: CardSort; limit?: number; offset?: number }): CardSearchResult {
    const q = (filter.text ?? '').trim().toLowerCase()
    const needKeyword = Boolean(filter.keyword?.trim())
    const lowered = needKeyword ? this.ensureLowerTexts() : null
    const out: number[] = []
    for (let i = 0; i < this.cards.length; i++) {
      if (this.matches(this.cards[i], i, filter, lowered, q)) out.push(i)
    }
    const sort = opts?.sort ?? 'code'
    const cards = this.cards
    const cmp: Record<CardSort, (a: number, b: number) => number> = {
      code: (a, b) => cards[a].code - cards[b].code,
      code_desc: (a, b) => cards[b].code - cards[a].code,
      name: (a, b) => this.name(cards[a].code).localeCompare(this.name(cards[b].code), 'zh-Hans-CN'),
      atk: (a, b) => cards[b].atk - cards[a].atk || cards[a].code - cards[b].code,
      def: (a, b) => cards[b].def - cards[a].def || cards[a].code - cards[b].code,
      level: (a, b) => cards[b].level - cards[a].level || cards[a].code - cards[b].code,
      rankExtent: (a, b) => rankExtent(cards[b]) - rankExtent(cards[a]) || cards[a].code - cards[b].code,
    }
    out.sort(cmp[sort])
    const total = out.length
    const offset = opts?.offset ?? 0
    const limit = opts?.limit ?? total
    const page = out.slice(offset, offset + limit).map((i) => cards[i].code)
    return { total, codes: page }
  }

  /** 供 UI 选择“同系列卡片”等使用的全部系列标签（已排序） */
  allSetLabels(): { setcode: number; label: string }[] {
    const map = new Map<number, string>()
    for (const c of this.cards) for (const sc of c.setcodes) map.set(sc & 0xfff, this.setLabel(sc))
    return [...map.entries()].map(([setcode, label]) => ({ setcode, label })).sort((a, b) => a.label.localeCompare(b.label, 'zh-Hans-CN'))
  }

  /** 卡组编辑器的默认“常规可选种族”列表 */
  static standardRaces() {
    return STANDARD_RACES
  }
  static attributes() {
    return ATTRIBUTE_LIST
  }
}

/** 同名判定：同一 code，或双方存在引擎别名（alias 差值 < 10）关系 */
export function isSameCardName(db: CardDatabase, a: number, b: number): boolean {
  if (a === b) return true
  const ca = db.get(a)
  const cb = db.get(b)
  if (!ca || !cb) return false
  const aliasOf = (c: EngineCard) => (c.alias && Math.abs(c.alias - c.code) < 10 ? c.alias : c.code)
  return aliasOf(ca) === aliasOf(cb)
}

export { isExtraDeckMonster, isMonster, isSpell, isTrap }
