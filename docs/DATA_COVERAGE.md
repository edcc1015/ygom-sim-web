# 卡牌数据覆盖率报告

> 本报告由 `npm run data:check` 自动生成于 2026-12-31T10:17:07.861Z，请勿手工编辑。

## 版本基线

| 组件 | 版本 / 提交 | 许可证 |
| --- | --- | --- |
| 引擎 | ocgcore-wasm 0.1.7（ygopro-core @ `1e3bcfd955`） | MIT / AGPL-3.0 |
| 卡牌数据库 | ProjectIgnis/BabelCDB `cards.cdb` + `release-betb.cdb` + `release-dbgv.cdb` + `release-yac1.cdb` @ `2bf12649ea` | 见仓库说明 |
| 效果脚本 | ProjectIgnis/CardScripts @ `c4ccb58186` | AGPL-3.0 |
| 中文文本 | mycard/ygopro-database zh-CN @ `37f4a24101` | 见仓库说明 |
| 禁限卡表 | ProjectIgnis/LFLists @ `65761e2519`（OCG / TCG / Traditional / World / GOAT / Speed / Rush / Rush-Prerelease） + Master Duel（Master Duel Meta API 实时抓取，`MasterDuel.lflist.conf`） | 见仓库说明 |

数据版本标识：`d838900333bbc`

## 统计结果

| 指标 | 数值 |
| --- | --- |
| 数据库卡牌总数（datas 行数） | 14962 |
| 可用卡牌数量（有脚本或无需脚本） | 14960 |
| 其中：自带独立脚本 | 13594 |
| 其中：通过 alias 复用别名脚本 | 377 |
| 其中：无需脚本（通常怪兽 / 衍生物） | 989（通常怪兽 747，衍生物 242） |
| 应当存在但缺少脚本的卡牌 | 2 |
| 分发的脚本文件总数（含根目录基础脚本 25 个） | 13869 |
| 通过真实引擎创建卡牌（脚本加载 + initial_effect 注册）成功 | 14958 |
| 创建卡牌时出现 Lua 错误 / 脚本无法加载 | 2 |
| 脚本存在但数据库无对应卡牌（无效 ID / 别名辅助脚本） | 250 |
| 非法脚本文件名 | 0 |
| 简体中文文本覆盖卡牌数 | 14960 / 14962（其余回退英文文本） |

### 缺少必需脚本的卡牌

- 88264978（type=0x21，effect-monster）
- 88264979（type=0x21，effect-monster）

### 无法加载的脚本

- 88264978：0:"CallCardFunction"(c88264978.initial_effect): attempt to call an error function
- 88264979：0:"CallCardFunction"(c88264979.initial_effect): attempt to call an error function

## 卡图覆盖

| 指标 | 数值 |
| --- | --- |
| 已下载的卡图文件（public/cards/<id>.webp，宽 280px，共 274.2 MB） | 14925 |
| 无自有卡图但沿 alias 回退到本体卡图 | 35 |
| 无卡图（使用通用占位卡面） | 2 |
| 可显示卡图的卡牌合计 | 14960 / 14962 |

卡图来自第三方社区图源（MyCard CDN 优先、YGOPRODeck 备用，详见 `THIRD_PARTY_NOTICES.md` 与 `scripts/fetch-card-images.py`），为简体中文卡面；版权归原作者/权利人所有，仅作为个人练习工具的本地缓存使用。未运行卡图下载脚本或删除 `public/cards/` 时，站点自动回退为程序生成的通用占位卡面。

## 说明与限制

- 通常怪兽（无异能的通常怪兽及通常融合/同调等）与衍生物不需要独立脚本，不计入缺失。
- 带有 alias 的卡牌会沿别名链解析共享的效果脚本。
- 卡池由 BabelCDB 的 cards.cdb 与全部 release-*.cdb（已正式发售、使用官方卡号但尚未并入 cards.cdb 的卡包）合并而成；prerelease-*.cdb（未发售的临时卡号）未导入。
- pre-release 目录下的预发布脚本一并随站点分发，但未出现在卡池中的预发布卡牌不在本次统计内。
- unofficial 目录（动漫/漫画/游戏原创卡）、rush、skill、goat 等数据库与脚本未被导入。
- Master Duel 禁限卡表由 scripts/fetch-lflists.mjs 从 Master Duel Meta 公开 API 抓取，并按英文卡名映射到 BabelCDB 卡密（包含异画/同名卡的全部卡密）。
- 本报告验证的是“脚本可被引擎加载并成功注册 initial_effect”。**并未逐卡验证全部 14962 张卡在每种对局情形下的效果处理结果**；集成测试仅覆盖代表性卡牌与召唤方式（见 `docs/TEST_REPORT.md`）。
- 未导入的脚本目录：`unofficial/`（动漫/漫画/游戏原创卡，不在 cards.cdb 中）、`rush/`、`skill/`、`goat/`、`pre-errata/`。
