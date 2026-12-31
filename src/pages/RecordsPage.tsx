import { Icon } from '../components/Icon'
import { useCallback, useEffect, useState } from 'react'
import { useAppStore } from '../app/app-store'
import { navigate } from '../app/router'
import { Sheet } from '../components/Sheet'
import { toast } from '../components/Toast'
import { validateReplayLog, type ReplayLog } from '../duel/controller/replay'
import { getDuelController } from '../duel/ui/duel-client'
import { recordRepo, type PracticeRecord } from '../storage'

const RESULT_TEXT: Record<string, { label: string; cls: string }> = {
  win: { label: '胜利', cls: 'green' },
  lose: { label: '败北', cls: 'red' },
  draw: { label: '平局', cls: 'gold' },
  aborted: { label: '未完成', cls: '' },
}

function fmtTime(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function RecordsPage() {
  const dataVersion = useAppStore((s) => s.version?.dataVersion)
  const [records, setRecords] = useState<PracticeRecord[] | null>(null)
  const [active, setActive] = useState<PracticeRecord | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    try {
      setRecords(await recordRepo.list())
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setRecords([])
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  const replayOf = (rec: PracticeRecord): { log: ReplayLog | null; error: string | null } => {
    const v = validateReplayLog(rec.replay)
    return v.ok ? { log: v.log, error: null } : { log: null, error: v.error }
  }

  const startFromRecord = async (rec: PracticeRecord, runAll: boolean) => {
    const { log, error } = replayOf(rec)
    if (!log) { toast(`无法重放：${error}`, true); return }
    setBusy(true)
    try {
      await getDuelController().startFromReplayLog(log, runAll)
      navigate('/duel')
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), true)
    } finally {
      setBusy(false)
    }
  }

  const remove = async (rec: PracticeRecord) => {
    try {
      await recordRepo.remove(rec.id)
      setActive(null)
      await refresh()
      toast('已删除记录')
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), true)
    }
  }

  return (
    <div className="page page-records">
      <div className="page-header">
        <button className="btn ghost icon" aria-label="返回" onClick={() => navigate('/')}><Icon name="chevron-left" size={18} /></button>
        <h1>练习记录</h1>
      </div>
      <div className="page-body">
        {records === null ? <div className="empty">正在读取…</div> : records.length === 0 ? (
          <div className="empty">
            <div className="big"><Icon name="history" size={32} /></div>
            <div>还没有练习记录</div>
            <div className="small">决斗结束后会自动保存（可在设置中关闭），也可在对局菜单中手动保存。</div>
            <button className="btn primary" onClick={() => navigate('/practice')}>开始练习</button>
          </div>
        ) : (
          <div className="list">
            {records.map((r) => {
              const rt = RESULT_TEXT[r.summary.result] ?? RESULT_TEXT.aborted
              return (
                <button key={r.id} className="list-row" onClick={() => setActive(r)}>
                  <div className="grow col" style={{ gap: 2 }}>
                    <div className="title">{r.name}</div>
                    <div className="meta">第 {r.summary.turns} 回合 · {r.summary.actions} 次响应 · {fmtTime(r.createdAt)}</div>
                  </div>
                  <span className={`chip ${rt.cls}`}>{rt.label}</span>
                </button>
              )
            })}
          </div>
        )}
        {error && <div className="log-line error card-box" style={{ marginTop: 10 }}>读取记录失败：{error}</div>}
      </div>

      <Sheet open={Boolean(active)} title={active?.name ?? ''} onClose={() => setActive(null)} tall>
        {active && (() => {
          const { log, error: repErr } = replayOf(active)
          const rt = RESULT_TEXT[active.summary.result] ?? RESULT_TEXT.aborted
          const versionMismatch = log && dataVersion && log.dataVersion !== 'unknown' && log.dataVersion !== dataVersion
          return (
            <div className="col">
              <div className="chips">
                <span className={`chip ${rt.cls}`}>{rt.label}</span>
                <span className="chip">回合 {active.summary.turns}</span>
                <span className="chip">响应 {active.summary.actions}</span>
                <span className="chip">{fmtTime(active.createdAt)}</span>
              </div>
              {log ? (
                <div className="card-box">
                  <div className="kv"><span className="k">己方卡组</span><span className="v">{log.config.deckName0 ?? log.config.deck0.name}</span></div>
                  <div className="kv"><span className="k">对方卡组</span><span className="v">{log.config.deckName1 ?? log.config.deck1.name}</span></div>
                  <div className="kv"><span className="k">座位 / 模式</span><span className="v">{log.config.seat === 0 ? '先攻' : '后攻'} · {{ passive: '被动对手', manual: '双边手动', handtrap: '手坑干扰' }[log.config.opponentMode]}</span></div>
                  <div className="kv"><span className="k">随机种子</span><span className="v mono">{log.config.seedInput}</span></div>
                  <div className="kv"><span className="k">引擎 / 数据版本</span><span className="v mono">{log.engineVersion} / {log.dataVersion}</span></div>
                </div>
              ) : <div className="log-line error card-box">重放数据无效：{repErr}</div>}
              {versionMismatch && <div className="log-line error card-box">注意：该记录保存时的数据版本（{log!.dataVersion}）与当前版本（{dataVersion}）不同，重放可能不一致。</div>}
              <div className="btn-col">
                <button className="btn primary" disabled={!log || busy} onClick={() => active && startFromRecord(active, false)}>以相同配置与种子重新练习</button>
                <button className="btn" disabled={!log || busy} onClick={() => active && startFromRecord(active, true)}>自动重放本局到结束（复盘）</button>
              </div>
              <div className="section-title" style={{ margin: '6px 0 0' }}>操作日志（{active.log?.length ?? 0} 行）</div>
              <div className="card-box" style={{ maxHeight: '34dvh', overflowY: 'auto', padding: '8px 10px' }}>
                {(active.log ?? []).length === 0 ? <div className="muted small">没有日志</div> : (
                  <div className="log-list">
                    {(active.log ?? []).map((line, i) => <div key={i} className="log-line">{line}</div>)}
                  </div>
                )}
              </div>
              <button className="btn danger" onClick={() => remove(active)}>删除此记录</button>
            </div>
          )
        })()}
      </Sheet>
    </div>
  )
}
