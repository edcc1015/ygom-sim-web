import { useEffect } from 'react'
import { useAppStore } from '../app/app-store'
import { navigate } from '../app/router'
import { useDecksStore } from '../decks/deck-store'
import { toast } from '../components/Toast'
import { Icon } from '../components/Icon'
import { DuelPreview } from '../components/DuelPreview'

export function HomePage() {
  const version = useAppStore((s) => s.version)
  const db = useAppStore((s) => s.db)
  const decks = useDecksStore((s) => s.decks)
  const decksLoaded = useDecksStore((s) => s.loaded)
  const recentIds = useDecksStore((s) => s.recentIds)
  const loadDecks = useDecksStore((s) => s.load)
  const markRecent = useDecksStore((s) => s.markRecent)
  const importPresets = useDecksStore((s) => s.importPresets)

  useEffect(() => {
    void loadDecks()
  }, [loadDecks])

  const recent = recentIds.map((id) => decks.find((d) => d.id === id)).filter(Boolean).slice(0, 3)

  return (
    <div className="page page-home">
      <div className="page-body">
        {/* 横屏时左右分栏；竖屏下包装层 display: contents，布局与原单列完全一致 */}
        <div className="home-cols">
          <div className="home-left">
            <div className="home-hero">
              <h1>卡组展开训练模拟器</h1>
              <p>真实 OCGCore 规则引擎 · 全卡池 · 单人展开、手坑应对与回退重放</p>
            </div>

            <DuelPreview db={db} />
          </div>

          <div className="home-right">
        <div className="home-actions">
          <button className="btn primary lg block home-start" onClick={() => navigate('/practice')}>
            <Icon name="play" size={18} />
            开始练习
          </button>
          <button className="home-link" onClick={() => navigate('/decks')}>
            <Icon name="layers" size={18} />
            <span className="home-link-text">
              <span className="t">卡组管理</span>
              <span className="d">构筑、导入导出 YDK、合法性检查</span>
            </span>
            <Icon name="chevron-right" size={16} className="home-link-arrow" />
          </button>
          <button className="home-link" onClick={() => navigate('/records')}>
            <Icon name="history" size={18} />
            <span className="home-link-text">
              <span className="t">练习记录</span>
              <span className="d">查看操作记录并复现对局</span>
            </span>
            <Icon name="chevron-right" size={16} className="home-link-arrow" />
          </button>
          <button className="home-link" onClick={() => navigate('/settings')}>
            <Icon name="sliders" size={18} />
            <span className="home-link-text">
              <span className="t">设置与数据</span>
              <span className="d">离线缓存、备份恢复、资源版本</span>
            </span>
            <Icon name="chevron-right" size={16} className="home-link-arrow" />
          </button>
        </div>

        <div className="section-title">最近编辑的卡组</div>
        {!decksLoaded ? (
          <div className="card-box"><span className="muted small">正在读取本地卡组…</span></div>
        ) : recent.length === 0 ? (
          <div className="card-box col">
            <div className="muted small">还没有卡组。可以一键导入内置示例卡组，或前往卡组管理新建。</div>
            <div className="btn-row">
              <button
                className="btn sm primary"
                onClick={async () => {
                  try {
                    const created = await importPresets()
                    toast(`已导入 ${created.length} 个示例卡组`)
                  } catch (e) {
                    toast(e instanceof Error ? e.message : '导入失败', true)
                  }
                }}
              >导入示例卡组</button>
              <button className="btn sm" onClick={() => navigate('/decks')}>新建卡组</button>
            </div>
          </div>
        ) : (
          <div className="list">
            {recent.map((d) => d && (
              <button key={d.id} className="list-row" onClick={() => { void markRecent(d.id); navigate(`/decks/${d.id}`) }}>
                <div className="grow">
                  <div className="title">{d.name}</div>
                  <div className="meta">主卡组 {d.main.length} · 额外 {d.extra.length} · 副卡组 {d.side.length}</div>
                </div>
                <Icon name="chevron-right" size={16} className="home-link-arrow" />
              </button>
            ))}
          </div>
        )}

        {version && (
          <>
            <div className="section-title">引擎与数据</div>
            <div className="card-box">
              <div className="stat-grid">
                <div className="stat"><div className="v">{version.counts.cards.toLocaleString()}</div><div className="k">数据库卡牌</div></div>
                <div className="stat"><div className="v">{version.counts.scripts.toLocaleString()}</div><div className="k">效果脚本</div></div>
                <div className="stat"><div className="v">{version.counts.zhCards.toLocaleString()}</div><div className="k">中文文本覆盖</div></div>
              </div>
              <div className="kv" style={{ marginTop: 8 }}><span className="k">决斗引擎</span><span className="v">OCGCore {version.engine.version}（ocgcore-wasm）</span></div>
              <div className="kv"><span className="k">核心提交</span><span className="v mono">{version.engine.coreCommit.slice(0, 10)}</span></div>
              <div className="kv"><span className="k">数据版本</span><span className="v mono">{version.dataVersion}</span></div>
              <div className="tiny mute" style={{ marginTop: 8 }}>卡面与卡牌文本来自固定版本的开源数据（MyCard 社区图源、Project Ignis 脚本与数据库），不含官方游戏专有素材。</div>
            </div>
          </>
        )}
          </div>
        </div>
      </div>
    </div>
  )
}
