"""Compile outside answer keys for the real-data reviews into corpus/real/answer-key.json.

Every value here comes from a source other than the documents the reviews read and other than our own runs:
  - DailyMed SPL XML (US inactive ingredients, US storage text)           corpus/real/dailymed/
  - EU SmPC sections 6.1, 6.3, 6.4 from the full product information      corpus/real/epar-src/*-pi.pdf
  - openFDA CRL records (addressee of each letter, approved or not)       corpus/real/fda/openfda-crl-all.json
  - FDA postmarketing requirements and commitments database               corpus/real/pmr/
  - arca.inc CRL quality topic flags (keyword matched by arca)            corpus/real/arca-data/

Run: .venv/bin/python -I scripts/compile_real_keys.py
"""
import csv, json, pathlib, re
import xml.etree.ElementTree as ET
import fitz

ROOT = pathlib.Path(__file__).resolve().parent.parent
REAL = ROOT / "corpus" / "real"
NS = {"v": "urn:hl7-org:v3"}

# The 10 FDA medicines: application -> productCode used in the library.
FDA = {"205394": "RIZAFILM", "206968": "ACETAMINOPHEN-206968", "212782": "BORTEZOMIB", "213593": "KONVOMEP",
       "214697": "NEFFY", "215092": "OMLONTI", "215151": "VOQUEZNA", "215212": "MEROPENEM-215212",
       "215721": "ZOLPIDEM-215721", "216962": "VYALEV"}
# DailyMed record lists only 3 of the inactive ingredients its own label names (215092 Omlonti: HCl, NaOH, water),
# so it cannot serve as an excipient key.
INCOMPLETE_SPL = {"215092"}
EU = ["ayvakyt", "blenrep", "camzyos", "kerendia", "lorviqua", "lynozyfic", "qinlock", "rybelsus", "scemblix",
      "steqeyma", "tukysa", "vafseo", "verquvo", "wakix",
      # added for the 40-section CMC review (2 Dec 2026)
      "rinvoq", "skyrizi", "evrysdi", "wegovy", "mounjaro", "jyseleca", "lumykras", "tepmetko", "livtencity",
      "cibinqo", "kaftrio", "leqvio", "beyfortus", "bimzelx", "calquence", "retsevmo"]


def squash(s):
    return " ".join(s.split())


# ---------- US: DailyMed ----------
def dailymed(app):
    f = REAL / "dailymed" / f"NDA{app}.spl.xml"
    root = ET.parse(f).getroot()
    names = []
    for e in root.iter():
        for ing in e.findall("v:ingredient", NS):
            n = ing.find("v:ingredientSubstance/v:name", NS)
            if ing.get("classCode") == "IACT" and n is not None and squash(n.text) not in names:
                names.append(squash(n.text))
    storage = []
    for sec in root.iter("{urn:hl7-org:v3}section"):
        c = sec.find("v:code", NS)
        if c is not None and c.get("code") in ("34069-5", "44425-7"):
            storage.append(squash(" ".join(sec.itertext())))
    return names, " ".join(storage)[:3000]


# ---------- EU: SmPC ----------
HEADER = re.compile(r"(?i)^(tablet|capsule|film|coat|coating|core|shell|printing|ink|solvent|powder|vial|pre-?filled|pen|"
                    r"cartridge|concentrate|solution|oral|granules|sachet|body|cap|for|all strengths|each|the|\d+\s*mg)\b")


def section(text, start, end):
    m = re.search(r"\n\s*" + re.escape(start) + r"\s*\n?\s*[A-Z][^\n]*\n(.*?)\n\s*" + re.escape(end) + r"\s", text, re.S)
    return m.group(1) if m else ""


def smpc(name):
    t = "".join(p.get_text() for p in fitz.open(REAL / "epar-src" / f"{name}-pi.pdf"))
    brand = name.lower()
    exc = []
    # Anchor on the heading text: a stray line starting "6.1" elsewhere (Wegovy) otherwise swallows the document.
    m61 = re.search(r"\n\s*6\.1\.?\s*\n?\s*List of excipients[^\n]*\n(.*?)\n\s*6\.2\.?\s", t, re.S)
    for line in (m61.group(1) if m61 else "").split("\n"):
        line = squash(re.sub(r"\([^)]*\b(only|mg)\b[^)]*\)", "", line))  # "(Verquvo 5 mg only)"
        if not line or line.endswith(":") or brand in line.lower() or HEADER.match(line) or re.fullmatch(r"\d+", line):
            continue
        line = re.sub(r"\s*\((E ?\d+[a-z]?|E\d+[a-z]?)\)", "", line).strip(" .;,")
        if line and line not in exc:
            exc.append(line)
    s63 = squash(section(t, "6.3", "6.4"))
    s64 = squash(section(t, "6.4", "6.5"))
    # Shelf life of the product as packaged: stop before in-use / reconstituted / diluted text.
    head = re.split(r"(?i)reconstitut|dilut|after first opening|in-use|after opening|once opened", s63)[0]
    months = sorted({int(n) * (12 if u.lower().startswith("y") else 1)
                     for n, u in re.findall(r"(\d+)\s*(years?|months?)", head, re.I)})
    return exc, months, s63[:600], s64[:600]


def temps(text):
    """Upper storage temperature limits in °C named in a storage statement (8 for refrigerated, 25 for room)."""
    found = {int(x) for x in re.findall(r"(?:to|and|-|–)\s*(\d+)\s*[º°]?\s*C", text)}
    found |= {int(x) for x in re.findall(r"(?i)(?:below|above|up to|at or below|exceed)\s*(\d+)\s*[º°]\s*C", text)}
    if re.search(r"(?i)does not require any special (temperature|storage)", text):
        found.add(0)  # 0 = no special temperature condition
    return sorted(found)


# ---------- letters ----------
def letters():
    crl = json.loads((REAL / "fda" / "openfda-crl-all.json").read_text())
    crl = crl.get("results", crl)
    by_app = {}
    for r in crl:
        m = re.search(r"(NDA|BLA)\s*0*(\d{6})", r.get("file_name", "") + " " + json.dumps(r.get("application_number", "")))
        if not m:
            continue
        a = by_app.setdefault(m.group(2), {"type": m.group(1), "letters": [], "approved": False})
        a["letters"].append({"date": r.get("letter_date"), "addressee": r.get("company_rep"), "company": r.get("company_name"),
                             "file": r.get("file_name")})
        a["approved"] = a["approved"] or r.get("approval_status") == "Approved"
    pmr = {}
    rows = list(csv.reader(open(REAL / "pmr" / "unzipped" / "pmc" / "pmrpmc_commitments.txt", encoding="latin-1"), delimiter="~"))
    for r in rows[1:]:
        app = r[3].split(".")[0].zfill(6)
        pmr.setdefault(app, []).append({"kind": r[10], "type": r[11], "number": r[13], "description": squash(r[14])[:400],
                                        "status": r[15], "due": r[17].split(" ")[0]})
    topics = {}
    with open(REAL / "arca-data" / "crl-quality-topics.csv") as f:
        for r in csv.DictReader(f):
            app = r["application"].split()[-1]
            topics.setdefault(app, []).append({"date": r["letter_date"], "readable": r["quality_section_readable"] == "1",
                                               "topics": [k for k in ("stability", "specifications", "methods", "substance",
                                                          "container", "process", "sterility", "impurities") if r.get(k) == "1"]})
    return by_app, pmr, topics


def main():
    products = {}
    for app, code in FDA.items():
        names, storage = dailymed(app)
        if app in INCOMPLETE_SPL:
            names = []
        products[code] = {"market": "United States", "application": f"NDA {app}", "source": f"DailyMed SPL NDA{app}",
                          "excipients": names, "shelfLifeMonths": [], "storageText": storage[:600], "storageMaxC": temps(storage)}
    for n in EU:
        exc, months, s63, s64 = smpc(n)
        products[n.upper()] = {"market": "European Union", "source": f"EU SmPC {n}-pi.pdf sections 6.1, 6.3, 6.4",
                               "excipients": exc, "shelfLifeMonths": months, "shelfLifeText": s63, "storageText": s64,
                               "storageMaxC": temps(s64)}
    by_app, pmr, topics = letters()
    apps = set(by_app) | set(FDA)
    lets = {}
    for app in sorted(apps):
        if app not in by_app:
            continue
        a = by_app[app]
        t = topics.get(app)
        lets[app] = {"approvedLater": a["approved"], "addressees": sorted({l["addressee"] for l in a["letters"] if l["addressee"]}),
                     "letters": a["letters"], "pmr": pmr.get(app, []),
                     "arca": t}
    out = {"note": "Outside answer keys. Built by scripts/compile_real_keys.py from DailyMed, EU SmPCs, openFDA, the FDA "
                   "PMR/PMC database and arca.inc topic flags. Never from our own runs.",
           "products": products, "letters": lets}
    (REAL / "answer-key.json").write_text(json.dumps(out, indent=1, ensure_ascii=False))
    for k, v in products.items():
        print(f"{k:22} exc {len(v['excipients']):2}  shelf {v['shelfLifeMonths']}  storage<= {v['storageMaxC']}")
    print(len(lets), "applications with letter keys;", sum(1 for v in lets.values() if v["pmr"]), "with PMR/PMC;",
          sum(1 for v in lets.values() if v["arca"]), "with arca topics")


main()
