#!/usr/bin/env python3
"""下载并压缩卡牌卡图到 public/cards/<code>.webp，生成 public/data/card-images.json 清单。

用法:
    export https_proxy=http://<proxy>:<port>     # 如构建机需要代理
    python3 scripts/fetch-card-images.py [--concurrency 24] [--width 280] [--quality 70] [--force] [--limit N]

说明:
  * 仅处理 public/data/cards.engine.bin 中存在的卡牌 ID（与站点数据版本一致）。
  * 优先来源：MyCard 社区 CDN（简体中文卡图，400x580）：https://cdn.233.momobako.com/ygopro/pics/<id>.jpg
    备用来源：YGOPRODeck 社区 API 小图：https://images.ygoprodeck.com/images/cards_small/<id>.jpg
  * 下载后统一缩放为宽 --width 像素并转为 WebP（默认 280px / 质量 70，约 10–25KB/张），写入 public/cards/<id>.webp。
  * 已存在的文件会跳过（可断点续传）；--force 重新下载。
  * 卡图版权归原作者/权利人所有（Konami / 集英社 等）。本脚本仅按卡牌 ID 从第三方社区图源拉取，供个人练习工具使用；
    如无相应使用授权，请不要运行本脚本或删除 public/cards/，站点会自动回退到通用占位卡面。
  * 缺失卡图的卡牌在运行时沿 alias（异画/别名）链回退到本体卡图。
"""
import argparse
import concurrent.futures as cf
import io
import json
import os
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "public" / "data"
OUT = ROOT / "public" / "cards"
REPORTS = ROOT / "reports"

SOURCES = [
    ("momobako", "https://cdn.233.momobako.com/ygopro/pics/{code}.jpg"),
    ("ygoprodeck", "https://images.ygoprodeck.com/images/cards_small/{code}.jpg"),
]
HEADERS = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) card-training-simulator/1.0 (personal card image fetch)"}


def parse_engine_bin(path: Path):
    buf = path.read_bytes()
    if buf[0:4] != b"OCGE":
        raise SystemExit("cards.engine.bin 文件头无效")
    count = int.from_bytes(buf[8:12], "little")
    cards = {}
    for i in range(count):
        o = 16 + i * 48
        code = int.from_bytes(buf[o:o + 4], "little")
        alias = int.from_bytes(buf[o + 4:o + 8], "little")
        cards[code] = alias
    return cards


def fetch(url: str, timeout: float = 25.0):
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        if resp.status != 200:
            return None
        return resp.read()


def convert_to_webp(data: bytes, width: int, quality: int) -> bytes:
    from PIL import Image
    im = Image.open(io.BytesIO(data))
    im.load()
    im = im.convert("RGB")
    if im.width > width:
        h = max(1, round(im.height * width / im.width))
        im = im.resize((width, h), Image.LANCZOS)
    out = io.BytesIO()
    im.save(out, "WEBP", quality=quality, method=4)
    return out.getvalue()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--concurrency", type=int, default=24)
    ap.add_argument("--width", type=int, default=280)
    ap.add_argument("--quality", type=int, default=70)
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--out", default=str(OUT))
    args = ap.parse_args()

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    files = sorted(DATA.glob("cards.engine.bin"))
    if not files:
        raise SystemExit("缺少 public/data/cards.engine.bin，请先运行 npm run data:build")
    cards = parse_engine_bin(files[0])
    codes = sorted(cards.keys())
    if args.limit:
        codes = codes[: args.limit]
    print(f"卡牌总数 {len(cards)}，待处理 {len(codes)}（并发 {args.concurrency}，目标 {args.width}px WebP q{args.quality}）", flush=True)

    lock = threading.Lock()
    stats = {"existing": 0, "downloaded": 0, "missing": [], "from_source": {}, "bytes": 0}
    done = [0]
    t0 = time.time()

    def work(code: int):
        dst = out_dir / f"{code}.webp"
        if dst.exists() and dst.stat().st_size > 300 and not args.force:
            with lock:
                stats["existing"] += 1
                done[0] += 1
            return
        raw = None
        used = None
        for name, tpl in SOURCES:
            for attempt in range(3):
                try:
                    d = fetch(tpl.format(code=code))
                    if d and len(d) > 1500:
                        raw = d
                        used = name
                        break
                except urllib.error.HTTPError as e:
                    if e.code == 404:
                        break  # 该图源没有此卡，直接尝试下一图源
                    time.sleep(0.5 * (attempt + 1))
                except Exception:
                    time.sleep(0.5 * (attempt + 1))
            if raw is not None:
                break
        if raw is None:
            with lock:
                stats["missing"].append(code)
                done[0] += 1
            return
        try:
            webp = convert_to_webp(raw, args.width, args.quality)
        except Exception as e:  # 图片损坏或格式不支持
            with lock:
                stats["missing"].append(code)
                done[0] += 1
            print(f"  [convert-fail] {code}: {e}", flush=True)
            return
        tmp = out_dir / f".tmp-{code}.webp"
        tmp.write_bytes(webp)
        os.replace(tmp, dst)
        with lock:
            stats["downloaded"] += 1
            stats["from_source"][used] = stats["from_source"].get(used, 0) + 1
            stats["bytes"] += len(webp)
            done[0] += 1
            if done[0] % 500 == 0:
                el = time.time() - t0
                print(f"  进度 {done[0]}/{len(codes)}  下载 {stats['downloaded']}  已存在 {stats['existing']}  缺失 {len(stats['missing'])}  用时 {el:.0f}s", flush=True)

    try:
        with cf.ThreadPoolExecutor(max_workers=args.concurrency) as ex:
            list(ex.map(work, codes))
    except KeyboardInterrupt:
        print("已中断（已下载的文件保留，可重新运行续传）")
        sys.exit(130)

    # 统计实际存在的卡图文件（包含本次之前已下载的）
    manifest_codes = []
    total_bytes = 0
    for code in sorted(cards.keys()):
        p = out_dir / f"{code}.webp"
        if p.exists() and p.stat().st_size > 300:
            manifest_codes.append(code)
            total_bytes += p.stat().st_size
    manifest = {
        "version": 1,
        "format": "webp",
        "width": args.width,
        "quality": args.quality,
        "count": len(manifest_codes),
        "codes": manifest_codes,
    }
    (DATA / "card-images.json").write_text(json.dumps(manifest, separators=(",", ":")), encoding="utf-8")

    # 统计缺失但可通过 alias 回退的卡牌
    have = set(manifest_codes)
    missing_all = [c for c in cards if c not in have]
    alias_fallback = 0
    for c in missing_all:
        cur = cards.get(c, 0)
        for _ in range(6):
            if not cur or cur == c:
                break
            if cur in have:
                alias_fallback += 1
                break
            cur = cards.get(cur, 0)

    REPORTS.mkdir(exist_ok=True)
    report = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "sources": [s[1] for s in SOURCES],
        "totalCards": len(cards),
        "imageFiles": len(manifest_codes),
        "missingOwnImage": len(missing_all),
        "coveredViaAlias": alias_fallback,
        "coveredTotal": len(manifest_codes) + alias_fallback,
        "uncovered": [c for c in missing_all if c not in have][:200],
        "missingSample": missing_all[:200],
        "totalBytes": total_bytes,
        "avgBytes": round(total_bytes / max(1, len(manifest_codes))),
        "thisRun": {k: stats[k] for k in ("existing", "downloaded", "from_source")},
    }
    (REPORTS / "card-image-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    # 刷新 version.json 的哈希与数据版本号
    try:
        subprocess.run(["node", str(ROOT / "scripts" / "update-data-version.mjs")], check=True, cwd=str(ROOT))
    except Exception as e:
        print(f"警告：更新 version.json 失败：{e}", file=sys.stderr)

    el = time.time() - t0
    print(
        f"完成：卡图文件 {len(manifest_codes)}/{len(cards)}（{total_bytes / 1048576:.1f} MB，平均 {report['avgBytes'] / 1024:.1f} KB/张）；"
        f"缺失自有卡图 {len(missing_all)}（其中 {alias_fallback} 张可经 alias 回退）；"
        f"本次下载 {stats['downloaded']}，已存在 {stats['existing']}，来源 {stats['from_source']}，用时 {el:.0f}s",
        flush=True,
    )


if __name__ == "__main__":
    main()
