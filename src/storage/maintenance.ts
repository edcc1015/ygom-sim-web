// 本地数据维护：清除全部保存的数据（卡组、练习记录、设置、元数据）。
import { openAppDb } from './idb'
import { STORE_NAMES } from './idb'

export async function clearAllData(): Promise<void> {
  const db = await openAppDb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(Object.values(STORE_NAMES), 'readwrite')
    for (const name of Object.values(STORE_NAMES)) tx.objectStore(name).clear()
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('清除本地数据失败'))
    tx.onabort = () => reject(tx.error ?? new Error('清除本地数据被中止'))
  })
}
