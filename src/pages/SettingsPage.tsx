import { Icon } from '../components/Icon'
import { useEffect, useRef, useState } from 'react'
import { useAppStore } from '../app/app-store'
import { navigate } from '../app/router'
import { Stepper, Switch } from '../components/Stepper'
import { toast } from '../components/Toast'
import { checkOfflineStatus, clearOfflineCaches, warmOfflineCache } from '../resources/offline'
import { createBackup, exportBackupJson, importBackupJson, estimateStorage, requestPersistence, clearAllData } from '../storage'
import type { BackupFile } from '../storage'
import { useDecksStore } from '../decks/deck-store'

function fmtBytes(n: number | undefined): string {
  if (!n && n !== 0) return '—'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(2)} MB`
}

export function SettingsPage() {
  const settings = useAppStore((s) => s.settings)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const version = useAppStore((s) => s.version)
  const [offline, setOffline] = useState<{ url: string; cached: boolean; size: number }[] | null>(null)
  const [warmProgress, setWarmProgress] = useState<{ done: number; total: number; label: string } | null>(null)
  const [estimate, setEstimate] = useState<{ usage?: number; quota?: number; percent?: number } | null>(null)
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge')
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const reloadDecks = useDecksStore((s) => s.load)

  const refreshOffline = async () => {
    try { setOffline(await checkOfflineStatus()) } catch { setOffline([]) }
  }
  const refreshEstimate = async () => { setEstimate(await estimateStorage()) }

  useEffect(() => {
    void refreshOffline()
    void refreshEstimate()
  }, [])

  const cachedCount = offline?.filter((o) => o.cached).length ?? 0
  const allCached = Boolean(offline && offline.length > 0 && cachedCount === offline.length)

  const warm = async () => {
    setBusy(true)
    try {
      const res = await warmOfflineCache((done, total, label) => setWarmProgress({ done, total, label: label.split('/').pop() ?? '' }))
      await refreshOffline()
      await refreshEstimate()
      if (res.failed.length) toast(`有 ${res.failed.length} 个资源缓存失败：${res.failed[0]}`, true)
      else toast('离线数据已全部缓存，可断网使用')
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), true)
    } finally {
      setBusy(false)
      setWarmProgress(null)
    }
  }

  const clearCaches = async () => {
    setBusy(true)
    try {
      const n = await clearOfflineCaches()
      await refreshOffline()
      await refreshEstimate()
      toast(n > 0 ? `已清除 ${n} 个缓存` : '没有可清除的缓存')
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), true)
    } finally { setBusy(false) }
  }

  const doExport = async () => {
    setBusy(true)
    try {
      const json = await exportBackupJson()
      const blob = new Blob([json], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      const d = new Date()
      const pad = (n: number) => String(n).padStart(2, '0')
      a.href = url
      a.download = `card-training-backup-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 3000)
      const backup: BackupFile = await createBackup()
      toast(`已导出备份：${backup.decks.length} 个卡组、${backup.records.length} 条记录`)
    } catch (e) {
      toast(`导出失败：${e instanceof Error ? e.message : String(e)}`, true)
    } finally { setBusy(false) }
  }

  const doImport = async (file: File) => {
    setBusy(true)
    try {
      if (file.size > 20_000_000) throw new Error('备份文件超过 20MB 上限')
      const text = await file.text()
      const res = await importBackupJson(text, { mode: importMode })
      // 重新加载卡组列表
      useDecksStore.setState({ loaded: false, decks: [] })
      await reloadDecks()
      toast(`导入完成：卡组 ${res.decks} 个、记录 ${res.records} 条、设置 ${res.settings} 项`)
    } catch (e) {
      toast(`导入失败：${e instanceof Error ? e.message : String(e)}`, true)
    } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const wipe = async () => {
    if (!window.confirm('确定清除本机保存的全部卡组、练习记录与设置吗？此操作不可撤销（建议先导出备份）。')) return
    setBusy(true)
    try {
      await clearAllData()
      useDecksStore.setState({ loaded: false, decks: [], recentIds: [] })
      toast('已清除本地数据')
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), true)
    } finally { setBusy(false) }
  }

  return (
    <div className="page page-settings">
      <div className="page-header">
        <button className="btn ghost icon" aria-label="返回" onClick={() => navigate('/')}><Icon name="chevron-left" size={18} /></button>
        <h1>设置与数据</h1>
      </div>
      <div className="page-body">
        {/* 每个分节包一层 .settings-section：竖屏 display: contents 保持原单列；宽屏横屏下参与两栏网格 */}
        <div className="settings-section">
        <div className="section-title">界面与处理偏好</div>
        <div className="card-box">
          <div className="toggle-row"><div><div>界面动画</div><div className="desc">弹层过渡与状态变化动画</div></div><Switch checked={settings.animations} onChange={(v) => updateSettings({ animations: v })} label="界面动画" /></div>
          <div className="toggle-row"><div><div>快速处理模式</div><div className="desc">跳过自动对手停顿；新建练习时的默认值</div></div><Switch checked={settings.fastMode} onChange={(v) => updateSettings({ fastMode: v })} label="快速处理模式" /></div>
          <div className="toggle-row"><div><div>默认展示对方手牌</div><div className="desc">练习设置中的默认值</div></div><Switch checked={settings.revealOpponentHand} onChange={(v) => updateSettings({ revealOpponentHand: v })} label="默认展示对方手牌" /></div>
          <div className="toggle-row"><div><div>默认展示卡组顺序</div><div className="desc">允许按顺序查看卡组剩余卡牌</div></div><Switch checked={settings.revealDecks} onChange={(v) => updateSettings({ revealDecks: v })} label="默认展示卡组顺序" /></div>
          <div className="toggle-row"><div><div>决斗结束自动保存记录</div><div className="desc">保存完整重放日志与操作日志到本机</div></div><Switch checked={settings.autoSaveRecord} onChange={(v) => updateSettings({ autoSaveRecord: v })} label="自动保存记录" /></div>
          <div className="field" style={{ marginBottom: 6 }}>
            <label>默认时点提示（AUTO / ON / OFF）</label>
            <div className="seg" role="group" aria-label="默认时点提示">
              {(['auto', 'on', 'off'] as const).map((m) => (
                <button key={m} type="button" className={settings.timingMode === m ? 'active' : ''} onClick={() => updateSettings({ timingMode: m })}>时点 {m.toUpperCase()}</button>
              ))}
            </div>
            <div className="tiny muted">AUTO：仅当有可发动的效果（或强制连锁）时停下；ON：每个连锁时点都停下确认；OFF：自动跳过所有非强制连锁时点（强制效果不受影响）。新建练习时的默认值，决斗中可随时在顶部栏切换。</div>
          </div>
          <div className="toggle-row">
            <div><div>无限制练习同名卡上限</div><div className="desc">0 表示不限制同名卡数量</div></div>
            <Stepper value={settings.unlimitedMaxCopies} min={0} max={10} onChange={(v) => updateSettings({ unlimitedMaxCopies: v })} ariaLabel="同名卡上限" />
          </div>
        </div>
        </div>

        <div className="settings-section">
        <div className="section-title">离线使用（PWA）</div>
        <div className="card-box">
          <div className="row between">
            <div>
              <div style={{ fontWeight: 700 }}>{allCached ? '离线数据已就绪' : offline === null ? '正在检查离线缓存…' : `离线缓存：${cachedCount} / ${offline.length} 项`}</div>
              <div className="tiny muted">首次打开后，脚本包（约 5MB）、引擎 WASM 与卡牌文本会随使用被缓存；点击下方按钮可一次缓存全部资源，之后断网也能练习。</div>
            </div>
          </div>
          {warmProgress && (
            <div style={{ marginTop: 8 }}>
              <div className="tiny muted">正在缓存（{warmProgress.done}/{warmProgress.total}）：{warmProgress.label}</div>
              <div className="progress-bar" style={{ width: '100%', marginTop: 4 }}><i style={{ width: `${(warmProgress.done / Math.max(1, warmProgress.total)) * 100}%` }} /></div>
            </div>
          )}
          <div className="btn-row" style={{ marginTop: 10 }}>
            <button className="btn primary sm" disabled={busy} onClick={() => { void warm() }}>{allCached ? '重新校验并缓存' : '下载 / 缓存全部离线数据'}</button>
            <button className="btn sm" disabled={busy} onClick={() => { void refreshOffline() }}>刷新状态</button>
            <button className="btn sm" onClick={async () => { const ok = await requestPersistence(); toast(ok ? '已获得持久化存储许可' : '浏览器未授予持久化存储（可能仍会在空间不足时清理缓存）') }}>申请持久化存储</button>
          </div>
          {offline && (
            <div style={{ marginTop: 8 }}>
              {offline.map((o) => (
                <div key={o.url} className="kv">
                  <span className="k mono" style={{ fontSize: 11.5 }}>{o.url.replace(/^\//, '')}</span>
                  <span className="v">{o.cached ? <span style={{ color: 'var(--green)' }}>已缓存{o.size ? ` · ${fmtBytes(o.size)}` : ''}</span> : <span className="mute">未缓存</span>}</span>
                </div>
              ))}
            </div>
          )}
          <div className="row between" style={{ marginTop: 10 }}>
            <span className="tiny muted">估算存储占用：{estimate?.usage !== undefined ? fmtBytes(estimate.usage) : '—'}{estimate?.quota ? ` / ${fmtBytes(estimate.quota)}` : ''}{estimate?.percent !== undefined ? `（${estimate.percent.toFixed(1)}%）` : ''}</span>
            <button className="btn xs danger" disabled={busy} onClick={() => { void clearCaches() }}>清除离线缓存</button>
          </div>
        </div>
        </div>

        <div className="settings-section">
        <div className="section-title">备份与恢复</div>
        <div className="card-box">
          <div className="small muted">备份包含本机全部卡组、练习记录与设置，文件仅保存在你的设备上，不会上传到任何服务器。</div>
          <div className="btn-row" style={{ marginTop: 10 }}>
            <button className="btn primary sm" disabled={busy} onClick={() => { void doExport() }}>导出备份文件</button>
            <button className="btn sm" disabled={busy} onClick={() => fileRef.current?.click()}>导入备份文件</button>
            <input ref={fileRef} type="file" accept="application/json,.json" style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; if (f) void doImport(f) }} />
          </div>
          <div className="row" style={{ marginTop: 10 }}>
            <span className="small muted">导入方式：</span>
            <div className="seg grow">
              <button className={importMode === 'merge' ? 'active' : ''} onClick={() => setImportMode('merge')}>合并（保留现有数据）</button>
              <button className={importMode === 'replace' ? 'active' : ''} onClick={() => setImportMode('replace')}>覆盖（清空后导入）</button>
            </div>
          </div>
          <div className="divider" />
          <button className="btn danger sm" disabled={busy} onClick={() => { void wipe() }}>清除本机全部数据</button>
        </div>
        </div>

        {version && (
          <div className="settings-section">
            <div className="section-title">资源版本</div>
            <div className="card-box">
              <div className="kv"><span className="k">数据版本</span><span className="v mono">{version.dataVersion}</span></div>
              <div className="kv"><span className="k">构建时间</span><span className="v">{version.builtAt}</span></div>
              <div className="kv"><span className="k">决斗引擎</span><span className="v">ocgcore-wasm {version.engine.version}（OCGCore 11.0）</span></div>
              <div className="kv"><span className="k">ygopro-core 提交</span><span className="v mono">{version.engine.coreCommit.slice(0, 12)}</span></div>
              {Object.entries(version.sources).map(([k, v]) => {
                const commit = (v as { commit?: string; version?: string }).commit ?? (v as { version?: string }).version ?? ''
                return <div key={k} className="kv"><span className="k">{k}</span><span className="v mono">{String(commit).slice(0, 12)}</span></div>
              })}
              <div className="kv"><span className="k">卡牌 / 中文文本 / 脚本 / 禁限表</span><span className="v">{version.counts.cards} / {version.counts.zhCards} / {version.counts.scripts} / {version.counts.lflists}</span></div>
              {version.sizes && <div className="kv"><span className="k">资源体积</span><span className="v tiny">引擎 {fmtBytes(version.sizes.engineBin)} · 中文 {fmtBytes(version.sizes.zhI18n)} · 英文 {fmtBytes(version.sizes.enI18n)} · 脚本包 {fmtBytes(version.sizes.scriptsPackGz)}（解压 {fmtBytes(version.sizes.scriptsPack)}）</span></div>}
            </div>
          </div>
        )}

        <div className="settings-section settings-about">
        <div className="section-title">关于与许可</div>
        <div className="card-box small muted col">
          <div>本应用是个人卡组构筑与展开训练工具，规则由真实 OCGCore 引擎（通过 ocgcore-wasm 编译为 WebAssembly）执行；不包含任何官方游戏客户端的专有素材或卡图，卡面为程序生成的通用占位卡面。</div>
          <div>引擎：ocgcore-wasm（MIT）· ygopro-core（AGPL-3.0）· 效果脚本：ProjectIgnis/CardScripts（AGPL-3.0）· 卡牌数据库：ProjectIgnis/BabelCDB 与 mycard/ygopro-database 文本 · 禁限卡表：ProjectIgnis/LFLists。各组件版本固定，详见仓库 <span className="mono">THIRD_PARTY_NOTICES.md</span> 与 <span className="mono">docs/DATA_COVERAGE.md</span>。</div>
          <div>所有卡组、练习记录与设置仅保存在浏览器本地（IndexedDB），默认不收集、不上传任何用户数据。</div>
          <div>数据覆盖说明：数据库共收录 {version?.counts.cards ?? '—'} 张卡牌，其中 {version?.counts.zhCards ?? '—'} 张具备简体中文文本；脚本加载与初始化已全量校验，但未逐卡验证全部对局情形下的效果处理（详见卡牌覆盖率报告）。</div>
        </div>
        </div>
        <div className="settings-spacer" style={{ height: 8 }} />
      </div>
    </div>
  )
}
