import { useLongPress } from '../../hooks/useLongPress'
import type { CardDatabase } from '../../cards/card-db'
import { CardFace } from '../../components/CardFace'
import type { CardInstance } from '../state/types'

export interface DuelCardTileProps {
  db: CardDatabase
  instance: CardInstance
  /** 里侧表示（场上盖卡） */
  faceDown?: boolean
  selectable?: boolean
  activatable?: boolean
  selected?: boolean
  targetable?: boolean
  chain?: number
  ctrlMark?: string
  infoMark?: string
  className?: string
  onTap: () => void
  onLongPress: () => void
}

/** 可点按 / 长按的场上或手牌卡牌 */
export function DuelCardTile(props: DuelCardTileProps) {
  const { instance, onTap, onLongPress } = props
  const handlers = useLongPress(onLongPress, onTap)
  const countersTotal = instance.counters ? Object.values(instance.counters).reduce((a, b) => a + b, 0) : 0
  return (
    <CardFace
      db={props.db}
      code={instance.code}
      type={instance.type || undefined}
      faceDown={props.faceDown}
      position={instance.position}
      selectable={props.selectable}
      activatable={props.activatable}
      selected={props.selected}
      targetable={props.targetable}
      chain={props.chain}
      counters={countersTotal || undefined}
      mats={instance.overlayCount || undefined}
      ctrlMark={props.ctrlMark}
      infoMark={props.infoMark}
      className={props.className}
      handlers={handlers as unknown as Record<string, unknown>}
    />
  )
}

/** 判断场上的卡是否为里侧表示 */
export function isFaceDownOnField(inst: CardInstance): boolean {
  const onField = inst.location === 0x04 || inst.location === 0x08 || inst.location === 0x100
  return onField && !inst.faceUp
}
