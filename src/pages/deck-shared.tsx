// 卡组管理与卡组编辑器共用的小组件、纯函数与导入导出辅助。
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useAppStore } from '../app/app-store'
import type { CardDatabase } from '../cards/card-db'
import { CardType, cardTypeLabel, isMonster } from '../cards/constants'
import { Modal, Sheet } from '../components/Sheet'
import { toast } from '../components/Toast'
import type { DeckSection } from '../decks/deck-utils'
import type { Deck, LegalityMode, Lflist } from '../decks/types'
import { getLflist } from '../decks/lflist'
import { MAX_YDK_BYTES, parseDeckText, parseYdk, type ParsedDeckText } from '../decks/ydk'
import { isYdkeCode, parseYdke, YDKE_PREFIX } from '../decks/ydke'

export const SECTION_LABELS: Record<DeckSection, string> = {
  main: '主卡组',
  extra: '额外卡组',
  side: '副卡组',
}

/** 单次导入每个分节允许的最大条目数 */
export const MAX_IMPORT_SECTION_ENTRIES = 200

/** 编辑器合法性模式 / 禁限卡表选择的持久化键（settings 存储） */
export const DECK_EDITOR_LEGALITY_KEY = 'deckEditorLegality'

export const MODE_LABELS: Record<LegalityMode, string> = {
  standard: '标准构筑',
  unlimited: '无限制练习',
  custom: '自定义练习',
}

export interface SectionGroup {
  code: number
  count: number
}

/** 按精确卡密分组，保持首次出现的顺序 */
export function groupSection(cards: readonly number[]): SectionGroup[] {
  const byCode = new Map<number, SectionGroup>()
  const out: SectionGroup[] = []
  for (const code of cards) {
    const g = byCode.get(code)
    if (g) g.count += 1
    else {
      const ng: SectionGroup = { code, count: 1 }
      byCode.set(code, ng)
      out.push(ng)
    }
  }
  return out
}

/**
 * 将某张卡（整组副本）在分节内上移或下移一个「不同卡密」的位置。
 * 以首次出现顺序的分组为单位交换，并把分节规范化为「相同卡密连续排列」。
 */
export function moveCardGroup(deck: Deck, code: number, section: DeckSection, dir: -1 | 1): Deck {
  const groups = groupSection(deck[section])
  const idx = groups.findIndex((g) => g.code === code)
  const target = idx + dir
  if (idx < 0 || target < 0 || target >= groups.length) return deck
  const nextGroups = [...groups]
  const [moved] = nextGroups.splice(idx, 1)
  nextGroups.splice(target, 0, moved)
  const cards: number[] = []
  for (const g of nextGroups) {
    for (let k = 0; k < g.count; k++) cards.push(g.code)
  }
  const next: Deck = { ...deck, main: [...deck.main], extra: [...deck.extra], side: [...deck.side] }
  next[section] = cards
  next.updatedAt = Math.max(Date.now(), deck.updatedAt + 1)
  return next
}

/** 卡组行 / 详情里的副标题：类型 + 怪兽数值 + 共投入张数 */
export function cardSubLine(db: CardDatabase, code: number, count: number): string {
  const card = db.get(code)
  if (!card) return `未知卡牌 · 共投入 ${count} 张`
  const parts: string[] = [cardTypeLabel(card.type)]
  if (isMonster(card.type)) {
    const isLink = (card.type & CardType.LINK) !== 0
    const isXyz = (card.type & CardType.XYZ) !== 0
    parts.push(isLink ? `ATK ${card.atk}` : `ATK ${card.atk} / DEF ${card.def}`)
    if (isLink) parts.push(`连接 ${card.level}`)
    else if (isXyz) parts.push(`阶级 ${card.level}`)
    else parts.push(`等级 ${card.level}`)
    if ((card.type & CardType.PENDULUM) !== 0) parts.push(`刻度 ${card.lscale}/${card.rscale}`)
  }
  parts.push(`共投入 ${count} 张`)
  return parts.join(' · ')
}

/** 搜索结果副标题：类型 + 攻防 + 等级 */
export function searchResultSubLine(db: CardDatabase, code: number): string {
  const card = db.get(code)
  if (!card) return `未知卡牌 · ${code}`
  const label = cardTypeLabel(card.type)
  if (!isMonster(card.type)) return `${label} · 卡密 ${code}`
  if ((card.type & CardType.LINK) !== 0) return `${label} · ATK ${card.atk} · L${card.level}`
  return `${label} · ATK ${card.atk} / DEF ${card.def} · L${card.level}`
}

/** 列表中的「更新于 …」时间文本 */
export function formatUpdatedAt(ts: number): string {
  const d = new Date(ts)
  if (!Number.isFinite(d.getTime())) return '—'
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()) {
    return `今天 ${hm}`
  }
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`
}

/** 合法性模式对应的编辑器同名卡上限（0 表示不限；custom 传 99 近似不限） */
export function maxCopiesForMode(mode: LegalityMode, unlimitedMaxCopies: number): number {
  if (mode === 'standard') return 3
  if (mode === 'unlimited') return unlimitedMaxCopies > 0 ? Math.floor(unlimitedMaxCopies) : 0
  return 99
}

export function maxCopiesLabel(mode: LegalityMode, unlimitedMaxCopies: number): string {
  if (mode === 'standard') return '3'
  if (mode === 'unlimited') return unlimitedMaxCopies > 0 ? String(Math.floor(unlimitedMaxCopies)) : '不限'
  return '不限'
}

/** 列表页摘要用的禁限卡表：优先 OCG，其次第一个 */
export function pickOcgLflist(lflists: readonly Lflist[]): Lflist | null {
  if (!lflists.length) return null
  return lflists.find((l) => /ocg/i.test(l.name) || /ocg/i.test(l.id)) ?? lflists[0]
}

/**
 * 解析某份卡组保存的合法性检查配置（无保存值时回退「标准构筑 + OCG 禁限卡表」）。
 * 卡组列表与编辑器共用同一套解析规则，保证合规状态与使用的卡表一致。
 */
export function resolveDeckLegality(
  deck: Pick<Deck, 'legalityMode' | 'lflistId'>,
  lflists: readonly Lflist[],
): { mode: LegalityMode; lflist: Lflist | null; label: string } {
  const mode: LegalityMode = deck.legalityMode ?? 'standard'
  const lflist = mode === 'standard' ? (getLflist(lflists, deck.lflistId) ?? pickOcgLflist(lflists)) : null
  const label = mode === 'standard'
    ? (lflist ? `${lflist.name} · ${lflist.date}` : '未选择禁限卡表')
    : (MODE_LABELS[mode] ?? mode)
  return { mode, lflist, label }
}

/** 生成安全的导出文件名（移除路径分隔符等非法字符） */
export function safeFileName(name: string, fallback: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|\r\n\t]+/g, '_').trim()
  return cleaned || fallback
}

/** 复制文本到剪贴板；可在无 Clipboard API 时回退到选中指定 textarea + execCommand */
export async function copyTextToClipboard(text: string, fallbackEl?: HTMLTextAreaElement | null): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // 权限被拒绝或非安全上下文：尝试回退方案
  }
  try {
    if (fallbackEl) {
      fallbackEl.focus()
      fallbackEl.select()
      fallbackEl.setSelectionRange(0, text.length)
      return document.execCommand('copy')
    }
  } catch {
    // 忽略
  }
  return false
}

/** 以文本 Blob 触发浏览器下载 */
export function downloadTextFile(filename: string, text: string): void {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
}

// ---------------------------------------------------------------------------
// 重命名弹窗
// ---------------------------------------------------------------------------

export function RenameModal(props: {
  open: boolean
  title?: string
  fieldLabel?: string
  placeholder?: string
  emptyMessage?: string
  initial: string
  confirmLabel?: string
  inputTestId?: string
  confirmTestId?: string
  onClose: () => void
  /** 返回后由调用方关闭弹窗；抛出异常时弹窗保持打开并提示 */
  onConfirm: (name: string) => void | Promise<void>
}) {
  const [value, setValue] = useState(props.initial)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (props.open) {
      setValue(props.initial)
      setBusy(false)
    }
  }, [props.open, props.initial])

  const submit = async () => {
    const trimmed = value.trim()
    if (!trimmed) {
      toast(props.emptyMessage ?? '卡组名称不能为空', true)
      return
    }
    if (busy) return
    setBusy(true)
    try {
      await props.onConfirm(trimmed)
    } catch (e) {
      toast(e instanceof Error ? e.message : '重命名失败', true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={props.open}
      title={props.title ?? '重命名卡组'}
      onClose={props.onClose}
      footer={
        <>
          <button type="button" className="btn ghost" onClick={props.onClose}>取消</button>
          <button
            type="button"
            className="btn primary grow"
            data-testid={props.confirmTestId ?? 'rename-confirm-btn'}
            disabled={busy}
            onClick={() => { void submit() }}
          >{props.confirmLabel ?? '确定'}</button>
        </>
      }
    >
      <div className="field">
        <label htmlFor="deck-rename-input">{props.fieldLabel ?? '卡组名称'}</label>
        <input
          id="deck-rename-input"
          className="input"
          data-testid={props.inputTestId ?? 'deck-name-input'}
          value={value}
          autoFocus
          maxLength={60}
          placeholder={props.placeholder ?? '输入卡组名称'}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void submit()
            }
          }}
        />
        <div className="tiny mute">名称保存在本机，最多 60 个字符。</div>
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// 确认弹窗（删除等破坏性操作）
// ---------------------------------------------------------------------------

export function ConfirmModal(props: {
  open: boolean
  title: string
  message: ReactNode
  confirmLabel?: string
  confirmTestId?: string
  danger?: boolean
  onClose: () => void
  onConfirm: () => void | Promise<void>
}) {
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (props.open) setBusy(false)
  }, [props.open])

  const run = async () => {
    if (busy) return
    setBusy(true)
    try {
      await props.onConfirm()
    } catch (e) {
      toast(e instanceof Error ? e.message : '操作失败', true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={props.open}
      title={props.title}
      onClose={props.onClose}
      footer={
        <>
          <button type="button" className="btn ghost" onClick={props.onClose}>取消</button>
          <button
            type="button"
            className={`btn grow ${props.danger ? 'danger' : 'primary'}`}
            data-testid={props.confirmTestId ?? 'confirm-btn'}
            disabled={busy}
            onClick={() => { void run() }}
          >{props.confirmLabel ?? '确定'}</button>
        </>
      }
    >
      <div className="small" style={{ lineHeight: 1.65 }}>{props.message}</div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// 导入弹层（YDK / 卡组文本）
// ---------------------------------------------------------------------------

/** 文件输入选择的文件超过此大小时直接拒绝（与 MAX_YDK_BYTES 一致） */
export const MAX_IMPORT_FILE_BYTES = MAX_YDK_BYTES

export type DeckImportMode = 'ydk' | 'text' | 'ydke'

export interface DeckImportSheetProps {
  open: boolean
  mode: DeckImportMode
  onClose: () => void
  /** 通过校验后调用；是否关闭弹层由调用方决定 */
  onConfirm: (parsed: ParsedDeckText, name: string) => void | Promise<void>
}

function parseImportText(mode: DeckImportMode, text: string, db: CardDatabase): ParsedDeckText {
  // 任何模式下粘贴 ydke:// 卡组码都按 YDKE 解析；YDKE 模式下非卡组码则给出明确错误
  if (mode === 'ydke' || isYdkeCode(text)) return parseYdke(text, db)
  return mode === 'ydk' ? parseYdk(text, db) : parseDeckText(text, db)
}

const IMPORT_TITLES: Record<DeckImportMode, string> = { ydk: '导入 YDK', text: '导入卡组文本', ydke: '导入 YDKE 卡组码' }
const IMPORT_DEFAULT_NAMES: Record<DeckImportMode, string> = { ydk: '导入的卡组 (YDK)', text: '导入的卡组 (文本)', ydke: '导入的卡组 (YDKE)' }

function limitErrorsOf(parsed: ParsedDeckText): string[] {
  const out: string[] = []
  const check = (label: string, n: number) => {
    if (n > MAX_IMPORT_SECTION_ENTRIES) out.push(`${label}共 ${n} 张，超过单次导入上限 ${MAX_IMPORT_SECTION_ENTRIES} 张`)
  }
  check('主卡组', parsed.main.length)
  check('额外卡组', parsed.extra.length)
  check('副卡组', parsed.side.length)
  return out
}

export function DeckImportSheet(props: DeckImportSheetProps) {
  const { open, mode } = props
  const db = useAppStore((s) => s.db)
  const [text, setText] = useState('')
  const [fileName, setFileName] = useState('')
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setText('')
    setFileName('')
    setBusy(false)
    if (fileRef.current) fileRef.current.value = ''
  }, [open, mode])

  const parsed = useMemo<ParsedDeckText | null>(() => {
    if (!db || !open || !text.trim()) return null
    return parseImportText(mode, text, db)
  }, [db, open, mode, text])

  const limitErrors = useMemo(() => (parsed ? limitErrorsOf(parsed) : []), [parsed])
  const allErrors = useMemo(() => (parsed ? [...parsed.errors, ...limitErrors] : []), [parsed, limitErrors])
  const unknownIds = useMemo(() => {
    if (!parsed) return []
    const ids = new Set<number>()
    for (const w of parsed.warnings) {
      const m = /未知卡牌 ID (\d+)/.exec(w)
      if (m) ids.add(Number(m[1]))
    }
    return [...ids]
  }, [parsed])

  if (!db) return null

  const defaultName = IMPORT_DEFAULT_NAMES[mode]
  const finalName = fileName.trim() || defaultName
  const total = parsed ? parsed.main.length + parsed.extra.length + parsed.side.length : 0

  const confirm = async () => {
    if (busy) return
    if (!text.trim()) {
      toast('请粘贴卡组内容，或先选择文件', true)
      return
    }
    // 以点击时的最新文本重新解析，避免防抖/预览延迟导致导入旧内容
    const result = parseImportText(mode, text, db)
    if (result.errors.length > 0) {
      toast(result.errors[0], true)
      return
    }
    const over = limitErrorsOf(result)
    if (over.length > 0) {
      toast(over[0], true)
      return
    }
    if (result.main.length + result.extra.length + result.side.length === 0) {
      toast('没有解析到可导入的卡牌', true)
      return
    }
    setBusy(true)
    try {
      await props.onConfirm(result, finalName)
    } catch (e) {
      toast(e instanceof Error ? e.message : '导入失败', true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      open={open}
      title={IMPORT_TITLES[mode]}
      onClose={props.onClose}
      footer={
        <>
          <button type="button" className="btn ghost" onClick={props.onClose}>取消</button>
          <button
            type="button"
            className="btn primary grow"
            data-testid="import-confirm-btn"
            disabled={busy}
            onClick={() => { void confirm() }}
          >{busy ? '导入中…' : '导入'}</button>
        </>
      }
    >
      <div className="col">
        <div className="tiny mute">
          {mode === 'ydke'
            ? `粘贴以 ${YDKE_PREFIX} 开头的卡组码（形如 ydke://主卡组!额外卡组!副卡组!）。在 YDK / 卡组文本导入框中粘贴 YDKE 卡组码也会自动识别。`
            : mode === 'ydk'
              ? '支持 .ydk 文件或直接粘贴文本（#main / #extra / !side，每行一个卡牌 ID），最大 1MB；也可直接粘贴 ydke:// 卡组码。'
              : '每行「数量 卡名」或「数量 卡牌ID」，可用 #主卡组 / #额外卡组 / #副卡组 分节，最大 1MB；也可直接粘贴 ydke:// 卡组码。'}
        </div>
        {mode !== 'ydke' && (
        <div className="field">
          <label htmlFor="deck-import-file">选择文件（.ydk / .txt）</label>
          <input
            id="deck-import-file"
            ref={fileRef}
            className="input"
            type="file"
            accept=".ydk,.txt,text/plain"
            data-testid="import-file-input"
            style={{ padding: '7px 8px', fontSize: 12.5 }}
            onChange={async (e) => {
              const input = e.currentTarget
              const file = input.files?.[0]
              if (!file) return
              if (file.size > MAX_IMPORT_FILE_BYTES) {
                toast(`文件过大（${file.size} 字节），上限为 ${MAX_IMPORT_FILE_BYTES} 字节`, true)
                input.value = ''
                return
              }
              try {
                const content = await file.text()
                setText(content)
                setFileName(file.name.replace(/\.[^.]+$/, '').trim())
                // 清空文件框，便于再次选择同一个文件时仍能触发 change
                input.value = ''
              } catch {
                toast('读取文件失败', true)
              }
            }}
          />
        </div>
        )}
        <div className="field">
          <label htmlFor="deck-import-text">{mode === 'ydke' ? '粘贴 YDKE 卡组码' : '或粘贴内容'}</label>
          <textarea
            id="deck-import-text"
            className="textarea mono"
            data-testid="import-textarea"
            placeholder={mode === 'ydke' ? 'ydke://...!...!...!' : mode === 'ydk' ? '#main\n89631139\n#extra\n!side' : '3 青眼白龙\n1 死者苏生\n#额外卡组\n1 真红眼黑龙'}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>

        {parsed && (
          <div className="card-box">
            <div className="row between" style={{ marginBottom: 6, gap: 8 }}>
              <b className="small">解析预览</b>
              <span className="tiny mute ellipsis">{finalName}</span>
            </div>
            <div className="chips">
              <span className="chip">主卡组 {parsed.main.length}</span>
              <span className="chip">额外 {parsed.extra.length}</span>
              <span className="chip">副卡组 {parsed.side.length}</span>
            </div>
            {unknownIds.length > 0 && (
              <div className="tiny" style={{ marginTop: 6, color: 'var(--gold)', wordBreak: 'break-word' }}>
                未知卡牌 ID：{unknownIds.join('、')}
              </div>
            )}
            {total === 0 && allErrors.length === 0 && (
              <div className="tiny mute" style={{ marginTop: 6 }}>没有解析到可导入的卡牌。</div>
            )}
            {allErrors.length > 0 && (
              <div style={{ marginTop: 8 }}>
                <div className="tiny" style={{ color: '#ef9a9d', fontWeight: 700, marginBottom: 4 }}>错误（{allErrors.length}）</div>
                <ul className="deck-issue-list">
                  {allErrors.slice(0, 12).map((m, i) => (
                    <li key={i} className="small" style={{ color: '#ef9a9d' }}>· {m}</li>
                  ))}
                  {allErrors.length > 12 && <li className="tiny mute">… 还有 {allErrors.length - 12} 条</li>}
                </ul>
              </div>
            )}
            {parsed.warnings.length > 0 && (
              <div style={{ marginTop: 8 }}>
                <div className="tiny" style={{ color: 'var(--gold)', fontWeight: 700, marginBottom: 4 }}>警告（{parsed.warnings.length}）</div>
                <ul className="deck-issue-list">
                  {parsed.warnings.slice(0, 12).map((m, i) => (
                    <li key={i} className="small" style={{ color: '#e3b765' }}>· {m}</li>
                  ))}
                  {parsed.warnings.length > 12 && <li className="tiny mute">… 还有 {parsed.warnings.length - 12} 条</li>}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </Sheet>
  )
}

// ---------------------------------------------------------------------------
// 导出弹层（只读文本 + 复制 + 下载）
// ---------------------------------------------------------------------------

export function ExportSheet(props: {
  open: boolean
  title: string
  text: string
  filename: string
  onClose: () => void
}) {
  const ref = useRef<HTMLTextAreaElement>(null)

  const copy = async () => {
    const ok = await copyTextToClipboard(props.text, ref.current)
    toast(ok ? '已复制到剪贴板' : '复制失败，请长按文本手动复制', !ok)
  }

  const download = () => {
    try {
      downloadTextFile(props.filename, props.text)
      toast(`已开始下载 ${props.filename}`)
    } catch {
      toast('下载失败', true)
    }
  }

  return (
    <Sheet
      open={props.open}
      title={props.title}
      onClose={props.onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={() => { void copy() }}>复制</button>
          <button type="button" className="btn primary grow" onClick={download}>下载文件</button>
        </>
      }
    >
      <div className="col">
        <div className="tiny mute">文件名：{props.filename}（文本只读，点击可全选）</div>
        <textarea
          ref={ref}
          className="textarea mono"
          data-testid="export-textarea"
          readOnly
          value={props.text}
          rows={12}
          style={{ minHeight: 220, fontSize: 12, whiteSpace: 'pre' }}
          onFocus={(e) => e.currentTarget.select()}
        />
      </div>
    </Sheet>
  )
}
