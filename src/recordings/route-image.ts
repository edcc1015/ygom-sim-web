// 展开路线图渲染（竖版折行树状）：
// 以卡牌为节点、操作为带颜色与短标签的箭头；每 6 列自动折成一段，手机竖向滚动阅读；
// 卡片左上角标注操作步数（序号），同调/融合等召唤素材从场上怪兽用红色箭头汇合到召唤怪兽；
// 送墓/代价/除外等不重复画大卡，而是在导致它的效果卡旁用小卡图 + 「送墓·代价/效果」批注。
import type { CardDatabase } from '../cards/card-db'
import { resolveCardImageUrl } from '../cards/card-images'
import { buildRouteGraph, type EdgeTone, type GraphEdge, type GraphNode, type RouteGraph } from './route-graph'
import type { RouteRecording } from './types'

const PAD = 22
const CW = 58
const CH = 80
const CAP = 12
const GAPX = 56
const ROWP = 112
const MAXCOL = 6
const BANDGAP = 52
const RIGHT_MARGIN = 46
const FONT_STACK = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", "Source Han Sans SC", sans-serif'

const C = {
  bg: '#0d0f14',
  text: '#eef0f5',
  dim: '#a3a9b8',
  mute: '#7a8296',
  line: '#343c4b',
  imgBg: '#1d212a',
}

const GRAVE = '#c9a0ff'

export const TONE_COLOR: Record<EdgeTone, string> = {
  search: '#e8c547',   // 检索 / 抽卡 / 回手（黄）
  effect: '#3fa9f5',   // 效果发动 / 送墓 / 放置 / 除外（蓝）
  summon: '#e5484d',   // 召唤 / 特殊召唤 / 融合·同调·超量·连接·仪式（红）
  battle: '#ff9a3d',   // 攻击 / 战斗 / 伤害（橙）
  misc: '#9aa4b8',     // 表示形式变更 / 其他（灰）
}

export const TONE_LEGEND: { tone: EdgeTone; label: string }[] = [
  { tone: 'search', label: '检索/抽卡/回手' },
  { tone: 'effect', label: '效果发动/送墓/放置' },
  { tone: 'summon', label: '召唤/特殊召唤' },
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

interface TreeLayout {
  ins: Map<string, string[]>
  depth: Map<string, number>
  row: Map<string, number>
  rows: number
  maxDepth: number
}

function treeLayout(g: RouteGraph): TreeLayout {
  const idx = new Map(g.nodes.map((n, i) => [n.id, i]))
  const ins = new Map<string, string[]>()
  for (const e of g.edges) {
    if (!ins.has(e.to)) ins.set(e.to, [])
    ins.get(e.to)!.push(e.from)
  }
  const depth = new Map<string, number>()
  for (const n of g.nodes) {
    let d = 0
    for (const p of ins.get(n.id) ?? []) d = Math.max(d, (depth.get(p) ?? 0) + 1)
    depth.set(n.id, d)
  }
  const kids = new Map<string, string[]>()
  for (const n of g.nodes) kids.set(n.id, [])
  for (const n of g.nodes) {
    const ps = ins.get(n.id) ?? []
    if (!ps.length) continue
    // 主父节点：深度最大者（同深度取创建顺序靠后），使树布局稳定且不产生环
    let best = ps[0]
    for (const p of ps) {
      const dp = depth.get(p) ?? 0
      const db = depth.get(best) ?? 0
      if (dp > db || (dp === db && (idx.get(p) ?? 0) > (idx.get(best) ?? 0))) best = p
    }
    kids.get(best)!.push(n.id)
  }
  let cursor = 0
  const row = new Map<string, number>()
  const visit = (id: string): { first: number; last: number } => {
    const ks = kids.get(id)!
    if (!ks.length) {
      const r = cursor++
      row.set(id, r)
      return { first: r, last: r }
    }
    const spans = ks.map(visit)
    const first = spans[0].first
    const last = spans[spans.length - 1].last
    row.set(id, (first + last) / 2)
    return { first, last }
  }
  for (const rid of g.roots) visit(rid)
  for (const n of g.nodes) if (!row.has(n.id)) row.set(n.id, cursor++)
  return { ins, depth, row, rows: cursor, maxDepth: Math.max(0, ...depth.values()) }
}

interface LayoutResult {
  W: number
  totalH: number
  nodesTop: number
  headerH: number
  positions: Map<string, { x: number; y: number; band: number; col: number; cap: string }>
  bandTop: number[]
  bandHeights: number[]
  labels: { x: number; y: number; align: 'left' | 'right'; label: string; tone: EdgeTone }[]
  metaLine: string
  titleLines: string[]
  empty: boolean
}

function computeLayout(mctx: CanvasRenderingContext2D, g: RouteGraph, recording: RouteRecording, layout: TreeLayout): LayoutResult {
  const W = PAD * 2 + MAXCOL * CW + (MAXCOL - 1) * GAPX + RIGHT_MARGIN
  const titleLines = wrapText(mctx, recording.name || '展开路线图', W - PAD * 2).slice(0, 2)
  const ticks: string[] = [`${recording.nodes.length ? g.stepCount : 0} 步`]
  if (recording.startTurn && recording.endTurn) {
    ticks.push(recording.startTurn === recording.endTurn ? `第 ${recording.startTurn} 回合` : `第 ${recording.startTurn}–${recording.endTurn} 回合`)
  } else if (recording.startTurn) ticks.push(`自第 ${recording.startTurn} 回合起`)
  const d = new Date(recording.createdAt)
  const pad2 = (n: number) => String(n).padStart(2, '0')
  if (!Number.isNaN(d.getTime())) ticks.push(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`)
  const metaLine = ticks.join('  ·  ')

  // 头部高度
  let hy = 46 + titleLines.length * 26 + 4 + 18 + 19 + 8
  const headerH = hy + 12
  const nodesTop = headerH + 20

  // 分段（每 MAXCOL 列折为一段）
  const bands: { min: number; max: number }[] = []
  for (const n of g.nodes) {
    const dep = layout.depth.get(n.id) ?? 0
    const b = Math.floor(dep / MAXCOL)
    if (!bands[b]) bands[b] = { min: Infinity, max: -Infinity }
    const r = layout.row.get(n.id) ?? 0
    bands[b].min = Math.min(bands[b].min, r)
    bands[b].max = Math.max(bands[b].max, r)
  }
  const nodeH = CH + CAP
  const bandTop: number[] = []
  const bandHeights: number[] = []
  let acc = 0
  for (let b = 0; b < bands.length; b++) {
    bandTop[b] = acc
    const bd = bands[b]
    const h = bd ? (bd.max - bd.min) * ROWP + nodeH + 22 : nodeH + 22
    bandHeights[b] = h
    acc += h + BANDGAP
  }
  const totalH = Math.ceil(nodesTop + Math.max(acc - BANDGAP, 60) + 18)

  const positions = new Map<string, { x: number; y: number; band: number; col: number; cap: string }>()
  for (const n of g.nodes) {
    const dep = layout.depth.get(n.id) ?? 0
    const r = layout.row.get(n.id) ?? 0
    const b = Math.floor(dep / MAXCOL)
    const col = dep % MAXCOL
    const bd = bands[b]
    const x = PAD + col * (CW + GAPX)
    const y = nodesTop + bandTop[b] + (r - bd.min) * ROWP
    mctx.font = `500 9px ${FONT_STACK}`
    const name = n.type === 'card' ? (n.card?.name || '?') : (n.pill || '')
    const cap = n.type === 'card' ? ellipsisLine(mctx, name, CW + 12) : ''
    positions.set(n.id, { x, y, band: b, col, cap })
  }

  // 边标签位置（与绘制顺序一致）
  const labels: LayoutResult['labels'] = []
  const outC = new Map<string, number>()
  const inC = new Map<string, number>()
  for (const e of g.edges) {
    outC.set(e.from, (outC.get(e.from) ?? 0) + 1)
    inC.set(e.to, (inC.get(e.to) ?? 0) + 1)
  }
  const pushLabel = (e: GraphEdge, x: number, y: number, align: 'left' | 'right') => {
    if (e.label) labels.push({ x, y, align, label: e.label, tone: e.tone })
  }
  for (const e of g.edges) {
    const p = positions.get(e.from)
    const c = positions.get(e.to)
    if (!p || !c) continue
    if (p.band === c.band && c.x > p.x) {
      const colDiff = Math.round((c.x - p.x) / (CW + GAPX))
      if (colDiff <= 1) {
        const sx = p.x + CW
        const sy = p.y + CH / 2
        const ey = c.y + CH / 2
        if ((outC.get(e.from) ?? 0) > 1 && (inC.get(e.to) ?? 0) <= 1) pushLabel(e, c.x - 5, ey - 15, 'right')
        else pushLabel(e, sx + 4, sy - 15, 'left')
      } else {
        const ey = c.y + CH / 2
        pushLabel(e, c.x - 11 - 2, ey - 15, 'right')
      }
    } else {
      const bandBottomY = nodesTop + bandTop[p.band] + bandHeights[p.band]
      const laneY = c.band > p.band ? nodesTop + bandTop[c.band] - BANDGAP / 2 : bandBottomY + BANDGAP / 2
      pushLabel(e, Math.min(p.x + CW / 2, c.x + CW / 2) + 6, laneY - 16, 'left')
    }
  }
  return { W, totalH, nodesTop, headerH, positions, bandTop, bandHeights, labels, metaLine, titleLines, empty: g.nodes.length === 0 }
}

export interface RouteRenderResult {
  canvas: HTMLCanvasElement
  width: number
  height: number
}

function drawHeader(ctx: CanvasRenderingContext2D, W: number, layout: LayoutResult, recording: RouteRecording): void {
  let hy = 26
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.font = `500 11px ${FONT_STACK}`
  ctx.fillStyle = '#d2a04a'
  ctx.fillText('展开路线图 · COMBO ROUTE', PAD, hy)
  ctx.textAlign = 'right'
  ctx.fillStyle = C.mute
  ctx.fillText('卡组展开训练模拟器', W - PAD, hy)
  ctx.textAlign = 'left'
  hy = 46
  ctx.font = `700 20px ${FONT_STACK}`
  ctx.fillStyle = C.text
  for (const line of layout.titleLines) {
    ctx.fillText(line, PAD, hy)
    hy += 26
  }
  hy += 4
  ctx.font = `400 11.5px ${FONT_STACK}`
  ctx.fillStyle = C.dim
  ctx.fillText(layout.metaLine, PAD, hy)
  hy += 18
  // 图例
  ctx.font = `500 10px ${FONT_STACK}`
  let lx = PAD
  for (const it of TONE_LEGEND) {
    const col = TONE_COLOR[it.tone]
    const iy = hy + 6
    ctx.strokeStyle = col
    ctx.fillStyle = col
    ctx.lineWidth = 2.2
    ctx.beginPath(); ctx.moveTo(lx, iy); ctx.lineTo(lx + 16, iy); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(lx + 20, iy); ctx.lineTo(lx + 13, iy - 4.5); ctx.lineTo(lx + 13, iy + 4.5); ctx.closePath(); ctx.fill()
    ctx.fillStyle = col
    ctx.fillText(it.label, lx + 26, hy)
    lx += 26 + ctx.measureText(it.label).width + 13
  }
  ctx.fillStyle = GRAVE
  ctx.font = `700 9.5px ${FONT_STACK}`
  ctx.fillText('小卡批注 = 送墓', lx + 2, hy + 0.5)
  lx += 2 + ctx.measureText('小卡批注 = 送墓').width + 12
  if (lx + 60 < W - PAD) {
    ctx.fillStyle = C.mute
    ctx.font = `500 9.5px ${FONT_STACK}`
    ctx.fillText('序号 = 步骤', lx, hy + 0.5)
  }
  hy += 19
  ctx.strokeStyle = C.line
  ctx.lineWidth = 1
  ctx.beginPath(); ctx.moveTo(PAD, hy); ctx.lineTo(W - PAD, hy); ctx.stroke()
  void recording
}

function drawFooter(ctx: CanvasRenderingContext2D, W: number, H: number): void {
  ctx.font = `400 9px ${FONT_STACK}`
  ctx.fillStyle = C.mute
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  ctx.fillText('卡组展开训练模拟器 · 真实 OCGCore 引擎对局展开路线 · ygo.edcc.asia', W / 2, H - 20)
  ctx.textAlign = 'left'
}

function drawArrowPoly(ctx: CanvasRenderingContext2D, pts: { x: number; y: number }[], color: string, dir: 'right' | 'down', lw = 2.1, head = 5.5): void {
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = lw
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  const end = pts[pts.length - 1]
  let ex = end.x
  let ey = end.y
  if (dir === 'right') ex -= head
  else ey -= head
  ctx.beginPath()
  ctx.moveTo(pts[0].x, pts[0].y)
  for (let i = 1; i < pts.length - 1; i++) ctx.lineTo(pts[i].x, pts[i].y)
  ctx.lineTo(ex, ey)
  ctx.stroke()
  ctx.beginPath()
  if (dir === 'right') {
    ctx.moveTo(end.x, end.y)
    ctx.lineTo(end.x - head - 1, end.y - head * 0.7)
    ctx.lineTo(end.x - head - 1, end.y + head * 0.7)
  } else {
    ctx.moveTo(end.x, end.y)
    ctx.lineTo(end.x - head * 0.7, end.y - head - 1)
    ctx.lineTo(end.x + head * 0.7, end.y - head - 1)
  }
  ctx.closePath()
  ctx.fill()
}

function drawArrowLabel(ctx: CanvasRenderingContext2D, l: { x: number; y: number; align: 'left' | 'right'; label: string; tone: EdgeTone }): void {
  ctx.font = `700 8.4px ${FONT_STACK}`
  const tw = ctx.measureText(l.label).width
  const bw = tw + 7
  const bh = 13.4
  const bx = l.align === 'right' ? l.x - bw : l.x
  roundRect(ctx, bx, l.y, bw, bh, 3.5)
  ctx.fillStyle = 'rgba(13,15,20,0.93)'
  ctx.fill()
  ctx.strokeStyle = hexToRgba(TONE_COLOR[l.tone], 0.4)
  ctx.lineWidth = 0.8
  ctx.stroke()
  ctx.fillStyle = TONE_COLOR[l.tone]
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillText(l.label, bx + 3.5, l.y + 2.1)
}

export async function renderRouteCanvas(recording: RouteRecording, db: CardDatabase): Promise<RouteRenderResult> {
  const graph = buildRouteGraph(recording.nodes ?? [])
  const layout = treeLayout(graph)

  // 预加载卡图（主卡牌 + 送墓批注小卡）
  const codes = new Set<number>()
  for (const n of graph.nodes) {
    if (n.card?.code) codes.add(n.card.code)
    for (const m of n.moves) if (m.card.code) codes.add(m.card.code)
  }
  const loaded = await Promise.all([...codes].map(async (code) => [code, await loadCardImage(db, code)] as const))
  const imgMap = new Map<number, HTMLImageElement | null>(loaded)

  const measureCanvas = document.createElement('canvas')
  measureCanvas.width = 10
  measureCanvas.height = 10
  const mctx = measureCanvas.getContext('2d')!
  const L = computeLayout(mctx, graph, recording, layout)

  const { W, totalH } = L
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
  ctx.strokeStyle = 'rgba(255,255,255,0.022)'
  ctx.lineWidth = 1
  for (let x = 20; x < W; x += 44) {
    ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, totalH); ctx.stroke()
  }
  for (let y = L.headerH; y < totalH; y += 44) {
    ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(W, y + 0.5); ctx.stroke()
  }
  const topGrad = ctx.createLinearGradient(0, 0, W, 0)
  topGrad.addColorStop(0, '#d2a04a')
  topGrad.addColorStop(0.55, '#e3b765')
  topGrad.addColorStop(1, 'rgba(210,160,74,0)')
  ctx.fillStyle = topGrad
  ctx.fillRect(0, 0, W, 2.5)

  drawHeader(ctx, W, L, recording)

  if (L.empty) {
    ctx.font = `500 12px ${FONT_STACK}`
    ctx.fillStyle = C.mute
    ctx.textAlign = 'center'
    ctx.fillText('（本段录制没有可展示的展开步骤）', W / 2, L.nodesTop + 20)
    ctx.textAlign = 'left'
  }

  // ---- 边 ----
  const pos = L.positions
  for (const e of graph.edges) {
    const p = pos.get(e.from)
    const c = pos.get(e.to)
    if (!p || !c) continue
    const color = TONE_COLOR[e.tone]
    if (p.band === c.band && c.x > p.x) {
      const colDiff = Math.round((c.x - p.x) / (CW + GAPX))
      const sx = p.x + CW
      const sy = p.y + CH / 2
      const ex = c.x
      const ey = c.y + CH / 2
      if (colDiff <= 1) {
        const midX = sx + GAPX * 0.5
        if (Math.abs(ey - sy) < 0.8) drawArrowPoly(ctx, [{ x: sx, y: sy }, { x: ex, y: ey }], color, 'right')
        else drawArrowPoly(ctx, [{ x: sx, y: sy }, { x: midX, y: sy }, { x: midX, y: ey }, { x: ex, y: ey }], color, 'right')
      } else {
        // 跨列：从本行下方通道绕过中间卡牌，避免箭头被卡片遮住（同调素材等）
        const laneY = p.y + CH + CAP + 8
        const entryX = c.x - 11
        drawArrowPoly(ctx, [
          { x: p.x + CW / 2, y: p.y + CH },
          { x: p.x + CW / 2, y: laneY },
          { x: entryX, y: laneY },
          { x: entryX, y: ey },
          { x: ex, y: ey },
        ], color, 'right')
      }
    } else {
      // 跨段（每 6 列折行）：父节点底部 → 段间通道 → 子节点顶部
      const laneY = c.band > p.band ? L.nodesTop + L.bandTop[c.band] - BANDGAP / 2 : L.nodesTop + L.bandTop[p.band] + L.bandHeights[p.band] + BANDGAP / 2
      const sx = p.x + CW / 2
      const sy = p.y + CH
      const ex = c.x + CW / 2
      const ey = c.y
      drawArrowPoly(ctx, [{ x: sx, y: sy }, { x: sx, y: laneY }, { x: ex, y: laneY }, { x: ex, y: ey - 2 }], color, 'down')
    }
  }

  // ---- 节点 ----
  for (const n of graph.nodes) {
    const p = pos.get(n.id)
    if (!p) continue
    const isRoot = !layout.ins.get(n.id)?.length
    const color = TONE_COLOR[n.tone]
    if (n.type === 'card' && n.card) {
      const c = n.card
      roundRect(ctx, p.x, p.y, CW, CH, 4.5)
      ctx.fillStyle = C.imgBg
      ctx.fill()
      ctx.save()
      roundRect(ctx, p.x, p.y, CW, CH, 4.5)
      ctx.clip()
      const img = imgMap.get(c.code)
      if (img && img.naturalWidth > 0) {
        const sc = Math.max(CW / img.naturalWidth, CH / img.naturalHeight)
        const dw = img.naturalWidth * sc
        const dh = img.naturalHeight * sc
        ctx.drawImage(img, p.x + (CW - dw) / 2, p.y + (CH - dh) / 2, dw, dh)
      } else {
        ctx.fillStyle = '#232b3a'
        ctx.fillRect(p.x, p.y, CW, CH)
        ctx.fillStyle = '#4c5970'
        ctx.font = `700 20px ${FONT_STACK}`
        ctx.textAlign = 'center'
        ctx.fillText((c.name || '?').slice(0, 1), p.x + CW / 2, p.y + CH / 2 - 12)
        ctx.textAlign = 'left'
      }
      ctx.restore()
      roundRect(ctx, p.x + 0.5, p.y + 0.5, CW - 1, CH - 1, 4.5)
      ctx.strokeStyle = isRoot ? color : '#3d485c'
      ctx.lineWidth = isRoot ? 1.5 : 1
      ctx.stroke()
      // 卡名（单行）
      ctx.font = `500 9px ${FONT_STACK}`
      ctx.fillStyle = '#dfe3ec'
      ctx.textAlign = 'center'
      ctx.fillText(p.cap, p.x + CW / 2, p.y + CH + 2.5)
      ctx.textAlign = 'left'
    } else {
      // pill 节点（非卡牌操作：伤害/表示形式/胜负等）
      const pw = Math.max(46, Math.min(150, (() => {
        ctx.font = `700 10px ${FONT_STACK}`
        const w1 = ctx.measureText(n.pill || '').width
        ctx.font = `500 8.5px ${FONT_STACK}`
        const w2 = n.note ? ctx.measureText(n.note).width : 0
        return Math.ceil(Math.max(w1, w2)) + 18
      })()))
      const ph = n.note ? 34 : 24
      const py = p.y + CH / 2 - ph / 2
      roundRect(ctx, p.x, py, pw, ph, 7)
      ctx.fillStyle = hexToRgba(color, 0.14)
      ctx.fill()
      ctx.strokeStyle = hexToRgba(color, 0.6)
      ctx.lineWidth = 1.1
      ctx.stroke()
      ctx.textAlign = 'center'
      ctx.font = `700 10px ${FONT_STACK}`
      ctx.fillStyle = color
      if (n.note) {
        ctx.fillText(n.pill || '', p.x + pw / 2, py + 3)
        ctx.font = `500 8.5px ${FONT_STACK}`
        ctx.fillStyle = C.dim
        ctx.fillText(ellipsisLine(ctx, n.note, pw - 8), p.x + pw / 2, py + 17)
      } else {
        ctx.fillText(n.pill || '', p.x + pw / 2, py + 6)
      }
      ctx.textAlign = 'left'
    }

    // 步数序号徽标（左上角）
    const stepText = String(n.step).padStart(2, '0')
    ctx.font = `700 7.6px ${FONT_STACK}`
    const sw = ctx.measureText(stepText).width + 6
    const sh = 11
    roundRect(ctx, p.x, p.y - 14, sw, sh, 3)
    ctx.fillStyle = 'rgba(13,15,20,0.9)'
    ctx.fill()
    ctx.strokeStyle = hexToRgba(color, 0.5)
    ctx.lineWidth = 0.8
    ctx.stroke()
    ctx.fillStyle = color
    ctx.textAlign = 'center'
    ctx.fillText(stepText, p.x + sw / 2, p.y - 12.6)
    ctx.textAlign = 'left'
    if (isRoot && n.rootLabel) {
      ctx.font = `700 9px ${FONT_STACK}`
      ctx.fillStyle = n.tone === 'misc' ? C.dim : color
      ctx.textBaseline = 'top'
      ctx.fillText(n.rootLabel, p.x + sw + 3, p.y - 13.4)
    }
  }

  // ---- 边标签（卡片上层，带底色） ----
  for (const l of L.labels) drawArrowLabel(ctx, l)

  // ---- 送墓/代价小卡批注（卡片旁，可覆盖箭头线） ----
  for (const n of graph.nodes) {
    if (!n.moves.length) continue
    const p = pos.get(n.id)
    if (!p) continue
    n.moves.forEach((m, i) => {
      // 卡片右侧：优先下方（在出边箭头线下方），超过 3 个再放上方
      const y = i < 3 ? p.y + 54 + i * 21 : p.y + 2 + (i - 3) * 21
      const x = p.x + CW + 4
      if (i >= 5) return
      const mw = 14.4
      const mh = 19.8
      // 底色让批注压在箭头线上仍清晰
      ctx.font = `700 7.2px ${FONT_STACK}`
      const w1 = ctx.measureText(m.label).width
      ctx.font = `500 6.6px ${FONT_STACK}`
      const w2 = m.why ? ctx.measureText(m.why).width : 0
      const cw = mw + 2.5 + Math.max(w1, w2)
      roundRect(ctx, x - 1.5, y - 1, cw + 3, mh + 2, 3)
      ctx.fillStyle = 'rgba(13,15,20,0.92)'
      ctx.fill()
      ctx.strokeStyle = hexToRgba(GRAVE, 0.22)
      ctx.lineWidth = 0.7
      ctx.stroke()
      // 小卡图
      const img = imgMap.get(m.card.code)
      roundRect(ctx, x, y, mw, mh, 2.2)
      ctx.fillStyle = C.imgBg
      ctx.fill()
      ctx.save()
      roundRect(ctx, x, y, mw, mh, 2.2)
      ctx.clip()
      if (img && img.naturalWidth > 0) {
        const sc = Math.max(mw / img.naturalWidth, mh / img.naturalHeight)
        const dw = img.naturalWidth * sc
        const dh = img.naturalHeight * sc
        ctx.drawImage(img, x + (mw - dw) / 2, y + (mh - dh) / 2, dw, dh)
      } else {
        ctx.fillStyle = '#4c5970'
        ctx.font = `700 9px ${FONT_STACK}`
        ctx.textAlign = 'center'
        ctx.fillText((m.card.name || '?').slice(0, 1), x + mw / 2, y + 4)
        ctx.textAlign = 'left'
      }
      ctx.restore()
      roundRect(ctx, x + 0.4, y + 0.4, mw - 0.8, mh - 0.8, 2.2)
      ctx.strokeStyle = '#6b5a8a'
      ctx.lineWidth = 0.8
      ctx.stroke()
      // 批注文字
      ctx.textAlign = 'left'
      ctx.textBaseline = 'top'
      ctx.font = `700 7.2px ${FONT_STACK}`
      ctx.fillStyle = GRAVE
      ctx.fillText(m.label, x + mw + 2.5, y + 0.5)
      if (m.why) {
        ctx.font = `500 6.6px ${FONT_STACK}`
        ctx.fillStyle = C.dim
        ctx.fillText(m.why, x + mw + 2.5, y + 9.3)
      }
    })
  }

  drawFooter(ctx, W, totalH)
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
