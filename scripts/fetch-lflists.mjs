#!/usr/bin/env node
// 拉取 Master Duel 禁限卡表并写入 downloads/MasterDuel.lflist.conf。
// 数据来源：Master Duel Meta 公开 API（https://www.masterduelmeta.com/api/v1/cards，banStatus 字段：Forbidden / Limited 1 / Limited 2）。
// 该 API 返回的是 Master Duel 内部卡密，构建时按「英文卡名」映射到 BabelCDB（cards.cdb + release-*.cdb）里的真实卡密，
// 并像其他 .lflist.conf 一样由 scripts/build-data.mjs 汇入 public/data/lflists.json（条目 id = MasterDuel，名称 = Master Duel）。
// 每次运行都会尝试抓取最新卡表（无网络/接口失败时沿用 downloads/ 中已有缓存）；可在 fetch-vendor.sh / data:update 中自动执行。
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const P = (...p) => path.join(root, ...p)
const DL = P('downloads')
const OUT = path.join(DL, 'MasterDuel.lflist.conf')

const API_URL = 'https://www.masterduelmeta.com/api/v1/cards?tcgBanStatus%5B%24or%5D%5B%24exists%5D=true&ocgBanStatus%5B%24or%5D%5B%24exists%5D=true&banStatus%5B%24or%5D%5B%24exists%5D=true&alternateArt%5B%24ne%5D=true&limit=0'
const STATUS_TO_LIMIT = { Forbidden: 0, 'Limited 1': 1, 'Limited 2': 2 }
const LIMIT_SECTION = {
  0: '#Forbidden（禁止）',
  1: '#Limited（限制 1 张）',
  2: '#Semi-Limited（准限制 2 张）',
}

function normName(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function today() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** 读取 BabelCDB 英文卡名 → 卡密列表（含 release-*.cdb；异画/同名卡都映射到同一限制） */
function loadNameToCodes() {
  const dir = P('vendor/BabelCDB')
  if (!fs.existsSync(dir)) throw new Error('缺少 vendor/BabelCDB（请先运行 scripts/fetch-vendor.sh 拉取卡牌数据库）')
  const files = fs.readdirSync(dir).filter((n) => n === 'cards.cdb' || /^release-.*\.cdb$/.test(n)).sort()
  const seen = new Set()
  const map = new Map()
  for (const f of files) {
    const db = new DatabaseSync(path.join(dir, f), { readOnly: true })
    for (const row of db.prepare('SELECT id, name FROM texts').all()) {
      const id = Number(row.id)
      if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) continue
      seen.add(id)
      const name = normName(row.name)
      if (!name) continue
      let list = map.get(name)
      if (!list) { list = []; map.set(name, list) }
      list.push(id)
    }
    db.close()
  }
  return map
}

/** 解析已有 .lflist.conf 的规则（用于判断内容是否变化、沿用原日期） */
function parseExistingRules(text) {
  const rules = new Map()
  let date = ''
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/--.*$/, '').trim()
    if (!line || line.startsWith('#')) continue
    const h = /^!(\S+)\s+(.*)$/.exec(line)
    if (h) { date = h[1]; continue }
    const m = /^(\d+)\s+(\d+)$/.exec(line)
    if (m) rules.set(Number(m[1]), Number(m[2]))
  }
  return { date, rules }
}

function fetchApi() {
  const out = execFileSync('curl', [
    '-fsSL', '--max-time', '60', '--retry', '2', '--retry-delay', '2',
    '-H', 'User-Agent: card-training-simulator/1.0 (+https://ygo.edcc.asia)',
    API_URL,
  ], { encoding: 'utf-8', maxBuffer: 128 * 1024 * 1024, env: process.env })
  const data = JSON.parse(out)
  if (!Array.isArray(data)) throw new Error('Master Duel Meta API 返回格式异常（非数组）')
  return data
}

function buildFile(nameToCodes, apiCards, date) {
  const rules = new Map() // code -> limit
  const names = new Map() // code -> 英文卡名（注释用）
  const unmatched = []
  let matchedCards = 0
  for (const card of apiCards) {
    const status = card?.banStatus
    if (!(status in STATUS_TO_LIMIT)) continue
    const limit = STATUS_TO_LIMIT[status]
    const codes = nameToCodes.get(normName(card.name))
    if (!codes || !codes.length) {
      unmatched.push({ name: String(card.name ?? ''), konamiID: card.konamiID, limit })
      continue
    }
    matchedCards++
    for (const code of codes) {
      const prev = rules.get(code)
      if (prev === undefined || limit < prev) {
        rules.set(code, limit)
        names.set(code, String(card.name ?? '').replace(/[\r\n]+/g, ' '))
      }
    }
  }
  const sorted = [...rules.entries()].sort((a, b) => a[1] - b[1] || a[0] - b[0])
  const lines = [
    '# Master Duel 禁限卡表（自动生成，请勿手工编辑）',
    '# 来源：Master Duel Meta 公开 API（https://www.masterduelmeta.com/banlist）',
    '# 生成脚本：scripts/fetch-lflists.mjs；卡密已按英文卡名映射到 BabelCDB 的真实卡密',
    '# 抓取日期：' + date,
    `!${date} Master Duel`,
  ]
  let curLimit = -1
  for (const [code, limit] of sorted) {
    if (limit !== curLimit) {
      if (curLimit !== -1) lines.push('')
      lines.push(LIMIT_SECTION[limit] ?? `#Limit ${limit}`)
      curLimit = limit
    }
    const nm = (names.get(code) ?? '').replace(/--/g, '-')
    lines.push(`${code} ${limit}${nm ? ` --${nm}` : ''}`)
  }
  lines.push('')
  const counts = [0, 0, 0]
  for (const [, l] of sorted) if (l >= 0 && l <= 2) counts[l]++
  return { text: lines.join('\n'), rules, counts, matchedCards, unmatched }
}

function main() {
  fs.mkdirSync(DL, { recursive: true })
  const existing = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf-8') : ''
  const prev = parseExistingRules(existing)

  let apiCards
  try {
    apiCards = fetchApi()
  } catch (e) {
    if (existing) {
      console.warn(`[Master Duel] 拉取最新禁限卡表失败，沿用已有缓存 ${path.relative(root, OUT)}：${e instanceof Error ? e.message.split('\n')[0] : e}`)
      return
    }
    throw new Error(`拉取 Master Duel 禁限卡表失败且没有本地缓存：${e instanceof Error ? e.message : e}`)
  }

  const nameToCodes = loadNameToCodes()
  // 先用今日日期生成规则；若与已有文件规则完全一致则沿用已有日期（避免日期每天漂移）
  let built = buildFile(nameToCodes, apiCards, today())
  const sameAsPrev = prev.rules.size > 0 && prev.rules.size === built.rules.size &&
    [...built.rules.entries()].every(([code, limit]) => prev.rules.get(code) === limit)
  let date = today()
  if (sameAsPrev) {
    date = prev.date || today()
    built = buildFile(nameToCodes, apiCards, date)
    if (existing === built.text) {
      console.log(`[Master Duel] 禁限卡表无变化（${date}）：禁止 ${built.counts[0]} / 限制 ${built.counts[1]} / 准限制 ${built.counts[2]}（${built.rules.size} 个卡密）`)
      return
    }
  }
  const tmp = OUT + '.tmp'
  fs.writeFileSync(tmp, built.text)
  fs.renameSync(tmp, OUT)
  console.log(`[Master Duel] 已更新禁限卡表（${date}）：禁止 ${built.counts[0]} / 限制 ${built.counts[1]} / 准限制 ${built.counts[2]}（${built.matchedCards} 张卡牌 → ${built.rules.size} 个卡密）`)
  if (built.unmatched.length) {
    console.warn(`[Master Duel] 有 ${built.unmatched.length} 张卡未在 BabelCDB 中按名称匹配到（已跳过）：${built.unmatched.slice(0, 8).map((u) => u.name).join('、')}${built.unmatched.length > 8 ? ' 等' : ''}`)
  }
}

main()
