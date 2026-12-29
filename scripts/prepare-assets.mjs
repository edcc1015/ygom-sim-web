#!/usr/bin/env node
// 构建前准备：复制引擎 WASM 到 public/wasm，并检查卡牌数据资源是否已生成。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const P = (...p) => path.join(root, ...p)

// 1. 引擎 WASM（与 node_modules 中固定版本的 ocgcore-wasm 保持一致）
const wasmSrc = P('node_modules/ocgcore-wasm/lib/ocgcore.sync.wasm')
const wasmDst = P('public/wasm/ocgcore.sync.wasm')
if (!fs.existsSync(wasmSrc)) {
  console.error('未找到 ocgcore-wasm 的 WASM 文件，请先运行 npm install')
  process.exit(1)
}
fs.mkdirSync(path.dirname(wasmDst), { recursive: true })
fs.copyFileSync(wasmSrc, wasmDst)

// 2. 检查数据资源
const required = [
  'public/data/version.json',
  'public/data/cards.engine.bin',
  'public/data/cards.i18n.zh-CN.bin',
  'public/data/cards.i18n.en-US.bin',
  'public/data/strings.zh-CN.json',
  'public/data/strings.en-US.json',
  'public/data/lflists.json',
  'public/data/scripts.pack.gz',
]
const missing = required.filter((f) => !fs.existsSync(P(f)))
if (missing.length) {
  console.error('缺少卡牌数据资源：\n  ' + missing.join('\n  '))
  console.error('请先执行：bash scripts/fetch-vendor.sh && npm run data:build')
  process.exit(1)
}
console.log('资源准备完成：wasm + data 校验通过')
