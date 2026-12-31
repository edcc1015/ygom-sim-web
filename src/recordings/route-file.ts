// 展开路线记录文件的序列化 / 解析校验 / 下载辅助。
import {
  ROUTE_FILE_FORMAT, ROUTE_FILE_VERSION, ROUTE_FILE_EXT, MAX_ROUTE_FILE_BYTES, MAX_ROUTE_NODES,
  type RouteCard, type RouteNode, type RouteNodeKind, type RouteRecording, type RouteFile,
} from './types'

const VALID_KINDS: readonly RouteNodeKind[] = [
  'activate', 'summon', 'special', 'synchro', 'fusion', 'xyz', 'link', 'ritual', 'pendulum',
  'set', 'toGrave', 'release', 'discard', 'banish', 'toHand', 'toDeck', 'draw', 'posChange',
  'attack', 'battle', 'damage', 'recover', 'payLp', 'win', 'move', 'other',
]

/** 生成可下载的文件名（去除文件系统非法字符） */
export function safeRecordingFileName(name: string, prefix = '展开路线'): string {
  const base = (name || '').replace(/[\\/:*?"<>|\r\n\t]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 60) || '未命名'
  return `${prefix}-${base}`
}

export function buildRouteFile(recording: RouteRecording, dataVersion?: string): RouteFile {
  return {
    format: ROUTE_FILE_FORMAT,
    version: ROUTE_FILE_VERSION,
    exportedAt: new Date().toISOString(),
    dataVersion: dataVersion ?? recording.dataVersion,
    recording,
  }
}

export function serializeRouteFile(recording: RouteRecording, dataVersion?: string): string {
  return JSON.stringify(buildRouteFile(recording, dataVersion))
}

function sanitizeCard(raw: unknown): RouteCard | null {
  if (typeof raw !== 'object' || raw === null) return null
  const o = raw as Record<string, unknown>
  const code = Number(o.code)
  const name = typeof o.name === 'string' ? o.name.slice(0, 80) : ''
  if (!Number.isFinite(code) || code < 0) return null
  return { code: Math.floor(code), name: name || (code ? `#${code}` : '未知卡牌') }
}

function sanitizeCards(raw: unknown): RouteCard[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: RouteCard[] = []
  for (const r of raw.slice(0, 30)) {
    const c = sanitizeCard(r)
    if (c) out.push(c)
  }
  return out.length ? out : undefined
}

function sanitizeNode(raw: unknown, idx: number): RouteNode | null {
  if (typeof raw !== 'object' || raw === null) return null
  const o = raw as Record<string, unknown>
  const kind = VALID_KINDS.includes(o.kind as RouteNodeKind) ? (o.kind as RouteNodeKind) : 'other'
  const title = typeof o.title === 'string' ? o.title.slice(0, 60) : '操作'
  const text = typeof o.text === 'string' ? o.text.slice(0, 1000) : ''
  const node: RouteNode = {
    id: typeof o.id === 'string' && o.id ? o.id.slice(0, 40) : `n${idx + 1}`,
    kind, title, text, cards: sanitizeCards(o.cards) ?? [],
  }
  const mats = sanitizeCards(o.materials)
  if (mats) node.materials = mats
  const tgts = sanitizeCards(o.targets)
  if (tgts) node.targets = tgts
  if (typeof o.dest === 'string' && o.dest) node.dest = o.dest.slice(0, 20)
  if (typeof o.player === 'number' && (o.player === 0 || o.player === 1)) node.player = o.player
  if (typeof o.chain === 'number' && Number.isFinite(o.chain)) node.chain = Math.max(0, Math.floor(o.chain))
  if (typeof o.turn === 'string' && o.turn) node.turn = o.turn.slice(0, 24)
  return node
}

export type ParseRouteResult = { ok: true; recording: RouteRecording } | { ok: false; error: string }

/** 解析并校验导入的路线记录文件（返回全新 id、source='imported' 的记录） */
export function parseRouteFileText(text: string): ParseRouteResult {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, error: '文件内容为空' }
  const bytes = new TextEncoder().encode(text).byteLength
  if (bytes > MAX_ROUTE_FILE_BYTES) return { ok: false, error: `文件过大（${(bytes / 1024 / 1024).toFixed(1)} MB，上限 ${MAX_ROUTE_FILE_BYTES / 1024 / 1024} MB）` }
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return { ok: false, error: '不是有效的 JSON 文件' }
  }
  if (typeof data !== 'object' || data === null) return { ok: false, error: '文件格式不正确' }
  const file = data as Partial<RouteFile> & Record<string, unknown>
  if (file.format !== ROUTE_FILE_FORMAT) return { ok: false, error: '不是本项目的展开路线记录文件（format 应为 cts-route）' }
  if (file.version !== ROUTE_FILE_VERSION) return { ok: false, error: `不支持的记录文件版本：${String(file.version)}` }
  const rawRec = file.recording
  if (typeof rawRec !== 'object' || rawRec === null) return { ok: false, error: '缺少 recording 数据' }
  const r = rawRec as unknown as Record<string, unknown>
  if (!Array.isArray(r.nodes)) return { ok: false, error: '缺少路线节点数据（nodes）' }
  if (r.nodes.length > MAX_ROUTE_NODES) return { ok: false, error: `路线节点过多（${r.nodes.length}，上限 ${MAX_ROUTE_NODES}）` }
  const nodes: RouteNode[] = []
  for (let i = 0; i < r.nodes.length; i++) {
    const n = sanitizeNode(r.nodes[i], i)
    if (!n) return { ok: false, error: `第 ${i + 1} 个路线节点格式无效` }
    nodes.push(n)
  }
  const now = Date.now()
  const name = typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 120) : '导入的展开路线'
  const createdAt = typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) && r.createdAt > 0 ? Math.floor(r.createdAt) : now
  const rec: RouteRecording = {
    id: `route-import-${now}-${Math.random().toString(36).slice(2, 8)}`,
    name,
    createdAt,
    updatedAt: now,
    nodes,
    source: 'imported',
  }
  if (typeof r.deckName0 === 'string') rec.deckName0 = r.deckName0.slice(0, 100)
  if (typeof r.deckName1 === 'string') rec.deckName1 = r.deckName1.slice(0, 100)
  if (typeof r.dataVersion === 'string') rec.dataVersion = r.dataVersion.slice(0, 40)
  if (typeof r.startTurn === 'number' && Number.isFinite(r.startTurn)) rec.startTurn = Math.floor(r.startTurn)
  if (typeof r.endTurn === 'number' && Number.isFinite(r.endTurn)) rec.endTurn = Math.floor(r.endTurn)
  return { ok: true, recording: rec }
}

/** 触发浏览器下载（Blob → 临时 <a download>） */
export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.rel = 'noopener'
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  window.setTimeout(() => {
    try { a.remove() } catch { /* ignore */ }
    URL.revokeObjectURL(url)
  }, 5000)
}

export function downloadRecordingFile(rec: RouteRecording, dataVersion?: string): void {
  const text = serializeRouteFile(rec, dataVersion)
  downloadBlob(`${safeRecordingFileName(rec.name)}.${ROUTE_FILE_EXT}`, new Blob([text], { type: 'application/json' }))
}
