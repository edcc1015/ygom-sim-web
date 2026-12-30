# 架构设计（ARCHITECTURE）

## 1. 总览

```text
┌──────────────────────────── 主线程（React UI） ────────────────────────────┐
│ pages/ (首页 · 卡组编辑 · 练习设置 · 决斗 · 记录 · 设置)                     │
│ duel/state/store.ts (Zustand)  ◄── 快照 + 日志 + 提示 + 控制器状态            │
│ duel/controller/duel-controller.ts  ── 被动对手策略 / 重放日志 / 回退/重开    │
│ cards/card-db.ts（元数据、i18n、检索）   decks/*（YDK、合法性、禁限）          │
│ storage/*（IndexedDB：卡组、记录、设置、备份）                              │
└───────────────▲──────────────────────────────────────────────┬──────────────┘
        postMessage（结构化克隆，按决策点批量）                    │
┌───────────────┴──────────────────── Web Worker ────────────────────────────┐
│ duel/worker/duel.worker.ts                                                  │
│   ├─ engine/core-adapter.ts   （ocgcore-wasm sync，createDuel/duelProcess）  │
│   ├─ engine/card-reader.ts    （cards.engine.bin → OcgCardData）             │
│   ├─ engine/script-reader.ts  （scripts.pack → Lua 源文本）                  │
│   ├─ engine/lifecycle.ts      （实例计数、销毁、泄漏检测）                    │
│   ├─ protocol/*               （消息分类、诊断、提示构建、响应校验）           │
│   ├─ state/snapshot.ts        （duelQueryField + duelQueryLocation → 快照）  │
│   └─ state/reducer.ts         （消息 → 事件/连锁/日志片段）                   │
└───────────────────────────────▲────────────────────────────────────────────┘
                                │ 同步回调（cardReader / scriptReader / errorHandler）
                      OCGCore 11.0 WASM（edo9300/ygopro-core @ 1e3bcfd）
```

**单一权威**：凡涉及规则状态（区域、表示形式、攻守、LP、连锁、可选操作），一律以引擎查询结果为准。
前端不实现召唤/效果/连锁规则；`protocol/` 只做「引擎提示消息 → 可操作 UI 模型」的翻译和「UI 选择 → 引擎响应」的编码。

## 2. 目录结构

```text
src/
  app/         路由、应用外壳、初始化（资源加载、SW 注册）
  pages/       页面级组件
  components/  通用组件（卡牌卡面、卡牌详情弹层、弹窗、虚拟列表等）
  duel/
    engine/    core-adapter / card-reader / script-reader / lifecycle
    protocol/  decoder(消息分类与诊断) / encoder(响应构造与校验) / messages / prompts
    worker/    duel.worker.ts 与 RPC 协议
    state/     types / snapshot / reducer / log / store
    controller/ duel-controller / passive-opponent / replay
  cards/       卡牌数据加载、文本解析、搜索
  decks/       卡组模型、YDK/文本导入导出、合法性、禁限卡表、卡组 store
  storage/     IndexedDB 封装、备份恢复
  resources/   数据清单、缓存/离线下载、初始化进度
  hooks/  styles/  types/
```

## 3. 引擎适配层

### 3.1 为什么用 sync 构建
`ocgcore-wasm` 同时提供 JSPI（异步）与 sync（Asyncify）两个构建。sync 构建不要求 `WebAssembly.Suspending`，在所有主流浏览器（含尚未默认启用 JSPI 的 Safari）都能运行；代价是导入的 wasm 体积略大、有 Asyncify 开销，但在单机训练场景中可忽略。所有回调（`cardReader` / `scriptReader`）在 sync 构建中必须**同步**返回，因此卡牌数据与脚本包在 Worker 初始化时整体载入内存。

### 3.2 决斗创建流程（worker 侧）
1. `createCore({ sync: true, wasmBinary })`：wasm 二进制从 `/wasm/ocgcore.sync.wasm` 获取。
2. `lib.createDuel({ flags, seed, team1, team2, cardReader, scriptReader, errorHandler })`。
3. `lib.loadScript(handle, 'constant.lua' | 'utility.lua', ...)`（引擎不会自动加载，必须由宿主预加载；已在 Phase 0 验证）。
4. 按卡组顺序调用 `lib.duelNewCard` 注入双方主卡组 / 额外卡组：
   - 牌堆数组约定 `deck[0..n-1]` 为「从卡组顶到底」。
   - **实测**：本版本引擎的 `field::add_card` 中 `sequence=0` 将卡放到牌堆顶且不触发洗牌检查，而 `Processors::Startup` 会在启动前清零洗牌检查标志——即 `startDuel` **不会**自动洗切牌堆（与 `PSEUDO_SHUFFLE` 无关）。
   - 因此开局的「正常洗切」由**宿主**完成：`EngineHost.createSession` 用由用户种子派生的确定性 PRNG（`createRng(`${seedInput}:deck:${team}`)`，mulberry32）对主卡组与额外卡组做 Fisher–Yates 洗牌，再**逆序**（先底后顶）以 `sequence=0` 注入。相同 `seedInput` + 相同卡组顺序必然得到相同的牌堆顺序。
   - 自定义起手：`customHand` 中的卡以 `location=HAND` 在 `startDuel` 前直接注入手牌，`startingDrawCount = max(0, handSize - customHand.length)`，剩余起手由引擎从洗切后的牌堆顶正常抽取。不需要 `PSEUDO_SHUFFLE`。
5. `lib.startDuel(handle)`。
6. 循环（`DuelLoop.advance`）：`duelProcess` → `duelGetMessage` → 若 `CONTINUE` 继续；`WAITING` 时取最后一条请求类消息为提示、构建引擎查询快照返回主线程；`END` 结束。收到 `WIN` 消息时即使引擎仍返回 `WAITING` 也按 `END` 处理（引擎发 WIN 后不会自行清空处理器队列）。

### 3.3 随机种子
- 决斗种子为 4×u64（xoshiro256**），禁止全 0。
- 用户输入的种子字符串（任意文本或数字）经 `cyrb128` 哈希扩展为 4 个 64 位整数；重放日志记录完整四元组与用户原始输入。
- 宿主洗牌 PRNG 与引擎 RNG 使用同一用户种子的不同域前缀派生，互不干扰且完全可复现。

### 3.4 生命周期与内存
- 每个 Worker 同时只持有一个决斗句柄（按需懒创建 core）。重开/回退先 `destroyDuel` 再重建。
- `lifecycle.ts` 记录 `created / destroyed / active` 计数，E2E 与集成测试连续重开验证无泄漏；决斗结束保留句柄供查看结果，离开决斗页或重开时销毁。

## 4. 协议适配

消息与响应的二进制解码/编码由固定版本的 `ocgcore-wasm` 完成（其 `messages.ts` / `responses.ts` 与 `ygopro-core` @ `1e3bcfd` 的 `MSG_*` 定义一一对应，已核对 `type_message.ts` / `type_core.ts` 枚举）。本项目在 `src/duel/protocol/` 增加：

- `messages.ts`：消息类型名称、分类（提示类 / 请求类 / 状态类 / 隐藏信息类 / 诊断类）、是否影响规则状态。
- `decoder.ts`：对 `duelGetMessage()` 结果做规范化与诊断——未知类型、解析失败（由引擎绑定记录）、`RETRY`、`MATCH_KILL` 等特殊消息均记录到诊断列表并向 UI 提示，不静默忽略。
- `encoder.ts`：21 种响应构造器 + 发送前校验（依据当前提示消息的 `min/max/can_cancel/可选列表` 等），非法选择在 UI 层即被阻止；引擎返回 `RETRY` 时记录诊断。
- `prompts.ts`：把请求类消息转为统一的 `Prompt` 判别联合（`idle`、`battle`、`chain`、`effectYn`、`yesNo`、`option`、`card`、`unselectCard`、`place`、`disfield`、`position`、`tribute`、`counter`、`sum`、`sortCard`、`sortChain`、`announceRace`、`announceAttrib`、`announceCard`、`announceNumber`、`rockPaperScissors`），每个提示带有玩家、可选索引及上下文描述（如效果文本）。

### 4.1 效果描述文本
引擎消息中的 `description: bigint` 按 OCGCore 规则解析：
- `desc >> 20 != 0`：卡牌专属文本，`code = desc >> 20`，`index = desc & 0xfffff` → 该卡 `texts.str{index+1}`；
- 否则 `index = desc & 0xfffff` → `strings.conf` 的 `!system <index>`。
中文优先，缺失回退英文。

## 5. 状态同步模型

每个 `WAITING` / `END` 决策点，Worker 执行 `buildSnapshot()`：
- `duelQueryField()`：LP、各怪兽区/魔陷区占用与素材数、各区域数量、连锁列表。
- 对每方 `HAND`、`DECK`、`EXTRA`、`GRAVE`、`REMOVED`、`MZONE`、`SZONE` 调用底层 `_ocgapiDuelQueryLocation` 原始缓冲区查询（`ALL_QUERY_FLAGS`），由项目自研的 `protocol/query-codec.ts` 解码。
  - 原因：`ocgcore-wasm@0.1.7` 自带的 `readQuery` 缺少 `QUERY_TYPE` 分支（导致任何含 TYPE 的查询错位返回 null）且 `COUNTERS` 字节序相反。自研解码器直接按实测的 WASM 输出格式解码（属性序列 `[u16 size][u32 flag][payload]`，空槽为单个 `u16 0`，`END` 标记 `0x80000000`），对未知属性按 size 跳过。样本与格式见 `docs/PROTOCOL.md` §5 与 `tests/unit/query-codec.test.ts`。
- 区域映射（实测）：`SZONE` 的 0..4 号为魔陷区（MR5 中 0 与 4 同时是灵摆区），5 号（`location=FZONE`）为场地魔法区；`MZONE` 的 0..4 为主要怪兽区，5、6 为双方共用的额外怪兽区格位（按 controller 归并到 `emzone[0..1]`）；`DECK` 查询返回底→顶顺序，快照反转为顶→底。
- 每张卡：`code`、`controller`、`location`、`sequence`、`position`、`overlaySequence`、`owner`、`attack/defense`（当前值）、`baseAttack/baseDefense`、`level/rank`、`linkRating/linkMarker`、`lscale/rscale`、`counters`、`overlayCards`（素材卡密列表）、`overlayCount`（来自字段查询）、`isPublic/isHidden`、`status`、`reason`。
- LP 以有符号 32 位保存（引擎字段查询为 u32 传输，伤害溢出时可能为负值）。
- 消息流在同一批次内先经 `reduceMessages()` 提炼为**事件**（抽卡、召唤、发动、连锁、移动原因、伤害、LP 变化、洗切、公开等），主线程据此生成中文日志（`duel/log/format.ts`）；随后快照整体替换展示状态。即使某条消息缺少专门处理，界面状态仍与引擎一致，未知消息会进入诊断列表。
- 提示构建：`protocol/prompts.ts` 把请求消息转为 `DuelPrompt`；`HINT`（`MESSAGE`/`SELECTMSG`/`OPSELECTED`）中的描述编号解析为中文后作为 `hint` 附在提示上。

### 5.0 交互补充规则（控制器）
- **时点提示模式（AUTO / ON / OFF）**：`PracticeConfig.timingMode`（界面顶部栏可随时切换，默认值来自练习设置/设置页）。AUTO：空连锁窗口自动放弃、有可发动选项时停下；ON：每个连锁时点都停下（含空窗口）；OFF：自动放弃所有非强制连锁窗口。被动对手与强制连锁不受影响。自动处理的提示通过 `applyDecision(..., exposePrompt=false)` 不暴露给界面，避免自动时点在 UI 上闪现。
- **连锁确认小弹窗**：`DuelPage` 在 `prompt.kind === 'chain'` 时显示居中对话层（显示当前连锁、可发动卡牌、发动/不发动按钮；多于一个可发动效果时再进入选择列表），取代原先的底部列表。
- **空连锁窗口自动跳过（AUTO）**：`SELECT_CHAIN` 且 `forced=false && selects.length===0` 时只可能放弃，控制器自动提交 `chain(null)` 并记入响应日志与历史（`auto:true`），不打扰用户。
- **被动对手**：`controller/passive-opponent.ts` 仅在 `opponentMode='passive'` 且提示属于对方座位时自动响应（规则见 `docs/PROTOCOL.md` §8）；自动响应之间可插入可配置的界面停顿（快速模式为 0）。
- **历史与回退**：历史点记录「到达该提示前已提交的响应数」。回退 = `destroyDuel` → 以相同 config/seed 重建 → 重放前 n 条响应（逐步校验提示类型与玩家）→ 截断后续历史与响应 → 停在目标提示。顶部栏「回退上一步」按钮回退到当前点之前最近的非自动、非结束历史点；重开（相同种子）直接重建；新种子替换 `seedInput`。

### 5.1 隐藏信息
引擎查询会返回双方所有卡牌（含对方手牌、双方卡组顺序）。UI 层按练习模式决定可见性：
- 单边练习（被动对手 / 手坑干扰）：对方手牌默认隐藏（手坑干扰模式下，对方起手由用户配置，可展开查看）；对方卡组顺序隐藏。
- 双边手动 / 明牌练习：可切换查看双方手牌与卡组。
- 引擎卡组顺序只用于「查看剩余卡组」辅助功能。

## 6. 决斗控制器与响应记录

`duel-controller.ts`（主线程）持有当前 `Prompt`，负责：
- 用户提交响应 → 校验 → 写入 `responseLog` → 发往 Worker → 接收 `{status, messages, events, snapshot, prompt, diagnostics}`。
- 被动对手：当 `prompt.player === opponentSeat` 且非手动模式时，`passive-opponent.ts` 生成策略响应：
  - `SELECT_CHAIN`（非强制 / 可取消）：`index: null` 放弃；**强制触发**（`forced` 且无可跳过）时选择引擎给出的第一个合法项并在日志中注明。
  - `SELECT_IDLECMD` / `SELECT_BATTLECMD`：`to_ep` 结束回合/阶段。
  - `SELECT_EFFECTYN` / `SELECT_YESNO`：仅当引擎允许「否」时选否；若必须选择（如必须处理的选项），采用合法默认并记录。
  - 其他无法跳过的强制选择（选卡、选位置、宣言等）：优先合法默认策略（`passiveStrategy`），若不存在安全默认（例如随机弃手牌）则按引擎约束选择第一项并在日志中标记「被动对手自动处理」。
  - 每次自动响应与用户响应一样计入 `responseLog`，保证可重放。
- 重放/回退：`replay.ts` 定义 `ReplayRecord = { version, config(卡组牌堆顺序、种子、LP、起手、模式、flags), responses: {promptType, player, response}[] }`。回退到第 k 步 = 销毁当前决斗 → 以同一 config 重建 → 依序自动重放前 k 条响应 → 停在对应提示。若重放过程中出现与记录不一致的提示类型或玩家，立即中止并报告（禁用不可靠回退）。

## 7. 数据资源格式

| 文件 | 内容 |
| --- | --- |
| `data/cards.engine.bin` | 头部 `OCGE` + 版本 + 数量；每卡 48 字节：code, alias, type, levelPacked(level / rscale / lscale), attribute, linkMarker, atk, def, race, ot, category, setcodes[4]。按 code 升序。 |
| `data/cards.i18n.zh-CN.bin` / `en-US.bin` | 头部 `OCGI` + 数量 + 偏移表（count+1 个 u32）；数据区每卡 18 个 NUL 结尾 UTF-8 字段：name, desc, str1..str16。主线程按需切片解码并缓存。 |
| `data/strings.zh-CN.json` / `en-US.json` | `!system` / `!victory` / `!setname` / `!counter`。 |
| `data/lflists.json` | 8 个禁限卡表。 |
| `data/scripts.pack(.gz)` | 头部 `OCGS`；条目表（nameLen, name, originLen, origin, offset, len），数据区为 Lua 源文本。official 优先于 pre-release。 |
| `data/version.json` | 数据版本号、上游提交号、各文件 SHA-256、计数。 |
| `wasm/ocgcore.sync.wasm` | 引擎 WASM 二进制（与 npm 包 `ocgcore-wasm@0.1.7` 一致）。 |

## 8. 卡组与合法性

- `Deck = { id, name, coverCode, main: number[], extra: number[], side: number[], createdAt, updatedAt }`。
- 卡组顺序即用户看到的顺序；进入决斗时主卡组顺序作为初始牌堆序（随机模式由引擎洗切）。
- YDK：`#created by ...` / `#main` / `#extra` / `!side` 分节；导入时校验行格式、卡牌存在性、大小限制（≤1MB）、数量上限；导出包含 `#main/#extra/!side`。
- 卡组文本：每行 `数量 卡名` 或 `数量 卡牌ID`（同时导出中文名）。
- 合法性检查（`decks/legality.ts`）：
  - 模式 `standard`：主卡组 40–60、额外 ≤15、副卡组 ≤15；同名卡（按引擎规则：同 code，或与卡组中已有卡存在 alias 关系计为同名）最多 3 张；遵守所选禁限卡表（0/1/2）。
  - 模式 `unlimited`（无禁限练习）：仅检查张数上限与卡牌合法性；同名上限可配置（默认 3，可设为不限）。
  - 模式 `custom`（自定义练习）：仅要求主卡组 ≥1、额外 ≤15（或完全跳过），用于任意构筑练习。

## 9. 存储（IndexedDB）

数据库 `card-training-sim`：`decks`（卡组）、`records`（练习记录/重放日志）、`settings`（键值：设置、最近卡组、上次种子等）、`meta`（数据版本等）。所有读写经 `storage/idb.ts`；配额不足（`QuotaExceededError`）时向 UI 报错并保留导出入口。备份文件为 JSON（`{ format: 'cts-backup', version, decks, records, settings }`），导入前校验结构与大小。

## 10. PWA 与缓存

- `public/manifest.webmanifest`：standalone、portrait、主题色、SVG 与 PNG 图标（含 maskable）、快捷入口（开始练习 / 卡组管理）。
- `dist/sw.js` 由 `scripts/build-sw.mjs` 在 `vite build` 之后生成：扫描 `dist/` 注入预缓存清单，缓存版本 `cts-<dataVersion>-<buildId>`（buildId 为全部产物内容哈希前 10 位）。
  - 预缓存（install）：`index.html`、带哈希的 `assets/*`、图标、manifest、`/wasm/ocgcore.sync.wasm`、`/data/` 下小型 JSON 与 `cards.engine.bin`。
  - 按需缓存（fetch，cache-first）：`/data/cards.i18n.*.bin`、`/data/scripts.pack.gz`（大文件不阻塞安装）、其余 `/data/`、`/wasm/`、`/assets/`、`/icons/`。
  - 导航请求：优先返回缓存的 `/index.html`，缺失时回退网络。
  - 匹配使用 `ignoreVary: true`（模块脚本带 `Origin` 头，而预缓存响应可能含 `Vary`）。
  - `activate` 时删除旧版本 `cts-*` 缓存并 `clients.claim()`；`install` 时 `skipWaiting()`。
- 页面侧 `src/resources/offline.ts`：「下载 / 缓存全部离线数据」依次请求 12 个关键资源（应用壳 + WASM + 8 个数据文件）促使其进入缓存，并逐项检查缓存状态；`clearOfflineCaches()` 清理 `cts-*` 缓存。
- 数据版本变化（`version.json` 的 `dataVersion`）会导致新 SW 版本与新缓存名，旧缓存在激活时清理；页面不缓存旧 service worker 脚本（Nginx 对 `/sw.js` 设置 `no-cache`）。
- 浏览器存储配额不足时，存储层将 `QuotaExceededError` 包装为中文提示（`StorageError`），设置页展示 `navigator.storage.estimate()` 并支持申请持久化存储。
- 不拦截跨域请求；无外部 API 依赖。

## 11. 已知限制（如实记录）

- 重放的确定性依赖引擎在相同输入下可复现；已对测试覆盖的场景验证（单元/集成/E2E）。若脚本使用非确定性来源（未覆盖的极端卡牌），回退功能会在检测到提示不一致时中止并提示。
- 引擎绑定库固定设置 `enableUnsafeLibraries: true`（允许 Lua 脚本使用部分标准库）。我们仅加载固定提交的可信脚本包，不接受用户上传脚本；此行为记录于第三方说明。
- 未导入 unofficial/rush/skill 脚本与对应数据库，卡池范围为 BabelCDB `cards.cdb` 与全部 `release-*.cdb`（已正式发售卡包）合并的 14,962 张；未发售的 `prerelease-*.cdb` 也未导入。
- 上游数据缺口：88264978/88264979 无脚本（见 `docs/DATA_COVERAGE.md`）。
- 卡图：默认使用程序生成的通用占位卡面（`src/components/CardFace.tsx`）；未接入任何外部卡图源。
- 真机浏览器（iOS Safari / Android Chrome / Firefox）与 Docker/Nginx 运行时未在本环境实测，详见 `docs/TEST_REPORT.md` §6。
