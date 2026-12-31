import { Icon } from '../components/Icon'
import { useRecordingStore } from '../recordings/recorder'
import { useMediaQuery, LANDSCAPE_QUERY } from '../hooks/useMediaQuery'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { cardMatchesOpcode, OcgLocation } from 'ocgcore-wasm'
import { useAppStore } from '../app/app-store'
import { navigate } from '../app/router'
import { CardDetailBody, CardDetailSheet, type ActiveEffectInfo } from '../components/CardDetailSheet'
import { CardFace } from '../components/CardFace'
import { Sheet } from '../components/Sheet'
import { toast } from '../components/Toast'
import { ChainFxOverlay } from '../components/ChainFxOverlay'
import { CardPickerSheet } from '../components/CardPickerSheet'
import { ATTRIBUTE_LIST, CardType, PHASE_NAMES, RACE_LIST, cardTypeLabel, positionLabel } from '../cards/constants'
import { toOcgCardData } from '../cards/binary'
import { useDuelStore, type LogEntry } from '../duel/state/store'
import type { CardInstance, CardRef, DuelPrompt, Seat } from '../duel/state/types'
import {
  Response, SelectBattleCMDAction, SelectIdleCMDAction, isPlaceDisabled, type Place,
} from '../duel/protocol/encoder'
import { locationText } from '../duel/log/format'
import { getDuelController } from '../duel/ui/duel-client'
import { DuelCardTile, isFaceDownOnField } from '../duel/ui/DuelCardTile'
import { ActionSheet, LogSheet, MaterialsSheet, ZoneViewerSheet, promptReferencesZone, type CardActionItem, type ZoneKind } from '../duel/ui/DuelSheets'
import { recordRepo } from '../storage'
import type { PracticeRecord } from '../storage'
import { formatEvents } from '../duel/log/format'
import type { TimingMode } from '../duel/controller/practice-config'
import { sumAmountLabel, sumStats, sumPickLimit, isSumSelectionValid } from '../duel/protocol/sum'

const ONFIELD = 0x04 | 0x08 | 0x100

function refMatches(ref: CardRef, inst: CardInstance): boolean {
  return ref.code === inst.code && ref.controller === inst.controller && ref.location === inst.location && ref.sequence === inst.sequence && (ref.overlaySequence ?? 0) === (inst.overlaySequence ?? 0)
}

function locShort(loc: number): string {
  return locationText(loc).replace('区', '').replace('主', '')
}

interface DetailState {
  code: number
  instance?: CardInstance | null
}

export function DuelPage() {
  const db = useAppStore((s) => s.db)!
  const dataVersion = useAppStore((s) => s.version?.dataVersion)
  const appSettings = useAppStore((s) => s.settings)
  const recActive = useRecordingStore((s) => s.active)
  const recNodeCount = useRecordingStore((s) => s.nodeCount)
  const status = useDuelStore((s) => s.status)
  const config = useDuelStore((s) => s.config)
  const snapshot = useDuelStore((s) => s.snapshot)
  const prompt = useDuelStore((s) => s.prompt)
  const promptHint = useDuelStore((s) => s.promptHint)
  const log = useDuelStore((s) => s.log)
  const busy = useDuelStore((s) => s.busy)
  const winner = useDuelStore((s) => s.winner)
  const step = useDuelStore((s) => s.step)
  const history = useDuelStore((s) => s.history)
  const currentIndex = useDuelStore((s) => s.currentIndex)
  const autoFailed = useDuelStore((s) => s.opponentAutoFailed)
  const error = useDuelStore((s) => s.error)

  const [sel, setSel] = useState<number[]>([])
  const [places, setPlaces] = useState<Place[]>([])
  const [counterCounts, setCounterCounts] = useState<number[] | null>(null)
  const [sortOrder, setSortOrder] = useState<number[] | null>(null)
  const [announceSel, setAnnounceSel] = useState<number[]>([])
  const [actionCard, setActionCard] = useState<CardInstance | null>(null)
  const [detail, setDetail] = useState<DetailState | null>(null)
  const isLandscape = useMediaQuery(LANDSCAPE_QUERY)
  // 横屏/桌面左侧常驻的卡牌详情（点击或悬停卡牌更新；竖屏时改用底部弹层）
  const [inspect, setInspect] = useState<DetailState | null>(null)
  // 横屏 MD 风格卡牌操作按钮：记录被点卡牌的位置（视口坐标），按钮显示在卡片左上/右上
  const [actionAnchor, setActionAnchor] = useState<{ left: number; top: number; right: number; bottom: number; width: number; height: number } | null>(null)
  const [mdMenuOpen, setMdMenuOpen] = useState(false)
  const boardRef = useRef<HTMLDivElement | null>(null)
  const [zoneView, setZoneView] = useState<{ seat: Seat; kind: ZoneKind } | null>(null)
  const [matsView, setMatsView] = useState<{ title: string; codes: number[] } | null>(null)
  const [logOpen, setLogOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [announcePickerOpen, setAnnouncePickerOpen] = useState(false)
  const [chainChoiceOpen, setChainChoiceOpen] = useState(false)
  const [pickCollapsed, setPickCollapsed] = useState(false)
  const [specialSummonOpen, setSpecialSummonOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const autoSavedRef = useRef(false)

  const mySeat: Seat = config?.seat ?? 0
  const topSeat = (1 - mySeat) as Seat
  const seatLabel = useCallback((p: number) => (p === mySeat ? '我方' : '对方'), [mySeat])
  const revealOppHand = Boolean(config && (config.revealOpponentHand || config.opponentMode === 'manual'))

  const promptKey = prompt ? `${step}:${prompt.messageType}:${prompt.player}:${prompt.kind}` : `none:${step}`
  useEffect(() => {
    setSel([])
    setPlaces([])
    setCounterCounts(null)
    setSortOrder(null)
    setAnnounceSel([])
    setActionCard(null)
    setAnnouncePickerOpen(false)
    setChainChoiceOpen(false)
    setPickCollapsed(false)
    setSpecialSummonOpen(false)
    setMdMenuOpen(false)
  }, [promptKey])

  // 切回页面或首次进入时加载卡组等
  useEffect(() => { setActionCard(null) }, [busy])
  useEffect(() => { if (!actionCard) { setActionAnchor(null); setMdMenuOpen(false) } }, [actionCard])

  // 横屏：按决斗盘可用高度动态计算格位高度，保证全屏/任意窗口尺寸下一屏完整显示 5 行而不滚动
  useEffect(() => {
    const el = boardRef.current
    if (!isLandscape) { el?.style.removeProperty('--cell-h'); return }
    if (!el) return
    const update = () => {
      const cs = getComputedStyle(el)
      const gap = parseFloat(cs.rowGap) || 4
      const pad = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0)
      const opp = el.querySelector('.duel-hand-opp') as HTMLElement | null
      const oppVisible = Boolean(opp && getComputedStyle(opp).display !== 'none' && opp.offsetHeight > 0)
      const oppH = oppVisible && opp ? opp.offsetHeight : 0
      const items = 5 + (oppVisible ? 1 : 0)
      const avail = el.clientHeight - pad - oppH - gap * (items - 1)
      const h = Math.max(24, Math.min(120, Math.floor(avail / 5)))
      el.style.setProperty('--cell-h', `${h}px`)
    }
    update()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null
    ro?.observe(el)
    window.addEventListener('resize', update)
    return () => { ro?.disconnect(); window.removeEventListener('resize', update) }
  }, [isLandscape, promptKey, snapshot?.turn, status, config])

  const submit = useCallback(async (resp: import('ocgcore-wasm').OcgResponse) => {
    try {
      await getDuelController().submit(resp)
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), true)
    }
  }, [])

  const saveRecord = useCallback(async (silent = false) => {
    const ctrl = getDuelController()
    const replay = ctrl.buildReplayLog()
    const st = useDuelStore.getState()
    if (!replay || !st.config) { if (!silent) toast('没有可保存的记录', true); return }
    setSaving(true)
    try {
      const w = st.snapshot?.winner ?? null
      const result: PracticeRecord['summary']['result'] = !w ? 'aborted' : w.player === st.config.seat ? 'win' : w.player === -1 ? 'draw' : 'lose'
      const now = Date.now()
      const d = new Date(now)
      const pad = (n: number) => String(n).padStart(2, '0')
      const when = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
      const rec: PracticeRecord = {
        id: `rec-${now}-${Math.random().toString(36).slice(2, 8)}`,
        name: `${st.config.deckName0 ?? '己方'} vs ${st.config.deckName1 ?? '对方'} · ${when}`,
        createdAt: now,
        updatedAt: now,
        replay: replay as unknown,
        summary: {
          result,
          turns: st.snapshot?.turn ?? 0,
          actions: replay.responses.length,
          deckName0: st.config.deckName0,
          deckName1: st.config.deckName1,
          note: st.history.length > 1 ? `共 ${st.history.length} 个操作节点` : undefined,
        },
        log: st.log.map((l) => l.text),
      }
      await recordRepo.save(rec)
      if (!silent) toast('练习记录已保存')
    } catch (e) {
      toast(`保存失败：${e instanceof Error ? e.message : String(e)}`, true)
    } finally {
      setSaving(false)
    }
  }, [])

  // 决斗结束自动保存记录
  useEffect(() => {
    if (status === 'ended' && winner && !autoSavedRef.current && appSettings.autoSaveRecord) {
      autoSavedRef.current = true
      void saveRecord(true)
    }
    if (status === 'running' && !winner) autoSavedRef.current = false
  }, [status, winner, appSettings.autoSaveRecord, saveRecord])

  // 决斗结束时若仍在录制展开路线，自动结束并保存
  useEffect(() => {
    if (status === 'ended' && useRecordingStore.getState().active) {
      void useRecordingStore.getState().stopRecording().then((rec) => {
        if (rec) toast(`已自动保存展开路线（${rec.nodes.length} 步），可在首页查看`)
      })
    }
  }, [status])

  // 离开决斗页时若仍在录制，自动结束并保存
  useEffect(() => () => {
    if (useRecordingStore.getState().active) void useRecordingStore.getState().stopRecording()
  }, [])

  // ---------------- 高亮与选择状态计算 ----------------
  const chainMap = useMemo(() => {
    const m = new Map<string, number>()
    for (const c of snapshot?.chain ?? []) {
      m.set(`${c.controller}:${c.location}:${c.sequence}`, c.chainLink)
    }
    return m
  }, [snapshot?.chain])

  const chainOf = (inst: CardInstance): number | undefined => chainMap.get(`${inst.controller}:${inst.location}:${inst.sequence}`)

  const selSet = useMemo(() => new Set(sel), [sel])
  const placeKeySet = useMemo(() => new Set(places.map((pl) => `${pl.player}:${pl.location}:${pl.sequence}`)), [places])

  type CardMark = { selectable: boolean; activatable: boolean; selected: boolean }

  const markFor = useCallback((inst: CardInstance): CardMark => {
    if (!prompt) return { selectable: false, activatable: false, selected: false }
    const anyIdx = (refs: CardRef[]) => refs.findIndex((r) => refMatches(r, inst))
    switch (prompt.kind) {
      case 'idle': {
        const iSum = anyIdx(prompt.summons)
        const iSp = anyIdx(prompt.specialSummons)
        const iPos = anyIdx(prompt.posChanges)
        const iMs = anyIdx(prompt.monsterSets)
        const iSs = anyIdx(prompt.spellSets)
        const iAct = anyIdx(prompt.activates)
        // 手牌/场上可特殊召唤的怪兽（多为自身效果直接特召，如废品前锋、电子龙等）同样带可发动的荧光粒子特效
        return { activatable: iAct >= 0 || iSp >= 0, selectable: iSum >= 0 || iPos >= 0 || iMs >= 0 || iSs >= 0, selected: false }
      }
      case 'battle': {
        const iAct = anyIdx(prompt.chains)
        const iAtk = anyIdx(prompt.attacks)
        return { activatable: iAct >= 0, selectable: iAtk >= 0, selected: false }
      }
      case 'chain':
        return { selectable: false, activatable: anyIdx(prompt.selects) >= 0, selected: false }
      case 'effectYn':
        return { selectable: false, activatable: refMatches(prompt.card, inst), selected: false }
      case 'card': {
        const i = anyIdx(prompt.selects)
        return { selectable: i >= 0, activatable: false, selected: i >= 0 && selSet.has(i) }
      }
      case 'tribute': {
        const i = anyIdx(prompt.selects)
        return { selectable: i >= 0, activatable: false, selected: i >= 0 && selSet.has(i) }
      }
      case 'sum': {
        const i = anyIdx(prompt.selects)
        return { selectable: i >= 0, activatable: false, selected: i >= 0 && selSet.has(i) }
      }
      case 'unselectCard': {
        const i = anyIdx(prompt.selectCards)
        const j = anyIdx(prompt.unselectCards)
        return { selectable: i >= 0, activatable: false, selected: j >= 0 }
      }
      default:
        return { selectable: false, activatable: false, selected: false }
    }
  }, [prompt, selSet])

  // 当前提示涉及的候选卡牌 key 集合（用于区域查看器中标记可选）
  const selectableKeys = useMemo(() => {
    const s = new Set<string>()
    if (!prompt) return null
    const add = (r: CardRef, idx: number, base: number) => {
      const key = `${r.controller}:${r.location}:${r.sequence}`
      if (r.overlaySequence) return
      if (r.location === OcgLocation.HAND || r.location === OcgLocation.MZONE || r.location === OcgLocation.SZONE || r.location === OcgLocation.FZONE) {
        if (r.location === OcgLocation.FZONE) s.add(`${r.controller}:${0x100}:0`)
        else s.add(key)
      } else if (r.location === OcgLocation.GRAVE || r.location === OcgLocation.REMOVED || r.location === OcgLocation.DECK || r.location === OcgLocation.EXTRA) {
        s.add(key)
      }
      void idx; void base
    }
    if (prompt.kind === 'card' || prompt.kind === 'tribute' || prompt.kind === 'sum') prompt.selects.forEach((r, i) => add(r, i, 0))
    if (prompt.kind === 'unselectCard') { prompt.selectCards.forEach((r, i) => add(r, i, 0)); prompt.unselectCards.forEach((r, i) => add(r, i, 0)) }
    if (prompt.kind === 'counter') prompt.cards.forEach((r, i) => add(r, i, 0))
    return s
  }, [prompt])

  const selectedInstKeys = useMemo(() => {
    const s = new Set<string>()
    if (!prompt) return s
    if ((prompt.kind === 'card' || prompt.kind === 'tribute') && sel.length) {
      for (const i of sel) {
        const r = prompt.selects[i]
        if (r && !r.overlaySequence) s.add(r.location === OcgLocation.FZONE ? `${r.controller}:${0x100}:0` : `${r.controller}:${r.location}:${r.sequence}`)
      }
    }
    if (prompt.kind === 'unselectCard') {
      for (const r of prompt.unselectCards) if (!r.overlaySequence) s.add(`${r.controller}:${r.location}:${r.sequence}`)
    }
    return s
  }, [prompt, sel])

  // 当前闲置提示下在非场地区域（额外卡组/墓地/除外区/卡组）可直接操作的卡牌：key → 徽标文案
  // （用于区域查看器行内的金色标记，以及高亮对应区域按钮——例如墓地中可发动的卡、额外卡组可特召的怪兽）
  const idleZoneActions = useMemo(() => {
    const m = new Map<string, string>()
    if (prompt?.kind !== 'idle') return m
    const put = (r: CardRef, label: string) => {
      if (r.overlaySequence) return
      if (r.location === OcgLocation.HAND || r.location === OcgLocation.MZONE || r.location === OcgLocation.SZONE) return
      const k = r.location === OcgLocation.FZONE ? `${r.controller}:${0x100}:0` : `${r.controller}:${r.location}:${r.sequence}`
      // 后写入者优先级更高：可变更 < 可盖放 < 可召唤 < 可特召 < 可发动
      m.set(k, label)
    }
    for (const r of prompt.posChanges) put(r, '可变更')
    for (const r of prompt.monsterSets) put(r, '可盖放')
    for (const r of prompt.spellSets) put(r, '可盖放')
    for (const r of prompt.summons) put(r, '可召唤')
    for (const r of prompt.specialSummons) put(r, '可特召')
    for (const r of prompt.activates) put(r, '可发动')
    return m
  }, [prompt])

  // ---------------- 交互处理 ----------------
  const toggleSel = (idx: number, max: number) => {
    setSel((cur) => (cur.includes(idx) ? cur.filter((i) => i !== idx) : cur.length >= max ? cur : [...cur, idx]))
  }

  const handlePlaceTap = (pl: Place) => {
    if (!prompt || (prompt.kind !== 'place' && prompt.kind !== 'disfield')) return
    const key = `${pl.player}:${pl.location}:${pl.sequence}`
    let next: Place[]
    if (placeKeySet.has(key)) next = places.filter((p) => `${p.player}:${p.location}:${p.sequence}` !== key)
    else {
      if (places.length >= prompt.count) return
      next = [...places, pl]
    }
    setPlaces(next)
    if (next.length === prompt.count) {
      void submit(prompt.kind === 'place' ? Response.place(next) : Response.disfield(next))
    }
  }

  // 打开卡牌详情：横屏时显示在左侧常驻面板，竖屏时弹出底部详情弹层
  const openDetail = (code: number, instance?: CardInstance | null) => {
    setInspect({ code, instance: instance ?? null })
    if (!isLandscape) setDetail({ code, instance: instance ?? null })
  }

  // 横屏时若详情以弹层形式打开（例如旋转屏幕后），转为左侧面板显示
  useEffect(() => {
    if (isLandscape && detail) {
      setInspect(detail)
      setDetail(null)
    }
  }, [isLandscape, detail])

  // 打开卡牌操作：记录卡片位置，横屏时以 MD 风格按钮显示在卡片左上/右上；竖屏仍弹出底部操作面板
  const openAction = (inst: CardInstance) => {
    setMdMenuOpen(false)
    const key = inst.key.replace(/"/g, '\\"')
    const el = typeof document !== 'undefined' ? (document.querySelector(`[data-card-key="${key}"]`) as HTMLElement | null) : null
    const r = el?.getBoundingClientRect() ?? null
    setActionAnchor(r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } : null)
    setActionCard(inst)
  }

  const onCardTap = (inst: CardInstance, fromZoneViewer = false) => {
    // 点按即更新左侧详情面板（横屏/桌面）
    setInspect({ code: inst.code, instance: inst })
    // 从区域查看器（额外卡组/墓地/除外/卡组）点选卡牌后若转为卡牌操作面板或详情，需要先关闭查看器弹层（否则会被其遮挡）
    const closeZoneViewer = () => { if (fromZoneViewer) setZoneView(null) }
    if (!prompt || busy) {
      if (!busy) { closeZoneViewer(); openDetail(inst.code, inst) }
      return
    }
    switch (prompt.kind) {
      case 'idle':
      case 'battle': {
        const acts = actionsFor(inst)
        if (acts.length === 0) { closeZoneViewer(); openDetail(inst.code, inst) }
        else { closeZoneViewer(); openAction(inst) }
        return
      }
      case 'chain': {
        const idx = prompt.selects.findIndex((r) => refMatches(r, inst))
        if (idx >= 0) void submit(Response.chain(idx))
        else openDetail(inst.code, inst)
        return
      }
      case 'card': {
        const idx = prompt.selects.findIndex((r) => refMatches(r, inst))
        if (idx < 0) { openDetail(inst.code, inst); return }
        if (prompt.min === 1 && prompt.max === 1) void submit(Response.card([idx]))
        else toggleSel(idx, prompt.max)
        return
      }
      case 'tribute': {
        const idx = prompt.selects.findIndex((r) => refMatches(r, inst))
        if (idx < 0) { openDetail(inst.code, inst); return }
        if (prompt.min === 1 && prompt.max === 1) void submit(Response.tribute([idx]))
        else toggleSel(idx, prompt.max)
        return
      }
      case 'sum': {
        const idx = prompt.selects.findIndex((r) => refMatches(r, inst))
        if (idx < 0) { openDetail(inst.code, inst); return }
        toggleSel(idx, sumPickLimit(prompt))
        return
      }
      case 'unselectCard': {
        const si = prompt.selectCards.findIndex((r) => refMatches(r, inst))
        if (si >= 0) { void submit(Response.unselectCard(si)); return }
        const ui = prompt.unselectCards.findIndex((r) => refMatches(r, inst))
        if (ui >= 0) { void submit(Response.unselectCard(prompt.selectCards.length + ui)); return }
        setDetail({ code: inst.code, instance: inst })
        return
      }
      default:
        closeZoneViewer()
        setDetail({ code: inst.code, instance: inst })
    }
  }

  const actionsFor = (inst: CardInstance): CardActionItem[] => {
    if (!prompt) return []
    const out: CardActionItem[] = []
    if (prompt.kind === 'idle') {
      const name = db.name(inst.code)
      prompt.summons.forEach((r, i) => { if (refMatches(r, inst)) out.push({ key: `sum-${i}`, label: `通常召唤 ${name}`, tone: 'primary', onSelect: () => { setActionCard(null); void submit(Response.idle(SelectIdleCMDAction.SELECT_SUMMON, i)) } }) })
      prompt.specialSummons.forEach((r, i) => { if (refMatches(r, inst)) out.push({ key: `sp-${i}`, label: `特殊召唤 ${name}`, tone: out.length === 0 ? 'primary' : 'default', onSelect: () => { setActionCard(null); void submit(Response.idle(SelectIdleCMDAction.SELECT_SPECIAL_SUMMON, i)) } }) })
      prompt.monsterSets.forEach((r, i) => { if (refMatches(r, inst)) out.push({ key: `ms-${i}`, label: `盖放 ${name}`, onSelect: () => { setActionCard(null); void submit(Response.idle(SelectIdleCMDAction.SELECT_MONSTER_SET, i)) } }) })
      prompt.spellSets.forEach((r, i) => { if (refMatches(r, inst)) out.push({ key: `ss-${i}`, label: `盖放 ${name}`, onSelect: () => { setActionCard(null); void submit(Response.idle(SelectIdleCMDAction.SELECT_SPELL_SET, i)) } }) })
      prompt.posChanges.forEach((r, i) => { if (refMatches(r, inst)) out.push({ key: `pc-${i}`, label: `变更表示形式 ${name}`, onSelect: () => { setActionCard(null); void submit(Response.idle(SelectIdleCMDAction.SELECT_POS_CHANGE, i)) } }) })
      prompt.activates.forEach((r, i) => { if (refMatches(r, inst)) out.push({ key: `act-${i}`, label: `发动 ${name}`, description: r.description || undefined, tone: 'primary', onSelect: () => { setActionCard(null); void submit(Response.idle(SelectIdleCMDAction.SELECT_ACTIVATE, i)) } }) })
    } else if (prompt.kind === 'battle') {
      const name = db.name(inst.code)
      prompt.attacks.forEach((r, i) => { if (refMatches(r, inst)) out.push({ key: `atk-${i}`, label: `攻击宣言 ${name}`, tone: 'primary', onSelect: () => { setActionCard(null); void submit(Response.battle(SelectBattleCMDAction.SELECT_BATTLE, i)) } }) })
      prompt.chains.forEach((r, i) => { if (refMatches(r, inst)) out.push({ key: `ch-${i}`, label: `发动 ${name}`, description: r.description || undefined, tone: 'primary', onSelect: () => { setActionCard(null); void submit(Response.battle(SelectBattleCMDAction.SELECT_CHAIN, i)) } }) })
    }
    return out
  }

  // ---------------- 选择面板（底部独立浮层，可收起查看场地） ----------------
  // 这些提示需要在多个选项中挑选（卡组/墓地/手牌选卡、解放、表示形式、指示物等）：
  // 以覆盖在界面底部的独立浮层呈现，不压缩上方场地布局；右上角「∨ 收起 / ∧ 展开」可随时折叠以查看并点选场上卡牌。
  const PICK_SHEET_KINDS = new Set(['option', 'card', 'tribute', 'unselectCard', 'position', 'counter', 'sum', 'sortCard', 'sortChain', 'announceRace', 'announceAttrib', 'announceCard', 'announceNumber', 'rps'])
  const pickSheetActive = Boolean(prompt && status !== 'ended' && PICK_SHEET_KINDS.has(prompt.kind))

  // ---------------- 空状态 ----------------
  if (!snapshot || !config) {
    return (
      <div className="page">
        <div className="page-header"><button className="btn ghost icon" onClick={() => navigate('/')}><Icon name="chevron-left" size={18} /></button><h1>决斗</h1></div>
        <div className="empty">
          <div className="big"><Icon name="cards" size={32} /></div>
          <div>{status === 'initializing' ? '正在启动决斗引擎…' : '当前没有进行中的练习'}</div>
          <div className="btn-row">
            <button className="btn primary" onClick={() => navigate('/practice')}>前往练习设置</button>
            <button className="btn" onClick={() => navigate('/')}>返回首页</button>
          </div>
        </div>
      </div>
    )
  }

  const bottom = snapshot.players[mySeat]
  const top = snapshot.players[topSeat]
  const actingSeat: Seat = prompt ? prompt.player : mySeat
  const handSeat: Seat = prompt && (prompt.kind === 'idle' || prompt.kind === 'battle') ? prompt.player : mySeat
  const handList = snapshot.players[handSeat].hand
  const turnPlayer = snapshot.turnPlayer
  const phaseName = PHASE_NAMES[snapshot.phase] ?? '—'
  const ended = status === 'ended'
  const placeMode = prompt && (prompt.kind === 'place' || prompt.kind === 'disfield') ? prompt : null

  // 区域/场地格位渲染
  const cellClass = (extra: string, validPlace?: boolean, chosen?: boolean) => ['duel-cell', extra, validPlace ? 'highlight' : '', chosen ? 'chosen' : ''].filter(Boolean).join(' ')

  const placeValid = (pl: Place): boolean => Boolean(placeMode && !isPlaceDisabled(placeMode.fieldMask, pl, placeMode.player))

  const renderFieldCard = (inst: CardInstance) => {
    const m = markFor(inst)
    const faceDown = isFaceDownOnField(inst)
    return (
      <DuelCardTile
        db={db} instance={inst} faceDown={faceDown}
        showStats
        selectable={m.selectable} activatable={m.activatable} selected={m.selected}
        chain={chainOf(inst)}
        ctrlMark={inst.owner !== inst.controller ? '转' : undefined}
        onTap={() => onCardTap(inst)}
        onLongPress={() => openDetail(inst.code, inst)}
        onHover={() => setInspect({ code: inst.code, instance: inst })}
      />
    )
  }

  const renderRow = (seat: Seat, kind: 'mzone' | 'szone') => {
    if (kind === 'mzone') {
      return (
        <div className={`zone-row ${seat === topSeat ? 'opp-row' : ''}`}>
          {[0, 1, 2, 3, 4].map((seq) => {
            const inst = snapshot.players[seat].mzone[seq]
            const pl: Place = { player: seat, location: OcgLocation.MZONE, sequence: seq }
            const valid = placeValid(pl)
            const chosen = placeKeySet.has(`${pl.player}:${pl.location}:${pl.sequence}`)
            return (
              <div key={seq} className={cellClass('', valid, chosen)} onClick={!inst && valid ? () => handlePlaceTap(pl) : undefined}>
                {inst ? renderFieldCard(inst) : valid ? <span className="cell-tag em" style={{ color: 'var(--green)' }}>放置</span> : null}
              </div>
            )
          })}
        </div>
      )
    }
    // 魔陷行：5 个魔陷格（0 与 4 同时为灵摆区），与怪兽行 5 列严格对齐；场地卡槽移至中间行
    return (
      <div className={`zone-row ${seat === topSeat ? 'opp-row' : ''}`}>
        {[0, 1, 2, 3, 4].map((seq) => {
          const inst = snapshot.players[seat].szone[seq]
          const pl: Place = { player: seat, location: OcgLocation.SZONE, sequence: seq }
          const valid = placeValid(pl)
          const chosen = placeKeySet.has(`${pl.player}:${pl.location}:${pl.sequence}`)
          const isPendSlot = seq === 0 || seq === 4
          return (
            <div key={seq} className={cellClass('', valid, chosen)} onClick={!inst && valid ? () => handlePlaceTap(pl) : undefined}>
              {inst ? renderFieldCard(inst) : valid ? <span className="cell-tag em" style={{ color: 'var(--green)' }}>{isPendSlot ? '摆/魔陷' : '放置'}</span> : isPendSlot ? <span className="cell-tag pz">摆</span> : null}
            </div>
          )
        })}
      </div>
    )
  }

  const renderFieldZone = (seat: Seat) => {
    const fzone = snapshot.players[seat].fzone
    const fPlace: Place = { player: seat, location: OcgLocation.SZONE, sequence: 5 }
    const fValid = placeValid(fPlace)
    const fChosen = placeKeySet.has(`${fPlace.player}:${fPlace.location}:${fPlace.sequence}`)
    return (
      <div key={`fz-${seat}`} className={cellClass('fzone-cell', fValid, fChosen)} onClick={!fzone && fValid ? () => handlePlaceTap(fPlace) : undefined}>
        {fzone ? renderFieldCard(fzone) : <span className="cell-tag fz">{fValid ? '放置场地' : '场地'}</span>}
      </div>
    )
  }

  const renderEmzone = () => {
    const cells = [0, 1].map((idx) => {
      const inst = snapshot.emzone[idx]
      const pl: Place = { player: placeMode ? placeMode.player : mySeat, location: OcgLocation.MZONE, sequence: 5 + idx }
      const valid = placeValid(pl)
      const chosen = placeKeySet.has(`${pl.player}:${pl.location}:${pl.sequence}`)
      return (
        <div key={idx} className={cellClass('emz', valid, chosen)} onClick={!inst && valid ? () => handlePlaceTap(pl) : undefined}>
          {inst ? renderFieldCard(inst) : <span className="cell-tag em">{valid ? '放置额外怪兽' : '额外怪兽区'}</span>}
        </div>
      )
    })
    const activeChain = snapshot.chain.length > 0 ? snapshot.chain[snapshot.chain.length - 1] : null
    return (
      <div className="emu-row">
        {renderFieldZone(topSeat)}
        {cells[0]}
        <div className={`phase-chip ${turnPlayer === mySeat ? 'my-turn' : 'opp-turn'}`} data-testid="phase-chip" data-turn={turnPlayer === mySeat ? 'me' : 'opp'}>
          <span className="pc-owner">{turnPlayer === mySeat ? '我方回合' : '对方回合'} · 第 {snapshot.turn} 回合</span>
          <span className="ph">{phaseName}</span>
          {activeChain ? <span className="ch">连锁 {snapshot.chain.length}：{db.name(activeChain.code)}</span> : null}
        </div>
        {cells[1]}
        {renderFieldZone(mySeat)}
      </div>
    )
  }

  const renderOppHand = () => {
    const hand = snapshot.players[topSeat].hand
    return (
      <div className="duel-hand-opp" onClick={() => { if (hand.length) setActionCard(null) }}>
        {hand.slice(0, 7).map((c, i) => revealOppHand
          ? <span key={c.key} className="mini-face" style={{ width: 34, fontFamily: 'inherit' }} title={db.name(c.code)}>{db.name(c.code).slice(0, 2)}</span>
          : <span key={i} className="mini-back" />)}
        {hand.length > 7 && <span className="more">+{hand.length - 7}</span>}
        {hand.length === 0 && <span className="tiny mute">对方手牌：0</span>}
      </div>
    )
  }

  const renderHand = () => (
    <div className="duel-hand-wrap">
      {handSeat !== mySeat && (
        <div className="tiny" style={{ textAlign: 'center', color: 'var(--gold)', fontWeight: 700 }}>对方（玩家{handSeat + 1}）手牌 · 操作中</div>
      )}
      {handList.length === 0
        ? <div className="duel-hand-empty">手牌为空</div>
        : (
          <div className="duel-hand-scroll">
            {handList.map((c) => {
              const m = markFor(c)
              return (
                <div key={c.key} className="duel-hand-card">
                  <DuelCardTile
                    db={db} instance={c} faceDown={false}
                    selectable={m.selectable} activatable={m.activatable} selected={m.selected}
                    chain={chainOf(c)}
                    onTap={() => onCardTap(c)}
                    onLongPress={() => openDetail(c.code, c)}
                    onHover={() => setInspect({ code: c.code, instance: c })}
                  />
                </div>
              )
            })}
          </div>
        )}
    </div>
  )

  const zoneChips = (seat: Seat) => {
    const p = snapshot.players[seat]
    const open = (kind: ZoneKind) => setZoneView({ seat, kind })
    const zoneHasAction = (loc: number) => {
      if (ended || prompt?.kind !== 'idle') return false
      for (const k of idleZoneActions.keys()) {
        const [c, l] = k.split(':')
        if (Number(c) === seat && Number(l) === loc) return true
      }
      return false
    }
    const chip = (kind: ZoneKind, label: string, count: number, loc: number, name: string) => {
      const active = zoneHasAction(loc)
      return (
        <button
          className={`zone-chip ${active ? 'has-action' : ''}`}
          onClick={() => open(kind)}
          aria-label={name}
          title={active ? `${name}中有可操作的卡牌，点击查看` : name}
        >
          {label}<b>{count}</b>{active ? <i className="zone-dot" aria-hidden="true" /> : null}
        </button>
      )
    }
    return (
      <>
        {chip('grave', '墓', p.grave.length, OcgLocation.GRAVE, '墓地')}
        {chip('banished', '除', p.banished.length, OcgLocation.REMOVED, '除外区')}
        {chip('extra', '额', p.extra.length, OcgLocation.EXTRA, '额外卡组')}
        {chip('deck', '卡', p.deckCount, OcgLocation.DECK, '主卡组')}
        <button className="zone-chip" onClick={() => open('deck')} aria-label="手牌数" style={{ display: 'none' }}>手<b>{p.hand.length}</b></button>
      </>
    )
  }

  const lpBar = (seat: Seat) => {
    const p = snapshot.players[seat]
    const pct = Math.max(0, Math.min(100, (p.lp / Math.max(1, config.lp[seat])) * 100))
    return (
      <div className={`duel-player-bar ${actingSeat === seat && !ended ? 'active' : ''}`}>
        <span className="who">{seatLabel(seat)}</span>
        <span className={`lp ${p.lp <= Math.max(1, config.lp[seat]) * 0.25 ? 'low' : ''}`}>LP {p.lp}</span>
        <span className="lp-bar"><i style={{ width: `${pct}%` }} /></span>
        <span className="zone-chip" aria-label="手牌数量">手<b>{p.hand.length}</b></span>
        {zoneChips(seat)}
      </div>
    )
  }

  // ---------------- 提示文案 ----------------
  const promptText = (() => {
    if (ended) return null
    if (!prompt) return { main: busy ? '引擎处理中…' : '等待中…', hint: '' }
    const who = seatLabel(prompt.player)
    const hint = promptHint || ''
    switch (prompt.kind) {
      case 'idle': {
        const spNames = [...new Set(prompt.specialSummons.map((r) => db.name(r.code)))]
        const spHint = spNames.length ? `可特殊召唤：${spNames.slice(0, 3).map((n) => `「${n}」`).join('、')}${spNames.length > 3 ? ` 等 ${spNames.length} 只` : ''}` : ''
        // 墓地 / 除外区可发动的效果（点击区域按钮查看并点选卡牌发动）
        const offActs = prompt.activates.filter((r) => r.location === OcgLocation.GRAVE || r.location === OcgLocation.REMOVED)
        const offNames = [...new Set(offActs.map((r) => db.name(r.code)))]
        const offHint = offNames.length ? `墓地/除外可发动：${offNames.slice(0, 3).map((n) => `「${n}」`).join('、')}${offNames.length > 3 ? ` 等 ${offNames.length} 张` : ''}` : ''
        const extraAct = prompt.activates.filter((r) => r.location === OcgLocation.EXTRA || r.location === OcgLocation.DECK)
        const extraNames = [...new Set(extraAct.map((r) => db.name(r.code)))]
        const extraHint = extraNames.length ? `额外卡组/卡组可发动：${extraNames.slice(0, 3).map((n) => `「${n}」`).join('、')}${extraNames.length > 3 ? ` 等 ${extraNames.length} 张` : ''}` : ''
        const idleHint = [spHint, offHint, extraHint].filter(Boolean).join(' · ')
        return { main: `${who}行动：点击卡牌操作，或选择下方按钮`, hint: hint || idleHint }
      }
      case 'battle':
        return { main: `${who}战斗阶段行动：点击怪兽攻击或发动效果`, hint }
      case 'chain': {
        if (prompt.selects.length === 0) return { main: prompt.forced ? `${who}：必须处理的效果` : `${who}：连锁时点确认`, hint: hint || (prompt.forced ? '' : '当前没有可发动的效果') }
        const names = prompt.selects.map((c) => `「${db.name(c.code)}」`).join('、')
        return { main: prompt.forced ? `${who}：必须选择要发动的效果` : `${who}：是否连锁发动效果？`, hint: hint || (prompt.speCount === 0x7f ? '请选择要发动效果的卡牌' : `可发动：${names}`) }
      }
      case 'effectYn': {
        const desc = prompt.description
        // 系统提示（如「是否在墓地发动「X」的诱发类效果？」）已包含卡名与场所，直接作为主句显示
        const isSentence = /^是否/.test(desc)
        return { main: isSentence ? `${who}：${desc}` : `${who}：「${db.name(prompt.card.code)}」${desc ? ` — ${desc}` : ''}`, hint: '是否发动？' }
      }
      case 'yesNo':
        return { main: `${who}：${prompt.description || '请确认'}`, hint }
      case 'option':
        return { main: `${who}：${hint || '请选择效果选项'}`, hint: '' }
      case 'card':
        return { main: `${who}：${hint || '请选择卡牌'}`, hint: `需选择 ${prompt.min}${prompt.max !== prompt.min ? `~${prompt.max}` : ''} 张（已选 ${sel.length}）` }
      case 'unselectCard':
        return { main: `${who}：${hint || '请选择卡牌'}`, hint }
      case 'place':
        return { main: `${who}：请选择 ${prompt.count} 个区域放置卡牌`, hint: hint || (places.length ? `已选 ${places.length}/${prompt.count}` : '点击高亮区域') }
      case 'disfield':
        return { main: `${who}：请选择 ${prompt.count} 个区域使其不可使用`, hint: hint || (places.length ? `已选 ${places.length}/${prompt.count}` : '点击高亮区域') }
      case 'position':
        return { main: `${who}：「${db.name(prompt.code)}」请选择表示形式`, hint }
      case 'tribute':
        return { main: `${who}：请选择解放的卡牌`, hint: `需选择 ${prompt.min}${prompt.max !== prompt.min ? `~${prompt.max}` : ''} 张（已选 ${sel.length}）` }
      case 'counter':
        return { main: `${who}：请取除 ${prompt.count} 个指示物`, hint }
      case 'sum': {
        const range = prompt.min || prompt.max ? `需选择 ${prompt.min}~${prompt.max} 张` : ''
        return { main: `${who}：请选择卡牌使合计等级达到 ${prompt.amount}`, hint: [range, `已选 ${sel.length} 张`].filter(Boolean).join(' · ') }
      }
      case 'sortCard':
      case 'sortChain':
        return { main: `${who}：请排列卡牌顺序`, hint }
      case 'announceRace':
        return { main: `${who}：请宣言 ${prompt.count} 个种族`, hint: `已选 ${announceSel.length}/${prompt.count}` }
      case 'announceAttrib':
        return { main: `${who}：请宣言 ${prompt.count} 个属性`, hint: `已选 ${announceSel.length}/${prompt.count}` }
      case 'announceCard':
        return { main: `${who}：请宣言 1 张卡名`, hint }
      case 'announceNumber':
        return { main: `${who}：请宣言一个数值`, hint }
      case 'rps':
        return { main: `${who}：猜拳！请选择手势`, hint }
    }
  })()

  // ---------------- 底部面板（按提示类型） ----------------
  const renderPickPanel = () => {
    if (!prompt || ended) return null
    switch (prompt.kind) {
      case 'chain':
        // 连锁确认由 MD 风格的小弹窗（见下方 chain-popup）处理
        return null
      case 'effectYn':
        return (
          <div className="pick-panel" data-testid="effectyn-panel">
            {promptText && (
              <div className="float-prompt-text">
                <div><b>{promptText.main}</b></div>
                {promptText.hint ? <div className="hint">{promptText.hint}</div> : null}
              </div>
            )}
            <div style={{ padding: '8px 12px 10px' }} className="btn-row">
              <button className="btn primary grow" onClick={() => submit(Response.effectYn(true))} disabled={busy}>发动效果</button>
              <button className="btn grow" onClick={() => submit(Response.effectYn(false))} disabled={busy}>不发动</button>
            </div>
          </div>
        )
      case 'yesNo':
        return (
          <div className="pick-panel" data-testid="yesno-panel">
            {promptText && (
              <div className="float-prompt-text">
                <div><b>{promptText.main}</b></div>
                {promptText.hint ? <div className="hint">{promptText.hint}</div> : null}
              </div>
            )}
            <div style={{ padding: '8px 12px 10px' }} className="btn-row">
              <button className="btn primary grow" onClick={() => submit(Response.yesNo(true))} disabled={busy}>是</button>
              <button className="btn grow" onClick={() => submit(Response.yesNo(false))} disabled={busy}>否</button>
            </div>
          </div>
        )
      case 'option':
        return (
          <div className="pick-panel">
            <div className="pick-list">
              {prompt.options.map((o, i) => (
                <button key={i} className="pick-item" onClick={() => submit(Response.option(i))} disabled={busy}>
                  <span className="pname grow" style={{ whiteSpace: 'normal' }}>{o || `选项 ${i + 1}`}</span>
                </button>
              ))}
            </div>
          </div>
        )
      case 'card':
      case 'tribute': {
        const refs = prompt.selects
        const isTribute = prompt.kind === 'tribute'
        const single = prompt.min === 1 && prompt.max === 1
        const canConfirm = sel.length >= prompt.min && sel.length <= prompt.max
        const confirm = () => { if (canConfirm) void submit(isTribute ? Response.tribute(sel) : Response.card(sel)) }
        return (
          <div className="pick-panel">
            <div className="pick-list">
              {refs.map((r, i) => {
                const on = selSet.has(i)
                return (
                  <button key={i} className={`pick-item ${on ? 'on' : ''}`} data-code={r.code} onClick={() => { if (single) void submit(isTribute ? Response.tribute([i]) : Response.card([i])); else toggleSel(i, prompt.max) }}>
                    <div className="pick-thumb"><CardFace db={db} code={r.code} /></div>
                    <span className="grow col" style={{ gap: 1 }}>
                      <span className="pname">{db.name(r.code)}</span>
                      <span className="pdesc">{locShort(r.location)}{(r.location === OcgLocation.MZONE || r.location === OcgLocation.SZONE) ? ` ${r.sequence + 1}` : ''}{isTribute && ((r as { releaseParam?: number }).releaseParam ?? 0) > 1 ? ` · 可解放 ${(r as { releaseParam?: number }).releaseParam} 只` : ''}</span>
                    </span>
                    <span className="pcheck">{on ? '✓' : ''}</span>
                  </button>
                )
              })}
            </div>
            {!single && (
              <div className="btn-row" style={{ padding: '8px 12px 4px' }}>
                {prompt.canCancel && <button className="btn" onClick={() => submit(isTribute ? Response.tribute(null) : Response.card(null))} disabled={busy}>取消</button>}
                <button className="btn primary grow" disabled={!canConfirm || busy} onClick={confirm}>确认选择（{sel.length}）</button>
              </div>
            )}
            {single && prompt.canCancel && (
              <div className="btn-row" style={{ padding: '8px 12px 4px' }}>
                <button className="btn block" onClick={() => submit(isTribute ? Response.tribute(null) : Response.card(null))} disabled={busy}>取消</button>
              </div>
            )}
          </div>
        )
      }
      case 'unselectCard': {
        return (
          <div className="pick-panel">
            <div className="pick-list">
              {prompt.selectCards.map((r, i) => (
                <button key={`s-${i}`} className="pick-item" data-code={r.code} onClick={() => submit(Response.unselectCard(i))}>
                  <div className="pick-thumb"><CardFace db={db} code={r.code} /></div>
                  <span className="grow col" style={{ gap: 1 }}>
                    <span className="pname">{db.name(r.code)}</span>
                    <span className="pdesc">可选中 · {locShort(r.location)}</span>
                  </span>
                  <span className="pcheck" />
                </button>
              ))}
              {prompt.unselectCards.map((r, i) => (
                <button key={`u-${i}`} className="pick-item on" data-code={r.code} onClick={() => submit(Response.unselectCard(prompt.selectCards.length + i))}>
                  <div className="pick-thumb"><CardFace db={db} code={r.code} /></div>
                  <span className="grow col" style={{ gap: 1 }}>
                    <span className="pname">{db.name(r.code)}</span>
                    <span className="pdesc">已选中（点击取消选择）· {locShort(r.location)}</span>
                  </span>
                  <span className="pcheck">✓</span>
                </button>
              ))}
            </div>
            <div className="btn-row" style={{ padding: '8px 12px 4px' }}>
              {prompt.canCancel && <button className="btn" onClick={() => submit(Response.unselectCard(null))}>取消</button>}
              {prompt.canFinish && <button className="btn primary grow" onClick={() => submit(Response.unselectCard(null))}>完成选择</button>}
            </div>
          </div>
        )
      }
      case 'place':
      case 'disfield':
        // 尚未选择任何区域时不显示空的浮层面板（避免悬浮空条遮挡手牌）
        if (places.length === 0) return null
        return (
          <div className="pick-panel">
            <div className="row wrap" style={{ padding: '8px 12px 6px' }}>
              {places.map((pl, i) => (
                <span key={i} className="chip gold">{pl.player === mySeat ? '我方' : '对方'}{pl.location === OcgLocation.MZONE ? '怪兽区' : '魔陷区'}{pl.sequence + 1}</span>
              ))}
              {places.length > 0 && <button className="btn xs ghost" onClick={() => setPlaces([])}>清空</button>}
            </div>
          </div>
        )
      case 'position': {
        const opts: { pos: number; label: string }[] = [
          { pos: 0x1, label: '表侧攻击表示' }, { pos: 0x4, label: '表侧守备表示' }, { pos: 0x8, label: '里侧守备表示' }, { pos: 0x2, label: '里侧攻击表示' },
        ].filter((o) => (prompt.positions & o.pos) !== 0)
        const pc = db.get(prompt.code)
        return (
          <div className="pick-panel">
            <div className="pick-card-preview" data-testid="pick-card-preview">
              <div className="pick-preview-face"><CardFace db={db} code={prompt.code} /></div>
              <div className="col" style={{ gap: 3, minWidth: 0 }}>
                <b className="ellipsis">{db.name(prompt.code)}</b>
                <span className="tiny muted">{cardTypeLabel(pc?.type ?? 0)}{pc && (pc.type & CardType.MONSTER) ? ` · ${pc.atk}/${(pc.type & CardType.LINK) ? '—' : pc.def}` : ''}</span>
                <span className="tiny muted">请选择表示形式</span>
              </div>
            </div>
            <div className="pick-list">
              {opts.map((o) => (
                <button key={o.pos} className="pick-item" onClick={() => submit(Response.position(o.pos))} disabled={busy}>
                  <span className="pname grow">{o.label}</span>
                </button>
              ))}
            </div>
          </div>
        )
      }
      case 'counter': {
        const counts = counterCounts ?? prompt.cards.map(() => 0)
        const total = counts.reduce((a, b) => a + b, 0)
        return (
          <div className="pick-panel">
            <div className="pick-list">
              {prompt.cards.map((c, i) => (
                <div key={i} className="pick-item" style={{ cursor: 'default' }} data-code={c.code}>
                  <div className="pick-thumb"><CardFace db={db} code={c.code} /></div>
                  <span className="pname grow">{db.name(c.code)} <span className="tiny mute">（可取出 {c.count}）</span></span>
                  <div className="stepper">
                    <button onClick={() => setCounterCounts(counts.map((v, j) => (j === i ? Math.max(0, v - 1) : v)))}><Icon name="minus" size={16} /></button>
                    <span className="val">{counts[i]}</span>
                    <button onClick={() => setCounterCounts(counts.map((v, j) => (j === i ? Math.min(c.count, v + 1) : v)))}><Icon name="plus" size={16} /></button>
                  </div>
                </div>
              ))}
            </div>
            <div className="btn-row" style={{ padding: '8px 12px 4px' }}>
              <button className="btn primary grow" disabled={total !== prompt.count || busy} onClick={() => submit(Response.counter(counts))}>确认取除（{total}/{prompt.count}）</button>
            </div>
          </div>
        )
      }
      case 'sum': {
        const limit = sumPickLimit(prompt)
        const mustAmounts = prompt.selectsMust.map((c) => c.amount)
        const chosenAmounts = sel.map((i) => prompt.selects[i]?.amount ?? 0)
        const stats = sumStats([...mustAmounts, ...chosenAmounts])
        const hasAny = mustAmounts.length + chosenAmounts.length > 0
        const totalText = !hasAny ? '0' : stats.sumMin === stats.sumMax ? `${stats.sumMin}` : `${stats.sumMin}~${stats.sumMax}`
        const valid = isSumSelectionValid(prompt, sel)
        return (
          <div className="pick-panel" data-testid="sum-panel">
            <div className="pick-head">
              <span className="title grow">选择祭品 / 素材</span>
              <span className="small muted" data-testid="sum-status">已选 {sel.length} 张 · 当前合计 {totalText} / 目标 {prompt.amount}</span>
            </div>
            <div className="pick-list">
              {prompt.selectsMust.map((c, i) => (
                <div key={`m-${i}`} className="pick-item on" style={{ opacity: 0.85 }} data-code={c.code}>
                  <div className="pick-thumb"><CardFace db={db} code={c.code} /></div>
                  <span className="pname grow">{db.name(c.code)} <span className="tiny mute">（必须选择，{sumAmountLabel(c.amount)}）</span></span>
                  <span className="pcheck">✓</span>
                </div>
              ))}
              {prompt.selects.map((c, i) => {
                const on = selSet.has(i)
                return (
                  <button key={i} className={`pick-item ${on ? 'on' : ''}`} data-code={c.code} data-amount={c.amount} onClick={() => toggleSel(i, limit)}>
                    <div className="pick-thumb"><CardFace db={db} code={c.code} /></div>
                    <span className="pname grow">{db.name(c.code)} <span className="tiny mute">{sumAmountLabel(c.amount)}</span></span>
                    <span className="pcheck">{on ? '✓' : ''}</span>
                  </button>
                )
              })}
            </div>
            <div className="btn-row" style={{ padding: '8px 12px 4px', alignItems: 'center' }}>
              <span className="tiny muted grow" data-testid="sum-hint">
                {prompt.selectMax === 1
                  ? '可连续点选多张卡牌，合计等级达到或超过目标即可（不能多余到去掉其中最小一张仍达标）'
                  : `需选择 ${prompt.min}~${prompt.max} 张且合计等级等于 ${prompt.amount}`}
              </span>
              <button className="btn primary" data-testid="sum-confirm-btn" disabled={busy || !valid} onClick={() => submit(Response.sum(sel))}>确认选择（{sel.length}）</button>
            </div>
          </div>
        )
      }
      case 'sortCard':
      case 'sortChain': {
        const order = sortOrder ?? prompt.cards.map((_, i) => i)
        const move = (pos: number, dir: -1 | 1) => {
          const j = pos + dir
          if (j < 0 || j >= order.length) return
          const next = order.slice()
          ;[next[pos], next[j]] = [next[j], next[pos]]
          setSortOrder(next)
        }
        return (
          <div className="pick-panel">
            <div className="pick-list">
              {order.map((cardIdx, pos) => (
                <div key={cardIdx} className="pick-item" style={{ cursor: 'default' }} data-code={prompt.cards[cardIdx].code}>
                  <div className="pick-thumb"><CardFace db={db} code={prompt.cards[cardIdx].code} /></div>
                  <span className="badge">{pos + 1}</span>
                  <span className="pname grow">{db.name(prompt.cards[cardIdx].code)} <span className="tiny mute">{locShort(prompt.cards[cardIdx].location)}</span></span>
                  <button className="btn xs" disabled={pos === 0} onClick={() => move(pos, -1)}><Icon name="chevron-up" size={14} /></button>
                  <button className="btn xs" disabled={pos === order.length - 1} onClick={() => move(pos, 1)}><Icon name="chevron-down" size={14} /></button>
                </div>
              ))}
            </div>
            <div className="btn-row" style={{ padding: '8px 12px 4px' }}>
              <button className="btn primary grow" disabled={busy} onClick={() => submit(Response.sortCard(order))}>确认顺序</button>
            </div>
          </div>
        )
      }
      case 'announceRace': {
        const items = RACE_LIST.map((r, i) => ({ r, i })).filter(({ r }) => (BigInt(prompt.available) & r.bit) !== 0n).slice(0, 32)
        return (
          <div className="pick-panel">
            <div className="chips" style={{ padding: '10px 12px', maxHeight: '28dvh', overflowY: 'auto' }}>
              {items.map(({ r, i }) => {
                const on = announceSel.includes(i)
                return (
                  <button key={i} className={`chip chip-btn ${on ? 'active' : ''}`} onClick={() => setAnnounceSel(on ? announceSel.filter((x) => x !== i) : announceSel.length >= prompt.count ? announceSel : [...announceSel, i])}>{r.zh}</button>
                )
              })}
            </div>
            <div className="btn-row" style={{ padding: '4px 12px 6px' }}>
              <button className="btn primary grow" disabled={announceSel.length !== prompt.count || busy} onClick={() => submit(Response.announceRace(announceSel.map((i) => RACE_LIST[i].bit)))}>确认宣言（{announceSel.length}/{prompt.count}）</button>
            </div>
          </div>
        )
      }
      case 'announceAttrib': {
        const items = ATTRIBUTE_LIST.filter((a) => (prompt.available & a.bit) !== 0)
        return (
          <div className="pick-panel">
            <div className="chips" style={{ padding: '10px 12px' }}>
              {items.map((a) => {
                const on = announceSel.includes(a.bit)
                return (
                  <button key={a.bit} className={`chip chip-btn ${on ? 'active' : ''}`} onClick={() => setAnnounceSel(on ? announceSel.filter((x) => x !== a.bit) : announceSel.length >= prompt.count ? announceSel : [...announceSel, a.bit])}>{a.zh}属性</button>
                )
              })}
            </div>
            <div className="btn-row" style={{ padding: '4px 12px 6px' }}>
              <button className="btn primary grow" disabled={announceSel.length !== prompt.count || busy} onClick={() => submit(Response.announceAttrib(announceSel))}>确认宣言（{announceSel.length}/{prompt.count}）</button>
            </div>
          </div>
        )
      }
      case 'announceCard':
        return (
          <div className="pick-panel">
            <div className="btn-row" style={{ padding: '10px 12px' }}>
              <button className="btn primary grow" onClick={() => setAnnouncePickerOpen(true)}>选择要宣言的卡牌…</button>
            </div>
            <AnnounceCardPicker open={announcePickerOpen} opcodes={prompt.opcodes} onClose={() => setAnnouncePickerOpen(false)} onPick={(code) => { setAnnouncePickerOpen(false); void submit(Response.announceCard(code)) }} />
          </div>
        )
      case 'announceNumber':
        return (
          <div className="pick-panel">
            <div className="pick-list">
              {prompt.options.map((v, i) => (
                <button key={i} className="pick-item" onClick={() => submit(Response.announceNumber(v))} disabled={busy}>
                  <span className="pname grow" style={{ textAlign: 'center', fontSize: 16 }}>{v}</span>
                </button>
              ))}
            </div>
          </div>
        )
      case 'rps':
        return (
          <div className="pick-panel">
            <div className="btn-row" style={{ padding: '10px 12px' }}>
              <button className="btn primary grow" onClick={() => submit(Response.rps(2))}>石头</button>
              <button className="btn grow" onClick={() => submit(Response.rps(1))}>剪刀</button>
              <button className="btn grow" onClick={() => submit(Response.rps(3))}>布</button>
            </div>
          </div>
        )
      default:
        return null
    }
  }

  const isMyPrompt = prompt?.player === mySeat
  const promptBoxClass = !prompt ? 'idle' : prompt.kind === 'idle' ? 'idle' : isMyPrompt ? 'mine' : ''

  const actionButtons = (() => {
    if (!prompt || busy || ended) return null
    if (prompt.kind === 'idle') {
      return (
        <>
          {prompt.specialSummons.length > 0 && (
            <button className="btn gold" data-testid="special-summon-btn" onClick={() => setSpecialSummonOpen(true)} title="可从额外卡组/手牌/场上等特殊召唤的怪兽（如同调、超量、连接、灵摆、融合召唤）">特殊召唤（{prompt.specialSummons.length}）</button>
          )}
          {prompt.toBp && <button className="btn" onClick={() => submit(Response.idle(SelectIdleCMDAction.TO_BP, null))}>进入战斗阶段</button>}
          {prompt.shuffle && <button className="btn" onClick={() => submit(Response.idle(SelectIdleCMDAction.SHUFFLE, null))} title="按规则随机洗切自己的手牌顺序（每个阶段一次，不改变卡组顶与卡组顺序；可忽略）">洗切手牌</button>}
          {prompt.toEp && <button className="btn primary grow" onClick={() => submit(Response.idle(SelectIdleCMDAction.TO_EP, null))}>结束回合</button>}
        </>
      )
    }
    if (prompt.kind === 'battle') {
      return (
        <>
          {prompt.toM2 && <button className="btn" onClick={() => submit(Response.battle(SelectBattleCMDAction.TO_M2, null))}>主要阶段 2</button>}
          {prompt.toEp && <button className="btn primary grow" onClick={() => submit(Response.battle(SelectBattleCMDAction.TO_EP, null))}>结束回合</button>}
        </>
      )
    }
    return null
  })()

  // 可回退的历史点（非自动、非结束）
  const rewindPoints = history.map((h, i) => ({ h, i })).filter(({ h }) => h.promptKind !== 'end' && !h.auto)

  // 「回退上一步」按钮的目标：当前历史点之前最近的一个用户决策点（跳过被动对手/空时点的自动响应与结束条目）
  let prevRewindIndex = -1
  for (let i = history.length - 2; i >= 0; i--) {
    const h = history[i]
    if (h.promptKind !== 'end' && !h.auto) { prevRewindIndex = i; break }
  }
  const canRewindPrev = !busy && !ended && status === 'running' && prevRewindIndex >= 0
  const rewindPrevStep = async () => {
    if (!canRewindPrev) return
    const target = history[prevRewindIndex]
    try {
      await getDuelController().rewindTo(prevRewindIndex)
      toast(`已回退到上一步：${target.label}`)
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), true)
    }
  }

  // 时点提示（AUTO / ON / OFF）：与 Master Duel 的时点切换类似，可在决斗中随时切换
  const timingMode: TimingMode = config.timingMode ?? 'auto'
  const TIMING_DESC: Record<TimingMode, string> = {
    auto: '仅在有可发动的效果时停下',
    on: '每个时点都停下确认',
    off: '自动跳过非强制连锁时点',
  }
  const cycleTimingMode = () => {
    const next: TimingMode = timingMode === 'auto' ? 'on' : timingMode === 'on' ? 'off' : 'auto'
    getDuelController().setTimingMode(next)
    useAppStore.getState().updateSettings({ timingMode: next })
    toast(`时点提示：${next.toUpperCase()}（${TIMING_DESC[next]}）`)
  }

  const actionInst = actionCard ? (actionCard) : null

  // 左侧详情面板展示的卡牌：最近点击/悬停的卡（按快照刷新实例状态），否则取当前提示相关卡
  const panelDetail = (() => {
    const target = inspect ?? (() => {
      if (!prompt) return null
      let ref: CardRef | undefined
      if (prompt.kind === 'effectYn') ref = prompt.card
      else if (prompt.kind === 'chain') ref = prompt.selects[0]
      else if (prompt.kind === 'card' || prompt.kind === 'tribute' || prompt.kind === 'sum') ref = prompt.selects[0]
      else if (prompt.kind === 'unselectCard') ref = prompt.selectCards[0] ?? prompt.unselectCards[0]
      else if (prompt.kind === 'counter') ref = prompt.cards[0]
      if (!ref) return null
      const inst = snapshot ? findInstanceByRef(snapshot, ref) : null
      return { code: ref.code, instance: inst }
    })()
    if (!target) return null
    if (target.instance && snapshot) {
      const fresh = findInstanceByKey(snapshot, target.instance.key)
      if (fresh) return { code: fresh.code, instance: fresh }
    }
    return target
  })()

  // 左侧详情面板中「当前可发动的效果/操作」——在描述框内以黄铜高亮字体显示
  const panelActiveEffects = (() => {
    if (!panelDetail || !prompt) return []
    const ctrl = panelDetail.instance?.controller
    const match = (r: CardRef) => r.code === panelDetail.code && (ctrl === undefined || r.controller === ctrl)
    const out: ActiveEffectInfo[] = []
    const add = (text: string, descIndex?: number) => {
      if (!out.some((o) => o.text === text && o.descIndex === descIndex)) out.push({ text, descIndex })
    }
    // 仅收集「可发动的效果」（效果发动 / 连锁 / 是否发动），用于在完整效果文本中高亮对应段落
    if (prompt.kind === 'idle') {
      prompt.activates.filter(match).forEach((r) => add(r.description || '', r.descIndex))
    } else if (prompt.kind === 'battle') {
      prompt.chains.filter(match).forEach((r) => add(r.description || '', r.descIndex))
    } else if (prompt.kind === 'effectYn') {
      if (prompt.card.code === panelDetail.code) add(prompt.description || '', prompt.descIndex)
    } else if (prompt.kind === 'chain') {
      prompt.selects.filter(match).forEach((r) => add(r.description || '', r.descIndex))
    }
    return out
  })()

  // 横屏 MD 风格操作按钮：效果发动按钮（多个效果时点击弹出选择窗）+ 其它可用操作（召唤/盖放/变更表示形式等）+ 取消
  // 非空闲/战斗类提示（放置区域、是否发动等）的按钮面板：浮于决斗盘上层显示，不再占据底部布局高度
  const inlinePanel = !ended && !pickSheetActive ? renderPickPanel() : null

  const popoverActions = actionInst && isLandscape && actionAnchor ? actionsFor(actionInst) : []
  const popoverEffectActs = popoverActions.filter((a) => a.key.startsWith('act-') || a.key.startsWith('ch-'))
  const popoverOtherActs = popoverActions.filter((a) => !(a.key.startsWith('act-') || a.key.startsWith('ch-')))

  return (
    <div className="duel-page" onContextMenu={(e) => e.preventDefault()}>
      <aside className="duel-detail-panel" aria-label="卡牌详情">
        <div className="ddp-head">
          <span className="ddp-title">卡牌详情</span>
          <span className="tiny mute">点击 / 悬停卡牌切换</span>
        </div>
        <div className="ddp-card">
          {panelDetail ? <CardDetailBody code={panelDetail.code} instance={panelDetail.instance} activeEffects={panelActiveEffects} /> : (
            <div className="ddp-empty">点击或悬停场上的卡牌，在这里查看卡牌详细描述。</div>
          )}
        </div>
        {log.length > 0 && (
          <div className="ddp-log">
            <div className="ddp-log-title">最近日志</div>
            <div className="ddp-log-list">
              {log.slice(-6).reverse().map((l) => <div key={l.id} className={`log-line ${l.kind}`}>{l.text}</div>)}
            </div>
          </div>
        )}
      </aside>
      <div className="duel-main">
      <div className="duel-top">
        <button className="btn icon" aria-label="菜单" onClick={() => setMenuOpen(true)}><Icon name="menu" size={18} /></button>
        <button
          className="btn icon" aria-label="回退上一步" title={canRewindPrev ? '回退上一步（销毁并重建引擎后重放到上一个操作点）' : '没有可回退的上一步'}
          disabled={!canRewindPrev} onClick={() => { void rewindPrevStep() }} data-testid="rewind-prev-btn"
        ><Icon name="rewind" size={18} /></button>
        {recActive && (
          <span className="rec-indicator" data-testid="rec-indicator" title={`正在录制展开路线（已记录 ${recNodeCount} 步）；可在左上角菜单中结束`}>
            <i className="rec-dot" aria-hidden="true" />REC
          </span>
        )}
        <div className={`turn-chip ${turnPlayer === topSeat ? 'opp' : ''}`}>
          <span className="dot" />
          <span>第 {snapshot.turn} 回合 · {turnPlayer === mySeat ? '我方' : '对方'}</span>
        </div>
        <button
          className={`timing-btn tm-${timingMode}`} aria-label={`时点提示：${timingMode.toUpperCase()}（点击切换）`}
          title={`时点提示：${timingMode.toUpperCase()} — ${TIMING_DESC[timingMode]}（点击切换 AUTO / ON / OFF）`}
          onClick={cycleTimingMode} data-testid="timing-toggle-btn"
        ><span>时点</span><b>{timingMode.toUpperCase()}</b></button>
        <button className="btn icon" aria-label="日志" onClick={() => setLogOpen(true)}><Icon name="list" size={18} /></button>
      </div>

      {lpBar(topSeat)}
      {renderOppHand()}

      <div className="duel-board" ref={boardRef}>
        {renderRow(topSeat, 'szone')}
        {renderRow(topSeat, 'mzone')}
        {renderEmzone()}
        {renderRow(mySeat, 'mzone')}
        {renderRow(mySeat, 'szone')}
      </div>

      {renderHand()}

      <div className="duel-bottom">
        {lpBar(mySeat)}
        {promptText && (
          <div className={`duel-prompt-box ${promptBoxClass}`} title={`${promptText.main}${promptText.hint ? `\n${promptText.hint}` : ''}`}>
            <div className="ptext">
              <div className="ptext-main"><b>{promptText.main}</b></div>
              <div className="hint">{promptText.hint || '\u00A0'}</div>
            </div>
            {busy && <span className="tiny muted">处理中…</span>}
          </div>
        )}
        {!ended && <div className="duel-action-row">{actionButtons}</div>}
      </div>
      {/* 浮于决斗盘上层的动态面板：错误提示、放置区域/是否发动等按钮，不挤压决斗盘 */}
      {(error || (autoFailed && !ended) || inlinePanel) && (
        <div className="duel-float-stack" aria-live="polite">
          {error && <div className="log-line error float-banner">错误：{error}</div>}
          {autoFailed && !ended && <div className="log-line error float-banner">被动对手无法自动处理当前选择，请代为完成。</div>}
          {inlinePanel}
        </div>
      )}
      </div>

      <ChainFxOverlay db={db} mySeat={mySeat} />

      {pickSheetActive && prompt && promptText && (
        <>
          {!pickCollapsed && <div className="pick-sheet-backdrop" />}
          <div className={`pick-sheet ${pickCollapsed ? 'collapsed' : ''}`} data-testid="pick-sheet" role="dialog" aria-label={pickCollapsed ? '已收起的选择面板' : '选择面板'}>
            <div className="pick-sheet-head">
              <div className="grow col" style={{ gap: 1, minWidth: 0 }}>
                <div className="ps-title ellipsis">{promptText.main}</div>
                <div className="ps-sub ellipsis">{promptText.hint || '点选下方候选项，或收起面板后点选场上的卡牌'}</div>
              </div>
              <button
                type="button" className="pick-collapse-btn" data-testid="pick-collapse-btn"
                aria-label={pickCollapsed ? '展开选择面板' : '收起选择面板以查看场地'} aria-expanded={!pickCollapsed}
                title={pickCollapsed ? '展开选择面板' : '收起到下方以查看当前场地'}
                onClick={() => setPickCollapsed((v) => !v)}
              >{pickCollapsed ? <><Icon name="chevron-up" size={14} />展开</> : <><Icon name="chevron-down" size={14} />收起</>}</button>
            </div>
            {!pickCollapsed && <div className="pick-sheet-body">{renderPickPanel()}</div>}
          </div>
        </>
      )}

      {/* 特殊召唤选择面板（同调 / 超量 / 连接 / 灵摆 / 融合等由引擎列入 special_summons 的怪兽） */}
      <Sheet
        open={specialSummonOpen && prompt?.kind === 'idle' && !ended}
        title="选择要特殊召唤的怪兽"
        onClose={() => setSpecialSummonOpen(false)}
      >
        {prompt?.kind === 'idle' && (
          <div className="col" style={{ gap: 8 }}>
            <div className="tiny mute">以下怪兽当前可以由引擎合法地特殊召唤（同调 / 超量 / 连接 / 灵摆 / 融合等）。选择后按提示选择素材与放置区域。</div>
            <div className="pick-list" style={{ maxHeight: '46dvh', overflowY: 'auto' }}>
              {prompt.specialSummons.map((r, i) => {
                const card = db.get(r.code)
                const t = card?.type ?? 0
                const how = (t & CardType.LINK) ? '连接召唤' : (t & CardType.SYNCHRO) ? '同调召唤' : (t & CardType.XYZ) ? '超量召唤' : (t & CardType.FUSION) ? '融合召唤' : (t & CardType.PENDULUM) ? '灵摆召唤' : '特殊召唤'
                return (
                  <button
                    key={`${i}-${r.code}-${r.controller}-${r.location}-${r.sequence}`} className="pick-item" data-testid="special-summon-item" data-code={r.code}
                    onClick={() => { setSpecialSummonOpen(false); void submit(Response.idle(SelectIdleCMDAction.SELECT_SPECIAL_SUMMON, i)) }}
                  >
                    <div className="pick-thumb"><CardFace db={db} code={r.code} /></div>
                    <span className="grow col" style={{ gap: 1 }}>
                      <span className="pname">{db.name(r.code)}</span>
                      <span className="pdesc">{how} · {locShort(r.location)}{(r.location === OcgLocation.MZONE || r.location === OcgLocation.SZONE) ? ` ${r.sequence + 1}` : ''}</span>
                    </span>
                    <span className="badge gold">特殊召唤</span>
                  </button>
                )
              })}
            </div>
          </div>
        )}
      </Sheet>

      {prompt && prompt.kind === 'chain' && !ended && (() => {
        const selects = prompt.selects
        const hasSelects = selects.length > 0
        const showList = hasSelects && ((prompt.forced && selects.length > 1) || (chainChoiceOpen && selects.length > 1))
        const chainText = snapshot.chain.map((c) => `C${c.chainLink} ${db.name(c.code)}`).join(' → ')
        const onActivate = () => {
          if (!hasSelects) return
          if (selects.length === 1) { void submit(Response.chain(0)) } else { setChainChoiceOpen(true) }
        }
        return (
          <div className="chain-popup-backdrop" data-testid="chain-popup">
            <div className="chain-popup" role="dialog" aria-modal="true" aria-label="连锁确认">
              {chainText && <div className="cp-chain">当前连锁：{chainText}</div>}
              {showList ? (
                <>
                  <div className="cp-title">选择要发动的效果</div>
                  <div className="cp-list">
                    {selects.map((c, i) => (
                      <button key={`${i}-${c.code}-${c.sequence}-${c.controller}`} className="pick-item" data-testid="chain-effect-item" data-code={c.code} onClick={() => submit(Response.chain(i))} disabled={busy}>
                        <div className="cp-thumb"><CardFace db={db} code={c.code} /></div>
                        <div className="grow col" style={{ gap: 1 }}>
                          <span className="pname">{db.name(c.code)} <span className="tiny mute">· {locShort(c.location)}</span></span>
                          <span className="pdesc">{c.description || (c.location === OcgLocation.HAND ? '从手牌发动' : '发动效果')}</span>
                        </div>
                        <span className="badge gold">发动</span>
                      </button>
                    ))}
                  </div>
                  {!prompt.forced && (
                    <div className="cp-actions">
                      <button className="btn" onClick={() => setChainChoiceOpen(false)} disabled={busy}>返回</button>
                      <button className="btn" data-testid="chain-decline-btn" onClick={() => submit(Response.chain(null))} disabled={busy}>不发动</button>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="cp-title">{!hasSelects ? (prompt.forced ? '必须处理当前效果' : '是否连锁发动效果？') : prompt.forced ? '必须连锁发动效果' : '是否连锁发动效果？'}</div>
                  {hasSelects ? (
                    <div className="cp-cards" data-testid="chain-popup-cards" aria-label="可发动的卡牌">
                      {selects.map((c, i) => (
                        <div key={`${i}-${c.code}-${c.controller}-${c.sequence}`} className="cp-card" title={`${db.name(c.code)} · ${locShort(c.location)}`} data-code={c.code}>
                          <div className="cp-card-face"><CardFace db={db} code={c.code} /></div>
                          <span className="cp-card-loc">{locShort(c.location)}{(c.location === OcgLocation.MZONE || c.location === OcgLocation.SZONE) ? ` ${c.sequence + 1}` : ''}</span>
                        </div>
                      ))}
                    </div>
                  ) : snapshot.chain.length > 0 ? (
                    (() => {
                      const top = snapshot.chain[snapshot.chain.length - 1]
                      return (
                        <div className="cp-cards" data-testid="chain-popup-cards" aria-label="当前连锁顶的卡牌">
                          <div className="cp-card" title={`${db.name(top.code)} · 连锁 ${top.chainLink}`} data-code={top.code}>
                            <div className="cp-card-face"><CardFace db={db} code={top.code} /></div>
                            <span className="cp-card-loc">C{top.chainLink} · 当前连锁顶</span>
                          </div>
                        </div>
                      )
                    })()
                  ) : null}
                  <div className="cp-sub">
                    {seatLabel(prompt.player)}的优先权 · {hasSelects ? `可发动：${selects.map((c) => `「${db.name(c.code)}」`).join('、')}` : '当前没有可发动的效果'}
                  </div>
                  {promptHint ? <div className="cp-hint">{promptHint}</div> : null}
                  <div className="cp-actions">
                    {hasSelects && <button className="btn primary lg" data-testid="chain-activate-btn" onClick={onActivate} disabled={busy}>发动</button>}
                    {!prompt.forced && (
                      <button className={`btn lg ${hasSelects ? '' : 'primary'}`} data-testid="chain-decline-btn" onClick={() => submit(Response.chain(null))} disabled={busy}>
                        {hasSelects ? '不发动' : '不发动（放弃连锁）'}
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        )
      })()}

      {ended && (
        <div className="duel-result">
          <div className="rt">{winner ? (winner.player === mySeat ? '胜利' : winner.player === topSeat ? '败北' : '平局') : '练习已结束'}</div>
          <div className="rs">{winner ? `${seatLabel(winner.player)}获胜 · ${db.victoryText(winner.reason)} · 共 ${snapshot.turn} 回合` : '本局练习已结束'}</div>
          <div className="btn-col" style={{ width: 'min(300px, 82vw)' }}>
            <button className="btn primary lg" onClick={async () => { try { await getDuelController().restart({}) ; navigate('/duel') } catch (e) { toast(e instanceof Error ? e.message : String(e), true) } }}>相同起手再来一局</button>
            <button className="btn" onClick={async () => { try { await getDuelController().restart({ newSeed: true }); navigate('/duel') } catch (e) { toast(e instanceof Error ? e.message : String(e), true) } }}>随机新起手再来一局</button>
            <button className="btn" onClick={() => { void saveRecord() }} disabled={saving}>{saving ? '保存中…' : '保存练习记录'}</button>
            <button className="btn ghost" onClick={() => navigate('/practice')}>返回练习设置</button>
          </div>
        </div>
      )}

      {/* 横屏 MD 风格卡牌操作按钮：发动效果在卡片左上角，取消在右上角；其它操作依次排列在下方 */}
      {isLandscape && actionInst && actionAnchor && !ended && !mdMenuOpen && (() => {
        const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
        const vh = typeof window !== 'undefined' ? window.innerHeight : 800
        const top = Math.max(6, Math.min(actionAnchor.top - 38, vh - 40))
        const leftX = Math.max(8, Math.min(actionAnchor.left, vw - 190))
        const rightX = Math.max(leftX + 92, Math.min(actionAnchor.right - 60, vw - 68))
        const buttons: { key: string; label: string; run: () => void; testid: string }[] = []
        if (popoverEffectActs.length > 0) {
          buttons.push({
            key: 'md-effect', label: '发动效果', testid: 'card-action-activate',
            run: () => { if (popoverEffectActs.length === 1) popoverEffectActs[0].onSelect(); else setMdMenuOpen(true) },
          })
        }
        const cardName = actionInst ? db.name(actionInst.code) : ''
        for (const a of popoverOtherActs) {
          const short = cardName && a.label.endsWith(` ${cardName}`) ? a.label.slice(0, -(cardName.length + 1)) : a.label
          buttons.push({ key: a.key, label: short, run: a.onSelect, testid: 'card-action-alt' })
        }
        return (
          <div className="card-action-popover" data-testid="card-action-popover">
            {buttons.map((b, i) => (
              <button
                key={b.key} type="button"
                className={`card-action-btn ${i === 0 ? 'primary' : ''}`}
                data-testid={b.testid}
                style={{ left: leftX, top: top + i * 36 }}
                onClick={b.run}
              >{b.label}</button>
            ))}
            <button
              type="button" className="card-action-btn cancel" data-testid="card-action-cancel"
              style={{ left: rightX, top }}
              onClick={() => setActionCard(null)}
            >取消</button>
          </div>
        )
      })()}

      {/* 卡牌操作面板（竖屏底部弹层；横屏无锚点时兜底；横屏多个可发动效果时弹出选择窗） */}
      <ActionSheet
        open={Boolean(actionInst) && !ended && (!isLandscape || !actionAnchor || mdMenuOpen)}
        cardCode={actionInst?.code}
        faceDown={Boolean(actionInst && isFaceDownOnField(actionInst))}
        title={actionInst ? `「${db.name(actionInst.code)}」` : ''}
        subtitle={actionInst ? `${cardTypeLabel(actionInst.type || (db.get(actionInst.code)?.type ?? 0))} · ${locShort(actionInst.location)}${actionInst.location === OcgLocation.MZONE || actionInst.location === OcgLocation.SZONE ? ` ${actionInst.sequence + 1}` : ''}${actionInst.overlayCount ? ` · 超量素材 ${actionInst.overlayCount}` : ''}` : ''}
        actions={actionInst ? (mdMenuOpen ? popoverEffectActs.map((a) => ({ ...a, onSelect: () => { setMdMenuOpen(false); a.onSelect() } })) : isLandscape && actionAnchor ? popoverActions : actionsFor(actionInst)) : []}
        onDetail={actionInst ? () => { openDetail(actionInst.code, actionInst); setActionCard(null); setMdMenuOpen(false) } : undefined}
        onClose={() => { setActionCard(null); setMdMenuOpen(false) }}
      />

      <CardDetailSheet
        open={Boolean(detail) && !isLandscape} code={detail?.code ?? 0} instance={detail?.instance ?? null}
        onClose={() => setDetail(null)}
      />

      <ZoneViewerSheet
        db={db} open={Boolean(zoneView)} seat={zoneView?.seat ?? mySeat} kind={zoneView?.kind ?? null}
        seatLabel={seatLabel} revealDecks={config.revealDecks}
        selectableCodes={selectableKeys} selectedKeys={selectedInstKeys}
        actionableKeys={idleZoneActions}
        onTapCard={(inst, kind) => {
          if (prompt && prompt.kind === 'card' && prompt.min === 1 && prompt.max === 1) {
            // 单选提示：若点击的是候选项则直接提交并关闭查看器
            const idx = prompt.selects.findIndex((r) => refMatches(r, inst))
            if (idx >= 0) { setZoneView(null); void submit(Response.card([idx])); return }
          }
          if (prompt && prompt.kind === 'tribute' && prompt.min === 1 && prompt.max === 1) {
            const idx = prompt.selects.findIndex((r) => refMatches(r, inst))
            if (idx >= 0) { setZoneView(null); void submit(Response.tribute([idx])); return }
          }
          onCardTap(inst, true)
          void kind
        }}
        onLongPressCard={(inst) => openDetail(inst.code, inst)}
        onClose={() => setZoneView(null)}
      />

      <MaterialsSheet db={db} open={Boolean(matsView)} title={matsView?.title ?? ''} codes={matsView?.codes ?? []} onClose={() => setMatsView(null)} />
      <LogSheet open={logOpen} log={log} onClose={() => setLogOpen(false)} />

      {/* 菜单 */}
      <Sheet open={menuOpen} title="对局菜单" onClose={() => setMenuOpen(false)}>
        <div className="btn-col">
          <div className="small muted">当前：第 {snapshot.turn} 回合 · {phaseName} · {config.deckName0 ?? '己方'} vs {config.deckName1 ?? '对方'}</div>
          <button className="btn primary" disabled={busy} onClick={async () => { setMenuOpen(false); try { await getDuelController().restart({}); toast('已按相同配置与种子重新开始') } catch (e) { toast(e instanceof Error ? e.message : String(e), true) } }}>一键重开（相同起手与种子）</button>
          <button className="btn" disabled={busy} onClick={async () => { setMenuOpen(false); try { await getDuelController().restart({ newSeed: true }); toast('已使用新的随机种子重新开始') } catch (e) { toast(e instanceof Error ? e.message : String(e), true) } }}>重新开始（新的随机起手）</button>
          <button className="btn" disabled={busy} onClick={async () => { setMenuOpen(false); try { await getDuelController().restart({ newSeed: true, clearCustomHands: true }); toast('已清除自定义起手并重新开始') } catch (e) { toast(e instanceof Error ? e.message : String(e), true) } }}>清除自定义起手并重开</button>
          <button className="btn" onClick={() => { void saveRecord() }} disabled={saving}>{saving ? '保存中…' : '保存练习记录'}</button>
          <button className="btn" onClick={() => { setMenuOpen(false); setLogOpen(true) }}>查看决斗日志（{log.length}）</button>
          <div className="divider" />
          <div className="section-title" style={{ margin: '0 0 4px' }}>回退到之前的操作</div>
          {rewindPoints.length <= 1 ? <div className="tiny muted">暂无可回退的操作（销毁并重建引擎后重放已记录的响应）。</div> : (
            <div className="pick-list" style={{ maxHeight: '24dvh', padding: 0 }}>
              {rewindPoints.slice().reverse().map(({ h, i }) => (
                <button key={i} className="pick-item" disabled={busy || i === currentIndex} onClick={async () => {
                  setMenuOpen(false)
                  try {
                    await getDuelController().rewindTo(i)
                    toast(`已回退到：${h.label}`)
                  } catch (e) {
                    toast(e instanceof Error ? e.message : String(e), true)
                  }
                }}>
                  <span className="badge">{i + 1}</span>
                  <span className="grow col" style={{ gap: 1 }}>
                    <span className="pname">{h.label}</span>
                    <span className="pdesc">{h.auto ? '自动响应' : h.responseLabel ? `已执行：${h.responseLabel}` : '当前节点'}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
          <div className="divider" />
          {recActive ? (
            <button
              className="btn primary" data-testid="record-toggle-btn" disabled={busy}
              onClick={async () => {
                setMenuOpen(false)
                const rec = await useRecordingStore.getState().stopRecording()
                if (rec) toast(`已保存展开路线（${rec.nodes.length} 步），可在首页查看`)
                else toast('本次录制没有记录到操作，已取消录制')
              }}
            >结束录制并保存展开路线（已记录 {recNodeCount} 步）</button>
          ) : (
            <button
              className="btn" data-testid="record-toggle-btn"
              onClick={() => {
                setMenuOpen(false)
                useRecordingStore.getState().startRecording(db, {
                  deckName0: config.deckName0 ?? config.deck0.name,
                  deckName1: config.deckName1 ?? config.deck1.name,
                  dataVersion,
                  startTurn: snapshot.turn,
                  playerLabel: (p) => (p === mySeat ? '我方' : '对方'),
                  hideDrawOf: revealOppHand ? null : topSeat,
                })
                toast('开始录制展开路线：接下来的操作会记录到展开路线，可在菜单中随时结束')
              }}
            >开始录制展开路线</button>
          )}
          <button className="btn danger" onClick={async () => { setMenuOpen(false); await getDuelController().abort(); }}>快速结束本局</button>
          <button className="btn ghost" onClick={async () => { setMenuOpen(false); if (useRecordingStore.getState().active) { await useRecordingStore.getState().stopRecording() } await getDuelController().dispose(); navigate('/') }}>结束并返回首页</button>
        </div>
      </Sheet>
    </div>
  )
}

/** 宣言卡名时的全卡池筛选（按引擎 opcode 规则过滤） */
function AnnounceCardPicker(props: { open: boolean; opcodes: bigint[]; onClose: () => void; onPick: (code: number) => void }) {
  const db = useAppStore((s) => s.db)!
  const matched = useMemo(() => {
    const set = new Set<number>()
    const opcodes = props.opcodes
    for (const c of db.cards) {
      if (c.type & CardType.TOKEN) continue
      try {
        if (cardMatchesOpcode(toOcgCardData(c), opcodes as never)) set.add(c.code)
      } catch { /* 忽略无法求值的条件 */ }
    }
    return set
  }, [db, props.opcodes])
  return (
    <CardPickerSheet
      open={props.open}
      title="选择要宣言的卡牌"
      onClose={props.onClose}
      onPick={props.onPick}
      filter={(c) => matched.has(c.code)}
      hint={`符合宣言条件的卡牌共 ${matched.size} 张；可输入卡名或卡密搜索。`}
    />
  )
}

function allSnapshotInstances(snapshot: NonNullable<ReturnType<typeof useDuelStore.getState>['snapshot']>): CardInstance[] {
  const out: CardInstance[] = []
  for (const p of snapshot.players) {
    if (!p) continue
    if (p.fzone) out.push(p.fzone)
    for (const z of [p.mzone, p.szone, p.hand, p.grave, p.banished, p.extra, p.deck]) {
      for (const c of z) if (c) out.push(c)
    }
  }
  for (const c of snapshot.emzone) if (c) out.push(c)
  return out
}

function findInstanceByKey(snapshot: NonNullable<ReturnType<typeof useDuelStore.getState>['snapshot']>, key: string): CardInstance | null {
  return allSnapshotInstances(snapshot).find((c) => c.key === key) ?? null
}

function findInstanceByRef(snapshot: NonNullable<ReturnType<typeof useDuelStore.getState>['snapshot']>, ref: CardRef): CardInstance | null {
  const list = allSnapshotInstances(snapshot)
  return list.find((c) => c.code === ref.code && c.controller === ref.controller && c.location === ref.location && c.sequence === ref.sequence)
    ?? list.find((c) => c.code === ref.code && c.controller === ref.controller)
    ?? null
}

// 保留给将来“失败原因/日志导出”功能使用
export function extractLogText(log: LogEntry[]): string[] {
  return log.map((l) => l.text)
}

// 供调试：将事件转换为文本
export function debugFormat(events: Parameters<typeof formatEvents>[0], db: Parameters<typeof formatEvents>[1]) {
  return formatEvents(events, db)
}

export { positionLabel }
