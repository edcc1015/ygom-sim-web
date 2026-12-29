# 卡牌数据覆盖率报告

> 本报告由 `npm run data:check` 自动生成于 2026-12-29T09:28:31.211Z，请勿手工编辑。

## 版本基线

| 组件 | 版本 / 提交 | 许可证 |
| --- | --- | --- |
| 引擎 | ocgcore-wasm 0.1.7（ygopro-core @ `1e3bcfd955`） | MIT / AGPL-3.0 |
| 卡牌数据库 | ProjectIgnis/BabelCDB `cards.cdb` @ `a40b0ef4e1` | 见仓库说明 |
| 效果脚本 | ProjectIgnis/CardScripts @ `6812e76928` | AGPL-3.0 |
| 中文文本 | mycard/ygopro-database zh-CN @ `5ee2250ef1` | 见仓库说明 |
| 禁限卡表 | ProjectIgnis/LFLists @ `336ec7e282` | 见仓库说明 |

数据版本标识：`df329acedad41`

## 统计结果

| 指标 | 数值 |
| --- | --- |
| 数据库卡牌总数（datas 行数） | 14794 |
| 可用卡牌数量（有脚本或无需脚本） | 14792 |
| 其中：自带独立脚本 | 13456 |
| 其中：通过 alias 复用别名脚本 | 349 |
| 其中：无需脚本（通常怪兽 / 衍生物） | 987（通常怪兽 747，衍生物 240） |
| 应当存在但缺少脚本的卡牌 | 2 |
| 分发的脚本文件总数（含根目录基础脚本 25 个） | 13785 |
| 通过真实引擎创建卡牌（脚本加载 + initial_effect 注册）成功 | 14790 |
| 创建卡牌时出现 Lua 错误 / 脚本无法加载 | 2 |
| 脚本存在但数据库无对应卡牌（无效 ID / 别名辅助脚本） | 304 |
| 非法脚本文件名 | 0 |
| 简体中文文本覆盖卡牌数 | 14758 / 14794（其余回退英文文本） |

### 缺少必需脚本的卡牌

- 88264978（type=0x21，effect-monster）
- 88264979（type=0x21，effect-monster）

### 无法加载的脚本

- 88264978：0:"CallCardFunction"(c88264978.initial_effect): attempt to call an error function
- 88264979：0:"CallCardFunction"(c88264979.initial_effect): attempt to call an error function

## 说明与限制

- 通常怪兽（无异能的通常怪兽及通常融合/同调等）与衍生物不需要独立脚本，不计入缺失。
- 带有 alias 的卡牌会沿别名链解析共享的效果脚本。
- pre-release 目录下的预发布脚本一并随站点分发，但未出现在当前 cards.cdb 中的预发布卡牌不在本次统计内。
- unofficial 目录（动漫/漫画/游戏原创卡）与 rush 目录未被导入，因为 BabelCDB cards.cdb 不包含这些卡牌。
- 本报告验证的是“脚本可被引擎加载并成功注册 initial_effect”。**并未逐卡验证全部 14794 张卡在每种对局情形下的效果处理结果**；集成测试仅覆盖代表性卡牌与召唤方式（见 `docs/TEST_REPORT.md`）。
- 未导入的脚本目录：`unofficial/`（动漫/漫画/游戏原创卡，不在 cards.cdb 中）、`rush/`、`skill/`、`goat/`、`pre-errata/`。
