// 展开路线图查看弹层：展示生成的路线图（可保存图片 / 导出记录文件 / 放大查看）。
import { useEffect, useState } from 'react'
import type { CardDatabase } from '../cards/card-db'
import { renderRouteImageBlob } from '../recordings/route-image'
import { downloadBlob, downloadRecordingFile, safeRecordingFileName } from '../recordings/route-file'
import type { RouteRecording } from '../recordings/types'
import { countRouteSteps } from '../recordings/route-graph'
import { Sheet } from './Sheet'
import { toast } from './Toast'

export function RouteViewerSheet(props: { recording: RouteRecording | null; db: CardDatabase | null; dataVersion?: string; onClose: () => void }) {
  const { recording, db } = props
  const [url, setUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [zoomed, setZoomed] = useState(false)

  useEffect(() => {
    setUrl(null); setError(''); setZoomed(false)
    if (!recording || !db) return
    let alive = true
    let objUrl: string | null = null
    setBusy(true)
    renderRouteImageBlob(recording, db).then((blob) => {
      if (!alive) return
      objUrl = URL.createObjectURL(blob)
      setUrl(objUrl)
    }).catch((e) => {
      if (alive) setError(e instanceof Error ? e.message : String(e))
    }).finally(() => {
      if (alive) setBusy(false)
    })
    return () => {
      alive = false
      if (objUrl) URL.revokeObjectURL(objUrl)
    }
  }, [recording, db])

  if (!recording) return null

  const saveImage = async () => {
    if (!db || saving) return
    setSaving(true)
    try {
      const blob = await renderRouteImageBlob(recording, db)
      downloadBlob(`${safeRecordingFileName(recording.name)}.png`, blob)
      toast('已生成展开路线图 PNG 并开始下载')
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet open title="展开路线图" onClose={props.onClose} tall>
      <div className="route-viewer">
        <div className="route-viewer-head">
          <div className="col grow" style={{ gap: 2, minWidth: 0 }}>
            <div className="route-viewer-name ellipsis">{recording.name}</div>
            <div className="tiny mute">{countRouteSteps(recording.nodes)} 步操作{recording.source === 'imported' ? ' · 导入的记录' : ''}</div>
          </div>
        </div>
        <div className="btn-row" style={{ marginBottom: 10 }}>
          <button className="btn sm primary" data-testid="route-save-image-btn" disabled={!url || saving || busy} onClick={() => { void saveImage() }}>{saving ? '生成中…' : '保存图片'}</button>
          <button className="btn sm" data-testid="route-export-file-btn" onClick={() => { downloadRecordingFile(recording, props.dataVersion); toast('已导出展开路线记录文件') }}>导出记录文件</button>
          <button className="btn sm" onClick={() => setZoomed((v) => !v)} disabled={!url}>{zoomed ? '适应宽度' : '放大查看'}</button>
        </div>
        {busy && <div className="route-viewer-loading tiny muted">正在生成展开路线图…</div>}
        {error && <div className="log-line error">生成路线图失败：{error}</div>}
        {url && (
          <div className={`route-image-wrap ${zoomed ? 'zoomed' : ''}`} data-testid="route-image-wrap">
            <img src={url} alt={`${recording.name} 展开路线图`} data-testid="route-image" draggable={false} />
          </div>
        )}
        <div className="tiny mute" style={{ marginTop: 10, lineHeight: 1.6 }}>
          提示：路线图左上角数字为操作步数（按序号一步步打即可），同调等素材以红色箭头连到召唤怪兽，送墓/代价以「小卡图 + 送墓」批注在导致它的卡旁。点击「保存图片」可下载 PNG 到本机；在图片上长按也可保存到相册。点击「导出记录文件」得到 <span className="mono">.ygroute.json</span> 文件，其他用户可在首页「录制与展开路线」中导入查看同一张路线图。
        </div>
      </div>
    </Sheet>
  )
}
