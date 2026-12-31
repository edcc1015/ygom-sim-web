// 卡面渲染：存在本地卡图（public/cards/<id>.webp，中文卡图）时显示真实卡面并保留状态叠加层；
// 否则以卡牌类型/属性/名称生成通用占位卡面。
import { useState, type ReactNode } from 'react'
import type { CardDatabase } from '../cards/card-db'
import { markCardImageLoaded, resolveCardImageUrl, shouldRequestCardImage } from '../cards/card-images'
import { ATTRIBUTE_LIST, CardType, cardTypeLabel, isMonster, isSpell, isTrap } from '../cards/constants'

export interface CardFaceProps {
  db: CardDatabase
  code: number
  /** 动态卡牌类型（优先于数据库类型） */
  type?: number
  faceDown?: boolean
  /** 位置（用于守备表示标记） */
  position?: number
  selectable?: boolean
  activatable?: boolean
  selected?: boolean
  dim?: boolean
  targetable?: boolean
  chain?: number
  counters?: number
  mats?: number
  /** 控制者标记（例如控制权转移时显示「对」） */
  ctrlMark?: string
  infoMark?: string
  /** 覆盖名称（衍生物等） */
  nameOverride?: string
  className?: string
  /** 指针事件等（由父组件提供交互） */
  handlers?: Record<string, unknown>
  ariaLabel?: string
  /** 场上有卡图时的附加叠加层（等级/攻守等），同时为角标让出位置 */
  fieldStats?: boolean
  /** 稳定卡牌键（供横屏 MD 风格卡牌操作按钮定位到卡片） */
  dataKey?: string
  children?: ReactNode
}

export function frameClassFor(type: number, faceDown: boolean): string {
  if (faceDown) return 'f-facedown'
  if (type & CardType.TOKEN) return 'f-token'
  if (isSpell(type)) return 'f-spell'
  if (isTrap(type)) return 'f-trap'
  if (isMonster(type)) {
    if (type & CardType.PENDULUM) return 'f-pendulum'
    if (type & CardType.FUSION) return 'f-fusion'
    if (type & CardType.SYNCHRO) return 'f-synchro'
    if (type & CardType.XYZ) return 'f-xyz'
    if (type & CardType.LINK) return 'f-link'
    if (type & CardType.RITUAL) return 'f-ritual'
    if (type & CardType.EFFECT) return 'f-effect'
    return 'f-normal'
  }
  return 'f-normal'
}

function artGlyph(type: number, attribute: number, faceDown: boolean, name: string): string {
  if (faceDown) return '?'
  if (isSpell(type)) return '魔'
  if (isTrap(type)) return '陷'
  if (type & CardType.TOKEN) return '衍'
  const attr = ATTRIBUTE_LIST.find((a) => attribute & a.bit)
  if (attr) return attr.zh
  return name ? name.slice(0, 1) : '卡'
}

export function CardFace(props: CardFaceProps) {
  const { db, code, faceDown = false, selectable, activatable, selected, dim, targetable, className = '' } = props
  const [imgFailed, setImgFailed] = useState(false)
  // 里侧盖放的卡同样加载真实卡图，但会在 CSS 中叠加一层半透明黑色暗角（.facedown-veil），
  // 既保留“盖放”的视觉区别又能大致辨认卡面；无卡图时回退到「里侧表示 / ?」占位卡面。
  const resolvedUrl = resolveCardImageUrl(db, code)
  // 离线状态下不再请求未加载过的卡图（直接显示占位卡面），避免无意义的失败请求
  const imgUrl = resolvedUrl && shouldRequestCardImage(resolvedUrl) ? resolvedUrl : null
  const showImg = Boolean(imgUrl) && !imgFailed
  const card = db.get(code)
  const type = props.type ?? card?.type ?? 0
  const name = props.nameOverride ?? (code ? db.name(code) : '未知卡牌')
  const monster = isMonster(type)
  const isLink = (type & CardType.LINK) !== 0
  const isXyz = (type & CardType.XYZ) !== 0
  const isPend = (type & CardType.PENDULUM) !== 0
  const level = card?.level ?? 0

  const cls = [
    'gcard', frameClassFor(type, faceDown),
    showImg ? 'has-img' : '',
    faceDown && showImg ? 'facedown-veil' : '',
    props.fieldStats ? 'field-stats' : '',
    selectable ? 'selectable' : '', activatable ? 'activatable' : '', selected ? 'selected' : '',
    dim ? 'dim' : '', targetable ? 'targetable' : '',
    (props.position !== undefined && (props.position & 0x3) === 0 && !faceDown && monster) ? 'defense' : '',
    className,
  ].filter(Boolean).join(' ')

  const statText = (() => {
    if (faceDown) return ''
    if (monster && card) {
      if (isLink) return `ATK ${card.atk}`
      return `${card.atk} / ${card.def}`
    }
    return cardTypeLabel(type)
  })()
  const lvText = (() => {
    if (faceDown || !monster || !card) return ''
    if (isLink) return `连${level}`
    if (isXyz) return `阶${level}`
    return `★${level}`
  })()

  return (
    <div
      className={cls}
      role="button"
      data-card-key={props.dataKey}
      aria-label={props.ariaLabel ?? `${name}${faceDown ? '（里侧）' : ''}`}
      {...props.handlers}
    >
      {showImg && (
        <img
          className="gc-img"
          src={imgUrl!}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={() => markCardImageLoaded(imgUrl!)}
          onError={() => setImgFailed(true)}
        />
      )}
      <div className="gc-top">
        {isPend && !faceDown && card ? <span className="gc-scale">{card.lscale}/{card.rscale}</span> : null}
        <span className="gc-name">{faceDown ? '里侧表示' : name}</span>
        {lvText && !isPend ? <span className="gc-lv">{lvText}</span> : null}
        {lvText && isPend ? <span className="gc-lv">{lvText}</span> : null}
      </div>
      <div className="gc-art">{artGlyph(type, card?.attribute ?? 0, faceDown, name)}</div>
      {statText ? <div className="gc-stat"><span className="ellipsis">{statText}</span></div> : null}
      {props.chain ? <span className="gc-badge chain" title="连锁序号">C{props.chain}</span> : null}
      {props.counters ? <span className="gc-badge counter">◆{props.counters}</span> : null}
      {props.mats ? <span className="gc-badge mats">素{props.mats}</span> : null}
      {props.ctrlMark ? <span className="gc-badge ctrl">{props.ctrlMark}</span> : null}
      {props.infoMark ? <span className="gc-badge info">{props.infoMark}</span> : null}
      {props.children}
    </div>
  )
}

/** 小尺寸纯色块（用于列表缩略图或系列标签） */
export function TypeDot(props: { type: number }) {
  const t = props.type
  const color = (t & CardType.TOKEN) ? '#9ca3af' : isSpell(t) ? '#3fc48e' : isTrap(t) ? '#d66fb3' : (t & CardType.FUSION) ? '#b384e6' : (t & CardType.SYNCHRO) ? '#e6e9f0' : (t & CardType.XYZ) ? '#3b3b4a' : (t & CardType.LINK) ? '#2f6fd6' : (t & CardType.EFFECT) ? '#d98b3c' : '#c8b273'
  return <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: color, flex: 'none' }} />
}
