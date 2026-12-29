// 浏览器端决斗控制器单例：Worker 客户端 + 卡牌数据库。
import { useAppStore } from '../../app/app-store'
import { DuelController } from '../controller/duel-controller'
import { WorkerDuelClient } from '../worker/worker-client'

let controller: DuelController | null = null

export function getDuelController(): DuelController {
  if (controller) return controller
  const app = useAppStore.getState()
  if (!app.db) throw new Error('卡牌数据尚未加载完成')
  const base = import.meta.env.BASE_URL
  const client = new WorkerDuelClient({
    wasm: `${base}wasm/ocgcore.sync.wasm`,
    cards: `${base}data/cards.engine.bin`,
    scripts: `${base}data/scripts.pack.gz`,
  })
  controller = new DuelController({
    client,
    db: app.db,
    dataVersion: app.version?.dataVersion ?? 'unknown',
    engineVersion: app.version?.engine.version ?? '11.0',
  })
  return controller
}

/** 仅供测试/特殊场景重置单例 */
export function resetDuelControllerForTests() {
  controller?.client.dispose()
  controller = null
}
