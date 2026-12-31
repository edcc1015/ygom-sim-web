#!/usr/bin/env node
// 全卡池数据一致性检查工具：
//  - 统计数据库卡牌总数、可用卡牌数量、效果脚本数量
//  - 应当存在但缺少脚本的卡牌（已排除通常怪兽、衍生物，并解析 alias 别名脚本）
//  - 通过真实 OCGCore Lua 解释器逐个 loadScript，检测无法加载的脚本
//  - 无效卡牌 ID（有脚本但数据库不存在 / 无效脚本文件名）
//  - 数据库与脚本版本不一致情况（按固定提交记录）
// 输出: docs/DATA_COVERAGE.md 与 reports/data-check.json
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import zlib from 'node:zlib'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import createCore from 'ocgcore-wasm'
import { SOURCES } from './pinned-sources.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const P = (...p) => path.join(root, ...p)

const TYPE = { MONSTER: 1, SPELL: 2, TRAP: 4, NORMAL: 0x10, EFFECT: 0x20, FUSION: 0x40, RITUAL: 0x80, SPIRIT: 0x200, UNION: 0x400, GEMINI: 0x800, SYNCHRO: 0x2000, TOKEN: 0x4000, FLIP: 0x200000, TOON: 0x400000, XYZ: 0x800000, PENDULUM: 0x1000000, LINK: 0x4000000 }

// ---------- 读取 engine.bin ----------
const engineBuf = fs.readFileSync(P('public/data/cards.engine.bin'))
if (engineBuf.toString('ascii', 0, 4) !== 'OCGE') throw new Error('cards.engine.bin 文件头无效')
const count = engineBuf.readUInt32LE(8)
const cards = new Map()
for (let i = 0; i < count; i++) {
  const o = 16 + i * 48
  cards.set(engineBuf.readUInt32LE(o), {
    code: engineBuf.readUInt32LE(o),
    alias: engineBuf.readUInt32LE(o + 4),
    type: engineBuf.readUInt32LE(o + 8),
    levelPacked: engineBuf.readUInt32LE(o + 12),
    level: engineBuf.readUInt32LE(o + 12) & 0xff,
    lscale: (engineBuf.readUInt32LE(o + 12) >>> 24) & 0xff,
    rscale: (engineBuf.readUInt32LE(o + 12) >>> 16) & 0xff,
    attribute: engineBuf.readUInt16LE(o + 16),
    linkMarker: engineBuf.readUInt16LE(o + 18),
    atk: engineBuf.readInt32LE(o + 20),
    def: engineBuf.readInt32LE(o + 24),
    race: BigInt(engineBuf.readUInt32LE(o + 28)),
    setcodes: [0, 1, 2, 3].map((k) => engineBuf.readUInt16LE(o + 40 + k * 2)).filter((v) => v !== 0),
  })
}

// ---------- 脚本清单（直接读取即将分发的 scripts.pack，校验的是实际产物） ----------
const packBuf = zlib.gunzipSync(fs.readFileSync(P('public/data/scripts.pack.gz')))
if (packBuf.toString('ascii', 0, 4) !== 'OCGS') throw new Error('scripts.pack 文件头无效')
const packCount = packBuf.readUInt32LE(8)
const packScripts = new Map()
const scriptIds = new Map()
const scriptFiles = []
const rootLuaFiles = []
{
  let tp = 16
  const table = []
  for (let i = 0; i < packCount; i++) {
    const nl = packBuf.readUInt16LE(tp); tp += 2
    const name = packBuf.toString('utf-8', tp, tp + nl); tp += nl
    const ol = packBuf.readUInt16LE(tp); tp += 2
    const origin = packBuf.toString('ascii', tp, tp + ol); tp += ol
    const off = packBuf.readUInt32LE(tp); tp += 4
    const len = packBuf.readUInt32LE(tp); tp += 4
    table.push({ name, origin, off, len })
  }
  for (const e of table) {
    packScripts.set(e.name, packBuf.subarray(e.off, e.off + e.len))
    const m = /^c(\d+)\.lua$/.exec(e.name)
    if (m) {
      const id = Number(m[1])
      if (!scriptIds.has(id)) scriptIds.set(id, e.origin)
      scriptFiles.push({ dir: e.origin, file: e.name, id, valid: id > 0 && id < 0x10000000 })
    } else if (e.origin === 'root') {
      rootLuaFiles.push(e.name)
    } else {
      scriptFiles.push({ dir: e.origin, file: e.name, valid: false })
    }
  }
}
// 与 ygopro-core interpreter::register_card 的脚本选择规则一致：
// 仅当 alias 与 code 的差值小于 10 时，引擎使用 alias 的脚本，否则使用自身脚本。
function effectiveScriptCode(card) {
  if (card.alias && Math.abs(card.alias - card.code) < 10) return card.alias
  return card.code
}
function resolveScript(card) {
  const id = effectiveScriptCode(card)
  if (scriptIds.has(id)) return { id, via: id === card.code ? 'self' : `alias:${id}` }
  return null
}

function classify(card) {
  const t = card.type
  if ((t & TYPE.TOKEN) !== 0) return 'token'
  const isMonster = (t & TYPE.MONSTER) !== 0
  if (isMonster) {
    const special = t & (TYPE.SPIRIT | TYPE.UNION | TYPE.GEMINI | TYPE.FLIP | TYPE.TOON | TYPE.PENDULUM | TYPE.EFFECT)
    if (special) return 'effect-monster'
    if ((t & TYPE.NORMAL) === 0) return 'non-normal-monster'
    return 'vanilla-normal'
  }
  if (t & (TYPE.SPELL | TYPE.TRAP)) return 'spell-trap'
  return 'other'
}

const stats = { cards: cards.size, usable: 0, withOwnScript: 0, viaAlias: 0, missingRequired: [], missingByKind: {}, noScriptByKind: {}, byDir: {} }
for (const card of cards.values()) {
  const kind = classify(card)
  const resolved = resolveScript(card)
  if (resolved) {
    stats.usable++
    if (resolved.via === 'self') stats.withOwnScript++
    else stats.viaAlias++
    stats.byDir[scriptIds.get(resolved.id) ?? '?'] = (stats.byDir[scriptIds.get(resolved.id) ?? '?'] ?? 0) + 1
  } else {
    const needs = !(kind === 'vanilla-normal' || kind === 'token')
    if (needs) {
      stats.missingRequired.push({ code: card.code, type: card.type, kind, alias: card.alias })
      stats.missingByKind[kind] = (stats.missingByKind[kind] ?? 0) + 1
    } else {
      stats.noScriptByKind[kind] = (stats.noScriptByKind[kind] ?? 0) + 1
    }
  }
}

// ---------- 无效卡牌 ID ----------
const orphanScripts = [...scriptIds.keys()].filter((id) => !cards.has(id))
const invalidFileNames = scriptFiles.filter((s) => !s.valid).map((s) => `${s.dir}/${s.file}`)
const invalidIdScripts = [...scriptIds.entries()].filter(([id]) => !(id > 0 && id < 0x10000000))

// ---------- 真实 Lua 加载检查（通过真实引擎逐卡创建，触发脚本加载与 initial_effect） ----------
const loadErrors = []
let loadedOk = 0
let tokenNoScript = 0
const logs = []
const lib = await createCore({ sync: true })
const handle = lib.createDuel({
  flags: 0x2000n | 0x800n | 0x4000n, seed: [1n, 2n, 3n, 4n],
  team1: { startingLP: 8000, startingDrawCount: 5, drawCountPerTurn: 1 },
  team2: { startingLP: 8000, startingDrawCount: 5, drawCountPerTurn: 1 },
  cardReader: (code) => {
    const c = cards.get(code)
    if (!c) return null
    const isLink = (c.type & TYPE.LINK) !== 0
    return {
      code: c.code, alias: c.alias, setcodes: c.setcodes, type: c.type,
      level: c.level, attribute: c.attribute, race: c.race,
      attack: c.atk, defense: isLink ? 0 : c.def, link_marker: isLink ? c.linkMarker : 0,
      lscale: c.lscale, rscale: c.rscale,
    }
  },
  scriptReader: (name) => {
    const b = packScripts.get(name)
    return b ? b.toString('utf-8') : null
  },
  errorHandler: (type, text) => logs.push(`${type}:${text}`),
})
for (const f of ['constant.lua', 'utility.lua']) {
  lib.loadScript(handle, f, packScripts.get(f).toString('utf-8'))
}
let idx = 0
for (const card of [...cards.values()].sort((a, b) => a.code - b.code)) {
  logs.length = 0
  idx++
  try {
    lib.duelNewCard(handle, { team: 0, duelist: 0, code: card.code, controller: 0, location: 0x01, sequence: 0, position: 0x8 })
  } catch (e) { logs.push(`exception:${e}`) }
  if (logs.length) {
    // 衍生物 / 纯 TOKEN 类型条目没有脚本属于正常情况
    if (classify(card) !== 'token') loadErrors.push({ code: card.code, logs: [...logs] })
    else tokenNoScript++
  } else loadedOk++
}
lib.destroyDuel(handle)

// ---------- 卡图覆盖统计（public/cards/<id>.webp + card-images.json，由 scripts/fetch-card-images.py 生成） ----------
let imageStats = null
{
  const manifestPath = P('public/data/card-images.json')
  if (fs.existsSync(manifestPath)) {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'))
    const have = new Set(manifest.codes ?? [])
    let imageBytes = 0
    for (const c of have) {
      const f = P('public/cards', `${c}.webp`)
      if (fs.existsSync(f)) imageBytes += fs.statSync(f).size
    }
    let viaAlias = 0
    const uncovered = []
    for (const card of cards.values()) {
      if (have.has(card.code)) continue
      let cur = card.alias
      let ok = false
      for (let d = 0; d < 6 && cur; d++) {
        if (have.has(cur)) { ok = true; break }
        cur = cards.get(cur)?.alias ?? 0
      }
      if (ok) viaAlias++
      else uncovered.push(card.code)
    }
    imageStats = { files: have.size, viaAlias, uncovered: uncovered.length, uncoveredSample: uncovered.slice(0, 50), imageBytes, format: manifest.format ?? 'webp', width: manifest.width ?? null }
  }
}

const version = JSON.parse(fs.readFileSync(P('public/data/version.json'), 'utf-8'))
// 主线程读取的本地化文本覆盖率
const report = {
  generatedAt: new Date().toISOString(),
  dataVersion: version.dataVersion,
  sources: { BabelCDB: SOURCES.BabelCDB.commit, CardScripts: SOURCES.CardScripts.commit, ocgcoreWasm: SOURCES['ocgcore-wasm'].version, coreCommit: SOURCES['ocgcore-wasm'].coreCommit },
  totals: {
    dbCards: cards.size, usable: stats.usable, withOwnScript: stats.withOwnScript, viaAlias: stats.viaAlias,
    noScriptNeeded: Object.values(stats.noScriptByKind).reduce((a, b) => a + b, 0),
    scriptFiles: scriptFiles.length + rootLuaFiles.length, cardsInitializedOk: loadedOk, cardsInitErrors: loadErrors.length,
    orphanScripts: orphanScripts.length, invalidIdScripts: invalidIdScripts.length, invalidFileNames: invalidFileNames.length,
  },
  breakdown: { byDir: stats.byDir, noScriptByKind: stats.noScriptByKind, missingByKind: stats.missingByKind },
  missingRequired: stats.missingRequired,
  loadErrors,
  orphanScripts: orphanScripts.slice(0, 50),
  invalidIdScripts,
  invalidFileNames,
  images: imageStats,
  notes: [
    '通常怪兽（无异能的通常怪兽及通常融合/同调等）与衍生物不需要独立脚本，不计入缺失。',
    '带有 alias 的卡牌会沿别名链解析共享的效果脚本。',
    '卡池由 BabelCDB 的 cards.cdb 与全部 release-*.cdb（已正式发售、使用官方卡号但尚未并入 cards.cdb 的卡包）合并而成；prerelease-*.cdb（未发售的临时卡号）未导入。',
    'pre-release 目录下的预发布脚本一并随站点分发，但未出现在卡池中的预发布卡牌不在本次统计内。',
    'unofficial 目录（动漫/漫画/游戏原创卡）、rush、skill、goat 等数据库与脚本未被导入。',
    'Master Duel 禁限卡表由 scripts/fetch-lflists.mjs 从 Master Duel Meta 公开 API 抓取，并按英文卡名映射到 BabelCDB 卡密（包含异画/同名卡的全部卡密）。',
  ],
}
fs.mkdirSync(P('reports'), { recursive: true })
fs.writeFileSync(P('reports/data-check.json'), JSON.stringify(report, null, 2))

const md = `# 卡牌数据覆盖率报告

> 本报告由 \`npm run data:check\` 自动生成于 ${report.generatedAt}，请勿手工编辑。

## 版本基线

| 组件 | 版本 / 提交 | 许可证 |
| --- | --- | --- |
| 引擎 | ocgcore-wasm ${SOURCES['ocgcore-wasm'].version}（ygopro-core @ \`${SOURCES['ocgcore-wasm'].coreCommit.slice(0, 10)}\`） | MIT / AGPL-3.0 |
| 卡牌数据库 | ProjectIgnis/BabelCDB \`cards.cdb\`${(version.releaseSets || []).map((r) => ` + \`${r.file}\``).join('')} @ \`${SOURCES.BabelCDB.commit.slice(0, 10)}\` | 见仓库说明 |
| 效果脚本 | ProjectIgnis/CardScripts @ \`${SOURCES.CardScripts.commit.slice(0, 10)}\` | AGPL-3.0 |
| 中文文本 | mycard/ygopro-database zh-CN @ \`${SOURCES['mycard/ygopro-database'].commit.slice(0, 10)}\` | 见仓库说明 |
| 禁限卡表 | ProjectIgnis/LFLists @ \`${SOURCES.LFLists.commit.slice(0, 10)}\`（OCG / TCG / Traditional / World / GOAT / Speed / Rush / Rush-Prerelease） + Master Duel（Master Duel Meta API 实时抓取，\`MasterDuel.lflist.conf\`） | 见仓库说明 |

数据版本标识：\`${version.dataVersion}\`

## 统计结果

| 指标 | 数值 |
| --- | --- |
| 数据库卡牌总数（datas 行数） | ${report.totals.dbCards} |
| 可用卡牌数量（有脚本或无需脚本） | ${report.totals.usable + report.totals.noScriptNeeded} |
| 其中：自带独立脚本 | ${report.totals.withOwnScript} |
| 其中：通过 alias 复用别名脚本 | ${report.totals.viaAlias} |
| 其中：无需脚本（通常怪兽 / 衍生物） | ${report.totals.noScriptNeeded}（通常怪兽 ${stats.noScriptByKind['vanilla-normal'] ?? 0}，衍生物 ${stats.noScriptByKind.token ?? 0}） |
| 应当存在但缺少脚本的卡牌 | ${report.missingRequired.length} |
| 分发的脚本文件总数（含根目录基础脚本 ${rootLuaFiles.length} 个） | ${report.totals.scriptFiles} |
| 通过真实引擎创建卡牌（脚本加载 + initial_effect 注册）成功 | ${report.totals.cardsInitializedOk} |
| 创建卡牌时出现 Lua 错误 / 脚本无法加载 | ${report.totals.cardsInitErrors} |
| 脚本存在但数据库无对应卡牌（无效 ID / 别名辅助脚本） | ${report.totals.orphanScripts} |
| 非法脚本文件名 | ${report.totals.invalidFileNames} |
| 简体中文文本覆盖卡牌数 | ${version.counts.zhCards} / ${version.counts.cards}（其余回退英文文本） |

### 缺少必需脚本的卡牌

${report.missingRequired.length === 0 ? '无。' : report.missingRequired.slice(0, 100).map((c) => `- ${c.code}（type=0x${c.type.toString(16)}，${c.kind}）`).join('\n')}

### 无法加载的脚本

${loadErrors.length === 0 ? '无。' : loadErrors.slice(0, 100).map((e) => `- ${e.code}：${(e.logs[0] ?? '').slice(0, 200)}`).join('\n')}

## 卡图覆盖

${imageStats ? `| 指标 | 数值 |
| --- | --- |
| 已下载的卡图文件（public/cards/<id>.${imageStats.format}，宽 ${imageStats.width}px，共 ${(imageStats.imageBytes / 1048576).toFixed(1)} MB） | ${imageStats.files} |
| 无自有卡图但沿 alias 回退到本体卡图 | ${imageStats.viaAlias} |
| 无卡图（使用通用占位卡面） | ${imageStats.uncovered}${imageStats.uncovered.length ? `（${imageStats.uncoveredSample.slice(0, 12).join('、')}${imageStats.uncovered > 12 ? ' 等' : ''}）` : ''} |
| 可显示卡图的卡牌合计 | ${imageStats.files + imageStats.viaAlias} / ${cards.size} |

卡图来自第三方社区图源（MyCard CDN 优先、YGOPRODeck 备用，详见 \`THIRD_PARTY_NOTICES.md\` 与 \`scripts/fetch-card-images.py\`），为简体中文卡面；版权归原作者/权利人所有，仅作为个人练习工具的本地缓存使用。未运行卡图下载脚本或删除 \`public/cards/\` 时，站点自动回退为程序生成的通用占位卡面。` : '当前未生成卡图清单（public/data/card-images.json 不存在），界面全部使用通用占位卡面。运行 `npm run images:fetch` 可下载卡图（需要网络与 Python Pillow）。'}

## 说明与限制

${report.notes.map((n) => `- ${n}`).join('\n')}
- 本报告验证的是“脚本可被引擎加载并成功注册 initial_effect”。**并未逐卡验证全部 ${report.totals.dbCards} 张卡在每种对局情形下的效果处理结果**；集成测试仅覆盖代表性卡牌与召唤方式（见 \`docs/TEST_REPORT.md\`）。
- 未导入的脚本目录：\`unofficial/\`（动漫/漫画/游戏原创卡，不在 cards.cdb 中）、\`rush/\`、\`skill/\`、\`goat/\`、\`pre-errata/\`。
`
fs.mkdirSync(P('docs'), { recursive: true })
fs.writeFileSync(P('docs/DATA_COVERAGE.md'), md)
console.log(JSON.stringify(report.totals, null, 1))
if (report.missingRequired.length) console.log('missing sample:', report.missingRequired.slice(0, 10))
if (loadErrors.length) console.log('load errors sample:', loadErrors.slice(0, 5))
