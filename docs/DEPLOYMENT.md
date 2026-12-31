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

## 3. GitHub Pages 部署

**可以。** 项目是纯静态站点（Hash 路由，无需服务端重写），Vite `base`、`index.html`、Web App Manifest、Service Worker 均已支持子路径部署（`BASE_PATH` 环境变量），仓库内已附带 GitHub Actions 工作流 `.github/workflows/deploy-pages.yml`。

### 3.1 操作步骤

1. 把仓库推送到 GitHub（仓库名任意，例如 `ygom-sim`）。**卡牌数据、脚本包与卡图不入库**（见 `.gitignore`，仓库仅有源码），由工作流在 CI 中按固定上游提交重新生成。
2. 打开仓库 **Settings → Pages → Build and deployment → Source**，选择 **GitHub Actions**。
3. 推送到 `main` 分支，或在 **Actions → Deploy to GitHub Pages → Run workflow** 手动触发（默认分支不是 `main` 时请修改工作流顶部的 `branches`；手动触发可勾选 `update_upstream` 先更新上游固定提交）。工作流还配置了定时任务：**每 3 天北京时间 00:00**（cron `0 16 */3 * *`，UTC 16:00）自动执行一次上游更新与重新部署。
4. 等待 `build` 与 `deploy` 两个 job 完成，访问：
   - 自定义域名：仓库根目录存在 `CNAME` 文件（如 `ygo.edcc.asia`）时，工作流自动以根路径 `/` 作为 base 并把 `CNAME` 复制进发布产物；请在仓库 **Settings → Pages → Custom domain** 填写同一域名，并在 DNS 服务商处将域名指向 GitHub Pages（A 记录 `185.199.108.153` / `185.199.109.153` / `185.199.110.153` / `185.199.111.153`，或 CNAME 记录 `<用户名>.github.io`；使用 Cloudflare 代理时需关闭或正确配置代理/SSL 模式）。
   - 项目站点：`https://<用户名>.github.io/<仓库名>/`（无 `CNAME` 时工作流自动以 `/<仓库名>/` 作为 base）
   - 用户站点（仓库名为 `<用户名>.github.io`）：`https://<用户名>.github.io/`（base 为 `/`）
   - 需要其它 base 时：在仓库 **Settings → Secrets and variables → Actions → Variables** 添加 `PAGES_BASE_PATH`（如 `/ygom-sim/`，以 `/` 开头和结尾；存在 `CNAME` 时仍以 `CNAME` 优先）。

### 3.2 工作流做了什么

`npm ci` →（定时任务或手动勾选 `update_upstream` 时）`node scripts/check-upstream.mjs --update`（自动更新 CardScripts / BabelCDB / LFLists / mycard 固定提交）→ `bash scripts/fetch-vendor.sh`（固定提交的 CardScripts / BabelCDB / LFLists / mycard 文本 + `scripts/fetch-lflists.mjs` 实时抓取 Master Duel 禁限卡表）→ `node scripts/build-data.mjs` → `npx vitest run`（单元/集成回归）→ `python3 scripts/fetch-card-images.py --concurrency 32`（下载并压缩简体中文卡图，可断点续传）→ 复制 `CNAME`（如有）→ `BASE_PATH=<base> npm run build`（产物含 `sw.js` 与 `.nojekyll`）→ `actions/configure-pages` + `actions/upload-pages-artifact` + `actions/deploy-pages`。

工作流用 `actions/cache` 缓存 `downloads/`、`vendor/` 与 `public/cards/`：**首次运行**需下载约 1.5 万张卡图（约 8–12 分钟），之后的构建命中缓存只需几分钟。

### 3.3 本地验证子路径构建

```bash
BASE_PATH=/ygom-sim/ npm run build
E2E_BASE_PATH=/ygom-sim E2E_ONLY=C,D node tests/e2e/run-e2e.mjs   # 子路径下小屏决斗 + Service Worker 离线刷新/离线决斗
npm run build                                                      # 恢复默认根路径构建
```

已实测：子路径构建下场景 C/D 5 步全部通过（含断网刷新与离线开始决斗）。

### 3.4 限制与注意事项

- **体积**：`dist/` 约 357MB（卡图约 274MB + 数据/脚本/引擎），低于 GitHub Pages 站点 1GB 上限；单文件最大为 `data/scripts.pack`（32MB，低于 100MB 限制）。仓库本身只包含源码，体积很小。
- **流量**：Pages 对公开站点有约 100GB/月的软性带宽建议。首次冷访问约 12MB（WASM + i18n 文本 + 脚本包 gz；i18n 与脚本包由 Service Worker 缓存后不再重复下载），卡图按需加载（平均约 19KB/张）。个人练习足够；若面向大量用户公开分享请留意。
- **不想托管卡图**：删除工作流中的 `Fetch card images` 一步并重新部署即可，站点自动回退为占位卡面，产物降到约 80MB，其余功能不变（卡图版权归权利人所有，仅在有权使用时启用）。
- **无自定义响应头**：Pages 不支持自定义 CSP/HSTS 等响应头；`sw.js` 为静态文件（GitHub Pages 默认 `max-age=600`，客户端每小时 `reg.update()` 检查更新）；离线 / PWA 功能在 HTTPS 下可用。若需要严格的自定义头与缓存策略，请使用 §2 Nginx 或 §4 Docker 部署。
- **未验证项**：本环境没有 GitHub 远端，未实际推送运行该工作流；已验证的是等价的本地构建命令、子路径产物（`index.html`/`sw.js`/manifest 路径均带 base 前缀）与子路径下的 E2E（含离线）。首次在 GitHub 上运行时请留意 `fetch-card-images.py` 对第三方图源的可达性（若图源不可达，工作流会失败，可暂时移除该步或改为容错）。

## 4. Docker 部署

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

## 5. 部署后自检清单

1. `curl -I http://<host>/` 返回 200 且包含 `Content-Security-Policy`、`X-Content-Type-Options` 等响应头。
2. `curl -I http://<host>/wasm/ocgcore.sync.wasm` 的 `Content-Type` 为 `application/wasm`。
3. `curl -I http://<host>/data/version.json` 返回 200；内容中的 `dataVersion` 与 `dist/sw-version.json` 一致。
4. `curl -I http://<host>/cards/89631139.webp` 返回 200 且 `Content-Type: image/webp`；页面中手牌/卡组列表应显示简体中文卡图（若 404，则回退为占位卡面）。
5. 浏览器（HTTPS）打开：首页显示「数据库卡牌 14,962 / 效果脚本 13,869」；进入练习 → 开始练习 → 应加载引擎并出现第 1 回合手牌（卡面为中文卡图）。
6. “设置与数据” → 点击“下载 / 缓存全部离线数据” → 显示“离线数据已就绪 12 / 12 项” → 断网刷新仍可进入离线决斗。
7. DevTools → Application → Service Workers 中可见 `/sw.js` 为 activated；Cache Storage 中存在 `cts-*` 缓存。

## 6. 故障排查

| 现象 | 可能原因与处理 |
| --- | --- |
| 卡牌只显示占位卡面（没有卡图） | 检查 `public/cards/`（或 `dist/cards/`）是否存在 `.webp` 文件、`dist/data/card-images.json` 是否存在；重新运行 `npm run images:fetch && npm run build`；Nginx 需允许 `/cards/` 访问；浏览器缓存了旧清单时强制刷新 |
| 启动决斗时提示「加载资源失败：/data/scripts.pack.gz」 | 检查 `dist/data/` 是否完整复制；Nginx 是否对 `.gz` 设置了错误类型或缺失文件。文件已压缩，勿再启用 `gzip on` |
| 页面空白且控制台报 CSP 错误 | 确认保留 `script-src 'self' 'wasm-unsafe-eval'`（缺少 `wasm-unsafe-eval` 会导致 WASM 编译失败） |
| `/wasm/ocgcore.sync.wasm` 返回 `application/octet-stream` | 在 server 或 location 中添加 `types { application/wasm wasm; }` |
| 更新后仍是旧界面 | `sw.js` 被缓存：确认 `location = /sw.js` 为 `no-cache`；强制刷新或等待 SW 更新（页面每次加载都会注册并定期 `update()`） |
| 浏览器提示存储空间不足 | 在“设置与数据”清除离线缓存或导出备份后清理站点数据；离线缓存约 17MB（WASM 0.9MB + 数据 17MB） |
| 构建时 `fetch-vendor.sh` 超时 | 设置 `https_proxy`/`http_proxy` 环境变量或 Docker build args |

## 7. 更新上游数据（新卡 / 新脚本 / 新禁限表）与升级引擎

### 7.1 新卡、新文本、新脚本、新禁限卡表（日常更新）

上游数据源以固定提交号记录在 `scripts/pinned-sources.mjs` 与 `scripts/fetch-vendor.sh` 中（两处需保持一致，脚本会自动同步修改）。

```bash
export https_proxy=http://<proxy>:<port>   # 如构建机需要代理；可选 GITHUB_TOKEN 提高 API 限额
node scripts/check-upstream.mjs            # 查看 4 个上游（CardScripts / BabelCDB / LFLists / mycard）当前固定提交 vs 最新提交
node scripts/check-upstream.mjs --update   # 把落后数据源的固定提交自动写回 pinned-sources.mjs 与 fetch-vendor.sh
npm run data:update                        # = check-upstream --update → fetch-vendor.sh（重拉上游 + 抓取 MD 禁限卡表）→ build-data → 补下载新卡卡图 → check-data
npx vitest run && npm run build && npm run test:e2e
```

- **禁限卡表的自动更新**：`npm run data:update` 会先自动执行 `check-upstream.mjs --update`，因此 ProjectIgnis/LFLists（OCG / TCG / Traditional / World / GOAT / Speed / Rush / Rush-PreRelease）的固定提交会自动跟到最新并重拉；**Master Duel（MD）禁限卡表**没有可固定的公开仓库，由 `scripts/fetch-lflists.mjs` 在每次 `fetch-vendor.sh`（包括 `data:update` 与 GitHub Actions 构建部署）时从 Master Duel Meta 公开 API 实时抓取，按英文卡名映射到 BabelCDB 真实卡密后写入 `downloads/MasterDuel.lflist.conf`（无网络/接口失败时沿用已缓存文件，日期在规则不变时保持不变）。推送到 `main` 自动部署时也会重新抓取 MD 卡表；如需更新 ProjectIgnis 卡表，本地运行一次 `npm run data:update` 并提交 `scripts/pinned-sources.mjs` / `scripts/fetch-vendor.sh` 的提交号变化即可。

- **卡池范围**：`vendor/BabelCDB/cards.cdb` + 全部 `release-*.cdb`（已正式发售、使用官方卡号但尚未并入主库的卡包，如 `release-betb.cdb`），合并去重后写入 `cards.engine.bin` / i18n；未发售的 `prerelease-*.cdb`（临时卡号）以及 unofficial / rush / skills 数据库不导入。若希望收录未发售卡，可修改 `scripts/build-data.mjs` 中扫描 `release-*.cdb` 的过滤正则（注意临时卡号在正式发售时会变化）。
- **卡图**：`fetch-card-images.py` 会跳过已存在的卡图，只下载新卡；清单 `card-images.json` 与 `version.json` 的 `dataVersion` 自动更新（Service Worker 随之生成新缓存版本，客户端刷新即生效）。
- **需要同步更新的地方**（卡牌/脚本数量变化时）：首页断言 `tests/e2e/run-e2e.mjs` 中的「数据库卡牌 / 效果脚本」总数；`README.md`、`docs/TEST_REPORT.md`、`THIRD_PARTY_NOTICES.md` 与 `PLAN.md` 中的数量与提交号；`docs/DATA_COVERAGE.md` 与 `reports/*.json` 由 `npm run data:check` / `images:fetch` 自动重写。
- **禁限卡表变化**：若新 LFLists 或 Master Duel 卡表使内置示例卡组合规性变化，`tests/unit/presets.test.ts`（仅校验 OCG）会报错，按需调整 `src/decks/presets.ts`；`tests/unit/decks.test.ts` 只校验 `MasterDuel` 条目存在且规则值合法（0/1/2），不硬编码具体卡。
- **只改固定提交并推送也可以**：推送到 `main` 后 GitHub Actions 会自动重新拉取（`vendor/` 缓存按提交哈希隔离）、重建数据、跑单元/集成测试、补下载卡图并用新 base 版本重新部署；但工作流不运行 E2E，建议本地跑一次 `npm run test:e2e` 并先更新数量断言。
- **定时自动更新**：工作流另有 `schedule: cron '0 16 */3 * *'`（每 3 天北京时间 00:00）与手动 `workflow_dispatch`（`update_upstream` 默认 true）：自动把 4 个 GitHub 上游固定提交更新到最新、重拉数据与卡图（新卡只补下载缺失卡图）、实时抓取 Master Duel 禁限卡表、跑单元/集成测试并重新部署；上游无变化时产物与版本保持一致。

### 7.2 升级决斗引擎（ocgcore-wasm）

```bash
npm view ocgcore-wasm version              # 查看最新版本
npm install ocgcore-wasm@<新版本>          # 更新依赖（package.json / package-lock.json）
npm run data:check                         # 用新引擎逐卡加载 13,869 个脚本并执行 initial_effect
npx vitest run                             # 重点：query-codec / engine-basic / duel-mechanics / timing-mode / controller / worker-recovery / lifecycle-perf
npm run build && npm run test:e2e
```

- `scripts/prepare-assets.mjs` 会自动把 `node_modules/ocgcore-wasm/lib/ocgcore.sync.wasm` 复制到 `public/wasm/`，无需手工替换 WASM。
- 同步更新 `scripts/pinned-sources.mjs` 中 `ocgcore-wasm.version` 与 `coreCommit`（若官方发布说明中的 ygopro-core 提交变化），以及 `THIRD_PARTY_NOTICES.md`。
- **重点复核项**：`src/duel/protocol/query-codec.ts` 是为绕开 `ocgcore-wasm@0.1.7` 的 `readQuery` 缺陷而写（直接读取 `OcgCoreInternal` 的原始查询导出），见 `docs/PROTOCOL.md` §5；若新版本修复了 `readQuery` 或改变了内部导出/查询格式，需相应调整并用 `tests/unit/query-codec.test.ts` 与集成测试验证。若出现新的请求消息类型，需在 `src/duel/protocol/prompts.ts` / `encoder.ts` / UI 中补充支持。
- 升级完成后打包构建并推送到 `main`，GitHub Actions 自动部署。
