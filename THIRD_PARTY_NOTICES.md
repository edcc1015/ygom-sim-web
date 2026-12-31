# 第三方组件、数据来源与许可证说明（THIRD_PARTY_NOTICES）

本项目为个人卡组训练工具，**不包含**任何商业游戏客户端的专有资源（卡图、音频、官方客户端代码等）。卡面使用程序生成的通用占位卡面。以下列出运行与构建所依赖的第三方组件、数据资源、固定版本及其许可证/来源说明。

## 1. 运行与构建依赖（npm）

| 组件 | 版本 | 许可证 | 用途 | 来源 |
| --- | --- | --- | --- | --- |
| `ocgcore-wasm` | 0.1.7（固定） | MIT | 将 EDOPro 的 `ygopro-core` 编译为 WebAssembly，并提供 JS 侧消息/响应编解码 | https://github.com/n1xx1/ocgcore-wasm |
| `react` / `react-dom` | 19.3.x | MIT | 前端界面 | https://react.dev |
| `zustand` | 5.1.x | MIT | 状态管理 | https://github.com/pmndrs/zustand |
| `vite` / `@vitejs/plugin-react` | 8.4.x / 6.4.x | MIT | 构建与开发服务器（仅开发/构建期） | https://vite.dev |
| `typescript` | 5.9.x | Apache-2.0 | 类型检查（仅开发/构建期） | https://www.typescriptlang.org |
| `vitest` | 5.1.x | MIT | 单元/集成测试（仅开发期） | https://vitest.dev |
| `fake-indexeddb` | 6.2.x | Apache-2.0 | 测试用 IndexedDB 实现（仅开发期） | https://github.com/dumbmatter/fakeIndexedDB |
| `playwright-core` | 1.64.0 | Apache-2.0 | 端到端测试（仅开发期，不随站点分发） | https://playwright.dev |

`package.json` / `package-lock.json` 锁定上述依赖的精确版本与完整性校验值。

## 2. 规则引擎

| 组件 | 固定提交 | 许可证 | 说明 |
| --- | --- | --- | --- |
| EDOPro `ygopro-core`（`edo9300/ygopro-core`） | `1e3bcfd95560eea7bddd00ef79a13b247d9a6585` | AGPL-3.0（含 ygopro-core 附加条款，见 `vendor/ygopro-core/LICENSE` 与 `COPYING`） | 决斗规则引擎，经 `ocgcore-wasm@0.1.7` 编译为 WASM，随 npm 包分发（`node_modules/ocgcore-wasm/lib/ocgcore.sync.wasm`，构建时复制到 `public/wasm/ocgcore.sync.wasm`）。本项目未修改引擎源码或语义。 |

**AGPL 合规说明**：项目通过**未经修改的** `ocgcore-wasm` npm 包使用引擎；引擎 WASM 与效果脚本以独立静态资源形式分发。对应源码可从上述仓库与固定提交获取；`scripts/fetch-vendor.sh` 亦会拉取 `ygopro-core` 参考源码到 `vendor/ygopro-core/`。若对外分发本应用，请同时保留本说明与相关许可证文本，并确保可向使用者提供对应源码（本项目源代码与构建脚本即为提供方式）。

## 3. 卡牌数据库、效果脚本与禁限卡表（静态资源）

以下资源不纳入 Git 仓库，由 `scripts/fetch-vendor.sh` 按固定提交拉取，并由 `scripts/build-data.mjs` 转换为站点静态资源（`public/data/`）。

| 资源 | 仓库与固定提交 | 许可证 / 授权说明 | 用途 |
| --- | --- | --- | --- |
| 效果脚本 | `ProjectIgnis/CardScripts` @ `c4ccb5818614cbdb52f33a46b86261cbd696a5f8` | **AGPL-3.0**（见仓库 `COPYING` 与各脚本头部版权声明，Copyright (C) 2020 Project Ignis contributors） | 根目录基础脚本 25 个 + `official/` + `pre-release/` 共 13,869 个 Lua 脚本，打包为 `scripts.pack.gz` |
| 卡牌数据库（引擎数值与英文文本） | `ProjectIgnis/BabelCDB` @ `2bf12649eaa84641790ce0b95ac975aecffd7be7`（`cards.cdb` 14,808 张 + `release-betb.cdb` / `release-dbgv.cdb` / `release-yac1.cdb` 共 154 张，合并去重后 14,962 张） | 仓库未声明标准 SPDX 许可证（Project Ignis 数据仓库；详见仓库说明与 `README.md`） | `datas` 表作为引擎唯一卡牌数值来源；`texts` 表作为英文名称/文本回退；合并已正式发售的 `release-*.cdb`（不含 `prerelease-*.cdb`、unofficial、rush、skills） |
| 简体中文文本 | `mycard/ygopro-database` @ `37f4a24101fdcc35793bb137744cd46f151683cf`（`locales/zh-CN/cards.cdb`、`strings.conf`、`en-US/strings.conf`） | 仓库未声明标准 SPDX 许可证（详见仓库说明） | **仅使用文本**（卡名、效果文本、系统/系列/指示物字符串）；不使用其 `datas` 数值，避免与引擎数据库不一致 |
| 禁限卡表 | `ProjectIgnis/LFLists` @ `65761e25198a92d72d6e654fb5c0d245d15193a0`（8 个 `.lflist.conf`） | 仓库未声明标准 SPDX 许可证（详见仓库说明） | 标准构筑模式的合法性检查 |
| Master Duel 禁限卡表 | Master Duel Meta 公开 API（`https://www.masterduelmeta.com/api/v1/cards`，无固定提交；由 `scripts/fetch-lflists.mjs` 在构建/更新时实时抓取，仅取 `banStatus` 禁限状态与卡名，按英文卡名映射到 BabelCDB 卡密） | 数据来自公开社区站点 Master Duel Meta（详见其站点条款）；仅用于禁限状态参考 | 标准构筑模式中「Master Duel」禁限卡表的合法性检查（`downloads/MasterDuel.lflist.conf`） |

**文本与数据处理原则**

- 异画/别名卡在 mycard 简体中文库缺失文本时，沿 BabelCDB 的 `alias` 字段回溯到本体卡的中文文本（共解析 34 张），最终 14,960 / 14,962 张卡具有中文文本；其余 2 条为数据库中的纯 TOKEN 占位条目（无中文），回退英文。
- 每条卡牌的文本字段在构建期整理为紧凑二进制（`cards.i18n.*.bin`），未修改文本内容。
- 卡牌覆盖率与脚本一致性检查结果见 `docs/DATA_COVERAGE.md`（由 `npm run data:check` 生成）。

## 3.1 卡牌卡图（可选本地资源，不随仓库分发）

| 项目 | 说明 |
| --- | --- |
| 来源 | 下载脚本 `scripts/fetch-card-images.py` 优先请求 MyCard 社区 CDN `https://cdn.233.momobako.com/ygopro/pics/<卡牌ID>.jpg`（400×580 简体中文卡面），该图源无此卡时回退 `https://images.ygoprodeck.com/images/cards_small/<卡牌ID>.jpg`（YGOPRODeck 社区 API 小图） |
| 存储 | 缩放为宽 280px 的 WebP（质量 70）保存在 `public/cards/<id>.webp`，清单写入 `public/data/card-images.json`；不纳入 Git 仓库，需构建者自行运行 `npm run images:fetch` 获取 |
| 权利归属 | 卡牌图像与卡面设计版权归 Konami / 集英社等原权利人所有。本仓库不包含、不分发任何卡图文件；下载脚本仅按卡牌 ID 从公开的第三方社区图源获取，供使用者在本机个人练习工具中缓存使用 |
| 使用条件 | 仅在你拥有相应使用授权或符合当地法律与图源条款的前提下运行下载脚本；不删除 `public/cards/` 或移除 `public/data/card-images.json` 时，站点自动使用程序生成的通用占位卡面，所有规则/训练功能不受影响 |
| 离线缓存 | 浏览时由 Service Worker 按需缓存（`/cards/`，不随安装预缓存）；清除站点数据或“清除离线缓存”会一并清除 |

## 4. 未使用 / 未导入的资源

- `CardScripts` 的 `unofficial/`（动漫/漫画/游戏原创卡，5,528 个）、`rush/`、`skill/`、`goat/`、`pre-errata/` 脚本未导入；对应卡牌不在 `BabelCDB/cards.cdb` 中。
- 不包含任何官方游戏客户端素材（客户端代码、卡背、音乐等）；卡图仅作为可选的第三方社区图源本地缓存（见 §3.1），默认不随项目分发。
- 不使用任何在线 API；运行时不向任何第三方发送数据。

## 5. 已知的引擎/绑定层注意事项（非修改，仅如实记录）

- `ocgcore-wasm@0.1.7` 自带的 `readQuery` 解码器缺少 `QUERY_TYPE` 分支且 `COUNTERS` 字节序与引擎实际输出相反。本项目未修改该 npm 包，而是在 `src/duel/protocol/query-codec.ts` 中直接读取同一 WASM 模块导出的原始查询缓冲区并自行解码（样本与说明见 `docs/PROTOCOL.md`）。
- `ocgcore-wasm` 在创建决斗时固定传入 `enableUnsafeLibraries: true`（允许脚本使用部分 Lua 标准库）。本项目仅加载固定提交的可信脚本包，不接受用户上传脚本。
