# 引擎协议适配说明（PROTOCOL）

本文档说明本项目如何对接 **OCGCore 11.0**（`ocgcore-wasm@0.1.7`，其 WASM 编译自 `edo9300/ygopro-core` @ `1e3bcfd`）的消息协议、响应编码与查询接口。所有结论均来自对实际 WASM 二进制行为的验证（集成测试与原始字节采样），而非凭记忆猜测。

> 参考源码：`vendor/ygopro-core/`（`scripts/fetch-vendor.sh` 拉取的固定提交，仅作协议审计用途）、`node_modules/ocgcore-wasm/dist/index.js`（固定版本的解码/编码实现）。

## 1. 总体流程

```text
lib.createDuel({ flags, seed[4×u64], team1, team2, cardReader, scriptReader, errorHandler })
  → lib.loadScript(handle, 'constant.lua')     ← 引擎不会自动加载基础脚本，必须由宿主预加载
  → lib.loadScript(handle, 'utility.lua')
  → lib.duelNewCard(...) × N                   ← 注入初始手牌（自定义起手）、主卡组、额外卡组
  → lib.startDuel(handle)
  loop:
    status = lib.duelProcess(handle)           ← END(0) / WAITING(1) / CONTINUE(2)
    messages = lib.duelGetMessage(handle)      ← 自上次调用以来的全部消息（按顺序）
    if status == CONTINUE: 继续
    if status == WAITING: 根据最后一条请求类消息构造提示 → 玩家响应 → lib.duelSetResponse(handle, resp) → 继续
    if status == END: 结束（见 §4 关于 WIN 的说明）
```

- 使用 **sync（Asyncify）构建**，不需要 JSPI；`cardReader` / `scriptReader` 必须同步返回，因此卡牌数据（`cards.engine.bin`，0.7MB）与全部脚本（`scripts.pack.gz`，解压后 32MB）在 Worker 初始化时整体载入内存。
- 引擎调用 `cardReader(code)` 获取卡牌数值（`OcgCardData` 字段映射见 `src/cards/binary.ts: toOcgCardData`），`scriptReader(name)` 获取 Lua 源文本（`c<code>.lua` 或根目录基础脚本名，如 `proc_fusion.lua`、`constant.lua`）。通常怪兽、衍生物不需要脚本，`EngineHost` 不会将其缺失记为异常。

## 2. 卡牌注入与牌堆顺序（已在真实引擎上验证）

引擎源码 `field::add_card`：`list_main.back()` 为卡组顶；注入 `sequence = 0` 会 `push_back` 到卡组顶且**不**触发洗牌检查；`sequence = 1` 插入卡组底；`sequence >= 2` 才会标记 `shuffle_deck_check`。而 `Processors::Startup` 会在处理启动事件前把 `shuffle_deck_check` 清零——**实测本版本 WASM 在 `startDuel` 时不会自动洗切牌堆**。

因此本项目约定：

- 主卡组数组 `main[0..n-1]` 表示「卡组顶 → 卡组底」；注入时**逆序**（先注底、最后注顶）并始终使用 `sequence = 0`。
- **开局的卡组洗切由宿主完成**：`EngineHost.createSession` 使用由用户种子派生的确定性 PRNG（`createRng(`${seedInput}:deck:${team}`)`，mulberry32）对主卡组与额外卡组执行 Fisher–Yates 洗牌后注入。相同 `seedInput` + 相同卡组顺序 ⇒ 完全相同的牌堆顺序。
- 引擎自身的随机数（硬币、骰子、随机选择、效果洗切等）使用 `createDuel` 传入的 xoshiro256** 种子，由用户种子经 `cyrb128` 扩展为 4×u64（`src/duel/engine/seed.ts`）。
- **自定义起手**：`customHand` 中的卡牌在 `startDuel` 前以 `location = HAND` 直接注入初始手牌，`startingDrawCount` 相应减少（`max(0, handSize - customHand.length)`），剩余起手张数由引擎从洗切后的牌堆顶正常抽取。玩家与对方均可分别配置。
- 额外卡组以 `location = EXTRA` 注入（顺序经额外卡组 PRNG 洗牌；`extra` 数组）。

## 3. 消息类型覆盖（`protocol/messages.ts`、`state/events.ts`、`protocol/prompts.ts`）

解码由 `ocgcore-wasm@0.1.7` 的 `duelGetMessage()` 完成（与 `type_message.ts` 的 `OcgMessageType` 枚举一一对应）。本项目的分类与处理：

| 类别 | 消息 | 处理方式 |
| --- | --- | --- |
| 请求类（21 种，触发 `WAITING`） | `SELECT_IDLECMD`、`SELECT_BATTLECMD`、`SELECT_CHAIN`、`SELECT_EFFECTYN`、`SELECT_YESNO`、`SELECT_OPTION`、`SELECT_CARD`、`SELECT_UNSELECT_CARD`、`SELECT_PLACE`、`SELECT_DISFIELD`、`SELECT_POSITION`、`SELECT_TRIBUTE`、`SELECT_COUNTER`、`SELECT_SUM`、`SORT_CARD`、`SORT_CHAIN`、`ANNOUNCE_RACE`、`ANNOUNCE_ATTRIB`、`ANNOUNCE_CARD`、`ANNOUNCE_NUMBER`、`ROCK_PAPER_SCISSORS` | `buildPrompt()` 转换为 `DuelPrompt` 判别联合（`state/types.ts`）→ UI 展示/选择 → `protocol/encoder.ts` 构造 `OcgResponse` → `validateResponse()` 本地校验 → `duelSetResponse` |
| 回合 / 阶段 | `NEW_TURN`、`NEW_PHASE` | 更新元状态（回合数、回合玩家、阶段），写入快照与日志 |
| 生命周期 | `START`、`WIN` | `WIN` 触发胜负记录并结束对局（见 §4） |
| 卡牌移动 / 召唤 / 表示形式 | `MOVE`、`POS_CHANGE`、`SET`、`SWAP`、`SUMMONING`、`SUMMONED`、`SPSUMMONING`、`SPSUMMONED`、`FLIPSUMMONING`、`FLIPSUMMONED`、`REMOVE_CARDS`、`FIELD_DISABLED` | 归约为事件（日志/操作记录）；规则状态以查询快照为准 |
| 连锁 | `CHAINING`、`CHAINED`、`CHAIN_SOLVING`、`CHAIN_SOLVED`、`CHAIN_END`、`CHAIN_NEGATED`、`CHAIN_DISABLED` | 归约为事件；连锁列表同时来自 `duelQueryField().chain` |
| 抽卡 / LP / 伤害 | `DRAW`、`DAMAGE`、`RECOVER`、`PAY_LPCOST`、`LPUPDATE` | 事件 + 快照（LP 来自字段查询） |
| 战斗 | `ATTACK`、`BATTLE`、`ATTACK_DISABLED`、`DAMAGE_STEP_START`、`DAMAGE_STEP_END`、`MISSED_EFFECT` | 事件 |
| 指示物 / 装备 / 对象 | `ADD_COUNTER`、`REMOVE_COUNTER`、`EQUIP`、`CARD_TARGET`、`CANCEL_TARGET`、`BECOME_TARGET`、`BE_CHAIN_TARGET`、`CREATE_RELATION`、`RELEASE_RELATION` | 事件（指示物/对象状态同时来自查询快照） |
| 随机 / 公开 / 洗切 | `TOSS_COIN`、`TOSS_DICE`、`ROCK_PAPER_SCISSORS`、`HAND_RES`、`CONFIRM_DECKTOP`、`CONFIRM_CARDS`、`CONFIRM_EXTRATOP`、`SHUFFLE_DECK`、`SHUFFLE_HAND`、`SHUFFLE_EXTRA`、`SHUFFLE_SET_CARD`、`REVERSE_DECK`、`SWAP_GRAVE_DECK`、`DECK_TOP`、`CARD_SELECTED`、`RANDOM_SELECTED` | 事件；`DECK_TOP` 不单独记日志 |
| 提示 | `HINT`（`MESSAGE` / `SELECTMSG` / `OPSELECTED` 的 `hint` 字段为描述编号）、`SHOW_HINT`、`PLAYER_HINT`、`CARD_HINT`、`AI_NAME` | 描述编号解析为中文后作为当前提示的 `hint` 展示（如「请选择要加入手卡的卡」「是否直接攻击？」） |
| 诊断 | `RETRY`、`RELOAD_FIELD`、`TAG_SWAP`、`MATCH_KILL`、`CUSTOM_MSG`、已废弃的 `UPDATE_DATA` / `UPDATE_CARD` / `REQUEST_DECK` / `REFRESH_DECK` | 记录诊断信息并在 UI 呈现（`RETRY` 视为异常并中止该次自动策略）；`RELOAD_FIELD` 由随后的查询快照刷新；`TAG_SWAP` 提示接力决斗不受支持 |
| 未知 / 解码失败 | 任何未识别消息类型；`duelGetMessage()` 内部 `console.warn`（`failed to parse a message` / `not fully read`）被 `EngineSession.process()` 捕获并转为诊断 | 不静默忽略：在诊断面板与日志中呈现；界面规则状态仍以查询快照为准 |

`events.ts` 的 `default` 分支对未专门处理的消息记录 `other` 事件与诊断文本（例如已废弃消息、`REMOVE_CARDS` 等），确保任何可能影响规则理解的未知消息都有明确提示。

## 4. 胜负判定与 `WIN` 消息

实测：当某方 LP ≤ 0（或卡组抽空）时，引擎在 `Processors::Adjust` / 结算步骤中反复发送 `MSG_WIN(player, reason)`，但**处理器队列不会自动清空**，`duelProcess()` 之后仍返回 `WAITING`（继续要求连锁窗口的响应）。因此 `DuelLoop.advance()` 在任一批次中收到 `WIN` 后即把本次推进结果视为 `END`（`OcgProcessResult.END`），不再继续请求响应；控制器据 `snapshot.winner` 展示结果。胜利原因 `reason` 按 `strings.conf` 的 `!victory` 表翻译（`0` 投降、`1` 基本分归零、`2` 无卡可抽 等）。

LP 在字段查询缓冲区中以无符号 32 位传输；`buildSnapshot()` 转为有符号整数（例如 500 LP 受到 2000 伤害时显示 −1500）。UI 对 LP 条按 0~初始值裁剪。

## 5. 查询接口与自研解码器（`protocol/query-codec.ts`）

### 5.1 为什么不用 `ocgcore-wasm@0.1.7` 的 `readQuery`

`duelQuery` / `duelQueryLocation` 的返回值由该版本的 `readQuery()` 解析。对实际 WASM 的测试发现两处与二进制输出不一致的缺陷（上游 main 分支后续已补 `TYPE`）：

1. **缺少 `QUERY_TYPE(0x8)` 分支**：一旦查询标志包含 `TYPE`，该属性声明消耗的 4 字节未被读取，后续属性全部错位，`readQuery` 最终返回 `null`（实测仅带 `TYPE` 的查询即返回 `null`）。
2. **`COUNTERS` 字段字节序颠倒**：引擎写出 `u32 = kind(low16) | count(high16)`，而 0.1.7 解码器把低位当 count、高位当 kind。

本项目不修改 npm 包（保持引擎绑定版本可审计、固定），而是在 `EngineSession.rawQueryLocation()/rawQueryCard()` 中直接调用 WASM 模块导出的 `_ocgapiDuelQuery` / `_ocgapiDuelQueryLocation`（通过固定版本的 `OcgCoreInternal` 符号与 duel 句柄内部数字访问），并由 `query-codec.ts` 解码。

### 5.2 实测的查询缓冲区格式（全量查询标志 `ALL = 0x3ffffff`）

`duelQuery` 返回单张卡的属性序列；`duelQueryLocation` 先有 1 个 `u32` 字节长度前缀，随后是连续的卡片记录。每条属性为：

```text
u16 size（含后续 4 字节 flag） | u32 flag | payload（size - 4 字节）
```

卡片记录以 `(size=4, flag=0x80000000)` 结束；空槽为单个 `u16 = 0`。

实测属性顺序与长度（`OCGCore 11.0` / ocgcore-wasm 0.1.7 WASM）：

| flag | 名称 | payload 字节 | 说明 |
| --- | --- | --- | --- |
| 0x1 | CODE | 4 | 卡密 |
| 0x2 | POSITION | 4 | 表示形式位（0x1 表侧攻击 / 0x2 里侧攻击 / 0x4 表侧守备 / 0x8 里侧守备） |
| 0x4 | ALIAS | 4 | `get_code()`（别名或自身） |
| 0x8 | TYPE | 4 | 当前类型位（含效果变更后的类型） |
| 0x10 / 0x20 | LEVEL / RANK | 4 / 4 | 等级 / 阶级（连接怪兽的连接值在 LEVEL 中？见下） |
| 0x40 | ATTRIBUTE | 4 | 属性位 |
| 0x80 | RACE | 8 | 种族位（u64 小端） |
| 0x100–0x800 | ATTACK / DEFENSE / BASE_ATTACK / BASE_DEFENSE | 4 | 当前/基础攻守 |
| 0x1000 | REASON | 4 | 最近移动原因位 |
| 0x200000 / 0x400000 | LSCALE / RSCALE | 4 | 灵摆刻度（位于 REASON 之后） |
| 0x2000 / 0x4000 | REASON_CARD / EQUIP_CARD | 10（空时为 10 字节全 0） | controller u8, location u8, sequence u32, position u32 |
| 0x8000 | TARGET_CARD | 4 + n×10 | u32 数量 + 位置信息 |
| 0x10000 | OVERLAY_CARD | 4 + n×4 | u32 数量 + 素材卡密（u32）列表 |
| 0x20000 | COUNTERS | 4 + n×4 | u32 数量 + 每项 `kind(low16) | count(high16)` |
| 0x40000 / 0x80000 / 0x100000 | OWNER / STATUS / IS_PUBLIC | 1 / 4 / 1 | |
| 0x800000 | LINK | 8 | 连接值 u32 + 连接箭头位 u32 |
| 0x1000000 | IS_HIDDEN | 1 | |
| 0x80000000 | END | 0 | 记录结束标记 |

说明：连接怪兽的连接值/箭头通过 `LINK` 属性读取（`link.rating` / `link.marker`）；超量怪兽的阶级通过 `RANK` 读取；超量素材数量来自 `duelQueryField()` 的 `monsters[seq].materials`。

解码器对不认识的 flag 按 `size` 跳过并记入 `unknownFlags`，向前兼容；对截断缓冲区返回已解析部分而不抛异常。单元测试 `tests/unit/query-codec.test.ts` 使用真实 WASM 输出的十六进制样本验证上述格式。

### 5.3 快照构建（`state/snapshot.ts`）

每个决策点调用：

- `duelQueryField()`：各玩家 LP、怪兽区（0..4 主怪兽区，5..6 为双方共用的额外怪兽区格位）与魔陷区（0..4，5 号为场地魔法，存于 `spells[5]`）的占用/素材数、卡组/手牌/墓地/除外/额外数量、当前连锁列表。
- `duelQueryLocation(ALL)`：对每方 `HAND`、`DECK`、`EXTRA`、`GRAVE`、`REMOVED`、`MZONE`、`SZONE` 全量查询。
  - `DECK` 返回顺序为 `list_main` 底→顶，快照反转为顶→底。
  - `SZONE` 中 `location == FZONE(0x100)` 的条目归入 `fzone`；0 与 4 号位同时作为 MR5 灵摆区（`pzone` 引用它们）。
  - `MZONE` 中 controller 0/1 的 seq 5、6 归并到共享 `emzone[0..1]`。
- 连锁序号：`chain[i]` 依引擎返回顺序标注为 CL(i+1)。

## 6. 响应编码与校验（`protocol/encoder.ts`）

二进制编码由 `ocgcore-wasm` 的 `createResponse()` 完成，响应类型与编码规则对照 `playerop.cpp` 各处理器校验逻辑：

| 响应 | 编码要点 |
| --- | --- |
| `SELECT_IDLECMD` / `SELECT_BATTLECMD` | `action | (index << 16)`；`TO_BP/TO_EP/TO_M2/SHUFFLE` 时 index 为 0 |
| `SELECT_CHAIN` | `-1` 放弃（仅 `forced == false` 合法），否则为 `selects` 下标 |
| `SELECT_EFFECTYN` / `SELECT_YESNO` | 1 / 0 |
| `SELECT_CARD` / `SELECT_TRIBUTE` / `SELECT_SUM` | `-1`（取消）或 `[0, n, idx...]`（固定编码，见 `createResponse`） |
| `SELECT_CARD_CODES` | 同 SELECT_CARD（code 列表） |
| `SELECT_UNSELECT_CARD` | `-1` 取消/完成；`[1, idx]`：`idx < select_cards.length` 为选择，否则为取消选择 `unselect_cards[idx - len]` |
| `SELECT_PLACE` / `SELECT_DISFIELD` | `count` 个三元组 `(player u8, location u8, sequence u8)`；`field_mask` 位布局：己方 MZONE bit(0..6)、己方 SZONE bit(8..13，5 号为场地)、对方 MZONE bit(16..22)、对方 SZONE bit(24..29)；**置位表示不可选**。`SELECT_PLACE` 中场地魔法以 `{location: SZONE, sequence: 5}` 表示 |
| `SELECT_POSITION` | 0x1 / 0x2 / 0x4 / 0x8（必须与提示的 `positions` 掩码相交） |
| `SELECT_COUNTER` | 每张候选卡一个 u16 数量，合计等于 `count` |
| `SORT_CARD` | `-1` 或 `[n, order...]`（`SORT_CHAIN` 同样使用 `SORT_CARD` 响应类型） |
| `ANNOUNCE_RACE` / `ANNOUNCE_ATTRIB` | 所选单值按位或（u64 / u32），个数等于 `count` 且范围受 `available` 限制 |
| `ANNOUNCE_CARD` | 卡密（u32）；UI 用 `cardMatchesOpcode()` 按提示的 `opcodes` 过滤全卡池 |
| `ANNOUNCE_NUMBER` | 所选数值（u32，属于 `options`） |
| `ROCK_PAPER_SCISSORS` | 1 剪刀 / 2 石头 / 3 布 |

`validateResponse(prompt, response)` 在 UI 与测试中先行拦截非法选择；引擎仍会对每个响应做最终校验，若返回 `RETRY` 则记录诊断。

### 特例与经验证的行为

- **空连锁窗口自动跳过**：`SELECT_CHAIN` 且 `forced == false && selects.length == 0` 时，引擎只接受放弃（`index = -1`）。控制器对任意玩家（包括用户）自动提交放弃并记入日志与历史，避免无意义点击。
- **单张必选强制效果**：当回合玩家只有一个强制诱发效果时，引擎**不会**发送 `SELECT_CHAIN`，而是直接将其加入连锁（实测三眼怪单独被破坏时无提示）。当同时存在多个可选顺序的强制诱发效果时，引擎发送 `forced = true`、`spe_count = 0x7f` 的 `SELECT_CHAIN`，`selects` 带效果描述（`description` 解析后的中文，如「卡组检索」）；此时放弃响应会被校验拒绝。
- **融合召唤流程**（以「融合」+ 炎之剑士为例，实测）：发动 → `SELECT_PLACE` 放到魔陷区 → `SELECT_CARD`（min=max=1，从额外卡组选择融合怪兽）→ `SELECT_UNSELECT_CARD`（依次选择/确认融合素材，满足后 `can_finish = true`）→ `SELECT_PLACE`（额外怪兽区/可用怪兽区）→ `SELECT_POSITION` → 连锁结算。
- **额外卡组怪兽的特殊召唤**（同调/超量/连接/灵摆召唤）出现在 `SELECT_IDLECMD.special_summons` 中：连接/同调/超量怪兽以自身卡密出现；灵摆召唤以登记灵摆召唤手续的灵摆怪兽（刻度区的卡）出现。
- **攻击对象选择**：选择攻击者后，若可直接攻击且对方场上有怪兽，引擎先发 `SELECT_YESNO`（系统字符串 31「是否直接攻击？」），再以 `SELECT_CARD`（`HINT_SELECTMSG` 549「选择攻击对象」）选择目标。
- **效果确认**：`SELECT_EFFECTYN` 用于脚本显式请求的确认（如哥布林德伯格的诱发效果「是否发动」）；经由此提示的选发效果可以通过回答「否」放弃。
- **非法操作不会出现在提示中**：`SELECT_IDLECMD` 的各列表只包含引擎判定为当前合法的操作，UI 仅展示这些列表。

## 7. 效果描述文本（`description: bigint`）解析

与上游测试及 `strings.conf` 约定一致（`CardDatabase.describeNumber`）：

- `desc >> 20 != 0`：卡牌专属文本，`code = desc >> 20`，`index = desc & 0xfffff` → 该卡 `texts` 的 `str{index+1}`（共 16 个）；
- 否则 `index = desc & 0xfffff` → `strings.conf` 的 `!system <index>`；
- 简体中文优先，缺失回退英文，再缺失回退 `strings.en-US`。

## 8. 被动对手策略（`controller/passive-opponent.ts`）

仅当 `opponentMode == 'passive'` 且当前提示属于对方座位时生效，且**只使用引擎给出的合法选项**：

| 提示 | 策略 |
| --- | --- |
| `SELECT_IDLECMD` / `SELECT_BATTLECMD` | 有 `to_ep` 则结束回合，否则 `to_bp`/`to_m2`；仅当引擎不允许结束/切换时选择第一个合法操作并注明 |
| `SELECT_CHAIN` | 非强制 → 放弃；`forced` → 选择第一项并注明「必须处理强制效果」 |
| `SELECT_EFFECTYN` / `SELECT_YESNO` | 回答「否」（引擎始终允许的放弃语义） |
| `SELECT_PLACE` / `SELECT_DISFIELD` | 依 `field_mask` 选合法区域（额外怪兽区→主要怪兽区→魔陷区），无合法组合时返回 `null` 交由用户决定 |
| `SELECT_POSITION` / `SELECT_TRIBUTE` / `SELECT_CARD` / `SELECT_UNSELECT_CARD` / `SELECT_OPTION` / `SELECT_COUNTER` / `SELECT_SUM` / `SORT_CARD` / `ANNOUNCE_*` / `ROCK_PAPER_SCISSORS` | 在 `min/max` 约束内选择默认合法项并注明；无法给出安全合法响应时返回 `null`，界面提示「被动对手无法自动处理当前选择，请代为选择」 |

被动对手的每个响应与用户响应一样写入 `responses` 重放日志（`auto: true`）。

## 8.1 时点提示模式（AUTO / ON / OFF）与连锁确认小弹窗

引擎在每个玩家优先权窗口都会发送 `SELECT_CHAIN` 消息（`selects` 列出当前可发动的效果/卡牌；无可发动选项时为空；`forced=true` 表示必须发动）。本项目把「是否把该提示交给用户」实现为可切换的**时点提示策略**（`PracticeConfig.timingMode`，类似 Master Duel 的时点 AUTO / ON / OFF）：

| 模式 | 对 `SELECT_CHAIN` 的处理（`forced=false`） | 对 `forced=true` |
| --- | --- | --- |
| `auto`（默认） | `selects.length > 0` 时停下询问；空窗口自动放弃（记入日志与重放） | 停下（或由被动对手策略选择第一项） |
| `on` | 总是停下询问，即使 `selects` 为空（由玩家点击「不发动（放弃连锁）」确认） | 同上 |
| `off` | 一律自动放弃（即使 `selects` 非空，例如手牌中有速攻魔法）；日志注明「时点 OFF：自动放弃连锁响应（可发动：…）」 | 同上（强制连锁不会被执行策略跳过） |

- 该策略只影响「是否把提示暴露给用户」；无论哪种模式，被自动放弃的窗口都照常以合法响应 `chain(null)` 提交给引擎，并写入重放日志（`auto: true`），因此回退/重放不受影响。
- 时点策略仅作用于用户可操作的座位；`passive` 模式下的被动对手始终由 `passive-opponent.ts` 处理，与所选时点无关。
- 决斗中通过 `DuelController.setTimingMode()` 随时切换，立即对之后的窗口生效（已暴露的提示保持显示）。
- 自动处理的提示不会暴露给界面（`applyDecision(..., exposePrompt=false)`），避免被动对手或自动跳过的时点在 UI 上闪烁。
- **连锁确认小弹窗**（`DuelPage` 的 `chain-popup`）：当提示为 `SELECT_CHAIN` 时以居中对话层呈现——显示当前连锁（`snapshot.chain` → `C1 增援 → …`）、优先权归属与可发动的卡名；按钮「发动 / 不发动」（`forced` 时不提供「不发动」）。`selects.length === 1` 时「发动」直接提交；多于一个时进入效果选择列表（`pick-item` 列表 + 「返回」/「不发动」）；`selects` 为空（`on` 模式的空时点）只显示「不发动（放弃连锁）」。

## 9. 重放与回退（`controller/replay.ts`、`duel-controller.ts`）

`ReplayLog = { version, dataVersion, engineVersion, createdAt, config(PracticeConfig：双方卡组牌堆顺序、自定义起手、座位、手牌数、LP、种子输入、模式…), seedHex[4], responses[] }`。每条 `RecordedResponse` 记录 `messageType`、`promptKind`、`player`、`auto`、`label` 与序列化后的响应（`announceRace` 的 bigint 转为十六进制字符串）。

界面上的「回退上一步」按钮等价于：从历史列表倒数第二个条目向前查找第一个 `promptKind !== 'end' && !auto` 的用户决策点（跳过被动对手与自动放弃的时点），然后调用 `rewindTo(该下标)`；没有这样的点时按钮禁用。菜单中仍列出全部用户历史点可供选择。

回退到历史点 k：`destroyDuel` → 以同一 `config` + `seedHex` 重建 → 依次重放前 `responses[0..n-1]`（n 为该历史点之前的响应数）→ 每个响应前校验引擎给出的 `promptMessage.type` 与 `player` 与记录一致，不一致立即报错「重放不一致…」并停止（不会静默继续）。最终校验到达的提示类型与玩家与历史点一致后，截断后续响应与历史，恢复界面状态。集成测试 `controller.test.ts` 与 `duel-mechanics.test.ts` 验证了固定种子 + 固定响应的日志、快照完全一致，以及回退后的状态与初始状态逐字段相同。
