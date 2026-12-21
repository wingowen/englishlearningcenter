#!/usr/bin/env python3
"""单句听写：把一段用户录音转成文本，供对话练习回合使用。

由 Obsidian 插件（elc-english）在桌面端调用，不依赖本仓库其它脚本。

用法：
  python asr-transcribe.py --audio /abs/turn.webm --out /abs/turn.json \
      --model base.en --language en

输出：{"text": "...", "seconds": 3.4, "words": 8}
"""
import argparse
import json
import sys
from pathlib import Path

FILLERS = {"uh", "um", "erm", "ah", "hmm"}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--audio", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--model", default="base.en")
    ap.add_argument("--language", default="en")
    args = ap.parse_args()

    audio = Path(args.audio)
    if not audio.exists() or audio.stat().st_size < 512:
        print("ERROR: 录音为空或没写成功", file=sys.stderr)
        return 2

    print(f"[asr] 加载 whisper 模型 {args.model} …", flush=True)
    try:
        import whisper  # 延迟导入
    except ImportError:
        print("缺少 openai-whisper：用 uv run --with openai-whisper python asr-transcribe.py ...", file=sys.stderr)
        return 4

    try:
        model = whisper.load_model(args.model)
        print(f"[asr] 转写中：{audio.name}", flush=True)
        result = model.transcribe(
            str(audio),
            language=args.language,
            condition_on_previous_text=False,
            no_speech_threshold=0.6,
            verbose=False,
        )
    except FileNotFoundError as e:
        print(f"ERROR: 需要 ffmpeg 才能解码 webm/m4a：{e}", file=sys.stderr)
        return 5
    except Exception as e:  # noqa: BLE001
        print(f"ERROR: 转写失败：{e}", file=sys.stderr)
        return 6

    text = " ".join(str(result.get("text") or "").split()).strip()
    words = []
    for seg in result.get("segments") or []:
        for w in seg.get("words") or []:
            token = str(w.get("word") or "").strip()
            if token:
                words.append(token)
    if text:
        kept = [w for w in text.split() if w.strip(".,!?").lower() not in FILLERS]
        if len(kept) >= 2:
            text = " ".join(kept)

    seconds = float((result.get("segments") or [{}])[-1].get("end") or 0)
    Path(args.out).write_text(
        json.dumps({"text": text, "seconds": round(seconds, 2), "words": len(words)}, ensure_ascii=False),
        encoding="utf-8",
    )
    print(f"RESULT chars {len(text)}, words {len(words)}, seconds {seconds:.2f}", flush=True)
    if not text:
        print("WARN: 没识别出内容，可能是录音太短或麦克风没声音", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
