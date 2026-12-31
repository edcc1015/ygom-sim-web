# 卡组展开训练模拟器（Card Training Simulator）

移动端竖屏优先的游戏王卡组构筑、起手测试、展开练习与手坑应对训练工具。规则完全由真实的 **OCGCore 11.0**（EDOPro `ygopro-core` 经 `ocgcore-wasm@0.1.7` 编译的 WebAssembly 版本）在 Web Worker 中执行；纯前端静态站点，可离线使用（PWA）。

- **卡牌文本、效果脚本、禁限卡表来自固定版本的开源数据**；卡图（简体中文卡面，WebP）为可选的本地资源，由下载脚本从第三方社区图源（MyCard CDN 优先、YGOPRODeck 备用）按卡牌 ID 获取并压缩到 `public/cards/`，不随仓库分发；未下载卡图时自动回退为程序生成的通用占位卡面（详见 `THIRD_PARTY_NOTICES.md` 与「卡图」章节）。
- **全卡池**：`ProjectIgnis/BabelCDB` 的 `cards.cdb` 与已正式发售的 `release-*.cdb` 合并共 14,962 张卡牌，13,869 个效果脚本全部随站点分发（打包为单一 `scripts.pack.gz`，约 5.3MB），简体中文文本覆盖 14,960 张（其余 2 条为数据库中的纯 TOKEN 占位条目，回退英文）。
- **不是“少量测试卡”的演示**：Worker 内为全部脚本与卡牌数据，任选卡牌数据库中的卡组均可运行。数据覆盖率与逐卡初始化校验见 `docs/DATA_COVERAGE.md`。

## 功能一览

| 模块 | 说明 |
| --- | --- |
| 决斗引擎 | Worker 内运行 OCGCore WASM（sync 构建，不依赖 JSPI）；宿主注入牌堆/自定义起手；自研查询缓冲区解码器（修复上游 0.1.7 解码缺陷）；全部 21 种提示（`SELECT_*` / `SORT_*` / `ANNOUNCE_*` / 猜拳）均已实现 UI 与响应编码 |
| 竖屏决斗界面 | 对手信息→对手手牌→对手魔陷→对手怪兽→额外怪兽区/阶段条→己方怪兽→己方魔陷→手牌→操作栏；卡牌显示攻守/表示形式/表侧里侧/控制权/可发动/可选/已选/连锁标记/指示物/超量素材；点击弹操作面板（顶部附卡图）、长按看详情、区域高亮选择、手牌横向滚动；选卡（卡组/墓地/手牌/额外/除外/解放/素材/合计等级/排序/表示形式等）以类似 MD 的**底部独立浮层**呈现；仪式召唤等「合计等级」(SELECT_SUM) 选择支持连续多选/取消，卡牌按可读等级显示（整只祭品卡如「栗球兽卫」显示「等级 1（可作等级 8 的祭品）」而非引擎原始数值 65544），确认按钮按引擎规则实时校验是否达标/过量（不压缩上方场地，候选项均带卡图缩略图，右上角「∨ 收起 / ∧ 展开」可折叠后直接查看并点选场上卡牌）；界面采用「深夜牌桌」视觉（unslop 重设计）：墨黑中性阶 + 台灯黄铜单一强调色，线性图标集取代 emoji，正文 400/500/700 三档字重、4px 间距网格；决斗盘的真实卡图（场上/手牌/连锁弹窗）是唯一高饱和画面；中央回合/阶段提示为我方回合墨蓝底、对方回合墨红底（低饱和色面 + 发丝线）；弹层（选择浮层 `.pick-sheet`、连锁确认 `.chain-popup`、操作面板/区域查看器/卡牌详情/日志/菜单等所有 `.sheet`/`.modal`）均为磨砂玻璃（半透明墨色底 + `backdrop-filter: blur(16–18px)`，可隐约看到被模糊的场地与页面内容）；首页以真实卡图与牌垫格线在代码中拼出迷你对局预览；当引擎判定有可特殊召唤的怪兽（同调 / 超量 / 连接 / 灵摆 / 融合等）时：底部操作栏出现「特殊召唤（n）」按钮（黄铜描边，列表带卡图，标注同调召唤/超量召唤等），额外卡组按钮显示黄铜高亮与静态圆点，提示区显示「可特殊召唤：「…」」；也可点「额」打开额外卡组查看器（可特召的卡带「可特召」标记），点选后直接在操作面板中发动「特殊召唤」；墓地 / 除外区 / 卡组中可发动的效果同样在闲置时以「墓/除/额/卡」按钮高亮（静态圆点）+ 提示区「墓地/除外可发动：「…」」+ 查看器行内「可发动」徽标提示，点选后直接发动；场上怪兽卡图叠加等级/阶级/连接值图标徽标（与卡牌等级图标同款的星球黄星）与攻击力/守备力；里侧盖放的怪兽/魔法/陷阱显示真实卡图并叠加半透明黑色暗角（中心较淡、四周渐深；操作面板与卡牌详情中的盖卡同理，无卡图时回退「里侧表示 / ?」占位卡面）；守备表示的怪兽以蓝色描边 + 「守」盾牌徽标 + 卡图横向旋转标示；可发动卡牌（含手牌中可特殊召唤的怪兽，如废品前锋等自身效果直接特召的卡）带黄铜色描边、呼吸光晕与环绕漂浮的淡金色荧光粒子；场地卡槽位于中间行（两侧），后场 5 格与怪兽 5 格对齐，回合/阶段提示条保持紧凑；底部操作栏高度固定（提示文字行与按钮行始终占位），放置区域/是否发动等动态面板与错误提示浮于决斗盘上层显示，连锁弹窗、选卡浮层等弹出/收起时决斗盘不会被挤压或改变大小；效果简述按中英文对齐结果显示（中文译文错位时自动重映射或回退英文，避免张冠李戴）；**桌面 / 横屏布局**（`src/styles/landscape.css`、`duel-landscape.css`）：电脑浏览器或手机旋转横屏时，决斗界面左侧常驻卡牌详情面板（点击/悬停卡牌更新，含完整效果文本、属性、位置与最近日志；当前可发动的效果对应的完整效果段落文字直接变为黄铜高亮（不用独立提示框），多个效果时点击卡片弹出选择窗），右侧完整决斗盘；点按卡牌参照 Master Duel 在卡片左上显示「发动效果」（或通常召唤/特殊召唤/盖放等操作）按钮、右上显示「取消」按钮，多个可发动效果时点击后弹出选择窗；选卡浮层与弹层仅在决斗主区域弹出、不遮挡左侧面板；决斗盘格位高度按可用空间自适应，1920×1080 全屏等尺寸一屏完整显示；手机横屏（如 844×390 / 932×430）自动切换紧凑尺寸，一屏容纳完整决斗盘；首页双栏（左：标题+真实卡面对局预览，右：操作入口/最近卡组/引擎数据）、卡组管理/记录两列网格、宽屏桌面卡组编辑器左右双栏（左卡组列表 + 右常驻搜索面板）、练习设置/设置页两列表单；竖屏手机布局保持不变 |
| 连锁动画（MD 风格） | 参考游戏王 Master Duel 的连锁演出：发动连锁时暗化场地并弹出卡图 + 连锁序号徽标 `C1 / C2…` + 效果简述，右侧实时显示当前连锁堆叠；结算时逐条放大高亮正在处理的连锁卡（旋转黄铜光环 +「连锁 n · 处理」）；发动被无效 / 效果被无效时红色印章盖章动画（「发动被无效」「效果被无效」）；全部处理完显示「连锁处理完毕」；注意设置关闭界面动画或快速处理模式时自动隐藏 |
| 连锁确认小弹窗（MD 风格） | 需要连锁响应时在屏幕中央弹出小窗：显示当前连锁（如「C1 增援」）、可发动的卡牌**卡图**与名称，「发动 / 不发动」一键确认；可发动的效果多于一个时进入效果选择列表（每项附卡图缩略图 + 效果描述 +「返回」）；无可发动效果的空时点（ON 模式）显示当前连锁顶卡牌的卡图 |
| 回退上一步 | 顶部栏 `↶` 按钮：一键回退到上一个用户操作点（销毁并重建引擎后按日志重放，跳过被动对手与自动响应）；无可回退点时自动禁用；对局菜单中仍可选择任意历史点 |
| 时点提示 AUTO / ON / OFF | 类似 Master Duel 的时点切换，顶部栏按钮实时切换（AUTO：有可发动效果或强制连锁时才停下；ON：每个连锁时点都停下确认，即使没有可发动效果；OFF：自动跳过所有非强制连锁时点，不询问速攻/诱发响应；强制连锁永不被跳过；被动对手不受影响）。可在练习设置与设置页选择默认值 |
| 卡组编辑器 | 新建/重命名/复制/删除/最近编辑/封面；主/额外/副卡组；数量调整/排序；YDK 文件/文本导入导出；YDKE 卡组码（`ydke://…`）导入导出（任意导入框粘贴卡组码自动识别）；卡组文本导入导出；全卡池搜索（卡名/英文名/卡密/类型/种族/属性/等级·阶级·连接/攻守/刻度/魔陷子类型/系列字段+繁简子类筛选、排序）；标准/无限制/自定义三种合法性模式与禁限卡表（内置 9 份：OCG / TCG / **Master Duel（MD，构建时从 Master Duel Meta 公开 API 实时抓取并映射到卡密）** / Traditional / World / GOAT / Speed / Rush / Rush-Prerelease）；**每份卡组独立保存自己的检查模式与禁限卡表**，卡组管理列表按该卡组保存的设置显示「合规 / 不合规」并在旁边标明所用禁限卡表（如 `Master Duel · 2026-12-31`、`OCG · 2026.10`） |
| 展开练习 | 先攻/后攻、初始手牌数、自定义起手（双方分别配置，手坑干扰模式可预填灰流丽等）、LP、随机种子、对手控制模式（被动对手 / 双边手动 / 手坑干扰）、时点提示模式、一键重开（同种子同起手 / 新随机种子 / 清除自定义起手） |
| 练习辅助与记录 | 中文决斗日志（抽卡、召唤、检索、发动、连锁、移动原因、伤害等）；操作历史列表；练习记录保存（含完整重放日志与文本日志）、查看、删除、以相同种子重新练习、自动重放到结束；是否发动效果/是·否确认浮层显示完整提示文案，系统提示中的 `[%ls]` 场所/卡名与 `%d` 占位符替换为可读中文（如「是否在墓地发动「混沌之魔王-骸骨恶魔」的诱发类效果？」） |
| 录制展开路线 | 决斗中左上角菜单可「开始录制展开路线」，顶部回合状态左侧显示闪烁的 `REC` 标记；随时可在菜单「结束录制并保存」（显示已记录步数）。录制的操作段落保存在首页「录制与展开路线」列表，可查看、重命名、删除或导入：按引擎事件自动整理为路线节点（通常/特殊/融合/同调/超量/连接/灵摆/仪式召唤、魔法/陷阱/效果发动、抽卡、检索、送墓、解放、丢弃、除外、回手、盖放、表示形式变更、攻击、战斗、伤害、回复、支付 LP 等）；「展开路线图」采用**阶段一图流**（方案 P1）：按同调/融合等额外卡组召唤把展开分成若干阶段面板（如「阶段 1：01–06 步 · 同调召唤 加速同调士」），阶段内每一步是一个带**步数序号**的小卡片（步数徽标 + 动作标签 + 卡图 + 卡名），按 01、02… 一步步打；每步下方标注「↳ 来源步骤 卡名」严格说明是哪张卡的效果触发了这一步（特殊召唤/检索/回收/返回卡组等都从触发效果的卡连出）；同调等召唤步在单元内展示场上的**素材小卡（带各自步数）→ 红色箭头 → 召唤怪兽**；送墓/代价/丢弃/除外不再重复画大卡，而是在导致它的效果卡旁用小卡图批注「送墓·代价 / 送墓·效果」（即使之后不再使用也保留），旧录制里被拆开的「作为素材」节点自动合并、重复派发的同一次召唤自动去重、按规则进墓的魔法陷阱不入图；深色墨黑 + 黄铜风格，按 2 倍清晰度输出 PNG（超高时自动降为 1 倍），可保存到手机/电脑或分享；可导出 `.ygroute.json`（`format: cts-route`、`version: 1`）唯一记录文件，带格式/版本/大小（≤5MB）/节点数（≤600）校验与字段清洗，其他用户可在首页「导入记录文件」导入并查看路线图 |
| 回退重放 | 基于「初始配置 + 完整 4×u64 种子 + 全部响应」重建引擎并重放；重放前逐步校验提示类型与玩家，不一致立即中止；确定性由集成测试与 E2E 验证 |
| PWA / 离线 | Web App Manifest、Service Worker 版本化缓存（应用壳、WASM、卡牌数据、脚本包）；“设置与数据”页可一键缓存全部离线资源并查看逐项状态；离线刷新后可进入决斗（E2E 验证） |
| 本地存储 | IndexedDB 保存卡组、练习记录、录制路线、设置；备份导出/导入（JSON，≤20MB，结构校验，合并/覆盖两种模式）；配额不足提示；清除本机数据 |

## 快速开始（本地开发）

环境要求：Node.js ≥ 22.13（推荐 24）、npm；首次准备数据时需要访问 GitHub 的网络（可用代理）。

```bash
# 1. 安装依赖
npm ci

# 2. 拉取固定版本的开源引擎/脚本/卡牌数据库/禁限卡表到 vendor/ 与 downloads/
#    如果处于需要代理的网络环境：
#    export https_proxy=http://<proxy>:<port> http_proxy=http://<proxy>:<port>
bash scripts/fetch-vendor.sh

# 3. 生成站点静态数据资源（public/data/*.bin、scripts.pack.gz、lflists.json、version.json）
npm run data:build

# 4.（可选，推荐）下载卡图：简体中文卡面 → 压缩为 public/cards/<id>.webp（约 1.5 万张，约 280MB）
#    需要 Python 3 + Pillow（PIL），并保持上面的代理环境变量；可断点续传、重复运行会跳过已存在的卡图
#    跳过本步则全部使用通用占位卡面，功能不受影响
npm run images:fetch

# 5. 启动开发服务器（http://localhost:5173）
npm run dev
```

> `npm run dev` 下不注册 Service Worker；PWA 离线功能请使用 `npm run build && npm run preview` 验证。

### 构建与预览

```bash
npm run build      # 复制引擎 wasm、类型检查、vite 构建、生成 dist/sw.js（版本化缓存）
npm run preview    # 本地预览 dist/
```

`dist/` 即完整静态站点产物（含 `index.html`、`assets/`、`data/`、`wasm/`、`icons/`、`manifest.webmanifest`、`sw.js`），可直接部署到任意静态服务器。

更新新卡 / 新脚本 / 禁限卡表或升级引擎：`npm run data:update` 会自动执行 `node scripts/check-upstream.mjs --update`（检查并更新 CardScripts / BabelCDB / LFLists / mycard 固定提交）、`bash scripts/fetch-vendor.sh`（按新提交重拉上游，并实时抓取 Master Duel 禁限卡表，合并 ProjectIgnis/LFLists）、重建数据并补下新卡卡图；也可先单独运行 `node scripts/check-upstream.mjs [--update]` 查看更新 → 跑测试 → 推送 `main` 自动部署。**GitHub Actions 还会每 3 天在北京时间 00:00 自动执行一次上游更新（`check-upstream --update` + 重拉数据/卡图/禁限卡表含 MD 实时抓取）→ 跑测试 → 重新部署**（也可在 Actions 手动 Run workflow 并勾选 `update_upstream` 立即更新）。完整步骤（含引擎 `ocgcore-wasm` 升级与自研查询解码器复核项）见 `docs/DEPLOYMENT.md` §7。支持子路径部署：`BASE_PATH=/ygom-sim/ npm run build`（GitHub Pages 项目站点）；仓库已附带 `.github/workflows/deploy-pages.yml`，推送到 GitHub 并在 Settings → Pages 选择 GitHub Actions 即可发布，详见 `docs/DEPLOYMENT.md` §3。

### 测试

```bash
npm test                 # 单元 + 集成测试（Vitest，真实引擎在 Node 中运行）
npm run test:unit        # 仅单元测试
npm run test:integration # 仅集成测试（真实 OCGCore WASM）
npm run build && npm run test:e2e   # 端到端测试（Playwright + 本机 Chromium headless shell）
npm run data:check       # 重新生成卡牌数据覆盖率报告 docs/DATA_COVERAGE.md
```

最近一次实际运行结果见 `docs/TEST_REPORT.md`（单元/集成 204 项全部通过；E2E 56 步全部通过；截图位于 `docs/screenshots/`）。

## 数据资源说明

| 文件（`public/data/`） | 说明 |
| --- | --- |
| `cards.engine.bin` | 14,962 张卡（`cards.cdb` + `release-*.cdb`）的引擎数值（code/alias/type/level/attribute/race/attack/defense/lscale/rscale/link_marker/setcodes/ot/category），每卡 48 字节 |
| `cards.i18n.zh-CN.bin` / `en-US.bin` | 卡名、效果文本、脚本字符串（str1–str16）；按需切片解码 |
| `strings.zh-CN.json` / `en-US.json` | `!system` / `!victory` / `!setname` / `!counter` |
| `lflists.json` | 8 个禁限卡表（OCG / TCG / World / GOAT / Speed / Rush 等） |
| `scripts.pack.gz` | 13,869 个 Lua 脚本的二进制打包（gzip 后约 5.3MB；Worker 内解压为 32MB 缓冲区按名同步切片） |
| `version.json` | 数据版本号、上游提交、各文件 SHA-256、计数与体积 |
| `card-images.json` | 本地卡图清单（`{ version, format:'webp', width, count, codes:[...] }`）；文件不存在时界面使用占位卡面 |
| `../cards/<id>.webp`（即 `public/cards/`） | 卡图文件（宽 280px WebP，平均约 19KB/张），由 `npm run images:fetch`（`scripts/fetch-card-images.py`）生成，不纳入 Git 仓库；Service Worker 在浏览时按需缓存（`/cards/`），不随安装预缓存 |
| `wasm/ocgcore.sync.wasm` | 引擎 WASM（来自 `ocgcore-wasm@0.1.7/lib/ocgcore.sync.wasm`） |

更新数据版本：修改 `scripts/pinned-sources.mjs` 与 `scripts/fetch-vendor.sh` 中的固定提交 → 删除 `vendor/`、`downloads/` 后重新拉取 → `npm run data:build` → `npm run data:check` → 重新构建。`version.json` 的 `dataVersion` 变化会导致 Service Worker 生成新的缓存版本并清理旧缓存。

### 卡图（可选资源）

```bash
export https_proxy=http://<proxy>:<port>     # 如需代理
npm run images:fetch                          # 可加参数：python3 scripts/fetch-card-images.py --concurrency 32 --width 280 --quality 70 --force
```

- 脚本按 `public/data/cards.engine.bin` 的卡牌 ID 逐张下载：主图源 `https://cdn.233.momobako.com/ygopro/pics/<id>.jpg`（MyCard 社区 CDN，400×580 简体中文卡面），404 时回退 `https://images.ygoprodeck.com/images/cards_small/<id>.jpg`；随后缩放为宽 280px 的 WebP（质量 70）写入 `public/cards/<id>.webp`，并更新 `public/data/card-images.json` 与 `version.json`（`dataVersion` 随之变化）。
- 运行结果写入 `reports/card-image-report.json`；`npm run data:check` 会把卡图覆盖统计追加到 `docs/DATA_COVERAGE.md`。
- 运行时 `src/cards/card-images.ts` 解析卡图：自身 ID 存在卡图则直接使用；否则沿 BabelCDB 的 `alias` 链回溯到有卡图的本体卡；都没有则使用占位卡面。图片解码失败（`onError`）也会回退到占位卡面。
- 删除 `public/cards/` 或移除 `public/data/card-images.json` 并重新构建，即可完全回到占位卡面模式。卡图版权归原作者/权利人所有，请仅在有权使用的前提下启用。

## 目录结构

```text
src/
  app/            路由、应用状态（卡牌库/设置）、初始化
  pages/          首页、卡组管理、卡组编辑器、练习设置、决斗、练习记录、设置与数据
  components/     通用组件（占位卡面、卡牌详情、弹层、虚拟列表、卡牌选择器等）
  duel/
    engine/       core 宿主与会话（EngineHost/EngineSession）、DuelLoop、种子与洗牌
    protocol/     消息分类、提示构建、响应编码与校验、查询缓冲区解码器
    worker/       Web Worker（duel.worker.ts）、RPC 协议、主线程客户端、进程内客户端
    state/        快照构建、消息归约、日志格式化、Zustand 决斗 store
    controller/   决斗控制器、练习配置、被动对手策略、重放日志
    log/          事件 → 中文文本
    ui/           决斗界面辅助组件与客户端单例
  cards/          二进制解析、卡牌数据库、中文化常量
  decks/          卡组模型/工具、YDK 与文本导入导出、合法性检查、禁限表、示例卡组
  storage/        IndexedDB 封装、仓储、备份恢复、配额
  resources/      卡牌数据加载、离线缓存预热与状态
  styles/         CSS（无第三方 UI 框架）
scripts/          数据拉取/构建/检查、SW 生成、资源准备
tests/            unit / integration / e2e 与 helpers
docs/             DATA_COVERAGE.md、PROTOCOL.md、DEPLOYMENT.md、TEST_REPORT.md、screenshots/
deploy/nginx.conf Nginx 站点配置（Docker 内）   nginx.conf  裸机 Nginx 示例
Dockerfile  docker-compose.yml  .dockerignore  .env.example
PLAN.md  ARCHITECTURE.md  THIRD_PARTY_NOTICES.md  LICENSE
```

## 部署

- **Docker（推荐）**：`cp .env.example .env`（按需修改端口/代理）→ `docker compose up -d --build` → 访问 `http://<server>:8080`。详见 `docs/DEPLOYMENT.md`。
- **静态部署（Nginx）**：`npm ci && bash scripts/fetch-vendor.sh && npm run data:build && npm run build` → 将 `dist/` 复制到站点目录 → 使用根目录 `nginx.conf`（或 `deploy/nginx.conf`）作为站点配置，包含 WASM MIME、SPA 回退、缓存策略、安全响应头与 HTTPS 说明。
- **GitHub Pages**：推送到 GitHub 后由 `.github/workflows/deploy-pages.yml` 自动构建并部署（CI 内拉取固定上游数据、生成脚本包、下载卡图、跑单元/集成测试）；仓库根目录存在 `CNAME`（自定义域名）时以根路径 `/` 构建，否则项目站点使用 `/<仓库名>/`。详见 `docs/DEPLOYMENT.md` §3。

## 已知限制与未验证项（摘要）

- **未在真机/移动浏览器上实测**：自动化与截图均在桌面级 Chromium（headless shell）中模拟移动视口（360×800、390×844、430×932）完成；iOS Safari、Android Chrome、Firefox 的实际运行未验证（代码未使用 JSPI/SharedArrayBuffer 等实验特性，但请以真机测试为准）。Hover 不参与任何必要操作。
- **卡图来源与授权**：卡图由可选脚本从第三方社区图源按卡牌 ID 下载并本地缓存（简体中文卡面），版权归 Konami/集英社等权利人所有；如无相应使用授权，请不要运行 `npm run images:fetch`（站点将使用程序生成的通用占位卡面，功能完全一致）。
- **卡牌效果覆盖**：全部 13,869 个脚本已由真实引擎逐卡加载并执行 `initial_effect` 校验（14,958/14,962 成功；2 张上游缺脚本：88264978/88264979「真红眼暗钢龙」异画，2 条纯 TOKEN 条目无脚本属正常）；但**未逐卡验证全部 14,962 张卡在每种对局情形下的效果结算**。集成测试覆盖了代表性卡牌与全部召唤方式（详见 `docs/TEST_REPORT.md`）。
- **未导入 unofficial / rush / skill / pre-errata 脚本**（对应卡牌不在 `cards.cdb` 中）。
- **重放确定性**：在相同版本/配置/输入下经集成测试与 E2E 验证；若未来脚本使用非确定性来源（如 `os.time`），回退或复盘会在提示不一致时中止并提示。记录跨数据版本重放时给出警告。
- **被动对手**不做智能决策：仅按引擎允许的放弃/结束操作处理，强制选择时使用默认合法项并在日志标注。
- **未实现**：联机对战、AI 对手、起手概率分析（已保留控制器/引擎/统计层接口边界）。
- **依赖上游数据**：`ocgcore-wasm@0.1.7` 的 `readQuery` 缺陷通过项目内自研解码器绕开（未修改 npm 包），详见 `docs/PROTOCOL.md`。
- **浏览器存储**：清除浏览器数据或使用隐私模式会丢失本地卡组/记录，建议定期在“设置与数据”导出备份。

## 文档索引

- `PLAN.md` — 开发计划与阶段划分
- `ARCHITECTURE.md` — 架构设计与关键技术决策
- `docs/PROTOCOL.md` — 引擎协议适配说明（消息/响应/查询缓冲区/被动对手/重放）
- `docs/DATA_COVERAGE.md` — 卡牌与脚本覆盖率报告（自动生成）
- `docs/TEST_REPORT.md` — 实际测试结果、性能测量、截图清单、已知问题
- `docs/DEPLOYMENT.md` — 服务器部署步骤（静态 + Docker + HTTPS + 更新）
- `THIRD_PARTY_NOTICES.md` — 第三方组件、数据来源与许可证
