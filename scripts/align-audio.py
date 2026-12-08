#!/usr/bin/env python3
"""用 whisper 给听力音频打句级时间戳，并与语料里的原文句子对齐。

用法：
  .venv-asr/bin/python scripts/align-audio.py \
      --audio "/path/to.mp3" --material-id listen-t-xxx \
      --out src/data/audio-alignment.json

产物结构：
  { "<materialId>": { "<paragraphId>": [ {start, end, text}, ... ] } }
"""
import argparse
import json
import re
import sys
from difflib import SequenceMatcher
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "scripts" / ".cache"

WORD = re.compile(r"[a-z']+")
SENT = re.compile(r"(?<=[.!?])\s+")


def norm(text: str) -> list[str]:
    return WORD.findall(text.lower().replace("’", "'"))


def asr_words(audio: str, cache_key: str) -> list[dict]:
    CACHE.mkdir(parents=True, exist_ok=True)
    cache = CACHE / f"asr-{cache_key}.json"
    if cache.exists():
        return json.loads(cache.read_text(encoding="utf-8"))["words"]

    import whisper  # 延迟导入，缓存命中时不加载 torch

    model = whisper.load_model("base.en")
    result = model.transcribe(
        audio, language="en", word_timestamps=True, condition_on_previous_text=False, verbose=False
    )
    words = []
    for seg in result["segments"]:
        for w in seg.get("words", []):
            words.append({"w": w["word"].strip(), "start": w["start"], "end": w["end"]})
    cache.write_text(json.dumps({"words": words}, ensure_ascii=False), encoding="utf-8")
    return words


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--audio", required=True)
    ap.add_argument("--material-id", required=True)
    ap.add_argument("--out", default=str(ROOT / "src" / "data" / "audio-alignment.json"))
    ap.add_argument("--corpus", default=str(ROOT / "src" / "data" / "corpus.json"))
    args = ap.parse_args()

    corpus = json.loads(Path(args.corpus).read_text(encoding="utf-8"))
    material = next(m for m in corpus["listening"] if m["id"] == args.material_id)

    words = asr_words(args.audio, args.material_id)
    asr_norm = [norm(w["w"])[0] if norm(w["w"]) else "" for w in words]

    paragraphs = material["article"]["paragraphs"]
    sentences: list[dict] = []
    for p in paragraphs:
        # 去掉题干编号 Q31 / Q.31，压平换行，再切句
        clean = re.sub(r"Q\s*\.?\s*\d{1,3}", " ", p["text"])
        clean = re.sub(r"\s+", " ", clean).strip()
        parts = [s.strip() for s in SENT.split(clean) if s.strip()]
        for s in parts:
            sentences.append({"pid": p["id"], "text": s})

    target_norm: list[str] = []
    spans: list[list[int]] = []
    for s in sentences:
        n = norm(s["text"])
        spans.append([len(target_norm), len(target_norm) + len(n)])
        target_norm.extend(n)

    matcher = SequenceMatcher(None, asr_norm, target_norm, autojunk=False)
    t2a: dict[int, int] = {}
    for a, b, size in matcher.get_matching_blocks():
        for k in range(size):
            t2a[b + k] = a + k

    out: dict[str, dict[str, list[dict]]] = {args.material_id: {}}
    missing = 0
    for s, (t0, t1) in zip(sentences, spans):
        hits = [t2a[i] for i in range(t0, t1) if i in t2a]
        if not hits:
            # 保留句子但标记为无时间（多为 "OK." 这类语气词，ASR 会并进上一句）
            missing += 1
            out[args.material_id].setdefault(s["pid"], []).append(
                {"start": None, "end": None, "text": s["text"]}
            )
            continue
        start = words[min(hits)]["start"]
        end = words[max(hits)]["end"]
        if end - start < 0.4:
            end = start + 0.4
        out[args.material_id].setdefault(s["pid"], []).append(
            {"start": round(start, 2), "end": round(end, 2), "text": s["text"]}
        )

    target = Path(args.out)
    existing = json.loads(target.read_text(encoding="utf-8")) if target.exists() else {}
    existing.update(out)
    target.write_text(json.dumps(existing, ensure_ascii=False, indent=1), encoding="utf-8")

    total = len(sentences)
    print(f"sentences {total}, aligned {total - missing}, missing {missing}")
    for pid, items in out[args.material_id].items():
        print(f"  p{pid}: {len(items)} 句  {items[0]['start']}s → {items[-1]['end']}s")
    if missing:
        print("WARN: 有句子没对上，检查原文与音频是否为同一篇", file=sys.stderr)


if __name__ == "__main__":
    main()
