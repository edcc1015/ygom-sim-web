// 展开路线图渲染：把 RouteBuilder 的节点序列交给 route-graph.ts 构建成以卡牌为节点、操作为边的树状图，
// 用 Canvas 绘制「从左到右展开、分叉成树」的路线图（卡图、卡名、颜色分类箭头、小字标签、素材汇合），
// 输出 PNG Blob 用于预览与保存到手机/电脑本地。
import type { CardDatabase } from '../cards/card-db'
import { resolveCardImageUrl } from '../cards/card-images'
import { buildRouteGraph, type EdgeTone, type GraphEdge, type GraphNode, type RouteGraph } from './route-graph'
import type { RouteCard, RouteRecording } from './types'

const MIN_W = 580
const PAD = 28
const CARD_W = 76
const CARD_H = 104
const CAP_LINE = 13
const CAP_MAX = 2
const NOTE_LINE = 14
const NODE_H = CARD_H + 4 + CAP_LINE * CAP_MAX + NOTE_LINE
const ROW_PITCH = 164
const COL_GAP = 78
const PILL_H = 38
const PILL_MAX_W = 168
const CAPTION_W = CARD_W + 14
const FONT_STACK = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", "Source Han Sans SC", sans-serif'

const C = {
  bg: '#0d0f14',
  text: '#eef0f5',
  dim: '#a3a9b8',
  mute: '#7a8296',
  line: '#343c4b',
  imgBg: '#1d212a',
}

export const TONE_COLOR: Record<EdgeTone, string> = {
  search: '#e8c547',   // 检索 / 抽卡 / 回手（黄）
  effect: '#3fa9f5',   // 效果发动 / 送墓 / 放置 / 除外（蓝）
  summon: '#e5484d',   // 召唤 / 特殊召唤 / 融合·同调·超量·连接·仪式（红）
  battle: '#ff9a3d',   // 攻击 / 战斗 / 伤害（橙）
  misc: '#9aa4b8',     // 表示形式变更 / 其他（灰）
}

export const TONE_LEGEND: { tone: EdgeTone; label: string }[] = [
  { tone: 'search', label: '检索 / 抽卡 / 回手' },
  { tone: 'effect', label: '效果发动 / 送墓 / 放置' },
  { tone: 'summon', label: '召唤 / 特殊召唤' },
  { tone: 'battle', label: '攻击 / 战斗 / 伤害' },
  { tone: 'misc', label: '其他操作' },
]

export function toneColor(tone: EdgeTone): string {
  return TONE_COLOR[tone]
}

function hexToRgba(hex: string, alpha: number): string {
  const h = hex.replace('#', '')
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2))
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

function tokenize(text: string): string[] {
  // 中文按字切分；英文/数字保持单词不拆开
  return text.match(/[A-Za-z0-9_\-''."]+|\s+|./gu) ?? []
}

export function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = []
  for (const para of text.split('\n')) {
    let line = ''
    for (const tok of tokenize(para)) {
      const test = line + tok
      if (ctx.measureText(test).width <= maxWidth || !line) {
        line = test
      } else {
        lines.push(line.trimEnd())
        line = tok.trimStart()
      }
    }
    lines.push(line.trimEnd())
  }
  return lines
}

function ellipsisLine(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text
  let s = text
  while (s.length > 1 && ctx.measureText(`${s}…`).width > maxWidth) s = s.slice(0, -1)
  return `${s}…`
}

const imageCache = new Map<number, HTMLImageElement | null>()

async function loadCardImage(db: CardDatabase, code: number): Promise<HTMLImageElement | null> {
  if (!code) return null
  if (imageCache.has(code)) return imageCache.get(code) ?? null
  const url = resolveCardImageUrl(db, code)
  if (!url) { imageCache.set(code, null); return null }
  const img = await new Promise<HTMLImageElement | null>((resolve) => {
    const el = new Image()
    let done = false
    const finish = (ok: boolean) => {
      if (done) return
      done = true
      resolve(ok ? el : null)
    }
    el.onload = () => finish(true)
    el.onerror = () => finish(false)
    el.src = url
    setTimeout(() => finish(false), 5000)
  })
  imageCache.set(code, img)
  return img
}

interface LaidNode {
  node: GraphNode
  depth: number
  x: number
  y: number
  w: number
  /** 纵向中心（相对节点顶部） */
  centerDy: number
  caption: string[]
  noteLine: string
  children: string[]
  isRoot: boolean
  /** 根节点上方的小标签（回合 · 操作） */
  headerLabel?: string
}

interface LayoutResult {
  W: number
  totalH: number
  nodesTop: number
  headerH: number
  laid: Map<string, LaidNode>
  edges: GraphEdge[]
  legendLines: EdgeTone[][]
  titleLines: string[]
  metaLine: string
  empty: boolean
}

export interface RouteRenderResult {
  canvas: HTMLCanvasElement
  width: number
  height: number
}

function measurePill(ctx: CanvasRenderingContext2D, n: GraphNode): number {
  ctx.font = `700 11.5px ${FONT_STACK}`
  const w1 = ctx.measureText(n.pill || '').width
  ctx.font = `500 9.5px ${FONT_STACK}`
  const w2 = n.note ? ctx.measureText(n.note).width : 0
  return Math.max(48, Math.min(PILL_MAX_W, Math.ceil(Math.max(w1, w2)) + 22))
}

function computeLayout(mctx: CanvasRenderingContext2D, g: RouteGraph, recording: RouteRecording, cardsTotal: number): LayoutResult {
  // ---- 标题与图例 ----
  mctx.font = `700 21px ${FONT_STACK}`
  const titleLines = wrapText(mctx, recording.name || '展开路线图', MIN_W - PAD * 2).slice(0, 2)
  const ticks: string[] = []
  if (recording.startTurn && recording.endTurn) {
    ticks.push(recording.startTurn === recording.endTurn ? `第 ${recording.startTurn} 回合` : `第 ${recording.startTurn}–${recording.endTurn} 回合`)
  } else if (recording.startTurn) ticks.push(`自第 ${recording.startTurn} 回合起`)
  ticks.push(`${cardsTotal} 个节点`)
  const d = new Date(recording.createdAt)
  const pad2 = (n: number) => String(n).padStart(2, '0')
  if (!Number.isNaN(d.getTime())) ticks.push(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`)
  const metaLine = ticks.join('  ·  ')

  const usedTones = new Set<EdgeTone>()
  for (const e of g.edges) usedTones.add(e.tone)
  const incoming = new Set(g.edges.map((e) => e.to))
  for (const n of g.nodes) if (!incoming.has(n.id)) usedTones.add(n.tone)
  const legendItems = TONE_LEGEND.filter((x) => usedTones.has(x.tone))

  // ---- 主父节点（树形布局）：入边中深度最大者，同深度取创建顺序靠后者 ----
  const inEdges = new Map<string, GraphEdge[]>()
  const outEdges = new Map<string, GraphEdge[]>()
  for (const e of g.edges) {
    if (!inEdges.has(e.to)) inEdges.set(e.to, [])
    inEdges.get(e.to)!.push(e)
    if (!outEdges.has(e.from)) outEdges.set(e.from, [])
    outEdges.get(e.from)!.push(e)
  }
  const depth = new Map<string, number>()
  for (const n of g.nodes) {
    let dep = 0
    for (const e of inEdges.get(n.id) ?? []) dep = Math.max(dep, (depth.get(e.from) ?? 0) + 1)
    depth.set(n.id, dep)
  }
  const primaryParent = new Map<string, string | null>()
  const treeChildren = new Map<string, string[]>()
  for (const n of g.nodes) treeChildren.set(n.id, [])
  for (const n of g.nodes) {
    const ins = inEdges.get(n.id) ?? []
    if (!ins.length) { primaryParent.set(n.id, null); continue }
    let best = ins[0].from
    for (const e of ins) {
      const da = depth.get(e.from) ?? 0
      const db = depth.get(best) ?? 0
      if (da > db || (da === db && e.from > best)) best = e.from
    }
    primaryParent.set(n.id, best)
    treeChildren.get(best)!.push(n.id)
  }

  // ---- 列宽与 X 坐标 ----
  const colW: number[] = []
  for (const n of g.nodes) {
    const dep = depth.get(n.id) ?? 0
    const w = n.type === 'card' ? CARD_W : measurePill(mctx, n)
    colW[dep] = Math.max(colW[dep] ?? 0, w)
  }
  const colX: number[] = []
  for (let i = 0; i < colW.length; i++) colX[i] = i === 0 ? PAD : colX[i - 1] + colW[i - 1] + COL_GAP
  const treeW = colW.length ? colX[colW.length - 1] + colW[colW.length - 1] + PAD : MIN_W
  const W = Math.max(MIN_W, treeW)

  // ---- 头部高度 ----
  let hy = 46
  hy += titleLines.length * 28
  hy += 4
  hy += 20
  const legendLines: EdgeTone[][] = []
  {
    mctx.font = `500 11px ${FONT_STACK}`
    let cur: EdgeTone[] = []
    let curW = 0
    for (const item of legendItems) {
      const iw = 30 + mctx.measureText(item.label).width + 18
      if (cur.length && curW + iw > W - PAD * 2) { legendLines.push(cur); cur = []; curW = 0 }
      cur.push(item.tone); curW += iw
    }
    if (cur.length) legendLines.push(cur)
  }
  hy += legendLines.length * 20
  hy += 8
  const headerH = hy + 12
  const nodesTop = headerH + 20

  // ---- 行分配（叶子顺序占行，父节点取首末子节点中点） ----
  const rowOf = new Map<string, number>()
  let rowCursor = 0
  const visit = (id: string): { first: number; last: number } => {
    const kids = treeChildren.get(id) ?? []
    if (!kids.length) {
      const r = rowCursor++
      rowOf.set(id, r)
      return { first: r, last: r }
    }
    const spans = kids.map(visit)
    const first = spans[0].first
    const last = spans[spans.length - 1].last
    rowOf.set(id, (first + last) / 2)
    return { first, last }
  }
  for (const r of g.roots) visit(r)
  for (const n of g.nodes) if (!rowOf.has(n.id)) rowOf.set(n.id, rowCursor++)

  // ---- 节点布局 ----
  const laid = new Map<string, LaidNode>()
  for (const n of g.nodes) {
    const dep = depth.get(n.id) ?? 0
    const row = rowOf.get(n.id) ?? 0
    const caption: string[] = []
    let noteLine = ''
    let w: number
    if (n.type === 'card') {
      w = CARD_W
      mctx.font = `500 10px ${FONT_STACK}`
      const wrapped = wrapText(mctx, n.card?.name || '?', CAPTION_W)
      if (wrapped.length > CAP_MAX) {
        caption.push(...wrapped.slice(0, CAP_MAX - 1), ellipsisLine(mctx, wrapped.slice(CAP_MAX - 1).join(''), CAPTION_W))
      } else {
        for (const l of wrapped) caption.push(ellipsisLine(mctx, l, CAPTION_W))
      }
      if (n.note) {
        mctx.font = `500 9.5px ${FONT_STACK}`
        noteLine = ellipsisLine(mctx, n.note, CAPTION_W + 14)
      }
    } else {
      w = measurePill(mctx, n)
      if (n.note) {
        mctx.font = `500 9.5px ${FONT_STACK}`
        noteLine = ellipsisLine(mctx, n.note, PILL_MAX_W - 16)
      }
    }
    laid.set(n.id, {
      node: n, depth: dep,
      x: colX[dep] ?? PAD,
      y: nodesTop + row * ROW_PITCH,
      w,
      centerDy: n.type === 'card' ? CARD_H / 2 : NODE_H / 2,
      caption, noteLine,
      children: treeChildren.get(n.id) ?? [],
      isRoot: !(inEdges.get(n.id)?.length),
    })
  }

  // 根节点回合标签：每个回合首次出现的根节点带「第N回合 · 」前缀
  let prevTurn: string | undefined
  for (let i = 0; i < g.roots.length; i++) {
    const ln = laid.get(g.roots[i])
    if (!ln) continue
    const t = ln.node.turn
    const base = ln.node.rootLabel || ''
    if (t && (i === 0 || t !== prevTurn)) ln.headerLabel = base ? `${t} · ${base}` : t
    else ln.headerLabel = base
    if (t) prevTurn = t
  }

  const rows = Math.max(1, rowCursor)
  const treeH = rows * ROW_PITCH - (ROW_PITCH - NODE_H)
  const footerH = 46
  const totalH = Math.ceil(nodesTop + Math.max(treeH, 70) + 18 + footerH)

  return { W, totalH, nodesTop, headerH, laid, edges: g.edges, legendLines, titleLines, metaLine, empty: g.nodes.length === 0 }

  void outEdges
}

export async function renderRouteCanvas(recording: RouteRecording, db: CardDatabase): Promise<RouteRenderResult> {
  const graph = buildRouteGraph(recording.nodes ?? [])
  const cardsTotal = graph.nodes.length

  // 预加载卡图
  const codes = new Set<number>()
  for (const n of graph.nodes) if (n.card?.code) codes.add(n.card.code)
  const loaded = await Promise.all([...codes].map(async (code) => [code, await loadCardImage(db, code)] as const))
  const imgMap = new Map<number, HTMLImageElement | null>(loaded)

  const measureCanvas = document.createElement('canvas')
  measureCanvas.width = MIN_W
  measureCanvas.height = 10
  const mctx = measureCanvas.getContext('2d')!
  const layout = computeLayout(mctx, graph, recording, cardsTotal)

  const { W, totalH } = layout
  const SCALE = totalH <= 8000 ? 2 : 1
  const canvas = document.createElement('canvas')
  canvas.width = W * SCALE
  canvas.height = totalH * SCALE
  const ctx = canvas.getContext('2d')!
  ctx.scale(SCALE, SCALE)
  ctx.textBaseline = 'top'

  // ---- 背景 ----
  ctx.fillStyle = C.bg
  ctx.fillRect(0, 0, W, totalH)
  // 极淡的牌垫网格（参考展开图背景质感）
  ctx.strokeStyle = 'rgba(255,255,255,0.022)'
  ctx.lineWidth = 1
  for (let gx = PAD; gx < W; gx += 52) {
    ctx.beginPath(); ctx.moveTo(gx + 0.5, 0); ctx.lineTo(gx + 0.5, totalH); ctx.stroke()
  }
  for (let gy = layout.headerH; gy < totalH; gy += 52) {
    ctx.beginPath(); ctx.moveTo(0, gy + 0.5); ctx.lineTo(W, gy + 0.5); ctx.stroke()
  }
  // 顶部黄铜细线
  const topGrad = ctx.createLinearGradient(0, 0, W, 0)
  topGrad.addColorStop(0, '#d2a04a')
  topGrad.addColorStop(0.55, '#e3b765')
  topGrad.addColorStop(1, 'rgba(210,160,74,0)')
  ctx.fillStyle = topGrad
  ctx.fillRect(0, 0, W, 3)

  // ---- 头部 ----
  let hy = 26
  ctx.textAlign = 'left'
  ctx.font = `500 11.5px ${FONT_STACK}`
  ctx.fillStyle = '#d2a04a'
  ctx.fillText('展开路线图 · COMBO ROUTE', PAD, hy)
  ctx.textAlign = 'right'
  ctx.fillStyle = C.mute
  ctx.fillText('卡组展开训练模拟器', W - PAD, hy)
  ctx.textAlign = 'left'
  hy = 46
  ctx.font = `700 21px ${FONT_STACK}`
  ctx.fillStyle = C.text
  for (const line of layout.titleLines) {
    ctx.fillText(line, PAD, hy)
    hy += 28
  }
  hy += 4
  ctx.font = `400 12px ${FONT_STACK}`
  ctx.fillStyle = C.dim
  ctx.fillText(layout.metaLine, PAD, hy)
  hy += 20
  // 图例（彩色小箭头 + 操作分类）
  for (const tones of layout.legendLines) {
    let lx = PAD
    ctx.font = `500 11px ${FONT_STACK}`
    for (const tone of tones) {
      const item = TONE_LEGEND.find((x) => x.tone === tone)!
      const color = TONE_COLOR[tone]
      const iy = hy + 7
      ctx.strokeStyle = color
      ctx.fillStyle = color
      ctx.lineWidth = 2.4
      ctx.beginPath(); ctx.moveTo(lx, iy); ctx.lineTo(lx + 17, iy); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(lx + 22, iy); ctx.lineTo(lx + 14, iy - 5); ctx.lineTo(lx + 14, iy + 5); ctx.closePath(); ctx.fill()
      ctx.fillStyle = color
      ctx.fillText(item.label, lx + 30, hy)
      lx += 30 + ctx.measureText(item.label).width + 18
    }
    hy += 20
  }
  hy += 8
  ctx.strokeStyle = C.line
  ctx.lineWidth = 1
  ctx.beginPath(); ctx.moveTo(PAD, hy); ctx.lineTo(W - PAD, hy); ctx.stroke()

  const laid = layout.laid
  const rightOf = (id: string): { x: number; y: number } | null => {
    const l = laid.get(id)
    return l ? { x: l.x + l.w, y: l.y + l.centerDy } : null
  }
  const leftOf = (id: string): { x: number; y: number } | null => {
    const l = laid.get(id)
    return l ? { x: l.x, y: l.y + l.centerDy } : null
  }

  if (layout.empty) {
    ctx.font = `500 13px ${FONT_STACK}`
    ctx.fillStyle = C.mute
    ctx.textAlign = 'center'
    ctx.fillText('（本段录制没有可展示的展开步骤）', W / 2, layout.nodesTop + 24)
    ctx.textAlign = 'left'
  }

  // ---- 边（先连线与箭头，再画小字标签） ----
  const outCount = new Map<string, number>()
  const inCount = new Map<string, number>()
  for (const e of layout.edges) {
    outCount.set(e.from, (outCount.get(e.from) ?? 0) + 1)
    inCount.set(e.to, (inCount.get(e.to) ?? 0) + 1)
  }

  const drawArrow = (p0: { x: number; y: number }, p1: { x: number; y: number }, color: string) => {
    const sx = p0.x + 3
    const sy = p0.y
    const ex = p1.x - 5
    const ey = p1.y
    const r = 9
    ctx.strokeStyle = color
    ctx.fillStyle = color
    ctx.lineWidth = 2.6
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(sx, sy)
    if (Math.abs(ey - sy) < 1) {
      ctx.lineTo(ex - 2, ey)
    } else {
      const midX = p0.x + Math.max(30, Math.min(COL_GAP * 0.5, (p1.x - p0.x) * 0.5))
      const dir = ey > sy ? 1 : -1
      if (ex - midX > r * 1.5) {
        ctx.lineTo(midX - r, sy)
        ctx.quadraticCurveTo(midX, sy, midX, sy + dir * r)
        ctx.lineTo(midX, ey - dir * r)
        ctx.quadraticCurveTo(midX, ey, midX + r, ey)
        ctx.lineTo(ex - 2, ey)
      } else {
        // 垂直距离大且水平空间窄：平滑贝塞尔
        const cx = (sx + ex) / 2
        ctx.bezierCurveTo(cx, sy, cx, ey, ex - 2, ey)
      }
    }
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(p1.x - 1, ey)
    ctx.lineTo(p1.x - 10, ey - 5.5)
    ctx.lineTo(p1.x - 10, ey + 5.5)
    ctx.closePath()
    ctx.fill()
  }

  const labels: { x: number; y: number; align: 'left' | 'right'; label: string; tone: EdgeTone }[] = []
  for (const e of layout.edges) {
    const p0 = rightOf(e.from)
    const p1 = leftOf(e.to)
    if (!p0 || !p1) continue
    drawArrow(p0, p1, TONE_COLOR[e.tone])
    if (!e.label) continue
    const parentN = outCount.get(e.from) ?? 0
    const childIn = inCount.get(e.to) ?? 0
    // 多子节点 → 标签贴近子节点；多父节点（素材汇合）→ 标签贴近父节点；其余也贴近父节点
    if (parentN > 1 && childIn <= 1) {
      labels.push({ x: p1.x - 10, y: p1.y - 21, align: 'right', label: e.label, tone: e.tone })
    } else {
      labels.push({ x: p0.x + 8, y: p0.y - 21, align: 'left', label: e.label, tone: e.tone })
    }
  }
  // 同一位置重叠的标签做简单纵向错开
  const seenLabel = new Map<string, number>()
  for (const job of labels) {
    const key = `${Math.round(job.x)}:${Math.round(job.y)}`
    const n = seenLabel.get(key) ?? 0
    seenLabel.set(key, n + 1)
    if (n > 0) job.y += n * 20
    ctx.font = `700 11px ${FONT_STACK}`
    const tw = ctx.measureText(job.label).width
    const bw = tw + 12
    const bh = 17
    const bx = job.align === 'right' ? job.x - bw : job.x
    roundRect(ctx, bx, job.y, bw, bh, 5)
    ctx.fillStyle = 'rgba(13,15,20,0.9)'
    ctx.fill()
    ctx.strokeStyle = hexToRgba(TONE_COLOR[job.tone], 0.35)
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.fillStyle = TONE_COLOR[job.tone]
    ctx.textAlign = 'left'
    ctx.fillText(job.label, bx + 6, job.y + 4)
  }

  // ---- 节点 ----
  for (const n of graph.nodes) {
    const l = laid.get(n.id)
    if (!l) continue
    const color = TONE_COLOR[n.tone]
    if (n.type === 'card') {
      const c = n.card!
      roundRect(ctx, l.x, l.y, CARD_W, CARD_H, 6)
      ctx.fillStyle = C.imgBg
      ctx.fill()
      ctx.save()
      roundRect(ctx, l.x, l.y, CARD_W, CARD_H, 6)
      ctx.clip()
      const img = imgMap.get(c.code)
      if (img && img.naturalWidth > 0) {
        const sc = Math.max(CARD_W / img.naturalWidth, CARD_H / img.naturalHeight)
        const dw = img.naturalWidth * sc
        const dh = img.naturalHeight * sc
        ctx.drawImage(img, l.x + (CARD_W - dw) / 2, l.y + (CARD_H - dh) / 2, dw, dh)
      } else {
        ctx.fillStyle = '#232b3a'
        ctx.fillRect(l.x, l.y, CARD_W, CARD_H)
        ctx.fillStyle = '#4c5970'
        ctx.font = `700 26px ${FONT_STACK}`
        ctx.textAlign = 'center'
        ctx.fillText((c.name || '?').slice(0, 1), l.x + CARD_W / 2, l.y + CARD_H / 2 - 16)
        ctx.textAlign = 'left'
      }
      const shade = ctx.createLinearGradient(0, l.y + CARD_H - 22, 0, l.y + CARD_H)
      shade.addColorStop(0, 'rgba(0,0,0,0)')
      shade.addColorStop(1, 'rgba(0,0,0,0.28)')
      ctx.fillStyle = shade
      ctx.fillRect(l.x, l.y + CARD_H - 22, CARD_W, 22)
      ctx.restore()
      roundRect(ctx, l.x + 0.5, l.y + 0.5, CARD_W - 1, CARD_H - 1, 6)
      ctx.strokeStyle = l.isRoot ? color : '#3d485c'
      ctx.lineWidth = l.isRoot ? 1.6 : 1
      ctx.stroke()
      // 卡名（1–2 行，居中）
      ctx.font = `500 10px ${FONT_STACK}`
      ctx.fillStyle = C.text
      ctx.textAlign = 'center'
      let cy = l.y + CARD_H + 4
      for (const line of l.caption) {
        ctx.fillText(line, l.x + CARD_W / 2, cy)
        cy += CAP_LINE
      }
      if (l.noteLine) {
        ctx.font = `500 9.5px ${FONT_STACK}`
        ctx.fillStyle = hexToRgba(color, 0.95)
        ctx.fillText(l.noteLine, l.x + CARD_W / 2, l.y + CARD_H + 4 + CAP_LINE * CAP_MAX)
      }
      ctx.textAlign = 'left'
    } else {
      const py = l.y + l.centerDy - PILL_H / 2
      roundRect(ctx, l.x, py, l.w, PILL_H, 9)
      ctx.fillStyle = hexToRgba(color, 0.14)
      ctx.fill()
      ctx.strokeStyle = hexToRgba(color, 0.6)
      ctx.lineWidth = 1.2
      ctx.stroke()
      ctx.textAlign = 'center'
      ctx.font = `700 11.5px ${FONT_STACK}`
      ctx.fillStyle = color
      if (l.noteLine) {
        ctx.fillText(n.pill || '', l.x + l.w / 2, py + 6)
        ctx.font = `500 9.5px ${FONT_STACK}`
        ctx.fillStyle = C.dim
        ctx.fillText(l.noteLine, l.x + l.w / 2, py + 21)
      } else {
        ctx.fillText(n.pill || '', l.x + l.w / 2, py + (PILL_H - 12) / 2)
      }
      ctx.textAlign = 'left'
    }
    // 根节点上方小标签（回合 · 操作）
    if (l.isRoot && l.headerLabel) {
      ctx.font = `700 10.5px ${FONT_STACK}`
      ctx.fillStyle = n.tone === 'misc' ? C.dim : color
      ctx.fillText(l.headerLabel, l.x, l.y - 18)
    }
  }

  // ---- 页脚 ----
  ctx.font = `400 11px ${FONT_STACK}`
  ctx.fillStyle = C.mute
  ctx.textAlign = 'center'
  const footY = totalH - 38
  ctx.fillText('卡组展开训练模拟器 · 真实 OCGCore 引擎对局展开路线', W / 2, footY)
  ctx.fillText('部署：ygo.edcc.asia', W / 2, footY + 16)
  ctx.textAlign = 'left'

  return { canvas, width: canvas.width, height: canvas.height }
}

export async function renderRouteImageBlob(recording: RouteRecording, db: CardDatabase): Promise<Blob> {
  const { canvas } = await renderRouteCanvas(recording, db)
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('生成路线图图片失败'))
    }, 'image/png')
  })
}

export type { RouteCard }
