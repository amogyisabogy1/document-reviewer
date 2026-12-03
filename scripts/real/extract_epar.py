"""Cut the parts the CMC and stability reviews read out of an EMA EPAR and its product information:
  <name>-quality.pdf        the "2.x Quality aspects" section of the public assessment report, from its heading to
                            the page where "Non-clinical aspects" starts (the same rule as the first 14 extracts)
  <name>-pi-excipients.pdf  the SmPC page(s) holding section 6.1 "List of excipients", up to 6.2
Reads corpus/real/epar-src/<name>-epar.pdf and -pi.pdf, writes corpus/real/epar/.

Usage: .venv/bin/python -I scripts/real/extract_epar.py name [name ...]
"""
import os, re, sys
import fitz

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "corpus", "real")
QUALITY = re.compile(r"(?mi)^\s*2\.\d+\.?\s+Quality aspects\s*$")
NONCLIN = re.compile(r"(?mi)^\s*2\.\d+\.?\s+Non[- ]?clinical aspects\s*$")
EXC = re.compile(r"(?mi)^\s*6\.1\.?\s+List of excipients")
INCOMPAT = re.compile(r"(?mi)^\s*6\.2\.?\s+Incompatibilit")
TOC = re.compile(r"\.{6,}")  # table of contents lines have dot leaders


def first(pages, rx, start=0):
    for i in range(start, len(pages)):
        t = pages[i]
        m = rx.search(t)
        # skip a table of contents: the heading line followed by dot leaders
        if m and not TOC.search(t[m.start():m.end() + 80]):
            return i
    return None


def cut(src, a, b, dest):
    d = fitz.open()
    d.insert_pdf(src, from_page=a, to_page=b)
    d.save(dest, garbage=3, deflate=True)


def main(name):
    epar = fitz.open(os.path.join(ROOT, "epar-src", f"{name}-epar.pdf"))
    pi = fitz.open(os.path.join(ROOT, "epar-src", f"{name}-pi.pdf"))
    ep = [p.get_text() for p in epar]
    a = first(ep, QUALITY)
    b = first(ep, NONCLIN, (a or 0) + 1)
    pp = [p.get_text() for p in pi]
    c = first(pp, EXC)
    d = first(pp, INCOMPAT, c or 0)
    if a is None or b is None or c is None or d is None:
        print(f"{name}: SKIPPED (quality {a}-{b}, excipients {c}-{d})")
        return
    out = os.path.join(ROOT, "epar")
    cut(epar, a, b, os.path.join(out, f"{name}-quality.pdf"))
    cut(pi, c, d, os.path.join(out, f"{name}-pi-excipients.pdf"))
    print(f"{name}: quality pages {a + 1}-{b + 1} of {len(ep)}, excipients pages {c + 1}-{d + 1} of {len(pp)}")


for n in sys.argv[1:]:
    main(n)
