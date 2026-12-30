#!/usr/bin/env node
// 重新计算 public/data 下全部数据文件的 SHA-256 与 dataVersion，并写回 public/data/version.json。
// 用于在 build-data 之后新增/更新了数据文件（例如卡图清单 card-images.json）时刷新版本号。
// 算法与 scripts/build-data.mjs 中生成 version.json 的算法完全一致。
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { SOURCES } from './pinned-sources.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outData = path.join(root, 'public/data')
const versionFile = path.join(outData, 'version.json')
if (!fs.existsSync(versionFile)) {
  console.error('未找到 public/data/version.json，请先运行 npm run data:build')
  process.exit(1)
}
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')
const version = JSON.parse(fs.readFileSync(versionFile, 'utf-8'))
const hashes = {}
for (const f of fs.readdirSync(outData).sort()) {
  if (f === 'version.json') continue
  hashes[`data/${f}`] = sha256(fs.readFileSync(path.join(outData, f)))
}
version.hashes = hashes
version.dataVersion = `d${sha256(Buffer.from(JSON.stringify({ ...SOURCES, hashes }))).slice(0, 12)}`
version.builtAt = new Date().toISOString()
fs.writeFileSync(versionFile, JSON.stringify(version, null, 2))
console.log('数据版本已更新：dataVersion=' + version.dataVersion)
