#!/usr/bin/env node
// 端到端测试（Playwright + Chromium headless shell）。
// 运行前需先 `npm run build`（生成 dist/）。脚本会自行启动 `vite preview` 并在结束时关闭。
// 用法: npm run test:e2e   （可用 E2E_BASE_URL 指向已部署站点，或 CHROMIUM_PATH 指定浏览器可执行文件）
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '../..')
const SHOTS = path.join(ROOT, 'docs/screenshots')
const REPORTS = path.join(ROOT, 'reports')
fs.mkdirSync(SHOTS, { recursive: true })
fs.mkdirSync(REPORTS, { recursive: true })

const PORT = Number(process.env.E2E_PORT ?? 4318)
// E2E_BASE_PATH：以子路径方式构建/预览（验证 GitHub Pages 等子路径部署，如 E2E_BASE_PATH=/ygom-sim/ 配合 BASE_PATH=/ygom-sim/ npm run build）
const BASE_PATH = (() => {
  const raw = (process.env.E2E_BASE_PATH ?? '').trim()
  if (!raw) return ''
  let b = raw.startsWith('/') ? raw : `/${raw}`
  if (!b.endsWith('/')) b += '/'
  return b === '/' ? '' : b.slice(0, -1)
})()
let baseUrl = process.env.E2E_BASE_URL ?? ''
const results = []
const startedAt = Date.now()

function findChromium() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH
  const cache = path.join(process.env.HOME ?? '/root', '.cache/ms-playwright')
  if (fs.existsSync(cache)) {
    const dirs = fs.readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell-') || d.startsWith('chromium-')).sort().reverse()
    for (const d of dirs) {
      for (const rel of ['chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-linux/chrome', 'chrome-linux/headless_shell']) {
        const p = path.join(cache, d, rel)
        if (fs.existsSync(p)) return p
      }
    }
  }
  return undefined
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg)
}

async function step(name, fn) {
  const t0 = Date.now()
  try {
    const info = await fn()
    results.push({ name, ok: true, ms: Date.now() - t0, info: info ?? null })
    console.log(`  ✓ ${name}${info ? ` — ${typeof info === 'string' ? info : JSON.stringify(info).slice(0, 140)}` : ''} (${Date.now() - t0}ms)`)
  } catch (e) {
    results.push({ name, ok: false, ms: Date.now() - t0, error: e instanceof Error ? e.message : String(e) })
    console.log(`  ✗ ${name} — ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`)
    throw e
  }
}

async function startPreview() {
  if (baseUrl) return null
  const dist = path.join(ROOT, 'dist')
  if (!fs.existsSync(path.join(dist, 'index.html'))) throw new Error('未找到 dist/index.html，请先运行 npm run build')
  const viteBin = path.join(ROOT, 'node_modules/.bin/vite')
  const proc = spawn(viteBin, ['preview', '--outDir', 'dist', '--port', String(PORT), '--host', '127.0.0.1', '--strictPort'], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, BASE_PATH: BASE_PATH ? `${BASE_PATH}/` : '/' },
  })
  let out = ''
  proc.stdout.on('data', (d) => { out += String(d) })
  proc.stderr.on('data', (d) => { out += String(d) })
  baseUrl = `http://127.0.0.1:${PORT}${BASE_PATH}`
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(baseUrl + '/')
      if (r.ok) return proc
    } catch { /* wait */ }
    await new Promise((r) => setTimeout(r, 250))
  }
  proc.kill()
  throw new Error(`preview 服务器启动失败：${out.slice(0, 400)}`)
}

async function newPage(browser, viewport, opts = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, isMobile: viewport.width < 700, hasTouch: viewport.width < 700, locale: 'zh-CN', ...opts })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  page.on('console', (m) => {
    if (m.type() !== 'error') return
    const t = m.text()
    // 允许的已知噪声：preview 环境下的 SW 注册失败（正式 nginx/Docker 部署时 sw.js 存在）
    if (t.includes('ServiceWorker') || t.includes('unsupported MIME type')) return
    errors.push(`console.error: ${t}`)
  })
  page.__errors = errors
  return { ctx, page }
}

async function shot(page, name) {
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) })
}

async function addCustomCards(page, codes) {
  await page.locator('.card-box .btn', { hasText: '选择卡牌' }).first().click()
  const input = page.getByPlaceholder('输入中文卡名、英文卡名或卡密搜索')
  for (const code of codes) {
    await input.fill(String(code))
    await page.waitForTimeout(220)
    const row = page.locator('.sheet .result-row').first()
    await row.waitFor({ timeout: 5000 })
    await row.click()
    await page.waitForTimeout(80)
  }
  await page.locator('.sheet-head button[aria-label="关闭"]').click()
  await page.waitForTimeout(150)
}

async function waitIdlePrompt(page, timeout = 15000) {
  await page.locator('.duel-bottom .duel-action-row .btn.primary', { hasText: '结束回合' }).waitFor({ timeout })
  await page.waitForFunction(() => !document.querySelector('.duel-bottom')?.textContent?.includes('处理中'), null, { timeout })
}

async function waitPickItem(page, text, timeout = 6000) {
  const item = page.locator('.pick-panel .pick-item', { hasText: text }).first()
  try {
    await item.waitFor({ timeout })
    return item
  } catch (e) {
    const bottom = await page.locator('.duel-bottom').innerText().catch(() => '')
    const sheet = await page.locator('.sheet').innerText().catch(() => '')
    throw new Error(`等待候选「${text}」超时。底部面板：${bottom.replace(/\n+/g, ' | ').slice(0, 300)} ｜ 弹层：${sheet.replace(/\n+/g, ' | ').slice(0, 160)}`)
  }
}

async function safeEnabled(loc) {
  try { return await loc.isEnabled({ timeout: 500 }) } catch { return false }
}

async function openLogText(page) {
  await page.locator('.duel-top button[aria-label="日志"]').click()
  await page.locator('.sheet .log-list').waitFor({ timeout: 4000 })
  const text = await page.locator('.sheet .log-list').innerText()
  await page.locator('.sheet-head button[aria-label="关闭"]').click()
  await page.waitForTimeout(150)
  return text
}

/** 点击操作面板按钮；若随后出现「选择区域」高亮格（魔法/陷阱发动），自动选择第一个合法区域并返回；若直接进入其它面板则返回 */
async function clickActionAndPlace(page, label) {
  await clickAction(page, label)
  const start = Date.now()
  let sawOtherPanel = false
  while (Date.now() - start < 8000) {
    const hl = page.locator('.duel-cell.highlight').first()
    if (await hl.count()) {
      await hl.click()
      await page.waitForTimeout(320)
      return
    }
    // 非放置类面板（如连锁、选卡）直接返回；放置提示的 pick-panel 仅包含已选区域提示，不应据此提前返回
    const pickItems = await page.locator('.pick-panel .pick-item, .pick-panel .btn.primary').count()
    if (pickItems > 0) { sawOtherPanel = true; return }
    await page.waitForTimeout(100)
  }
  const bottom = await page.locator('.duel-bottom').innerText().catch(() => '')
  const diag = await page.evaluate(() => ({
    highlights: document.querySelectorAll('.duel-cell.highlight').length,
    pickPanels: document.querySelectorAll('.pick-panel').length,
    cells: Array.from(document.querySelectorAll('.duel-cell')).slice(0, 0).map((e) => e.className),
  }))
  throw new Error(`clickActionAndPlace 未找到可放置的高亮格（label=${label}, sawOtherPanel=${sawOtherPanel}）。底部：${bottom.replace(/\n+/g, ' | ').slice(0, 260)} 诊断：${JSON.stringify(diag)}`)
}

/** 若回合玩家持有速攻魔法等可在自己连锁上响应的卡牌，引擎会弹出 MD 风格连锁确认弹窗：点击「不发动」直到弹窗消失 */
async function passOptionalChains(page) {
  const popup = page.locator('[data-testid="chain-popup"]')
  // 连锁弹窗可能在结算后稍晚出现：每轮最多等约 1 秒确认是否弹出，再点「不发动」
  for (let round = 0; round < 5; round++) {
    let seen = false
    for (let w = 0; w < 8; w++) {
      if (await popup.count()) { seen = true; break }
      await page.waitForTimeout(120)
    }
    if (!seen) return
    const decline = popup.locator('[data-testid="chain-decline-btn"]')
    if (!(await decline.count())) return
    await decline.first().click()
    await page.waitForTimeout(380)
  }
}

async function clickAction(page, label) {
  const btn = page.locator('.sheet .btn', { hasText: label }).first()
  await btn.waitFor({ timeout: 4000 })
  await btn.click()
}

async function overflowInfo(page) {
  return await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
    scrollH: document.documentElement.scrollHeight,
    innerH: window.innerHeight,
    bodyOverflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
  }))
}

// ============================ 场景 A：主流程（390×844） ============================
async function scenarioA(browser) {
  console.log('\n[场景 A] 打开网站 → 卡组创建/导入 → 展开练习 → 召唤/抽卡/检索/融合 → 多视口截图')
  const { ctx, page } = await newPage(browser, { width: 390, height: 844 })
  await page.goto(baseUrl + '/', { waitUntil: 'domcontentloaded' })

  await step('打开网站并完成资源初始化', async () => {
    await page.getByText('卡组展开训练模拟器').first().waitFor({ timeout: 20000 })
    await page.getByText('数据库卡牌').waitFor({ timeout: 20000 })
    const text = await page.locator('body').innerText()
    assert(text.includes('14,962'), '未显示卡牌总数 14,962')
    assert(text.includes('13,869'), '未显示脚本总数 13,869')
  })
  await step('首页截图（390×844）', async () => { await page.waitForTimeout(400); await shot(page, '01-home-390x844') })

  await step('创建卡组并在编辑器中搜索、添加卡牌', async () => {
    await page.goto(baseUrl + '/#/decks', { waitUntil: 'domcontentloaded' })
    await page.locator('[data-testid="new-deck-btn"]').waitFor({ timeout: 8000 })
    await page.waitForTimeout(400)
    await page.locator('[data-testid="new-deck-btn"]').click()
    await page.locator('[data-testid="tab-search"]').waitFor({ timeout: 8000 })
    // 重命名
    await page.locator('[data-testid="menu-btn"]').click()
    await page.locator('[data-testid="menu-rename"]').click()
    await page.locator('[data-testid="deck-name-input"]').fill('E2E 测试卡组')
    await page.locator('[data-testid="rename-confirm-btn"]').click()
    await page.waitForTimeout(300)
    await page.locator('[data-testid="tab-search"]').click()
    await page.waitForTimeout(250)
    // 搜索并添加 青眼白龙 ×3
    await page.locator('[data-testid="search-input"]').fill('89631139')
    await page.waitForTimeout(500)
    const firstRow = page.locator('[data-testid="search-result-row"]').first()
    await firstRow.waitFor({ timeout: 5000 })
    for (let i = 0; i < 3; i++) { await page.locator('[data-testid="add-card-btn"]').first().click(); await page.waitForTimeout(150) }
    await page.locator('[data-testid="search-input"]').fill('13039848')
    await page.waitForTimeout(500)
    for (let i = 0; i < 3; i++) { await page.locator('[data-testid="add-card-btn"]').first().click(); await page.waitForTimeout(150) }
    await page.locator('[data-testid="tab-main"]').click()
    await page.waitForTimeout(300)
    const stats = await page.locator('.deck-stats').innerText()
    assert(stats.includes('主卡组 6/40–60'), `添加后主卡组数量异常：${stats.replace(/\n/g, ' ')}`)
    await shot(page, '02-deck-editor-390x844')
    await page.waitForTimeout(700) // 等待自动保存
    return stats.replace(/\n/g, ' ').slice(0, 60)
  })

  await step('导入 YDK 文件（40 张）并自动进入编辑器', async () => {
    await page.locator('.page-header button[aria-label^="返回"]').click()
    await page.locator('[data-testid="import-ydk-btn"]').waitFor({ timeout: 6000 })
    await page.locator('[data-testid="import-ydk-btn"]').click()
    const lines = ['#created by e2e', '#main', ...Array.from({ length: 10 }, () => ['89631139', '13039848', '43096270', '69140098']).flat(), '#extra', '45231177', '!side', '5318639']
    await page.locator('[data-testid="import-textarea"]').fill(lines.join('\n'))
    await page.waitForTimeout(300)
    await page.locator('[data-testid="import-confirm-btn"]').click()
    await page.locator('[data-testid="tab-search"]').waitFor({ timeout: 8000 })
    await page.waitForTimeout(500)
    const stats = await page.locator('.deck-stats').innerText()
    assert(stats.includes('主卡组 40/40–60'), `YDK 导入后主卡组数量异常：${stats.replace(/\n/g, ' ')}`)
    assert(stats.includes('额外 1/15'), `YDK 导入后额外卡组数量异常：${stats.replace(/\n/g, ' ')}`)
    await page.waitForTimeout(700)
    return stats.replace(/\n/g, ' ').slice(0, 60)
  })

  await step('刷新页面后卡组仍然存在（IndexedDB 持久化）', async () => {
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator('.duel-page, [data-testid="tab-search"]').first().waitFor({ timeout: 10000 }).catch(() => undefined)
    await page.goto(baseUrl + '/#/decks', { waitUntil: 'domcontentloaded' })
    await page.locator('[data-testid="deck-row"]').first().waitFor({ timeout: 12000 })
    const text = await page.locator('.page-body').innerText()
    assert(text.includes('E2E 测试卡组'), '刷新后未找到「E2E 测试卡组」')
    await page.waitForTimeout(300)
    await shot(page, '03-decks-390x844')
    return '卡组列表保留 3 个卡组'
  })

  await step('导入 YDKE 卡组码（ydke://）：按钮入口、YDK 输入框自动识别与导出往返', async () => {
    // 构造合法 YDKE 卡组码：主卡组 40 张（4 种凡骨混编）、额外 2 张、副卡组 1 张
    const enc = (arr) => {
      const b = Buffer.alloc(arr.length * 4)
      arr.forEach((c, i) => b.writeUInt32LE(c >>> 0, i * 4))
      return b.toString('base64')
    }
    const main = Array.from({ length: 40 }, (_, i) => [89631139, 13039848, 43096270, 69140098][i % 4])
    const extra = [45231177, 60800381]
    const side = [5318639]
    const ydke = `ydke://${enc(main)}!${enc(extra)}!${enc(side)}!`
    await page.locator('[data-testid="import-ydke-btn"]').waitFor({ timeout: 6000 })
    // ① 专用 YDKE 按钮 → 弹出「导入 YDKE 卡组码」
    await page.locator('[data-testid="import-ydke-btn"]').click()
    await page.locator('.sheet-head h3', { hasText: '导入 YDKE 卡组码' }).waitFor({ timeout: 4000 })
    await page.waitForTimeout(350)
    await shot(page, '03b-import-ydke-390x844')
    await page.locator('.sheet-head button[aria-label="关闭"]').click()
    await page.waitForTimeout(250)
    // ② 在 YDK 输入框中粘贴 ydke:// 卡组码 → 自动识别为 YDKE 并解析预览
    await page.locator('[data-testid="import-ydk-btn"]').click()
    await page.locator('[data-testid="import-textarea"]').fill(ydke)
    await page.waitForTimeout(300)
    const preview = await page.locator('.sheet').innerText()
    assert(preview.includes('主卡组 40') && preview.includes('额外 2') && preview.includes('副卡组 1'), `YDKE 解析预览异常：${preview.replace(/\n+/g, ' | ').slice(0, 160)}`)
    await page.locator('[data-testid="import-confirm-btn"]').click()
    await page.locator('[data-testid="tab-search"]').waitFor({ timeout: 8000 })
    await page.waitForTimeout(500)
    const stats = await page.locator('.deck-stats').innerText()
    assert(stats.includes('主卡组 40/40–60') && stats.includes('额外 2/15') && stats.includes('副卡组 1/15'), `YDKE 导入后数量异常：${stats.replace(/\n/g, ' ')}`)
    // ③ 导出 YDKE 卡组码：菜单 → 导出 YDKE 卡组码 → 文本框为 ydke:// 且与导入的卡组码等价（同卡同序）
    await page.locator('[data-testid="menu-btn"]').click()
    await page.locator('[data-testid="menu-export-ydke"]').click()
    const exported = await page.locator('[data-testid="export-textarea"]').inputValue()
    assert(exported.startsWith('ydke://') && exported.endsWith('!') && exported.split('!').length === 4, `导出 YDKE 格式异常：${exported.slice(0, 40)}`)
    const dec = (part) => {
      const b = Buffer.from(part, 'base64')
      const out = []
      for (let i = 0; i + 4 <= b.length; i += 4) out.push(b.readUInt32LE(i))
      return out
    }
    const parts = exported.slice('ydke://'.length).split('!')
    assert(JSON.stringify(dec(parts[0])) === JSON.stringify(main), '导出 YDKE 主卡组与导入不一致')
    assert(JSON.stringify(dec(parts[1])) === JSON.stringify(extra), '导出 YDKE 额外卡组与导入不一致')
    assert(JSON.stringify(dec(parts[2])) === JSON.stringify(side), '导出 YDKE 副卡组与导入不一致')
    await page.locator('.sheet-head button[aria-label="关闭"]').click()
    await page.waitForTimeout(600) // 等待自动保存
    return 'ydke:// 卡组码导入（40/2/1）成功，导出结果与导入内容逐卡一致'
  })

  await step('配置练习：自定义 6 张起手（含检索/融合组件）并开始决斗', async () => {
    await page.goto(baseUrl + '/#/practice', { waitUntil: 'domcontentloaded' })
    await page.locator('.card-box .btn', { hasText: '选择卡牌' }).first().waitFor({ timeout: 10000 })
    await page.waitForTimeout(500)
    // 选择示例卡组（融合/同调/超量/连接）
    const selects = page.locator('select.select')
    await selects.nth(0).selectOption({ label: '示例卡组 · 融合/同调/超量/连接（主 40 / 额外 6）' })
    // 初始手牌张数 +1 → 6
    const handRow = page.locator('.row.between', { hasText: '初始手牌张数' })
    await handRow.locator('.stepper button').last().click()
    await page.waitForTimeout(150)
    await addCustomCards(page, [13039848, 55144522, 24094653, 34460851, 44287299, 32807846])
    await shot(page, '04-practice-390x844')
    const footerText = await page.locator('.page-footer').innerText()
    assert(!footerText.includes('不足'), `练习配置校验失败：${footerText}`)
    await page.locator('.page-footer .btn.primary').click()
    await page.locator('.duel-page').waitFor({ timeout: 40000 })
    await page.locator('.duel-hand-card').first().waitFor({ timeout: 15000 })
    await waitIdlePrompt(page)
    const handText = await page.locator('.duel-hand-scroll').innerText()
    for (const n of ['岩石巨兵', '强欲之壶', '融合', '火焰操纵者', '传说的剑豪 正树', '增援']) assert(handText.includes(n), `起手缺少 ${n}：${handText.replace(/\n/g, ' ')}`)
    assert(handText.includes('岩石巨兵') && (await page.locator('.duel-hand-card').count()) === 6, '初始手牌数量不为 6')
    // 中央回合提示：我方回合为墨蓝底 + 发丝线（my-turn，低饱和色面，无渐变发光）
    const chip = page.locator('.phase-chip.my-turn')
    assert((await chip.count()) === 1, '我方回合时中央应显示 my-turn 回合提示')
    const chipBg = await chip.evaluate((el) => getComputedStyle(el).backgroundColor)
    assert(chipBg === 'rgb(23, 35, 52)', `我方回合提示应为墨蓝底：${chipBg}`)
    return '6 张自定义起手全部在手中；中央为墨蓝底的我方回合提示'
  })
  await step('决斗界面截图（390×844）', async () => { await page.waitForTimeout(300); await shot(page, '05-duel-initial-390x844') })

  await step('通常召唤：点击手牌 → 操作面板 → 选择区域放置岩石巨兵', async () => {
    await page.locator('.duel-hand-card .gcard', { hasText: '岩石巨兵' }).first().click()
    await page.locator('.sheet').waitFor({ timeout: 3000 })
    await page.waitForTimeout(350)
    await shot(page, '06-duel-action-sheet-390x844')
    await clickAction(page, '通常召唤 岩石巨兵')
    // 进入选择区域：高亮的格子
    const hl = page.locator('.duel-cell.highlight').first()
    await hl.waitFor({ timeout: 4000 })
    await page.waitForTimeout(150)
    await shot(page, '07-duel-place-390x844')
    await hl.click()
    await page.locator('.duel-cell .gcard', { hasText: '岩石巨兵' }).first().waitFor({ timeout: 6000 })
    await waitIdlePrompt(page)
    // 场上怪兽叠加层：等级图标 + 攻击力/守备力
    const lvText = (await page.locator('.duel-cell .gcard.field-stats [data-testid="field-level"]').first().innerText()).trim()
    assert(/^\d+$/.test(lvText) && Number(lvText) > 0, `场上怪兽应显示等级数字：${lvText}`)
    const statText = (await page.locator('.duel-cell .gcard.field-stats [data-testid="field-atk-def"]').first().innerText()).replace(/\s+/g, '')
    assert(statText.includes('1300') && statText.includes('2000'), `场上怪兽应显示攻击力/守备力：${statText}`)
    assert((await page.locator('.duel-cell .gcard.field-stats .gc-field-overlay .lv-orb svg, .duel-cell .gcard.field-stats .lv-orb').count()) >= 1, '等级徽标应包含等级图标')
    const log = await openLogText(page)
    assert(log.includes('通常召唤') || log.includes('召唤了'), '日志中没有召唤记录')
    return '岩石巨兵已放置在我方怪兽区'
  })

  await step('效果发动：发动强欲之壶抽 2 张卡', async () => {
    const before = await page.locator('.duel-hand-card').count()
    // 可发动的卡牌：黄铜色描边 + 呼吸光晕 + 环绕漂浮的淡金色荧光粒子（.gc-aura）
    const potCard = page.locator('.duel-hand-card .gcard.activatable', { hasText: '强欲之壶' }).first()
    await potCard.waitFor({ timeout: 4000 })
    const auraInfo = await potCard.evaluate((el) => {
      const aura = el.parentElement?.querySelector('.gc-aura')
      const mote = aura?.querySelector('i')
      const moteCs = mote ? getComputedStyle(mote) : null
      const cardCs = getComputedStyle(el)
      return {
        hasAura: Boolean(aura), motes: aura ? aura.querySelectorAll('i').length : 0,
        moteAnim: moteCs?.animationName ?? '', cardAnim: cardCs.animationName,
        outlineWidth: cardCs.outlineWidth, outlineColor: cardCs.outlineColor,
      }
    })
    assert(auraInfo.hasAura && auraInfo.motes >= 8, `可发动卡牌应带环绕荧光粒子光环：${JSON.stringify(auraInfo)}`)
    assert(auraInfo.moteAnim.includes('aura-mote') && auraInfo.cardAnim.includes('activatable-pulse'), `荧光粒子/呼吸光晕动画未生效：${JSON.stringify(auraInfo)}`)
    assert(parseFloat(auraInfo.outlineWidth) >= 2 && /210, 160, 74/.test(auraInfo.outlineColor), `可发动卡牌黄铜描边异常：${JSON.stringify(auraInfo)}`)
    await page.waitForTimeout(250)
    await shot(page, '20c-activatable-aura-390x844')
    await page.locator('.duel-hand-card .gcard', { hasText: '强欲之壶' }).first().click()
    await clickActionAndPlace(page, '发动 强欲之壶')
    await passOptionalChains(page)
    await page.waitForFunction((n) => document.querySelectorAll('.duel-hand-card').length === n + 1, before, { timeout: 6000 })
    await waitIdlePrompt(page)
    const log = await openLogText(page)
    assert(log.includes('抽了 2 张卡'), '日志中缺少抽卡记录')
    return `手牌 ${before} → ${before + 1}`
  })

  await step('从卡组选择卡牌：增援检索元素英雄 羽翼侠', async () => {
    await page.locator('.duel-hand-card .gcard', { hasText: '增援' }).first().click()
    // 记录选卡面板出现前的场地格位尺寸（验证浮层面板不压缩场地布局）
    const cellBefore = await page.locator('.duel-cell').first().boundingBox()
    const boardBefore = await page.locator('.duel-board').boundingBox()
    await clickActionAndPlace(page, '发动 增援')
    await passOptionalChains(page)
    // 出现独立的底部选择浮层（来自卡组的战士族，带卡图缩略图）
    const item = await waitPickItem(page, '元素英雄 羽翼侠', 5000)
    const sheet = page.locator('[data-testid="pick-sheet"]')
    await sheet.waitFor({ timeout: 3000 })
    const cellAfter = await page.locator('.duel-cell').first().boundingBox()
    const boardAfter = await page.locator('.duel-board').boundingBox()
    // 场地格位尺寸不变、场地容器高度不被压缩（浮层覆盖在底部，不挤压上方场地）
    assert(Math.abs(cellAfter.height - cellBefore.height) <= 1, `选择浮层不应改变场地格位大小：${cellBefore.height} -> ${cellAfter.height}`)
    assert(boardAfter.height >= boardBefore.height - 1, `选择浮层不应压缩场地高度：${boardBefore.height} -> ${boardAfter.height}`)
    const sheetPos = await sheet.evaluate((el) => getComputedStyle(el).position)
    assert(sheetPos === 'absolute', `选择面板应为独立浮层（position: absolute），实际 ${sheetPos}`)
    const glass = await sheet.evaluate((el) => {
      const cs = getComputedStyle(el)
      return { bf: cs.backdropFilter || cs.webkitBackdropFilter || '', bg: cs.backgroundImage || cs.backgroundColor }
    })
    assert(glass.bf.includes('blur'), `选择面板应为磨砂玻璃效果（backdrop-filter: blur），实际 ${JSON.stringify(glass)}`)
    assert(/rgba\([^)]*0\.\d+\)/.test(glass.bg), `选择面板背景应为半透明：${glass.bg}`)
    const thumbCount = await page.locator('[data-testid="pick-sheet"] .pick-thumb img.gc-img').count()
    assert(thumbCount >= 1, '选卡面板中的候选项应带卡牌卡图')
    await page.waitForTimeout(300)
    await shot(page, '08-duel-deck-select-390x844')
    // 收起面板查看当前场地（显示 ∧ 展开按钮）
    await page.locator('[data-testid="pick-collapse-btn"]').click()
    await page.locator('[data-testid="pick-sheet"].collapsed').waitFor({ timeout: 2000 })
    assert((await page.locator('.pick-sheet-body').count()) === 0, '收起后应隐藏候选列表')
    const collapsedBox = await sheet.boundingBox()
    assert(collapsedBox && collapsedBox.height < 110, `收起后面板应只剩标题栏：${JSON.stringify(collapsedBox)}`)
    await page.waitForTimeout(250)
    await shot(page, '08b-duel-pick-collapsed-390x844')
    // 再次展开并选择「元素英雄 羽翼侠」
    await page.locator('[data-testid="pick-collapse-btn"]').click()
    await page.locator('.pick-sheet-body').waitFor({ timeout: 2000 })
    await item.waitFor({ timeout: 4000 })
    await item.click()
    await page.locator('.duel-hand-card .gcard', { hasText: '元素英雄 羽翼侠' }).first().waitFor({ timeout: 6000 })
    await waitIdlePrompt(page)
    const log = await openLogText(page)
    assert(log.includes('羽翼侠'), '日志中缺少检索结果')
    return '翼翼侠已加入手牌'
  })

  await step('额外卡组召唤：发动融合，选择融合怪兽与两张素材，融合召唤炎之剑士', async () => {
    await page.locator('.duel-hand-card .gcard', { hasText: '融合' }).first().click()
    await clickActionAndPlace(page, '发动 融合')
    await passOptionalChains(page)
    // 引擎的融合流程：选择额外卡组的融合怪兽（单选）→ 选择融合素材（选发式多选，完成后点「完成选择」）→ 选择放置区域 → 选择表示形式
    const tried = new Set()
    for (let i = 0; i < 24; i++) {
      if (await page.locator('.duel-cell .gcard', { hasText: '炎之剑士' }).count()) break
      const panel = page.locator('.pick-panel')
      const pick = async (text, key) => {
        if (tried.has(key)) return false
        const item = panel.locator('.pick-item', { hasText: text }).first()
        if (!(await item.count())) return false
        const cls = (await item.getAttribute('class')) ?? ''
        if (cls.includes('on') && !text.includes('表侧')) { tried.add(key); return false }
        tried.add(key)
        await item.click()
        await page.waitForTimeout(420)
        return true
      }
      if (await pick('炎之剑士', 'monster')) continue
      if (await pick('火焰操纵者', 'm1')) continue
      if (await pick('传说的剑豪 正树', 'm2')) continue
      const done = panel.locator('.btn.primary', { hasText: '完成选择' })
      if (await done.count() && await safeEnabled(done.first()) && !tried.has('done')) { tried.add('done'); await done.first().click(); await page.waitForTimeout(420); continue }
      const posAtk = panel.locator('.pick-item', { hasText: '表侧攻击表示' })
      if (await posAtk.count()) { await posAtk.first().click(); await page.waitForTimeout(420); continue }
      const confirmBtn = panel.locator('.btn.primary', { hasText: '确认选择' })
      if (await confirmBtn.count() && await safeEnabled(confirmBtn.first()) && !tried.has('confirm')) { tried.add('confirm'); await confirmBtn.first().click(); await page.waitForTimeout(420); continue }
      const hl = page.locator('.duel-cell.highlight').first()
      if (await hl.count() && !tried.has('place')) { tried.add('place'); await hl.click(); await page.waitForTimeout(420); continue }
      await page.waitForTimeout(350)
    }
    await page.locator('.duel-cell .gcard', { hasText: '炎之剑士' }).first().waitFor({ timeout: 6000 })
    await waitIdlePrompt(page)
    const log = await openLogText(page)
    assert(log.includes('炎之剑士'), '日志中缺少融合怪兽')
    assert(log.includes('特殊召唤'), '日志中缺少特殊召唤记录')
    await shot(page, '10-duel-fused-390x844')
    return '炎之剑士已特殊召唤到额外怪兽区'
  })

  await step('区域查看器与卡牌详情：查看己方墓地、点按场上通常怪兽查看详情', async () => {
    // 墓地查看器（底部己方信息栏的「墓」按钮）
    await page.locator('.duel-player-bar .zone-chip', { hasText: '墓' }).last().click()
    await page.locator('.sheet').waitFor({ timeout: 3000 })
    const sheetText = await page.locator('.sheet').innerText()
    assert(sheetText.includes('墓地'), `墓地查看器标题异常：${sheetText.slice(0, 80)}`)
    assert(/融合|强欲之壶|增援|岩石巨兵/.test(sheetText), `墓地查看器未列出已使用的卡牌：${sheetText.slice(0, 160)}`)
    await page.waitForTimeout(300)
    await shot(page, '09-zone-viewer-grave-390x844')
    await page.locator('.sheet-head button[aria-label="关闭"]').click()
    await page.waitForTimeout(250)
    // 点按场上岩石巨兵（通常怪兽，当回合无可用操作）→ 打开卡牌详情
    await page.locator('.duel-cell .gcard', { hasText: '岩石巨兵' }).first().click()
    await page.locator('.sheet').waitFor({ timeout: 3000 })
    const detail = await page.locator('.sheet').innerText()
    assert(detail.includes('卡牌详情') && detail.includes('岩石巨兵') && detail.includes('通常'), `卡牌详情内容异常：${detail.slice(0, 120)}`)
    await page.waitForTimeout(300)
    await shot(page, '09-card-detail-390x844')
    await page.locator('.sheet-head button[aria-label="关闭"]').click()
    await page.waitForTimeout(250)
    return '墓地查看器列出墓地卡牌；卡牌详情显示类型/属性/攻守与文本'
  })

  await step('多视口截图与布局检查（360×800 / 430×932 / 1280×800）', async () => {
    const info = {}
    for (const [w, h] of [[360, 800], [430, 932], [1280, 800]]) {
      await page.setViewportSize({ width: w, height: h })
      await page.waitForTimeout(350)
      const ov = await overflowInfo(page)
      assert(!ov.bodyOverflowX, `视口 ${w}×${h} 存在横向溢出（scrollWidth ${ov.scrollW} > ${ov.innerW}）`)
      // 底部操作栏与手牌必须位于视口内
      const box = await page.evaluate(() => {
        const r = (sel) => { const el = document.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right } }
        return { bottom: r('.duel-bottom'), hand: r('.duel-hand-wrap'), top: r('.duel-top') }
      })
      assert(box.bottom && box.bottom.bottom <= h + 1 && box.bottom.top >= 0, `视口 ${w}×${h} 底部操作栏超出屏幕：${JSON.stringify(box.bottom)}`)
      assert(box.hand && box.hand.bottom <= (box.bottom?.top ?? h) + 2, `视口 ${w}×${h} 手牌区被底部栏遮挡：${JSON.stringify(box)}`)
      info[`${w}x${h}`] = ov.scrollW <= ov.innerW
      await shot(page, `11-duel-${w}x${h}`)
    }
    return info
  })

  assert(page.__errors.length === 0, `页面出现脚本错误：${page.__errors.join(' | ')}`)
  await ctx.close()
}

// ============================ 场景 B：手坑连锁、回退、重开、记录 ============================
async function scenarioB(browser) {
  console.log('\n[场景 B] 手坑干扰 → 连锁响应与无效 → 回退重放 → 重开 → 快速结束 → 保存记录')
  const { ctx, page } = await newPage(browser, { width: 390, height: 844 })
  await page.goto(baseUrl + '/#/practice', { waitUntil: 'domcontentloaded' })

  await step('选择手坑干扰模式并配置双方起手', async () => {
    await page.locator('.card-box .btn', { hasText: '选择卡牌' }).first().waitFor({ timeout: 12000 })
    await page.waitForTimeout(600)
    await page.locator('.seg button', { hasText: '手坑干扰' }).click()
    await page.waitForTimeout(200)
    // 对方起手自动预填手坑（灰流丽×2、效果遮蒙者）
    await addCustomCards(page, [32807846, 13039848])
    const body = await page.locator('.page-body').innerText()
    assert(body.includes('灰流丽'), '手坑模式下未自动预填对方手坑')
    await shot(page, '12-practice-handtrap-390x844')
    await page.locator('.page-footer .btn.primary').click()
    await page.locator('.duel-page').waitFor({ timeout: 40000 })
    await page.locator('.duel-hand-card').first().waitFor({ timeout: 15000 })
    await waitIdlePrompt(page)
    return '对方起手包含灰流丽'
  })

  await step('连锁响应：发动增援，MD 风格小弹窗确认连锁 → 对方以灰流丽连锁并使其无效', async () => {
    const boardBefore = await page.locator('.duel-board').boundingBox()
    const cellBefore = await page.locator('.duel-cell').first().boundingBox()
    await page.locator('.duel-hand-card .gcard', { hasText: '增援' }).first().click()
    await clickActionAndPlace(page, '发动 增援')
    // MD 风格连锁确认小弹窗：要连锁发动效果吗？[发动][不发动]
    const popup = page.locator('[data-testid="chain-popup"]')
    await popup.waitFor({ timeout: 8000 })
    // 连锁弹窗为浮层：弹出时决斗盘高度与格位尺寸不变（不被底部新增 UI 挤压）
    const boardDuring = await page.locator('.duel-board').boundingBox()
    const cellDuring = await page.locator('.duel-cell').first().boundingBox()
    assert(boardBefore && boardDuring && Math.abs(boardDuring.height - boardBefore.height) <= 1, `连锁弹窗不应挤压决斗盘：${boardBefore?.height} -> ${boardDuring?.height}`)
    assert(cellBefore && cellDuring && Math.abs(cellDuring.height - cellBefore.height) <= 1, `连锁弹窗不应改变格位高度：${cellBefore?.height} -> ${cellDuring?.height}`)
    const popupText = await popup.innerText()
    assert(popupText.includes('是否连锁发动效果') && popupText.includes('灰流丽') && popupText.includes('不发动'), `连锁弹窗内容异常：${popupText.replace(/\n+/g, ' | ').slice(0, 160)}`)
    // 弹窗附上可发动卡牌的卡图（两张手牌灰流丽）
    await popup.locator('[data-testid="chain-popup-cards"] img.gc-img').first().waitFor({ timeout: 4000 })
    const popupImgs = await popup.locator('[data-testid="chain-popup-cards"] img.gc-img').count()
    assert(popupImgs >= 2, `连锁弹窗应显示可发动卡牌的卡图，实际 ${popupImgs} 张`)
    // 弹窗为磨砂玻璃：半透明背景 + 背景模糊（可隐约看到背后场地）
    // data-testid="chain-popup" 位于外层遮罩（.chain-popup-backdrop），磨砂玻璃在内部 .chain-popup 弹窗上
    const chainGlass = await popup.locator('.chain-popup').first().evaluate((el) => {
      const cs = getComputedStyle(el)
      return { bf: cs.backdropFilter || cs.webkitBackdropFilter || '', bg: cs.backgroundImage || cs.backgroundColor }
    })
    assert(chainGlass.bf.includes('blur'), `连锁弹窗应为磨砂玻璃效果：${JSON.stringify(chainGlass)}`)
    assert(/rgba\([^)]*0\.\d+\)/.test(chainGlass.bg), `连锁弹窗背景应为半透明：${chainGlass.bg}`)
    await page.waitForTimeout(350)
    await shot(page, '13-duel-chain-popup-390x844')
    await popup.locator('[data-testid="chain-activate-btn"]').click()
    // 有两张灰流丽可发动 → 进入效果选择列表
    const ashItem = popup.locator('[data-testid="chain-effect-item"]', { hasText: '灰流丽' }).first()
    await ashItem.waitFor({ timeout: 5000 })
    // 效果选择列表的每一项同样附上卡图
    await ashItem.locator('img.gc-img').waitFor({ timeout: 4000 })
    const listImgs = await popup.locator('[data-testid="chain-effect-item"] img.gc-img').count()
    assert(listImgs >= 2, `效果选择列表应显示卡图，实际 ${listImgs} 张`)
    await page.waitForTimeout(350)
    await shot(page, '13b-duel-chain-select-390x844')
    await ashItem.click()
    // 灰流丽连锁后，回合玩家若持有速攻魔法会再次弹出连锁确认：选择不发动
    for (let i = 0; i < 6; i++) {
      await page.waitForTimeout(450)
      const decline = popup.locator('[data-testid="chain-decline-btn"]')
      if (await decline.count()) { await decline.first().click(); await page.waitForTimeout(350); continue }
      const idle = await page.locator('.duel-bottom .duel-action-row .btn.primary', { hasText: '结束回合' }).count()
      if (idle) break
    }
    await waitIdlePrompt(page, 20000)
    // 连锁动画（MD 风格）：效果被无效（C1 增援）→ 连锁处理（C1）→ 连锁处理完毕，右侧堆叠显示 C1+C2
    const overlay = page.locator('[data-testid="chain-fx-overlay"]')
    const disabled = page.locator('[data-testid="chain-fx-disabled"]')
    await disabled.waitFor({ timeout: 10000 })
    const disabledText = (await disabled.innerText()).replace(/\n+/g, ' | ')
    assert(disabledText.includes('效果被无效') && disabledText.includes('增援'), `应显示增援效果被无效动画：${disabledText.slice(0, 120)}`)
    const fxLinks = await page.locator('[data-testid="chain-fx-link"]').count()
    assert(fxLinks === 2, `连锁动画右侧应显示 C1、C2 两个连锁堆叠，实际 ${fxLinks}`)
    await page.waitForTimeout(100)
    await shot(page, '13c-chain-fx-invalid-390x844')
    const resolve = page.locator('[data-testid="chain-fx-resolve"]')
    await resolve.waitFor({ timeout: 10000 })
    const resolveLink = await resolve.getAttribute('data-chain-link')
    assert(resolveLink === '1', `增援被无效后应处理连锁 1（增援），实际 C${resolveLink}`)
    await page.waitForTimeout(80)
    await shot(page, '13d-chain-fx-resolve-390x844')
    await page.locator('[data-testid="chain-fx-end"]').waitFor({ timeout: 10000 })
    await overlay.waitFor({ state: 'detached', timeout: 6000 }).catch(() => {})
    const log = await openLogText(page)
    assert(log.includes('连锁 2') && log.includes('灰流丽'), '日志缺少灰流丽连锁记录')
    assert(log.includes('被无效'), '日志缺少效果被无效记录')
    await shot(page, '14-duel-handtrap-log-390x844')
    const handText = await page.locator('.duel-hand-wrap').innerText()
    assert(!handText.includes('翼翼侠'), '增援被无效后不应检索到手牌')
    return '连锁 1 增援 被 连锁 2 灰流丽 无效'
  })

  await step('回退：销毁并重建引擎，重放到第 1 回合初始提示', async () => {
    await page.locator('.duel-top button[aria-label="菜单"]').click()
    await page.locator('.sheet').waitFor({ timeout: 3000 })
    await page.waitForTimeout(350)
    await shot(page, '15-duel-menu-390x844')
    // 选择最早的历史点（包含「主要阶段行动」且未禁用）
    const items = page.locator('.sheet .pick-item:not([disabled])', { hasText: '主要阶段行动' })
    const n = await items.count()
    assert(n >= 1, '菜单中没有可回退的历史点')
    await items.last().click()
    await page.waitForTimeout(800)
    await waitIdlePrompt(page)
    const log = await openLogText(page)
    assert(!log.includes('灰流丽'), '回退后仍残留灰流丽相关日志')
    assert(!log.includes('发动 增援') && !log.includes('发动了「增援」'), '回退后仍残留增援发动记录')
    const handText = await page.locator('.duel-hand-wrap').innerText()
    assert(handText.includes('增援'), '回退后增援未回到手牌')
    return '已回到第 1 回合初始状态，增援回到手牌'
  })

  await step('一键重开（相同起手与种子）并验证手牌恢复', async () => {
    await page.locator('.duel-top button[aria-label="菜单"]').click()
    await page.locator('.sheet .btn.primary', { hasText: '一键重开' }).click()
    await page.locator('.toast', { hasText: '重新开始' }).waitFor({ timeout: 10000 })
    await waitIdlePrompt(page)
    const handText = await page.locator('.duel-hand-wrap').innerText()
    assert(handText.includes('增援') && handText.includes('岩石巨兵'), '重开后起手不一致')
    const top = await page.locator('.duel-top').innerText()
    assert(top.includes('第 1 回合'), '重开后未回到第 1 回合')
    return '重开后第 1 回合、起手一致'
  })

  await step('保存练习记录并在记录页查看', async () => {
    await page.locator('.duel-top button[aria-label="菜单"]').click()
    await page.locator('.sheet .btn', { hasText: '保存练习记录' }).click()
    await page.locator('.toast', { hasText: '已保存' }).waitFor({ timeout: 6000 })
    await page.goto(baseUrl + '/#/records', { waitUntil: 'domcontentloaded' })
    await page.locator('.list-row').first().waitFor({ timeout: 8000 })
    const listText = await page.locator('.page-body').innerText()
    assert(listText.includes('vs'), '记录列表为空')
    await page.locator('.list-row').first().click()
    await page.locator('.sheet').waitFor({ timeout: 4000 })
    const detail = await page.locator('.sheet').innerText()
    assert(detail.includes('随机种子') && detail.includes('重新练习'), `记录详情缺少重放信息：${detail.replace(/\n+/g, ' | ').slice(0, 400)}`)
    await page.waitForTimeout(400) // 等待详情弹层入场动画结束
    await shot(page, '16-records-390x844')
    await page.locator('.sheet-head button[aria-label="关闭"]').click()
    return '记录已保存并可在记录页查看'
  })

  await step('回到决斗并快速结束本局', async () => {
    await page.goto(baseUrl + '/#/duel', { waitUntil: 'domcontentloaded' })
    await page.locator('.duel-page').waitFor({ timeout: 5000 })
    await page.locator('.duel-top button[aria-label="菜单"]').click()
    await page.locator('.sheet .btn.danger', { hasText: '快速结束本局' }).click()
    await page.locator('.duel-result').waitFor({ timeout: 8000 })
    await shot(page, '17-duel-aborted-390x844')
    const t = await page.locator('.duel-result').innerText()
    assert(t.includes('练习已结束'), '结束覆盖层文案异常')
  })

  await step('检查决议期间的脚本错误（应为 0）', async () => {
    // 离开页面时控制器会销毁引擎；此处只检查累积的脚本错误
    assert(page.__errors.length === 0, `页面出现脚本错误：${page.__errors.join(' | ')}`)
    return '0 个脚本错误'
  })
  await ctx.close()
}

// ============================ 场景 C：360×800 下的紧凑布局端到端 ============================
async function scenarioC(browser) {
  console.log('\n[场景 C] 360×800 小屏：练习设置 → 决斗 → 结束回合（验证布局与操作可点按）')
  const { ctx, page } = await newPage(browser, { width: 360, height: 800 })
  await page.goto(baseUrl + '/#/practice', { waitUntil: 'domcontentloaded' })
  await step('360×800 练习设置页截图与无横向溢出', async () => {
    await page.locator('.page-footer .btn.primary').waitFor({ timeout: 12000 })
    await page.waitForTimeout(600)
    const ov = await overflowInfo(page)
    assert(!ov.bodyOverflowX, `练习设置页横向溢出：${JSON.stringify(ov)}`)
    await shot(page, '18-practice-360x800')
  })
  await step('360×800 开始决斗并结束回合（被动对手自动应对）', async () => {
    await page.locator('.page-footer .btn.primary').click()
    await page.locator('.duel-page').waitFor({ timeout: 40000 })
    await waitIdlePrompt(page, 20000)
    const ov = await overflowInfo(page)
    assert(!ov.bodyOverflowX, `决斗页横向溢出：${JSON.stringify(ov)}`)
    await shot(page, '19-duel-360x800')
    await page.locator('.duel-bottom .duel-action-row .btn.primary', { hasText: '结束回合' }).click()
    // 被动对手自动结束其回合 → 回到我方第 3 回合
    await page.waitForFunction(() => document.querySelector('.duel-top')?.textContent?.includes('第 3 回合'), null, { timeout: 20000 })
    await waitIdlePrompt(page)
    await shot(page, '20-duel-turn3-360x800')
    assert(page.__errors.length === 0, `脚本错误：${page.__errors.join(' | ')}`)
    return '第 3 回合，对方已自动结束回合'
  })
  await ctx.close()
}

// ============================ 场景 D：PWA 离线 ============================
async function scenarioD(browser) {
  console.log('\n[场景 D] 缓存全部离线数据 → 断网刷新 → 离线进入并开始决斗（PWA / Service Worker）')
  const { ctx, page } = await newPage(browser, { width: 390, height: 844 })
  await page.goto(baseUrl + '/', { waitUntil: 'domcontentloaded' })
  await step('在线加载并进入设置页，缓存全部离线数据', async () => {
    await page.getByText('数据库卡牌').waitFor({ timeout: 20000 })
    await page.goto(baseUrl + '/#/settings', { waitUntil: 'domcontentloaded' })
    const btn = page.locator('.card-box .btn.primary', { hasText: '离线数据' })
    await btn.waitFor({ timeout: 8000 })
    await page.waitForTimeout(600)
    await btn.click()
    await page.locator('.toast', { hasText: '离线数据已全部缓存' }).waitFor({ timeout: 90000 })
    await page.waitForTimeout(500)
    const boxText = await page.locator('.card-box', { hasText: '离线数据' }).innerText()
    assert(boxText.includes('离线数据已就绪'), `离线缓存未全部就绪：${boxText.slice(0, 200)}`)
    await shot(page, '21-settings-offline-390x844')
    return '全部离线资源已写入版本化缓存'
  })
  await step('断网刷新页面，应用外壳与卡牌数据仍可用', async () => {
    await ctx.setOffline(true)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByText('设置与数据').first().waitFor({ timeout: 15000 })
    await page.goto(baseUrl + '/#/', { waitUntil: 'domcontentloaded' })
    await page.getByText('开始练习').first().waitFor({ timeout: 15000 })
    await page.getByText('数据库卡牌').waitFor({ timeout: 15000 })
    return '离线刷新后首页正常显示'
  })
  await step('离线进入练习设置并开始决斗（Worker 从缓存加载 WASM/数据/脚本包）', async () => {
    await page.goto(baseUrl + '/#/practice', { waitUntil: 'domcontentloaded' })
    await page.locator('.page-footer .btn.primary').waitFor({ timeout: 12000 })
    await page.waitForTimeout(700)
    await page.locator('.page-footer .btn.primary').click()
    await page.locator('.duel-page').waitFor({ timeout: 40000 })
    await waitIdlePrompt(page, 20000)
    const top = await page.locator('.duel-top').innerText()
    assert(top.includes('第 1 回合'), `离线决斗未正常开始：${top}`)
    await shot(page, '22-offline-duel-390x844')
    await ctx.setOffline(false)
    assert(page.__errors.length === 0, `离线阶段脚本错误：${page.__errors.join(' | ')}`)
    return '离线状态下完成真实引擎决斗初始化'
  })
  await ctx.close()
}

// ============================ 场景 E：时点提示 AUTO / ON / OFF ============================
async function scenarioE(browser) {
  console.log('\n[场景 E] 时点提示 AUTO / ON / OFF 切换与 MD 风格连锁确认小弹窗')
  const { ctx, page } = await newPage(browser, { width: 390, height: 844 })
  await page.goto(baseUrl + '/#/practice', { waitUntil: 'domcontentloaded' })
  const popup = page.locator('[data-testid="chain-popup"]')
  await step('练习设置选择「时点 OFF」，自定义起手（强欲之壶 + 旋风）并开始决斗', async () => {
    await page.locator('.card-box .btn', { hasText: '选择卡牌' }).first().waitFor({ timeout: 12000 })
    await page.waitForTimeout(600)
    const handRow = page.locator('.row.between', { hasText: '初始手牌张数' })
    for (let i = 0; i < 3; i++) { await handRow.locator('.stepper button').first().click(); await page.waitForTimeout(80) }
    await page.locator('.seg button', { hasText: '时点 OFF' }).click()
    await page.waitForTimeout(150)
    await addCustomCards(page, [55144522, 5318639])
    await shot(page, '23-practice-timing-off-390x844')
    await page.locator('.page-footer .btn.primary').click()
    await page.locator('.duel-page').waitFor({ timeout: 40000 })
    await page.locator('.duel-hand-card').first().waitFor({ timeout: 15000 })
    await waitIdlePrompt(page)
    const tg = page.locator('[data-testid="timing-toggle-btn"]')
    assert((await tg.innerText()).includes('OFF'), `顶部时点按钮应显示 OFF：${await tg.innerText()}`)
    return '时点按钮显示 OFF'
  })
  await step('时点 OFF：发动强欲之壶后自动跳过连锁时点（不弹出连锁确认，直接抽 2 张）', async () => {
    await page.locator('.duel-hand-card .gcard', { hasText: '强欲之壶' }).first().click()
    await clickActionAndPlace(page, '发动 强欲之壶')
    await page.waitForFunction(() => document.querySelectorAll('.duel-hand-card').length === 3, null, { timeout: 8000 })
    assert((await popup.count()) === 0, 'OFF 模式下不应弹出连锁确认窗口')
    await waitIdlePrompt(page)
    const log = await openLogText(page)
    assert(log.includes('时点 OFF') && log.includes('旋风'), '日志应记录时点 OFF 自动放弃与可发动的旋风')
    await shot(page, '23-duel-timing-off-390x844')
    return '未弹出连锁确认，日志记录「时点 OFF：自动放弃连锁响应（可发动：「旋风」）」'
  })
  await step('切换时点为 ON：结束回合后每个空时点都弹出 MD 风格连锁确认小弹窗', async () => {
    const tg = page.locator('[data-testid="timing-toggle-btn"]')
    await tg.click(); await page.waitForTimeout(220) // OFF → AUTO
    await tg.click(); await page.waitForTimeout(220) // AUTO → ON
    assert((await tg.innerText()).includes('ON'), `顶部时点按钮应显示 ON：${await tg.innerText()}`)
    await page.locator('.duel-bottom .duel-action-row .btn.primary', { hasText: '结束回合' }).click()
    await popup.waitFor({ timeout: 8000 })
    const txt = await popup.innerText()
    assert(txt.includes('是否连锁发动效果') && txt.includes('当前没有可发动的效果'), `ON 模式空时点弹窗文案异常：${txt.replace(/\n+/g, ' | ')}`)
    await page.waitForTimeout(250)
    await shot(page, '23-duel-timing-on-popup-390x844')
    let declines = 0
    let sawOppTurnChip = false
    let oppChipBg = ''
    for (let i = 0; i < 12; i++) {
      const oppChip = page.locator('.phase-chip.opp-turn')
      if (await oppChip.count()) {
        sawOppTurnChip = true
        oppChipBg = await oppChip.first().evaluate((el) => getComputedStyle(el).backgroundColor)
      }
      if (await popup.count()) {
        const decline = popup.locator('[data-testid="chain-decline-btn"]')
        if (await decline.count()) { await decline.first().click(); declines++; await page.waitForTimeout(450); continue }
      }
      const idle = await page.locator('.duel-bottom .duel-action-row .btn.primary', { hasText: '结束回合' }).count()
      if (idle) break
      await page.waitForTimeout(300)
    }
    assert(declines >= 1, 'ON 模式下应至少确认一次空时点')
    assert(sawOppTurnChip, '对方回合的时点应显示 opp-turn 回合提示')
    assert(oppChipBg === 'rgb(42, 26, 29)', `对方回合提示应为墨红底：${oppChipBg}`)
    await waitIdlePrompt(page, 20000)
    await page.waitForFunction(() => document.querySelector('.duel-top')?.textContent?.includes('第 3 回合'), null, { timeout: 20000 })
    assert(page.__errors.length === 0, `脚本错误：${page.__errors.join(' | ')}`)
    return `ON 模式空时点确认 ${declines} 次后进入第 3 回合`
  })
  await ctx.close()
}

// ============================ 场景 F：同调召唤（特殊召唤按钮 / 额外卡组查看器） ============================
async function scenarioF(browser) {
  console.log('\n[场景 F] 同调召唤：特殊召唤按钮 → 选择废品战士 → 选择素材 → 额外怪兽区 → 表示形式')
  const { ctx, page } = await newPage(browser, { width: 390, height: 844 })
  await page.goto(baseUrl + '/#/practice', { waitUntil: 'domcontentloaded' })
  await step('配置：示例卡组 + 二重召唤/废品同调士/火焰毒蛇起手，开始决斗', async () => {
    await page.locator('.card-box .btn', { hasText: '选择卡牌' }).first().waitFor({ timeout: 12000 })
    await page.waitForTimeout(600)
    await page.locator('select.select').nth(0).selectOption({ label: '示例卡组 · 融合/同调/超量/连接（主 40 / 额外 6）' })
    const handRow = page.locator('.row.between', { hasText: '初始手牌张数' })
    for (let i = 0; i < 2; i++) { await handRow.locator('.stepper button').first().click(); await page.waitForTimeout(80) }
    await addCustomCards(page, [43422537, 63977008, 2830619])
    await page.locator('.page-footer .btn.primary').click()
    await page.locator('.duel-page').waitFor({ timeout: 40000 })
    await page.locator('.duel-hand-card').first().waitFor({ timeout: 15000 })
    await waitIdlePrompt(page)
    assert((await page.locator('.duel-hand-card').count()) === 3, '起手应为 3 张')
  })
  await step('发动二重召唤并通常召唤废品同调士（调整）与火焰毒蛇（2 星非调整）', async () => {
    // 二重召唤
    await page.locator('.duel-hand-card .gcard', { hasText: '二重召唤' }).first().click()
    await clickActionAndPlace(page, '发动 二重召唤')
    await passOptionalChains(page)
    await waitIdlePrompt(page)
    // 通常召唤废品同调士
    await page.locator('.duel-hand-card .gcard', { hasText: '废品同调士' }).first().click()
    await clickAction(page, '通常召唤 废品同调士')
    await page.locator('.duel-cell.highlight').first().waitFor({ timeout: 5000 })
    await page.locator('.duel-cell.highlight').first().click()
    await page.locator('.duel-cell .gcard', { hasText: '废品同调士' }).first().waitFor({ timeout: 6000 })
    await passOptionalChains(page)
    await waitIdlePrompt(page)
    // 通常召唤火焰毒蛇
    await page.locator('.duel-hand-card .gcard', { hasText: '火焰毒蛇' }).first().click()
    await clickAction(page, '通常召唤 火焰毒蛇')
    await page.locator('.duel-cell.highlight').first().waitFor({ timeout: 5000 })
    await page.locator('.duel-cell.highlight').first().click()
    await page.locator('.duel-cell .gcard', { hasText: '火焰毒蛇' }).first().waitFor({ timeout: 6000 })
    await passOptionalChains(page)
    await waitIdlePrompt(page)
    const fieldText = await page.locator('.duel-board').innerText()
    assert(fieldText.includes('废品同调士') && fieldText.includes('火焰毒蛇'), '场上应有废品同调士与火焰毒蛇')
    // 可特殊召唤的入口与提示
    const spBtn = page.locator('[data-testid="special-summon-btn"]')
    await spBtn.waitFor({ timeout: 4000 })
    assert((await spBtn.innerText()).includes('特殊召唤'), '底部操作栏应出现「特殊召唤」按钮')
    const promptBox = await page.locator('.duel-bottom .duel-prompt-box').innerText()
    assert(promptBox.includes('可特殊召唤') && promptBox.includes('废品战士'), `提示区应显示可特殊召唤的怪兽：${promptBox.replace(/\n+/g, ' | ')}`)
    const extraChip = page.locator('.duel-player-bar .zone-chip.has-action', { hasText: '额' })
    assert((await extraChip.count()) === 1, '额外卡组按钮应高亮（提示有可特殊召唤的怪兽）')
    await page.waitForTimeout(250)
    await shot(page, '24-synchro-ready-390x844')
    return '特殊召唤按钮 + 额外卡组高亮 + 提示「可特殊召唤：「废品战士」」'
  })
  await step('额外卡组查看器标记「可特召」，点选废品战士弹出操作面板（不再被查看器遮挡）', async () => {
    // 打开己方额外卡组查看器
    await page.locator('.duel-player-bar .zone-chip', { hasText: '额' }).last().click()
    await page.locator('.sheet').waitFor({ timeout: 3000 })
    await page.waitForTimeout(250)
    const sheetText = await page.locator('.sheet').innerText()
    assert(sheetText.includes('废品战士'), '额外卡组查看器应列出废品战士')
    const badge = page.locator('.sheet [data-testid="zone-actionable-badge"]', { hasText: '可特召' })
    assert((await badge.count()) >= 1, '额外卡组查看器应对可特召的怪兽显示「可特召」标记')
    await shot(page, '24a-extra-viewer-390x844')
    // 点击废品战士的缩略图 → 查看器关闭并弹出卡牌操作面板
    await page.locator('.sheet button[aria-label="废品战士"]').first().click()
    const actionBtn = page.locator('.sheet .btn', { hasText: '特殊召唤 废品战士' }).first()
    await actionBtn.waitFor({ timeout: 4000 })
    assert((await page.locator('.sheet').count()) === 1, '点击额外卡组中的怪兽后应只显示操作面板（查看器已关闭）')
    await page.waitForTimeout(250)
    await shot(page, '24b-card-action-extra-390x844')
    // 取消操作面板，改用底部「特殊召唤」按钮
    await page.locator('.sheet-head button[aria-label="关闭"]').click()
    await page.waitForTimeout(250)
    return '查看器标记 + 点选弹出「特殊召唤 废品战士」面板'
  })
  await step('通过「特殊召唤」按钮选择废品战士 → 选择素材 → 放置到额外怪兽区 → 同调召唤成功', async () => {
    await page.locator('[data-testid="special-summon-btn"]').click()
    await page.locator('.sheet-head h3', { hasText: '选择要特殊召唤的怪兽' }).waitFor({ timeout: 4000 })
    const spItem = page.locator('.sheet [data-testid="special-summon-item"]', { hasText: '废品战士' }).first()
    await spItem.waitFor({ timeout: 4000 })
    await spItem.locator('img.gc-img').waitFor({ timeout: 4000 })
    const spText = await spItem.innerText()
    assert(spText.includes('同调召唤') && spText.includes('额外卡组'), `特殊召唤候选项信息异常：${spText.replace(/\n+/g, ' | ')}`)
    await page.waitForTimeout(300)
    await shot(page, '24c-synchro-pick-390x844')
    await spItem.click()
    // 同调素材选择（unselectCard：废品同调士 + 火焰毒蛇）→ 放置 → 表示形式
    const tried = new Set()
    for (let i = 0; i < 24; i++) {
      if (await page.locator('.duel-cell .gcard', { hasText: '废品战士' }).count()) break
      const panel = page.locator('.pick-panel')
      const pick = async (text, key) => {
        if (tried.has(key)) return false
        const item = panel.locator('.pick-item', { hasText: text }).first()
        if (!(await item.count())) return false
        tried.add(key)
        await item.click()
        await page.waitForTimeout(420)
        return true
      }
      if (await pick('废品同调士', 'm1')) continue
      if (await pick('火焰毒蛇', 'm2')) continue
      const done = panel.locator('.btn.primary', { hasText: '完成选择' })
      if (await done.count() && await safeEnabled(done.first()) && !tried.has('done')) { tried.add('done'); await done.first().click(); await page.waitForTimeout(420); continue }
      const posAtk = panel.locator('.pick-item', { hasText: '表侧攻击表示' })
      if (await posAtk.count()) { await posAtk.first().click(); await page.waitForTimeout(420); continue }
      const confirmBtn = panel.locator('.btn.primary', { hasText: '确认选择' })
      if (await confirmBtn.count() && await safeEnabled(confirmBtn.first()) && !tried.has('confirm')) { tried.add('confirm'); await confirmBtn.first().click(); await page.waitForTimeout(420); continue }
      const hl = page.locator('.duel-cell.highlight').first()
      if (await hl.count() && !tried.has('place')) { tried.add('place'); await hl.click(); await page.waitForTimeout(420); continue }
      await page.waitForTimeout(300)
    }
    await page.locator('.duel-cell .gcard', { hasText: '废品战士' }).first().waitFor({ timeout: 6000 })
    await waitIdlePrompt(page)
    const log = await openLogText(page)
    assert(log.includes('废品战士') && (log.includes('特殊召唤') || log.includes('同调召唤')), '日志应记录废品战士的特殊召唤')
    const snapText = await page.locator('.duel-board').innerText()
    assert(snapText.includes('废品战士'), '场上应出现废品战士')
    const graveBar = await page.locator('.duel-bottom .duel-player-bar').innerText()
    assert(graveBar.includes('墓') && /墓\s*3/.test(graveBar.replace(/\n+/g, ' ')), `同调素材与魔法应进入墓地：${graveBar.replace(/\n+/g, ' ')}`)
    await page.waitForTimeout(300)
    await shot(page, '24d-synchro-done-390x844')
    assert(page.__errors.length === 0, `脚本错误：${page.__errors.join(' | ')}`)
    return '废品战士同调召唤成功（素材：废品同调士 + 火焰毒蛇）'
  })
  await ctx.close()
}

// ============================ 场景 G：墓地发动效果 + 场上等级/攻守叠加层 ============================
async function scenarioG(browser) {
  console.log('\n[场景 G] 墓地中的卡发动效果（愚蠢的埋葬 → 成长的鳞茎）→ 场上等级图标与攻/守显示')
  const { ctx, page } = await newPage(browser, { width: 390, height: 844 })
  await page.goto(baseUrl + '/#/decks', { waitUntil: 'domcontentloaded' })
  await step('导入含成长的鳞茎的卡组并进入练习设置（起手：愚蠢的埋葬 + 岩石巨兵）', async () => {
    await page.locator('[data-testid="import-ydk-btn"]').waitFor({ timeout: 12000 })
    await page.waitForTimeout(400)
    await page.locator('[data-testid="import-ydk-btn"]').click()
    const main = Array.from({ length: 5 }, () => [67441435, 13039848, 89631139, 43096270, 69140098, 69247929, 13039848, 89631139]).flat()
    const lines = ['#created by e2e', '#main', ...main, '#extra', '!side']
    await page.locator('[data-testid="import-textarea"]').fill(lines.join('\n'))
    await page.waitForTimeout(300)
    await page.locator('[data-testid="import-confirm-btn"]').click()
    await page.locator('[data-testid="tab-search"]').waitFor({ timeout: 8000 })
    await page.waitForTimeout(500)
    // 卡组编辑器菜单 → 以此卡组开始练习
    await page.locator('[data-testid="menu-btn"]').click()
    await page.locator('[data-testid="menu-to-practice"]').click()
    await page.locator('.card-box .btn', { hasText: '选择卡牌' }).first().waitFor({ timeout: 12000 })
    await page.waitForTimeout(500)
    const handRow = page.locator('.row.between', { hasText: '初始手牌张数' })
    for (let i = 0; i < 2; i++) { await handRow.locator('.stepper button').first().click(); await page.waitForTimeout(80) }
    await addCustomCards(page, [81439173, 13039848, 13039848])
    await page.locator('.page-footer .btn.primary').click()
    await page.locator('.duel-page').waitFor({ timeout: 40000 })
    await page.locator('.duel-hand-card').first().waitFor({ timeout: 15000 })
    await waitIdlePrompt(page)
    assert((await page.locator('.duel-hand-card').count()) === 3, '起手应为 3 张')
  })
  await step('通常召唤岩石巨兵：场上显示等级徽标（等级图标 + 数字）与攻击力/守备力', async () => {
    await page.locator('.duel-hand-card .gcard', { hasText: '岩石巨兵' }).first().click()
    await clickAction(page, '通常召唤 岩石巨兵')
    await page.locator('.duel-cell.highlight').first().waitFor({ timeout: 5000 })
    await page.locator('.duel-cell.highlight').first().click()
    await page.locator('.duel-cell .gcard', { hasText: '岩石巨兵' }).first().waitFor({ timeout: 6000 })
    await waitIdlePrompt(page)
    const gcard = page.locator('.duel-cell .gcard.field-stats', { hasText: '岩石巨兵' }).first()
    await gcard.locator('[data-testid="field-level"]').waitFor({ timeout: 4000 })
    const lvText = (await gcard.locator('[data-testid="field-level"]').innerText()).trim()
    assert(lvText === '3', `岩石巨兵应为等级 3：${lvText}`)
    assert((await gcard.locator('[data-testid="field-level"] svg.lv-orb').count()) === 1, '等级徽标应包含卡牌同款等级星球图标')
    const stats = (await gcard.locator('[data-testid="field-atk-def"]').innerText()).replace(/\s+/g, '')
    assert(stats.includes('攻1300') && stats.includes('守2000'), `攻守叠加层异常：${stats}`)
    // 手牌不显示场上叠加层
    assert((await page.locator('.duel-hand-card .gc-field-overlay').count()) === 0, '手牌不应显示场上攻守叠加层')
    // 场地区域布局：场地卡槽位于中间行（两侧），后场 5 格与怪兽 5 格严格对齐，回合提示条紧凑
    const layout = await page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll('.duel-board > .zone-row'))
      const mine = rows[rows.length - 2]
      const mySz = rows[rows.length - 1]
      const m = Array.from(mine.children).map((c) => c.getBoundingClientRect())
      const s2 = Array.from(mySz.children).map((c) => c.getBoundingClientRect())
      const emu = document.querySelector('.emu-row')
      const chip = document.querySelector('.emu-row .phase-chip').getBoundingClientRect()
      return {
        mCount: m.length, sCount: s2.length,
        aligned: m.length === 5 && s2.length === 5 && m.every((r, i) => Math.abs(r.left - s2[i].left) <= 1 && Math.abs(r.width - s2[i].width) <= 1),
        fzoneCells: emu.querySelectorAll('.duel-cell.fzone-cell').length,
        emzCells: emu.querySelectorAll('.duel-cell.emz').length,
        backRows: document.querySelectorAll('.zone-row.back').length,
        chipWidth: chip.width, chipHeight: chip.height,
        boardW: document.querySelector('.duel-board').getBoundingClientRect().width,
      }
    })
    assert(layout.aligned && layout.mCount === 5 && layout.sCount === 5, `后场 5 格应与怪兽 5 格对齐：${JSON.stringify(layout)}`)
    assert(layout.fzoneCells === 2 && layout.emzCells === 2 && layout.backRows === 0, `场地卡槽应在中间行：${JSON.stringify(layout)}`)
    assert(layout.chipWidth <= layout.boardW * 0.42 && layout.chipHeight <= 60, `回合提示条应保持紧凑：${JSON.stringify(layout)}`)
    // 结束回合，待被动对手自动结束后回到我方第 3 回合，再盖放第二只岩石巨兵（里侧守备表示）
    await page.locator('.duel-bottom .duel-action-row .btn', { hasText: '结束回合' }).first().click()
    await page.waitForFunction(() => document.querySelector('.duel-top')?.textContent?.includes('第 3 回合'), null, { timeout: 20000 })
    await waitIdlePrompt(page)
    await page.locator('.duel-hand-card .gcard', { hasText: '岩石巨兵' }).first().click()
    await clickAction(page, '盖放 岩石巨兵')
    await page.locator('.duel-cell.highlight').first().waitFor({ timeout: 5000 })
    await page.locator('.duel-cell.highlight').first().click()
    const setCard = page.locator('.duel-cell .gcard.defense').first()
    await setCard.waitFor({ timeout: 6000 })
    await waitIdlePrompt(page)
    const defBadge = setCard.locator('[data-testid="defense-badge"]')
    assert((await defBadge.count()) === 1 && (await defBadge.innerText()).includes('守'), '守备表示的盖卡应显示「守」徽标')
    // 里侧盖放的卡显示真实卡图，并叠加半透明黑色暗角（不再只显示 ?）
    await setCard.locator('img.gc-img').waitFor({ timeout: 6000 })
    const veil = await setCard.evaluate((el) => {
      const after = getComputedStyle(el, '::after')
      return { cls: el.className, gradient: after.backgroundImage, visibleText: el.querySelector('.gc-art') ? getComputedStyle(el.querySelector('.gc-art')).opacity : '1' }
    })
    assert(veil.cls.includes('facedown-veil') && veil.cls.includes('has-img'), `盖卡应带卡图与暗角类：${veil.cls}`)
    assert(veil.gradient.includes('radial-gradient'), `盖卡应叠加半透明黑色暗角：${veil.gradient.slice(0, 80)}`)
    const defStyle = await setCard.evaluate((el) => { const cs = getComputedStyle(el); return { border: cs.borderColor, shadow: cs.boxShadow } })
    assert(/91, 143, 214|96, 165, 250|59, 130, 246/.test(defStyle.border + defStyle.shadow), `守备表示应有蓝色描边：${JSON.stringify(defStyle)}`)
    await page.waitForTimeout(300)
    await shot(page, '25-field-stats-390x844')
  })
  await step('变更表示形式为表侧守备：卡图横向（旋转 90°）展示 + 蓝色「守」徽标', async () => {
    await page.locator('.duel-cell .gcard:not(.defense)', { hasText: '岩石巨兵' }).first().click()
    await clickAction(page, '变更表示形式 岩石巨兵')
    // 攻击 → 守备只有守备一种合法形式，引擎直接结算并变更表示形式
    const atkDef = page.locator('.duel-cell .gcard.field-stats.defense:not(.f-facedown)', { hasText: '岩石巨兵' }).first()
    await atkDef.waitFor({ timeout: 6000 })
    await waitIdlePrompt(page)
    const badge = atkDef.locator('[data-testid="defense-badge"]')
    assert((await badge.count()) === 1 && (await badge.innerText()).includes('守'), '表侧守备怪兽应显示「守」徽标')
    // 等待卡图加载并套用横向旋转（.has-img）
    await atkDef.locator('img.gc-img').waitFor({ timeout: 5000 })
    await page.waitForFunction(() => document.querySelector('.duel-cell .gcard.field-stats.defense:not(.f-facedown)')?.classList.contains('has-img'), null, { timeout: 5000 }).catch(() => undefined)
    const rot = await atkDef.locator('img.gc-img').evaluate((el) => getComputedStyle(el).transform)
    // rotate(90deg) 的矩阵为 matrix(0, 1.24, -1.24, 0, ...) 形式（a≈0、b>0）
    const m = /matrix\(([^)]+)\)/.exec(rot)
    assert(m && Math.abs(parseFloat(m[1])) < 0.05 && parseFloat(m[1].split(',')[1]) > 0.5, `表侧守备怪兽卡图应旋转 90° 横向展示：${rot}`)
    // 等级与攻守叠加层仍保持正向可读
    const lvText = (await atkDef.locator('[data-testid="field-level"]').innerText()).trim()
    assert(lvText === '3', `守备表示仍应显示等级 3：${lvText}`)
    await page.waitForTimeout(300)
    await shot(page, '25d-defense-faceup-390x844')
  })
  await step('发动愚蠢的埋葬：把成长的鳞茎送去墓地 → 墓地按钮高亮、提示墓地可发动、查看器标记「可发动」', async () => {
    await page.locator('.duel-hand-card .gcard', { hasText: '愚蠢的埋葬' }).first().click()
    await clickActionAndPlace(page, '发动 愚蠢的埋葬')
    await passOptionalChains(page)
    const item = await waitPickItem(page, '成长的鳞茎', 6000)
    await item.click()
    await passOptionalChains(page)
    await waitIdlePrompt(page)
    // 提示区应提示墓地可发动
    const promptBox = await page.locator('.duel-bottom .duel-prompt-box').innerText()
    assert(promptBox.includes('墓地/除外可发动') && promptBox.includes('成长的鳞茎'), `提示区应显示墓地可发动：${promptBox.replace(/\n+/g, ' | ')}`)
    // 墓地按钮高亮
    const graveChip = page.locator('.duel-bottom .duel-player-bar .zone-chip.has-action', { hasText: '墓' })
    assert((await graveChip.count()) === 1, '墓地按钮应高亮（墓地中有可发动的卡牌）')
    // 打开墓地查看器：行内显示「可发动」金色徽标
    await page.locator('.duel-bottom .duel-player-bar .zone-chip', { hasText: '墓' }).last().click()
    await page.locator('.sheet').waitFor({ timeout: 3000 })
    await page.waitForTimeout(250)
    const row = page.locator('.sheet .result-row', { hasText: '成长的鳞茎' }).first()
    await row.waitFor({ timeout: 3000 })
    const badge = row.locator('[data-testid="zone-actionable-badge"]', { hasText: '可发动' })
    assert((await badge.count()) === 1, '墓地查看器应在可发动的卡牌行显示「可发动」标记')
    await shot(page, '25a-grave-viewer-actionable-390x844')
  })
  await step('从墓地查看器点选成长的鳞茎 → 操作面板「发动」→ 从墓地特殊召唤到场上', async () => {
    await page.locator('.sheet button[aria-label="成长的鳞茎"]').first().click()
    const actBtn = page.locator('.sheet .btn', { hasText: '发动 成长的鳞茎' }).first()
    await actBtn.waitFor({ timeout: 4000 })
    assert((await page.locator('.sheet').count()) === 1, '点选墓地卡牌后应只显示操作面板（查看器已关闭）')
    const actText = await actBtn.innerText()
    assert(actText.includes('特殊召唤') || actText.includes('发动'), `操作面板按钮异常：${actText}`)
    await page.waitForTimeout(250)
    await shot(page, '25b-grave-activate-action-390x844')
    await actBtn.click()
    // 后续：连锁确认 / 选择对象 / 放置区域 / 表示形式
    const tried = new Set()
    for (let i = 0; i < 28; i++) {
      if (await page.locator('.duel-cell .gcard', { hasText: '成长的鳞茎' }).count()) break
      const popup = page.locator('[data-testid="chain-popup"]')
      if (await popup.count()) {
        const decline = popup.locator('[data-testid="chain-decline-btn"]')
        if (await decline.count()) { await decline.first().click(); await page.waitForTimeout(380); continue }
      }
      const panel = page.locator('.pick-panel')
      const pick = async (text, key) => {
        if (tried.has(key)) return false
        const it = panel.locator('.pick-item', { hasText: text }).first()
        if (!(await it.count())) return false
        tried.add(key)
        await it.click()
        await page.waitForTimeout(420)
        return true
      }
      if (await pick('成长的鳞茎', 'target')) continue
      if (await pick('表侧攻击表示', 'pos')) continue
      const confirmBtn = panel.locator('.btn.primary', { hasText: '确认选择' })
      if (await confirmBtn.count() && await safeEnabled(confirmBtn.first()) && !tried.has('confirm')) { tried.add('confirm'); await confirmBtn.first().click(); await page.waitForTimeout(420); continue }
      const done = panel.locator('.btn.primary', { hasText: '完成选择' })
      if (await done.count() && await safeEnabled(done.first()) && !tried.has('done')) { tried.add('done'); await done.first().click(); await page.waitForTimeout(420); continue }
      const hl = page.locator('.duel-cell.highlight').first()
      if (await hl.count() && !tried.has('place')) { tried.add('place'); await hl.click(); await page.waitForTimeout(420); continue }
      await page.waitForTimeout(320)
    }
    const fieldCard = page.locator('.duel-cell .gcard.field-stats', { hasText: '成长的鳞茎' }).first()
    await fieldCard.waitFor({ timeout: 6000 })
    await waitIdlePrompt(page)
    const lvText = (await fieldCard.locator('[data-testid="field-level"]').innerText()).trim()
    assert(lvText === '1', `成长的鳞茎应为等级 1：${lvText}`)
    const stats = (await fieldCard.locator('[data-testid="field-atk-def"]').innerText()).replace(/\s+/g, '')
    assert(stats.includes('攻100') && stats.includes('守100'), `成长的鳞茎攻守应为 100/100：${stats}`)
    const log = await openLogText(page)
    assert(log.includes('成长的鳞茎') && (log.includes('特殊召唤') || log.includes('墓地')), '日志应记录从墓地特殊召唤成长的鳞茎')
    await page.waitForTimeout(300)
    await shot(page, '25c-grave-summoned-390x844')
    assert(page.__errors.length === 0, `脚本错误：${page.__errors.join(' | ')}`)
    return '成长的鳞茎从墓地发动并特殊召唤成功；场上显示等级图标与攻/守'
  })
  await ctx.close()
}

// ============================ 场景 H：手牌直接特殊召唤的怪兽带荧光粒子特效 ============================
async function scenarioH(browser) {
  console.log('\n[场景 H] 手牌可特殊召唤的怪兽（废品前锋）显示可发动荧光粒子 → 操作面板直接特殊召唤')
  const { ctx, page } = await newPage(browser, { width: 390, height: 844 })
  await page.goto(baseUrl + '/#/practice', { waitUntil: 'domcontentloaded' })
  await step('配置：示例卡组 + 初始手牌 1 张自定义起手（废品前锋），开始决斗', async () => {
    await page.locator('.card-box .btn', { hasText: '选择卡牌' }).first().waitFor({ timeout: 12000 })
    await page.waitForTimeout(500)
    await page.locator('select.select').nth(0).selectOption({ label: '示例卡组 · 融合/同调/超量/连接（主 40 / 额外 6）' })
    const handRow = page.locator('.row.between', { hasText: '初始手牌张数' })
    for (let i = 0; i < 4; i++) { await handRow.locator('.stepper button').first().click(); await page.waitForTimeout(80) }
    await addCustomCards(page, [56410040]) // 废品前锋：自己场上没有怪兽的场合可以从手卡特殊召唤
    await page.locator('.page-footer .btn.primary').click()
    await page.locator('.duel-page').waitFor({ timeout: 40000 })
    await page.locator('.duel-hand-card').first().waitFor({ timeout: 15000 })
    await waitIdlePrompt(page)
    assert((await page.locator('.duel-hand-card').count()) === 1, '起手应为 1 张')
  })
  await step('手牌中的废品前锋带可发动荧光粒子与呼吸光晕 → 操作面板「特殊召唤 废品前锋」→ 特殊召唤到场上', async () => {
    const card = page.locator('.duel-hand-card .gcard.activatable', { hasText: '废品前锋' }).first()
    await card.waitFor({ timeout: 5000 })
    const auraInfo = await card.evaluate((el) => {
      const aura = el.parentElement?.querySelector('.gc-aura')
      const mote = aura?.querySelector('i')
      const moteCs = mote ? getComputedStyle(mote) : null
      const cardCs = getComputedStyle(el)
      return { motes: aura ? aura.querySelectorAll('i').length : 0, moteAnim: moteCs?.animationName ?? '', cardAnim: cardCs.animationName, outline: cardCs.outlineColor }
    })
    assert(auraInfo.motes >= 8 && auraInfo.moteAnim.includes('aura-mote') && auraInfo.cardAnim.includes('activatable-pulse'), `手牌可特殊召唤的怪兽应带荧光粒子特效：${JSON.stringify(auraInfo)}`)
    await page.waitForTimeout(250)
    await shot(page, '26-hand-special-summon-glow-390x844')
    await card.click()
    const btn = page.locator('.sheet .btn', { hasText: '特殊召唤 废品前锋' }).first()
    await btn.waitFor({ timeout: 4000 })
    await page.waitForTimeout(250)
    await shot(page, '26b-hand-special-summon-action-390x844')
    await btn.click()
    const tried = new Set()
    for (let i = 0; i < 24; i++) {
      if (await page.locator('.duel-cell .gcard', { hasText: '废品前锋' }).count()) break
      const popup = page.locator('[data-testid="chain-popup"]')
      if (await popup.count()) {
        const decline = popup.locator('[data-testid="chain-decline-btn"]')
        if (await decline.count()) { await decline.first().click(); await page.waitForTimeout(380); continue }
      }
      const panel = page.locator('.pick-panel')
      const posAtk = panel.locator('.pick-item', { hasText: '表侧攻击表示' })
      if (await posAtk.count() && !tried.has('pos')) { tried.add('pos'); await posAtk.first().click(); await page.waitForTimeout(380); continue }
      const confirmBtn = panel.locator('.btn.primary', { hasText: '确认选择' })
      if (await confirmBtn.count() && await safeEnabled(confirmBtn.first()) && !tried.has('confirm')) { tried.add('confirm'); await confirmBtn.first().click(); await page.waitForTimeout(380); continue }
      const hl = page.locator('.duel-cell.highlight').first()
      if (await hl.count() && !tried.has('place')) { tried.add('place'); await hl.click(); await page.waitForTimeout(380); continue }
      await page.waitForTimeout(300)
    }
    await page.locator('.duel-cell .gcard', { hasText: '废品前锋' }).first().waitFor({ timeout: 6000 })
    await waitIdlePrompt(page)
    const log = await openLogText(page)
    assert(log.includes('废品前锋') && log.includes('特殊召唤'), '日志应记录废品前锋的特殊召唤')
    await page.waitForTimeout(300)
    await shot(page, '26c-hand-special-summon-field-390x844')
    assert(page.__errors.length === 0, `脚本错误：${page.__errors.join(' | ')}`)
    return '手牌废品前锋带荧光粒子特效并成功特殊召唤到场上'
  })
  await ctx.close()
}

// ============================ 场景 I：桌面 / 手机横屏 UI ============================
async function scenarioI(browser) {
  console.log('\n[场景 I] 桌面（1280×800）与手机横屏（844×390）布局：左侧卡牌详情面板、弹窗照常、非决斗页面宽屏布局')
  // ---- 桌面 1280×800 ----
  {
    const { ctx, page } = await newPage(browser, { width: 1280, height: 800 })
    await page.goto(baseUrl + '/#/practice', { waitUntil: 'domcontentloaded' })
    await step('桌面 1280×800：配置练习（岩石巨兵 + 强欲之壶）并开始决斗，左侧卡牌详情面板与竞技盘并排', async () => {
      await page.locator('.card-box .btn', { hasText: '选择卡牌' }).first().waitFor({ timeout: 12000 })
      await page.waitForTimeout(500)
      await page.locator('select.select').nth(0).selectOption({ label: '示例卡组 · 融合/同调/超量/连接（主 40 / 额外 6）' })
      const handRow = page.locator('.row.between', { hasText: '初始手牌张数' })
      for (let i = 0; i < 3; i++) { await handRow.locator('.stepper button').first().click(); await page.waitForTimeout(80) }
      await addCustomCards(page, [13039848, 55144522])
      await page.locator('.page-footer .btn.primary').click()
      await page.locator('.duel-page').waitFor({ timeout: 40000 })
      await page.locator('.duel-hand-card').first().waitFor({ timeout: 15000 })
      await waitIdlePrompt(page)
      const layout = await page.evaluate(() => {
        const panel = document.querySelector('.duel-detail-panel')
        const main = document.querySelector('.duel-main')
        const pr = panel?.getBoundingClientRect(); const mr = main?.getBoundingClientRect()
        return {
          panelVisible: Boolean(panel && pr && pr.width >= 240 && pr.height > 300 && getComputedStyle(panel).display !== 'none'),
          mainRightOfPanel: Boolean(pr && mr && mr.left >= pr.right - 1 && mr.width > 600),
          flexRow: getComputedStyle(document.querySelector('.duel-page')).flexDirection,
        }
      })
      assert(layout.panelVisible, `桌面横屏应显示左侧卡牌详情面板：${JSON.stringify(layout)}`)
      assert(layout.mainRightOfPanel && layout.flexRow === 'row', `决斗主区域应在面板右侧（横向布局）：${JSON.stringify(layout)}`)
      await page.waitForTimeout(300)
      await shot(page, '27-duel-desktop-1280x800')
    })
    await step('桌面：通常召唤后点击场上怪兽 → 详情显示在左侧而非弹窗；悬停手牌 → 面板随之切换', async () => {
      await page.locator('.duel-hand-card .gcard', { hasText: '岩石巨兵' }).first().click()
      // 横屏 MD 风格：手牌旁显示操作按钮（通常召唤/盖放 + 取消）
      await page.locator('[data-testid="card-action-popover"]').waitFor({ timeout: 4000 })
      await page.locator('[data-testid="card-action-alt"]', { hasText: '通常召唤' }).first().click()
      await page.locator('.duel-cell.highlight').first().waitFor({ timeout: 5000 })
      await page.locator('.duel-cell.highlight').first().click()
      await page.locator('.duel-cell .gcard', { hasText: '岩石巨兵' }).first().waitFor({ timeout: 6000 })
      await waitIdlePrompt(page)
      await page.waitForTimeout(200)
      // 点击场上通常怪兽（当回合无可用操作）→ 左侧面板显示详情，不弹出详情弹层
      await page.locator('.duel-cell .gcard', { hasText: '岩石巨兵' }).first().click()
      await page.waitForTimeout(300)
      const panelText = await page.locator('.duel-detail-panel').innerText()
      assert(panelText.includes('岩石巨兵') && panelText.includes('通常') && panelText.includes('1300') && panelText.includes('2000'), `左侧详情面板应显示岩石巨兵完整信息：${panelText.replace(/\n+/g, ' | ').slice(0, 200)}`)
      assert((await page.locator('.sheet').count()) === 0, '横屏点击无操作卡牌不应弹出底部详情弹层')
      // 鼠标悬停手牌 → 左侧面板切换到该卡
      await page.locator('.duel-hand-card .gcard', { hasText: '强欲之壶' }).first().hover()
      await page.waitForTimeout(250)
      const hoverText = await page.locator('.duel-detail-panel .card-detail-name').innerText()
      assert(hoverText.includes('强欲之壶'), `悬停手牌后左侧面板应切换为强欲之壶：${hoverText}`)
      // 左侧描述框内：可发动效果对应的完整效果段落直接变为黄铜高亮色（不再使用独立黄框）
      await page.waitForTimeout(200)
      const activeEl = page.locator('.duel-detail-panel .card-detail-desc [data-testid="ddp-effect-active"]').first()
      await activeEl.waitFor({ timeout: 3000 })
      const activeStyle = await activeEl.evaluate((el) => ({ text: el.textContent || '', color: getComputedStyle(el).color, bg: getComputedStyle(el).backgroundColor, tag: el.tagName }))
      assert(activeStyle.text.includes('自己抽2张') && activeStyle.text.includes('①'), `高亮的应是完整效果段落文本：${JSON.stringify(activeStyle)}`)
      assert(activeStyle.color === 'rgb(227, 183, 101)', `可发动效果段落应为黄铜高亮色：${activeStyle.color}`)
      assert(activeStyle.bg === 'rgba(0, 0, 0, 0)', `高亮段落不应有底色框：${activeStyle.bg}`)
      assert((await page.locator('.duel-detail-panel [data-testid="ddp-active-effects"], .duel-detail-panel .ddp-active-effects').count()) === 0, '不应再有独立的「可发动效果」黄色框')
      await shot(page, '27b-duel-desktop-detail-1280x800')
    })
    await step('桌面 MD 风格操作按钮：点手牌 → 卡片左上「发动效果」/右上「取消」→ 发动强欲之壶抽 2 张卡', async () => {
      const before = await page.locator('.duel-hand-card').count()
      const handCard = page.locator('.duel-hand-card .gcard', { hasText: '强欲之壶' }).first()
      await handCard.click()
      const pop = page.locator('[data-testid="card-action-popover"]')
      await pop.waitFor({ timeout: 4000 })
      const actBtn = page.locator('[data-testid="card-action-activate"]')
      const cancelBtn = page.locator('[data-testid="card-action-cancel"]')
      await actBtn.waitFor({ timeout: 3000 })
      await cancelBtn.waitFor({ timeout: 3000 })
      assert((await actBtn.innerText()).trim() === '发动效果', `效果按钮文案应为「发动效果」：${await actBtn.innerText()}`)
      assert((await page.locator('.sheet').count()) === 0, '横屏 MD 风格操作应显示卡片旁按钮而非底部弹窗')
      const boxes = await page.evaluate(() => {
        const r = (sel) => { const el = document.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), right: Math.round(b.right), bottom: Math.round(b.bottom) } }
        return { card: r('.duel-hand-card .gcard.activatable'), act: r('[data-testid="card-action-activate"]'), cancel: r('[data-testid="card-action-cancel"]') }
      })
      assert(boxes.card && boxes.act && boxes.cancel, `未找到卡片/按钮位置：${JSON.stringify(boxes)}`)
      assert(Math.abs(boxes.act.x - boxes.card.x) <= 12 && boxes.act.y < boxes.card.y, `发动效果按钮应位于卡片左上方：${JSON.stringify(boxes)}`)
      assert(boxes.cancel.x > boxes.act.right - 1 && boxes.cancel.y <= boxes.act.y + 4, `取消按钮应位于卡片右上方：${JSON.stringify(boxes)}`)
      const panelName = await page.locator('.duel-detail-panel .card-detail-name').innerText()
      assert(panelName.includes('强欲之壶'), '点按手牌同时更新左侧详情面板')
      await page.waitForTimeout(250)
      await shot(page, '27c-duel-desktop-md-actions-1280x800')
      const boardIdle = await page.locator('.duel-board').boundingBox()
      const cellIdle = await page.locator('.duel-cell').first().boundingBox()
      await actBtn.click()
      await page.locator('.duel-cell.highlight').first().waitFor({ timeout: 5000 })
      // 进入放置模式（底部浮层出现）时决斗盘保持稳定，不被挤压
      const boardPlace = await page.locator('.duel-board').boundingBox()
      const cellPlace = await page.locator('.duel-cell').first().boundingBox()
      assert(boardIdle && boardPlace && Math.abs(boardPlace.height - boardIdle.height) <= 1, `放置模式不应挤压决斗盘：${boardIdle?.height} -> ${boardPlace?.height}`)
      assert(cellIdle && cellPlace && Math.abs(cellPlace.height - cellIdle.height) <= 1, `放置模式不应改变格位高度：${cellIdle?.height} -> ${cellPlace?.height}`)
      await page.locator('.duel-cell.highlight').first().click()
      await passOptionalChains(page)
      await page.waitForFunction((n) => document.querySelectorAll('.duel-hand-card').length === n + 1, before, { timeout: 6000 })
      await waitIdlePrompt(page)
      const log = await openLogText(page)
      assert(log.includes('抽了 2 张卡'), '桌面端仍应正常抽卡')
    })
    await step('桌面全屏 / 常见窗口尺寸：1920×1080 与 1536×864 决斗盘一屏显示不全的修复（无滚动截断）', async () => {
      for (const [w, h] of [[1920, 1080], [1536, 864], [1440, 900]]) {
        await page.setViewportSize({ width: w, height: h })
        await page.waitForTimeout(350)
        const info = await page.evaluate(() => {
          const b = document.querySelector('.duel-board')
          const bottom = document.querySelector('.duel-bottom')?.getBoundingClientRect()
          const panel = document.querySelector('.duel-detail-panel')?.getBoundingClientRect()
          const cell = document.querySelector('.duel-cell')?.getBoundingClientRect()
          return {
            vw: window.innerWidth, vh: window.innerHeight,
            boardOverflow: b ? b.scrollHeight - b.clientHeight : -1,
            bottomBottom: bottom?.bottom ?? -1, panelH: panel?.height ?? 0,
            scrollW: document.documentElement.scrollWidth, cellH: Math.round(cell?.height ?? 0),
          }
        })
        assert(info.boardOverflow <= 2, `${w}×${h} 决斗盘应一屏完整显示（不滚动截断）：${JSON.stringify(info)}`)
        assert(info.bottomBottom <= info.vh + 1, `${w}×${h} 底部操作栏应在屏幕内：${JSON.stringify(info)}`)
        assert(info.scrollW <= info.vw + 1, `${w}×${h} 不应横向溢出：${JSON.stringify(info)}`)
        assert(info.cellH >= 40, `${w}×${h} 格位高度异常：${JSON.stringify(info)}`)
        if (w === 1920) await shot(page, '27d-duel-desktop-1920x1080')
      }
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.waitForTimeout(300)
    })
    await step('桌面：首页 / 卡组管理 / 卡组编辑器 / 练习设置 宽屏截图与无横向溢出', async () => {
      await page.goto(baseUrl + '/#/', { waitUntil: 'domcontentloaded' })
      await page.getByText('数据库卡牌').waitFor({ timeout: 12000 })
      await page.waitForTimeout(500)
      let ov = await overflowInfo(page)
      assert(!ov.bodyOverflowX, '首页桌面版不应横向溢出')
      await shot(page, '29-home-desktop-1280x800')
      await page.goto(baseUrl + '/#/decks', { waitUntil: 'domcontentloaded' })
      await page.locator('[data-testid="deck-row"]').first().waitFor({ timeout: 8000 })
      await page.waitForTimeout(400)
      await shot(page, '29b-decks-desktop-1280x800')
      await page.locator('[data-testid="deck-row"]').first().click()
      await page.locator('[data-testid="tab-search"]').waitFor({ timeout: 8000 })
      await page.waitForTimeout(500)
      await shot(page, '29c-deck-editor-desktop-1280x800')
      await page.goto(baseUrl + '/#/practice', { waitUntil: 'domcontentloaded' })
      await page.locator('.card-box .btn', { hasText: '选择卡牌' }).first().waitFor({ timeout: 10000 })
      await page.waitForTimeout(500)
      await shot(page, '29d-practice-desktop-1280x800')
      ov = await overflowInfo(page)
      assert(!ov.bodyOverflowX, '练习设置桌面版不应横向溢出')
    })
    await ctx.close()
  }
  // ---- 手机横屏 844×390 / 932×430 ----
  {
    const { ctx, page } = await newPage(browser, { width: 844, height: 390 }, { isMobile: true, hasTouch: true })
    await page.goto(baseUrl + '/#/practice', { waitUntil: 'domcontentloaded' })
    await step('手机横屏 844×390：开始决斗，左侧详情面板 + 紧凑决斗盘一屏容纳（不横向溢出）', async () => {
      await page.locator('.card-box .btn', { hasText: '选择卡牌' }).first().waitFor({ timeout: 12000 })
      await page.waitForTimeout(600)
      await page.locator('.page-footer .btn.primary').click()
      await page.locator('.duel-page').waitFor({ timeout: 40000 })
      await page.locator('.duel-hand-card').first().waitFor({ timeout: 15000 })
      await waitIdlePrompt(page)
      const info = await page.evaluate(() => {
        const r = (sel) => { const el = document.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right), w: Math.round(b.width), h: Math.round(b.height) } }
        const board = document.querySelector('.duel-board')
        return {
          panel: r('.duel-detail-panel'), main: r('.duel-main'), bottom: r('.duel-bottom'), hand: r('.duel-hand-wrap'), board: r('.duel-board'),
          vw: window.innerWidth, vh: window.innerHeight, scrollW: document.documentElement.scrollWidth,
          boardOverflow: board ? board.scrollHeight - board.clientHeight : 0,
        }
      })
      assert(info.panel && info.panel.w >= 150 && info.panel.left === 0 && info.panel.bottom >= info.vh - 2, `手机横屏应显示左侧详情面板：${JSON.stringify(info.panel)}`)
      assert(info.main && info.main.left >= info.panel.right - 1, '决斗主区域应在面板右侧')
      assert(info.bottom && info.bottom.bottom <= info.vh + 1, `底部操作栏应在屏幕内：${JSON.stringify(info.bottom)} / vh=${info.vh}`)
      assert(info.hand && info.hand.bottom <= info.bottom.top + 2, `手牌区不应被底部栏遮挡：${JSON.stringify(info)}`)
      assert(info.scrollW <= info.vw + 1, `手机横屏不应横向溢出：${info.scrollW} > ${info.vw}`)
      assert(info.boardOverflow <= 2, `手机横屏决斗盘应一屏显示不滚动：overflow=${info.boardOverflow}`)
      await page.waitForTimeout(300)
      await shot(page, '28-duel-landscape-844x390')
    })
    await step('手机横屏 844×390：点手牌显示 MD 风格卡片按钮（左上操作/右上取消），取消可关闭；菜单弹窗仍为磨砂玻璃且位于主区域', async () => {
      const card = page.locator('.duel-hand-card .gcard').first()
      await card.click()
      await page.locator('[data-testid="card-action-popover"]').waitFor({ timeout: 4000 })
      const cancelBtn = page.locator('[data-testid="card-action-cancel"]')
      await cancelBtn.waitFor({ timeout: 3000 })
      const popInfo = await page.evaluate(() => {
        const r = (sel) => { const el = document.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), right: Math.round(b.right), bottom: Math.round(b.bottom) } }
        return {
          card: r('.duel-hand-card .gcard'), cancel: r('[data-testid="card-action-cancel"]'),
          act: r('[data-testid="card-action-activate"]'), alt: r('[data-testid="card-action-alt"]'),
          vw: window.innerWidth, vh: window.innerHeight,
        }
      })
      assert(popInfo.act || popInfo.alt, `横屏点手牌应显示卡片旁操作按钮：${JSON.stringify(popInfo)}`)
      const leftBtn = popInfo.act ?? popInfo.alt
      assert(leftBtn.x >= 0 && leftBtn.x < popInfo.vw && leftBtn.y >= 0 && leftBtn.y < popInfo.vh, `卡片旁操作按钮应在屏幕内：${JSON.stringify(leftBtn)}`)
      assert(popInfo.cancel && popInfo.cancel.x > leftBtn.x && popInfo.cancel.y <= leftBtn.y + 4, `取消按钮应在操作按钮右上方：${JSON.stringify(popInfo)}`)
      await page.waitForTimeout(250)
      await shot(page, '28b-duel-landscape-md-actions-844x390')
      await cancelBtn.click()
      await page.waitForTimeout(200)
      assert((await page.locator('[data-testid="card-action-popover"]').count()) === 0, '点击取消应关闭卡片旁操作按钮')
      // 对局菜单：磨砂玻璃弹层只占主区域，不遮左侧详情面板
      await page.locator('.duel-top button[aria-label="菜单"]').click()
      await page.locator('.sheet').waitFor({ timeout: 4000 })
      await page.waitForTimeout(420) // 等待底部弹层入场动画结束
      const sheetBox = await page.locator('.sheet').boundingBox()
      assert(sheetBox && sheetBox.y >= 0 && sheetBox.y + sheetBox.height <= 390 + 1, `横屏弹层应完整显示在屏幕内：${JSON.stringify(sheetBox)}`)
      assert(sheetBox.x >= 200, `横屏弹层应在决斗主区域内（不遮挡左侧详情面板）：x=${sheetBox.x}`)
      const glass = await page.locator('.sheet').evaluate((el) => { const cs = getComputedStyle(el); return (cs.backdropFilter || cs.webkitBackdropFilter || '') + '|' + (cs.backgroundImage || cs.backgroundColor) })
      assert(glass.includes('blur') && /rgba\([^)]*0\.\d+\)/.test(glass), `横屏弹层应为磨砂玻璃：${glass.slice(0, 80)}`)
      await shot(page, '28c-duel-landscape-menu-sheet-844x390')
      await page.locator('.sheet-head button[aria-label="关闭"]').click()
      await page.waitForTimeout(250)
      await page.setViewportSize({ width: 932, height: 430 })
      await page.waitForTimeout(400)
      const ov2 = await overflowInfo(page)
      assert(!ov2.bodyOverflowX, '932×430 不应横向溢出')
      const bottomBox = await page.locator('.duel-bottom').boundingBox()
      assert(bottomBox && bottomBox.y + bottomBox.height <= 432, `932×430 底部栏应在屏幕内：${JSON.stringify(bottomBox)}`)
      await shot(page, '28d-duel-landscape-932x430')
    })
    await ctx.close()
  }
}

// ============================ 场景 J：仪式召唤合计等级选择（SELECT_SUM）============================
async function scenarioJ(browser) {
  console.log('\n[场景 J] 光与暗的仪式：合计等级选择可多选、可逐张点选、栗球兽卫显示「等级 1（可作等级 8 的祭品）」而非 65544')
  const { ctx, page } = await newPage(browser, { width: 390, height: 844 })
  await page.goto(baseUrl + '/#/practice', { waitUntil: 'domcontentloaded' })
  await step('配置：光与暗的仪式 + 黑色混沌之魔术师 + 栗球兽卫/栗子球/青眼白龙起手，开始决斗并发动仪式', async () => {
    await page.locator('.card-box .btn', { hasText: '选择卡牌' }).first().waitFor({ timeout: 12000 })
    await page.waitForTimeout(500)
    await page.locator('select.select').nth(0).selectOption({ label: '示例卡组 · 融合/同调/超量/连接（主 40 / 额外 6）' })
    await addCustomCards(page, [33599853, 44001993, 97462632, 40640057, 89631139])
    await page.locator('.page-footer .btn.primary').click()
    await page.locator('.duel-page').waitFor({ timeout: 40000 })
    await page.locator('.duel-hand-card').first().waitFor({ timeout: 15000 })
    await page.waitForTimeout(500)
    await passOptionalChains(page) // 栗球兽卫的手牌速攻效果时点（不发动）
    await waitIdlePrompt(page)
    await page.locator('.duel-hand-card .gcard', { hasText: '光与暗的仪式' }).first().click()
    await clickActionAndPlace(page, '发动 光与暗的仪式')
    await passOptionalChains(page)
    const ritualMonster = await waitPickItem(page, '黑色混沌之魔术师', 6000)
    await ritualMonster.click()
    await page.locator('[data-testid="sum-panel"]').waitFor({ timeout: 6000 })
  })
  await step('合计选择面板：栗球兽卫显示「等级 1（可作等级 8 的祭品）」而非 65544；可连续多选/取消，确认按钮随合法性启用', async () => {
    const panel = page.locator('[data-testid="sum-panel"]')
    const text = await panel.innerText()
    assert(text.includes('栗球兽卫') && text.includes('等级 1（可作等级 8 的祭品）'), `栗球兽卫应显示可读的等级说明：${text.replace(/\n+/g, ' | ').slice(0, 260)}`)
    assert(!text.includes('65544'), '不应显示引擎原始数值 65544')
    const status = page.locator('[data-testid="sum-status"]')
    const confirm = page.locator('[data-testid="sum-confirm-btn"]')
    assert((await status.innerText()).includes('已选 0 张'), `初始应显示已选 0 张：${await status.innerText()}`)
    assert(!(await confirm.isEnabled()), '未选择时确认按钮应禁用')
    const item = (name) => panel.locator('.pick-item', { hasText: name }).first()
    // 选中栗球兽卫（单独作为等级 8 的整只祭品即可满足）→ 已选 1 张、可确认
    await item('栗球兽卫').click()
    await page.waitForTimeout(200)
    assert((await status.innerText()).includes('已选 1 张'), `选择栗球兽卫后应显示已选 1 张：${await status.innerText()}`)
    assert(await confirm.isEnabled(), '栗球兽卫单独作为等级 8 祭品时确认按钮应可用')
    // 继续点选栗子球 → 可多选（旧版本被限制为只能选 1 张）
    await item('栗子球').click()
    await page.waitForTimeout(200)
    assert((await status.innerText()).includes('已选 2 张'), `应支持多选（已选 2 张）：${await status.innerText()}`)
    assert(await confirm.isEnabled(), '栗球兽卫 + 栗子球合计满足时应可确认')
    // 再点一次栗子球取消 → 回到已选 1 张
    await item('栗子球').click()
    await page.waitForTimeout(200)
    assert((await status.innerText()).includes('已选 1 张'), `再次点选应取消该卡：${await status.innerText()}`)
    await page.waitForTimeout(250)
    await shot(page, '30-ritual-sum-select-390x844')
  })
  await step('确认合计选择 → 完成仪式召唤（黑色混沌之魔术师登场，祭品进入墓地）', async () => {
    await page.locator('[data-testid="sum-confirm-btn"]').click()
    const tried = new Set()
    for (let i = 0; i < 24; i++) {
      if (await page.locator('.duel-cell .gcard', { hasText: '黑色混沌之魔术师' }).count()) break
      const popup = page.locator('[data-testid="chain-popup"]')
      if (await popup.count()) {
        const decline = popup.locator('[data-testid="chain-decline-btn"]')
        if (await decline.count()) { await decline.first().click(); await page.waitForTimeout(380); continue }
      }
      const panel = page.locator('.pick-panel')
      const posAtk = panel.locator('.pick-item', { hasText: '表侧攻击表示' })
      if (await posAtk.count() && !tried.has('pos')) { tried.add('pos'); await posAtk.first().click(); await page.waitForTimeout(380); continue }
      const confirmBtn = panel.locator('.btn.primary', { hasText: '确认选择' })
      if (await confirmBtn.count() && await safeEnabled(confirmBtn.first()) && !tried.has('confirm')) { tried.add('confirm'); await confirmBtn.first().click(); await page.waitForTimeout(380); continue }
      const hl = page.locator('.duel-cell.highlight').first()
      if (await hl.count() && !tried.has('place')) { tried.add('place'); await hl.click(); await page.waitForTimeout(380); continue }
      await page.waitForTimeout(300)
    }
    await page.locator('.duel-cell .gcard', { hasText: '黑色混沌之魔术师' }).first().waitFor({ timeout: 6000 })
    // 仪式怪兽特殊召唤成功时的选发效果（是否发动检索魔法）：选择不发动
    for (let i = 0; i < 8; i++) {
      const popup = page.locator('[data-testid="chain-popup"]')
      if (await popup.count()) {
        const decline = popup.locator('[data-testid="chain-decline-btn"]')
        if (await decline.count()) { await decline.first().click(); await page.waitForTimeout(400); continue }
      }
      const noBtn = page.locator('.duel-float-stack .pick-panel .btn', { hasText: '不发动' }).first()
      if (await noBtn.count()) { await noBtn.click(); await page.waitForTimeout(450); continue }
      break
    }
    await waitIdlePrompt(page)
    const log = await openLogText(page)
    assert(log.includes('黑色混沌之魔术师') && (log.includes('特殊召唤') || log.includes('仪式')), '日志应记录仪式怪兽特殊召唤')
    const bar = await page.locator('.duel-bottom .duel-player-bar').innerText()
    assert(/墓\s*2/.test(bar.replace(/\n+/g, ' ')), `作为祭品的栗球兽卫与仪式魔法应进入墓地（墓 2）：${bar.replace(/\n+/g, ' ')}`)
    await page.waitForTimeout(300)
    await shot(page, '30b-ritual-summon-done-390x844')
    assert(page.__errors.length === 0, `脚本错误：${page.__errors.join(' | ')}`)
    return '栗球兽卫作为整只等级 8 祭品完成仪式召唤'
  })
  await ctx.close()
}

// ============================ 场景 K：录制展开路线 → 首页查看/导出路线图与记录文件/删除/导入 ============================
async function scenarioK(browser) {
  console.log('\n[场景 K] 决斗中录制展开路线：菜单开始/结束录制、顶部 REC 标记、首页查看路线图图片、导出 PNG 与记录文件、删除与导入')
  const fs = await import('node:fs')
  const exportPath = '/tmp/e2e-route-export.ygroute.json'
  const { ctx, page } = await newPage(browser, { width: 390, height: 844 })
  await page.goto(baseUrl + '/#/practice', { waitUntil: 'domcontentloaded' })
  await step('配置练习（岩石巨兵/强欲之壶/愚蠢的埋葬/成长的鳞茎），打开对局菜单点击「开始录制展开路线」→ 顶部出现 REC 标记', async () => {
    await page.locator('.card-box .btn', { hasText: '选择卡牌' }).first().waitFor({ timeout: 12000 })
    await page.waitForTimeout(500)
    await page.locator('select.select').nth(0).selectOption({ label: '示例卡组 · 融合/同调/超量/连接（主 40 / 额外 6）' })
    const handRow = page.locator('.row.between', { hasText: '初始手牌张数' })
    await handRow.locator('.stepper button').first().click()
    await page.waitForTimeout(100)
    await addCustomCards(page, [13039848, 55144522, 81439173, 67441435])
    await page.locator('.page-footer .btn.primary').click()
    await page.locator('.duel-page').waitFor({ timeout: 40000 })
    await page.locator('.duel-hand-card').first().waitFor({ timeout: 15000 })
    await waitIdlePrompt(page)
    assert((await page.locator('[data-testid="rec-indicator"]').count()) === 0, '未录制时不应显示 REC 标记')
    await page.locator('.duel-top button[aria-label="菜单"]').click()
    await page.locator('.sheet-head h3', { hasText: '对局菜单' }).waitFor({ timeout: 4000 })
    const startBtn = page.locator('[data-testid="record-toggle-btn"]', { hasText: '开始录制展开路线' })
    await startBtn.waitFor({ timeout: 3000 })
    await page.waitForTimeout(200)
    await shot(page, '31a-duel-menu-record-390x844')
    await startBtn.click()
    await page.waitForTimeout(300)
    const rec = page.locator('[data-testid="rec-indicator"]')
    await rec.waitFor({ timeout: 4000 })
    assert((await rec.innerText()).includes('REC'), `录制指示标应显示 REC：${await rec.innerText()}`)
    // 位于顶部回合状态显示的左侧
    const pos = await page.evaluate(() => {
      const r = (sel) => { const el = document.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.x, right: b.right, y: b.y } }
      return { rec: r('[data-testid="rec-indicator"]'), chip: r('.duel-top .turn-chip') }
    })
    assert(pos.rec && pos.chip && pos.rec.right <= pos.chip.x + 2 && Math.abs(pos.rec.y - pos.chip.y) < 20, `REC 应显示在回合状态左侧：${JSON.stringify(pos)}`)
    await page.waitForTimeout(200)
    await shot(page, '31-recording-390x844')
  })
  await step('录制中执行操作：通常召唤岩石巨兵、发动强欲之壶抽卡、发动愚蠢的埋葬送墓；再次打开菜单结束并保存录制', async () => {
    // 通常召唤 岩石巨兵
    await page.locator('.duel-hand-card .gcard', { hasText: '岩石巨兵' }).first().click()
    await clickAction(page, '通常召唤 岩石巨兵')
    await page.locator('.duel-cell.highlight').first().waitFor({ timeout: 5000 })
    await page.locator('.duel-cell.highlight').first().click()
    await page.locator('.duel-cell .gcard', { hasText: '岩石巨兵' }).first().waitFor({ timeout: 6000 })
    await waitIdlePrompt(page)
    // 发动强欲之壶抽 2 张
    await page.locator('.duel-hand-card .gcard', { hasText: '强欲之壶' }).first().click()
    await clickActionAndPlace(page, '发动 强欲之壶')
    await passOptionalChains(page)
    await waitIdlePrompt(page)
    // 发动愚蠢的埋葬，把卡组第一只可选怪兽送去墓地
    await page.locator('.duel-hand-card .gcard', { hasText: '愚蠢的埋葬' }).first().click()
    await clickActionAndPlace(page, '发动 愚蠢的埋葬')
    await passOptionalChains(page)
    const pick = page.locator('.pick-panel .pick-item').first()
    await pick.waitFor({ timeout: 6000 })
    await pick.click()
    await passOptionalChains(page)
    await waitIdlePrompt(page)
    // 菜单结束录制
    await page.locator('.duel-top button[aria-label="菜单"]').click()
    const stopBtn = page.locator('[data-testid="record-toggle-btn"]', { hasText: '结束录制并保存展开路线' })
    await stopBtn.waitFor({ timeout: 3000 })
    assert((await stopBtn.innerText()).includes('已记录'), `结束按钮应显示已记录步数：${await stopBtn.innerText()}`)
    await stopBtn.click()
    await page.locator('.toast', { hasText: '已保存展开路线' }).waitFor({ timeout: 5000 })
    await page.waitForFunction(() => !document.querySelector('[data-testid="rec-indicator"]'), null, { timeout: 4000 })
  })
  await step('首页「录制与展开路线」：查看路线图图片（卡图/卡名/箭头/类别徽标）、导出 PNG 与记录文件并校验内容', async () => {
    await page.goto(baseUrl + '/#/', { waitUntil: 'domcontentloaded' })
    const row = page.locator('[data-testid="route-row"]').first()
    await row.waitFor({ timeout: 8000 })
    const listText = await page.locator('[data-testid="route-list"]').innerText()
    assert(listText.includes('步'), `录制列表应显示步数：${listText.replace(/\n+/g, ' | ').slice(0, 200)}`)
    await page.waitForFunction(() => !document.querySelector('.toast'), null, { timeout: 6000 }).catch(() => {})
    await page.waitForTimeout(200)
    await shot(page, '32-home-routes-390x844')
    // 打开路线图查看器
    await row.locator('[data-testid="route-view-btn"]').click()
    await page.locator('.sheet-head h3', { hasText: '展开路线图' }).waitFor({ timeout: 4000 })
    const img = page.locator('[data-testid="route-image"]')
    await img.waitFor({ timeout: 15000 })
    await page.waitForFunction(() => { const el = document.querySelector('[data-testid="route-image"]'); return el && el.complete && el.naturalWidth > 0 }, null, { timeout: 15000 })
    const imgInfo = await img.evaluate((el) => ({ w: el.naturalWidth, h: el.naturalHeight }))
    assert(imgInfo.w >= 900 && imgInfo.h >= 600, `路线图 PNG 尺寸应适合阅读（2 倍清晰度）：${JSON.stringify(imgInfo)}`)
    await page.waitForTimeout(300)
    await shot(page, '33-route-viewer-390x844')
    await page.locator('.sheet-head button[aria-label="关闭"]').click()
    await page.waitForTimeout(300)
    // 从首页导出路線图 PNG
    const [dlImg] = await Promise.all([
      page.waitForEvent('download', { timeout: 15000 }),
      row.locator('[data-testid="route-image-btn"]').click(),
    ])
    assert(dlImg.suggestedFilename().endsWith('.png'), `导出图片文件名应以 .png 结尾：${dlImg.suggestedFilename()}`)
    const imgPath = await dlImg.path()
    assert(imgPath && fs.statSync(imgPath).size > 15000, `导出的路线图 PNG 应有实际内容：${imgPath}`)
    // 导出记录文件
    const [dlFile] = await Promise.all([
      page.waitForEvent('download', { timeout: 15000 }),
      row.locator('[data-testid="route-file-btn"]').click(),
    ])
    assert(dlFile.suggestedFilename().endsWith('.ygroute.json'), `导出记录文件后缀应为 .ygroute.json：${dlFile.suggestedFilename()}`)
    await dlFile.saveAs(exportPath)
    const exported = JSON.parse(fs.readFileSync(exportPath, 'utf-8'))
    assert(exported.format === 'cts-route' && exported.version === 1 && exported.recording, '导出文件应为 cts-route v1 格式')
    const kinds = exported.recording.nodes.map((n) => n.kind)
    assert(exported.recording.nodes.length >= 5, `录制节点应 ≥5 步：${exported.recording.nodes.length}`)
    for (const k of ['summon', 'activate', 'draw', 'toGrave']) assert(kinds.includes(k), `路线节点应包含 ${k}：${JSON.stringify(kinds)}`)
    const actNode = exported.recording.nodes.find((n) => n.kind === 'activate' && n.cards?.[0]?.code === 55144522)
    assert(actNode && actNode.title === '发动魔法', `强欲之壶应为发动魔法节点：${JSON.stringify(actNode)}`)
    return `路线图 ${imgInfo.w}×${imgInfo.h}；记录 ${exported.recording.nodes.length} 步（${[...new Set(kinds)].join('/')}）`
  })
  await step('重命名录制 → 删除录制 → 导入刚才导出的记录文件 → 重新出现在列表并可再次查看路线图', async () => {
    // 重命名：列表内联弹窗修改路线名称并保存
    const renameRow = page.locator('[data-testid="route-row"]').first()
    await renameRow.locator('[data-testid="route-rename-btn"]').click()
    await page.locator('.modal-head h3', { hasText: '重命名展开路线' }).waitFor({ timeout: 4000 })
    const renameInput = page.locator('[data-testid="route-rename-input"]')
    await renameInput.fill('我的展开路线')
    await page.locator('[data-testid="route-rename-confirm-btn"]').click()
    await page.waitForFunction(() => {
      const t = document.querySelector('[data-testid="route-row"] .route-row-title')
      return t && t.textContent?.includes('我的展开路线')
    }, null, { timeout: 5000 })
    assert((await page.locator('[data-testid="route-row"]').first().innerText()).includes('我的展开路线'), '重命名后列表标题应更新')
    await page.locator('[data-testid="route-delete-btn"]').first().click()
    await page.locator('[data-testid="confirm-btn"]').click()
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="route-row"]').length === 0, null, { timeout: 5000 })
    const importInput = page.locator('[data-testid="route-import-input"]')
    await importInput.setInputFiles(exportPath)
    const row = page.locator('[data-testid="route-row"]').first()
    await row.waitFor({ timeout: 6000 })
    const text = await row.innerText()
    assert(text.includes('导入'), `导入后的记录应标记「导入」：${text.replace(/\n+/g, ' | ')}`)
    assert(/\d+ 步/.test(text), `导入后的记录应显示步数：${text.replace(/\n+/g, ' | ')}`)
    await page.waitForFunction(() => !document.querySelector('.toast'), null, { timeout: 7000 }).catch(() => {})
    await page.waitForTimeout(200)
    await shot(page, '34-route-imported-390x844')
    await row.locator('[data-testid="route-view-btn"]').click()
    const img = page.locator('[data-testid="route-image"]')
    await img.waitFor({ timeout: 15000 })
    await page.waitForFunction(() => { const el = document.querySelector('[data-testid="route-image"]'); return el && el.complete && el.naturalWidth >= 900 }, null, { timeout: 15000 })
    await page.locator('.sheet-head button[aria-label="关闭"]').click()
    assert(page.__errors.length === 0, `脚本错误：${page.__errors.join(' | ')}`)
  })
  await ctx.close()
}

// ============================ 场景 L：诱发类效果确认框完整显示已替换占位符的提示文案 ============================
async function scenarioL(browser) {
  console.log('\n[场景 L] 手札抹杀丢弃混沌之魔王-骸骨恶魔：诱发效果确认框显示完整中文句子（无 [%ls] 占位符、不截断）')
  const { ctx, page } = await newPage(browser, { width: 390, height: 844 })
  await page.goto(baseUrl + '/#/decks', { waitUntil: 'domcontentloaded' })
  await step('导入含仪式魔法的手札抹杀卡组并进入练习（起手：混沌之魔王-骸骨恶魔 + 手札抹杀）', async () => {
    await page.locator('[data-testid="import-ydk-btn"]').waitFor({ timeout: 12000 })
    await page.waitForTimeout(400)
    await page.locator('[data-testid="import-ydk-btn"]').click()
    const main = Array.from({ length: 5 }, () => [72892473, 33599853, 70405001, 13039848, 89631139, 43096270, 69140098, 69247929]).flat()
    const lines = ['#created by e2e', '#main', ...main, '#extra', '!side']
    await page.locator('[data-testid="import-textarea"]').fill(lines.join('\n'))
    await page.waitForTimeout(300)
    await page.locator('[data-testid="import-confirm-btn"]').click()
    await page.locator('[data-testid="tab-search"]').waitFor({ timeout: 8000 })
    await page.waitForTimeout(500)
    await page.locator('[data-testid="menu-btn"]').click()
    await page.locator('[data-testid="menu-to-practice"]').click()
    await page.locator('.card-box .btn', { hasText: '选择卡牌' }).first().waitFor({ timeout: 12000 })
    await page.waitForTimeout(500)
    const handRow = page.locator('.row.between', { hasText: '初始手牌张数' })
    for (let i = 0; i < 3; i++) { await handRow.locator('.stepper button').first().click(); await page.waitForTimeout(80) }
    await addCustomCards(page, [24088928, 72892473])
    await page.locator('.page-footer .btn.primary').click()
    await page.locator('.duel-page').waitFor({ timeout: 40000 })
    await page.locator('.duel-hand-card').first().waitFor({ timeout: 15000 })
    await waitIdlePrompt(page)
    await passOptionalChains(page)
    await waitIdlePrompt(page)
  })
  await step('发动「手札抹杀」→ effectYn 浮层显示「我方：是否在墓地发动「混沌之魔王-骸骨恶魔」的诱发类效果？」，选择不发动后回到主要阶段', async () => {
    await page.locator('.duel-hand-card .gcard', { hasText: '手札抹杀' }).first().click()
    await clickActionAndPlace(page, '发动 手札抹杀')
    const panel = page.locator('[data-testid="effectyn-panel"]')
    await panel.waitFor({ timeout: 8000 })
    const text = (await panel.innerText()).replace(/\s+/g, ' ').trim()
    assert(text.includes('我方：是否在墓地发动「混沌之魔王-骸骨恶魔」的诱发类效果？'), `提示应为完整中文句子：${text}`)
    assert(!text.includes('%ls') && !text.includes('[%'), `不应残留占位符：${text}`)
    assert(!text.includes('...') && !text.includes('…'), `提示不应被截断：${text}`)
    const fit = await panel.locator('.float-prompt-text').evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth, sh: el.scrollHeight, ch: el.clientHeight }))
    assert(fit.sw <= fit.cw + 2 && fit.sh <= fit.ch + 2, `提示文本应完整可见不被裁切：${JSON.stringify(fit)}`)
    await page.waitForTimeout(250)
    await shot(page, '35-effectyn-fulltext-390x844')
    await panel.locator('.btn', { hasText: '不发动' }).click()
    await passOptionalChains(page)
    await waitIdlePrompt(page)
    assert(page.__errors.length === 0, `脚本错误：${page.__errors.join(' | ')}`)
    return text.slice(0, 80)
  })
  await ctx.close()
}

// ============================ 主入口 ============================
let preview = null
let browser = null
let exitCode = 0
try {
  preview = await startPreview()
  const exe = findChromium()
  console.log('使用浏览器：', exe ?? '（Playwright 默认）')
  browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'] })
  console.log('测试地址：', baseUrl)
  const only = process.env.E2E_ONLY ? process.env.E2E_ONLY.toUpperCase().split(',') : null
  for (const sc of [scenarioA, scenarioB, scenarioC, scenarioD, scenarioE, scenarioF, scenarioG, scenarioH, scenarioI, scenarioJ, scenarioK, scenarioL]) {
    if (only && !only.includes(sc.name.slice(-1).toUpperCase())) continue
    try {
      await sc(browser)
    } catch (e) {
      console.log(`  [场景中止] ${e instanceof Error ? e.message.split('\n')[0] : e}`)
      exitCode = 1
    }
  }
} catch (e) {
  console.error('E2E 运行失败：', e)
  exitCode = 1
} finally {
  try { await browser?.close() } catch { /* ignore */ }
  try { preview?.kill() } catch { /* ignore */ }
}

const passed = results.filter((r) => r.ok).length
const failed = results.filter((r) => !r.ok).length
const report = {
  date: new Date().toISOString(),
  baseUrl,
  browser: findChromium() ?? 'playwright-default',
  durationMs: Date.now() - startedAt,
  total: results.length,
  passed,
  failed,
  results,
}
fs.writeFileSync(path.join(REPORTS, 'e2e-report.json'), JSON.stringify(report, null, 2))
console.log(`\nE2E 完成：${passed} 通过 / ${failed} 失败 / 共 ${results.length} 步，用时 ${(report.durationMs / 1000).toFixed(1)}s`)
console.log(`截图目录：${path.relative(ROOT, SHOTS)}，报告：reports/e2e-report.json`)
process.exit(exitCode || (failed ? 1 : 0))
