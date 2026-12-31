import { useAppStore } from '../app/app-store'
import {
  CardType, LINK_MARKERS, attributeLabel, cardTypeLabel, isMonster, positionLabel, raceLabel,
} from '../cards/constants'
import type { CardInstance } from '../duel/state/types'
import { Sheet } from './Sheet'
import { CardFace } from './CardFace'
import { locationText, reasonText } from '../duel/log/format'

/** 卡牌详情正文（竖屏用于底部弹层，横屏用于左侧常驻详情面板） */
export function CardDetailBody(props: { code: number; instance?: CardInstance | null; counts?: { main: number; extra: number; side: number }; activeEffects?: string[] }) {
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
      <div className={`card-detail-desc ${props.activeEffects && props.activeEffects.length > 0 ? 'has-active' : ''}`}>
        {props.activeEffects && props.activeEffects.length > 0 && (
          <div className="ddp-active-effects" data-testid="ddp-active-effects">
            {props.activeEffects.map((t, i) => <div key={i} className="ddp-active-effect">{t ? `可发动效果：${t}` : '可发动效果'}</div>)}
            {props.activeEffects.length > 1 && <div className="ddp-active-more">多个效果可发动，点击卡片后选择</div>}
          </div>
        )}
        {text?.desc ? text.desc : <span className="mute">（该卡没有效果文本）</span>}
      </div>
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
