#!/usr/bin/env python3
"""Edge TTS 合成：把一段文本写成 mp3，供 Obsidian 插件缓存播放。

用法：
  uv run --with edge-tts python tts-edge.py --text-file in.txt --out out.mp3 \
      --voice zh-CN-XiaoxiaoNeural --rate "+0%"
"""
import argparse
import asyncio
import os
import sys


def load_edge_tts():
    try:
        import edge_tts
    except ImportError:
        print("缺少 edge-tts：请用 uv run --with edge-tts python tts-edge.py ...", file=sys.stderr)
        raise SystemExit(2)
    return edge_tts


async def synth(edge_tts, text, voice, rate, out):
    comm = edge_tts.Communicate(text, voice, rate=rate)
    await comm.save(out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--text", default="")
    ap.add_argument("--text-file", default="")
    ap.add_argument("--voice", default="zh-CN-XiaoxiaoNeural")
    ap.add_argument("--rate", default="+0%")
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    text = args.text
    if args.text_file:
        with open(args.text_file, "r", encoding="utf-8") as f:
            text = f.read()
    text = (text or "").strip()
    if not text:
        print("文本为空", file=sys.stderr)
        raise SystemExit(3)

    edge_tts = load_edge_tts()
    out_dir = os.path.dirname(args.out)
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
    tmp = args.out + ".part"

    last = ""
    for attempt in range(3):
        try:
            asyncio.run(synth(edge_tts, text, args.voice, args.rate, tmp))
            os.replace(tmp, args.out)
            print(f"OK {args.out}")
            return
        except Exception as e:  # 网络抖动时重试
            last = str(e)
            try:
                if os.path.exists(tmp):
                    os.remove(tmp)
            except OSError:
                pass
            if attempt < 2:
                asyncio.run(asyncio.sleep(0.8 * (attempt + 1)))
    print(f"TTS 失败：{last}", file=sys.stderr)
    try:
        if os.path.exists(tmp):
            os.remove(tmp)
    except OSError:
        pass
    raise SystemExit(1)


if __name__ == "__main__":
    main()
