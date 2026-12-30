# 部署说明（DEPLOYMENT）

本项目构建产物是**纯静态站点**（HTML/JS/CSS + WASM + 数据文件），不需要后端服务、数据库或任何在线 API。卡组与练习记录全部保存在用户浏览器本地（IndexedDB）。

## 1. 本地开发

```bash
npm ci
bash scripts/fetch-vendor.sh          # 首次需要联网（或代理）；拉取固定版本的上游数据
npm run data:build                    # 生成 public/data/*（卡牌二进制、脚本包、禁限卡表、version.json）
npm run images:fetch                  # 可选：下载简体中文卡图并压缩为 public/cards/<id>.webp（需 Python3 + Pillow）
npm run dev                           # http://localhost:5173
```

常用脚本：

| 命令 | 作用 |
| --- | --- |
| `npm run build` | 复制 WASM → `tsc` 类型检查 → `vite build` → 生成 `dist/sw.js`（版本化 Service Worker） |
| `npm run preview` | 本地预览 `dist/`（http://localhost:4173） |
| `npm test` | Vitest 单元 + 集成测试（真实 OCGCore WASM 在 Node 中运行） |
| `npm run test:e2e` | Playwright 端到端测试（需先 `npm run build`） |
| `npm run data:build` / `npm run data:check` | 重新生成静态数据 / 重新生成覆盖率报告 `docs/DATA_COVERAGE.md`（含卡图覆盖） |
| `npm run images:fetch` | 下载并压缩卡图到 `public/cards/`，生成 `public/data/card-images.json` 并刷新 `version.json`（可断点续传，`--force` 重新下载） |

## 2. 静态部署到 Linux 服务器（Nginx）

### 2.1 构建

在构建机（或服务器本身）执行：

```bash
git clone <你的仓库地址> /opt/card-training-simulator
cd /opt/card-training-simulator
# 如服务器通过代理访问外网：
export https_proxy=http://<proxy>:<port> http_proxy=http://<proxy>:<port>
npm ci
bash scripts/fetch-vendor.sh
npm run data:build
# 可选但推荐：下载卡图（需要 python3 与 Pillow；耗时约 8–12 分钟，可重复运行续传）
# 如不需要卡图（使用通用占位卡面），跳过此行即可
python3 scripts/fetch-card-images.py --concurrency 32
npm run build
```

`dist/` 目录即为部署产物（含 `dist/cards/*.webp` 卡图、`dist/data/card-images.json`）。可选：在构建后运行 `npm test` 与 `npm run test:e2e` 自检。

> 说明：`scripts/fetch-vendor.sh` 会从 GitHub 拉取固定提交的 CardScripts、BabelCDB、LFLists、mycard 文本；在完全离线的环境中，可提前把 `downloads/` 与 `vendor/CardScripts/` 复制到构建机（内容见 `scripts/pinned-sources.mjs`）。

### 2.2 复制与 Nginx 配置

```bash
sudo mkdir -p /var/www/card-training-simulator
sudo rsync -a --delete dist/ /var/www/card-training-simulator/
sudo cp nginx.conf /etc/nginx/conf.d/card-training.conf
# 编辑 /etc/nginx/conf.d/card-training.conf，将 server_name 改为你的域名（root 已是 /var/www/card-training-simulator）
sudo nginx -t && sudo systemctl reload nginx
```

仓库根目录的 `nginx.conf` 是完整的裸机示例（`deploy/nginx.conf` 为 Docker 镜像内使用的同内容 server 块）。关键配置项：

| 配置 | 说明 |
| --- | --- |
| `types { application/wasm wasm; }` | 确保 `.wasm` 以 `application/wasm` 返回（浏览器 `instantiateStreaming` 要求） |
| `location / { try_files $uri $uri/ /index.html; }` | SPA 回退（应用使用 Hash 路由，`#` 后内容不发送到服务器，此回退用于直接访问任意路径） |
| `/assets/` → `Cache-Control: public, max-age=31536000, immutable` | Vite 输出带内容哈希的 JS/CSS/Worker，可长期缓存 |
| `/data/`、`/wasm/` → 缓存 1 天~7 天 | 数据由 `version.json` 与 Service Worker 缓存版本控制更新 |
| `/cards/` → `Cache-Control: public, max-age=604800` | 卡图（WebP，平均约 19KB/张）；Service Worker 在浏览时按需缓存（`/cards/` 不参与安装预缓存），离线也可显示已看过的卡图 |
| `/data/scripts.pack.gz` → `gzip off` + `application/gzip` | 文件本身已 gzip，**不要**再叠加 `Content-Encoding: gzip`（若服务器像 `vite preview` 那样自动透明解压，Worker 会按文件头 `OCGS` 自动识别并直接使用） |
| `/sw.js`、`/index.html` → `no-cache` | 保证 Service Worker 与应用壳更新及时生效 |
| 安全响应头 | `X-Content-Type-Options`、`X-Frame-Options`、`Referrer-Policy`、`Permissions-Policy`、`Cross-Origin-Opener-Policy`、`Cross-Origin-Resource-Policy`、`Content-Security-Policy`（`script-src 'self' 'wasm-unsafe-eval'`，`style-src 'self' 'unsafe-inline'`，无任何外部来源） |
| WASM 线程头 | **不需要**。引擎使用不共享线程的 sync 构建（无 `SharedArrayBuffer`），因此无需 `Cross-Origin-Embedder-Policy` / `Cross-Origin-Opener-Policy: require-corp`。如未来启用需要 `SharedArrayBuffer` 的特性时再添加 |

> CSP 说明：应用通过 React 内联 `style` 属性设置少量尺寸/进度条宽度，故 `style-src` 需要 `'unsafe-inline'`；脚本均为同源外部文件，无 `eval`（WASM 编译需要 `'wasm-unsafe-eval'`）。

### 2.3 HTTPS

PWA（Service Worker、离线缓存、“添加到主屏幕”）要求 HTTPS（`localhost` 除外）。推荐使用 Let's Encrypt：

```bash
sudo apt install certbot python3-certbot-nginx
sudo certbot --nginx -d your.domain.example
```

certbot 会保留现有 `location`/`add_header` 配置并添加 443 监听与证书路径。之后可追加 HSTS：

```nginx
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
```

手动配置示例见 `nginx.conf` 文件头部注释。

## 3. Docker 部署

```bash
cp .env.example .env        # 可选：修改 APP_PORT（默认 8080）与构建代理 BUILD_HTTPS_PROXY
docker compose up -d --build
docker compose ps           # 查看健康检查状态
curl -I http://127.0.0.1:8080/
```

- `Dockerfile` 为两阶段构建：`node:24-bookworm-slim` 中安装 `curl/git/python3/python3-pil` → `npm ci` → `bash scripts/fetch-vendor.sh` → `node scripts/build-data.mjs` → `python3 scripts/fetch-card-images.py --concurrency 32` → `npm run build`；运行阶段为 `nginx:1.27-alpine`，内置 `deploy/nginx.conf`（含 gzip、WASM MIME、`/cards/` 缓存策略、安全响应头、健康检查 `wget /manifest.webmanifest`）。
- **卡图步骤**：Docker 构建会自动下载并压缩约 1.5 万张卡图（约 280MB，耗时取决于网络，约 5–12 分钟）。若不想在镜像中包含卡图或网络受限，删除 `Dockerfile` 中 `python3 scripts/fetch-card-images.py --concurrency 32` 一行即可，站点使用占位卡面，其余功能不变。
- **构建阶段需要外网**（拉取上游数据与 npm 依赖）。若构建机只能经代理访问外网，在 `.env` 中设置 `BUILD_HTTP_PROXY` / `BUILD_HTTPS_PROXY`（compose 已作为 build args 传入）。
- 容器以只读根文件系统运行（`read_only: true` + tmpfs `/var/cache/nginx`、`/var/run`、`/tmp`），站点为纯静态，无持久化卷。
- 健康检查：容器内 `HEALTHCHECK` 与 compose `healthcheck` 均请求 `/manifest.webmanifest`。
- HTTPS：建议在宿主机/负载均衡层用 Nginx/Caddy/Traefik 终止 TLS 后反代到 `127.0.0.1:8080`，或在 compose 中挂载证书并扩展 `deploy/nginx.conf` 的 443 监听。

### 更新资源与版本

```bash
git pull
docker compose up -d --build     # 重新构建镜像并滚动替换容器
```

- 卡牌数据、脚本与引擎版本由 `scripts/pinned-sources.mjs` / `scripts/fetch-vendor.sh` 中的固定提交决定；修改提交号后重新构建即可升级数据。
- 每次构建都会生成新的 `sw.js` 缓存版本（`cts-<dataVersion>-<buildId>`）：客户端下次访问时安装新 Service Worker、预缓存新应用壳并清理旧 `cts-*` 缓存；页面刷新后生效。
- `dist/sw-version.json` 记录了本次构建的缓存版本、数据版本与预缓存文件数，便于部署核对。
- 站点为纯静态且用户数据保存在浏览器本地；升级不会影响用户的卡组与练习记录（IndexedDB 按数据库名/版本保留）。

## 4. 部署后自检清单

1. `curl -I http://<host>/` 返回 200 且包含 `Content-Security-Policy`、`X-Content-Type-Options` 等响应头。
2. `curl -I http://<host>/wasm/ocgcore.sync.wasm` 的 `Content-Type` 为 `application/wasm`。
3. `curl -I http://<host>/data/version.json` 返回 200；内容中的 `dataVersion` 与 `dist/sw-version.json` 一致。
4. `curl -I http://<host>/cards/89631139.webp` 返回 200 且 `Content-Type: image/webp`；页面中手牌/卡组列表应显示简体中文卡图（若 404，则回退为占位卡面）。
5. 浏览器（HTTPS）打开：首页显示「数据库卡牌 14,794 / 效果脚本 13,785」；进入练习 → 开始练习 → 应加载引擎并出现第 1 回合手牌（卡面为中文卡图）。
6. “设置与数据” → 点击“下载 / 缓存全部离线数据” → 显示“离线数据已就绪 12 / 12 项” → 断网刷新仍可进入离线决斗。
7. DevTools → Application → Service Workers 中可见 `/sw.js` 为 activated；Cache Storage 中存在 `cts-*` 缓存。

## 5. 故障排查

| 现象 | 可能原因与处理 |
| --- | --- |
| 卡牌只显示占位卡面（没有卡图） | 检查 `public/cards/`（或 `dist/cards/`）是否存在 `.webp` 文件、`dist/data/card-images.json` 是否存在；重新运行 `npm run images:fetch && npm run build`；Nginx 需允许 `/cards/` 访问；浏览器缓存了旧清单时强制刷新 |
| 启动决斗时提示「加载资源失败：/data/scripts.pack.gz」 | 检查 `dist/data/` 是否完整复制；Nginx 是否对 `.gz` 设置了错误类型或缺失文件。文件已压缩，勿再启用 `gzip on` |
| 页面空白且控制台报 CSP 错误 | 确认保留 `script-src 'self' 'wasm-unsafe-eval'`（缺少 `wasm-unsafe-eval` 会导致 WASM 编译失败） |
| `/wasm/ocgcore.sync.wasm` 返回 `application/octet-stream` | 在 server 或 location 中添加 `types { application/wasm wasm; }` |
| 更新后仍是旧界面 | `sw.js` 被缓存：确认 `location = /sw.js` 为 `no-cache`；强制刷新或等待 SW 更新（页面每次加载都会注册并定期 `update()`） |
| 浏览器提示存储空间不足 | 在“设置与数据”清除离线缓存或导出备份后清理站点数据；离线缓存约 17MB（WASM 0.9MB + 数据 17MB） |
| 构建时 `fetch-vendor.sh` 超时 | 设置 `https_proxy`/`http_proxy` 环境变量或 Docker build args |
