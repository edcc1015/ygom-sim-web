import { Icon } from '../components/Icon'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { useAppStore } from '../app/app-store'
import { navigate } from '../app/router'
import { CardDetailSheet } from '../components/CardDetailSheet'
import { CardFace, TypeDot } from '../components/CardFace'
import { Sheet } from '../components/Sheet'
import { toast } from '../components/Toast'
import { VirtualList } from '../components/VirtualList'
import type { CardDatabase, CardSearchFilter, CardSort } from '../cards/card-db'
import {
  ATTRIBUTE_LIST,
  CardType,
  SPELL_SUBTYPE_MAP,
  STANDARD_RACES,
  TRAP_SUBTYPE_MAP,
  isExtraDeckMonster,
} from '../cards/constants'
import { useDecksStore } from '../decks/deck-store'
import {
  addCardToDeck,
  removeCardFromDeck,
  setCardCountInDeck,
  sortDeckSection,
  touchDeck,
  type DeckSection,
  type DeckSortKey,
} from '../decks/deck-utils'
import { checkDeck } from '../decks/legality'
import { getLflist, lflistSummary } from '../decks/lflist'
import type { Deck, LegalityMode } from '../decks/types'
import { exportDeckText, exportYdk, type ParsedDeckText } from '../decks/ydk'
import { exportYdke } from '../decks/ydke'
import { settingsRepo } from '../storage'
import {
  ConfirmModal,
  DECK_EDITOR_LEGALITY_KEY,
  DeckImportSheet,
  ExportSheet,
  MODE_LABELS,
  RenameModal,
  SECTION_LABELS,
  cardSubLine,
  groupSection,
  maxCopiesForMode,
  maxCopiesLabel,
  moveCardGroup,
  pickOcgLflist,
  safeFileName,
  searchResultSubLine,
} from './deck-shared'
import '../styles/deck-pages.css'

// 宽屏横屏（两栏编辑器：左侧卡组、右侧搜索）断点，与 landscape.css 的媒体查询一致
const EDITOR_WIDE_QUERY = '(orientation: landscape) and (min-width: 1000px)'

type Tab = DeckSection | 'search'
type KindKey = 'monster' | 'spell' | 'trap'
type NumKey = 'levelMin' | 'levelMax' | 'rankMin' | 'rankMax' | 'atkMin' | 'atkMax' | 'defMin' | 'defMax' | 'scaleMin' | 'scaleMax'

interface FilterState {
  kinds: KindKey[]
  monsterTypes: number[]
  races: bigint[]
  attributes: number[]
  levelMin: string
  levelMax: string
  rankMin: string
  rankMax: string
  atkMin: string
  atkMax: string
  defMin: string
  defMax: string
  scaleMin: string
  scaleMax: string
  spellSubtypes: number[]
  trapSubtypes: number[]
  setcode: string
  ot: string
}

function emptyFilterState(): FilterState {
  return {
    kinds: [],
    monsterTypes: [],
    races: [],
    attributes: [],
    levelMin: '',
    levelMax: '',
    rankMin: '',
    rankMax: '',
    atkMin: '',
    atkMax: '',
    defMin: '',
    defMax: '',
    scaleMin: '',
    scaleMax: '',
    spellSubtypes: [],
    trapSubtypes: [],
    setcode: '',
    ot: '',
  }
}

const SAVE_DEBOUNCE_MS = 400
const SEARCH_DEBOUNCE_MS = 150
const SEARCH_LIMIT = 600

const KIND_OPTIONS: { key: KindKey; zh: string }[] = [
  { key: 'monster', zh: '怪兽' },
  { key: 'spell', zh: '魔法' },
  { key: 'trap', zh: '陷阱' },
]

const MONSTER_TYPE_OPTIONS: { bit: number; zh: string }[] = [
  { bit: CardType.NORMAL, zh: '通常' },
  { bit: CardType.EFFECT, zh: '效果' },
  { bit: CardType.FUSION, zh: '融合' },
  { bit: CardType.SYNCHRO, zh: '同调' },
  { bit: CardType.XYZ, zh: '超量' },
  { bit: CardType.LINK, zh: '连接' },
  { bit: CardType.PENDULUM, zh: '灵摆' },
  { bit: CardType.RITUAL, zh: '仪式' },
  { bit: CardType.TUNER, zh: '调整' },
  { bit: CardType.FLIP, zh: '反转' },
  { bit: CardType.SPSUMMON, zh: '特殊召唤' },
]

const SPELL_SUBTYPE_OPTIONS: { bit: number; zh: string }[] = [
  CardType.NORMAL, CardType.QUICKPLAY, CardType.CONTINUOUS, CardType.EQUIP, CardType.FIELD, CardType.RITUAL,
].map((bit) => ({ bit, zh: (SPELL_SUBTYPE_MAP[bit] ?? '').replace(/魔法$/, '') || '其他' }))

const TRAP_SUBTYPE_OPTIONS: { bit: number; zh: string }[] = [
  CardType.NORMAL, CardType.CONTINUOUS, CardType.COUNTER,
].map((bit) => ({ bit, zh: (TRAP_SUBTYPE_MAP[bit] ?? '').replace(/陷阱$/, '') || '其他' }))

const OT_OPTIONS: { value: string; zh: string }[] = [
  { value: '', zh: '不限' },
  { value: '1', zh: 'OCG' },
  { value: '2', zh: 'TCG' },
  { value: '3', zh: 'OCG 或 TCG（任一）' },
]

const SORT_OPTIONS: { value: CardSort; zh: string }[] = [
  { value: 'code', zh: '默认卡密' },
  { value: 'name', zh: '卡名' },
  { value: 'atk', zh: '攻击力' },
  { value: 'def', zh: '守备力' },
  { value: 'level', zh: '等级' },
  { value: 'rankExtent', zh: '阶级·连接' },
  { value: 'code_desc', zh: '卡密降序' },
]

const MAIN_SORT_OPTIONS: { key: DeckSortKey; zh: string }[] = [
  { key: 'name', zh: '按卡名（中文）' },
  { key: 'level', zh: '按等级 / 阶级' },
  { key: 'atk', zh: '按攻击力' },
  { key: 'def', zh: '按守备力' },
  { key: 'type', zh: '按卡牌类型' },
  { key: 'code', zh: '按卡密' },
]

const EMPTY_HINTS: Record<DeckSection, string> = {
  main: '主卡组还是空的，切换到「添加卡牌」搜索并加入卡牌',
  extra: '额外卡组还是空的，切换到「添加卡牌」搜索融合 / 同调 / 超量 / 连接怪兽加入',
  side: '副卡组还是空的，切换到「添加卡牌」搜索并加入副卡组卡牌',
}

const RANGE_KEYS: [NumKey, NumKey][] = [
  ['levelMin', 'levelMax'],
  ['rankMin', 'rankMax'],
  ['atkMin', 'atkMax'],
  ['defMin', 'defMax'],
  ['scaleMin', 'scaleMax'],
]

function numberOrUndefined(raw: string): number | undefined {
  const t = raw.trim()
  if (!t) return undefined
  const n = Number(t)
  return Number.isFinite(n) ? Math.trunc(n) : undefined
}

function toggleItem<T>(list: readonly T[], v: T): T[] {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v]
}

function buildSearchFilter(query: string, f: FilterState): CardSearchFilter {
  const out: CardSearchFilter = { excludeTokens: true }
  const q = query.trim()
  if (q) out.text = q
  if (f.kinds.length) out.kinds = f.kinds
  if (f.monsterTypes.length) out.monsterTypes = f.monsterTypes
  if (f.races.length) out.races = f.races
  if (f.attributes.length) out.attributes = f.attributes
  const levelMin = numberOrUndefined(f.levelMin)
  const levelMax = numberOrUndefined(f.levelMax)
  if (levelMin !== undefined) out.levelMin = levelMin
  if (levelMax !== undefined) out.levelMax = levelMax
  const rankMin = numberOrUndefined(f.rankMin)
  const rankMax = numberOrUndefined(f.rankMax)
  if (rankMin !== undefined) out.rankExtentMin = rankMin
  if (rankMax !== undefined) out.rankExtentMax = rankMax
  const atkMin = numberOrUndefined(f.atkMin)
  const atkMax = numberOrUndefined(f.atkMax)
  if (atkMin !== undefined) out.atkMin = atkMin
  if (atkMax !== undefined) out.atkMax = atkMax
  const defMin = numberOrUndefined(f.defMin)
  const defMax = numberOrUndefined(f.defMax)
  if (defMin !== undefined) out.defMin = defMin
  if (defMax !== undefined) out.defMax = defMax
  const scaleMin = numberOrUndefined(f.scaleMin)
  const scaleMax = numberOrUndefined(f.scaleMax)
  if (scaleMin !== undefined) out.scaleMin = scaleMin
  if (scaleMax !== undefined) out.scaleMax = scaleMax
  if (f.spellSubtypes.length) out.spellSubtypes = f.spellSubtypes
  if (f.trapSubtypes.length) out.trapSubtypes = f.trapSubtypes
  if (f.setcode !== '') {
    const sc = Number(f.setcode)
    if (Number.isFinite(sc)) out.setcodes = [sc]
  }
  if (f.ot !== '') {
    const ot = Number(f.ot)
    if (Number.isFinite(ot)) out.ot = ot
  }
  return out
}

function countActiveFilters(f: FilterState): number {
  let n = 0
  if (f.kinds.length) n++
  if (f.monsterTypes.length) n++
  if (f.races.length) n++
  if (f.attributes.length) n++
  for (const [a, b] of RANGE_KEYS) {
    if (f[a].trim() !== '' || f[b].trim() !== '') n++
  }
  if (f.spellSubtypes.length) n++
  if (f.trapSubtypes.length) n++
  if (f.setcode !== '') n++
  if (f.ot !== '') n++
  return n
}

export function DeckEditorPage(props: { deckId: string }) {
  const { deckId } = props
  const db = useAppStore((s) => s.db)
  const lflists = useAppStore((s) => s.lflists)
  const unlimitedMaxCopies = useAppStore((s) => s.settings.unlimitedMaxCopies)
  const loaded = useDecksStore((s) => s.loaded)
  const wide = useMediaQuery(EDITOR_WIDE_QUERY)

  const [deck, setDeck] = useState<Deck | null>(() => useDecksStore.getState().getDeck(deckId) ?? null)
  const [missing, setMissing] = useState(false)

  const [tab, setTab] = useState<Tab>('main')
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'error'>('saved')

  const [legalityMode, setLegalityMode] = useState<LegalityMode>('standard')
  const [lflistId, setLflistId] = useState('')
  const [legalityOpen, setLegalityOpen] = useState(false)
  const legalityInitForRef = useRef<string | null>(null)

  const [menuOpen, setMenuOpen] = useState(false)
  const [menuView, setMenuView] = useState<'main' | 'sort'>('main')
  const [renameOpen, setRenameOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [importMode, setImportMode] = useState<'ydk' | 'text' | 'ydke' | null>(null)
  const [exportData, setExportData] = useState<{ title: string; filename: string; text: string } | null>(null)
  const [rowMenu, setRowMenu] = useState<{ code: number; section: DeckSection } | null>(null)
  const [detailCode, setDetailCode] = useState<number | null>(null)

  const [queryInput, setQueryInput] = useState('')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<CardSort>('code')
  const [filterState, setFilterState] = useState<FilterState>(emptyFilterState)
  const [filterOpen, setFilterOpen] = useState(false)
  const searchInputRef = useRef<HTMLInputElement>(null)

  // ---- 自动保存 ----
  const deckRef = useRef<Deck | null>(deck)
  const dirtyRef = useRef(false)
  const timerRef = useRef<number | null>(null)
  const chainRef = useRef<Promise<void>>(Promise.resolve())
  const pendingRef = useRef(0)
  const removedRef = useRef(false)
  const mountedRef = useRef(true)

  const enqueueSave = useCallback((snapshot: Deck, live: boolean) => {
    pendingRef.current += 1
    chainRef.current = chainRef.current.then(async () => {
      try {
        await useDecksStore.getState().save(snapshot)
        pendingRef.current -= 1
        if (live && mountedRef.current && pendingRef.current === 0 && !dirtyRef.current) setSaveStatus('saved')
      } catch (e) {
        pendingRef.current -= 1
        dirtyRef.current = true
        if (live && mountedRef.current) {
          setSaveStatus('error')
          toast(e instanceof Error ? `保存失败：${e.message}` : '保存失败', true)
        }
      }
    })
  }, [])

  const flushSave = useCallback((): Promise<void> => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
    if (dirtyRef.current && deckRef.current && !removedRef.current) {
      dirtyRef.current = false
      const snapshot = deckRef.current
      if (mountedRef.current) setSaveStatus('saving')
      enqueueSave(snapshot, true)
    }
    return chainRef.current
  }, [enqueueSave])

  const scheduleSave = useCallback(() => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      void flushSave()
    }, SAVE_DEBOUNCE_MS)
  }, [flushSave])

  const commitDeck = useCallback((next: Deck) => {
    deckRef.current = next
    setDeck(next)
    dirtyRef.current = true
    setSaveStatus('saving')
    scheduleSave()
  }, [scheduleSave])

  // 初始化：必要时读取卡组列表，找到卡组后记录最近使用
  useEffect(() => {
    let cancelled = false
    void (async () => {
      const store = useDecksStore.getState()
      if (!store.loaded) await store.load()
      if (cancelled) return
      const found = useDecksStore.getState().getDeck(deckId)
      if (found) {
        if (!deckRef.current && !dirtyRef.current && !removedRef.current) {
          deckRef.current = found
          setDeck(found)
        }
        void useDecksStore.getState().markRecent(deckId)
      } else if (!deckRef.current && !removedRef.current) {
        setMissing(true)
      }
    })()
    return () => { cancelled = true }
  }, [deckId])

  // 页面隐藏 / 卸载时刷新尚未写入的修改
  useEffect(() => {
    mountedRef.current = true
    const onHide = () => { void flushSave() }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') onHide()
    }
    window.addEventListener('pagehide', onHide)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      mountedRef.current = false
      window.removeEventListener('pagehide', onHide)
      document.removeEventListener('visibilitychange', onVisibility)
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
      if (dirtyRef.current && deckRef.current && !removedRef.current) {
        dirtyRef.current = false
        enqueueSave(deckRef.current, false)
      }
    }
  }, [enqueueSave, flushSave])

  const effectiveLflistId = useMemo(() => {
    if (lflistId && lflists.some((l) => l.id === lflistId)) return lflistId
    // 默认标准构筑 + OCG 卡表（与卡组列表的回退规则一致）
    return pickOcgLflist(lflists)?.id ?? ''
  }, [lflistId, lflists])

  // 初始化该卡组保存的合法性检查模式 / 禁限卡表；
  // 旧卡组若没有保存过，则沿用一次旧的全局设置（若有）并写回卡组，从此每份卡组独立记忆自己的选择。
  useEffect(() => {
    if (!deck || !lflists.length) return
    if (legalityInitForRef.current === deck.id) return
    legalityInitForRef.current = deck.id
    if (deck.legalityMode !== undefined || deck.lflistId !== undefined) {
      setLegalityMode(deck.legalityMode ?? 'standard')
      setLflistId(deck.lflistId ?? '')
      return
    }
    let cancelled = false
    void (async () => {
      let saved: { mode?: string; lflistId?: string } | null = null
      try {
        saved = await settingsRepo.getSetting<{ mode?: string; lflistId?: string } | null>(DECK_EDITOR_LEGALITY_KEY, null)
      } catch {
        // 忽略读取失败，使用默认值
      }
      if (cancelled) return
      const mode: LegalityMode = saved && (saved.mode === 'standard' || saved.mode === 'unlimited' || saved.mode === 'custom')
        ? saved.mode : 'standard'
      const wanted = saved && typeof saved.lflistId === 'string' && saved.lflistId ? saved.lflistId : ''
      const resolvedId = wanted && lflists.some((l) => l.id === wanted) ? wanted : (pickOcgLflist(lflists)?.id ?? '')
      setLegalityMode(mode)
      setLflistId(resolvedId)
      const cur = deckRef.current
      if (cur && cur.id === deck.id && !removedRef.current) {
        commitDeck({ ...cur, legalityMode: mode, lflistId: resolvedId })
      }
    })()
    return () => { cancelled = true }
  }, [deck, lflists, commitDeck])

  const applyDeckLegality = useCallback((nextMode: LegalityMode, nextLflistId: string) => {
    setLegalityMode(nextMode)
    setLflistId(nextLflistId)
    const cur = deckRef.current
    if (cur && !removedRef.current) {
      commitDeck({ ...cur, legalityMode: nextMode, lflistId: nextLflistId || null })
    }
  }, [commitDeck])

  // 搜索输入防抖
  useEffect(() => {
    const t = window.setTimeout(() => setQuery(queryInput), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(t)
  }, [queryInput])

  const standardLflist = useMemo(() => getLflist(lflists, effectiveLflistId), [lflists, effectiveLflistId])

  const report = useMemo(() => {
    if (!deck || !db) return null
    return checkDeck(deck, db, {
      mode: legalityMode,
      lflist: legalityMode === 'standard' ? standardLflist : null,
      maxSameName: legalityMode === 'unlimited' ? unlimitedMaxCopies : undefined,
    })
  }, [deck, db, legalityMode, standardLflist, unlimitedMaxCopies])

  const maxCopies = maxCopiesForMode(legalityMode, unlimitedMaxCopies)

  const searchFilter = useMemo(() => buildSearchFilter(query, filterState), [query, filterState])
  const activeFilterCount = useMemo(() => countActiveFilters(filterState), [filterState])

  const results = useMemo<{ total: number; codes: number[] }>(() => {
    if (!db) return { total: 0, codes: [] }
    return db.search(searchFilter, { sort, limit: SEARCH_LIMIT })
  }, [db, searchFilter, sort])

  const resetKey = useMemo(() => JSON.stringify([
    query,
    sort,
    filterState.kinds,
    filterState.monsterTypes,
    filterState.races.map((r) => r.toString()),
    filterState.attributes,
    filterState.levelMin, filterState.levelMax,
    filterState.rankMin, filterState.rankMax,
    filterState.atkMin, filterState.atkMax,
    filterState.defMin, filterState.defMax,
    filterState.scaleMin, filterState.scaleMax,
    filterState.spellSubtypes, filterState.trapSubtypes,
    filterState.setcode, filterState.ot,
  ]), [query, sort, filterState])

  const deckCounts = useMemo(() => {
    const m = new Map<number, number>()
    if (!deck) return m
    for (const c of deck.main) m.set(c, (m.get(c) ?? 0) + 1)
    for (const c of deck.extra) m.set(c, (m.get(c) ?? 0) + 1)
    for (const c of deck.side) m.set(c, (m.get(c) ?? 0) + 1)
    return m
  }, [deck])

  const detailCounts = useMemo(() => {
    if (!deck || detailCode === null) return undefined
    return {
      main: deck.main.filter((c) => c === detailCode).length,
      extra: deck.extra.filter((c) => c === detailCode).length,
      side: deck.side.filter((c) => c === detailCode).length,
    }
  }, [deck, detailCode])

  // 卡组不存在 / 尚未读取完成
  if (!deck || !db) {
    const notFound = loaded && (missing || !useDecksStore.getState().getDeck(deckId))
    return (
      <div className="page">
        <div className="page-header">
          <button type="button" className="btn ghost icon" aria-label="返回卡组管理" onClick={() => navigate('/decks')}><Icon name="chevron-left" size={18} /></button>
          <h1>{notFound ? '卡组不存在' : '卡组编辑'}</h1>
        </div>
        <div className="empty">
          <div className="big"><Icon name={notFound ? 'cards' : 'clock'} size={32} /></div>
          <div>{notFound ? '未找到该卡组，可能已被删除。' : '正在读取卡组…'}</div>
          {notFound && <button type="button" className="btn primary" onClick={() => navigate('/decks')}>返回卡组管理</button>}
        </div>
      </div>
    )
  }

  // ---- 以下 deck / db 均非空 ----

  const saveLabel = saveStatus === 'saved' ? '已自动保存' : saveStatus === 'error' ? '保存失败（可在菜单中重试）' : '保存中…'
  const legalityOk = report?.ok ?? false
  const legalityErrors = report?.errors.length ?? 0
  // 宽屏两栏下左侧始终是分节列表（'search' 只是窄屏/竖屏的切换标签）；'search' 状态下回退到主卡组
  const listTab: DeckSection = tab === 'search' ? 'main' : tab
  const rowGroups = groupSection(deck[listTab])
  // 窄屏切到「添加卡牌」标签页；宽屏搜索面板常驻，点击仅聚焦搜索框
  const focusSearch = () => {
    if (!wide) {
      setTab('search')
      return
    }
    searchInputRef.current?.focus()
  }

  const handleBack = async () => {
    await flushSave()
    navigate('/decks')
  }

  const handlePractice = async () => {
    setMenuOpen(false)
    await flushSave()
    await useDecksStore.getState().markRecent(deckId)
    navigate('/practice')
  }

  const saveNow = async () => {
    setMenuOpen(false)
    if (!deckRef.current || removedRef.current) return
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
    dirtyRef.current = false
    setSaveStatus('saving')
    const snapshot = deckRef.current
    const p = chainRef.current.then(() => useDecksStore.getState().save(snapshot))
    chainRef.current = p.then(() => undefined, () => undefined)
    try {
      await p
      if (mountedRef.current) {
        if (pendingRef.current === 0 && !dirtyRef.current) setSaveStatus('saved')
        toast('已保存')
      }
    } catch (e) {
      dirtyRef.current = true
      if (mountedRef.current) {
        setSaveStatus('error')
        toast(e instanceof Error ? `保存失败：${e.message}` : '保存失败', true)
      }
    }
  }

  const handleRename = (name: string) => {
    setRenameOpen(false)
    const cur = deckRef.current
    if (!cur) return
    const trimmed = name.trim()
    if (!trimmed || trimmed === cur.name) return
    commitDeck(touchDeck({ ...cur, name: trimmed }))
  }

  const handleDuplicate = async () => {
    setMenuOpen(false)
    await flushSave()
    try {
      const copy = await useDecksStore.getState().duplicate(deckId)
      if (!copy) {
        toast('复制失败：卡组不存在', true)
        return
      }
      toast(`已复制为「${copy.name}」`)
      navigate(`/decks/${encodeURIComponent(copy.id)}`)
    } catch (e) {
      toast(e instanceof Error ? e.message : '复制卡组失败', true)
    }
  }

  const handleDelete = async () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
    removedRef.current = true
    dirtyRef.current = false
    try {
      // 等待可能仍在进行的自动保存结束，避免删除后又被写回
      await chainRef.current
      await useDecksStore.getState().remove(deckId)
      setDeleteOpen(false)
      toast('已删除卡组')
      navigate('/decks')
    } catch (e) {
      removedRef.current = false
      dirtyRef.current = true
      throw e
    }
  }

  const applySort = (key: DeckSortKey) => {
    const cur = deckRef.current
    if (!cur) return
    commitDeck(touchDeck({ ...cur, main: sortDeckSection(cur.main, db, key) }))
    setMenuOpen(false)
    setMenuView('main')
    toast('已重新排序主卡组')
  }

  const openExport = (kind: 'ydk' | 'text' | 'ydke') => {
    const cur = deckRef.current ?? deck
    const base = safeFileName(cur.name, 'deck')
    if (kind === 'ydk') {
      setExportData({ title: '导出 YDK', filename: `${base}.ydk`, text: exportYdk(cur, db) })
    } else if (kind === 'ydke') {
      setExportData({ title: '导出 YDKE 卡组码', filename: `${base}.ydke.txt`, text: exportYdke(cur) })
    } else {
      setExportData({ title: '导出卡组文本', filename: `${base}.txt`, text: exportDeckText(cur, db) })
    }
    setMenuOpen(false)
  }

  const handleReplace = async (parsed: ParsedDeckText) => {
    const cur = deckRef.current
    if (!cur) return
    const next: Deck = {
      ...cur,
      main: [...parsed.main],
      extra: [...parsed.extra],
      side: [...parsed.side],
      coverCode: cur.coverCode || parsed.main[0] || parsed.extra[0] || 0,
      updatedAt: Math.max(Date.now(), cur.updatedAt + 1),
    }
    commitDeck(next)
    setImportMode(null)
    setMenuView('main')
    toast(`已替换卡组内容（主 ${parsed.main.length} / 额外 ${parsed.extra.length} / 副 ${parsed.side.length}）`)
  }

  const changeCount = (code: number, section: DeckSection, delta: 1 | -1) => {
    const cur = deckRef.current
    if (!cur) return
    const current = cur[section].filter((c) => c === code).length
    const next = setCardCountInDeck(cur, code, section, current + delta, db, { maxCopies })
    if (next === cur) {
      if (delta > 0) toast('已达到同名卡上限', true)
      return
    }
    commitDeck(next)
  }

  const removeOne = (code: number, section: DeckSection) => {
    const cur = deckRef.current
    if (!cur) return
    const next = removeCardFromDeck(cur, code, section)
    if (next === cur) return
    commitDeck(next)
  }

  const moveRow = (code: number, section: DeckSection, dir: -1 | 1) => {
    const cur = deckRef.current
    if (!cur) return
    const next = moveCardGroup(cur, code, section, dir)
    if (next === cur) return
    commitDeck(next)
  }

  const handleAdd = (code: number) => {
    const cur = deckRef.current
    if (!cur) return
    const card = db.get(code)
    if (!card) {
      toast(`未知卡牌 ID ${code}`, true)
      return
    }
    const section: DeckSection = isExtraDeckMonster(card.type) ? 'extra' : 'main'
    const res = addCardToDeck(cur, code, section, db, { maxCopies })
    if (!res.added) {
      toast(res.reason ?? '已达到同名卡上限', true)
      return
    }
    commitDeck(res.deck)
  }

  const statsBar = (
    <div className="deck-stats deck-stats-wrap">
      <span className="chip">主卡组 {deck.main.length}/40–60</span>
      <span className="chip">额外 {deck.extra.length}/15</span>
      <span className="chip">副卡组 {deck.side.length}/15</span>
      <button
        type="button"
        className={`chip chip-btn ${legalityOk ? 'green' : 'red'}`}
        data-testid="legality-chip"
        aria-label="查看合法性检查"
        onClick={() => setLegalityOpen(true)}
      >{legalityOk ? '合规' : `不合规 · ${legalityErrors} 项问题`}</button>
      <span className="chip" data-testid="legality-lflist-chip">
        {legalityMode === 'standard' && standardLflist ? `${standardLflist.name} · ${standardLflist.date}` : MODE_LABELS[legalityMode]}
      </span>
    </div>
  )

  // 标签高亮：窄屏跟随 tab（含「添加卡牌」），宽屏始终高亮当前分节
  const uiTab: Tab = wide ? listTab : tab
  const tabsBar = (
    <div className="tabs deck-tabs" role="tablist" aria-label="卡组分节">
      <button
        type="button" role="tab" aria-selected={uiTab === 'main'} className={uiTab === 'main' ? 'active' : ''}
        data-testid="tab-main" onClick={() => setTab('main')}
      >主卡组<span className="badge">{deck.main.length}</span></button>
      <button
        type="button" role="tab" aria-selected={uiTab === 'extra'} className={uiTab === 'extra' ? 'active' : ''}
        data-testid="tab-extra" onClick={() => setTab('extra')}
      >额外卡组<span className="badge">{deck.extra.length}</span></button>
      <button
        type="button" role="tab" aria-selected={uiTab === 'side'} className={uiTab === 'side' ? 'active' : ''}
        data-testid="tab-side" onClick={() => setTab('side')}
      >副卡组<span className="badge">{deck.side.length}</span></button>
      <button
        type="button" role="tab" aria-selected={uiTab === 'search'} className={uiTab === 'search' ? 'active' : ''}
        data-testid="tab-search" onClick={focusSearch}
      >添加卡牌</button>
    </div>
  )

  const searchPanel = (
    <div className="search-panel">
      <div className="search-bar">
        <input
          ref={searchInputRef}
          className="input grow"
          data-testid="search-input"
          type="search"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          placeholder="搜索中文卡名 / 英文卡名 / 卡密"
          aria-label="搜索卡牌"
          value={queryInput}
          onChange={(e) => setQueryInput(e.target.value)}
        />
        <button
          type="button"
          className="btn sm"
          data-testid="filter-btn"
          style={{ flex: 'none', gap: 4 }}
          onClick={() => setFilterOpen(true)}
        >筛选{activeFilterCount > 0 && <span className="badge">{activeFilterCount}</span>}</button>
        <select
          className="select"
          data-testid="sort-select"
          aria-label="排序方式"
          value={sort}
          onChange={(e) => setSort(e.target.value as CardSort)}
          style={{ width: 'auto', flex: 'none', minHeight: 42, padding: '0 28px 0 8px', fontSize: 12.5 }}
        >
          {SORT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.zh}</option>)}
        </select>
      </div>
      <div className="row between" style={{ padding: '6px 12px', gap: 8, flex: 'none' }}>
        <span className="tiny mute ellipsis">
          {results.total > SEARCH_LIMIT ? `共 ${results.total} 条，显示前 ${SEARCH_LIMIT} 条` : `共 ${results.total} 条`}
          {activeFilterCount > 0 ? ` · 已启用 ${activeFilterCount} 项筛选` : ''}
        </span>
        {activeFilterCount > 0 && (
          <button
            type="button"
            className="btn xs ghost"
            style={{ flex: 'none' }}
            onClick={() => setFilterState(emptyFilterState())}
          >清除筛选</button>
        )}
      </div>
      <VirtualList
        className="search-results"
        items={results.codes}
        rowHeight={68}
        resetKey={resetKey}
        empty={
          <div className="empty">
            <div className="big"><Icon name="search" size={32} /></div>
            <div>没有找到匹配的卡牌</div>
            <div className="tiny mute">试试更换关键词或清除部分筛选条件</div>
          </div>
        }
        renderRow={(code) => {
          const card = db.get(code)
          const type = card?.type ?? 0
          const cnt = deckCounts.get(code) ?? 0
          const name = db.name(code)
          return (
            <div key={code} className="result-row deck-result-row">
              <button
                type="button"
                className="deck-result-main"
                data-testid="search-result-row"
                aria-label={`将 ${name} 加入卡组`}
                onClick={() => handleAdd(code)}
              >
                <div className="mini"><CardFace db={db} code={code} /></div>
                <TypeDot type={type} />
                <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <div className="row" style={{ gap: 6, minWidth: 0 }}>
                    <span className="ellipsis" style={{ fontWeight: 700, fontSize: 13.5, flex: 1, minWidth: 0 }}>{name}</span>
                    {cnt > 0 && (
                      <span className="chip gold" style={{ padding: '0 6px', fontSize: 10.5, lineHeight: '17px', flex: 'none' }}>卡组中 {cnt}</span>
                    )}
                  </div>
                  <div className="ellipsis small muted">{searchResultSubLine(db, code)}</div>
                </div>
              </button>
              <button
                type="button"
                className="btn ghost icon sm deck-result-info"
                data-testid="card-info-btn"
                aria-label={`${name} 的卡牌详情`}
                onClick={() => setDetailCode(code)}
              ><Icon name="info" size={16} /></button>
              <button
                type="button"
                className="add-btn"
                data-testid="add-card-btn"
                aria-label={`将 ${name} 加入卡组`}
                onClick={() => handleAdd(code)}
              ><Icon name="plus" size={16} /></button>
            </div>
          )
        }}
      />
    </div>
  )

  const deckBody = (
    <div className="page-body">
      <div className="row between" style={{ marginBottom: 8, gap: 8 }}>
        <div className="small muted ellipsis">
          {SECTION_LABELS[listTab]} · {deck[listTab].length} 张 · 同名卡上限 {maxCopiesLabel(legalityMode, unlimitedMaxCopies)}
        </div>
        <button type="button" className="btn xs" style={{ flex: 'none' }} onClick={focusSearch}><Icon name="plus" size={16} />添加卡牌</button>
      </div>
      {rowGroups.length === 0 ? (
        <div className="empty">
          <div className="big"><Icon name={listTab === 'main' ? 'cards' : listTab === 'extra' ? 'layers' : 'package'} size={32} /></div>
          <div>{EMPTY_HINTS[listTab]}</div>
          <button type="button" className="btn primary" onClick={focusSearch}>去「添加卡牌」</button>
        </div>
      ) : (
        <div className="col deck-row-list" style={{ gap: 8 }}>
          {rowGroups.map((g) => (
            <div key={g.code} className="deck-card-row" data-testid="deck-card-row" data-code={g.code}>
              <div className="thumb"><CardFace db={db} code={g.code} /></div>
              <button
                type="button"
                onClick={() => setDetailCode(g.code)}
                aria-label={`查看 ${db.name(g.code)} 详情`}
                style={{
                  flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 2,
                  padding: '2px 0', background: 'transparent', border: 0, color: 'inherit', textAlign: 'left', borderRadius: 6,
                }}
              >
                <span className="name">{db.name(g.code)}</span>
                <span
                  className="sub"
                  style={{ whiteSpace: 'normal', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}
                >{cardSubLine(db, g.code, g.count)}</span>
              </button>
              <div className="ops">
                <button
                  type="button"
                  data-testid="count-minus"
                  aria-label={`减少一张 ${db.name(g.code)}`}
                  onClick={() => changeCount(g.code, listTab, -1)}
                ><Icon name="minus" size={16} /></button>
                <span className="cnt">{g.count}</span>
                <button
                  type="button"
                  data-testid="count-plus"
                  aria-label={`增加一张 ${db.name(g.code)}`}
                  onClick={() => changeCount(g.code, listTab, 1)}
                ><Icon name="plus" size={16} /></button>
                <button
                  type="button"
                  data-testid="row-more"
                  aria-label={`${db.name(g.code)} 的更多操作`}
                  onClick={() => setRowMenu({ code: g.code, section: listTab })}
                ><Icon name="more" size={16} /></button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )

  return (
    <div className="page page-editor">
      <div className="page-header">
        <button type="button" className="btn ghost icon" aria-label="返回卡组管理" onClick={() => { void handleBack() }}><Icon name="chevron-left" size={18} /></button>
        <button
          type="button"
          data-testid="deck-name"
          title="点击重命名"
          onClick={() => setRenameOpen(true)}
          style={{
            flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 0,
            padding: '2px 4px', background: 'transparent', border: 0, color: 'inherit', textAlign: 'left', borderRadius: 8,
          }}
        >
          <span className="ellipsis" style={{ fontWeight: 700, fontSize: 15.5, maxWidth: '100%' }}>
            {deck.name} <span className="mute" style={{ fontWeight: 400, fontSize: 12, display: 'inline-flex' }}><Icon name="edit" size={12} /></span>
          </span>
          <span
            className="tiny mute"
            data-testid="save-status"
            style={{ color: saveStatus === 'error' ? '#ef9a9d' : undefined }}
          >{saveLabel}</span>
        </button>
        <button
          type="button"
          className="btn ghost icon"
          data-testid="menu-btn"
          aria-label="卡组菜单"
          onClick={() => {
            setMenuView('main')
            setMenuOpen(true)
          }}
        ><Icon name="menu" size={18} /></button>
      </div>

      {wide ? (
        <div className="editor-panes">
          <div className="editor-pane editor-pane-deck">
            {statsBar}
            {tabsBar}
            {deckBody}
          </div>
          <div className="editor-pane editor-pane-search">
            {searchPanel}
          </div>
        </div>
      ) : (
        <>
          {statsBar}
          {tabsBar}
          {tab === 'search' ? searchPanel : deckBody}
        </>
      )}

      {/* 单张卡牌的更多操作 */}
      <Sheet open={rowMenu !== null} title={rowMenu ? db.name(rowMenu.code) : ''} onClose={() => setRowMenu(null)}>
        {rowMenu && (() => {
          const groups = groupSection(deck[rowMenu.section])
          const idx = groups.findIndex((g) => g.code === rowMenu.code)
          const count = idx >= 0 ? groups[idx].count : 0
          return (
            <div className="col">
              <div className="small muted">{SECTION_LABELS[rowMenu.section]} · 当前投入 {count} 张</div>
              <div className="btn-col">
                <button
                  type="button"
                  className="btn block deck-press"
                  data-testid="move-up"
                  disabled={idx <= 0}
                  onClick={() => {
                    moveRow(rowMenu.code, rowMenu.section, -1)
                    setRowMenu(null)
                  }}
                ><Icon name="chevron-up" size={16} />上移一位</button>
                <button
                  type="button"
                  className="btn block deck-press"
                  data-testid="move-down"
                  disabled={idx < 0 || idx >= groups.length - 1}
                  onClick={() => {
                    moveRow(rowMenu.code, rowMenu.section, 1)
                    setRowMenu(null)
                  }}
                ><Icon name="chevron-down" size={16} />下移一位</button>
                <button
                  type="button"
                  className="btn block danger deck-press"
                  data-testid="remove-one"
                  onClick={() => {
                    removeOne(rowMenu.code, rowMenu.section)
                    setRowMenu(null)
                  }}
                ><Icon name="x" size={16} />移除一张</button>
                <button
                  type="button"
                  className="btn block deck-press"
                  onClick={() => {
                    const c = rowMenu.code
                    setRowMenu(null)
                    setDetailCode(c)
                  }}
                ><Icon name="info" size={16} />查看卡牌详情</button>
              </div>
            </div>
          )
        })()}
      </Sheet>

      {/* 合法性与构筑检查 */}
      <Sheet open={legalityOpen} title="合法性与构筑检查" onClose={() => setLegalityOpen(false)}>
        {report && (
          <div className="col">
            <div className="seg" role="group" aria-label="检查模式">
              {(Object.keys(MODE_LABELS) as LegalityMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  data-testid={`legality-mode-${m}`}
                  className={legalityMode === m ? 'active' : ''}
                  aria-pressed={legalityMode === m}
                  onClick={() => applyDeckLegality(m, effectiveLflistId || (pickOcgLflist(lflists)?.id ?? ''))}
                >{MODE_LABELS[m]}</button>
              ))}
            </div>
            {legalityMode === 'standard' && (
              <div className="field">
                <label htmlFor="legality-lflist">禁限卡表</label>
                <select
                  id="legality-lflist"
                  className="select"
                  data-testid="legality-lflist-select"
                  value={effectiveLflistId}
                  onChange={(e) => applyDeckLegality(legalityMode, e.target.value)}
                >
                  {lflists.map((l) => <option key={l.id} value={l.id}>{l.name} · {l.date}</option>)}
                  {lflists.length === 0 && <option value="">（暂无禁限卡表数据）</option>}
                </select>
                {standardLflist && (
                  <div className="tiny mute">当前使用：{lflistSummary(standardLflist)}。未列出的卡默认最多投入 3 张。</div>
                )}
              </div>
            )}
            {legalityMode === 'unlimited' && (
              <div className="small muted">无禁限卡表，同名卡上限遵循设置（0 表示不限）</div>
            )}
            {legalityMode === 'custom' && (
              <div className="small muted">自定义练习不检查禁限卡表与同名卡上限，仅检查：主卡组至少 1 张、额外卡组不超过 15 张、副卡组不超过 15 张。</div>
            )}
            <div className="chips">
              <span className="chip">主卡组 {report.stats.main}</span>
              <span className="chip">额外 {report.stats.extra}</span>
              <span className="chip">副卡组 {report.stats.side}</span>
              <span className="chip">最大同名投入 {report.stats.maxCopies}</span>
            </div>
            <div
              className="card-box small"
              style={report.ok
                ? { color: 'var(--green)', borderColor: 'rgba(76, 195, 138, 0.4)' }
                : { color: '#ef9a9d', borderColor: 'rgba(229, 72, 77, 0.42)' }}
            >
              {report.ok
                ? `✓ 符合「${MODE_LABELS[legalityMode]}」的构筑要求${report.warnings.length > 0 ? `，另有 ${report.warnings.length} 条提醒` : ''}。`
                : `当前有 ${report.errors.length} 项问题需要处理${report.warnings.length > 0 ? `，另有 ${report.warnings.length} 条提醒` : ''}。`}
            </div>
            {report.errors.length > 0 && (
              <div>
                <div className="section-title" style={{ color: '#ef9a9d', margin: '4px 2px 6px' }}>错误 · {report.errors.length} 项</div>
                <div className="list" style={{ gap: 6 }}>
                  {report.errors.map((e, i) => (
                    <div
                      key={`err-${i}`}
                      className="list-row"
                      style={{ padding: '8px 10px', background: 'rgba(229, 72, 77, 0.08)', borderColor: 'rgba(229, 72, 77, 0.36)' }}
                    >
                      <span className="small" style={{ color: '#ef9a9d', lineHeight: 1.5 }}>{e.message}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {report.warnings.length > 0 && (
              <div>
                <div className="section-title" style={{ color: 'var(--gold)', margin: '4px 2px 6px' }}>提醒 · {report.warnings.length} 条</div>
                <div className="list" style={{ gap: 6 }}>
                  {report.warnings.map((w, i) => (
                    <div
                      key={`warn-${i}`}
                      className="list-row"
                      style={{ padding: '8px 10px', background: 'rgba(210, 160, 74, 0.08)', borderColor: 'rgba(210, 160, 74, 0.4)' }}
                    >
                      <span className="small" style={{ color: '#e3b765', lineHeight: 1.5 }}>{w.message}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Sheet>

      {/* 卡组菜单 */}
      <Sheet
        open={menuOpen}
        title={menuView === 'sort' ? '排序主卡组' : '卡组操作'}
        onClose={() => {
          setMenuOpen(false)
          setMenuView('main')
        }}
      >
        {menuView === 'sort' ? (
          <div className="col">
            <div className="tiny mute">选择排序方式后，主卡组会按该规则重新排列（相同卡牌的副本排在一起）。</div>
            <div className="list">
              {MAIN_SORT_OPTIONS.map((o) => (
                <button
                  key={o.key}
                  type="button"
                  className="list-row deck-press"
                  data-testid={`sort-option-${o.key}`}
                  onClick={() => applySort(o.key)}
                >
                  <span className="grow">{o.zh}</span>
                  <Icon name="chevron-right" size={16} className="mute" />
                </button>
              ))}
            </div>
            <button type="button" className="btn ghost" data-testid="menu-sort-back" onClick={() => setMenuView('main')}><Icon name="chevron-left" size={16} />返回</button>
          </div>
        ) : (
          <div className="col">
            <div className="list">
              <button
                type="button"
                className="list-row deck-press"
                data-testid="menu-rename"
                onClick={() => {
                  setMenuOpen(false)
                  setRenameOpen(true)
                }}
              ><Icon name="edit" size={16} /><span className="grow">重命名</span><Icon name="chevron-right" size={16} className="mute" /></button>
              <button
                type="button"
                className="list-row deck-press"
                data-testid="menu-duplicate"
                onClick={() => { void handleDuplicate() }}
              ><Icon name="copy" size={16} /><span className="grow">复制卡组</span><Icon name="chevron-right" size={16} className="mute" /></button>
              <button
                type="button"
                className="list-row deck-press"
                data-testid="menu-delete"
                onClick={() => {
                  setMenuOpen(false)
                  setDeleteOpen(true)
                }}
              ><Icon name="trash" size={16} /><span className="grow" style={{ color: '#ef9a9d' }}>删除卡组</span><Icon name="chevron-right" size={16} className="mute" /></button>
            </div>

            <div className="section-title" style={{ margin: '6px 2px 0' }}>导入 / 导出</div>
            <div className="list">
              <button
                type="button"
                className="list-row deck-press"
                data-testid="menu-import-ydk"
                onClick={() => {
                  setMenuOpen(false)
                  setImportMode('ydk')
                }}
              ><span className="grow">导入 YDK（替换当前卡组）</span><Icon name="chevron-right" size={16} className="mute" /></button>
              <button
                type="button"
                className="list-row deck-press"
                data-testid="menu-import-text"
                onClick={() => {
                  setMenuOpen(false)
                  setImportMode('text')
                }}
              ><span className="grow">导入卡组文本（替换当前卡组）</span><Icon name="chevron-right" size={16} className="mute" /></button>
              <button
                type="button"
                className="list-row deck-press"
                data-testid="menu-import-ydke"
                onClick={() => {
                  setMenuOpen(false)
                  setImportMode('ydke')
                }}
              ><span className="grow">导入 YDKE 卡组码（替换当前卡组）</span><Icon name="chevron-right" size={16} className="mute" /></button>
              <button
                type="button"
                className="list-row deck-press"
                data-testid="menu-export-ydk"
                onClick={() => openExport('ydk')}
              ><span className="grow">导出 YDK</span><Icon name="chevron-right" size={16} className="mute" /></button>
              <button
                type="button"
                className="list-row deck-press"
                data-testid="menu-export-text"
                onClick={() => openExport('text')}
              ><span className="grow">导出卡组文本</span><Icon name="chevron-right" size={16} className="mute" /></button>
              <button
                type="button"
                className="list-row deck-press"
                data-testid="menu-export-ydke"
                onClick={() => openExport('ydke')}
              ><span className="grow">导出 YDKE 卡组码</span><Icon name="chevron-right" size={16} className="mute" /></button>
            </div>

            <div className="section-title" style={{ margin: '6px 2px 0' }}>整理 / 保存 / 练习</div>
            <div className="list">
              <button
                type="button"
                className="list-row deck-press"
                data-testid="menu-sort"
                onClick={() => setMenuView('sort')}
              ><span className="grow">排序主卡组</span><Icon name="chevron-right" size={16} className="mute" /></button>
              <button
                type="button"
                className="list-row deck-press"
                data-testid="menu-save"
                onClick={() => { void saveNow() }}
              ><span className="grow">立即保存</span><span className="tiny mute">写入本机</span></button>
              <button
                type="button"
                className="list-row deck-press"
                data-testid="menu-to-practice"
                onClick={() => { void handlePractice() }}
              ><span className="grow">以此卡组开始练习</span><Icon name="chevron-right" size={16} className="mute" /></button>
            </div>
          </div>
        )}
      </Sheet>

      {/* 筛选面板 */}
      <DeckFilterSheet
        open={filterOpen}
        value={filterState}
        onChange={setFilterState}
        onClose={() => setFilterOpen(false)}
        db={db}
      />

      {/* 重命名 / 删除确认 / 导入 / 导出 / 卡牌详情 */}
      <RenameModal
        open={renameOpen}
        initial={deck.name}
        confirmLabel="保存名称"
        confirmTestId="rename-confirm-btn"
        onClose={() => setRenameOpen(false)}
        onConfirm={handleRename}
      />
      <ConfirmModal
        open={deleteOpen}
        title="删除卡组"
        danger
        confirmLabel="删除"
        confirmTestId="delete-confirm-btn"
        message={<>确定要删除卡组「<b>{deck.name}</b>」吗？删除后无法恢复。</>}
        onClose={() => setDeleteOpen(false)}
        onConfirm={handleDelete}
      />
      <DeckImportSheet
        open={importMode !== null}
        mode={importMode ?? 'ydk'}
        onClose={() => {
          setImportMode(null)
          setMenuView('main')
        }}
        onConfirm={handleReplace}
      />
      <ExportSheet
        open={exportData !== null}
        title={exportData?.title ?? '导出卡组'}
        text={exportData?.text ?? ''}
        filename={exportData?.filename ?? 'deck.txt'}
        onClose={() => setExportData(null)}
      />
      <CardDetailSheet
        open={detailCode !== null}
        code={detailCode ?? 0}
        counts={detailCounts}
        onClose={() => setDetailCode(null)}
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// 筛选面板（卡牌大类 / 怪兽类型 / 属性 / 种族 / 数值范围 / 魔法陷阱子类型 / 系列 / OT）
// ---------------------------------------------------------------------------

function DeckFilterSheet(props: {
  open: boolean
  value: FilterState
  onChange: (next: FilterState) => void
  onClose: () => void
  db: CardDatabase
}) {
  const { value: f, onChange, db } = props
  const setcodes = useMemo(() => db.allSetLabels(), [db])

  const patch = (p: Partial<FilterState>) => onChange({ ...f, ...p })
  const setNum = (key: NumKey, v: string) => {
    const next = { ...f }
    next[key] = v
    onChange(next)
  }

  const range = (label: string, minKey: NumKey, maxKey: NumKey) => (
    <div className="field">
      <label>{label}</label>
      <div className="range-row">
        <input
          className="input"
          type="number"
          inputMode="numeric"
          placeholder="最小"
          aria-label={`${label}最小值`}
          value={f[minKey]}
          onChange={(e) => setNum(minKey, e.target.value)}
        />
        <span className="tiny mute">–</span>
        <input
          className="input"
          type="number"
          inputMode="numeric"
          placeholder="最大"
          aria-label={`${label}最大值`}
          value={f[maxKey]}
          onChange={(e) => setNum(maxKey, e.target.value)}
        />
      </div>
    </div>
  )

  return (
    <Sheet
      open={props.open}
      title="筛选卡牌"
      onClose={props.onClose}
      tall
      footer={
        <>
          <button type="button" className="btn" data-testid="filter-reset-btn" onClick={() => onChange(emptyFilterState())}>重置</button>
          <button type="button" className="btn primary grow" data-testid="filter-done-btn" onClick={props.onClose}>完成</button>
        </>
      }
    >
      <div className="filter-grid">
        <div className="field filter-block">
          <label>卡牌大类（满足任一）</label>
          <div className="chips">
            {KIND_OPTIONS.map((o) => {
              const on = f.kinds.includes(o.key)
              return (
                <button
                  key={o.key}
                  type="button"
                  className={`chip chip-btn ${on ? 'active' : ''}`}
                  aria-pressed={on}
                  onClick={() => patch({ kinds: toggleItem(f.kinds, o.key) })}
                >{o.zh}</button>
              )
            })}
          </div>
        </div>

        <div className="field filter-block">
          <label>怪兽类型（满足任一）</label>
          <div className="chips">
            {MONSTER_TYPE_OPTIONS.map((o) => {
              const on = f.monsterTypes.includes(o.bit)
              return (
                <button
                  key={o.bit}
                  type="button"
                  className={`chip chip-btn ${on ? 'active' : ''}`}
                  aria-pressed={on}
                  onClick={() => patch({ monsterTypes: toggleItem(f.monsterTypes, o.bit) })}
                >{o.zh}</button>
              )
            })}
          </div>
        </div>

        <div className="field filter-block">
          <label>属性（满足任一）</label>
          <div className="chips">
            {ATTRIBUTE_LIST.map((a) => {
              const on = f.attributes.includes(a.bit)
              return (
                <button
                  key={a.bit}
                  type="button"
                  className={`chip chip-btn ${on ? 'active' : ''}`}
                  aria-pressed={on}
                  onClick={() => patch({ attributes: toggleItem(f.attributes, a.bit) })}
                >{a.zh}</button>
              )
            })}
          </div>
        </div>

        <div className="field filter-block">
          <label>种族（满足任一）</label>
          <div className="chips">
            {STANDARD_RACES.map((r) => {
              const on = f.races.includes(r.bit)
              return (
                <button
                  key={r.bit.toString()}
                  type="button"
                  className={`chip chip-btn ${on ? 'active' : ''}`}
                  aria-pressed={on}
                  onClick={() => patch({ races: toggleItem(f.races, r.bit) })}
                >{r.zh}</button>
              )
            })}
          </div>
        </div>

        {range('等级', 'levelMin', 'levelMax')}
        {range('阶级 / 连接', 'rankMin', 'rankMax')}
        {range('攻击力', 'atkMin', 'atkMax')}
        {range('守备力', 'defMin', 'defMax')}
        {range('灵摆刻度', 'scaleMin', 'scaleMax')}

        <div className="field filter-block">
          <label>魔法类型（满足任一）</label>
          <div className="chips">
            {SPELL_SUBTYPE_OPTIONS.map((o) => {
              const on = f.spellSubtypes.includes(o.bit)
              return (
                <button
                  key={o.bit}
                  type="button"
                  className={`chip chip-btn ${on ? 'active' : ''}`}
                  aria-pressed={on}
                  onClick={() => patch({ spellSubtypes: toggleItem(f.spellSubtypes, o.bit) })}
                >{o.zh}</button>
              )
            })}
          </div>
        </div>

        <div className="field filter-block">
          <label>陷阱类型（满足任一）</label>
          <div className="chips">
            {TRAP_SUBTYPE_OPTIONS.map((o) => {
              const on = f.trapSubtypes.includes(o.bit)
              return (
                <button
                  key={o.bit}
                  type="button"
                  className={`chip chip-btn ${on ? 'active' : ''}`}
                  aria-pressed={on}
                  onClick={() => patch({ trapSubtypes: toggleItem(f.trapSubtypes, o.bit) })}
                >{o.zh}</button>
              )
            })}
          </div>
        </div>

        <div className="field">
          <label htmlFor="deck-filter-setcode">系列</label>
          <select
            id="deck-filter-setcode"
            className="select"
            value={f.setcode}
            onChange={(e) => patch({ setcode: e.target.value })}
          >
            <option value="">不限</option>
            {setcodes.map((s) => <option key={s.setcode} value={String(s.setcode)}>{s.label}</option>)}
          </select>
        </div>

        <div className="field">
          <label htmlFor="deck-filter-ot">卡片地区（OT）</label>
          <select
            id="deck-filter-ot"
            className="select"
            value={f.ot}
            onChange={(e) => patch({ ot: e.target.value })}
          >
            {OT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.zh}</option>)}
          </select>
        </div>
      </div>
    </Sheet>
  )
}
