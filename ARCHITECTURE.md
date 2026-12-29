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
   - 引擎 `field::add_card`：`sequence=0` 将其放到牌堆顶（`push_back`，抽卡取 `back()`）。因此**逆序**注入（先注入牌堆底，最后注入牌堆顶）。
   - 正常随机起手：引擎在 `startDuel` 时用种子洗切（非 `PSEUDO_SHUFFLE`）。
   - 自定义起手：设置 `PSEUDO_SHUFFLE`，由我方用同一随机种子生成器做 Fisher–Yates 洗牌，再把指定的起手牌放到牌堆顶后注入；额外卡组同样由我方洗牌后注入。
5. `lib.startDuel(handle)`。
6. 循环：`duelProcess` → `duelGetMessage` → 若 `CONTINUE` 继续；`WAITING` 时读取最后一个提示消息，构造提示与快照返回主线程；`END` 结束。

### 3.3 随机种子
- 决斗种子为 4×u64（xoshiro256**），禁止全 0。
- 用户输入的种子字符串（任意文本或数字）经 `xmur3` 哈希扩展为 4 个 64 位整数；重放日志记录完整四元组与用户原始输入。
- 自定义起手的我方洗牌使用由用户种子派生的 `mulberry32` 序列，保证确定性且与引擎 RNG 独立。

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
- `duelQueryField()`：卡组/手牌/墓地/除外/额外数量、各怪兽区与魔陷区表示形式与素材数、连锁列表。
- 对每个区域调用 `duelQueryLocation()`（`flags = ALL`）：
  - `MZONE`/`SZONE`（0..6，含 P 区与场地：EDOPro 中 PZONE 位于 SZONE 的 0、4 号位或独立 PZONE，取决于规则标志；本作固定 MR5，灵摆区与魔陷区共用区域 0/4，通过引擎返回的 `location` 区分）、`FZONE`、`PZONE`、`EMZONE`（5 个格子按 sequence 1..5 映射到 `MZONE` 的 controller 0/1 sequence 5/6 与额外怪兽逻辑）、`HAND`、`GRAVE`、`REMOVED`、`DECK`（训练辅助，可见）、`EXTRA`、超量素材（`OVERLAY` + `overlaySequence`）。
- 额外怪兽区：EDOPro core 中额外怪兽区是 `MZONE` 的 sequence 5、6（双方各两个共用格）：controller 0 的 5/6 与 controller 1 的 5/6 对应同一物理格？——以引擎查询结果为准，`snapshot.ts` 中将 `(controller, MZONE, seq 5|6)` 归并到 2 个共享 EMZONE 格位。
- 快照包含每张卡的：`code`、`controller`、`location`、`sequence`、`position`、`overlaySequence`、`owner`、`attack/defense`（当前值）、`baseAttack/baseDefense`、`level/rank/link`、`counters`、`overlayCards`（素材 code 列表）、`isPublic/isHidden`、`status`、`targetCards` 等。
- 消息流在同一批次内先经 `reducer.ts` 提炼出**事件**（抽卡、召唤、发动、连锁、移动、伤害、LP 变化、洗切、公开等）用于日志和动效提示，随后快照整体替换展示状态。两者互不依赖：即使某条消息缺少专门处理，界面状态仍与引擎一致。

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

- `public/manifest.webmanifest`：standalone、portrait、主题色、图标（SVG/PNG 占位生成）。
- `public/sw.js`（构建时由 `scripts/build-sw.mjs` 注入版本清单）：预缓存应用壳（`index.html`、JS/CSS、图标、`wasm/ocgcore.sync.wasm`、`data/*`），`scripts.pack.gz` 与 `data/*` 采用 cache-first + 版本化缓存名（`cts-v<dataVersion>-<buildHash>`）；旧版本缓存在 activate 时清理。
- 不拦截跨域请求；无外部 API 依赖。
- 更新：页面监听 `registration.updatefound`，提示用户刷新；数据版本变化时重新缓存。

## 11. 已知限制（如实记录）

- 重放的确定性依赖引擎在相同输入下可复现；已对测试覆盖的场景验证。若脚本使用非确定性来源（未覆盖的极端卡牌），回退功能会在检测到提示不一致时中止并提示。
- 引擎绑定库固定设置 `enableUnsafeLibraries: true`（允许 Lua 脚本使用部分标准库）。我们仅加载固定提交的可信脚本，不接受用户上传脚本；此行为记录于第三方说明。
- 未导入 unofficial/rush/skill 脚本与对应数据库，卡池范围为 BabelCDB `cards.cdb` 的 14,794 张。
- 卡图：默认使用程序生成的通用占位卡面；预留 `cards/image-resolver` 适配层，仅从用户自行配置的合法来源（本地目录/URL 模板）加载。
