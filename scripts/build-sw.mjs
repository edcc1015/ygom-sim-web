#!/usr/bin/env node
// 构建后生成 dist/sw.js：按构建产物的实际文件清单与数据版本号注入版本化缓存。
// 支持子路径部署（BASE_PATH 环境变量，需与 vite build 时一致，例如 /ygom-sim/）。
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dist = path.join(root, 'dist')
if (!fs.existsSync(dist)) {
  console.error('未找到 dist/，请先执行 vite build')
  process.exit(1)
}

function normalizeBase(raw) {
  if (!raw) return '/'
  let b = raw.trim()
  if (!b.startsWith('/')) b = '/' + b
  if (!b.endsWith('/')) b += '/'
  return b
}
const base = normalizeBase(process.env.BASE_PATH)

function walk(dir, baseDir = '') {
  const out = []
  for (const name of fs.readdirSync(dir)) {
    const abs = path.join(dir, name)
    const rel = baseDir ? `${baseDir}/${name}` : name
    const st = fs.statSync(abs)
    if (st.isDirectory()) out.push(...walk(abs, rel))
    else out.push(rel)
  }
  return out
}

const files = walk(dist).filter((f) => f !== 'sw.js' && f !== '.nojekyll')
// 大体积数据（i18n 文本、脚本包）不随安装预缓存，首次使用时按需缓存（cache-first），也可在“设置与数据”页面一键缓存
const LAZY = [/^data\/cards\.i18n\./, /^data\/scripts\.pack/, /^cards\//]
const shell = files.filter((f) => !LAZY.some((re) => re.test(f))).map((f) => `${base}${f}`)

let dataVersion = 'dev'
try {
  dataVersion = JSON.parse(fs.readFileSync(path.join(dist, 'data/version.json'), 'utf-8')).dataVersion
} catch { /* ignore */ }

const hash = createHash('sha256')
for (const f of files.sort()) {
  hash.update(f)
  hash.update(fs.readFileSync(path.join(dist, f)))
}
const buildId = hash.digest('hex').slice(0, 10)
const version = `cts-${dataVersion}-${buildId}`

const sw = `/* 自动生成：scripts/build-sw.mjs —— 请勿手工编辑 dist/sw.js */
const VERSION = ${JSON.stringify(version)};
const BASE = ${JSON.stringify(base)};
const CACHE = 'cts-' + VERSION;
const SHELL = ${JSON.stringify(shell, null, 2)};
const LAZY_PATTERNS = [/^\\/data\\/cards\\.i18n\\./, /^\\/data\\/scripts\\.pack/, /^\\/cards\\//];
const SW_PATH = BASE + 'sw.js';
const INDEX_PATH = BASE + 'index.html';
const relPath = (pathname) => '/' + (pathname.startsWith(BASE) ? pathname.slice(BASE.length) : pathname.replace(/^\\/+/, ''));

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(SHELL.map(async (url) => {
      try {
        const res = await fetch(url, { cache: 'reload' });
        if (res && res.ok) await cache.put(url, res);
      } catch (e) { /* 单个资源失败不阻塞安装，运行时再按需缓存 */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('cts-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
  if (event.data && event.data.type === 'GET_VERSION' && event.ports && event.ports[0]) event.ports[0].postMessage({ version: VERSION });
});

const isCacheable = (url) => url.origin === self.location.origin && url.pathname.startsWith(BASE) && url.pathname !== SW_PATH;

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  // ignoreVary：模块脚本（crossorigin）会携带 Origin 请求头，而预缓存响应可能带 Vary 头，忽略之避免离线时无法命中
  const cached = await cache.match(request, { ignoreSearch: false, ignoreVary: true });
  if (cached) return cached;
  const res = await fetch(request);
  if (res && res.ok && res.type === 'basic') {
    cache.put(request, res.clone()).catch(() => {});
  }
  return res;
}

async function navigationHandler(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(INDEX_PATH, { ignoreVary: true });
  if (cached) return cached;
  try {
    const res = await fetch(request);
    if (res && res.ok) cache.put(INDEX_PATH, res.clone()).catch(() => {});
    return res;
  } catch (e) {
    return new Response('<h1>离线</h1><p>应用尚未缓存完成，请联网后重新打开。</p>', { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (!isCacheable(url)) return;
  if (request.mode === 'navigate') {
    event.respondWith(navigationHandler(request));
    return;
  }
  const rel = relPath(url.pathname);
  if (LAZY_PATTERNS.some((re) => re.test(rel)) || rel.startsWith('/cards/') || rel.startsWith('/wasm/') || rel.startsWith('/data/') || rel.startsWith('/assets/') || rel.startsWith('/icons/')) {
    event.respondWith(cacheFirst(request));
  }
});
`
fs.writeFileSync(path.join(dist, 'sw.js'), sw)
// GitHub Pages 默认使用 Jekyll 处理站点，写入 .nojekyll 让以下划线开头的文件（如有）与原始资源按静态文件直出
fs.writeFileSync(path.join(dist, '.nojekyll'), '')
// 版本信息文件，便于部署校验
fs.writeFileSync(path.join(dist, 'sw-version.json'), JSON.stringify({ version, base, dataVersion, buildId, shellCount: shell.length }, null, 2))
