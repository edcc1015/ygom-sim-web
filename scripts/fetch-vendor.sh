#!/usr/bin/env bash
# 拉取固定版本的上游卡牌数据库、效果脚本与禁限卡表到 vendor/ 与 downloads/。
# 仅在首次构建或更新数据版本时需要联网；之后可完全离线构建。
# 如果处于需要代理的网络环境，请先 export https_proxy=http://your-proxy:port
# 每个数据源目录/文件带 .commit 戳记：修改下方固定提交号后会自动重新拉取（含命中缓存时）。
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
mkdir -p downloads vendor

CS_COMMIT=c4ccb5818614cbdb52f33a46b86261cbd696a5f8
BABEL_COMMIT=2bf12649eaa84641790ce0b95ac975aecffd7be7
LF_COMMIT=65761e25198a92d72d6e654fb5c0d245d15193a0
ZH_COMMIT=37f4a24101fdcc35793bb137744cd46f151683cf
CORE_COMMIT=1e3bcfd95560eea7bddd00ef79a13b247d9a6585

stamp_ok() { [ -f "$1/.commit" ] && [ "$(cat "$1/.commit" 2>/dev/null)" = "$2" ]; }
write_stamp() { printf '%s' "$2" > "$1/.commit"; }

# 1) 效果脚本（根目录基础脚本 + official/ + pre-release/）
if ! stamp_ok vendor/CardScripts "$CS_COMMIT"; then
  echo ">> 拉取 CardScripts @ $CS_COMMIT"
  rm -rf vendor/CardScripts && mkdir -p vendor/CardScripts
  curl -fsSL "https://codeload.github.com/ProjectIgnis/CardScripts/tar.gz/$CS_COMMIT" -o downloads/CardScripts.tar.gz
  tar xzf downloads/CardScripts.tar.gz -C vendor/CardScripts --strip-components=1
  write_stamp vendor/CardScripts "$CS_COMMIT"
fi

# 2) ygopro-core（仅用于协议审计/参考）
if ! stamp_ok vendor/ygopro-core "$CORE_COMMIT"; then
  echo ">> 拉取 ygopro-core @ $CORE_COMMIT (仅用于协议审计/参考)"
  rm -rf vendor/ygopro-core && mkdir -p vendor/ygopro-core
  (cd vendor/ygopro-core && git init -q && git remote add origin https://github.com/edo9300/ygopro-core.git \
    && git fetch -q --depth 1 origin "$CORE_COMMIT" && git checkout -q FETCH_HEAD)
  write_stamp vendor/ygopro-core "$CORE_COMMIT"
fi

# 3) BabelCDB（Project Ignis 卡牌数据库）：cards.cdb + 各 release-*.cdb（正式发售但尚未并入 cards.cdb 的卡包）
#    连同原仓库一起解压到 vendor/BabelCDB；build-data.mjs 读取 cards.cdb 与全部 release-*.cdb。
if ! stamp_ok vendor/BabelCDB "$BABEL_COMMIT"; then
  echo ">> 拉取 BabelCDB @ $BABEL_COMMIT"
  rm -rf vendor/BabelCDB && mkdir -p vendor/BabelCDB
  curl -fsSL "https://codeload.github.com/ProjectIgnis/BabelCDB/tar.gz/$BABEL_COMMIT" -o downloads/BabelCDB.tar.gz
  tar xzf downloads/BabelCDB.tar.gz -C vendor/BabelCDB --strip-components=1
  write_stamp vendor/BabelCDB "$BABEL_COMMIT"
fi

# 4) mycard/ygopro-database 简体中文卡牌文本与中/英系统字符串
if ! stamp_ok downloads ".mycard-$ZH_COMMIT"; then
  echo ">> 拉取 mycard/ygopro-database @ $ZH_COMMIT"
  rm -f downloads/zh-CN.cards.cdb downloads/zh-CN.strings.conf downloads/en-US.strings.conf
  curl -fsSL "https://raw.githubusercontent.com/mycard/ygopro-database/$ZH_COMMIT/locales/zh-CN/cards.cdb" -o downloads/zh-CN.cards.cdb
  curl -fsSL "https://raw.githubusercontent.com/mycard/ygopro-database/$ZH_COMMIT/locales/zh-CN/strings.conf" -o downloads/zh-CN.strings.conf
  curl -fsSL "https://raw.githubusercontent.com/mycard/ygopro-database/$ZH_COMMIT/locales/en-US/strings.conf" -o downloads/en-US.strings.conf
  write_stamp downloads ".mycard-$ZH_COMMIT"
fi

# 5) ProjectIgnis/LFLists 禁限卡表
if ! stamp_ok downloads ".lf-$LF_COMMIT"; then
  echo ">> 拉取 LFLists @ $LF_COMMIT"
  for f in 0TCG GOAT OCG Rush-Prerelease Rush Speed Traditional World; do
    curl -fsSL "https://raw.githubusercontent.com/ProjectIgnis/LFLists/$LF_COMMIT/$f.lflist.conf" -o "downloads/$f.lflist.conf"
  done
  write_stamp downloads ".lf-$LF_COMMIT"
fi

# 6) Master Duel 禁限卡表（Master Duel Meta 公开 API 实时抓取，映射到 BabelCDB 卡密）
#    每次运行都会尝试获取最新卡表；无网络/接口异常时沿用 downloads/ 中的缓存文件。
node "$ROOT/scripts/fetch-lflists.mjs"
echo ">> 上游数据就绪"
