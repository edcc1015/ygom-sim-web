// 展开路线图渲染（方案 P1：阶段一图流）。
// 按同调/融合等额外卡组召唤把展开分成若干「阶段」面板；每个阶段内每一步是一个带步数序号的小单元：
// 步数徽标 + 动作标签 + 卡图 + 卡名 + 「↳ 来源步骤 卡名」（严格来源归因）；
// 同调等召唤单元展示场上的素材小卡（带各自步数）→ 红色箭头 → 召唤怪兽；
// 送墓/代价/除外以小卡图 + 「送墓·代价/效果」批注贴在导致它的效果卡旁（不重复画大卡）。
import type { CardDatabase } from '../cards/card-db'
import { resolveCardImageUrl } from '../cards/card-images'
import { buildRouteGraph, type EdgeTone, type GraphNode, type RouteGraph } from './route-graph'
import type { RouteRecording } from './types'

const PAD = 26
const PANEL_PAD = 14
const UNIT_W = 146
const UNIT_H = 142
const COLS = 5
const GAPX = 10
const CW = 54
const CH = 74
const FONT_STACK = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", "Source Han Sans SC", sans-serif'

const C = {
  bg: '#0d0f14',
  panel: '#15181f',
  panel2: '#11141a',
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
  const q = Math.max(0, Math.min(r, w / 2, h / 2))
  ctx.beginPath()
  ctx.moveTo(x + q, y)
  ctx.arcTo(x + w, y, x + w, y + h, q)
  ctx.arcTo(x + w, y + h, x, y + h, q)
  ctx.arcTo(x, y + h, x, y, q)
  ctx.arcTo(x, y, x + w, y, q)
  ctx.closePath()
}

function tokenize(text: string): string[] {
  return text.match(/[A-Za-z0-9_\-''."]+|\s+|./gu) ?? []
}

export function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = []
  for (const para of text.split('\n')) {
    let line = ''
    for (const tok of tokenize(para)) {
      const test = line + tok
      if (ctx.measureText(test).width <= maxWidth || !line) line = test
      else { lines.push(line.trimEnd()); line = tok.trimStart() }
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

const EXTRA_SUMMON_KINDS = new Set(['synchro', 'fusion', 'xyz', 'link', 'ritual', 'pendulum'])

function stepStr(step: number): string {
  return String(step).padStart(2, '0')
}

function actionLabel(n: GraphNode): string {
  if (n.title) return n.title
  const map: Record<string, string> = {
    summon: '通常召唤', special: '特殊召唤', fusion: '融合召唤', synchro: '同调召唤', xyz: '超量召唤',
    link: '连接召唤', ritual: '仪式召唤', pendulum: '灵摆召唤', activate: '发动效果', toHand: '检索',
    draw: '抽卡', attack: '攻击', win: '决斗结束',
  }
  return map[n.kind] ?? n.kind
}

function drawCardImage(
  ctx: CanvasRenderingContext2D, imgMap: Map<number, HTMLImageElement | null>,
  card: { code: number; name: string }, x: number, y: number, cw: number, ch: number,
  o: { r?: number; border?: string; bw?: number } = {},
): void {
  const img = imgMap.get(card.code)
  roundRect(ctx, x, y, cw, ch, o.r ?? 4)
  ctx.fillStyle = C.imgBg
  ctx.fill()
  ctx.save()
  roundRect(ctx, x, y, cw, ch, o.r ?? 4)
  ctx.clip()
  if (img && img.naturalWidth > 0) {
    const sc = Math.max(cw / img.naturalWidth, ch / img.naturalHeight)
    const dw = img.naturalWidth * sc
    const dh = img.naturalHeight * sc
    ctx.drawImage(img, x + (cw - dw) / 2, y + (ch - dh) / 2, dw, dh)
  } else {
    ctx.fillStyle = '#232b3a'
    ctx.fillRect(x, y, cw, ch)
    ctx.fillStyle = '#4c5970'
    ctx.font = `700 ${Math.round(ch * 0.34)}px ${FONT_STACK}`
    ctx.textAlign = 'center'
    ctx.fillText((card.name || '?')[0], x + cw / 2, y + ch / 2 - ch * 0.18)
    ctx.textAlign = 'left'
  }
  ctx.restore()
  roundRect(ctx, x + 0.5, y + 0.5, cw - 1, ch - 1, o.r ?? 4)
  ctx.strokeStyle = o.border || '#3d485c'
  ctx.lineWidth = o.bw ?? 1
  ctx.stroke()
}

function drawStepBadge(ctx: CanvasRenderingContext2D, step: number, x: number, y: number, tone: EdgeTone): void {
  const text = stepStr(step)
  ctx.font = `700 8.2px ${FONT_STACK}`
  const w = Math.max(17, ctx.measureText(text).width + 9)
  const h = 13.5
  roundRect(ctx, x, y, w, h, 3.5)
  ctx.fillStyle = hexToRgba(TONE_COLOR[tone], 0.18)
  ctx.fill()
  ctx.strokeStyle = hexToRgba(TONE_COLOR[tone], 0.7)
  ctx.lineWidth = 0.9
  ctx.stroke()
  ctx.fillStyle = TONE_COLOR[tone]
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, x + w / 2, y + h / 2 + 0.4)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
}

function drawMoveChip(
  ctx: CanvasRenderingContext2D, imgMap: Map<number, HTMLImageElement | null>,
  m: { card: { code: number; name: string }; label: string; why: string }, x: number, y: number, scale = 1,
): void {
  const mw = 15 * scale
  const mh = 21 * scale
  drawCardImage(ctx, imgMap, m.card, x, y, mw, mh, { r: 2.4, border: '#6b5a8a', bw: 0.8 })
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.font = `700 ${7.6 * scale}px ${FONT_STACK}`
  ctx.fillStyle = GRAVE
  ctx.fillText(m.label || '送墓', x + mw + 2.5, y + 0.5)
  if (m.why) {
    ctx.font = `500 ${6.8 * scale}px ${FONT_STACK}`
    ctx.fillStyle = C.dim
    ctx.fillText(m.why, x + mw + 2.5, y + 9.2 * scale)
  }
}

function drawBackground(ctx: CanvasRenderingContext2D, W: number, H: number, headerH: number): void {
  ctx.fillStyle = C.bg
  ctx.fillRect(0, 0, W, H)
  ctx.strokeStyle = 'rgba(255,255,255,0.022)'
  ctx.lineWidth = 1
  for (let x = 20; x < W; x += 44) {
    ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, H); ctx.stroke()
  }
  for (let y = headerH; y < H; y += 44) {
    ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(W, y + 0.5); ctx.stroke()
  }
  const g = ctx.createLinearGradient(0, 0, W, 0)
  g.addColorStop(0, '#d2a04a')
  g.addColorStop(0.55, '#e3b765')
  g.addColorStop(1, 'rgba(210,160,74,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, W, 2.5)
}

interface HeaderInput {
  title: string
  meta: string
  pad: number
  titleSize: number
}

function drawHeader(ctx: CanvasRenderingContext2D, W: number, o: HeaderInput): number {
  const pad = o.pad
  let hy = 16
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.font = `500 10px ${FONT_STACK}`
  ctx.fillStyle = '#d2a04a'
  ctx.fillText('展开路线图 · COMBO ROUTE', pad, hy)
  ctx.textAlign = 'right'
  ctx.fillStyle = C.mute
  ctx.fillText('卡组展开训练模拟器', W - pad, hy)
  ctx.textAlign = 'left'
  ctx.font = `700 ${o.titleSize}px ${FONT_STACK}`
  ctx.fillStyle = C.text
  const titleLines = wrapText(ctx, o.title || '展开路线图', W - pad * 2).slice(0, 2)
  let y = hy + 18
  for (const l of titleLines) {
    ctx.fillText(l, pad, y)
    y += o.titleSize + 6
  }
  ctx.font = `400 11px ${FONT_STACK}`
  ctx.fillStyle = C.dim
  ctx.fillText(o.meta, pad, y)
  y += 17
  // 图例
  ctx.font = `500 10px ${FONT_STACK}`
  let lx = pad
  for (const it of TONE_LEGEND) {
    const col = TONE_COLOR[it.tone]
    const iy = y + 6
    ctx.strokeStyle = col
    ctx.fillStyle = col
    ctx.lineWidth = 2
    ctx.beginPath(); ctx.moveTo(lx, iy); ctx.lineTo(lx + 15, iy); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(lx + 19, iy); ctx.lineTo(lx + 12, iy - 4.5); ctx.lineTo(lx + 12, iy + 4.5); ctx.closePath(); ctx.fill()
    ctx.fillStyle = col
    ctx.fillText(it.label, lx + 25, y)
    lx += 25 + ctx.measureText(it.label).width + 13
  }
  ctx.font = `700 9.5px ${FONT_STACK}`
  ctx.fillStyle = GRAVE
  ctx.fillText('小卡 = 送墓/代价', lx + 2, y + 0.5)
  lx += 2 + ctx.measureText('小卡 = 送墓/代价').width + 12
  if (lx + 120 < W - pad) {
    ctx.font = `500 9.5px ${FONT_STACK}`
    ctx.fillStyle = C.dim
    ctx.fillText('按序号一步步打 · 素材小卡指向召唤怪兽', lx, y + 0.5)
  }
  y += 19
  ctx.strokeStyle = C.line
  ctx.lineWidth = 1
  ctx.beginPath(); ctx.moveTo(pad, y); ctx.lineTo(W - pad, y); ctx.stroke()
  return y + 10
}

function drawFooter(ctx: CanvasRenderingContext2D, W: number, H: number): void {
  ctx.font = `400 9px ${FONT_STACK}`
  ctx.fillStyle = C.mute
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  ctx.fillText('卡组展开训练模拟器 · 真实 OCGCore 引擎对局展开路线 · ygo.edcc.asia', W / 2, H - 20)
  ctx.textAlign = 'left'
}

/** 按额外卡组召唤节点分段：每个阶段以一个同调/融合等召唤收尾（过短尾段并入前一段） */
function buildStages(graph: RouteGraph): GraphNode[][] {
  const stages: GraphNode[][] = []
  let cur: GraphNode[] = []
  for (const n of graph.nodes) {
    cur.push(n)
    if (EXTRA_SUMMON_KINDS.has(n.kind) && cur.length >= 4) {
      stages.push(cur)
      cur = []
    }
  }
  if (cur.length) {
    if (stages.length && cur.length <= 2) stages[stages.length - 1].push(...cur)
    else stages.push(cur)
  }
  return stages
}

function incomingNodes(graph: RouteGraph, id: string): GraphNode[] {
  const out: GraphNode[] = []
  for (const e of graph.edges) {
    if (e.to !== id) continue
    const from = graph.byId.get(e.from)
    if (from) out.push(from)
  }
  return out
}

function isMaterialIncoming(n: GraphNode, ins: GraphNode[]): boolean {
  return EXTRA_SUMMON_KINDS.has(n.kind) && ins.length > 0
}

function sourceLine(ctx: CanvasRenderingContext2D, n: GraphNode, ins: GraphNode[], maxW: number): string {
  if (isMaterialIncoming(n, ins)) return ''
  if (!ins.length) return ''
  const pick = ins.filter((p) => p.id !== n.id).slice(0, 2)
  if (!pick.length) return ''
  ctx.font = `500 7.8px ${FONT_STACK}`
  const parts = pick.map((p) => `${stepStr(p.step)} ${p.card?.name || p.pill || ''}`)
  return ellipsisLine(ctx, '↳ ' + parts.join(' + '), maxW)
}

export interface RouteRenderResult {
  canvas: HTMLCanvasElement
  width: number
  height: number
}

export async function renderRouteCanvas(recording: RouteRecording, db: CardDatabase): Promise<RouteRenderResult> {
  const graph = buildRouteGraph(recording.nodes ?? [])
  const stages = buildStages(graph)

  // 预加载卡图（主卡牌 + 送墓/代价批注小卡）
  const codes = new Set<number>()
  for (const n of graph.nodes) {
    if (n.card?.code) codes.add(n.card.code)
    for (const m of n.moves) if (m.card.code) codes.add(m.card.code)
  }
  const loaded = await Promise.all([...codes].map(async (code) => [code, await loadCardImage(db, code)] as const))
  const imgMap = new Map<number, HTMLImageElement | null>(loaded)

  const innerW = COLS * UNIT_W + (COLS - 1) * GAPX
  const PW = innerW + PANEL_PAD * 2
  const W = PW + PAD * 2

  // 头部文案
  const synchroCount = graph.nodes.filter((n) => n.kind === 'synchro').length
  const ticks: string[] = [`${graph.stepCount} 步`]
  if (synchroCount > 0) ticks.push(`同调召唤 ${synchroCount} 次`)
  if (recording.startTurn && recording.endTurn) {
    ticks.push(recording.startTurn === recording.endTurn ? `第 ${recording.startTurn} 回合` : `第 ${recording.startTurn}–${recording.endTurn} 回合`)
  } else if (recording.startTurn) ticks.push(`第 ${recording.startTurn} 回合`)
  const meta = ticks.join(' · ')
  const title = recording.name || '展开路线图'

  // 先用临时上下文测量头部高度
  const measureCanvas = document.createElement('canvas')
  measureCanvas.width = 10
  measureCanvas.height = 10
  const mctx = measureCanvas.getContext('2d')!
  const headerH = drawHeader(mctx, W, { title, meta, pad: PAD, titleSize: 17 })

  // 计算各阶段位置
  interface StageLayout { steps: GraphNode[]; rows: number; y: number; ph: number; goal: string }
  const stageLayouts: StageLayout[] = []
  let y = headerH + 8
  for (const steps of stages) {
    const rows = Math.max(1, Math.ceil(steps.length / COLS))
    const goalN = steps[steps.length - 1]
    const goal = EXTRA_SUMMON_KINDS.has(goalN.kind)
      ? `${goalN.title || '特殊召唤'} ${goalN.card?.name || ''}`.trim()
      : (goalN.card?.name || goalN.pill || '')
    const ph = rows === 0 ? 42 : 30 + rows * UNIT_H + (rows - 1) * 6 + 12
    stageLayouts.push({ steps, rows, y, ph, goal })
    y += ph + 10
  }
  const H = Math.ceil(Math.max(y + 30, headerH + 80))
  const SCALE = H * 2 <= 16000 ? 2 : 1
  const canvas = document.createElement('canvas')
  canvas.width = W * SCALE
  canvas.height = H * SCALE
  const ctx = canvas.getContext('2d')!
  ctx.scale(SCALE, SCALE)
  ctx.textBaseline = 'top'

  drawBackground(ctx, W, H, headerH)
  drawHeader(ctx, W, { title, meta, pad: PAD, titleSize: 17 })

  if (graph.nodes.length === 0) {
    ctx.font = `500 12px ${FONT_STACK}`
    ctx.fillStyle = C.mute
    ctx.textAlign = 'center'
    ctx.fillText('（本段录制没有可展示的展开步骤）', W / 2, headerH + 24)
    ctx.textAlign = 'left'
  }

  for (let si = 0; si < stageLayouts.length; si++) {
    const sl = stageLayouts[si]
    const px = PAD
    const py = sl.y
    // 阶段面板
    roundRect(ctx, px, py, PW, sl.ph, 10)
    ctx.fillStyle = C.panel
    ctx.fill()
    ctx.strokeStyle = '#28303e'
    ctx.lineWidth = 1
    ctx.stroke()
    roundRect(ctx, px, py, 4, sl.ph, 2)
    ctx.fillStyle = '#d2a04a'
    ctx.fill()
    // 阶段标题
    const s0 = sl.steps[0].step
    const s1 = sl.steps[sl.steps.length - 1].step
    ctx.font = `700 12.5px ${FONT_STACK}`
    ctx.fillStyle = '#e3b765'
    ctx.fillText(`阶段 ${si + 1}`, px + PANEL_PAD + 6, py + 8)
    ctx.font = `700 11.5px ${FONT_STACK}`
    ctx.fillStyle = C.text
    const stageTitle = `${stepStr(s0)}–${stepStr(s1)} 步${sl.goal ? ' · ' + sl.goal : ''}`
    ctx.fillText(ellipsisLine(ctx, stageTitle, innerW - 70), px + PANEL_PAD + 52, py + 8.5)
    ctx.font = `500 9px ${FONT_STACK}`
    ctx.fillStyle = C.mute
    ctx.textAlign = 'right'
    ctx.fillText(`${sl.steps.length} 步`, px + PW - PANEL_PAD, py + 10)
    ctx.textAlign = 'left'

    sl.steps.forEach((n, idx) => {
      const col = idx % COLS
      const row = Math.floor(idx / COLS)
      const ux = px + PANEL_PAD + col * (UNIT_W + GAPX)
      const uy = py + 30 + row * (UNIT_H + 6)
      const tone = TONE_COLOR[n.tone]
      const ins = incomingNodes(graph, n.id)
      // 单元底
      roundRect(ctx, ux, uy, UNIT_W, UNIT_H - 6, 7)
      ctx.fillStyle = C.panel2
      ctx.fill()
      ctx.strokeStyle = hexToRgba(tone, 0.22)
      ctx.lineWidth = 1
      ctx.stroke()
      // 顶部：步数徽标 + 动作标签
      drawStepBadge(ctx, n.step, ux + 6, uy + 6, n.tone)
      ctx.font = `700 9px ${FONT_STACK}`
      ctx.fillStyle = tone
      ctx.fillText(ellipsisLine(ctx, actionLabel(n), UNIT_W - 38), ux + 32, uy + 8.5)

      const cardY = uy + 25
      const mats = isMaterialIncoming(n, ins) ? ins.slice(0, 3) : []
      if (n.type === 'card' && n.card) {
        let mainX: number
        if (mats.length) {
          // 素材小卡（带各自步数）→ 红色箭头 → 召唤怪兽
          const mx0 = ux + 6
          mats.forEach((m, mi) => {
            const mx = mx0 + mi * 28
            if (m.card) drawCardImage(ctx, imgMap, m.card, mx, cardY + 10, 24, 34, { r: 2.5, border: '#7a3b3e', bw: 0.8 })
            ctx.font = `700 6.5px ${FONT_STACK}`
            ctx.fillStyle = TONE_COLOR.summon
            ctx.textAlign = 'center'
            ctx.fillText(stepStr(m.step), mx + 12, cardY + 1)
            ctx.textAlign = 'left'
          })
          const arrowX = mx0 + mats.length * 28 + 1
          const ay = cardY + 27
          ctx.strokeStyle = TONE_COLOR.summon
          ctx.fillStyle = TONE_COLOR.summon
          ctx.lineWidth = 1.6
          ctx.beginPath(); ctx.moveTo(arrowX, ay); ctx.lineTo(arrowX + 12, ay); ctx.stroke()
          ctx.beginPath(); ctx.moveTo(arrowX + 15, ay); ctx.lineTo(arrowX + 8, ay - 3.6); ctx.lineTo(arrowX + 8, ay + 3.6); ctx.closePath(); ctx.fill()
          mainX = Math.min(ux + UNIT_W - CW - 6, arrowX + 19)
          drawCardImage(ctx, imgMap, n.card, mainX, cardY, CW, CH, { r: 4, border: TONE_COLOR.summon, bw: 1.2 })
        } else {
          mainX = ux + 6
          drawCardImage(ctx, imgMap, n.card, mainX, cardY, CW, CH, { r: 4, border: hexToRgba(tone, 0.55), bw: 1 })
        }
        // 卡名
        ctx.font = `500 8.2px ${FONT_STACK}`
        ctx.fillStyle = '#dfe3ec'
        ctx.textAlign = 'center'
        ctx.fillText(ellipsisLine(ctx, n.card.name, CW + 8), mainX + CW / 2, cardY + CH + 3)
        ctx.textAlign = 'left'
        // 送墓/代价小卡批注（右侧）
        if (n.moves.length) {
          n.moves.slice(0, 2).forEach((m, mi) => {
            drawMoveChip(ctx, imgMap, m, ux + UNIT_W - 34, cardY + 4 + mi * 26, 0.82)
          })
        }
      } else {
        // pill 节点（战斗/表示形式/胜负等）
        roundRect(ctx, ux + 8, cardY + 12, UNIT_W - 16, 34, 7)
        ctx.fillStyle = hexToRgba(tone, 0.14)
        ctx.fill()
        ctx.strokeStyle = hexToRgba(tone, 0.55)
        ctx.lineWidth = 1
        ctx.stroke()
        ctx.textAlign = 'center'
        ctx.font = `700 10px ${FONT_STACK}`
        ctx.fillStyle = tone
        ctx.fillText(ellipsisLine(ctx, n.pill || actionLabel(n), UNIT_W - 24), ux + UNIT_W / 2, cardY + 18)
        if (n.note) {
          ctx.font = `500 8px ${FONT_STACK}`
          ctx.fillStyle = C.dim
          ctx.fillText(ellipsisLine(ctx, n.note, UNIT_W - 24), ux + UNIT_W / 2, cardY + 32)
        }
        ctx.textAlign = 'left'
      }
      // 来源小字（触发这一步的卡）
      if (n.type === 'card') {
        const src = sourceLine(ctx, n, ins, UNIT_W - 10)
        if (src) {
          ctx.font = `500 7.8px ${FONT_STACK}`
          ctx.fillStyle = TONE_COLOR.effect
          ctx.fillText(src, ux + 6, uy + UNIT_H - 25)
        }
      }
    })
  }

  drawFooter(ctx, W, H)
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
