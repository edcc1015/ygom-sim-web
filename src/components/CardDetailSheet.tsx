import { useAppStore } from '../app/app-store'
import {
  CardType, LINK_MARKERS, attributeLabel, cardTypeLabel, isMonster, positionLabel, raceLabel,
} from '../cards/constants'
import type { CardInstance } from '../duel/state/types'
import { Sheet } from './Sheet'
import { CardFace } from './CardFace'
import { locationText, reasonText } from '../duel/log/format'

/** 卡牌详情正文（竖屏用于底部弹层，横屏用于左侧常驻详情面板） */
export interface ActiveEffectInfo { text: string; descIndex?: number }

const EFFECT_MARKERS = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳'

/** 把卡牌完整效果文本按 ①②③… 拆成段落（不含标记的文本整体视为第 0 段） */
export function splitEffectSegments(desc: string): { preamble: string; segments: { index: number; text: string }[] } {
  const text = desc.replace(/\r\n/g, '\n')
  const collect = (lineStartOnly: boolean) => {
    const out: number[] = []
    for (let i = 0; i < text.length; i++) {
      if (EFFECT_MARKERS.indexOf(text[i]) < 0) continue
      if (lineStartOnly) {
        let j = i - 1
        while (j >= 0 && (text[j] === ' ' || text[j] === '\t')) j--
        if (j >= 0 && text[j] !== '\n') continue
      } else {
        const next = text[i + 1]
        if (next !== '：' && next !== ':') continue
      }
      out.push(i)
    }
    return out
  }
  let positions = collect(true)
  if (positions.length === 0) positions = collect(false)
  if (positions.length === 0) return { preamble: '', segments: [{ index: 0, text }] }
  const preamble = text.slice(0, positions[0])
  const segments = positions.map((p, k) => ({ index: k, text: text.slice(p, k + 1 < positions.length ? positions[k + 1] : undefined) }))
  return { preamble, segments }
}

export function CardDetailBody(props: { code: number; instance?: CardInstance | null; counts?: { main: number; extra: number; side: number }; activeEffects?: ActiveEffectInfo[] }) {
  const db = useAppStore((s) => s.db)
  if (!db || !props.code) return null
  const code = props.code
  const card = db.get(code)
  const text = db.text(code, 'zh-CN')
  const inst = props.instance
  const type = inst?.type || card?.type || 0
  const monster = isMonster(type)
  const isLink = (type & CardType.LINK) !== 0
  const isXyz = (type & CardType.XYZ) !== 0
  const isPend = (type & CardType.PENDULUM) !== 0
  const lv = inst ? (isXyz ? inst.rank : (isLink ? inst.linkRating : inst.level)) : (card?.level ?? 0)
  const atk = inst ? inst.attack : card?.atk
  const dfn = inst ? inst.defense : card?.def
  const attribute = inst ? inst.attribute : (card?.attribute ?? 0)
  const race = inst ? BigInt(inst.race || 0) : (card?.race ?? 0n)
  const countersText = inst?.counters ? Object.entries(inst.counters).map(([k, v]) => `${counterName(db.stringsZh.counter, Number(k))}×${v}`).join('、') : ''
  const linkArrows = isLink ? LINK_MARKERS.filter((m) => ((inst?.linkMarker ?? card?.linkMarker ?? 0) & m.bit) !== 0).map((m) => m.zh).join('、') : ''

  return (
    <>
      <div className="card-detail-top">
        <div className="card-detail-face">
          <CardFace
            db={db} code={code} type={type}
            faceDown={inst ? (!inst.faceUp && (inst.location === 0x04 || inst.location === 0x08 || inst.location === 0x100)) : false}
            position={inst?.position}
          />
        </div>
        <div className="card-detail-meta">
          <div className="card-detail-name">{text?.name || `#${code}`}</div>
          <div className="muted small">{db.text(code, 'en-US')?.name ?? ''}</div>
          <div className="chips">
            <span className="chip">{cardTypeLabel(type)}</span>
            {monster && attribute ? <span className="chip gold">{attributeLabel(attribute)}属性</span> : null}
            {monster && race ? <span className="chip">{raceLabel(race)}</span> : null}
          </div>
          <div className="chips">
            {monster ? <span className="chip">{isLink ? `连接值 ${lv}` : isXyz ? `阶级 ${lv}` : `等级 ${lv}`}</span> : null}
            {isPend ? <span className="chip">刻度 ${card?.lscale ?? inst?.lscale}/${card?.rscale ?? inst?.rscale}</span> : null}
            {monster ? <span className="chip">攻击 {atk}</span> : null}
            {monster && !isLink ? <span className="chip">守备 {dfn}</span> : null}
            {linkArrows ? <span className="chip">箭头 {linkArrows}</span> : null}
          </div>
          <div className="tiny mute">卡密 {code}{card?.alias ? ` · 别名 ${card.alias}` : ''}{card?.ot ? ` · ${otLabel(card.ot)}` : ''}</div>
        </div>
      </div>
      {(() => {
        const desc = text?.desc ?? ''
        if (!desc) return <div className="card-detail-desc"><span className="mute">（该卡没有效果文本）</span></div>
        const { preamble, segments } = splitEffectSegments(desc)
        const active = props.activeEffects ?? []
        const hl = new Set<number>()
        for (const eff of active) {
          if (eff.descIndex !== undefined && eff.descIndex >= 0 && eff.descIndex < segments.length) hl.add(eff.descIndex)
          else if (eff.descIndex !== undefined && eff.descIndex >= segments.length && segments.length > 0 && active.length === 1) hl.add(segments.length - 1)
          else if (segments.length === 1) hl.add(0)
        }
        return (
          <div className="card-detail-desc">
            {preamble ? <span>{preamble}</span> : null}
            {segments.map((seg) => hl.has(seg.index)
              ? <mark key={seg.index} className="ddp-effect-active" data-testid="ddp-effect-active">{seg.text}</mark>
              : <span key={seg.index}>{seg.text}</span>)}
          </div>
        )
      })()}
      {card && card.setcodes.length > 0 && (
        <div className="card-detail-state">
          {db.setLabels(card).map((s) => <span key={s} className="chip">{s}</span>)}
        </div>
      )}
      {inst && (
        <div className="card-detail-state">
          <span className="chip active">位置：{locationText(inst.location)}{inst.location === 0x04 || inst.location === 0x08 || inst.location === 0x100 ? ` ${inst.sequence + 1}` : ''}</span>
          <span className="chip">{positionLabel(inst.position)}</span>
          <span className="chip">控制者：{inst.controller === 0 ? '玩家1' : '玩家2'}</span>
          {inst.owner !== inst.controller ? <span className="chip red">原本持有者：{inst.owner === 0 ? '玩家1' : '玩家2'}</span> : null}
          {countersText ? <span className="chip green">{countersText}</span> : null}
          {inst.overlayCards && inst.overlayCards.length > 0 ? <span className="chip">超量素材：{inst.overlayCards.map((c) => db.name(c)).join('、')}</span> : null}
          {inst.reason ? <span className="chip">最近移动原因：{reasonText(inst.reason)}</span> : null}
        </div>
      )}
      {props.counts && (
        <div className="card-detail-state">
          <span className="chip">主卡组 {props.counts.main} 张</span>
          <span className="chip">额外卡组 {props.counts.extra} 张</span>
          <span className="chip">副卡组 {props.counts.side} 张</span>
        </div>
      )}
    </>
  )
}

export function CardDetailSheet(props: { open: boolean; code: number; instance?: CardInstance | null; onClose: () => void; counts?: { main: number; extra: number; side: number } }) {
  if (!props.open) return null
  return (
    <Sheet open={props.open} title="卡牌详情" onClose={props.onClose}>
      <CardDetailBody code={props.code} instance={props.instance} counts={props.counts} />
    </Sheet>
  )
}

function counterName(counter: Record<string, string> | undefined, kind: number): string {
  return counter?.[String(kind)] ?? `指示物#${kind}`
}

function otLabel(ot: number): string {
  const parts: string[] = []
  if (ot & 1) parts.push('OCG')
  if (ot & 2) parts.push('TCG')
  if (ot & 0x100) parts.push('预发布')
  if (ot & 0x20) parts.push('自制')
  return parts.join('/') || '其他'
}
