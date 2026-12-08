#!/usr/bin/env python3
"""把 vite 的 dist/ 打成单个自包含 HTML，便于静态托管或单文件分发。"""
import re
import sys
from pathlib import Path

root = Path(__file__).resolve().parent.parent
dist = root / "dist"
html = (dist / "index.html").read_text(encoding="utf-8")

css_tags = re.findall(r'<link[^>]+rel="stylesheet"[^>]*>', html)
for tag in css_tags:
    href = re.search(r'href="([^"]+)"', tag).group(1)
    css = (dist / href.lstrip("/")).read_text(encoding="utf-8")
    html = html.replace(tag, f"<style>\n{css}\n</style>")

js_tags = re.findall(r'<script[^>]+src="([^"]+)"[^>]*></script>', html)
for src in js_tags:
    js = (dist / src.lstrip("/")).read_text(encoding="utf-8")
    html = html.replace(
        f'<script type="module" crossorigin src="{src}"></script>',
        f'<script type="module">\n{js}\n</script>',
    )

out = Path(sys.argv[1]) if len(sys.argv) > 1 else root / "dist" / "app-single.html"
out.write_text(html, encoding="utf-8")
print(f"{out}  {out.stat().st_size/1024:.0f}KB")
