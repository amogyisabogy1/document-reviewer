"""Make a scanned PDF searchable: pages with (almost) no text get an invisible text layer from Apple Vision.

Usage: .venv/bin/python -I scripts/ocr/ocr_pdf.py in.pdf out.pdf
The server runs this on every upload before parsing (src/server.ts, ocrStaged). Exit 0: no scanned pages, out is
not written. Exit 10: out written with the text layer.
Pages that already have real text are left exactly as they are. The page images are untouched, so what a
reviewer sees is the original scan; the parser marks these pages as scanned text (see parse_corpus.py).
"""
import json
import os
import subprocess
import sys
import tempfile

import fitz

HERE = os.path.dirname(os.path.abspath(__file__))
BIN = os.path.join(HERE, "..", "..", "data", "bin", "vision_ocr")


def build():
    src = os.path.join(HERE, "vision_ocr.swift")
    if not os.path.exists(BIN) or os.path.getmtime(BIN) < os.path.getmtime(src):
        os.makedirs(os.path.dirname(BIN), exist_ok=True)
        subprocess.run(["swiftc", "-O", src, "-o", BIN], check=True)


def image_cover(page):
    area = abs(page.rect) or 1
    return max((abs(fitz.Rect(i["bbox"]) & page.rect) / area for i in page.get_image_info()), default=0)


def main(src, out):
    doc = fitz.open(src)
    # A page is read as a scan only when it has fewer than OCR_MIN_CHARS characters AND an image covers most of it,
    # so blank pages and short text pages (a signature page, a cover) are left alone.
    min_chars = int(os.environ.get("OCR_MIN_CHARS", 200))
    todo = [i for i, p in enumerate(doc) if len(p.get_text().strip()) < min_chars and image_cover(p) > 0.5]
    if not todo:
        print(f"{os.path.basename(src)}: no scanned pages, unchanged")
        return 0
    build()
    with tempfile.TemporaryDirectory() as tmp:
        pngs = []
        for i in todo:
            path = os.path.join(tmp, f"p{i}.png")
            doc[i].get_pixmap(dpi=220).save(path)
            pngs.append(path)
        results = {}
        for k in range(0, len(pngs), 20):
            r = subprocess.run([BIN, *pngs[k:k + 20]], check=True, capture_output=True, text=True)
            for line in r.stdout.splitlines():
                o = json.loads(line)
                results[int(os.path.basename(o["file"])[1:-4])] = o["lines"]
    added = 0
    for i in todo:
        page = doc[i]
        W, H = page.rect.width, page.rect.height
        for ln in results.get(i, []):
            size = max(4, ln["h"] * H * 0.8)
            # render_mode 3 = invisible text, the standard searchable-PDF layer
            page.insert_text((ln["x"] * W, (ln["y"] + ln["h"]) * H - ln["h"] * H * 0.2), ln["text"],
                             fontsize=size, render_mode=3)
            added += 1
    doc.save(out, garbage=3, deflate=True)
    print(f"{os.path.basename(src)}: {len(todo)} of {len(doc)} pages read as scans, {added} lines of text added")
    return len(todo)


if __name__ == "__main__":
    # Exit status 0 = nothing to do (out is not written); 10 = out written with an OCR text layer.
    sys.exit(10 if main(sys.argv[1], sys.argv[2]) else 0)
