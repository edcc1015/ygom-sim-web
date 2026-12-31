import { Icon } from '../components/Icon'
import { useEffect, useMemo, useState } from 'react'
import { useAppStore } from '../app/app-store'
import { navigate } from '../app/router'
import { Sheet } from '../components/Sheet'
import { toast } from '../components/Toast'
import { useDecksStore } from '../decks/deck-store'
import { checkDeck } from '../decks/legality'
import type { Deck } from '../decks/types'
import {
  ConfirmModal,
  DeckImportSheet,
  RenameModal,
  formatUpdatedAt,
  resolveDeckLegality,
} from './deck-shared'
import '../styles/deck-pages.css'

function deckPath(id: string): string {
  return `/decks/${encodeURIComponent(id)}`
}

export function DecksPage() {
  const db = useAppStore((s) => s.db)
  const lflists = useAppStore((s) => s.lflists)
  const decks = useDecksStore((s) => s.decks)
  const loaded = useDecksStore((s) => s.loaded)
  const unlimitedMaxCopies = useAppStore((s) => s.settings.unlimitedMaxCopies)
  const loadError = useDecksStore((s) => s.error)

  const [menuDeck, setMenuDeck] = useState<Deck | null>(null)
  const [renameDeck, setRenameDeck] = useState<Deck | null>(null)
  const [deleteDeck, setDeleteDeck] = useState<Deck | null>(null)
  const [importMode, setImportMode] = useState<'ydk' | 'text' | 'ydke' | null>(null)
  const [presetBusy, setPresetBusy] = useState(false)

  useEffect(() => {
    void useDecksStore.getState().load()
  }, [])

  // 列表页按每份卡组自己保存的检查模式与禁限卡表检查（旧卡组默认标准构筑 + OCG）
  const legality = useMemo(() => {
    const map = new Map<string, { ok: boolean; label: string }>()
    if (!db) return map
    for (const d of decks) {
      const resolved = resolveDeckLegality(d, lflists)
      const ok = checkDeck(d, db, {
        mode: resolved.mode,
        lflist: resolved.lflist,
        maxSameName: resolved.mode === 'unlimited' ? unlimitedMaxCopies : undefined,
      }).ok
      map.set(d.id, { ok, label: resolved.label })
    }
    return map
  }, [decks, db, lflists, unlimitedMaxCopies])

  const handleNew = async () => {
    try {
      const created = await useDecksStore.getState().create({ name: '新卡组' })
      navigate(deckPath(created.id))
    } catch (e) {
      toast(e instanceof Error ? e.message : '新建卡组失败', true)
    }
  }

  const handlePresets = async () => {
    if (presetBusy) return
    setPresetBusy(true)
    try {
      const created = await useDecksStore.getState().importPresets()
      if (created.length === 0) toast('没有可导入的示例卡组', true)
      else toast(`已导入 ${created.length} 个示例卡组`)
    } catch (e) {
      toast(e instanceof Error ? e.message : '导入示例卡组失败', true)
    } finally {
      setPresetBusy(false)
    }
  }

  const handleRename = async (name: string) => {
    if (!renameDeck) return
    await useDecksStore.getState().rename(renameDeck.id, name)
    setRenameDeck(null)
    toast('已重命名')
  }

  const handleDuplicate = async (deck: Deck) => {
    try {
      const copy = await useDecksStore.getState().duplicate(deck.id)
      setMenuDeck(null)
      if (!copy) {
        toast('复制失败：卡组不存在', true)
        return
      }
      toast(`已复制为「${copy.name}」`)
    } catch (e) {
      toast(e instanceof Error ? e.message : '复制卡组失败', true)
    }
  }

  const handleDelete = async () => {
    if (!deleteDeck) return
    const target = deleteDeck
    await useDecksStore.getState().remove(target.id)
    setDeleteDeck(null)
    setMenuDeck(null)
    toast(`已删除「${target.name}」`)
  }

  return (
    <div className="page page-decks">
      <div className="page-header">
        <button type="button" className="btn ghost icon" aria-label="返回首页" onClick={() => navigate('/')}><Icon name="chevron-left" size={18} /></button>
        <h1>卡组管理</h1>
        <button type="button" className="btn primary sm" data-testid="new-deck-btn" onClick={() => { void handleNew() }}><Icon name="plus" size={16} />新建</button>
      </div>

      <div className="page-body">
        <div className="btn-row" style={{ marginBottom: 12 }}>
          <button type="button" className="btn sm" onClick={() => { void handleNew() }}>新建卡组</button>
          <button type="button" className="btn sm" data-testid="import-ydk-btn" onClick={() => setImportMode('ydk')}>导入 YDK</button>
          <button type="button" className="btn sm" data-testid="import-ydke-btn" onClick={() => setImportMode('ydke')}>导入 YDKE 卡组码</button>
          <button type="button" className="btn sm" data-testid="import-text-btn" onClick={() => setImportMode('text')}>导入卡组文本</button>
          <button type="button" className="btn sm" data-testid="presets-btn" disabled={presetBusy} onClick={() => { void handlePresets() }}>导入示例卡组</button>
        </div>

        {!loaded ? (
          <div className="empty">
            <div className="big"><Icon name="layers" size={32} /></div>
            <div>正在读取卡组…</div>
          </div>
        ) : decks.length === 0 ? (
          <div className="empty">
            <div className="big"><Icon name="layers" size={32} /></div>
            <div style={{ fontWeight: 700, color: 'var(--text)' }}>还没有卡组</div>
            <div className="small">
              {loadError ? `读取卡组时出错：${loadError}。可以重试或新建卡组。` : '新建一个空白卡组开始构筑，导入 YDK / 卡组文本，或一键导入内置示例卡组。'}
            </div>
            <div className="btn-row" style={{ justifyContent: 'center', marginTop: 4 }}>
              <button type="button" className="btn primary" onClick={() => { void handleNew() }}>新建卡组</button>
              <button type="button" className="btn" disabled={presetBusy} onClick={() => { void handlePresets() }}>导入示例卡组</button>
            </div>
          </div>
        ) : (
          <>
            <div className="section-title" style={{ marginTop: 2 }}>
              <span>我的卡组</span>
              <span className="tiny mute" style={{ fontWeight: 400 }}>共 {decks.length} 个 · 点击进入编辑</span>
            </div>
            <div className="list">
              {decks.map((d) => {
                const info = legality.get(d.id) ?? { ok: false, label: '' }
                const ok = info.ok
                return (
                  <div key={d.id} className="list-row deck-list-row">
                    <button
                      type="button"
                      className="deck-list-main"
                      data-testid="deck-row"
                      aria-label={`编辑卡组 ${d.name}`}
                      onClick={() => {
                        void useDecksStore.getState().markRecent(d.id)
                        navigate(deckPath(d.id))
                      }}
                    >
                      <span className="title">{d.name}</span>
                      <span className="meta" style={{ whiteSpace: 'normal', lineHeight: 1.4 }}>
                        主卡组 {d.main.length} · 额外 {d.extra.length} · 副卡组 {d.side.length} · 更新于 {formatUpdatedAt(d.updatedAt)}
                      </span>
                      <span style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignSelf: 'flex-start' }}>
                        <span className={`chip ${ok ? 'green' : 'red'}`} style={{ padding: '1px 8px', fontSize: 11 }}>
                          {ok ? '合规' : '不合规'}
                        </span>
                        <span className="chip" data-testid="deck-lflist-chip" style={{ padding: '1px 8px', fontSize: 11 }}>
                          {info.label}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="btn ghost icon sm deck-row-more"
                      aria-label={`${d.name} 的更多操作`}
                      data-testid="deck-more-btn"
                      onClick={() => setMenuDeck(d)}
                    ><Icon name="more" size={16} /></button>
                  </div>
                )
              })}
            </div>
            <div className="tiny mute" style={{ marginTop: 10, padding: '0 2px' }}>
              合规状态按各卡组自己保存的检查模式与禁限卡表检查（未设置时默认「标准构筑 + OCG」）；旁边显示该卡组使用的禁限卡表，进入卡组编辑器可切换并查看具体问题。
            </div>
          </>
        )}
      </div>

      {/* 单个卡组的操作菜单 */}
      <Sheet open={menuDeck !== null} title={menuDeck?.name ?? '卡组操作'} onClose={() => setMenuDeck(null)}>
        {menuDeck && (
          <div className="btn-col">
            <button
              type="button"
              className="btn block deck-press"
              data-testid="deck-action-rename"
              onClick={() => {
                setRenameDeck(menuDeck)
                setMenuDeck(null)
              }}
            ><Icon name="edit" size={16} />重命名</button>
            <button
              type="button"
              className="btn block deck-press"
              data-testid="deck-action-duplicate"
              onClick={() => { void handleDuplicate(menuDeck) }}
            >⧉ 复制卡组</button>
            <button
              type="button"
              className="btn block danger deck-press"
              data-testid="deck-action-delete"
              onClick={() => {
                setDeleteDeck(menuDeck)
                setMenuDeck(null)
              }}
            ><Icon name="trash" size={16} />删除卡组</button>
          </div>
        )}
      </Sheet>

      <RenameModal
        open={renameDeck !== null}
        initial={renameDeck?.name ?? ''}
        confirmLabel="保存名称"
        confirmTestId="confirm-btn"
        onClose={() => setRenameDeck(null)}
        onConfirm={handleRename}
      />

      <ConfirmModal
        open={deleteDeck !== null}
        title="删除卡组"
        danger
        confirmLabel="删除"
        confirmTestId="confirm-btn"
        message={<>确定要删除卡组「<b>{deleteDeck?.name}</b>」吗？删除后无法恢复。</>}
        onClose={() => setDeleteDeck(null)}
        onConfirm={handleDelete}
      />

      <DeckImportSheet
        open={importMode !== null}
        mode={importMode ?? 'ydk'}
        onClose={() => setImportMode(null)}
        onConfirm={async (parsed, name) => {
          const created = await useDecksStore.getState().importParsed(name, parsed.main, parsed.extra, parsed.side)
          setImportMode(null)
          toast(`已导入「${created.name}」`)
          navigate(deckPath(created.id))
        }}
      />
    </div>
  )
}
