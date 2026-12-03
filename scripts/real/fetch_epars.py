"""Download EMA EPARs (public assessment report + product information), politely: one at a time, with pauses,
backing off when EMA answers 429. Files go to corpus/real/epar-src/<name>-epar.pdf and <name>-pi.pdf.

Usage: .venv/bin/python -I scripts/real/fetch_epars.py name [name ...]
"""
import os, sys, time, urllib.request, urllib.error

OUT = os.path.join(os.path.dirname(__file__), "..", "..", "corpus", "real", "epar-src")
URLS = {"epar": "https://www.ema.europa.eu/en/documents/assessment-report/{n}-epar-public-assessment-report_en.pdf",
        "pi": "https://www.ema.europa.eu/en/documents/product-information/{n}-epar-product-information_en.pdf"}


def get(url, dest):
    for attempt in range(8):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (document review research)"})
            with urllib.request.urlopen(req, timeout=120) as r:
                data = r.read()
            if not data.startswith(b"%PDF"):
                return "not a PDF"
            open(dest, "wb").write(data)
            return f"{len(data) // 1024} KB"
        except urllib.error.HTTPError as e:
            if e.code == 429:
                time.sleep(20 * (attempt + 1))
                continue
            return f"HTTP {e.code}"
        except Exception as e:  # network hiccup
            time.sleep(10)
            last = str(e)
    return "gave up (rate limited)"


os.makedirs(OUT, exist_ok=True)
for n in sys.argv[1:]:
    for kind, url in URLS.items():
        dest = os.path.join(OUT, f"{n}-{kind}.pdf")
        if os.path.exists(dest):
            print(n, kind, "already here", flush=True)
            continue
        print(n, kind, get(url.format(n=n), dest), flush=True)
        time.sleep(6)
