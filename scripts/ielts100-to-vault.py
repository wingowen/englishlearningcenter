#!/usr/bin/env python3
"""《雅思百句》→ Obsidian vault 独立模块（elc-english 插件的「百句」板块）。

来源：teach-skill/scripts/data/ielts_sentences.json（100 句全量解析结果）
产物：ob/ielts100/S{nn}.md（一句一篇，共 100 篇）

百句是封闭模块：文件放在自己的目录，不进 reading/ listening/，
因此不参与「阅读/听力」列表、首页统计与最近阅读。插件按自己的渲染器读它。

一篇的结构：
  ¶1 原句 + 译文        ← parser 负责，插件按段取
  ¶2 语法笔记
  ¶3 自测与追问
  elc:vocab    = 核心词（3–19 个，进复习池的就是这些）
  elc:wordset  = 主题词群，按 group 分组的全部词条（模块专属块）
  elc:quiz     = 挖空 / 释义 / 同义替换 / 主题归类，共 4 题（≥4 才不会触发 AI 重出题）

用法：
  python3 scripts/ielts100-to-vault.py --only 1-5 --dry
  python3 scripts/ielts100-to-vault.py --only 1-5
  python3 scripts/ielts100-to-vault.py                 # 全量 100 篇
  python3 scripts/ielts100-to-vault.py --force         # 覆盖已存在的文件
"""
from __future__ import annotations

import argparse
import json
import random
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SRC = REPO.parent / "teach-skill" / "scripts" / "data" / "ielts_sentences.json"
OUT = REPO / "ob" / "ielts100"
LEGACY = REPO / "ob" / "reading" / "ielts-100"

POS_RE = re.compile(r"^((?:[a-z]+\.\s*[/／]?\s*)+)")
SYN_RE = re.compile(r"^([A-Za-z][A-Za-z\-\. ]*?)\s+(adj|adv|n|v|vt|vi|prep)\.\s*(.*)$")
POS_MAP = {"vt": "v", "vi": "v", "v": "v"}

POOL: dict[str, list[tuple[str, str, int]]] = {}
CELL_BAD = re.compile(r"[\r\n]+")


# ---------------- 工具 ----------------

def cell(s: str) -> str:
    return CELL_BAD.sub(" ", str(s or "")).replace("|", "\\|").strip()


def pos_of(w: dict) -> str:
    if not w.get("senses"):
        return ""
    m = re.match(r"^([a-z]+)\.", w["senses"][0])
    return POS_MAP.get(m.group(1), m.group(1)) if m else ""


def pos_label(w: dict) -> str:
    out = []
    for s in w.get("senses") or []:
        m = re.match(r"^([a-z]+\.)", s.strip())
        if m and m.group(1) not in out:
            out.append(m.group(1))
    return " / ".join(out)


def sense_core(s: str) -> str:
    return re.sub(POS_RE, "", s or "").strip().lstrip("/／ ").strip()


def full_sense(w: dict) -> str:
    return "；".join(x.strip() for x in (w.get("senses") or []) if x.strip())


def short_gloss(w: dict, limit: int = 16) -> str:
    s = sense_core((w.get("senses") or [""])[0])
    s = re.sub(r"^[（(][^）)]*[）)]", "", s).strip()
    s = re.split(r"[，,、；;（(]", s)[0].strip()
    if not s:
        s = full_sense(w).replace("（", "(").split("(")[0].strip()
    if not s:
        return ""
    return s if len(s) <= limit else s[:limit] + "…"


def note_of(w: dict) -> str:
    parts = []
    full = full_sense(w)
    if full:
        parts.append(f"释义：{full}")
    for n in w.get("notes") or []:
        tag, text = n.get("tag", ""), (n.get("text") or "").strip()
        if text:
            parts.append(f"{tag}：{text}")
    return "｜".join(parts)


def short_sentence(s: str, n: int = 7) -> str:
    words = s.split()
    return " ".join(words[:n]) + ("…" if len(words) > n else "")


def yaml_str(s: str) -> str:
    s = CELL_BAD.sub(" ", str(s or "")).strip()
    if not s:
        return '""'
    if re.search(r"[:#\"'\[\]{}]", s) or s != s.strip():
        return json.dumps(s, ensure_ascii=False)
    return s


# ---------------- 出题（照搬 build_ielts_lessons.py） ----------------

def inflected_in(sentence: str, word: str):
    if not word:
        return None
    if " " in word:
        return word if word in sentence else None
    forms = [word, word + "s", word + "es", word + "ed", word + "d", word + "ing",
             word.rstrip("e") + "ing", word.rstrip("e") + "ed", word.rstrip("y") + "ies"]
    for f in forms:
        m = re.search(r"\b" + re.escape(f) + r"\b", sentence, re.I)
        if m:
            return m.group(0)
    return None


def distractors(pos, correct, exclude_lesson, k, seed, ban_words=None, by="word"):
    ban = ban_words or set()
    cands = [
        (w, s) for w, s, lesson in POOL.get(pos, [])
        if lesson != exclude_lesson
        and w.lower() != str(correct).lower()
        and w.lower() not in ban
        and sense_core(s) != sense_core(correct)
        and sense_core(correct) not in sense_core(s)
        and sense_core(s) not in sense_core(correct)
    ]
    seen, uniq = set(), []
    for w, s in cands:
        if w.lower() in seen:
            continue
        seen.add(w.lower())
        uniq.append((w, s))
    key = (lambda x: abs(len(x[1]) - len(correct))) if by == "sense" else (lambda x: abs(len(x[0]) - len(correct)))
    uniq.sort(key=key)
    head = uniq[: max(k * 4, 12)]
    random.Random(seed).shuffle(head)
    return head[:k]


def lesson_words(d: dict) -> set[str]:
    s = {w["word"].lower() for w in d["core"]}
    s |= {w["word"].lower() for t in d["themes"] for w in t["words"]}
    return s


def cloze_quiz(d: dict):
    banned = lesson_words(d)
    for w in d["core"]:
        hit = inflected_in(d["sentence"], w["word"])
        if not hit:
            continue
        blank = re.sub(r"\b" + re.escape(hit) + r"\b", "______", d["sentence"], count=1, flags=re.I)
        ds = distractors(pos_of(w), w["word"], d["num"], 3, f"{d['num']}-cloze", ban_words=banned)
        if len(ds) < 3:
            continue
        opts = [(w["word"], True, full_sense(w))] + [(x[0], False, "") for x in ds]
        return (f"句子挖空：原句里的 ______ 该填哪个词？\n{blank}", opts)
    return None


def meaning_quiz(d: dict, words: list[dict], idx: int):
    pool = [w for w in words if w.get("senses") and pos_of(w) and w.get("ipa")]
    if len(pool) < 2:
        return None
    rnd = random.Random(f"{d['num']}-m{idx}")
    target = rnd.choice(pool)
    correct = full_sense(target)
    ds = distractors(pos_of(target), sense_core(correct), d["num"], 3,
                     f"{d['num']}-m{idx}-opt", by="sense")
    if len(ds) < 3:
        return None
    mem = next((n["text"] for n in target.get("notes") or [] if n["tag"] in ("记忆", "搭配")), "")
    opts = [(correct, True, mem)] + [(s, False, "") for _, s in ds]
    q = f"下面哪个释义对应 {target['word']}" + (f" {target['ipa']}" if target.get("ipa") else "") + "？"
    return (q, opts)


def parse_syns(text: str):
    out = []
    for seg in re.split(r"[；;]", text or ""):
        m = SYN_RE.match(seg.strip())
        if m:
            out.append((m.group(1).strip(), m.group(3).strip()))
    return out


def synonym_quiz(d: dict):
    for w in d["core"]:
        for n in w.get("notes") or []:
            if n["tag"] != "同义":
                continue
            syns = parse_syns(n["text"])
            if not syns:
                continue
            target = syns[0]
            ban = {s[0].lower() for s in syns} | {w["word"].lower()} | lesson_words(d)
            ds = distractors(pos_of(w), target[0], d["num"], 3, f"{d['num']}-syn", ban_words=ban)
            if len(ds) < 3:
                continue
            opts = [(target[0], True, f"{target[1]}（{w['word']} 的同义替换）")] + [(x[0], False, "") for x in ds]
            return (f"原句里的 {w['word']} 可以换成下面哪个词而意思最接近？", opts)
    return None


def group_quiz(d: dict):
    groups = [g for g in d["themes"] if g["words"]]
    if len(groups) < 2:
        return None
    rnd = random.Random(f"{d['num']}-grp")
    g = rnd.choice(groups)
    w = rnd.choice(g["words"])
    label = g["label"].rstrip("：:")
    opts = [(label, True, f"{w['word']}：{full_sense(w)}")]
    opts += [(x["label"].rstrip("：:"), False, "") for x in groups if x is not g][:3]
    if len(opts) < 3:
        return None
    q = f"{w['word']}" + (f" {w['ipa']}" if w.get("ipa") else "") + f"（{full_sense(w)}）属于哪个主题组？"
    return (q, opts)


def fill(items, extra, want: int = 4):
    items = [x for x in items if x]
    asked = {q for q, _ in items}
    idx = 6
    for _ in range(12):
        if len(items) >= want:
            break
        got = extra(idx)
        idx += 1
        if not got or got[0] in asked:
            continue
        asked.add(got[0])
        items.append(got)
    return items[:want]


# ---------------- Markdown 组装 ----------------

def quiz_block(items) -> str:
    rows = []
    for i, (q, opts) in enumerate(items, 1):
        opts = [(str(t).replace("/", "／"), ok, ex) for t, ok, ex in opts]
        correct = next((t for t, ok, _ in opts if ok), "")
        analysis = next((ex for _, ok, ex in opts if ok and ex), "")
        rows.append(f"| {i} | mc | {cell(q)} | {' / '.join(cell(t) for t, _, _ in opts)} | {cell(correct)} |  | {cell(analysis)} |")
    head = "| id | type | question | options | answer | quote | analysis |\n| --- | --- | --- | --- | --- | --- | --- |"
    return "\n".join([head] + rows)


VOCAB_HEAD = ("| word | phonetic | pos | meaning | core | note | category | alias |\n"
              "| --- | --- | --- | --- | --- | --- | --- | --- |")


def vocab_row(w: dict) -> str:
    gloss = short_gloss(w)
    cat = "collocation" if " " in w["word"].strip() else "word"
    return "| " + " | ".join(cell(x) for x in [
        w["word"], w.get("ipa", ""), pos_label(w), gloss, gloss, note_of(w), cat, "",
    ]) + " |"


def vocab_block(words: list[dict]) -> str:
    return "\n".join([VOCAB_HEAD] + [vocab_row(w) for w in words])


WORD_HEAD = ("| group | word | phonetic | pos | meaning | core | note | category |\n"
             "| --- | --- | --- | --- | --- | --- | --- | --- |")


def wordset_block(groups: list[dict]) -> str:
    rows = []
    for g in groups:
        label = g["label"].rstrip("：:")
        for w in g["words"]:
            gloss = short_gloss(w)
            cat = "collocation" if " " in w["word"].strip() else "word"
            rows.append("| " + " | ".join(cell(x) for x in [
                label, w["word"], w.get("ipa", ""), pos_label(w), gloss, gloss, note_of(w), cat,
            ]) + " |")
    return "\n".join([WORD_HEAD] + rows)


def paragraph(n: int, theme: str, *lines: str) -> str:
    body = "\n".join(x for x in lines if x is not None)
    return f"## ¶{n} {theme}\n\n{body}\n"


def created_ms(num: int) -> int:
    base = int(datetime(2026, 12, 21, 9, 0, tzinfo=timezone.utc).timestamp() * 1000)
    return base + num * 120_000


def build_note(d: dict) -> str:
    num = d["num"]
    src = (d.get("source") or "").strip("（）()") or "剑桥雅思"
    groups = [g for g in d["themes"] if g["words"]]
    theme_words = [w for g in groups for w in g["words"]]
    core = d["core"]
    title = short_sentence(d["sentence"])

    fm = "\n".join([
        "---",
        "elc: sentence",
        "type: sentence",
        "book: ielts100",
        f"id: i100-{num:03d}",
        f"title: {yaml_str(title)}",
        f"source: {yaml_str(src)}",
        f"seq: S{num:02d}",
        f"created: {created_ms(num)}",
        "entry: core",
        "---",
        "",
    ])

    parts = [fm, f"# S{num:02d} · {title}\n"]

    parts.append(paragraph(1, "原句", d["sentence"].strip(), "", f"> 译：{d['translation'].strip()}"))
    if d.get("grammar"):
        parts.append(paragraph(2, "语法笔记", d["grammar"].strip()))

    w0 = core[0]["word"] if core else "本句核心词"
    w1 = core[1]["word"] if len(core) > 1 else "核心词"
    parts.append(paragraph(
        3, "自测与追问",
        "- 遮住译文，把原句译成中文；再遮住原句，按译文回译一遍。",
        "- 出声朗读原句 3 遍，第 3 遍不看原文。",
        f"- 用 {w0} 和 {w1} 各写一句雅思写作或口语会用到的句子，写完自己核对搭配。",
        "- 合上词群，按组名回想 5 个同组词。",
    ))

    items = fill(
        [cloze_quiz(d), meaning_quiz(d, core, 1), synonym_quiz(d), group_quiz(d)],
        lambda i: meaning_quiz(d, core + theme_words, i),
    )

    parts.append(f"<!-- elc:vocab -->\n{vocab_block(core)}\n<!-- /elc:vocab -->\n")
    if theme_words:
        parts.append(f"<!-- elc:wordset -->\n{wordset_block(groups)}\n<!-- /elc:wordset -->\n")
    if items:
        parts.append(f"<!-- elc:quiz -->\n{quiz_block(items)}\n<!-- /elc:quiz -->\n")

    return "\n".join(parts).rstrip() + "\n"


# ---------------- 主流程 ----------------

def build_pool(data):
    seen = set()
    for d in data:
        for w in d["core"]:
            key = (w["word"].lower(), d["num"])
            if key in seen or not w.get("senses"):
                continue
            seen.add(key)
            POOL.setdefault(pos_of(w), []).append((w["word"], full_sense(w), d["num"]))


def parse_only(spec: str):
    if not spec:
        return None
    out = set()
    for part in spec.split(","):
        part = part.strip()
        if "-" in part:
            a, b = part.split("-", 1)
            out.update(range(int(a), int(b) + 1))
        elif part:
            out.add(int(part))
    return out


def clean_legacy(dry: bool) -> int:
    """删掉早期放在 reading/ielts-100 的两篇版与合并版，模块不再寄生在阅读里。"""
    if not LEGACY.exists():
        return 0
    n = 0
    for p in LEGACY.glob("S*.md"):
        n += 1
        if not dry:
            p.unlink()
    if not dry:
        try:
            if not any(LEGACY.iterdir()):
                LEGACY.rmdir()
        except OSError:
            pass
    return n


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default=str(SRC))
    ap.add_argument("--out", default=str(OUT))
    ap.add_argument("--only", default="")
    ap.add_argument("--force", action="store_true", help="覆盖已存在的文件")
    ap.add_argument("--dry", action="store_true", help="只打印，不落盘")
    a = ap.parse_args()

    src = Path(a.src)
    if not src.exists():
        print(f"找不到数据源：{src}", file=sys.stderr)
        return 1
    data = json.loads(src.read_text(encoding="utf-8"))
    build_pool(data)

    only = parse_only(a.only)
    outdir = Path(a.out)
    written = skipped = 0
    for d in data:
        if only and d["num"] not in only:
            continue
        text = build_note(d)
        path = outdir / f"S{d['num']:02d}.md"
        if a.dry:
            if d["num"] <= 1:
                print(f"===== {path.name} =====\n{text}")
            written += 1
            continue
        if path.exists() and not a.force:
            skipped += 1
            continue
        outdir.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
        written += 1

    removed = clean_legacy(a.dry)
    where = "（dry，未写盘）" if a.dry else ""
    extra = f"，清理 reading/ielts-100 旧文件 {removed} 个" if removed else ""
    print(f"生成 {written} 篇，跳过已存在 {skipped} 篇{extra}{where} → {outdir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
