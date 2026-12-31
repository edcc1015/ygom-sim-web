// 首页产品预览：用真实卡图与牌垫格线在代码里拼出的一角决斗盘（同调展开后的场面）
import type { CardDatabase } from '../cards/card-db'
import { CardFace } from './CardFace'
import { DuelCardTile } from '../duel/ui/DuelCardTile'
import type { CardInstance } from '../duel/state/types'

const SCRAP_TUNER = 63977008 // 废品同调士（3 星调整）
const JUNK_WARRIOR = 60800381 // 废品战士（5 星同调）
const HAND = [14558127, 55144522, 24094653] // 灰流丽 / 强欲之壶 / 融合

function fieldCard(code: number, seq: number, level: number, atk: number, def: number): CardInstance {
  return {
    key: `preview-${code}`,
    code, controller: 0, location: 0x04, sequence: seq, position: 0x1, overlaySequence: 0,
    owner: 0, faceUp: true, attack: atk, defense: def, baseAttack: atk, baseDefense: def,
    level, rank: 0, linkRating: 0, linkMarker: 0, attribute: 0, race: 0, type: 0,
    lscale: 0, rscale: 0, counters: null, overlayCards: null, overlayCount: 0,
    isPublic: true, isHidden: false,
  } as CardInstance
}

export function DuelPreview(props: { db: CardDatabase | null }) {
  const { db } = props
  const field: (CardInstance | null)[] = [null, null, null, null, null]
  field[0] = fieldCard(SCRAP_TUNER, 0, 3, 1300, 500)
  field[2] = fieldCard(JUNK_WARRIOR, 2, 5, 2300, 1300)
  return (
    <div className="home-preview" aria-hidden="true">
      <div className="hp-head">
        <span className="hp-turn">我方回合 · 第 3 回合</span>
        <span className="hp-phase">主要阶段 1</span>
        <span className="hp-lp">LP 6400</span>
      </div>
      <div className="hp-row">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={`o${i}`} className="hp-cell">
            {i === 1 || i === 3 ? <span className="hp-back" /> : null}
          </div>
        ))}
      </div>
      <div className="hp-row">
        {field.map((inst, i) => (
          <div key={`m${i}`} className="hp-cell">
            {inst && db ? (
              <div className="hp-card">
                <DuelCardTile db={db} instance={inst} showStats onTap={() => undefined} onLongPress={() => undefined} />
              </div>
            ) : null}
          </div>
        ))}
      </div>
      <div className="hp-hand">
        {HAND.map((code) => (
          <div key={code} className="hp-hcard">
            {db ? <CardFace db={db} code={code} /> : <span className="hp-hblank" />}
          </div>
        ))}
        <span className="hp-hand-note">手牌 3</span>
      </div>
    </div>
  )
}
