#!/usr/bin/env node
// 检查上游数据源（卡牌数据库 / 效果脚本 / 禁限卡表 / 中文文本）是否有新提交。
// 用法:
//   node scripts/check-upstream.mjs           只检查并显示差异
//   node scripts/check-upstream.mjs --update  把 scripts/pinned-sources.mjs 与 scripts/fetch-vendor.sh 中的固定提交更新为最新
// 需要联网；若处于代理环境请先 export https_proxy=http://<proxy>:<port>（可选：GITHUB_TOKEN 提高 API 速率限制）。
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { SOURCES } from './pinned-sources.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const update = process.argv.includes('--update')

const REPOS = [
  { name: 'CardScripts', repo: 'ProjectIgnis/CardScripts', key: 'CardScripts' },
  { name: 'BabelCDB', repo: 'ProjectIgnis/BabelCDB', key: 'BabelCDB' },
  { name: 'LFLists', repo: 'ProjectIgnis/LFLists', key: 'LFLists' },
  { name: 'mycard/ygopro-database', repo: 'mycard/ygopro-database', key: 'mycard/ygopro-database' },
]

function ghJson(url) {
  const args = ['-fsSL', '--max-time', '25', '-H', 'Accept: application/vnd.github+json', '-H', 'User-Agent: card-training-simulator']
  if (process.env.GITHUB_TOKEN) args.push('-H', `Authorization: Bearer ${process.env.GITHUB_TOKEN}`)
  args.push(url)
  const out = execFileSync('curl', args, { encoding: 'utf-8', env: process.env })
  return JSON.parse(out)
}

const rows = []
const updates = []
for (const r of REPOS) {
  const pinned = SOURCES[r.key]?.commit ?? ''
  let latest = null
  let date = ''
  let message = ''
  let error = ''
  try {
    const commits = ghJson(`https://api.github.com/repos/${r.repo}/commits?per_page=1`)
    if (Array.isArray(commits) && commits[0]) {
      latest = commits[0].sha
      date = (commits[0].commit?.committer?.date ?? '').slice(0, 10)
      message = (commits[0].commit?.message ?? '').split('\n')[0].slice(0, 60)
    }
  } catch (e) {
    error = e instanceof Error ? e.message.split('\n')[0] : String(e)
  }
  const behind = Boolean(latest && pinned && latest !== pinned)
  rows.push({ name: r.name, pinned, latest, date, message, behind, error })
  if (behind) updates.push({ pinned, latest })
}

console.log('上游数据源状态（固定版本 vs 最新提交）：\n')
for (const r of rows) {
  if (r.error) { console.log(`  ${r.name.padEnd(22)} 当前 ${r.pinned.slice(0, 10)}  查询失败：${r.error}`); continue }
  console.log(`  ${r.name.padEnd(22)} 当前 ${r.pinned.slice(0, 10)}  最新 ${r.latest.slice(0, 10)}  ${r.behind ? '← 有更新' : '✓ 已是最新'}  ${r.date} ${r.message}`)
}

console.log('\n  Master Duel 禁限卡表    由 scripts/fetch-lflists.mjs 在 npm run data:update / 构建时从 Master Duel Meta API 实时抓取（不固定提交）。')

if (!updates.length) {
  console.log('\n所有上游数据源均为最新。')
  if (!update) {
    console.log('引擎 ocgcore-wasm 的更新请手动执行：npm view ocgcore-wasm version 查看最新版，npm install ocgcore-wasm@<版本> 后重跑测试（见 docs/DEPLOYMENT.md §7）。')
  }
  process.exit(0)
}

if (!update) {
  console.log(`\n有 ${updates.length} 个数据源落后。执行下面命令自动更新固定提交：\n  node scripts/check-upstream.mjs --update\n`)
  console.log('随后按 docs/DEPLOYMENT.md §7 重新拉取/构建/测试并推送即可（推送到 main 后 GitHub Actions 会自动部署）。')
  process.exit(0)
}

// --update：把旧提交 SHA 在 pinned-sources.mjs 与 fetch-vendor.sh 中替换为新提交
const files = ['scripts/pinned-sources.mjs', 'scripts/fetch-vendor.sh']
for (const u of updates) {
  for (const f of files) {
    const abs = path.join(root, f)
    const src = fs.readFileSync(abs, 'utf-8')
    if (!src.includes(u.pinned)) continue
    fs.writeFileSync(abs, src.split(u.pinned).join(u.latest))
    console.log(`  ✓ ${f}: ${u.pinned.slice(0, 10)} → ${u.latest.slice(0, 10)}`)
  }
}
console.log(`
固定提交已更新。接下来（本地或直接推送让 CI 执行）：
  1. bash scripts/fetch-vendor.sh            # 按新提交重新拉取上游数据（.commit 戳记自动触发，并实时刷新 Master Duel 禁限卡表）
  2. node scripts/build-data.mjs             # 重建 public/data（卡池 = cards.cdb + release-*.cdb）
  3. python3 scripts/fetch-card-images.py    # 只补下载新卡卡图（已存在的跳过）
  4. node scripts/check-data.mjs             # 重新生成 docs/DATA_COVERAGE.md，核对新卡/缺脚本情况
  5. npx vitest run && npm run build && npm run test:e2e
  6. 更新文档里的卡牌/脚本数量（README、docs/TEST_REPORT.md、tests/e2e/run-e2e.mjs 首页断言），提交并推送到 main → 自动部署。`)
