#!/usr/bin/env python3
"""把闪应用导出的备份 JSON 转成语料包（剔除密钥、统一 schema）。

用法：
    python3 scripts/build-corpus.py <backup.json> [--out src/data/corpus.json]
"""
import argparse
import json
import re
import sys
from datetime import datetime, timezone

OPTION_PREFIX = re.compile(r"^\s*([A-D])\s*[.．、:：)]?\s*")


def norm_quiz(quiz):
    out = []
    for q in quiz or []:
        opts = []
        for i, raw in enumerate(q.get("options") or []):
            text = OPTION_PREFIX.sub("", str(raw)).strip()
            opts.append(text)
        out.append({
            "id": q.get("id"),
            "type": q.get("type", "mc"),
            "question": q.get("question", ""),
            "options": opts,
            "answer": (q.get("answer") or "").strip().upper()[:1],
            "quote": q.get("quote", ""),
            "analysis": q.get("analysis", ""),
        })
    return out


def norm_vocab(vocab):
    """兼容对象与数组两种历史格式。"""
    if not vocab:
        return []
    items = []
    if isinstance(vocab, dict):
        for k, v in vocab.items():
            items.append({**v, "key": v.get("key") or k})
    else:
        items = [dict(v) for v in vocab]
    for v in items:
        v.setdefault("key", v.get("word", ""))
        v.setdefault("category", "word")
        v.setdefault("note", "")
        v.setdefault("phonetic", "")
        v.setdefault("pos", "")
        v.setdefault("meaning", "")
    return items


def norm_article(rec):
    art = rec.get("article") or {}
    return {
        "id": art.get("id") or rec.get("id"),
        "source": art.get("source") or rec.get("source", ""),
        "title": art.get("title") or rec.get("title", ""),
        "enSubtitle": art.get("enSubtitle", ""),
        "zhSubtitle": art.get("zhSubtitle", ""),
        "createdAt": rec.get("createdAt"),
        "paragraphs": art.get("paragraphs") or [],
        "vocab": norm_vocab(art.get("vocab")),
        "summaries": art.get("summaries") or [],
        "sentences": art.get("sentences") or [],
        "sentenceTranslations": art.get("sentenceTranslations") or [],
        "translations": art.get("translations") or [],
        "quiz": norm_quiz(art.get("quiz")),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("backup")
    ap.add_argument("--out", default="src/data/corpus.json")
    args = ap.parse_args()

    with open(args.backup, encoding="utf-8") as f:
        raw = json.load(f)

    data = raw.get("data", {})
    articles = [norm_article(r) for r in data.get("whale_reading_custom_articles_v1", [])]

    listening = []
    for r in data.get("whale_listening_transcripts_v1", []):
        art = norm_article(r)
        listening.append({
            "id": r.get("id"),
            "title": r.get("title"),
            "source": r.get("source"),
            "materialId": r.get("materialId"),
            "materialTitle": r.get("materialTitle"),
            "rawText": r.get("rawText", ""),
            "article": art,
        })

    corpus = {
        "version": 1,
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "articles": articles,
        "listening": listening,
        "library": data.get("whale_scene_library_v1", []),
        "notes": data.get("study_notes_cards_v1", []),
        "markers": data.get("whale_listening_markers_v1", {}),
    }

    # 安全：绝不把 aiRequestConfig 带进语料包
    corpus.pop("aiRequestConfig", None)

    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(corpus, f, ensure_ascii=False, indent=1)

    total_vocab = sum(len(a["vocab"]) for a in articles)
    print(f"✓ {len(articles)} 篇 / {sum(len(a['paragraphs']) for a in articles)} 段 / {total_vocab} 词条 → {args.out}")
    for a in articles:
        print(f"  · {a['title'][:46]:48} 段{len(a['paragraphs']):2} 词{len(a['vocab']):3} 译{len(a['translations']):2} 题{len(a['quiz']):2}")


if __name__ == "__main__":
    sys.exit(main())
