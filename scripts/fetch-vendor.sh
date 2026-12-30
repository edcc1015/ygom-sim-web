#!/usr/bin/env bash
# 拉取固定版本的上游卡牌数据库、效果脚本与禁限卡表到 vendor/ 与 downloads/。
# 仅在首次构建或更新数据版本时需要联网；之后可完全离线构建。
# 如果处于需要代理的网络环境，请先 export https_proxy=http://your-proxy:port
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
mkdir -p downloads vendor

CS_COMMIT=6812e76928dc2e89c6dc471b0e69e57d4523c0f1
BABEL_COMMIT=a40b0ef4e1f25bb527fff533e9563fbfb8863a59
LF_COMMIT=336ec7e282c3a6e8c0b621108a050fdeb98ababc
ZH_COMMIT=5ee2250ef1a15fefbf90bd78dd88c7792e8a1fe2
CORE_COMMIT=1e3bcfd95560eea7bddd00ef79a13b247d9a6585

if [ ! -f vendor/CardScripts/utility.lua ]; then
  echo ">> 拉取 CardScripts @ $CS_COMMIT"
  mkdir -p vendor/CardScripts
  curl -fsSL "https://codeload.github.com/ProjectIgnis/CardScripts/tar.gz/$CS_COMMIT" -o downloads/CardScripts.tar.gz
  tar xzf downloads/CardScripts.tar.gz -C vendor/CardScripts --strip-components=1
fi
if [ ! -f vendor/ygopro-core/ocgapi.cpp ]; then
  echo ">> 拉取 ygopro-core @ $CORE_COMMIT (仅用于协议审计/参考)"
  mkdir -p vendor/ygopro-core
  (cd vendor/ygopro-core && git init -q && git remote add origin https://github.com/edo9300/ygopro-core.git \
    && git fetch -q --depth 1 origin "$CORE_COMMIT" && git checkout -q FETCH_HEAD)
fi
for pair in "cards.cdb|ProjectIgnis/BabelCDB|$BABEL_COMMIT" "zh-CN.cards.cdb|mycard/ygopro-database|$ZH_COMMIT"; do
  IFS='|' read -r file repo commit <<<"$pair"
  if [ ! -f "downloads/$file" ]; then
    echo ">> 拉取 $file @ $commit"
    if [ "$file" = "cards.cdb" ]; then repo_path="cards.cdb"; else repo_path="locales/zh-CN/cards.cdb"; fi
    curl -fsSL "https://raw.githubusercontent.com/$repo/$commit/$repo_path" -o "downloads/$file"
  fi
done
for f in zh-CN.strings.conf:zh-CN en-US.strings.conf:en-US; do
  out="${f%%:*}"; loc="${f##*:}"
  [ -f "downloads/$out" ] || curl -fsSL "https://raw.githubusercontent.com/mycard/ygopro-database/$ZH_COMMIT/locales/$loc/strings.conf" -o "downloads/$out"
done
for f in 0TCG GOAT OCG Rush-Prerelease Rush Speed Traditional World; do
  [ -f "downloads/$f.lflist.conf" ] || curl -fsSL "https://raw.githubusercontent.com/ProjectIgnis/LFLists/$LF_COMMIT/$f.lflist.conf" -o "downloads/$f.lflist.conf"
done
echo ">> 上游数据就绪"
