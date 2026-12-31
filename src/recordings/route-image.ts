// 展开路线图渲染：用 Canvas 绘制适合人阅读的竖版路线图（卡图、卡名、箭头、类别徽标、说明文字），
// 输出 PNG Blob 用于预览与保存到手机/电脑本地。
import type { CardDatabase } from '../cards/card-db'
import { resolveCardImageUrl } from '../cards/card-images'
import type { RouteCard, RouteNode, RouteNodeKind, RouteRecording } from './types'

const W = 760
const SCALE = 2
const PAD = 24
const GAP = 16
const FONT_STACK = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", "Source Han Sans SC", sans-serif'

const C = {
  bg: '#0d0f14',
  panel: '#15181f',
  panelBorder: '#28303e',
  text: '#eef0f5',
  dim: '#a3a9b8',
  mute: '#7a8296',
  accent: '#d2a04a',
  accentHi: '#e3b765',
  line: '#343c4b',
  imgBg: '#1d212a',
}

function hexToRgba(hex: string, alpha: number): string {
  const h = hex.replace('#', '')
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
}

export function routeKindColor(kind: RouteNodeKind, title: string): string {
  if (kind === 'activate') {
    if (title.includes('陷阱')) return '#c77fb0'
    if (title.includes('魔法')) return '#d2a04a'
    return '#e3b765'
  }
  switch (kind) {
    case 'synchro': return '#e6e9f0'
    case 'fusion': return '#b08ce0'
    case 'xyz': return '#d2a04a'
    case 'link': return '#5b9cff'
    case 'ritual': return '#7fc8ff'
    case 'pendulum': return '#4cc38a'
    case 'summon':
    case 'special': return '#7aa7e0'
    case 'toHand':
    case 'draw':
    case 'recover': return '#4cc38a'
    case 'toDeck': return '#7aa7e0'
    case 'attack':
    case 'battle': return '#e0836a'
    case 'damage': return '#e5484d'
    case 'payLp': return '#e3a15a'
    case 'banish':
    case 'win': return '#d2a04a'
    case 'posChange': return '#7aa7e0'
    case 'toGrave':
    case 'release':
    case 'discard':
    case 'set':
    default: return '#a3a9b8'
  }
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

interface CardVisual {
  card: RouteCard
  img: HTMLImageElement | null
}

interface LayoutNode {
  node: RouteNode
  height: number
  showTurn: boolean
  flow: {
    x: number
    y: number
    items: FlowItem[]
    width: number
    height: number
  } | null
  textLines: string[]
  textX: number
  textY: number
  textW: number
}

type FlowItem =
  | { type: 'card'; x: number; y: number; w: number; h: number; visual: CardVisual; caption: string[] }
  | { type: 'arrow'; x: number; y: number; w: number; h: number }
  | { type: 'dest'; x: number; y: number; w: number; h: number; label: string }

const THUMB_W = 58
const THUMB_H = 84
const CAPTION_LINE = 14
const CAPTION_MAX_LINES = 2
const BLOCK_GAP = 6
const ARROW_W = 26
const DEST_W = 86
const DEST_H = 44
const FLOW_H = THUMB_H + 4 + CAPTION_LINE * CAPTION_MAX_LINES

function layoutNode(
  ctx: CanvasRenderingContext2D,
  node: RouteNode,
  prevTurn: string | undefined,
  visuals: Map<string, CardVisual>,
): LayoutNode {
  const contentX = PAD + 14 + 14
  const contentW = W - PAD * 2 - 28
  const showTurn = Boolean(node.turn) && node.turn !== prevTurn
  const topLineH = 24

  // flow items
  const flowItems: FlowItem[] = []
  let fx = 0
  const seq = node.materials ?? []
  const main = node.cards ?? []
  const targets = node.targets ?? []
  const dest = node.dest
  const pushCard = (c: RouteCard) => {
    const visual = visuals.get(`${c.code}:${c.name}`) ?? { card: c, img: null }
    ctx.font = `500 10.5px ${FONT_STACK}`
    const wrapped = wrapText(ctx, c.name, THUMB_W + 10)
    const caption = wrapped.length > CAPTION_MAX_LINES
      ? [...wrapped.slice(0, CAPTION_MAX_LINES - 1), ellipsisLine(ctx, wrapped.slice(CAPTION_MAX_LINES - 1).join(''), THUMB_W + 10)]
      : wrapped.map((l) => ellipsisLine(ctx, l, THUMB_W + 10))
    flowItems.push({ type: 'card', x: fx, y: 0, w: THUMB_W, h: THUMB_H, visual, caption })
    fx += THUMB_W + BLOCK_GAP
  }
  const pushArrow = () => {
    flowItems.push({ type: 'arrow', x: fx + 2, y: 0, w: ARROW_W, h: 0 })
    fx += ARROW_W + BLOCK_GAP
  }
  const maxMain = Math.min(main.length, 5)
  if (seq.length) {
    for (const c of seq.slice(0, 6)) pushCard(c)
    if (main.length || dest || targets.length) pushArrow()
  }
  for (let i = 0; i < maxMain; i++) pushCard(main[i])
  if (dest && (seq.length || main.length)) {
    pushArrow()
    flowItems.push({ type: 'dest', x: fx, y: (THUMB_H - DEST_H) / 2, w: DEST_W, h: DEST_H, label: dest })
    fx += DEST_W
  } else if (targets.length && (seq.length || main.length)) {
    pushArrow()
    for (const c of targets.slice(0, 3)) pushCard(c)
  }

  const flowW = flowItems.length ? fx - (flowItems[flowItems.length - 1].type === 'card' ? BLOCK_GAP : 0) : 0
  const flowH = flowItems.length ? FLOW_H : 0

  // text
  ctx.font = `400 13.5px ${FONT_STACK}`
  const lineH = 20
  let textW: number
  let textX: number
  const flowX = contentX
  let textY: number
  let textLines: string[]
  if (flowItems.length > 0) {
    const sideW = contentW - flowW - 16
    if (sideW >= 210) {
      textX = flowX + flowW + 16
      textW = sideW
      textLines = wrapText(ctx, node.text, textW)
      textY = flowItems[0].type === 'card' ? 0 : Math.max(0, (flowH - textLines.length * lineH) / 2)
      if (textLines.length * lineH > flowH) {
        // 文本更高时增高节点，保持文本顶部与流程顶部对齐
        textY = 0
      }
    } else {
      textX = contentX
      textW = contentW
      textLines = wrapText(ctx, node.text, textW)
      textY = flowH + 8
    }
  } else {
    textX = contentX
    textW = contentW
    textLines = wrapText(ctx, node.text, textW)
    textY = 0
  }
  const textH = textLines.length * lineH
  const bodyH = flowItems.length > 0
    ? (textX === contentX && flowH > 0 ? flowH + 8 + textH : Math.max(flowH, textH))
    : textH
  const height = 12 + topLineH + 8 + bodyH + 12

  return {
    node, height, showTurn,
    flow: flowItems.length ? { x: contentX, y: 12 + topLineH + 8, items: flowItems, width: flowW, height: flowH } : null,
    textLines, textX, textY: 12 + topLineH + 8 + textY, textW,
  }
}

export interface RouteRenderResult {
  canvas: HTMLCanvasElement
  width: number
  height: number
}

/** 渲染路线图到 Canvas（逻辑宽 760，按 2x 输出 1520 宽 PNG，高度随内容） */
export async function renderRouteCanvas(recording: RouteRecording, db: CardDatabase): Promise<RouteRenderResult> {
  const nodes = recording.nodes ?? []
  // 预加载卡图
  const codes = new Set<number>()
  for (const n of nodes) {
    for (const c of [...(n.materials ?? []), ...n.cards, ...(n.targets ?? [])]) if (c.code) codes.add(c.code)
  }
  const loaded = await Promise.all([...codes].map(async (code) => [code, await loadCardImage(db, code)] as const))
  const imgMap = new Map<number, HTMLImageElement | null>(loaded)
  const visuals = new Map<string, CardVisual>()
  for (const n of nodes) {
    for (const c of [...(n.materials ?? []), ...n.cards, ...(n.targets ?? [])]) {
      const key = `${c.code}:${c.name}`
      if (!visuals.has(key)) visuals.set(key, { card: c, img: imgMap.get(c.code) ?? null })
    }
  }

  // 测量用上下文
  const measureCanvas = document.createElement('canvas')
  measureCanvas.width = W
  measureCanvas.height = 10
  const mctx = measureCanvas.getContext('2d')!
  const layouts: LayoutNode[] = []
  let prevTurn: string | undefined
  for (const node of nodes) {
    const l = layoutNode(mctx, node, prevTurn, visuals)
    layouts.push(l)
    if (node.turn) prevTurn = node.turn
  }

  // 头部
  mctx.font = `700 21px ${FONT_STACK}`
  const titleLines = wrapText(mctx, recording.name || '展开路线图', W - PAD * 2 - 120).slice(0, 2)
  const headerH = 28 + 18 + titleLines.length * 28 + 8 + 22 + 8
  const nodesTop = headerH + 6
  const nodesH = layouts.reduce((s, l) => s + l.height + GAP, 0) - (layouts.length ? GAP : 0)
  const footerH = 44
  const totalH = Math.ceil(nodesTop + Math.max(nodesH, 90) + footerH)

  const canvas = document.createElement('canvas')
  canvas.width = W * SCALE
  canvas.height = totalH * SCALE
  const ctx = canvas.getContext('2d')!
  ctx.scale(SCALE, SCALE)
  ctx.textBaseline = 'top'

  // 背景
  ctx.fillStyle = C.bg
  ctx.fillRect(0, 0, W, totalH)
  // 顶部黄铜细线
  const topGrad = ctx.createLinearGradient(0, 0, W, 0)
  topGrad.addColorStop(0, C.accent)
  topGrad.addColorStop(0.55, C.accentHi)
  topGrad.addColorStop(1, 'rgba(210,160,74,0)')
  ctx.fillStyle = topGrad
  ctx.fillRect(0, 0, W, 3)

  // 头部
  let y = 28
  ctx.font = `500 11.5px ${FONT_STACK}`
  ctx.fillStyle = C.accent
  ctx.textAlign = 'left'
  ctx.fillText('展开路线图 · COMBO ROUTE', PAD, y)
  ctx.textAlign = 'right'
  ctx.fillStyle = C.mute
  ctx.fillText('卡组展开训练模拟器', W - PAD, y)
  ctx.textAlign = 'left'
  y += 18
  ctx.font = `700 21px ${FONT_STACK}`
  ctx.fillStyle = C.text
  for (const line of titleLines) {
    ctx.fillText(line, PAD, y)
    y += 28
  }
  y += 8
  // 副标题
  const d = new Date(recording.createdAt)
  const pad2 = (n: number) => String(n).padStart(2, '0')
  const when = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  const turns = recording.startTurn && recording.endTurn
    ? (recording.startTurn === recording.endTurn ? `第 ${recording.startTurn} 回合` : `第 ${recording.startTurn}–${recording.endTurn} 回合`)
    : (recording.startTurn ? `自第 ${recording.startTurn} 回合起` : '')
  const subParts = [turns, `${nodes.length} 步操作`, when].filter(Boolean)
  ctx.font = `400 12px ${FONT_STACK}`
  ctx.fillStyle = C.dim
  ctx.fillText(subParts.join('  ·  '), PAD, y)
  y += 22
  // 分隔线
  ctx.strokeStyle = C.line
  ctx.lineWidth = 1
  ctx.beginPath(); ctx.moveTo(PAD, y); ctx.lineTo(W - PAD, y); ctx.stroke()

  if (nodes.length === 0) {
    ctx.font = `400 13px ${FONT_STACK}`
    ctx.fillStyle = C.mute
    ctx.fillText('（本段录制没有任何操作）', PAD, nodesTop + 20)
  }

  // 节点
  let ny = nodesTop
  for (let idx = 0; idx < layouts.length; idx++) {
    const l = layouts[idx]
    const n = l.node
    const color = routeKindColor(n.kind, n.title)
    const boxX = PAD
    const boxW = W - PAD * 2
    // 卡片容器
    roundRect(ctx, boxX, ny, boxW, l.height, 14)
    ctx.fillStyle = C.panel
    ctx.fill()
    ctx.strokeStyle = C.panelBorder
    ctx.lineWidth = 1
    ctx.stroke()
    // 左侧类别色条
    roundRect(ctx, boxX, ny, 4, l.height, 2)
    ctx.fillStyle = color
    ctx.fill()

    // 顶部行：序号 + 类别徽标 + 玩家 + 回合
    let tx = boxX + 14 + 14
    const topY = ny + 12
    ctx.font = `600 11px ${FONT_STACK}`
    ctx.fillStyle = C.mute
    ctx.fillText(String(idx + 1).padStart(2, '0'), tx, topY + 4)
    tx += 24
    ctx.font = `700 12.5px ${FONT_STACK}`
    const badgeText = n.title
    const bw = ctx.measureText(badgeText).width + 14
    roundRect(ctx, tx, topY, bw, 22, 6)
    ctx.fillStyle = hexToRgba(color, 0.16)
    ctx.fill()
    ctx.strokeStyle = hexToRgba(color, 0.55)
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.fillStyle = color
    ctx.fillText(badgeText, tx + 7, topY + 4)
    tx += bw + 8
    if (n.chain && n.chain > 1) {
      ctx.font = `700 11px ${FONT_STACK}`
      ctx.fillStyle = C.accentHi
      ctx.fillText(`C${n.chain}`, tx, topY + 5)
      tx += 26
    }
    if (n.player === 0 || n.player === 1) {
      ctx.font = `500 11.5px ${FONT_STACK}`
      ctx.fillStyle = n.player === (recording as unknown as { seat?: number }).seat ? '#9ec2ff' : C.dim
      ctx.fillText(n.player === 0 ? '玩家1' : '玩家2', tx, topY + 5)
    }
    if (l.showTurn && n.turn) {
      ctx.font = `500 11.5px ${FONT_STACK}`
      ctx.fillStyle = C.mute
      ctx.textAlign = 'right'
      ctx.fillText(n.turn, boxX + boxW - 14, topY + 5)
      ctx.textAlign = 'left'
    }

    // 流程卡牌 / 箭头 / 去向
    if (l.flow) {
      for (const item of l.flow.items) {
        const ix = l.flow.x + item.x
        const iy = ny + l.flow.y + item.y
        if (item.type === 'card') {
          // 卡图
          roundRect(ctx, ix, iy, item.w, item.h, 5)
          ctx.fillStyle = C.imgBg
          ctx.fill()
          ctx.save()
          roundRect(ctx, ix, iy, item.w, item.h, 5)
          ctx.clip()
          const img = item.visual.img
          if (img) {
            const scale = Math.max(item.w / img.naturalWidth, item.h / img.naturalHeight)
            const dw = img.naturalWidth * scale
            const dh = img.naturalHeight * scale
            ctx.drawImage(img, ix + (item.w - dw) / 2, iy + (item.h - dh) / 2, dw, dh)
          } else {
            ctx.fillStyle = '#2a3345'
            ctx.font = `700 18px ${FONT_STACK}`
            ctx.textAlign = 'center'
            ctx.fillText((item.visual.card.name || '?').slice(0, 1), ix + item.w / 2, iy + item.h / 2 - 10)
            ctx.textAlign = 'left'
          }
          ctx.restore()
          roundRect(ctx, ix, iy, item.w, item.h, 5)
          ctx.strokeStyle = '#4a5568'
          ctx.lineWidth = 1
          ctx.stroke()
          // 卡名（最多两行）
          ctx.font = `500 10.5px ${FONT_STACK}`
          ctx.fillStyle = C.text
          let cy = iy + item.h + 4
          for (const line of item.caption) {
            ctx.fillText(line, ix, cy)
            cy += CAPTION_LINE
          }
        } else if (item.type === 'arrow') {
          const ay = iy + 42
          const x0 = ix
          const x1 = ix + item.w
          ctx.strokeStyle = color
          ctx.lineWidth = 2
          ctx.beginPath()
          ctx.moveTo(x0, ay)
          ctx.lineTo(x1 - 7, ay)
          ctx.stroke()
          ctx.beginPath()
          ctx.moveTo(x1, ay)
          ctx.lineTo(x1 - 8, ay - 5)
          ctx.lineTo(x1 - 8, ay + 5)
          ctx.closePath()
          ctx.fillStyle = color
          ctx.fill()
        } else {
          // 去向标签（墓地/除外区/手牌/卡组）
          roundRect(ctx, ix, iy, item.w, item.h, 9)
          ctx.fillStyle = hexToRgba(color, 0.14)
          ctx.fill()
          ctx.strokeStyle = hexToRgba(color, 0.5)
          ctx.lineWidth = 1
          ctx.stroke()
          ctx.font = `700 13px ${FONT_STACK}`
          ctx.fillStyle = color
          ctx.textAlign = 'center'
          ctx.fillText(item.label, ix + item.w / 2, iy + 14)
          ctx.font = `500 9.5px ${FONT_STACK}`
          ctx.fillStyle = C.dim
          ctx.fillText('去向', ix + item.w / 2, iy + 29)
          ctx.textAlign = 'left'
        }
      }
    }

    // 说明文本
    ctx.font = `400 13.5px ${FONT_STACK}`
    ctx.fillStyle = C.text
    let ty = ny + l.textY
    for (const line of l.textLines) {
      ctx.fillText(line, l.textX, ty)
      ty += 20
    }

    // 节点间连接箭头
    if (idx < layouts.length - 1) {
      const cx = W / 2
      const y0 = ny + l.height + 2
      const y1 = ny + l.height + GAP - 2
      ctx.strokeStyle = C.line
      ctx.lineWidth = 2
      ctx.beginPath(); ctx.moveTo(cx, y0); ctx.lineTo(cx, y1 - 5); ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(cx, y1)
      ctx.lineTo(cx - 5, y1 - 7)
      ctx.lineTo(cx + 5, y1 - 7)
      ctx.closePath()
      ctx.fillStyle = C.line
      ctx.fill()
    }
    ny += l.height + GAP
  }

  // 页脚
  ctx.font = `400 11px ${FONT_STACK}`
  ctx.fillStyle = C.mute
  ctx.textAlign = 'center'
  const footY = totalH - footerH + 12
  ctx.fillText('卡组展开训练模拟器 · 真实 OCGCore 引擎对局路线', W / 2, footY)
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
