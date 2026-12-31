import { Icon } from '../components/Icon'
import { useEffect, useMemo, useState } from 'react'
import { useAppStore } from '../app/app-store'
import { navigate } from '../app/router'
import { useDecksStore } from '../decks/deck-store'
import { defaultPracticeConfig, validatePracticeConfig, type OpponentMode, type PracticeConfig, type TimingMode } from '../duel/controller/practice-config'
import { getDuelController } from '../duel/ui/duel-client'
import { useDuelStore } from '../duel/state/store'
import { CardPickerSheet } from '../components/CardPickerSheet'
import { Stepper, Switch } from '../components/Stepper'
import { toast } from '../components/Toast'
import { SETTING_KEYS, settingsRepo } from '../storage'
import { randomSeedString } from '../duel/engine/seed'

interface Draft {
  ownDeckId: string
  oppDeckId: string // 'mirror' 或卡组 id
  seat: 0 | 1
  handSize: number
  ownLp: number
  oppLp: number
  seedInput: string
  opponentMode: OpponentMode
  customOwn: number[]
  customOpp: number[]
  revealOpponentHand: boolean
  revealDecks: boolean
  fastMode: boolean
  animations: boolean
  firstTurnDraw: boolean
  timingMode: TimingMode
  lflistId: string
}

const TIMING_INFO: Record<TimingMode, { title: string; desc: string }> = {
  auto: { title: 'AUTO', desc: '仅在存在可发动的效果（或强制连锁）时于连锁时点停下询问。' },
  on: { title: 'ON', desc: '每个连锁时点都停下确认，即使当前没有可发动的效果（类似 MD 时点全开）。' },
  off: { title: 'OFF', desc: '自动跳过所有非强制的连锁时点，不询问速攻/诱发响应（强制连锁不受影响）。' },
}

const HANDTRAP_QUICK = [
  { code: 14558127, name: '灰流丽' },
  { code: 97268402, name: '效果遮蒙者' },
  { code: 24508238, name: 'D.D.乌鸦' },
  { code: 10045474, name: '无限泡影' },
]

const MODE_INFO: Record<OpponentMode, { title: string; desc: string }> = {
  passive: { title: '被动对手', desc: '对方回合自动放弃可放弃的操作并结束回合，仅在引擎强制时按合法规则处理。' },
  manual: { title: '双边手动', desc: '你同时控制双方，适合练习连锁、手坑时点与固定局面。' },
  handtrap: { title: '手坑干扰', desc: '为对方配置起手手坑，由你在合法时点手动发动干扰，练习被干扰后的展开路线。' },
}

export function PracticeSetupPage() {
  const db = useAppStore((s) => s.db)!
  const lflists = useAppStore((s) => s.lflists)
  const settings = useAppStore((s) => s.settings)
  const decks = useDecksStore((s) => s.decks)
  const recentIds = useDecksStore((s) => s.recentIds)
  const loadDecks = useDecksStore((s) => s.load)
  const markRecent = useDecksStore((s) => s.markRecent)
  const initProgress = useDuelStore((s) => s.initProgress)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [picker, setPicker] = useState<null | 'own' | 'opp'>(null)
  const [starting, setStarting] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)

  useEffect(() => {
    void loadDecks()
  }, [loadDecks])

  // 初始化草稿：读取上次练习配置 + 应用默认设置
  useEffect(() => {
    if (draft || !decks.length) return
    let cancelled = false
    void (async () => {
      let saved: Partial<PracticeConfig> | null = null
      try {
        saved = await settingsRepo.getSetting<Partial<PracticeConfig> | null>(SETTING_KEYS.lastPracticeConfig, null)
      } catch { saved = null }
      if (cancelled) return
      const base = defaultPracticeConfig()
      // 优先使用最近编辑/打开的卡组（从卡组编辑器「以此卡组开始练习」跳转而来时即为该卡组）
      const recentOwn = recentIds.find((id) => decks.some((d) => d.id === id))
      const ownId = recentOwn ?? decks.find((d) => d.name === saved?.deckName0)?.id ?? decks[0].id
      let oppName = saved?.deckName1
      if (oppName === saved?.deckName0) oppName = undefined
      const oppId = oppName ? (decks.find((d) => d.name === oppName)?.id ?? 'mirror') : 'mirror'
      const seat: 0 | 1 = saved?.seat === 1 ? 1 : 0
      setDraft({
        ownDeckId: ownId,
        oppDeckId: oppId,
        seat,
        handSize: typeof saved?.handSize === 'number' ? saved.handSize : 5,
        ownLp: seat === 0 ? (saved?.lp?.[0] ?? 8000) : (saved?.lp?.[1] ?? 8000),
        oppLp: seat === 0 ? (saved?.lp?.[1] ?? 8000) : (saved?.lp?.[0] ?? 8000),
        seedInput: saved?.seedInput || randomSeedString(),
        opponentMode: saved?.opponentMode ?? 'passive',
        customOwn: Array.isArray(saved?.customHand0 || saved?.customHand1) ? (seat === 0 ? (saved?.customHand0 ?? []) : (saved?.customHand1 ?? [])) : [],
        customOpp: seat === 0 ? (saved?.customHand1 ?? []) : (saved?.customHand0 ?? []),
        revealOpponentHand: saved?.revealOpponentHand ?? settings.revealOpponentHand,
        revealDecks: saved?.revealDecks ?? settings.revealDecks,
        fastMode: saved?.fastMode ?? settings.fastMode,
        animations: saved?.animations ?? settings.animations,
        firstTurnDraw: saved?.firstTurnDraw ?? false,
        timingMode: saved?.timingMode ?? settings.timingMode ?? 'auto',
        lflistId: saved?.lflistId ?? (lflists[0]?.id ?? ''),
      })
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decks.length, settings])

  const update = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d))

  const ownDeck = decks.find((d) => d.id === draft?.ownDeckId)
  const oppDeck = draft?.oppDeckId === 'mirror' ? ownDeck : decks.find((d) => d.id === draft?.oppDeckId)

  const buildConfig = (d: Draft): PracticeConfig => {
    const own = decks.find((x) => x.id === d.ownDeckId) ?? decks[0]
    const opp = d.oppDeckId === 'mirror' ? own : (decks.find((x) => x.id === d.oppDeckId) ?? own)
    const ownDeckData = { name: own.name, main: [...own.main], extra: [...own.extra] }
    const oppDeckData = { name: opp.name, main: [...opp.main], extra: [...opp.extra] }
    const handSize = d.handSize
    return {
      seat: d.seat,
      deck0: d.seat === 0 ? ownDeckData : oppDeckData,
      deck1: d.seat === 0 ? oppDeckData : ownDeckData,
      deckName0: own.name,
      deckName1: opp.name,
      handSize,
      lp: d.seat === 0 ? [d.ownLp, d.oppLp] : [d.oppLp, d.ownLp],
      seedInput: d.seedInput.trim() || randomSeedString(),
      customHand0: (d.seat === 0 ? d.customOwn : d.customOpp).slice(0, handSize),
      customHand1: (d.seat === 0 ? d.customOpp : d.customOwn).slice(0, handSize),
      opponentMode: d.opponentMode,
      revealOpponentHand: d.revealOpponentHand,
      revealDecks: d.revealDecks,
      fastMode: d.fastMode,
      animations: d.animations,
      firstTurnDraw: d.firstTurnDraw,
      timingMode: d.timingMode,
      lflistId: d.lflistId || null,
    }
  }

  const previewErrors = useMemo(() => (draft ? validatePracticeConfig(buildConfig(draft)) : []), [draft, decks])

  if (!draft) {
    return (
      <div className="page page-practice">
        <div className="page-header"><button className="btn ghost icon" onClick={() => navigate('/')}><Icon name="chevron-left" size={18} /></button><h1>练习设置</h1></div>
        <div className="empty"><div>正在准备卡组列表…</div></div>
      </div>
    )
  }

  const setMode = (mode: OpponentMode) => {
    const patch: Partial<Draft> = { opponentMode: mode }
    if (mode === 'handtrap' && draft.customOpp.length === 0) {
      patch.customOpp = [14558127, 14558127, 97268402].filter((c) => db.has(c)).slice(0, draft.handSize)
    }
    if (mode === 'manual') patch.revealOpponentHand = true
    update(patch)
  }

  const start = async () => {
    const cfg = buildConfig(draft)
    const errs = validatePracticeConfig(cfg)
    if (errs.length) {
      toast(errs[0], true)
      return
    }
    setStarting(true)
    try {
      const ctrl = getDuelController()
      await ctrl.start(cfg)
      void settingsRepo.setSetting(SETTING_KEYS.lastPracticeConfig, cfg).catch(() => undefined)
      void markRecent(draft.ownDeckId)
      navigate('/duel')
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), true)
    } finally {
      setStarting(false)
    }
  }

  const addCustom = (which: 'own' | 'opp', code: number) => {
    if (which === 'own') {
      if (draft.customOwn.length >= draft.handSize) { toast('自定义起手已达到初始手牌张数', true); return }
      update({ customOwn: [...draft.customOwn, code] })
    } else {
      if (draft.customOpp.length >= draft.handSize) { toast('自定义起手已达到初始手牌张数', true); return }
      update({ customOpp: [...draft.customOpp, code] })
    }
  }

  const renderCustom = (which: 'own' | 'opp') => {
    const list = which === 'own' ? draft.customOwn : draft.customOpp
    const other = which === 'own' ? draft.customOpp : draft.customOwn
    const setList = (v: number[]) => (which === 'own' ? update({ customOwn: v }) : update({ customOpp: v }))
    return (
      <div className="card-box">
        <div className="row between" style={{ marginBottom: 6 }}>
          <b style={{ fontSize: 13.5 }}>{which === 'own' ? '己方自定义起手' : (draft.opponentMode === 'handtrap' ? '对方起手（手坑）' : '对方自定义起手')}</b>
          <span className="tiny muted">已指定 {list.length} / {draft.handSize}，其余 {Math.max(0, draft.handSize - list.length)} 张随机抽取</span>
        </div>
        <div className="chips">
          {list.map((code, i) => (
            <button key={`${code}-${i}`} className="chip chip-btn active" onClick={() => setList(list.filter((_, j) => j !== i))} title="点击移除">
              {db.name(code)} <Icon name="x" size={12} />
            </button>
          ))}
          {list.length === 0 && <span className="tiny mute">未指定：全部 {draft.handSize} 张随机抽取</span>}
        </div>
        <div className="btn-row" style={{ marginTop: 8 }}>
          <button className="btn sm" disabled={list.length >= draft.handSize} onClick={() => setPicker(which)}><Icon name="plus" size={16} />选择卡牌</button>
          {list.length > 0 && <button className="btn sm ghost" onClick={() => setList([])}>清空</button>}
        </div>
        {which === 'opp' && draft.opponentMode === 'handtrap' && (
          <div style={{ marginTop: 8 }}>
            <div className="tiny muted" style={{ marginBottom: 4 }}>快速添加常见手坑：</div>
            <div className="chips">
              {HANDTRAP_QUICK.filter((h) => db.has(h.code)).map((h) => (
                <button key={h.code} className="chip chip-btn" onClick={() => addCustom('opp', h.code)}><Icon name="plus" size={14} />{h.name}</button>
              ))}
            </div>
          </div>
        )}
        {which === 'own' && other.length === 0 && draft.opponentMode !== 'handtrap' && null}
      </div>
    )
  }

  return (
    <div className="page page-practice">
      <div className="page-header">
        <button className="btn ghost icon" aria-label="返回" onClick={() => navigate('/')}><Icon name="chevron-left" size={18} /></button>
        <h1>练习设置</h1>
      </div>
      <div className="page-body">
        {/* 每个分节包一层 .setup-section：竖屏 display: contents 保持原单列；宽屏横屏下参与两栏网格 */}
        <div className="setup-section setup-decks">
        <div className="section-title">卡组</div>
        <div className="card-box col">
          <div className="field">
            <label>己方卡组</label>
            <select className="select" value={draft.ownDeckId} onChange={(e) => update({ ownDeckId: e.target.value })}>
              {decks.map((d) => <option key={d.id} value={d.id}>{d.name}（主 {d.main.length} / 额外 {d.extra.length}）</option>)}
            </select>
            {ownDeck && <div className="tiny mute">主卡组 {ownDeck.main.length} 张，额外卡组 {ownDeck.extra.length} 张{draft.opponentMode === 'handtrap' && draft.oppDeckId === 'mirror' ? '；对方卡组默认与己方相同（镜像）' : ''}</div>}
          </div>
          <div className="field">
            <label>对方卡组</label>
            <select className="select" value={draft.oppDeckId} onChange={(e) => update({ oppDeckId: e.target.value })}>
              <option value="mirror">与己方相同（镜像）</option>
              {decks.map((d) => <option key={d.id} value={d.id}>{d.name}（主 {d.main.length} / 额外 {d.extra.length}）</option>)}
            </select>
          </div>
          <div className="tiny mute">提示：卡组构筑与合法性检查请前往 <a href="#/decks">卡组管理</a>。</div>
        </div>
        </div>

        <div className="setup-section setup-cond">
        <div className="section-title">对局条件</div>
        <div className="card-box col">
          <div className="field">
            <label>先攻 / 后攻</label>
            <div className="seg">
              <button className={draft.seat === 0 ? 'active' : ''} onClick={() => update({ seat: 0 })}>先攻（第 1 回合）</button>
              <button className={draft.seat === 1 ? 'active' : ''} onClick={() => update({ seat: 1 })}>后攻（第 2 回合先行动）</button>
            </div>
          </div>
          <div className="row between">
            <div><div style={{ fontWeight: 500 }}>初始手牌张数</div><div className="tiny muted">双方起手各抽取的卡牌数</div></div>
            <Stepper value={draft.handSize} min={1} max={15} onChange={(v) => update({ handSize: v })} suffix=" 张" />
          </div>
          <div className="form-grid">
            <div className="field"><label>己方生命值</label><input className="input" type="number" inputMode="numeric" min={1} max={999999} value={draft.ownLp} onChange={(e) => update({ ownLp: Math.max(1, Math.min(999999, Number(e.target.value) || 8000)) })} /></div>
            <div className="field"><label>对方生命值</label><input className="input" type="number" inputMode="numeric" min={1} max={999999} value={draft.oppLp} onChange={(e) => update({ oppLp: Math.max(1, Math.min(999999, Number(e.target.value) || 8000)) })} /></div>
          </div>
          <div className="field">
            <label>随机种子</label>
            <div className="row">
              <input className="input grow" value={draft.seedInput} onChange={(e) => update({ seedInput: e.target.value })} placeholder="任意文字或数字" />
              <button className="btn" onClick={() => update({ seedInput: randomSeedString() })}>随机</button>
            </div>
            <div className="tiny mute">相同卡组与种子会得到完全相同的洗牌与起手（含引擎内的随机效果），可用于复盘与回退。</div>
          </div>
        </div>
        </div>

        <div className="setup-section setup-mode">
        <div className="section-title">对手控制模式</div>
        <div className="card-box col">
          <div className="seg">
            {(Object.keys(MODE_INFO) as OpponentMode[]).map((m) => (
              <button key={m} className={draft.opponentMode === m ? 'active' : ''} onClick={() => setMode(m)}>{MODE_INFO[m].title}</button>
            ))}
          </div>
          <div className="small muted">{MODE_INFO[draft.opponentMode].desc}</div>
          <div className="field">
            <label>时点提示（AUTO / ON / OFF）</label>
            <div className="seg" role="group" aria-label="时点提示模式">
              {(['auto', 'on', 'off'] as TimingMode[]).map((m) => (
                <button key={m} type="button" className={draft.timingMode === m ? 'active' : ''} onClick={() => update({ timingMode: m })}>时点 {TIMING_INFO[m].title}</button>
              ))}
            </div>
            <div className="tiny muted">{TIMING_INFO[draft.timingMode].desc} 决斗中可随时在顶部栏切换。</div>
          </div>
          <div className="toggle-row">
            <div><div>展示对方手牌</div><div className="desc">关闭时对方抽卡与手牌信息在日志和手牌区隐藏</div></div>
            <Switch checked={draft.revealOpponentHand} onChange={(v) => update({ revealOpponentHand: v })} label="展示对方手牌" />
          </div>
        </div>
        </div>

        <div className="setup-section setup-hand">
        <div className="section-title">起手配置</div>
        <div className="setup-hand-cols">
          {renderCustom('own')}
          {renderCustom('opp')}
        </div>
        </div>

        <div className="setup-section setup-ui">
        <div className="section-title">界面与处理</div>
        <div className="card-box">
          <div className="toggle-row">
            <div><div>快速处理模式</div><div className="desc">跳过自动对手的停顿，立即推进</div></div>
            <Switch checked={draft.fastMode} onChange={(v) => update({ fastMode: v })} label="快速处理模式" />
          </div>
          <div className="toggle-row">
            <div><div>界面动画</div><div className="desc">关闭后弹层与状态变化不播放过渡</div></div>
            <Switch checked={draft.animations} onChange={(v) => update({ animations: v })} label="界面动画" />
          </div>
          <div className="toggle-row">
            <div><div>显示卡组剩余顺序</div><div className="desc">可在卡组查看器中按顺序查看剩余卡牌（训练辅助）</div></div>
            <Switch checked={draft.revealDecks} onChange={(v) => update({ revealDecks: v })} label="显示卡组剩余顺序" />
          </div>
          <button className="btn sm ghost" onClick={() => setShowAdvanced((v) => !v)}>{showAdvanced ? '收起高级选项 ▴' : '高级选项 ▾'}</button>
          {showAdvanced && (
            <div className="col" style={{ marginTop: 8 }}>
              <div className="toggle-row">
                <div><div>第一回合玩家抽卡</div><div className="desc">默认按大师规则：先攻第一回合不抽卡</div></div>
                <Switch checked={draft.firstTurnDraw} onChange={(v) => update({ firstTurnDraw: v })} label="第一回合玩家抽卡" />
              </div>
              <div className="field">
                <label>参考禁限卡表（仅记录在配置中）</label>
                <select className="select" value={draft.lflistId} onChange={(e) => update({ lflistId: e.target.value })}>
                  <option value="">不指定</option>
                  {lflists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </div>
            </div>
          )}
        </div>
        </div>
        <div className="setup-spacer" style={{ height: 10 }} />
      </div>

      <div className="page-footer">
        <div className="grow tiny muted">
          {starting
            ? (initProgress ? `${initProgress.label} ${Math.round(initProgress.ratio * 100)}%` : '正在启动决斗引擎…')
            : previewErrors.length ? previewErrors[0] : '将使用真实 OCGCore 引擎运行本场对局'}
        </div>
        <button className="btn primary lg" disabled={starting || previewErrors.length > 0} onClick={() => { void start() }}>
          {starting ? '启动中…' : '开始练习'}
        </button>
      </div>

      <CardPickerSheet
        open={picker !== null}
        title={picker === 'own' ? '选择己方起手卡牌' : '选择对方起手卡牌'}
        onClose={() => setPicker(null)}
        picked={picker === 'own' ? draft.customOwn : draft.customOpp}
        onPick={(code) => { if (picker) addCustom(picker, code) }}
        hint="可重复点击同一张卡追加；达到初始手牌张数后自动停止添加。"
      />
    </div>
  )
}
