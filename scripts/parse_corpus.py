"""Parse every PDF under corpus/ into data/index.sqlite, and render page PNGs to data/pages/.

Usage: .venv/bin/python -I scripts/parse_corpus.py [--incremental]

- One parse job per unique file (by sha256). A failure is recorded and the batch continues.
- Duplicate bytes at several paths become one document with every path recorded.
- Page text is built glyph by glyph from PyMuPDF's rawdict, so every character has a
  known offset and box. Chunks, word boxes and (later) citation highlights all index into
  the same document text.
- Pages whose text layer is invisible text over a full-page image are marked as OCR.
"""
import hashlib
import json
import os
import re
import sqlite3
import sys
import traceback

import fitz

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
# The app's library is corpus/ (real documents). The tests' synthetic library is fixtures/corpus, parsed with
# RA_CORPUS=fixtures/corpus RA_INDEX=data/fixtures-index.sqlite.
CORPUS = os.path.join(ROOT, os.environ.get("RA_CORPUS", "corpus"))
DATA = os.path.join(ROOT, "data")
PAGES = os.path.join(ROOT, os.environ.get("RA_PAGES", "data/pages"))
DB = os.path.join(ROOT, os.environ.get("RA_INDEX", "data/index.sqlite"))
# corpus/real holds the outside answer-key sources (SmPCs, FDA chemistry reviews, raw letters, databases). They are
# never part of the library: a review must not be able to read its own answer key.
SKIP = {"real"}
PAGE_SEP = "\f"
TARGET, HARD_MAX = 700, 1000   # chunk size in characters
RENDER_DPI = 150


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for b in iter(lambda: fh.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


# ───────────────────────── page text with per-char geometry ─────────────────────────

def page_text(page):
    """Return (text, chars, blocks).
    chars: list of (offset, bbox) for every non-separator character.
    blocks: list of (start, end) offsets of each text block, used as chunking units.
    Whitespace-only lines are dropped. Lines join with \\n, blocks with \\n\\n."""
    raw = page.get_text("rawdict", sort=True)
    out, chars, blocks = [], [], []
    pos = 0
    for b in raw["blocks"]:
        if b.get("type") != 0:
            continue
        lines = []
        for ln in b["lines"]:
            cs = [(c["c"], c["bbox"]) for sp in ln["spans"] for c in sp["chars"]]
            if not "".join(c for c, _ in cs).strip():
                continue
            lines.append(cs)
        if not lines:
            continue
        if out:
            out.append("\n\n"); pos += 2
        bstart = pos
        for i, cs in enumerate(lines):
            if i:
                out.append("\n"); pos += 1
            for c, bb in cs:
                out.append(c)
                chars.append((pos, tuple(bb)))
                pos += len(c)
        blocks.append((bstart, pos))
    return "".join(out), chars, blocks


def words_from(text, chars):
    """Group consecutive non-whitespace characters into words with union boxes."""
    box_at = {o: bb for o, bb in chars}
    words = []
    for m in re.finditer(r"\S+", text):
        bbs = [box_at[o] for o in range(m.start(), m.end()) if o in box_at]
        if not bbs:
            continue
        words.append((m.group(), m.start(), m.end(),
                      (min(b[0] for b in bbs), min(b[1] for b in bbs), max(b[2] for b in bbs), max(b[3] for b in bbs))))
    return words


def text_source(page, text):
    if not text.strip():
        return "none"
    trace = page.get_texttrace()
    total = sum(len(s["chars"]) for s in trace) or 1
    invisible = sum(len(s["chars"]) for s in trace if s.get("type") == 3)
    area = abs(page.rect)
    img_cover = max((abs(fitz.Rect(i["bbox"]) & page.rect) / area for i in page.get_image_info()), default=0)
    return "ocr" if invisible / total > 0.5 and img_cover > 0.8 else "native"


# ───────────────────────── chunking ─────────────────────────

SENT = re.compile(r"(?<=[.;:])\s+(?=[A-Z0-9•(])")


def split_long(text, s, e):
    """Split one oversized block at sentence boundaries into spans of <= TARGET chars where possible."""
    seg = text[s:e]
    cuts = [s] + [s + m.end() for m in SENT.finditer(seg)] + [e]
    spans, cur = [], cuts[0]
    for a, b in zip(cuts, cuts[1:]):
        if b - cur > TARGET and a > cur:
            spans.append((cur, a)); cur = a
    spans.append((cur, e))
    out = []
    for a, b in spans:  # a single sentence longer than HARD_MAX: cut at whitespace
        while b - a > HARD_MAX:
            cut = text.rfind(" ", a, a + TARGET)
            cut = cut if cut > a else a + TARGET
            out.append((a, cut)); a = cut
        out.append((a, b))
    return out


def chunk_page(text, blocks):
    units = []
    for s, e in blocks:
        units += split_long(text, s, e) if e - s > HARD_MAX else [(s, e)]
    chunks, cur = [], None
    for s, e in units:
        if cur and e - cur[0] <= TARGET:
            cur = (cur[0], e)
        else:
            if cur: chunks.append(cur)
            cur = (s, e)
    if cur: chunks.append(cur)
    # trim surrounding whitespace so offsets point at text, not separators
    out = []
    for s, e in chunks:
        while s < e and text[s].isspace(): s += 1
        while e > s and text[e - 1].isspace(): e -= 1
        if e > s: out.append((s, e))
    return out


# ───────────────────────── one file ─────────────────────────

def parse_file(path, docId, docVersion):
    doc = fitz.open(path)
    if doc.page_count == 0:
        raise ValueError("no pages could be read (file truncated or corrupt)")
    texts, pages, chunks, words = [], [], [], []
    base = 0
    img_dir = os.path.join(PAGES, docId, docVersion)
    os.makedirs(img_dir, exist_ok=True)
    for pno, page in enumerate(doc, 1):
        t, chars, blocks = page_text(page)
        src = text_source(page, t)
        img = os.path.join(img_dir, f"p{pno}.png")
        page.get_pixmap(dpi=RENDER_DPI).save(img)
        pages.append(dict(page=pno, charStart=base, charEnd=base + len(t),
                          imagePath=os.path.relpath(img, ROOT), width=page.rect.width,
                          height=page.rect.height, textSource=src))
        box_at = {o: bb for o, bb in chars}
        for n, (s, e) in enumerate(chunk_page(t, blocks), 1):
            bbs = [box_at[o] for o in range(s, e) if o in box_at]
            bbox = [round(min(b[0] for b in bbs), 2), round(min(b[1] for b in bbs), 2),
                    round(max(b[2] for b in bbs), 2), round(max(b[3] for b in bbs), 2)] if bbs else None
            chunks.append(dict(id=f"{docId}@{docVersion}#p{pno}.c{n}", page=pno,
                               charStart=base + s, charEnd=base + e, text=t[s:e], bbox=bbox))
        for i, (w, s, e, bb) in enumerate(words_from(t, chars)):
            words.append((pno, i, w, base + s, base + e) + tuple(round(x, 2) for x in bb))
        texts.append(t)
        base += len(t) + len(PAGE_SEP)
    return PAGE_SEP.join(texts), pages, chunks, words, doc.page_count


# ───────────────────────── batch ─────────────────────────
#
# Full (default): delete the index and parse every file. Use after any parser change.
# Incremental (--incremental): keep the index, parse only files whose bytes are not in it yet, drop documents whose
# files are gone, and refresh metadata in place. A document's text, offsets, chunks and word boxes come from its own
# file alone, so a document parsed incrementally is identical to one parsed in a full rebuild
# (test/incremental.test.ts checks this row for row). All changes are one transaction: a reader sees the library
# before or after, never halfway. The index is in WAL mode so readers carry on while it is written.

META_COLS = ["title", "product", "productCode", "applicationNumber", "market", "docType", "section",
             "sequence", "submissionDate", "approvalStatus", "status", "ectdOperation", "leafId",
             "modifiesLeafId", "protocolNo", "studyNo"]


def collect():
    """Registered metadata by path, and every library PDF grouped by content hash (paths sorted)."""
    mf = os.path.join(CORPUS, "manifest.json")
    manifest = json.load(open(mf))["files"] if os.path.exists(mf) else []
    uploads = os.path.join(CORPUS, "uploads", "uploads.json")  # files added through the UI
    if os.path.exists(uploads):
        manifest += json.load(open(uploads))["files"]
    by_path = {m["path"]: m for m in manifest}
    pdfs = sorted(os.path.relpath(os.path.join(d, f), CORPUS)
                  for d, _, fs in os.walk(CORPUS) for f in fs if f.lower().endswith(".pdf")
                  and os.path.relpath(d, CORPUS).split(os.sep)[0] not in SKIP)
    groups = {}  # hash -> [paths]
    for rel in pdfs:
        groups.setdefault(sha256(os.path.join(CORPUS, rel)), []).append(rel)
    return by_path, pdfs, groups


def meta_for(h, paths, by_path, warnings):
    metas = [by_path.get(p) for p in paths]
    if len({(m["docId"], m["docVersion"]) for m in metas if m}) > 1:
        warnings.append(f"same bytes, different metadata: {paths}")
    m = next((x for x in metas if x), None)
    if not m:
        return dict(docId="UNREG-" + h[:10], docVersion="1.0", docType="unknown", title=os.path.basename(paths[0]))
    return {**m, "docVersion": m.get("docVersion") or "1.0"}  # a registry entry without a version is version 1.0


def meta_row(m, paths):
    return [m.get(c) for c in META_COLS] + [json.dumps(m.get("referencesSequences") or []), json.dumps(paths)]


def insert_doc(con, h, paths, m):
    """Parse one file and insert it. Returns the (docId, docVersion) inserted, or None if it failed."""
    docId, ver = m["docId"], m["docVersion"]
    taken = con.execute("SELECT contentHash FROM documents WHERE docId=? AND docVersion=?", (docId, ver)).fetchone()
    try:  # one job per file; nothing here may take the batch down
        if taken:
            raise ValueError(f"{docId} v{ver} is already in the library with different content")
        text, pages, chunks, words, n = parse_file(os.path.join(CORPUS, paths[0]), docId, ver)
    except Exception as e:
        for p in paths:
            con.execute("INSERT OR REPLACE INTO parse_failures VALUES (?,?,?,?)",
                        (p, h, docId, f"{type(e).__name__}: {e}"))
        return None
    ocr_pages = [p["page"] for p in pages if p["textSource"] == "ocr"]
    con.execute(
        f"INSERT INTO documents (docId, docVersion, contentHash, {', '.join(META_COLS)}, referencesSequences, paths, "
        f"pageCount, ocr, ocrPages, parseStatus) VALUES ({', '.join('?' * (len(META_COLS) + 8))}, 'ok')",
        [docId, ver, h] + meta_row(m, paths) + [n, int(bool(ocr_pages)), json.dumps(ocr_pages)])
    con.execute("INSERT INTO doc_text VALUES (?,?,?)", (docId, ver, text))
    con.executemany("INSERT INTO pages VALUES (?,?,?,?,?,?,?,?,?)",
                    [(docId, ver, p["page"], p["charStart"], p["charEnd"], p["imagePath"], p["width"],
                      p["height"], p["textSource"]) for p in pages])
    con.executemany("INSERT INTO chunks VALUES (?,?,?,?,?,?,?,?)",
                    [(c["id"], docId, ver, c["page"], c["charStart"], c["charEnd"], c["text"],
                      json.dumps(c["bbox"])) for c in chunks])
    con.executemany("INSERT INTO words VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                    [(docId, ver) + w for w in words])
    con.execute("INSERT INTO chunks_fts (rowid, text) SELECT rowid, text FROM chunks WHERE docId=? AND docVersion=?",
                (docId, ver))
    return docId, ver


def delete_doc(con, docId, ver):
    # chunks_fts is an external-content index: remove its entries (with their text) before the chunks go.
    con.execute("INSERT INTO chunks_fts (chunks_fts, rowid, text) SELECT 'delete', rowid, text FROM chunks "
                "WHERE docId=? AND docVersion=?", (docId, ver))
    for t in ("chunks", "words", "pages", "doc_text", "documents"):
        con.execute(f"DELETE FROM {t} WHERE docId=? AND docVersion=?", (docId, ver))


def load_backbones(con):
    con.execute("DELETE FROM ectd_leaves")
    for d, _, fs in os.walk(os.path.join(CORPUS, "submissions")):
        if "backbone.json" in fs:
            bb = json.load(open(os.path.join(d, "backbone.json")))
            con.executemany("INSERT INTO ectd_leaves VALUES (?,?,?,?,?,?,?,?)",
                            [(bb["application"], bb["sequence"], l["leafId"], l["operation"], l["modifiedLeafId"],
                              l["section"], l["title"], l["href"]) for l in bb["leaves"]])


def check(con, docs=None):
    """Invariants. If any fail, citation locations cannot be trusted. docs=None checks every document."""
    bad = []
    rows = con.execute("SELECT c.id, c.docId, c.docVersion, c.charStart, c.charEnd, c.text, c.page FROM chunks c").fetchall()
    for cid, d, v, s, e, t, pg in rows:
        if docs is not None and (d, v) not in docs:
            continue
        full = con.execute("SELECT text FROM doc_text WHERE docId=? AND docVersion=?", (d, v)).fetchone()[0]
        ps, pe = con.execute("SELECT charStart, charEnd FROM pages WHERE docId=? AND docVersion=? AND page=?",
                             (d, v, pg)).fetchone()
        if full[s:e] != t: bad.append(f"{cid}: text != doc_text[charStart:charEnd]")
        if not (ps <= s and e <= pe): bad.append(f"{cid}: crosses page boundary")
    return bad


def full(by_path, groups, warnings):
    for suffix in ("", "-wal", "-shm"):
        if os.path.exists(DB + suffix):
            os.remove(DB + suffix)
    con = sqlite3.connect(DB)
    con.execute("PRAGMA journal_mode=WAL")
    con.executescript(open(os.path.join(ROOT, "schema", "index.sql")).read())
    added = [insert_doc(con, h, paths, meta_for(h, paths, by_path, warnings)) for h, paths in groups.items()]
    load_backbones(con)
    con.commit()
    return con, sum(1 for a in added if a), sum(1 for a in added if not a), 0, 0, check(con)


def incremental(by_path, groups, warnings):
    con = sqlite3.connect(DB)
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("BEGIN")
    stored = {h: (d, v) for h, d, v in con.execute("SELECT contentHash, docId, docVersion FROM documents")}
    removed = updated = 0
    for h, (d, v) in stored.items():  # files no longer in the library
        if h not in groups:
            delete_doc(con, d, v); removed += 1
    con.execute(f"DELETE FROM parse_failures WHERE contentHash NOT IN ({', '.join('?' * len(groups))})", list(groups))
    added, failed = [], 0
    for h, paths in groups.items():
        m = meta_for(h, paths, by_path, warnings)
        if h in stored and stored[h] == (m["docId"], m["docVersion"]):
            # Same bytes, same identity: refresh metadata and paths in place (no parse).
            cur = con.execute(f"SELECT {', '.join(META_COLS)}, referencesSequences, paths FROM documents "
                              "WHERE contentHash=?", (h,)).fetchone()
            new = meta_row(m, paths)
            if list(cur) != new:
                con.execute(f"UPDATE documents SET {', '.join(c + '=?' for c in META_COLS)}, referencesSequences=?, "
                            "paths=? WHERE contentHash=?", new + [h])
                updated += 1
            continue
        if h in stored:  # its document id changed: the chunk ids carry it, so parse again
            delete_doc(con, *stored[h]); removed += 1
        con.execute("DELETE FROM parse_failures WHERE contentHash=?", (h,))
        a = insert_doc(con, h, paths, m)
        if a: added.append(a)
        else: failed += 1
    load_backbones(con)
    con.commit()
    return con, len(added), failed, removed, updated, check(con, set(added))


def main():
    by_path, pdfs, groups = collect()
    os.makedirs(os.path.dirname(DB), exist_ok=True)
    warnings = []
    mode = "incremental" if "--incremental" in sys.argv and os.path.exists(DB) else "full"
    con, ok, failed, removed, updated, bad = (incremental if mode == "incremental" else full)(by_path, groups, warnings)
    stats = con.execute("SELECT COUNT(*), SUM(pageCount), SUM(ocr) FROM documents").fetchone()
    nchunks = con.execute("SELECT COUNT(*) FROM chunks").fetchone()[0]
    nwords = con.execute("SELECT COUNT(*) FROM words").fetchone()[0]
    print(f"mode: {mode}  files: {len(pdfs)}  unique: {len(groups)}  parsed: {ok}  failed: {failed}"
          + (f"  removed: {removed}  metadata updated: {updated}" if mode == "incremental" else ""))
    print(f"documents: {stats[0]}  pages: {stats[1]}  chunks: {nchunks}  words: {nwords}  ocr docs: {stats[2]}")
    for w in warnings: print("WARN", w)
    for r in con.execute("SELECT path, error FROM parse_failures"): print("FAILED", *r)
    print("invariants:", "OK" if not bad else f"{len(bad)} violations")
    for b in bad[:10]: print("  ", b)
    con.close()
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
