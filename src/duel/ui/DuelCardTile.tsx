import { useLongPress } from '../../hooks/useLongPress'
import type { CardDatabase } from '../../cards/card-db'
import { CardType, isMonster } from '../../cards/constants'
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
  /** 场上怪兽：在卡图上叠加等级/阶级/连接值徽标与攻击力/守备力（占位卡面已自带文字层，无需重复） */
  showStats?: boolean
  onTap: () => void
  onLongPress: () => void
  /** 桌面鼠标悬停（横屏左侧详情面板随之切换） */
  onHover?: () => void
}

// 五角星（与卡牌上的等级图标一致的黄星；圆心 8,8.3 外接半径 4.6）
const STAR_PATH = 'M8 3.7 L9.146 6.722 L12.375 6.879 L9.854 8.903 L10.704 12.021 L8 10.25 L5.296 12.021 L6.146 8.903 L3.625 6.879 L6.854 6.722 Z'
const LINK_HEX = '8,1.2 13.9,4.6 13.9,11.4 8,14.8 2.1,11.4 2.1,4.6'
const SHIELD_PATH = 'M8 1.4 L13.4 3.4 V8 C13.4 11.4 11 13.6 8 14.6 C5 13.6 2.6 11.4 2.6 8 V3.4 Z'

// 可发动荧光粒子：围绕卡牌四周漂浮的淡金色光点（位置为 aura 盒内百分比、延迟/时长/横向漂移）
const AURA_MOTES: { left?: string; right?: string; top: string; dl: string; dur: string; dx: string }[] = [
  { left: '6%', top: '10%', dl: '0s', dur: '2.3s', dx: '1px' },
  { left: '28%', top: '0%', dl: '0.6s', dur: '2.6s', dx: '-1px' },
  { left: '52%', top: '3%', dl: '1.1s', dur: '2.2s', dx: '1.5px' },
  { left: '76%', top: '0%', dl: '0.3s', dur: '2.5s', dx: '-1px' },
  { left: '96%', top: '14%', dl: '0.9s', dur: '2.4s', dx: '1px' },
  { left: '99%', top: '38%', dl: '1.4s', dur: '2.7s', dx: '-1.5px' },
  { left: '97%', top: '64%', dl: '0.2s', dur: '2.2s', dx: '1px' },
  { left: '88%', top: '90%', dl: '1.0s', dur: '2.5s', dx: '-1px' },
  { left: '64%', top: '98%', dl: '0.5s', dur: '2.3s', dx: '1px' },
  { left: '38%', top: '97%', dl: '1.3s', dur: '2.6s', dx: '-1px' },
  { left: '12%', top: '92%', dl: '0.7s', dur: '2.4s', dx: '1.5px' },
  { left: '1%', top: '66%', dl: '1.5s', dur: '2.2s', dx: '-1px' },
  { left: '2%', top: '38%', dl: '0.4s', dur: '2.7s', dx: '1px' },
]

/** 等级 / 阶级图标：橙红（等级）或黑金（阶级）的圆球 + 黄色五角星，与卡牌上的等级图标同款 */
function StarOrb(props: { dark?: boolean }) {
  return (
    <svg className="lv-orb" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
      <circle cx="8" cy="8" r="7.4" fill={props.dark ? '#0b1020' : '#a8320a'} />
      <circle cx="8" cy="8" r="5.9" fill={props.dark ? '#1e2740' : '#f97316'} />
      <ellipse cx="5.6" cy="5" rx="2.2" ry="1.2" fill="rgba(255,255,255,0.34)" />
      <path d={STAR_PATH} fill={props.dark ? '#fde047' : '#fef08a'} stroke={props.dark ? '#713f12' : '#7c2d12'} strokeWidth="0.45" strokeLinejoin="round" />
    </svg>
  )
}

/** 连接值图标：蓝色六边形内显示连接值数字 */
function LinkHex(props: { value: number }) {
  return (
    <svg className="lv-orb" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <polygon points={LINK_HEX} fill="#1d4ed8" stroke="#93c5fd" strokeWidth="1.2" strokeLinejoin="round" />
      <text x="8" y="11.4" textAnchor="middle" fontSize="8.4" fontWeight="800" fill="#fff">{props.value}</text>
    </svg>
  )
}

/** 可发动卡牌周围的淡金色荧光光环与漂浮粒子（黄铜色系，贴合整体配色） */
function ActivatableAura() {
  return (
    <span className="gc-aura" aria-hidden="true">
      {AURA_MOTES.map((m, i) => (
        <i
          key={i}
          style={{
            left: m.left, right: m.right, top: m.top,
            ['--dl' as string]: m.dl, ['--dur' as string]: m.dur, ['--dx' as string]: m.dx,
          }}
        />
      ))}
    </span>
  )
}

/** 可点按 / 长按的场上或手牌卡牌 */
export function DuelCardTile(props: DuelCardTileProps) {
  const { instance, onTap, onLongPress } = props
  const handlers = useLongPress(onLongPress, onTap)
  const allHandlers = props.onHover ? { ...(handlers as unknown as Record<string, unknown>), onMouseEnter: props.onHover } : handlers
  const countersTotal = instance.counters ? Object.values(instance.counters).reduce((a, b) => a + b, 0) : 0
  const card = props.db.get(instance.code)
  const type = instance.type || card?.type || 0
  const monster = isMonster(type)
  const isLink = (type & CardType.LINK) !== 0
  const isXyz = (type & CardType.XYZ) !== 0
  const showStats = Boolean(props.showStats) && !props.faceDown && monster
  // 守备表示：场上怪兽/盖卡位置为守备（低两位为 0 表示里侧守备或表侧守备；手牌不参与）
  const onField = instance.location === 0x04 || instance.location === 0x08 || instance.location === 0x100 || Boolean(props.showStats)
  const defense = onField && monster && (instance.position & 0x3) === 0
  const lv = isLink
    ? (instance.linkRating || instance.level || card?.level || 0)
    : isXyz
      ? (instance.rank || instance.level || card?.level || 0)
      : (instance.level || card?.level || 0)
  const lvKind = isLink ? 'link' : isXyz ? 'rank' : 'level'
  const lvTitle = isLink ? `连接值 ${lv}` : isXyz ? `阶级 ${lv}` : `等级 ${lv}`
  const atk = instance.attack
  const def = instance.defense
  const atkMod = atk !== instance.baseAttack
  const defMod = def !== instance.baseDefense
  const cls = [props.className, defense ? 'defense' : ''].filter(Boolean).join(' ') || undefined
  return (
    <>
      {props.activatable ? <ActivatableAura /> : null}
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
        className={cls}
        fieldStats={showStats}
      dataKey={instance.key}
        handlers={allHandlers as unknown as Record<string, unknown>}
      >
        {defense ? (
          <span className="gc-def-mark" data-testid="defense-badge" title="守备表示" aria-label="守备表示">
            <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">
              <path d={SHIELD_PATH} fill="#dbeafe" stroke="#1e3a8a" strokeWidth="1" strokeLinejoin="round" />
            </svg>
            <b>守</b>
          </span>
        ) : null}
        {showStats ? (
          <div className="gc-field-overlay">
            <span className={`gc-field-lv ${lvKind}`} data-testid="field-level" title={lvTitle} aria-label={lvTitle}>
              {isLink ? <LinkHex value={lv} /> : <><StarOrb dark={isXyz} /><b>{lv}</b></>}
            </span>
            <div className="gc-field-stats" data-testid="field-atk-def">
              <span className={`fs atk ${atkMod ? 'mod' : ''}`} title={`攻击力 ${atk}`}>
                <i>攻</i>{atk}
              </span>
              {!isLink && (
                <span className={`fs def ${defMod ? 'mod' : ''}`} title={`守备力 ${def}`}>
                  <i>守</i>{def}
                </span>
              )}
            </div>
          </div>
        ) : null}
      </CardFace>
    </>
  )
}

/** 判断场上的卡是否为里侧表示 */
export function isFaceDownOnField(inst: CardInstance): boolean {
  const onField = inst.location === 0x04 || inst.location === 0x08 || inst.location === 0x100
  return onField && !inst.faceUp
}
