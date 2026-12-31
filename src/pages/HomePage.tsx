import { useEffect, useRef, useState } from 'react'
import { useAppStore } from '../app/app-store'
import { navigate } from '../app/router'
import { useDecksStore } from '../decks/deck-store'
import { toast } from '../components/Toast'
import { Icon } from '../components/Icon'
import { DuelPreview } from '../components/DuelPreview'
import { ConfirmModal, RenameModal } from './deck-shared'
import { RouteViewerSheet } from '../components/RouteViewerSheet'
import { useRecordingStore } from '../recordings/recorder'
import { downloadBlob, downloadRecordingFile, parseRouteFileText, safeRecordingFileName } from '../recordings/route-file'
import { renderRouteImageBlob } from '../recordings/route-image'
import type { RouteRecording } from '../recordings/types'
import { countRouteSteps } from '../recordings/route-graph'

export function HomePage() {
  const version = useAppStore((s) => s.version)
  const db = useAppStore((s) => s.db)
  const decks = useDecksStore((s) => s.decks)
  const decksLoaded = useDecksStore((s) => s.loaded)
  const recentIds = useDecksStore((s) => s.recentIds)
  const loadDecks = useDecksStore((s) => s.load)
  const markRecent = useDecksStore((s) => s.markRecent)
  const importPresets = useDecksStore((s) => s.importPresets)

  const recordings = useRecordingStore((s) => s.recordings)
  const recordingsLoaded = useRecordingStore((s) => s.loaded)
  const loadRecordings = useRecordingStore((s) => s.loadRecordings)
  const removeRecording = useRecordingStore((s) => s.removeRecording)
  const renameRecording = useRecordingStore((s) => s.renameRecording)
  const saveImportedRecording = useRecordingStore((s) => s.saveImportedRecording)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [viewing, setViewing] = useState<RouteRecording | null>(null)
  const [deleting, setDeleting] = useState<RouteRecording | null>(null)
  const [renaming, setRenaming] = useState<RouteRecording | null>(null)
  const [imageBusyId, setImageBusyId] = useState<string | null>(null)

  useEffect(() => {
    void loadDecks()
  }, [loadDecks])
  useEffect(() => {
    void loadRecordings()
  }, [loadRecordings])

  const recent = recentIds.map((id) => decks.find((d) => d.id === id)).filter(Boolean).slice(0, 3)

  const onImportFile = async (file: File) => {
    try {
      if (file.size > 5_000_000) { toast('文件过大（上限 5 MB）', true); return }
      const text = await file.text()
      const parsed = parseRouteFileText(text)
      if (!parsed.ok) { toast(`导入失败：${parsed.error}`, true); return }
      await saveImportedRecording(parsed.recording)
      toast(`已导入展开路线「${parsed.recording.name}」（${countRouteSteps(parsed.recording.nodes)} 步）`)
    } catch (e) {
      toast(`导入失败：${e instanceof Error ? e.message : String(e)}`, true)
    }
  }

  const exportRouteImage = async (rec: RouteRecording) => {
    if (!db || imageBusyId) return
    setImageBusyId(rec.id)
    try {
      const blob = await renderRouteImageBlob(rec, db)
      downloadBlob(`${safeRecordingFileName(rec.name)}.png`, blob)
      toast('已生成展开路线图 PNG 并开始下载')
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), true)
    } finally {
      setImageBusyId(null)
    }
  }

  const fmtWhen = (ts: number) => {
    const d = new Date(ts)
    const p = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
  }

  return (
    <div className="page page-home">
      <div className="page-body">
        {/* 横屏时左右分栏；竖屏下包装层 display: contents，布局与原单列完全一致 */}
        <div className="home-cols">
          <div className="home-left">
            <div className="home-hero">
              <h1>卡组展开训练模拟器</h1>
              <p>真实 OCGCore 规则引擎 · 全卡池 · 单人展开、手坑应对与回退重放</p>
            </div>

            <DuelPreview db={db} />
          </div>

          <div className="home-right">
        <div className="home-actions">
          <button className="btn primary lg block home-start" onClick={() => navigate('/practice')}>
            <Icon name="play" size={18} />
            开始练习
          </button>
          <button className="home-link" onClick={() => navigate('/decks')}>
            <Icon name="layers" size={18} />
            <span className="home-link-text">
              <span className="t">卡组管理</span>
              <span className="d">构筑、导入导出 YDK、合法性检查</span>
            </span>
            <Icon name="chevron-right" size={16} className="home-link-arrow" />
          </button>
          <button className="home-link" onClick={() => navigate('/records')}>
            <Icon name="history" size={18} />
            <span className="home-link-text">
              <span className="t">练习记录</span>
              <span className="d">查看操作记录并复现对局</span>
            </span>
            <Icon name="chevron-right" size={16} className="home-link-arrow" />
          </button>
          <button className="home-link" onClick={() => navigate('/settings')}>
            <Icon name="sliders" size={18} />
            <span className="home-link-text">
              <span className="t">设置与数据</span>
              <span className="d">离线缓存、备份恢复、资源版本</span>
            </span>
            <Icon name="chevron-right" size={16} className="home-link-arrow" />
          </button>
        </div>

        <div className="section-title">
          <span>录制与展开路线</span>
          <button className="btn xs" data-testid="route-import-btn" onClick={() => fileInputRef.current?.click()}>导入记录文件</button>
        </div>
        <input
          ref={fileInputRef} type="file" accept=".json,.ygroute.json,application/json" style={{ display: 'none' }} data-testid="route-import-input"
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void onImportFile(f)
          }}
        />
        {!recordingsLoaded ? (
          <div className="card-box"><span className="muted small">正在读取录制…</span></div>
        ) : recordings.length === 0 ? (
          <div className="card-box">
            <div className="muted small">还没有录制。决斗中点击左上角菜单里的「开始录制展开路线」，结束时保存即可在这里查看、导出路线图图片或记录文件。</div>
          </div>
        ) : (
          <div className="route-list" data-testid="route-list">
            {recordings.map((r) => (
              <div key={r.id} className="route-row" data-testid="route-row" data-route-id={r.id}>
                <div className="route-row-main">
                  <div className="route-row-title ellipsis">{r.name}</div>
                  <div className="route-row-meta tiny muted">
                    {fmtWhen(r.createdAt)} · {countRouteSteps(r.nodes)} 步{r.startTurn ? ` · 第 ${r.startTurn}${r.endTurn && r.endTurn !== r.startTurn ? `–${r.endTurn}` : ''} 回合` : ''}{r.source === 'imported' ? ' · 导入' : ''}
                  </div>
                </div>
                <div className="route-row-actions">
                  <button className="btn xs" data-testid="route-view-btn" onClick={() => setViewing(r)}>路线图</button>
                  <button className="btn xs" data-testid="route-image-btn" disabled={imageBusyId === r.id} onClick={() => { void exportRouteImage(r) }}>{imageBusyId === r.id ? '生成中…' : '导出图片'}</button>
                  <button className="btn xs" data-testid="route-file-btn" onClick={() => { downloadRecordingFile(r, version?.dataVersion); toast('已导出展开路线记录文件') }}>导出文件</button>
                  <button className="btn xs" data-testid="route-rename-btn" onClick={() => setRenaming(r)}>重命名</button>
                  <button className="btn xs danger" data-testid="route-delete-btn" onClick={() => setDeleting(r)}>删除</button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="section-title">最近编辑的卡组</div>
        {!decksLoaded ? (
          <div className="card-box"><span className="muted small">正在读取本地卡组…</span></div>
        ) : recent.length === 0 ? (
          <div className="card-box col">
            <div className="muted small">还没有卡组。可以一键导入内置示例卡组，或前往卡组管理新建。</div>
            <div className="btn-row">
              <button
                className="btn sm primary"
                onClick={async () => {
                  try {
                    const created = await importPresets()
                    toast(`已导入 ${created.length} 个示例卡组`)
                  } catch (e) {
                    toast(e instanceof Error ? e.message : '导入失败', true)
                  }
                }}
              >导入示例卡组</button>
              <button className="btn sm" onClick={() => navigate('/decks')}>新建卡组</button>
            </div>
          </div>
        ) : (
          <div className="list">
            {recent.map((d) => d && (
              <button key={d.id} className="list-row" onClick={() => { void markRecent(d.id); navigate(`/decks/${d.id}`) }}>
                <div className="grow">
                  <div className="title">{d.name}</div>
                  <div className="meta">主卡组 {d.main.length} · 额外 {d.extra.length} · 副卡组 {d.side.length}</div>
                </div>
                <Icon name="chevron-right" size={16} className="home-link-arrow" />
              </button>
            ))}
          </div>
        )}

        {version && (
          <>
            <div className="section-title">引擎与数据</div>
            <div className="card-box">
              <div className="stat-grid">
                <div className="stat"><div className="v">{version.counts.cards.toLocaleString()}</div><div className="k">数据库卡牌</div></div>
                <div className="stat"><div className="v">{version.counts.scripts.toLocaleString()}</div><div className="k">效果脚本</div></div>
                <div className="stat"><div className="v">{version.counts.zhCards.toLocaleString()}</div><div className="k">中文文本覆盖</div></div>
              </div>
              <div className="kv" style={{ marginTop: 8 }}><span className="k">决斗引擎</span><span className="v">OCGCore {version.engine.version}（ocgcore-wasm）</span></div>
              <div className="kv"><span className="k">核心提交</span><span className="v mono">{version.engine.coreCommit.slice(0, 10)}</span></div>
              <div className="kv"><span className="k">数据版本</span><span className="v mono">{version.dataVersion}</span></div>
              <div className="tiny mute" style={{ marginTop: 8 }}>卡面与卡牌文本来自固定版本的开源数据（MyCard 社区图源、Project Ignis 脚本与数据库），不含官方游戏专有素材。</div>
            </div>
          </>
        )}
          </div>
        </div>
      </div>
      <RouteViewerSheet recording={viewing} db={db} dataVersion={version?.dataVersion} onClose={() => setViewing(null)} />
      <RenameModal
        open={Boolean(renaming)}
        title="重命名展开路线"
        fieldLabel="路线名称"
        placeholder="输入路线名称"
        emptyMessage="路线名称不能为空"
        initial={renaming?.name ?? ''}
        confirmLabel="保存"
        inputTestId="route-rename-input"
        confirmTestId="route-rename-confirm-btn"
        onClose={() => setRenaming(null)}
        onConfirm={async (name) => {
          if (renaming) {
            await renameRecording(renaming.id, name)
            setViewing((v) => (v && v.id === renaming.id ? { ...v, name } : v))
            toast('已重命名展开路线')
          }
          setRenaming(null)
        }}
      />
      <ConfirmModal
        open={Boolean(deleting)}
        title="删除展开路线"
        message={deleting ? `确定删除「${deleting.name}」吗？删除后无法恢复（已导出的文件不受影响）。` : ''}
        confirmLabel="删除"
        danger
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (deleting) {
            await removeRecording(deleting.id)
            toast('已删除展开路线')
          }
          setDeleting(null)
        }}
      />
    </div>
  )
}
