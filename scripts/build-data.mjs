#!/usr/bin/env node
// 构建静态卡牌数据资源（public/data）与效果脚本副本（public/scripts）。
// 输入为 scripts/fetch-vendor.sh 拉取并固定版本的上游数据（vendor/ 与 downloads/）。
// 用法: node scripts/build-data.mjs [--force-scripts]
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { SOURCES } from './pinned-sources.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const P = (...p) => path.join(root, ...p)
const outData = P('public/data')
const outScripts = P('public/scripts')
fs.mkdirSync(outData, { recursive: true })

const forceScripts = process.argv.includes('--force-scripts')

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

function openDb(file) {
  if (!fs.existsSync(file)) throw new Error(`缺少数据文件: ${file}，请先运行 scripts/fetch-vendor.sh`)
  return new DatabaseSync(file, { readOnly: true })
}

// ---------- 1. 读取 CDB ----------
const babelDb = openDb(P('downloads/cards.cdb'))
babelDb.exec('PRAGMA query_only = ON')
const datasStmt = babelDb.prepare('SELECT * FROM datas')
datasStmt.setReadBigInts(true)
const datas = datasStmt.all()
const babelTexts = new Map()
for (const t of babelDb.prepare('SELECT * FROM texts').all()) babelTexts.set(Number(t.id), t)
babelDb.close()

const zhDb = openDb(P('downloads/zh-CN.cards.cdb'))
const zhTexts = new Map()
for (const t of zhDb.prepare('SELECT * FROM texts').all()) zhTexts.set(Number(t.id), t)
zhDb.close()

const STR_FIELDS = Array.from({ length: 16 }, (_, i) => `str${i + 1}`)

// 与 ocgcore-wasm 测试中的 loadCards 保持一致的字段映射（参考 ygopro-core 的卡牌数据布局）
const cards = datas
  .map((d) => {
    const code = Number(d.id)
    const type = Number(d.type)
    const levelPacked = Number(d.level) >>> 0
    const rawDef = Number(d.def)
    const setcode = BigInt.asUintN(64, BigInt(d.setcode))
    // 四个 16 位系列码（小端拆分）
    const setcodes = []
    for (let i = 0; i < 4; i++) {
      const v = Number((setcode >> BigInt(16 * i)) & 0xffffn)
      if (v !== 0) setcodes.push(v)
    }
    const isLink = (type & 0x4000000) !== 0
    return {
      code,
      alias: Number(d.alias) >>> 0,
      type: type >>> 0,
      levelPacked,
      attribute: Number(d.attribute) & 0xffff,
      linkMarker: isLink ? rawDef & 0x7ff : 0,
      atk: Number(d.atk) | 0,
      def: isLink ? 0 : rawDef | 0,
      race: Number(BigInt(d.race) & 0xffffffffn) >>> 0,
      ot: Number(d.ot) >>> 0,
      category: Number(d.category ?? 0) >>> 0,
      setcodes: setcodes.slice(0, 4),
    }
  })
  .sort((a, b) => a.code - b.code)

// ---------- 2. cards.engine.bin ----------
const ENGINE_REC = 48
const engineBuf = Buffer.alloc(16 + cards.length * ENGINE_REC)
engineBuf.write('OCGE', 0, 'ascii')
engineBuf.writeUInt32LE(1, 4)
engineBuf.writeUInt32LE(cards.length, 8)
engineBuf.writeUInt32LE(0, 12)
cards.forEach((c, i) => {
  const o = 16 + i * ENGINE_REC
  engineBuf.writeUInt32LE(c.code, o)
  engineBuf.writeUInt32LE(c.alias, o + 4)
  engineBuf.writeUInt32LE(c.type, o + 8)
  engineBuf.writeUInt32LE(c.levelPacked, o + 12)
  engineBuf.writeUInt16LE(c.attribute, o + 16)
  engineBuf.writeUInt16LE(c.linkMarker, o + 18)
  engineBuf.writeInt32LE(c.atk, o + 20)
  engineBuf.writeInt32LE(c.def, o + 24)
  engineBuf.writeUInt32LE(c.race, o + 28)
  engineBuf.writeUInt32LE(c.ot, o + 32)
  engineBuf.writeUInt32LE(c.category, o + 36)
  for (let k = 0; k < 4; k++) engineBuf.writeUInt16LE(c.setcodes[k] ?? 0, o + 40 + k * 2)
})
fs.writeFileSync(P('public/data/cards.engine.bin'), engineBuf)

// ---------- 3. i18n 文本块 ----------
function buildI18n(lang, lookup, fallback) {
  const parts = []
  const offsets = [0]
  let total = 0
  for (const c of cards) {
    let t = lookup(c.code)
    if (!t && fallback) t = fallback(c.code)
    const fields = [t?.name ?? '', t?.desc ?? '', ...STR_FIELDS.map((f) => t?.[f] ?? '')]
    const buf = Buffer.from(fields.join('\u0000') + '\u0000', 'utf-8')
    parts.push(buf)
    total += buf.length
    offsets.push(total)
  }
  const headerSize = 16
  const tableSize = (cards.length + 1) * 4
  const out = Buffer.alloc(headerSize + tableSize + total)
  out.write('OCGI', 0, 'ascii')
  out.writeUInt32LE(1, 4)
  out.writeUInt32LE(cards.length, 8)
  out.writeUInt32LE(headerSize, 12)
  offsets.forEach((v, i) => out.writeUInt32LE(v, headerSize + i * 4))
  let p = headerSize + tableSize
  for (const b of parts) {
    b.copy(out, p)
    p += b.length
  }
  fs.writeFileSync(P(`public/data/cards.i18n.${lang}.bin`), out)
  return out.length
}
const zhSize = buildI18n('zh-CN', (code) => zhTexts.get(code), (code) => babelTexts.get(code))
const enSize = buildI18n('en-US', (code) => babelTexts.get(code), null)

// ---------- 4. strings.conf ----------
function parseStrings(file) {
  const res = { system: {}, victory: {}, setname: {}, counter: {}, others: {} }
  const text = fs.readFileSync(file, 'utf-8')
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^!(\w+)\s+(\S+)\s+(.*)$/)
    if (!m) continue
    const [, kind, key, value] = m
    if (kind === 'system' || kind === 'victory') res[kind][parseInt(key, 10)] = value.trim()
    else if (kind === 'setname' || kind === 'counter') res[kind][String(parseInt(key, 10))] = value.trim()
    else res.others[kind] ??= {}, res.others[kind][key] = value.trim()
  }
  return res
}
const stringsZh = parseStrings(P('downloads/zh-CN.strings.conf'))
const stringsEn = parseStrings(P('downloads/en-US.strings.conf'))
fs.writeFileSync(P('public/data/strings.zh-CN.json'), JSON.stringify(stringsZh))
fs.writeFileSync(P('public/data/strings.en-US.json'), JSON.stringify(stringsEn))

// ---------- 5. LFLists ----------
const lflists = []
for (const f of fs.readdirSync(P('downloads')).filter((f) => f.endsWith('.lflist.conf')).sort()) {
  const lines = fs.readFileSync(P('downloads', f), 'utf-8').split(/\r?\n/)
  let name = f.replace('.lflist.conf', '')
  let date = ''
  const rules = {}
  for (const raw of lines) {
    const line = raw.replace(/--.*$/, '').trim()
    if (!line || line.startsWith('#')) continue
    if (line.startsWith('!')) {
      const m = line.match(/^!(\S+)\s+(.*)$/)
      if (m) { date = m[1]; name = m[2].trim() || name }
      continue
    }
    const m = line.match(/^(\d+)\s+(\d+)$/)
    if (m) rules[Number(m[1])] = Number(m[2])
  }
  lflists.push({ id: f.replace('.lflist.conf', ''), name, date, rules })
}
fs.writeFileSync(P('public/data/lflists.json'), JSON.stringify(lflists))

// ---------- 6. 脚本副本 ----------
const srcScripts = P('vendor/CardScripts')
function copyScripts() {
  fs.mkdirSync(path.join(outScripts, 'official'), { recursive: true })
  fs.mkdirSync(path.join(outScripts, 'pre-release'), { recursive: true })
  let n = 0
  for (const f of fs.readdirSync(srcScripts)) {
    if (f.endsWith('.lua')) {
      fs.copyFileSync(path.join(srcScripts, f), path.join(outScripts, f))
      n++
    }
  }
  for (const sub of ['official', 'pre-release']) {
    const src = path.join(srcScripts, sub)
    const dst = path.join(outScripts, sub)
    for (const f of fs.readdirSync(src)) {
      if (!/^c\d+\.lua$/.test(f)) continue
      fs.copyFileSync(path.join(src, f), path.join(dst, f))
      n++
    }
  }
  return n
}
let scriptCount
const marker = P('public/scripts/.built')
const prevVersion = fs.existsSync(marker) ? fs.readFileSync(marker, 'utf-8') : ''
const wantVersion = JSON.stringify({ s: SOURCES.CardScripts.commit, l: SOURCES['mycard/ygopro-database'].commit })
if (forceScripts || prevVersion !== wantVersion || !fs.existsSync(outScripts)) {
  fs.rmSync(outScripts, { recursive: true, force: true })
  fs.mkdirSync(outScripts, { recursive: true })
  scriptCount = copyScripts()
  fs.writeFileSync(marker, wantVersion)
} else {
  scriptCount = fs.readdirSync(path.join(outScripts, 'official')).length + fs.readdirSync(path.join(outScripts, 'pre-release')).length
}

// ---------- 7. version.json ----------
const hashes = {}
for (const f of fs.readdirSync(outData).sort()) {
  if (f === 'version.json') continue
  hashes[`data/${f}`] = sha256(fs.readFileSync(path.join(outData, f)))
}
hashes['scripts/.built'] = sha256(Buffer.from(wantVersion))
const version = {
  dataVersion: `d${sha256(Buffer.from(JSON.stringify({ ...SOURCES, hashes }))).slice(0, 12)}`,
  builtAt: new Date().toISOString(),
  engine: { name: 'ocgcore-wasm', version: SOURCES['ocgcore-wasm'].version, core: 'edo9300/ygopro-core', coreCommit: SOURCES['ocgcore-wasm'].coreCommit },
  sources: SOURCES,
  counts: {
    cards: cards.length,
    zhCards: cards.filter((c) => zhTexts.has(c.code)).length,
    scripts: scriptCount,
    lflists: lflists.length,
  },
  sizes: { zhI18n: zhSize, enI18n: enSize, engineBin: engineBuf.length },
  hashes,
}
fs.writeFileSync(P('public/data/version.json'), JSON.stringify(version, null, 2))
console.log('构建完成:', JSON.stringify(version.counts), 'dataVersion=', version.dataVersion)
