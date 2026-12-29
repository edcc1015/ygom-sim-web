// 卡组合法性检查（standard / unlimited / custom 三种模式）。
import type { CardDatabase } from '../cards/card-db'
import { isSameCardName } from '../cards/card-db'
import type { EngineCard } from '../cards/binary'
import { CardType, isExtraDeckMonster } from '../cards/constants'
import { limitOf } from './lflist'
import type {
  Deck,
  DeckLegalityOptions,
  LegalityIssue,
  LegalityMode,
  LegalityReport,
  Lflist,
} from './types'

type Section = 'main' | 'extra' | 'side'

const SECTIONS: Section[] = ['main', 'extra', 'side']
const SECTION_LABEL: Record<Section, string> = { main: '主卡组', extra: '额外卡组', side: '副卡组' }

/** OCG/TCG 官方卡池位（ot 字段低两位） */
const OT_OCG_TCG = 0x1 | 0x2

const MAIN_MIN = 40
const MAIN_MAX = 60
const EXTRA_MAX = 15
const SIDE_MAX = 15
const STANDARD_COPY_LIMIT = 3

interface CopyGroup {
  /** 组内第一张出现的卡 */
  rep: number
  /** 组内出现过的不同卡牌 ID */
  codes: number[]
  count: number
  section: Section
}

function aliasOf(card: EngineCard): number {
  return card.alias && Math.abs(card.alias - card.code) < 10 ? card.alias : card.code
}

function canonicalOf(db: CardDatabase, code: number): number {
  const card = db.get(code)
  return card ? aliasOf(card) : code
}

function buildCopyGroups(
  deck: Pick<Deck, 'main' | 'extra' | 'side'>,
  db: CardDatabase,
  sections: Section[],
  skipInvalid: boolean,
): CopyGroup[] {
  const groups: CopyGroup[] = []
  for (const section of sections) {
    for (const code of deck[section]) {
      const card = db.get(code)
      if (skipInvalid && (!card || (card.type & CardType.TOKEN) !== 0)) continue
      let group = groups.find((g) => isSameCardName(db, g.rep, code))
      if (!group) {
        group = { rep: code, codes: [], count: 0, section }
        groups.push(group)
      }
      if (!group.codes.includes(code)) group.codes.push(code)
      group.count++
    }
  }
  return groups
}

function issuesFor(
  groups: CopyGroup[],
  db: CardDatabase,
  lflist: Lflist | null,
): LegalityIssue[] {
  const out: LegalityIssue[] = []
  if (!lflist) return out
  // 预先按“有效卡名（别名归并）”聚合禁限卡表条目，取最严格限制
  const canonicalLimit = new Map<number, { limit: number; code: number }>()
  for (const [key, raw] of Object.entries(lflist.rules)) {
    const code = Number(key)
    if (!Number.isSafeInteger(code)) continue
    const limit = typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : 3
    const canon = canonicalOf(db, code)
    const prev = canonicalLimit.get(canon)
    if (!prev || limit < prev.limit) canonicalLimit.set(canon, { limit, code })
  }

  for (const group of groups) {
    let limit = 3
    let limitedBy = group.rep
    let listed = false
    for (const code of group.codes) {
      if (lflist.rules[code] !== undefined) {
        const l = limitOf(lflist, code)
        if (!listed || l < limit) {
          limit = l
          limitedBy = code
          listed = true
        }
      }
    }
    const canon = canonicalLimit.get(canonicalOf(db, group.rep))
    if (canon && (!listed || canon.limit < limit)) {
      limit = canon.limit
      limitedBy = canon.code
      listed = true
    }
    if (listed && group.count > limit) {
      out.push({
        severity: 'error',
        code: 'lflist-violation',
        message: `禁限卡表「${lflist.name}」：卡牌「${db.name(group.rep)}」限制 ${limit} 张，当前投入 ${group.count} 张`,
        cardCode: limitedBy,
        section: group.section,
      })
    }
  }
  return out
}

export function checkDeck(
  deck: Pick<Deck, 'main' | 'extra' | 'side'>,
  db: CardDatabase,
  opts: DeckLegalityOptions,
): LegalityReport {
  const mode: LegalityMode = opts.mode
  const lflist: Lflist | null = mode === 'standard' ? opts.lflist ?? null : null
  const errors: LegalityIssue[] = []
  const warnings: LegalityIssue[] = []

  // 1. 逐卡检查：存在性、衍生物、额外卡组去向、非官方卡警告
  const unofficialWarned = new Set<number>()
  for (const section of SECTIONS) {
    const cards = deck[section]
    for (let i = 0; i < cards.length; i++) {
      const code = cards[i]
      const card = db.get(code)
      if (!card) {
        errors.push({
          severity: 'error',
          code: 'unknown-card',
          message: `${SECTION_LABEL[section]}第 ${i + 1} 张：未知卡牌 ID ${code}`,
          cardCode: code,
          section,
        })
        continue
      }
      const name = db.name(code)
      if ((card.type & CardType.TOKEN) !== 0) {
        errors.push({
          severity: 'error',
          code: 'token-not-allowed',
          message: `${SECTION_LABEL[section]}第 ${i + 1} 张：衍生物「${name}」不能加入卡组`,
          cardCode: code,
          section,
        })
        continue
      }
      if (mode === 'standard' || mode === 'unlimited') {
        const extraMonster = isExtraDeckMonster(card.type)
        if (section === 'main' && extraMonster) {
          errors.push({
            severity: 'error',
            code: 'extra-monster-in-main',
            message: `「${name}」属于额外卡组怪兽，不能放入主卡组`,
            cardCode: code,
            section,
          })
        } else if (section === 'extra' && !extraMonster) {
          errors.push({
            severity: 'error',
            code: 'non-extra-in-extra',
            message: `「${name}」不是额外卡组怪兽，不能放入额外卡组`,
            cardCode: code,
            section,
          })
        }
        if ((card.ot & OT_OCG_TCG) === 0 && !unofficialWarned.has(code)) {
          unofficialWarned.add(code)
          warnings.push({
            severity: 'warning',
            code: 'unofficial-card',
            message: `「${name}」不属于 OCG/TCG 官方卡池`,
            cardCode: code,
            section,
          })
        }
      }
    }
  }

  // 2. 张数检查
  const mainN = deck.main.length
  const extraN = deck.extra.length
  const sideN = deck.side.length
  if (mode === 'standard') {
    if (mainN < MAIN_MIN) {
      errors.push({ severity: 'error', code: 'main-too-few', message: `主卡组至少需要 ${MAIN_MIN} 张，当前 ${mainN} 张`, section: 'main' })
    }
    if (mainN > MAIN_MAX) {
      errors.push({ severity: 'error', code: 'main-too-many', message: `主卡组最多 ${MAIN_MAX} 张，当前 ${mainN} 张`, section: 'main' })
    }
    if (extraN > EXTRA_MAX) {
      errors.push({ severity: 'error', code: 'extra-too-many', message: `额外卡组最多 ${EXTRA_MAX} 张，当前 ${extraN} 张`, section: 'extra' })
    }
    if (sideN > SIDE_MAX) {
      errors.push({ severity: 'error', code: 'side-too-many', message: `副卡组最多 ${SIDE_MAX} 张，当前 ${sideN} 张`, section: 'side' })
    }
  } else if (mode === 'unlimited') {
    if (extraN > EXTRA_MAX) {
      errors.push({ severity: 'error', code: 'extra-too-many', message: `额外卡组最多 ${EXTRA_MAX} 张，当前 ${extraN} 张`, section: 'extra' })
    }
    if (sideN > SIDE_MAX) {
      errors.push({ severity: 'error', code: 'side-too-many', message: `副卡组最多 ${SIDE_MAX} 张，当前 ${sideN} 张`, section: 'side' })
    }
    if (mainN < MAIN_MIN || mainN > MAIN_MAX) {
      warnings.push({
        severity: 'warning',
        code: 'main-size',
        message: mainN < MAIN_MIN
          ? `主卡组不足 ${MAIN_MIN} 张（当前 ${mainN} 张）`
          : `主卡组超过 ${MAIN_MAX} 张（当前 ${mainN} 张）`,
        section: 'main',
      })
    }
  } else {
    if (mainN < 1) {
      errors.push({ severity: 'error', code: 'main-empty', message: '主卡组至少需要 1 张卡', section: 'main' })
    }
    if (extraN > EXTRA_MAX) {
      errors.push({ severity: 'error', code: 'extra-too-many', message: `额外卡组最多 ${EXTRA_MAX} 张，当前 ${extraN} 张`, section: 'extra' })
    }
  }

  // 3. 同名卡上限与禁限卡表（仅 standard / unlimited）
  const groups = mode === 'custom'
    ? buildCopyGroups(deck, db, ['main', 'extra'], false)
    : buildCopyGroups(deck, db, SECTIONS, true)

  if (mode !== 'custom') {
    const copyLimit = mode === 'standard' ? STANDARD_COPY_LIMIT : (opts.maxSameName ?? STANDARD_COPY_LIMIT)
    if (copyLimit > 0) {
      for (const group of groups) {
        if (group.count > copyLimit) {
          errors.push({
            severity: 'error',
            code: 'too-many-copies',
            message: `同名卡「${db.name(group.rep)}」最多投入 ${copyLimit} 张，当前 ${group.count} 张`,
            cardCode: group.rep,
            section: group.section,
          })
        }
      }
    }
  }

  if (mode === 'standard' && lflist) {
    errors.push(...issuesFor(groups, db, lflist))
  }

  let maxCopies = 0
  for (const group of groups) {
    if (group.count > maxCopies) maxCopies = group.count
  }

  return {
    ok: errors.length === 0,
    mode,
    lflistId: mode === 'standard' && lflist ? lflist.id : null,
    errors,
    warnings,
    stats: { main: mainN, extra: extraN, side: sideN, maxCopies },
  }
}
