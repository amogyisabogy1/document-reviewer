"""Generate corpus/ (PDFs, manifest.json, eCTD backbones) and corpus/ground_truth.json.

Usage: .venv/bin/python scripts/gen_corpus.py
Deterministic: re-running produces byte-identical PDFs (reportlab invariant mode).
"""
import json
import os
import shutil
import sys
from datetime import date

import fitz  # PyMuPDF — used only to make the scanned/OCR letter
from reportlab import rl_config
rl_config.invariant = 1  # stable bytes -> stable content hashes
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import LETTER, A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import inch
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (KeepTogether, Paragraph, SimpleDocTemplate, Spacer,
                                Table, TableStyle)

sys.path.insert(0, os.path.dirname(__file__))
from corpus_data import *  # noqa

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
CORPUS = os.path.join(ROOT, "fixtures", "corpus")  # synthetic test library; never the app's corpus/
FONTS = "/System/Library/Fonts/Supplemental/"

pdfmetrics.registerFont(TTFont("Serif", FONTS + "Times New Roman.ttf"))
pdfmetrics.registerFont(TTFont("Serif-Bold", FONTS + "Times New Roman Bold.ttf"))
pdfmetrics.registerFont(TTFont("Sans", FONTS + "Arial.ttf"))
pdfmetrics.registerFont(TTFont("Sans-Bold", FONTS + "Arial Bold.ttf"))

S = dict(
    body=ParagraphStyle("body", fontName="Serif", fontSize=10.5, leading=14, spaceAfter=7),
    small=ParagraphStyle("small", fontName="Serif", fontSize=9, leading=11.5),
    cell=ParagraphStyle("cell", fontName="Serif", fontSize=9, leading=11),
    cellb=ParagraphStyle("cellb", fontName="Serif-Bold", fontSize=9, leading=11),
    h1=ParagraphStyle("h1", fontName="Sans-Bold", fontSize=14, leading=18, spaceAfter=8, spaceBefore=4),
    h2=ParagraphStyle("h2", fontName="Sans-Bold", fontSize=11.5, leading=15, spaceAfter=5, spaceBefore=9),
    h3=ParagraphStyle("h3", fontName="Sans-Bold", fontSize=10.5, leading=13, spaceAfter=3, spaceBefore=6),
    lh=ParagraphStyle("lh", fontName="Sans-Bold", fontSize=10, leading=13, alignment=TA_CENTER),
    lhs=ParagraphStyle("lhs", fontName="Sans", fontSize=8.5, leading=11, alignment=TA_CENTER),
)

GUIDANCE_TITLES = {
    "ICH Q8(R2)": "ICH Q8(R2) Pharmaceutical Development",
    "ICH Q6A": "ICH Q6A Specifications: Test Procedures and Acceptance Criteria for New Drug Substances and New Drug Products: Chemical Substances",
    "ICH Q3C(R8)": "ICH Q3C(R8) Impurities: Guideline for Residual Solvents",
    "ICH Q3D(R2)": "ICH Q3D(R2) Guideline for Elemental Impurities",
    "ICH Q1A(R2)": "ICH Q1A(R2) Stability Testing of New Drug Substances and Products",
    "USP <467>": "USP General Chapter <467> Residual Solvents",
    "USP <51>": "USP General Chapter <51> Antimicrobial Effectiveness Testing",
    "EMA/410/01 rev.3": "EMA/410/01 rev.3 Note for Guidance on Minimising the Risk of Transmitting Animal Spongiform Encephalopathy Agents via Human and Veterinary Medicinal Products",
}

MANIFEST = []
BACKBONES = {}  # (app, seq) -> list of leaves


def P(text, style="body"):
    return Paragraph(text, S[style])


def esc(t):
    return t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def fmt_date(iso, style="us"):
    d = date.fromisoformat(iso)
    if style == "eu":
        return f"{d.day} {d.strftime('%B')} {d.year}"
    return f"{d.strftime('%B')} {d.day}, {d.year}"


def grade_sentence(name, grade):
    return f"The grade specified for {name.lower()} is {grade}" + ("" if grade.endswith(".") else ".")


def app_slug(app):
    return app.lower().replace(" ", "").replace("/", "-")


def table(rows, widths, header=True):
    data = [[Paragraph(esc(c), S["cellb" if (header and i == 0) else "cell"]) for c in r]
            for i, r in enumerate(rows)]
    t = Table(data, colWidths=widths, repeatRows=1 if header else 0)
    t.setStyle(TableStyle([
        ("GRID", (0, 0), (-1, -1), 0.5, colors.grey),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("BACKGROUND", (0, 0), (-1, 0), colors.Color(0.92, 0.92, 0.92) if header else colors.white),
        ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
    ]))
    return t


def build(relpath, story, footer, pagesize=LETTER):
    path = os.path.join(CORPUS, relpath)
    os.makedirs(os.path.dirname(path), exist_ok=True)

    def on_page(c, d):
        c.saveState()
        c.setFont("Sans", 7.5)
        c.setFillColor(colors.grey)
        c.drawString(0.8 * inch, 0.5 * inch, footer)
        c.drawRightString(pagesize[0] - 0.8 * inch, 0.5 * inch, f"Page {d.page}")
        c.restoreState()

    doc = SimpleDocTemplate(path, pagesize=pagesize, leftMargin=0.9 * inch, rightMargin=0.9 * inch,
                            topMargin=0.8 * inch, bottomMargin=0.85 * inch, title=footer, author=COMPANY)
    doc.build(story, onFirstPage=on_page, onLaterPages=on_page)
    return relpath


def meta(**kw):
    base = dict(docId=None, docVersion="1.0", title=None, product=None, productCode=None,
                applicationNumber=None, market=None, docType=None, section=None, sequence=None,
                submissionDate=None, approvalStatus=None, status=None, ectdOperation=None,
                leafId=None, modifiesLeafId=None, protocolNo=None, studyNo=None,
                referencesSequences=[], path=None)
    base.update(kw)
    MANIFEST.append(base)
    return base


def leaf(app, seq, **kw):
    BACKBONES.setdefault((app, seq), []).append(kw)


def ectd_header(product, app, market, seq, section, docId, version, date_):
    p = PRODUCTS[product]
    rows = [["Applicant", COMPANY], ["Product", p["name"]], ["Application", f"{app} ({market})"],
            ["eCTD sequence", seq], ["Section", section], ["Document ID", f"{docId}, version {version}"],
            ["Date", date_]]
    return table(rows, [1.5 * inch, 5.1 * inch], header=False)


# ─────────────────────────── 3.2.P.4 filings ───────────────────────────

def gen_p4(f):
    prod = PRODUCTS[f["product"]]
    app = prod["apps"][f["market"]]
    ex = EXC[f["product"]]
    grade = lambda k: f["overrides"].get(k, ex[k]["grade"])
    s = [ectd_header(f["product"], app, f["market"], f["seq"], "3.2.P.4 Control of Excipients",
                     f["docId"], f["version"], f["date"]), Spacer(1, 12),
         P(f"3.2.P.4 Control of Excipients — {prod['name']}", "h1"),
         P(f"This section identifies the excipients used in {prod['name']}, states the compendial standard and grade "
           f"specified for each, and justifies the choice of grade. Excipient specifications are provided in "
           f"3.2.P.4.1, analytical procedures in 3.2.P.4.2 and validation of non-compendial procedures in 3.2.P.4.3. "
           f"All excipients are tested on receipt against the current edition of the stated monograph, or accepted on "
           f"the supplier certificate of analysis with full testing of at least three lots per year."),
         P("Table 1. Excipients, function and grade", "h3"),
         table([["Excipient", "Function", "Quantity per unit", "Standard / grade"]] +
               [[ex[k]["name"], ex[k]["fn"], ex[k]["amt"], grade(k)] for k in f["keys"]],
               [1.7 * inch, 1.3 * inch, 1.0 * inch, 2.6 * inch]),
         P("3.2.P.4.4 Justification of Specifications", "h2"),
         P("For each excipient, the grade below was selected on the basis of the pharmaceutical development work "
           "described in 3.2.P.2. Where a grade is stated as compendial only, no requirement beyond the monograph applies.")]
    for i, k in enumerate(f["keys"], 1):
        e = ex[k]
        s.append(KeepTogether([
            P(f"3.2.P.4.4.{i} {e['name']}", "h3"),
            P(f"{esc(grade_sentence(e['name'], grade(k)))} {esc(e['just'])} "
              f"Guidance cited: {esc('; '.join(e['guid']))}.")]))
    s.append(P("3.2.P.4.5 Excipients of Human or Animal Origin", "h2"))
    animal = [ex[k]["name"] for k in f["keys"] if k in ("lac", "mgs")]
    s.append(P("The only excipient of animal origin is lactose monohydrate (bovine milk). Magnesium stearate is "
               "addressed in Table 1." if "lac" in f["keys"] else
               "No excipients of human origin are used. Animal-origin risk is addressed for: "
               + (", ".join(animal) if animal else "none") + "."))
    s.append(P("3.2.P.4.6 Novel Excipients", "h2"))
    s.append(P("No novel excipients are used in this drug product."))
    s.append(P("References", "h2"))
    refs = sorted({g for k in f["keys"] for g in ex[k]["guid"]})
    for r in refs:
        s.append(P("• " + esc(GUIDANCE_TITLES.get(r, r)), "small"))
    rel = f"submissions/{app_slug(app)}/{f['seq']}/m3/32p4-contr-excip/{f['docId']}.pdf"
    build(rel, s, f"{COMPANY} — {f['docId']} v{f['version']} — 3.2.P.4 — Confidential",
          A4 if f["market"] == EU else LETTER)
    meta(docId=f["docId"], docVersion=f["version"], title=f"3.2.P.4 Control of Excipients, {prod['name']}",
         product=prod["name"], productCode=f["product"], applicationNumber=app, market=f["market"],
         docType="ectd-module-3", section="3.2.P.4", sequence=f["seq"], submissionDate=f["date"],
         approvalStatus=f["approval"], status=f["status"], ectdOperation=f["op"], leafId=f["leaf"],
         modifiesLeafId=f["modifies"], path=rel)
    leaf(app, f["seq"], leafId=f["leaf"], operation=f["op"], modifiedLeafId=f["modifies"],
         section="3.2.P.4", title="Control of Excipients", href=os.path.basename(rel))


# ─────────────────────────── 3.2.P.4.1 specifications ───────────────────────────

def gen_spec(sp):
    prod = PRODUCTS[sp["product"]]
    app = prod["apps"][sp["market"]]
    ex = EXC[sp["product"]]
    title = ("Addendum to 3.2.P.4.1 Specifications — Excipients" if sp.get("addendum")
             else "3.2.P.4.1 Specifications — Excipients")
    s = [ectd_header(sp["product"], app, sp["market"], sp["seq"], "3.2.P.4.1 Specifications (Excipients)",
                     sp["docId"], sp["version"], sp["date"]), Spacer(1, 12),
         P(f"{title} — {prod['name']}", "h1")]
    if sp.get("addendum"):
        s.append(P(f"This addendum is appended to the excipient specification (leaf {sp['modifies']}). It adds the "
                   f"requirement below; all other requirements of the specification are unchanged."))
    else:
        s.append(P(f"This specification states the standard and grade required for each excipient used in "
                   f"{prod['name']} supplied to the {sp['market']} market. Material not meeting the stated grade "
                   f"must not be released for manufacturing."))
    if sp.get("change"):
        s.append(P("Change from previous version", "h3"))
        s.append(P(esc(sp["change"])))
    s.append(P("Table 1. Excipient specifications", "h3"))
    rows = [["Excipient", "Standard / grade", "Receipt testing"]]
    for k, g in sp["grades"].items():
        test = ("Identification by IR; DEG/EG limit test on every lot" if k in ("gly", "pg") else
                "Peroxide value on every lot; full monograph on 3 lots per year" if k == "ps80" else
                "Supplier CoA; GC fingerprint on every lot" if k == "flv" else
                "Identification by IR; full monograph on 3 lots per year")
        rows.append([ex[k]["name"], g, test])
    s.append(table(rows, [1.9 * inch, 2.9 * inch, 1.8 * inch]))
    s.append(Spacer(1, 10))
    s.append(P("Approved by: Quality Control, Raw Materials; Regulatory Affairs CMC.", "small"))
    rel = f"submissions/{app_slug(app)}/{sp['seq']}/m3/32p41-spec-excip/{sp['docId']}.pdf"
    build(rel, s, f"{COMPANY} — {sp['docId']} v{sp['version']} — 3.2.P.4.1 — Confidential",
          A4 if sp["market"] == EU else LETTER)
    meta(docId=sp["docId"], docVersion=sp["version"], title=f"{title}, {prod['name']}", product=prod["name"],
         productCode=sp["product"], applicationNumber=app, market=sp["market"], docType="spec",
         section="3.2.P.4.1", sequence=sp["seq"], submissionDate=sp["date"], approvalStatus=sp["approval"],
         status=sp["status"], ectdOperation=sp["op"], leafId=sp["leaf"], modifiesLeafId=sp["modifies"], path=rel)
    leaf(app, sp["seq"], leafId=sp["leaf"], operation=sp["op"], modifiedLeafId=sp["modifies"],
         section="3.2.P.4.1", title="Specifications (Excipients)", href=os.path.basename(rel))


# ─────────────────────────── correspondence ───────────────────────────

FDA_HEAD = ["DEPARTMENT OF HEALTH AND HUMAN SERVICES", "Food and Drug Administration",
            "Center for Drug Evaluation and Research", "Silver Spring, MD 20993"]
EMA_HEAD = ["European Medicines Agency", "Domenico Scarlattilaan 6, 1083 HS Amsterdam, The Netherlands"]
HC_HEAD = ["Health Canada / Santé Canada", "Pharmaceutical Drugs Directorate",
           "Office of Regulatory Affairs, Ottawa, Ontario K1A 0K9"]
AUTH_STAFF = {"FDA": ("Marisol Vance, Ph.D.", "Branch Chief, Office of Pharmaceutical Quality",
                      "LCDR Owen Pratt, Regulatory Project Manager, at (301) 796-4412"),
              "EMA": ("Dr. Henrik Vos", "Head of Quality Office", "the Product Lead, Ms. Ines Duarte"),
              "Health Canada": ("Dr. Marc-André Gagnon", "Director, Bureau of Pharmaceutical Sciences",
                                "the Regulatory Project Manager, Ms. Karen Liu")}


def letterhead(auth):
    lines = {"FDA": FDA_HEAD, "EMA": EMA_HEAD, "Health Canada": HC_HEAD}[auth]
    return [P(lines[0], "lh")] + [P(l, "lhs") for l in lines[1:]] + [Spacer(1, 14)]


def salutation(to):
    if not to:
        return "Dear Sir or Madam:"
    title_name = to.split(",")[0]  # "Dr. Priya Raman"
    parts = title_name.split()
    return f"Dear {parts[0]} {parts[-1]}:"


def gen_letter(L):
    prod = PRODUCTS[L["product"]]
    app = prod["apps"][L["market"]]
    auth = L["authority"]
    staff = AUTH_STAFF[auth]
    ds = "eu" if auth == "EMA" else "us"
    s = letterhead(auth)
    s.append(P(f"{app}", "small"))
    s.append(P(L["kind"].upper(), "h2"))
    s.append(P(fmt_date(L["date"], ds)))
    addr = f"{COMPANY}<br/>{COMPANY_ADDR}"
    if L["to"]:
        addr = f"{COMPANY}<br/>Attention: {esc(L['to'])}<br/>{COMPANY_ADDR}"
    s.append(P(addr))
    s.append(P(salutation(L["to"])))
    if auth == "FDA" and "Complete Response" in L["kind"]:
        s.append(P(f"Please refer to your New Drug Application (NDA) submitted under section 505(b) of the Federal "
                   f"Food, Drug, and Cosmetic Act for {prod['name']}. We have completed our review of this "
                   f"application and have determined that we cannot approve this application in its present form. "
                   f"We have described our reasons for this action below."))
        s.append(P("PRODUCT QUALITY", "h3"))
    elif auth == "FDA":
        s.append(P(f"Please refer to your New Drug Application (NDA) submitted under section 505(b) of the Federal "
                   f"Food, Drug, and Cosmetic Act for {prod['name']}. We are reviewing the Chemistry, Manufacturing, "
                   f"and Controls information in your application and have the following comments and requests."))
    elif auth == "EMA":
        s.append(P(f"The Committee for Medicinal Products for Human Use (CHMP) has considered the application for "
                   f"{prod['name']} ({prod['inn']}). The following points must be addressed by the applicant."))
    else:
        s.append(P(f"This is to inform you that the review of your submission for {prod['name']} "
                   f"({prod['inn']}) has identified the deficiencies listed below."))
    for i, c in enumerate(L["commitments"], 1):
        s.append(P(f"{i}. {esc(c['text'])}"))
    dues = {c["dueText"] for c in L["commitments"]}
    for d in dues:
        if auth == "FDA" and "Complete Response" in L["kind"]:
            s.append(P(f"Within one year after the date of this letter, you are required to resubmit or take one of "
                       f"the other actions available under 21 CFR 314.110. Your resubmission is due {esc(d)}."))
        else:
            s.append(P(f"Your response to the above is requested {esc(d)}. Please submit your response as an "
                       f"amendment to this application."))
    s.append(P(f"If you have any questions, please contact {staff[2]}."))
    s.append(P("Sincerely,<br/><br/><i>{signature on file}</i><br/>" + f"{staff[0]}<br/>{staff[1]}"))
    rel = f"correspondence/{L['product']}/{L['docId']}.pdf"
    build(rel, s, f"{auth} — {app} — {L['kind']} — {L['date']}", A4 if auth == "EMA" else LETTER)
    if L.get("scanned"):
        make_scanned(rel)
    meta(docId=L["docId"], title=f"{L['kind']}, {prod['name']}, {L['date']}", product=prod["name"],
         productCode=L["product"], applicationNumber=app, market=L["market"], docType="ha-letter",
         submissionDate=L["date"], approvalStatus="not-applicable", status="received", path=rel)


def gen_submission(sb):
    prod = PRODUCTS[sb["product"]]
    app = prod["apps"][sb["market"]]
    letter = next(l for l in LETTERS if l["docId"] == sb["responds"])
    ds = "eu" if sb["market"] == EU else "us"
    s = [P(COMPANY, "h2"), P(COMPANY_ADDR, "small"), Spacer(1, 10), P(fmt_date(sb["date"], ds)),
         P({"FDA": "Food and Drug Administration, Center for Drug Evaluation and Research",
            "EMA": "European Medicines Agency", "Health Canada": "Health Canada, Pharmaceutical Drugs Directorate"}
           [letter["authority"]]),
         P(f"<b>Re: {app} — {prod['name']} — eCTD sequence {sb['seq']} — Response to "
           f"{letter['kind']} dated {fmt_date(letter['date'], ds)}</b>"),
         P(salutation(None) if letter["authority"] != "FDA" else "Dear Dr. Vance:"),
         P(f"{COMPANY} submits this response to your {letter['kind'].lower()} dated "
           f"{fmt_date(letter['date'], ds)}. The request is restated below, followed by our response."),
         ]
    for i, c in enumerate(letter["commitments"], 1):
        s.append(P(f"<b>Request {i}:</b> {esc(c['text'])}"))
    s.append(P(f"<b>Response:</b> {esc(sb['body'])}"))
    s.append(P("We trust this information is satisfactory. Please direct any questions to the undersigned."))
    sig = esc(sb["signer"]).replace(", ", "<br/>", 1) if sb["signer"] else "Regulatory Affairs Department"
    s.append(P("Sincerely,<br/><br/><i>{electronic signature}</i><br/>" + sig + f"<br/>{COMPANY}"))
    rel = f"submissions/{app_slug(app)}/{sb['seq']}/m1/{sb['docId']}.pdf"
    build(rel, s, f"{COMPANY} — {app} — sequence {sb['seq']} — cover letter", A4 if sb["market"] == EU else LETTER)
    meta(docId=sb["docId"], title=f"Response to {letter['kind']} ({letter['docId']}), {prod['name']}",
         product=prod["name"], productCode=sb["product"], applicationNumber=app, market=sb["market"],
         docType="submission", section="1.0", sequence=sb["seq"], submissionDate=sb["date"],
         approvalStatus="not-applicable", status="submitted", ectdOperation="new",
         leafId=f"L-{sb['docId']}", path=rel)
    leaf(app, sb["seq"], leafId=f"L-{sb['docId']}", operation="new", modifiedLeafId=None, section="1.0",
         title="Cover letter / response", href=os.path.basename(rel))


def gen_approval(a):
    prod = PRODUCTS[a["product"]]
    to = RAMAN if a["product"] in ("TLV", "NXF") else OKAFOR
    s = letterhead("FDA") + [P(a["app"], "small"), P(a["kind"].upper(), "h2"), P(fmt_date(a["date"])),
                             P(f"{COMPANY}<br/>Attention: {esc(to)}<br/>{COMPANY_ADDR}"), P(salutation(to))]
    seqtxt = " and ".join(a["refs"])
    if a["kind"] == "NDA approval":
        s.append(P(f"Please refer to your New Drug Application (NDA) submitted under section 505(b) of the Federal "
                   f"Food, Drug, and Cosmetic Act for {prod['name']} (eCTD sequence {seqtxt})."))
        s.append(P("We have completed our review of this application, as amended. It is approved, effective on the "
                   "date of this letter, for use as recommended in the enclosed agreed-upon labeling."))
    else:
        s.append(P(f"Please refer to your supplemental new drug application (eCTD sequence {seqtxt}) submitted under "
                   f"section 505(b) of the Federal Food, Drug, and Cosmetic Act for {prod['name']}."))
        s.append(P(f"This Prior Approval supplement provides for {a['what']}. We have completed our review of this "
                   f"supplemental application. It is approved, effective on the date of this letter."))
    if a["stab"]:
        s.append(P("POSTMARKETING COMMITMENTS", "h3"))
        s.append(P(f"We acknowledge your commitment to {STAB_COMMIT[a['product']]}."))
        s.append(P("Submit final reports for this commitment as a Chemistry, Manufacturing, and Controls supplement "
                   "or in the Annual Report, as appropriate."))
    s.append(P(f"If you have any questions, please contact {AUTH_STAFF['FDA'][2]}."))
    s.append(P("Sincerely,<br/><br/><i>{signature on file}</i><br/>Marisol Vance, Ph.D.<br/>"
               "Branch Chief, Office of Pharmaceutical Quality"))
    rel = f"correspondence/{a['product']}/{a['docId']}.pdf"
    build(rel, s, f"FDA — {a['app']} — {a['kind']} — {a['date']}")
    meta(docId=a["docId"], title=f"{a['kind']}, {prod['name']}, {a['date']}", product=prod["name"],
         productCode=a["product"], applicationNumber=a["app"], market=US, docType="approval-letter",
         submissionDate=a["date"], approvalStatus="not-applicable", status="received",
         referencesSequences=a["refs"], path=rel)


# ─────────────────────────── stability ───────────────────────────

def stab_head(rows):
    return table(rows, [1.6 * inch, 5.0 * inch], header=False)


def gen_protocol(p):
    prod = PRODUCTS[p["product"]]
    s = [stab_head([["Protocol number", p["protocolNo"]], ["Study number", p["studyNo"]],
                    ["Product", f"{prod['name']} (product code {p['product']})"], ["Effective date", p["date"]],
                    ["Version", "1.0"]]), Spacer(1, 12),
         P(p["title"], "h1"),
         P("1. Purpose", "h2"),
         P(f"This protocol defines the storage conditions, testing schedule and acceptance criteria for stability "
           f"testing of {prod['name']}, in accordance with ICH Q1A(R2). Data will be evaluated per ICH Q1E."),
         P("2. Batches", "h2"), P(f"Batches: {p['batches']}."),
         P("3. Storage conditions", "h2"),
         table([["Condition", "Setpoint"]] + [list(r) for r in p["storage"]], [2.0 * inch, 4.6 * inch]),
         P("4. Testing schedule", "h2"),
         table([["Condition", "Timepoints"]] + [[k, v] for k, v in p["timepoints"].items()], [2.0 * inch, 4.6 * inch]),
         P("Pull window: ± 7 days for timepoints up to 3 months; ± 14 days for timepoints of 6 months and beyond."),
         P("5. Tests and acceptance criteria", "h2"),
         table([["Test", "Acceptance criterion"]] + [list(r) for r in p["criteria"]], [2.0 * inch, 4.6 * inch]),
         P("6. Bracketing and matrixing", "h2")]
    s.append(P(esc(p["bracketing"] if p["bracketing"] else p["bracketingUse"])))
    s.append(P("7. Out-of-trend and out-of-specification results", "h2"))
    s.append(P("Results outside specification are investigated per SOP QC-112. Results within specification but "
               "outside the 95% prediction interval of the trend are handled as out-of-trend per SOP QC-118."))
    s.append(P("8. Approvals", "h2"))
    s.append(P("Author: Stability Operations. Approved: Quality Assurance; Analytical Development.", "small"))
    rel = f"stability/{p['protocolNo']}/{p['docId']}.pdf"
    build(rel, s, f"{COMPANY} — {p['protocolNo']} — Stability Protocol — Confidential")
    meta(docId=p["docId"], title=p["title"], product=prod["name"], productCode=p["product"], docType="protocol",
         submissionDate=p["date"], status="effective", protocolNo=p["protocolNo"], studyNo=p["studyNo"], path=rel)


def gen_amendment(a):
    prod = PRODUCTS[a["product"]]
    s = [stab_head([["Protocol number", a["protocolNo"]], ["Study number", a["studyNo"]],
                    ["Amendment", str(a["number"])], ["Effective date", a["date"]]]), Spacer(1, 12),
         P(f"Protocol Amendment {a['number']} to {a['protocolNo']} — {prod['name']}", "h1"),
         P("Reason for amendment", "h2"), P(esc(a["reason"])),
         P("Change", "h2"), P(esc(a["change"]))]
    if a.get("replaceTimepoints"):
        k, v = a["replaceTimepoints"]
        s.append(P("Revised testing schedule (replaces section 4 of the protocol for the condition shown)", "h3"))
        s.append(table([["Condition", "Timepoints"], [k, v]], [2.0 * inch, 4.6 * inch]))
    if a.get("addStorage"):
        s.append(P("Added storage condition and testing schedule", "h3"))
        s.append(table([["Condition", "Setpoint", "Timepoints"],
                        [a["addStorage"][0], a["addStorage"][1], a["addTimepoints"][1]]],
                       [1.4 * inch, 2.9 * inch, 2.3 * inch]))
    s.append(P("All other sections of the protocol are unchanged."))
    s.append(P("Approved: Quality Assurance; Analytical Development.", "small"))
    rel = f"stability/{a['protocolNo']}/{a['docId']}.pdf"
    build(rel, s, f"{COMPANY} — {a['protocolNo']} Amendment {a['number']} — Confidential")
    meta(docId=a["docId"], title=f"Protocol Amendment {a['number']} to {a['protocolNo']}", product=prod["name"],
         productCode=a["product"], docType="amendment", submissionDate=a["date"], status="effective",
         protocolNo=a["protocolNo"], studyNo=a["studyNo"], path=rel)


def gen_deviation(d):
    prod = PRODUCTS[d["product"]]
    s = [stab_head([["Deviation number", d["docId"]], ["Date opened", d["date"]], ["Protocol", d["protocolNo"]],
                    ["Study", d["studyNo"]], ["Product", prod["name"]], ["Classification", "Minor"]]),
         Spacer(1, 12), P(f"Deviation Report {d['docId']}: {d['title']}", "h1"),
         P("Description", "h2"), P(esc(d["desc"])),
         P("Impact assessment", "h2"), P(esc(d["impact"])),
         P("Corrective and preventive action", "h2"), P(esc(d["capa"])),
         P("Closed by Quality Assurance.", "small")]
    rel = f"stability/{d['protocolNo']}/{d['docId']}.pdf"
    build(rel, s, f"{COMPANY} — {d['docId']} — Deviation Report — Confidential")
    meta(docId=d["docId"], title=f"Deviation {d['docId']}: {d['title']}", product=prod["name"],
         productCode=d["product"], docType="deviation", submissionDate=d["date"], status="closed",
         protocolNo=d["protocolNo"], studyNo=d["studyNo"], path=rel)


def gen_report(r):
    prod = PRODUCTS[r["product"]]
    s = [stab_head([["Report", r["docId"]], ["Study number", r["studyNo"]], ["Protocol", r["protocolNo"]],
                    ["Product", prod["name"]], ["Date", r["date"]]]), Spacer(1, 12),
         P(r["title"], "h1"), P("1. Summary", "h2"),
         P("All results at 24 months, 25 °C/60% RH, comply with the acceptance criteria. At 6 months, 40 °C/75% RH, "
           "dissolution showed a significant change (mean 74% at 30 minutes); intermediate-condition data were "
           "therefore generated per Amendment 1."),
         P("2. Results at 24 months, long-term", "h2"),
         table([["Batch", "Assay (%)", "Total impurities (%)", "Dissolution (% at 30 min)", "Water (% w/w)"],
                ["TLV-20-101", "99.2", "0.31", "91", "1.8"], ["TLV-20-102", "98.7", "0.35", "89", "1.9"],
                ["TLV-20-104", "99.5", "0.29", "92", "1.7"]],
               [1.2 * inch, 1.0 * inch, 1.4 * inch, 1.7 * inch, 1.3 * inch]),
         P("3. Deviations", "h2")]
    for d in r["deviations"]:
        s.append(P(esc(d)))
    s.append(P("4. Conclusion", "h2"))
    s.append(P("The data support the proposed shelf life of 36 months when stored at or below 25 °C."))
    rel = f"stability/{r['protocolNo']}/{r['docId']}.pdf"
    build(rel, s, f"{COMPANY} — {r['docId']} — Stability Report — Confidential")
    meta(docId=r["docId"], title=r["title"], product=prod["name"], productCode=r["product"],
         docType="study-report", submissionDate=r["date"], status="final", protocolNo=r["protocolNo"],
         studyNo=r["studyNo"], path=rel)


# ─────────────────────────── parse-path plants ───────────────────────────

OCR_NOISE = [("Certificate", "Certiflcate"), ("magnesium", "rnagnesium")]  # first occurrence only


def make_scanned(rel):
    """Rasterise a letter and overlay an invisible OCR-style text layer, with two OCR misreads."""
    path = os.path.join(CORPUS, rel)
    src = fitz.open(path)
    out = fitz.open()
    noise = dict(OCR_NOISE)
    used = set()
    for page in src:
        pix = page.get_pixmap(dpi=150, colorspace=fitz.csGRAY)
        np_ = out.new_page(width=page.rect.width, height=page.rect.height)
        np_.insert_image(np_.rect, pixmap=pix)
        for (x0, y0, x1, y1, w, *_rest) in page.get_text("words"):
            for good, bad in noise.items():
                if good in w and good not in used:
                    w = w.replace(good, bad)
                    used.add(good)
            fs = (y1 - y0) * 0.86
            np_.insert_text((x0, y1 - (y1 - y0) * 0.22), w, fontsize=fs, render_mode=3,
                            fontname="AU", fontfile=FONTS + "Arial Unicode.ttf")
    src.close()
    out.save(path, garbage=4, deflate=True)


def make_duplicate():
    src = next(m for m in MANIFEST if m["docId"] == "TLV-US-SPEC-0006")
    rel = "correspondence/TLV/attachments/TLV-US-SPEC-0006 (working copy).pdf"
    os.makedirs(os.path.dirname(os.path.join(CORPUS, rel)), exist_ok=True)
    shutil.copyfile(os.path.join(CORPUS, src["path"]), os.path.join(CORPUS, rel))
    dup = dict(src)
    dup["path"] = rel
    MANIFEST.append(dup)
    return rel


def make_corrupt():
    rel = "submissions/nda214567/0001/m3/32p4-contr-excip/TLV-US-P4-0001-draft.pdf"
    good = open(os.path.join(CORPUS, "submissions/nda214567/0001/m3/32p4-contr-excip/TLV-US-P4-0001.pdf"), "rb").read()
    # Header survives, body is cut mid-stream and padded with junk: what a failed network copy leaves behind.
    bad = good[:1200] + bytes((i * 37) % 251 for i in range(4000))
    open(os.path.join(CORPUS, rel), "wb").write(bad)
    meta(docId="TLV-US-P4-0001-DRAFT", docVersion="0.9", title="3.2.P.4 draft (corrupt copy)",
         product=PRODUCTS["TLV"]["name"], productCode="TLV", applicationNumber="NDA 214567", market=US,
         docType="ectd-module-3", section="3.2.P.4", sequence="0001", status="draft", path=rel)
    return rel


def add_public():
    for fn, title in [("fda-approval-letter-2016-208471.pdf", "FDA approval letter, NDA 208471 (public, accessdata.fda.gov)"),
                      ("ema-ich-q1a-r2.pdf", "ICH Q1A(R2) Step 5, EMA (public, ema.europa.eu)")]:
        rel = f"public/{fn}"
        if os.path.exists(os.path.join(CORPUS, rel)):
            meta(docId="PUB-" + fn.rsplit(".", 1)[0].upper(), title=title, docType="external", status="reference",
                 path=rel)


# ─────────────────────────── ground truth ───────────────────────────

FLAGGING = ["broader than spec", "narrower than spec"]
CURRENT_US_SPEC = {  # derived by hand from the lifecycle tables; the engine must arrive at the same answer
    "TLV": dict(docId="TLV-US-SPEC-0006", seq="0006", approvedBy="AP-TLV-0006", approvedOn="2024-03-14"),
    "ZPR": dict(docId="ZPR-US-SPEC-0010", seq="0010", approvedBy="AP-ZPR-0010", approvedOn="2025-07-15",
                pending=dict(docId="ZPR-US-SPEC-0014", seq="0014", submitted="2026-11-04")),
    "NXF": dict(docId="NXF-US-SPEC-0009", seq="0009", approvedBy="AP-NXF-0009", approvedOn="2025-08-20"),
    "RVS": dict(docId="RVS-US-SPEC-0015", seq="0015", approvedBy="AP-RVS-0015", approvedOn="2026-07-02"),
}
PLANTED_DIFF = {
    ("TLV-US-P4-0001", "mgs"): ("broader than spec", "C1-source-restriction"),
    ("ZPR-US-P4-0010", "hpmc"): ("narrower than spec", "C2-hpmc-viscosity"),
    ("NXF-US-P4-0009", "ps80"): ("broader than spec", "C3-ps80-super-refined"),
    ("RVS-US-P4-0015", "crp"): ("narrower than spec", "C4-crospovidone-type"),
}


def canon_grade(g):
    head, _, tail = g.partition(";")
    comp = sorted(x.strip() for x in head.split("/"))
    return " / ".join(comp) + ";" + tail.strip()


def gt_cmc():
    spec = {s["docId"]: s for s in SPECS}
    rows = []
    for f in P4:
        if f["status"] != "current-approved":
            continue
        cur = CURRENT_US_SPEC[f["product"]]
        sg = spec[cur["docId"]]["grades"]
        for k in f["keys"]:
            e = EXC[f["product"]][k]
            fg = f["overrides"].get(k, e["grade"])
            plant = None
            if k not in sg:
                exp, plant = "no spec found", "NS-" + k
            elif k == "flv":
                exp, plant = "not comparable", "NC-flavour-composite"
            elif canon_grade(fg) == canon_grade(sg[k]):
                exp = "consistent"
            elif f["market"] != US:
                exp, plant = "different market", "DM-talc-us-vs-eu"
            else:
                exp, plant = PLANTED_DIFF[(f["docId"], k)]  # KeyError = an unplanted difference crept in
            row = dict(rowId=f"{f['docId']}::{e['name']}", docId=f["docId"], docVersion=f["version"],
                       market=f["market"], excipient=e["name"],
                       grade=dict(value=fg, evidence=[fg, grade_sentence(e["name"], fg)]),
                       justification=dict(evidence=e["just"]),
                       guidance=e["guid"],
                       vsSpec=dict(expected=exp, flagged=exp in FLAGGING, specDocId=cur["docId"],
                                   specGrade=sg.get(k), specApprovedBy=cur["approvedBy"],
                                   resolutionRung=1),
                       plant=plant)
            if "pending" in cur:
                pg = spec[cur["pending"]["docId"]]["grades"].get(k)
                if pg and canon_grade(pg) != canon_grade(sg.get(k, "")):
                    after = "consistent" if canon_grade(pg) == canon_grade(fg) else (
                        "broader than spec" if "3–6" in fg else "narrower than spec")
                    row["vsSpec"]["pendingVariation"] = dict(docId=cur["pending"]["docId"], seq=cur["pending"]["seq"],
                                                             submitted=cur["pending"]["submitted"],
                                                             grade=pg, wouldBe=after)
            rows.append(row)
    if any(f["market"] != US for f in P4 if f["status"] == "current-approved"):
        pass
    return dict(
        scope=dict(filter={"docType": "ectd-module-3", "section": "3.2.P.4", "status": "current-approved"},
                   docIds=[f["docId"] for f in P4 if f["status"] == "current-approved"],
                   excludedByFilter=[f["docId"] for f in P4 if f["status"] != "current-approved"] + ["TLV-US-P4-0001-DRAFT"]),
        flaggingChoices=FLAGGING,
        currentSpecResolution=CURRENT_US_SPEC,
        rows=rows)


def gt_ha():
    rows = []
    for L in LETTERS:
        overall = L.get("overallMet", L["commitments"][0]["met"])
        rows.append(dict(
            rowId=L["docId"], docId=L["docId"], kind=L["kind"], letterDate=L["date"],
            commitments=[dict(text=c["text"], due=c["due"], dueEvidence=c["dueText"], met=c["met"], metBy=c["metBy"],
                              pastDue=(c["due"] < TODAY and c["met"] != "met")) for c in L["commitments"]],
            met=dict(expected=overall, evidenceDocId=next((c["metBy"] for c in L["commitments"] if c["metBy"]), None)),
            owner=dict(expected=L["to"], status="ok" if L["to"] else "not_found"),
            ocr=bool(L.get("scanned")),
            plants=[p for p, cond in [
                ("PD-past-due", any(c["due"] < TODAY and c["met"] == "not met" for c in L["commitments"]) and overall == "not met"),
                ("PM-partially-met", overall == "partially met"),
                ("NO-owner", L["to"] is None)] if cond]))
    return dict(scope=dict(docIds=[L["docId"] for L in LETTERS]), today=TODAY, rows=rows)


def gt_stability():
    rows = []
    for p in PROTOCOLS:
        storage = [list(x) for x in p["storage"]]
        tps = dict(p["timepoints"])
        amends = [a for a in AMENDMENTS if a["protocolNo"] == p["protocolNo"]]
        for a in amends:
            if a.get("addStorage"):
                storage.append(list(a["addStorage"]))
                tps[a["addTimepoints"][0]] = a["addTimepoints"][1]
            if a.get("replaceTimepoints"):
                tps[a["replaceTimepoints"][0]] = a["replaceTimepoints"][1]
        devs = [dict(id=d["docId"], text=d["title"], sourceDocId=d["docId"]) for d in DEVIATIONS
                if d["protocolNo"] == p["protocolNo"]]
        for r in STUDY_REPORTS:
            if r["protocolNo"] == p["protocolNo"]:
                devs += [dict(id="DEV-2022-0388", text=t, sourceDocId=r["docId"]) for t in r["deviations"]]
        appr = next(a for a in APPROVALS if a["product"] == p["product"] and a["stab"])
        plants = []
        if not p["bracketing"]:
            plants.append("BR-no-justification")
        if any(a.get("replaceTimepoints") for a in amends):
            plants.append("AM-timepoint-change")
        rows.append(dict(
            rowId=p["protocolNo"], anchorDocId=p["docId"],
            expectedBundle=dict(protocol=p["docId"], amendments=[a["docId"] for a in amends],
                                deviations=[d["docId"] for d in DEVIATIONS if d["protocolNo"] == p["protocolNo"]],
                                studyReports=[r["docId"] for r in STUDY_REPORTS if r["protocolNo"] == p["protocolNo"]],
                                approvalLetter=appr["docId"]),
            storage=storage, timepoints=tps,
            timepointsBeforeAmendment=dict(p["timepoints"]) if any(a.get("replaceTimepoints") for a in amends) else None,
            criteria=[list(c) for c in p["criteria"]],
            deviations=dict(expected=devs, status="ok" if devs else "not_found"),
            bracketing=dict(expected=p["bracketing"], status="ok" if p["bracketing"] else "not_found",
                            note=None if p["bracketing"] else p["bracketingUse"] + " No justification is given."),
            commitment=dict(expected=STAB_COMMIT[p["product"]], sourceDocId=appr["docId"]),
            plants=plants))
    return dict(rows=rows)


def main():
    for sub in ("submissions", "correspondence", "stability"):
        shutil.rmtree(os.path.join(CORPUS, sub), ignore_errors=True)
    os.makedirs(CORPUS, exist_ok=True)
    for f in P4: gen_p4(f)
    for sp in SPECS: gen_spec(sp)
    for d in DELETES:
        leaf(d["app"], d["seq"], leafId=d["leaf"], operation="delete", modifiedLeafId=d["modifies"],
             section="3.2.P.4.1", title="Specifications (Excipients)", href=None)
    for L in LETTERS: gen_letter(L)
    for sb in SUBMISSIONS: gen_submission(sb)
    for a in APPROVALS: gen_approval(a)
    for p in PROTOCOLS: gen_protocol(p)
    for a in AMENDMENTS: gen_amendment(a)
    for d in DEVIATIONS: gen_deviation(d)
    for r in STUDY_REPORTS: gen_report(r)
    dup = make_duplicate()
    bad = make_corrupt()
    add_public()

    for (app, seq), leaves in BACKBONES.items():
        p = os.path.join(CORPUS, "submissions", app_slug(app), seq, "backbone.json")
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w") as fh:
            json.dump(dict(application=app, sequence=seq, leaves=leaves), fh, indent=2, ensure_ascii=False)

    with open(os.path.join(CORPUS, "manifest.json"), "w") as fh:
        json.dump(dict(note="DMS metadata export, one entry per file path. Paths are relative to corpus/.",
                       files=MANIFEST), fh, indent=2, ensure_ascii=False)

    cmc, ha, st = gt_cmc(), gt_ha(), gt_stability()
    plants = []
    for r in cmc["rows"]:
        if r["plant"]:
            plants.append(dict(id=r["plant"], review="cmc-excipient-grade", rowId=r["rowId"],
                               expected=r["vsSpec"]["expected"], flagged=r["vsSpec"]["flagged"]))
    for r in ha["rows"]:
        for p in r["plants"]:
            plants.append(dict(id=p, review="ha-commitments", rowId=r["rowId"]))
    for r in st["rows"]:
        for p in r["plants"]:
            plants.append(dict(id=p, review="stability-protocols", rowId=r["rowId"]))
    counts = {}
    for p in plants:
        k = p["id"].split("-")[0][:2]
        counts[k] = counts.get(k, 0) + 1
    gt = dict(
        generated="by scripts/gen_corpus.py from scripts/corpus_data.py — do not hand-edit",
        today=TODAY,
        plantCounts=dict(contradictions=sum(1 for p in plants if p["id"][0] == "C" and p["id"][1].isdigit()),
                         noSpecFound=sum(1 for p in plants if p["id"].startswith("NS-")),
                         notComparable=sum(1 for p in plants if p["id"].startswith("NC-")),
                         legitMarketDifference=sum(1 for p in plants if p["id"].startswith("DM-")),
                         pastDue=sum(1 for p in plants if p["id"] == "PD-past-due"),
                         partiallyMet=sum(1 for p in plants if p["id"] == "PM-partially-met"),
                         noOwner=sum(1 for p in plants if p["id"] == "NO-owner"),
                         noBracketingJustification=sum(1 for p in plants if p["id"] == "BR-no-justification"),
                         amendmentTimepointChange=sum(1 for p in plants if p["id"] == "AM-timepoint-change")),
        plants=plants,
        parsing=dict(duplicate=dict(paths=[dup, next(m["path"] for m in MANIFEST if m["docId"] == "TLV-US-SPEC-0006")],
                                    docId="TLV-US-SPEC-0006"),
                     corrupt=dict(path=bad, expect="parseStatus=failed, batch continues"),
                     ocr=dict(docId="HA-L12", misreads=[b for _, b in OCR_NOISE]),
                     public=[m["path"] for m in MANIFEST if m["docType"] == "external"],
                     publicNote="Real public PDFs; parse-only, deliberately absent from review ground truth."),
        reviews={"cmc-excipient-grade": cmc, "ha-commitments": ha, "stability-protocols": st},
    )
    with open(os.path.join(CORPUS, "ground_truth.json"), "w") as fh:
        json.dump(gt, fh, indent=2, ensure_ascii=False)
    print(f"{len(MANIFEST)} manifest entries; plants: {gt['plantCounts']}")


if __name__ == "__main__":
    main()
