# 开发计划（PLAN）

> 本文件记录项目的分阶段开发计划与验收要点；实际测试结果与已知问题见 `docs/TEST_REPORT.md`。

## 0. 技术选型结论（Phase 0 验证后确定）

| 组成 | 选型 | 说明 |
| --- | --- | --- |
| 规则引擎 | `ocgcore-wasm@0.1.7`（MIT）的 **sync** 构建 | EDOPro 的 `ygopro-core` @ `1e3bcfd` 通过 Emscripten（Asyncify）编译为 WASM，OCGCore 11.0；不依赖 JSPI，Safari / Chromium 均可运行。 |
| 运行位置 | Web Worker（duel.worker.ts），Node 集成测试复用同一套适配/状态模块 | 主线程不执行任何决斗计算。 |
| 卡牌数据库 | `ProjectIgnis/BabelCDB` `cards.cdb` + `release-*.cdb` @ `2bf1264`（14,962 张） | 构建期转为紧凑二进制 `cards.engine.bin`，Worker 内同步查表。 |
| 效果脚本 | `ProjectIgnis/CardScripts` @ `c4ccb58`（official + pre-release + 根脚本共 13,869 个） | 打包为 `scripts.pack.gz`（约 5.3MB），Worker 内同步读取任意脚本，避免运行时缺失。 |
| 中文文本 | `mycard/ygopro-database` `zh-CN` @ `37f4a24`（覆盖 14,960 / 14,962 张，缺失回退英文） | 仅使用文本，不使用其 `datas`，避免与引擎数据库不一致。 |
| 禁限卡表 | `ProjectIgnis/LFLists` @ `65761e2`（8 个列表） | 解析为 `lflists.json`。 |
| 前端 | React 19 + TypeScript 5.9 + Vite 8 + Zustand 5 | 纯静态站点，Hash 路由，手写 Service Worker + Manifest（PWA）。 |
| 存储 | IndexedDB（卡组、练习记录、设置） | 不依赖任何后端；可导出/导入 JSON 备份。 |
| 测试 | Vitest（单元 + 集成）、Playwright（E2E，三种手机视口 + 桌面） | 集成测试在 Node 中运行真实引擎。 |

## 1. 阶段划分

### Phase 0 技术验证（✅ 已完成）
- 拉取并固定引擎、脚本、数据库、禁限卡表版本（`scripts/pinned-sources.mjs`）。
- 在 Node 中运行真实 OCGCore WASM：创建决斗、抽卡、回合/阶段流转、自动响应；确认需预加载 `constant.lua` / `utility.lua`。
- 核对引擎源码：`field::add_card`（DECK `sequence=0` 为卡组顶、`1` 为卡组底）、`PSEUDO_SHUFFLE`、`interpreter::register_card`（alias 差值 < 10 使用别名脚本）、`initial_effect` 强制规则。
- 数据管线 `scripts/build-data.mjs` 与一致性检查 `scripts/check-data.mjs`：逐卡通过真实引擎创建，14,958/14,962 成功，2 张上游缺脚本（88264978/88264979），2 条纯 TOKEN 数据库条目无脚本（正常）。

### Phase 1 引擎适配（核心）
- `engine/core-adapter`：封装同步 core；卡组注入（主卡组 / 额外卡组 / 自定义起手排序）；随机种子 → xoshiro256** 四元组；`continuum` 循环。
- `engine/card-reader`：解析 `cards.engine.bin`；未知 ID 诊断。
- `engine/script-reader`：解析 `scripts.pack`；缺失脚本诊断。
- `engine/lifecycle`：决斗实例创建 / 销毁 / 泄漏计数。
- `protocol/`：基于引擎实际解码结果的消息分类与未知消息诊断；响应构造器（全部 21 种 `OcgResponseType`）与合法性校验；编码由引擎绑定完成。
- `state/`：快照（`duelQueryField` + `duelQueryLocation` 全量查询，引擎为唯一权威）、消息归约、提示（Prompt）模型、日志格式化。
- `duel-controller`：异步编排、被动对手策略、响应记录（用于重放/回退）。
- 集成测试：抽卡、通常召唤、特殊召唤、魔陷发动、检索、墓地/除外、融合/同调/超量/连接/灵摆召唤、连锁、无效、多选素材、区域选择、强制/选发效果、多次连续展开、胜负与重开、确定性重放。

### Phase 2 卡牌与卡组
- 卡牌库加载、中文/英文文本、搜索索引（名称、ID、类型、种族、属性、等级/阶级/连接、攻守、魔陷子类型、效果关键词、系列字段）。
- 卡组编辑器：新建/重命名/复制/删除、最近编辑、封面、主/额外/副卡组、数量调整、排序、YDK 导入导出、卡组文本导入导出、合法性检查（张数、同名限制、禁限卡表/无限制/自定义模式）。
- IndexedDB 持久化、自动保存、备份恢复。

### Phase 3 竖屏决斗界面
- 360–430px 竖屏布局：对手信息（LP/手牌/卡组）→ 对手后场 → 对手前场 → 额外怪兽区/场地/灵摆 → 回合阶段条 → 己方前场 → 己方后场 → 己方手牌 → 操作栏。
- 卡牌：攻守、表示形式、表侧/里侧、控制者、可发动/可选/已选、连锁标记、指示物、超量素材数。
- 交互：点选卡牌 → 底部弹层操作；长按看详情；多选确认/取消；手牌横向滚动；区域选择高亮；素材/祭品选择带数量约束；不依赖 Hover。
- 查看区：主卡组、额外卡组、墓地、除外、场地、灵摆、超量素材、除外表侧。
- 关闭动画、快速模式；安全区域适配；禁止误触缩放。

### Phase 4 展开练习
- 练习设置：卡组、先攻/后攻、初始手牌数、自定义起手（手牌 + 其余顺序）、双方 LP、种子、对手控制模式（被动对手 / 双边手动 / 手坑干扰）。
- 一键重开（同起手 / 新随机）、快速投降结束、保持双方手牌可见开关。
- 操作记录/决斗日志（召唤、检索、抽卡、效果发动、连锁过程）。
- 重放与回退：初始配置 + 种子 + 全部响应日志；任意步骤回退通过销毁并重建引擎后重放实现；确定性由集成测试验证。
- 练习记录保存（IndexedDB）与复盘。

### Phase 5 完善工程
- PWA：manifest、Service Worker 版本化缓存（应用壳、WASM、数据、脚本包）、离线可用、更新提示、配额处理。
- 资源初始化进度页；可选“下载完整离线数据”（脚本包 + 数据 + wasm 全部缓存）。
- 性能：Worker 批处理、快照合并、React 选择器订阅、手牌/搜索虚拟化。
- 数据一致性检查报告（`docs/DATA_COVERAGE.md`）。
- Docker / Nginx 配置、README 部署文档、第三方许可说明。

### Phase 6 最终验收
- `npm run build` 成功；`npm test`、`npm run test:e2e` 实际运行并记录结果到 `docs/TEST_REPORT.md`。
- 三种手机视口 + 桌面截图检查并修复溢出/遮挡/点按问题。
- 逐项核对任务书 §18 验收标准。

## 2. 风险与应对

| 风险 | 应对 |
| --- | --- |
| 同步 WASM 回调中无法异步取脚本 | 脚本打包为 5.2MB 的 `scripts.pack.gz`，Worker 一次解压为内存 buffer，按名同步切片。 |
| `ocgcore-wasm@0.1.7` 查询解码缺陷 | 自研 `protocol/query-codec.ts` 直接解码底层查询缓冲区（样本单元测试覆盖）。 |
| 引擎随机性导致重放不确定 | 固定 4×u64 种子；实测引擎开局不自动洗牌，改为宿主用种子派生的确定性 PRNG 洗牌后注入牌堆，自定义起手直接以 HAND 注入；集成测试验证相同配置/响应序列的日志与快照完全一致。 |
| 消息流与真实状态不一致 | 每个决策点后以引擎查询结果重建快照；消息仅用于日志与事件标记。 |
| 移动端性能 | 引擎在 Worker；主线程仅渲染快照；手牌与搜索列表虚拟化；默认关闭重动画。 |
| 浏览器兼容无法逐一验证 | 记录实际可用测试环境（本机 Chromium headless）；Safari/iOS 等未验证项如实列入已知问题。 |
