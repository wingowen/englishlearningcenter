#!/usr/bin/env python3
"""句级音文对齐：whisper 词级时间戳 + 序列匹配回原文句子。

由 Obsidian 插件（elc-english）在桌面端调用，不依赖本仓库其它脚本。

用法：
  python asr-align.py --audio /abs/a.mp3 \
      --paragraphs /abs/paragraphs.json \
      --out /abs/alignment.json \
      --cache /abs/cache --model base.en --language en

输出：{ "<pid>": [ {"start": 1.23, "end": 4.56, "text": "..."} ] }
"""
import argparse
import hashlib
import json
import re
import sys
from difflib import SequenceMatcher
from pathlib import Path

WORD = re.compile(r"[a-z']+")
SENT = re.compile(r"(?<=[.!?])\s+")
QMARK = re.compile(r"Q\s*\.?\s*\d{1,3}")


def norm(text: str) -> list:
    return WORD.findall(text.lower().replace("’", "'"))


def asr_words(audio: str, cache: Path, model_name: str, language: str) -> list:
    stat = Path(audio).stat()
    key = hashlib.md5(
        f"{audio}|{stat.st_size}|{int(stat.st_mtime)}|{model_name}|{language}".encode()
    ).hexdigest()[:16]
    cache.mkdir(parents=True, exist_ok=True)
    cache_file = cache / f"asr-{key}.json"
    if cache_file.exists():
        print(f"[asr] cache hit {cache_file.name}", flush=True)
        return json.loads(cache_file.read_text(encoding="utf-8"))["words"]

    print(f"[asr] 加载 whisper 模型 {model_name} …", flush=True)
    import whisper  # 延迟导入，缓存命中时不加载 torch

    model = whisper.load_model(model_name)
    print(f"[asr] 转写中：{Path(audio).name}", flush=True)
    result = model.transcribe(
        audio,
        language=language,
        word_timestamps=True,
        condition_on_previous_text=False,
        verbose=False,
    )
    words = []
    for seg in result["segments"]:
        for w in seg.get("words", []):
            words.append(
                {"w": w["word"].strip(), "start": float(w["start"]), "end": float(w["end"])}
            )
    cache_file.write_text(json.dumps({"words": words}, ensure_ascii=False), encoding="utf-8")
    print(f"[asr] 词数 {len(words)}", flush=True)
    return words


def split_sentences(paragraphs: list) -> list:
    out = []
    for p in paragraphs:
        clean = QMARK.sub(" ", str(p.get("text") or ""))
        clean = re.sub(r"\s+", " ", clean).strip()
        if not clean:
            continue
        for s in SENT.split(clean):
            s = s.strip()
            if s:
                out.append({"pid": str(p.get("id")), "text": s})
    return out


def align(words: list, sentences: list) -> dict:
    asr_norm = []
    for w in words:
        n = norm(w["w"])
        asr_norm.append(n[0] if n else "")

    target_norm, spans = [], []
    for s in sentences:
        n = norm(s["text"])
        spans.append([len(target_norm), len(target_norm) + len(n)])
        target_norm.extend(n)

    matcher = SequenceMatcher(None, asr_norm, target_norm, autojunk=False)
    t2a = {}
    for a, b, size in matcher.get_matching_blocks():
        for k in range(size):
            t2a[b + k] = a + k

    result, missing = {}, 0
    for s, (t0, t1) in zip(sentences, spans):
        hits = [t2a[i] for i in range(t0, t1) if i in t2a]
        bucket = result.setdefault(s["pid"], [])
        if not hits:
            missing += 1
            bucket.append({"start": None, "end": None, "text": s["text"]})
            continue
        start = words[min(hits)]["start"]
        end = words[max(hits)]["end"]
        if end - start < 0.4:
            end = start + 0.4
        bucket.append({"start": round(start, 2), "end": round(end, 2), "text": s["text"]})
    return result, missing


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--audio", required=True)
    ap.add_argument("--paragraphs", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--cache", required=True)
    ap.add_argument("--model", default="base.en")
    ap.add_argument("--language", default="en")
    args = ap.parse_args()

    paragraphs = json.loads(Path(args.paragraphs).read_text(encoding="utf-8"))
    sentences = split_sentences(paragraphs)
    if not sentences:
        print("ERROR: 原文没有可用句子", file=sys.stderr)
        return 2

    words = asr_words(args.audio, Path(args.cache), args.model, args.language)
    if not words:
        print("ERROR: 音频没有识别出任何词", file=sys.stderr)
        return 3

    result, missing = align(words, sentences)
    Path(args.out).write_text(
        json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8"
    )
    aligned = len(sentences) - missing
    last_end = max(
        (i["end"] for items in result.values() for i in items if i["end"] is not None),
        default=0,
    )
    print(
        f"RESULT sentences {len(sentences)}, aligned {aligned}, missing {missing}, end {last_end:.2f}s",
        flush=True,
    )
    if missing:
        print("WARN: 有句子没对上，检查原文与音频是否为同一篇", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
