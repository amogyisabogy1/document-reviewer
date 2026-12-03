"""Single source of truth for the synthetic corpus.

Both the PDFs and ground_truth.json are generated from these tables, so a
planted case cannot exist in one and not the other.

All companies, products, people and application numbers are fictional.
"""

TODAY = "2026-11-30"
COMPANY = "Halvorsen Therapeutics, Inc."
COMPANY_ADDR = "400 Kendall Ridge Road, Princeton, NJ 08540, USA"

US, EU, CA = "United States", "European Union", "Canada"

PRODUCTS = {
    "TLV": dict(name="Tolvarin 10 mg tablets", inn="tolvaprine besylate",
                apps={US: "NDA 214567", EU: "EMEA/H/C/005812"}),
    "ZPR": dict(name="Ziprenol 25 mg film-coated tablets", inn="ziprenolol hydrochloride",
                apps={US: "NDA 215902", EU: "EMEA/H/C/006104"}),
    "NXF": dict(name="Nexafor 50 mg/5 mL oral solution", inn="nexafuran sodium",
                apps={US: "NDA 216330"}),
    "RVS": dict(name="Rivastel 5 mg orodispersible tablets", inn="rivastiline tartrate",
                apps={US: "NDA 217118", CA: "HC Submission 254871"}),
}

# People named in correspondence. The commitments review's "owner" answer comes from here.
RAMAN = "Dr. Priya Raman, Director, Regulatory Affairs CMC"
OKAFOR = "Mr. Daniel Okafor, Senior Manager, Regulatory Affairs"
LINDQVIST = "Dr. Sofia Lindqvist, EU Regulatory Lead"
TREMBLAY = "Ms. Amélie Tremblay, Regulatory Affairs Manager (Canada)"

# ─────────────────────────────── Excipients ───────────────────────────────
# key -> name, function, default grade, justification, guidance cited.
# `grade` is the text that appears in a filing; specs carry their own grade text.

EXC = {
 "TLV": {
  "mcc": dict(name="Microcrystalline cellulose", fn="Filler / dry binder", amt="45.0 mg",
     grade="NF / Ph. Eur.; particle-size grade 102 (nominal median 100 µm)",
     just="Grade 102 was selected over grade 101 because its coarser particle size gives the flow needed for direct compression at commercial press speeds (Carr index of 18 or less in development batches, see 3.2.P.2.2.1). Finer grades produced tablet weight variation above 2.5% RSD in engineering runs.",
     guid=["ICH Q8(R2)", "ICH Q6A"]),
  "lac": dict(name="Lactose monohydrate", fn="Filler", amt="38.2 mg",
     grade="NF / Ph. Eur.; spray-dried",
     just="Spray-dried lactose provides compressibility and is compatible with tolvaprine besylate; no Maillard-type degradants were observed after 6 months at 40 °C/75% RH. The lactose is of bovine origin; the milk is sourced from healthy animals under the same conditions as milk collected for human consumption, consistent with the Note for Guidance on minimising the risk of transmitting animal spongiform encephalopathy agents.",
     guid=["EMA/410/01 rev.3", "ICH Q6A"]),
  "ccs": dict(name="Croscarmellose sodium", fn="Disintegrant", amt="3.75 mg",
     grade="NF / Ph. Eur.",
     just="Used at 3.0% w/w. The level was set from a designed experiment on disintegration time and dissolution; Q = 80% at 30 minutes was met across 2–4% w/w. No grade requirement beyond the compendial monograph is needed.",
     guid=["ICH Q8(R2)", "ICH Q6A"]),
  "sls": dict(name="Sodium lauryl sulfate", fn="Wetting agent", amt="1.25 mg",
     grade="NF / Ph. Eur.",
     just="Included at 1.0% w/w to improve wetting of the hydrophobic drug substance. Residual solvents are controlled through the supplier certificate of analysis against USP <467> and the ICH Q3C class 2 limits.",
     guid=["ICH Q3C(R8)", "USP <467>"]),
  "csd": dict(name="Colloidal silicon dioxide", fn="Glidant", amt="0.63 mg",
     grade="NF / Ph. Eur.",
     just="Used at 0.5% w/w as a glidant. Its elemental impurity contribution was assessed in the product risk assessment and is below 30% of the permitted daily exposure for all class 1 and class 2A elements.",
     guid=["ICH Q3D(R2)"]),
  "mgs": dict(name="Magnesium stearate", fn="Lubricant", amt="0.94 mg",
     grade="NF / Ph. Eur.",
     just="Used at 0.75% w/w; final blending time is fixed at 3 minutes to avoid over-lubrication. Nickel and cadmium are addressed in the elemental impurities risk assessment.",
     guid=["ICH Q3D(R2)", "ICH Q6A"]),
 },
 "ZPR": {
  "man": dict(name="Mannitol", fn="Filler", amt="98.0 mg",
     grade="USP / Ph. Eur.; crystalline, direct-compression grade (Pearlitol 160C)",
     just="A non-hygroscopic filler was required because ziprenolol hydrochloride hydrolyses above a water activity of 0.6; crystalline mannitol keeps tablet water content below 2.0% w/w through shelf life.",
     guid=["ICH Q8(R2)", "ICH Q6A"]),
  "mcc": dict(name="Microcrystalline cellulose", fn="Dry binder", amt="40.0 mg",
     grade="NF / Ph. Eur.; particle-size grade 101 (nominal median 50 µm)",
     just="Grade 101 is used because the blend is roller-compacted; the finer grade gives ribbons of adequate tensile strength and granules with acceptable friability.",
     guid=["ICH Q8(R2)"]),
  "hpmc": dict(name="Hypromellose", fn="Binder", amt="5.4 mg",
     grade="USP / Ph. Eur.; substitution type 2910, nominal viscosity 3–6 mPa·s",
     just="Low-viscosity hypromellose is used as binder at 3.0% w/w. Lots outside the stated viscosity range changed granule friability in the development designed experiment.",
     guid=["ICH Q8(R2)", "ICH Q6A"]),
  "crp": dict(name="Crospovidone", fn="Disintegrant", amt="9.0 mg",
     grade="NF / Ph. Eur.; Type A",
     just="Type A crospovidone at 5.0% w/w gives disintegration within 5 minutes and is robust to compaction force across the commercial range.",
     guid=["ICH Q6A"]),
  "ssf": dict(name="Sodium stearyl fumarate", fn="Lubricant", amt="1.8 mg",
     grade="NF / Ph. Eur.",
     just="Chosen instead of magnesium stearate because a dissolution slowdown was observed with magnesium stearate after 6 months at 40 °C/75% RH.",
     guid=["ICH Q1A(R2)"]),
  "talc": dict(name="Talc", fn="Glidant / film-coat component", amt="3.6 mg",
     grade="USP; absence of asbestos confirmed per the USP Talc monograph",
     just="Talc is used at 2.0% w/w. Each lot is tested for absence of asbestos before release to manufacturing.",
     guid=["ICH Q6A"]),
  "pva": dict(name="Polyvinyl alcohol (partially hydrolysed)", fn="Film former", amt="2.4 mg",
     grade="USP / Ph. Eur.",
     just="Partially hydrolysed polyvinyl alcohol forms a moisture-protective coat; the grade is the compendial grade with no additional requirement.",
     guid=["ICH Q6A"]),
  "peg": dict(name="Macrogol 3350", fn="Plasticiser", amt="1.2 mg",
     grade="NF / Ph. Eur.; macrogol 3350",
     just="Ethylene oxide and 1,4-dioxane are controlled by the monograph; residual solvents are controlled per USP <467>.",
     guid=["USP <467>", "ICH Q3C(R8)"]),
 },
 "NXF": {
  "wat": dict(name="Purified water", fn="Vehicle", amt="q.s. to 5 mL",
     grade="USP / Ph. Eur.",
     just="Purified water meeting the compendial monograph is the vehicle; microbial quality is controlled by the site water system qualification.",
     guid=["ICH Q6A"]),
  "gly": dict(name="Glycerin", fn="Co-solvent / sweetener", amt="500 mg",
     grade="USP; diethylene glycol and ethylene glycol each not more than 0.10%, tested on every lot",
     just="Every incoming lot of glycerin is tested for diethylene glycol (DEG) and ethylene glycol (EG) by the USP identity test before use, as recommended for high-risk components.",
     guid=["FDA Guidance: Testing of Glycerin, Propylene Glycol, Maltitol Solution, Hydrogenated Starch Hydrolysate, Sorbitol Solution, and Other High-Risk Drug Components for DEG and EG (2023)"]),
  "pg": dict(name="Propylene glycol", fn="Co-solvent", amt="250 mg",
     grade="USP; diethylene glycol and ethylene glycol each not more than 0.10%, tested on every lot",
     just="Propylene glycol is a high-risk component for DEG/EG contamination and every lot is tested. Residual solvent content is within ICH Q3C limits.",
     guid=["FDA Guidance: Testing of Glycerin, Propylene Glycol, Maltitol Solution, Hydrogenated Starch Hydrolysate, Sorbitol Solution, and Other High-Risk Drug Components for DEG and EG (2023)", "ICH Q3C(R8)"]),
  "sor": dict(name="Sorbitol solution 70% (non-crystallizing)", fn="Sweetener", amt="1000 mg",
     grade="NF",
     just="The non-crystallizing grade prevents cap-locking at the bottle neck observed with the crystallizing grade in in-use studies.",
     guid=["ICH Q6A"]),
  "suc": dict(name="Sucralose", fn="Sweetener", amt="5 mg",
     grade="NF",
     just="Sucralose masks the bitterness of nexafuran sodium at 0.1% w/v; compendial grade.",
     guid=["ICH Q6A"]),
  "nab": dict(name="Sodium benzoate", fn="Preservative", amt="5 mg",
     grade="NF / Ph. Eur.",
     just="Used at 0.1% w/v. Preservative efficacy was demonstrated per USP <51> at 80% of the nominal level.",
     guid=["USP <51>", "ICH Q6A"]),
  "cit": dict(name="Citric acid monohydrate", fn="Buffer", amt="10 mg",
     grade="USP / Ph. Eur.",
     just="Buffers the solution to pH 4.5 ± 0.3, the pH of maximum stability of nexafuran sodium.",
     guid=["ICH Q6A"]),
  "ps80": dict(name="Polysorbate 80", fn="Solubiliser", amt="10 mg",
     grade="NF",
     just="Polysorbate 80 at 0.2% w/v solubilises the drug substance. The oxidative degradant NXF-ox1 is monitored on stability.",
     guid=["ICH Q1A(R2)", "ICH Q6A"]),
  "flv": dict(name="Cherry flavour 501044", fn="Flavour", amt="7.5 mg",
     grade="Natural and artificial flavour; supplier specification; FEMA GRAS constituents",
     just="A cherry flavour was selected in a paediatric palatability study. All constituents are FEMA GRAS.",
     guid=["21 CFR 172.515"]),
 },
 "RVS": {
  "man": dict(name="Mannitol", fn="Filler", amt="60.0 mg",
     grade="USP / Ph. Eur.; spray-dried (Pearlitol 200 SD)",
     just="Spray-dried mannitol gives a pleasant mouthfeel and rapid dissolution in saliva, as required for an orodispersible tablet.",
     guid=["ICH Q8(R2)"]),
  "mcc": dict(name="Microcrystalline cellulose", fn="Binder", amt="15.0 mg",
     grade="NF / Ph. Eur.; particle-size grade 102",
     just="Grade 102 provides compactibility at the low compression forces needed to keep disintegration fast.",
     guid=["ICH Q6A"]),
  "crp": dict(name="Crospovidone", fn="Disintegrant", amt="8.0 mg",
     grade="NF / Ph. Eur.; Type A or Type B",
     just="Crospovidone gives disintegration within 30 seconds by USP <701>, as recommended for orally disintegrating tablets.",
     guid=["FDA Guidance: Orally Disintegrating Tablets (2008)", "ICH Q6A"]),
  "asp": dict(name="Aspartame", fn="Sweetener", amt="2.0 mg",
     grade="NF / Ph. Eur.",
     just="Aspartame masks bitterness; the labelling carries the phenylketonurics statement.",
     guid=["21 CFR 172.804"]),
  "pep": dict(name="Peppermint flavour", fn="Flavour", amt="1.0 mg",
     grade="Natural peppermint flavour; FCC",
     just="Peppermint flavour was preferred in the adult palatability panel.",
     guid=["21 CFR 182.20"]),
  "csd": dict(name="Colloidal silicon dioxide", fn="Glidant", amt="0.5 mg",
     grade="NF / Ph. Eur.",
     just="Used at 0.5% w/w as a glidant; elemental impurity contribution assessed in the risk assessment.",
     guid=["ICH Q3D(R2)"]),
  "mgs": dict(name="Magnesium stearate", fn="Lubricant", amt="0.8 mg",
     grade="NF / Ph. Eur.; vegetable origin only",
     just="Vegetable-origin magnesium stearate is specified to avoid TSE/BSE considerations; a certificate of vegetable origin accompanies each lot.",
     guid=["ICH Q3D(R2)"]),
  "lhpc": dict(name="Low-substituted hydroxypropyl cellulose", fn="Disintegrant / binder", amt="10.0 mg",
     grade="NF / JP; grade LH-11",
     just="LH-11 combines binding and disintegrating properties and reduces friability of the soft orodispersible compact.",
     guid=["ICH Q6A"]),
  "cas": dict(name="Calcium silicate", fn="Moisture scavenger", amt="2.0 mg",
     grade="NF",
     just="Calcium silicate protects the moisture-sensitive drug substance inside the blister.",
     guid=["ICH Q3D(R2)"]),
  "fe": dict(name="Iron oxide red", fn="Colourant", amt="0.1 mg",
     grade="NF; 21 CFR 73.1200",
     just="Iron oxide red distinguishes the 5 mg strength. Its iron and elemental impurity contribution is covered by the risk assessment.",
     guid=["21 CFR 73.1200", "ICH Q3D(R2)"]),
 },
}

# ─────────────────────── Module 3.2.P.4 filings (10) ───────────────────────
# overrides: excipient key -> grade text in THIS filing (differs from EXC default).
# status: DMS lifecycle status, which the cmc review's search filter reads.

P4 = [
 dict(docId="TLV-US-P4-0001", product="TLV", market=US, seq="0001", date="2022-06-30", version="1.0",
      status="current-approved", approval="approved", op="new", leaf="L-TLV-US-P4-001", modifies=None,
      keys=["mcc", "lac", "ccs", "sls", "csd", "mgs"], overrides={}),
 dict(docId="TLV-EU-P4-0000", product="TLV", market=EU, seq="0000", date="2022-09-15", version="1.0",
      status="current-approved", approval="approved", op="new", leaf="L-TLV-EU-P4-001", modifies=None,
      keys=["mcc", "lac", "ccs", "sls", "csd", "mgs"],
      overrides={"mgs": "Ph. Eur. / NF; vegetable origin only"}),
 dict(docId="ZPR-US-P4-0003", product="ZPR", market=US, seq="0003", date="2023-08-21", version="1.0",
      status="superseded", approval="not-approved", op="new", leaf="L-ZPR-US-P4-001", modifies=None,
      keys=["man", "mcc", "hpmc", "crp", "ssf", "talc", "pva", "peg"], overrides={}),
 dict(docId="ZPR-US-P4-0010", product="ZPR", market=US, seq="0010", date="2025-01-15", version="2.0",
      status="current-approved", approval="approved", op="replace", leaf="L-ZPR-US-P4-002", modifies="L-ZPR-US-P4-001",
      keys=["man", "mcc", "hpmc", "crp", "ssf", "talc", "pva", "peg"],
      overrides={"hpmc": "USP / Ph. Eur.; substitution type 2910, nominal viscosity 5 mPa·s"}),
 dict(docId="ZPR-EU-P4-0000", product="ZPR", market=EU, seq="0000", date="2024-10-01", version="1.0",
      status="current-approved", approval="approved", op="new", leaf="L-ZPR-EU-P4-001", modifies=None,
      keys=["man", "mcc", "hpmc", "crp", "ssf", "talc", "pva", "peg"],
      overrides={"talc": "Ph. Eur.; free from asbestos per Ph. Eur. monograph 0438"}),
 dict(docId="NXF-US-P4-0001", product="NXF", market=US, seq="0001", date="2021-12-20", version="1.0",
      status="superseded", approval="approved", op="new", leaf="L-NXF-US-P4-001", modifies=None,
      keys=["wat", "gly", "pg", "sor", "suc", "nab", "cit", "ps80", "flv"], overrides={}),
 dict(docId="NXF-US-P4-0009", product="NXF", market=US, seq="0009", date="2024-12-02", version="2.0",
      status="current-approved", approval="approved", op="replace", leaf="L-NXF-US-P4-002", modifies="L-NXF-US-P4-001",
      keys=["wat", "gly", "pg", "sor", "suc", "nab", "cit", "ps80", "flv"], overrides={}),
 dict(docId="RVS-US-P4-0001", product="RVS", market=US, seq="0001", date="2023-02-14", version="1.0",
      status="superseded", approval="approved", op="new", leaf="L-RVS-US-P4-001", modifies=None,
      keys=["man", "mcc", "crp", "asp", "pep", "csd", "mgs", "lhpc", "cas", "fe"], overrides={}),
 dict(docId="RVS-US-P4-0015", product="RVS", market=US, seq="0015", date="2025-12-15", version="2.0",
      status="current-approved", approval="approved", op="replace", leaf="L-RVS-US-P4-002", modifies="L-RVS-US-P4-001",
      keys=["man", "mcc", "crp", "asp", "pep", "csd", "mgs", "lhpc", "cas", "fe"],
      overrides={"crp": "NF / Ph. Eur.; Type A only"}),
 dict(docId="RVS-CA-P4-0000", product="RVS", market=CA, seq="0000", date="2024-07-22", version="1.0",
      status="under-review", approval="pending", op="new", leaf="L-RVS-CA-P4-001", modifies=None,
      keys=["man", "mcc", "crp", "asp", "pep", "csd", "mgs", "lhpc", "cas", "fe"], overrides={}),
]

# ─────────────────────── 3.2.P.4.1 excipient specifications (14) ───────────────────────
# grades: excipient key -> grade text in the spec. Keys absent = excipient not covered.
# op "delete" leaves carry no file and are emitted only into the backbone.

def _g(product, keys, **over):
    d = {k: EXC[product][k]["grade"] for k in keys}
    d.update(over)
    return d

TLV_K = ["mcc", "lac", "ccs", "sls", "csd", "mgs"]
ZPR_K = ["man", "mcc", "hpmc", "crp", "ssf", "talc", "pva", "peg"]
NXF_K = ["wat", "gly", "pg", "sor", "suc", "nab", "cit", "ps80", "flv"]
RVS_K = ["man", "mcc", "crp", "asp", "pep", "csd", "mgs", "lhpc", "cas", "fe"]

PS80_SR = "NF; super-refined grade, peroxide value not more than 2.0 mEq O2/kg"
FLV_SPEC = "Conforms to supplier specification FS-501044 rev. 4; identity by GC fingerprint; constituents comply with 21 CFR 172.515 and 21 CFR 182"

SPECS = [
 dict(docId="TLV-US-SPEC-0001", product="TLV", market=US, seq="0001", date="2022-06-30", version="1.0",
      approval="approved", status="superseded", op="new", leaf="L-TLV-US-P41-001", modifies=None,
      grades=_g("TLV", TLV_K)),
 dict(docId="TLV-US-SPEC-0006", product="TLV", market=US, seq="0006", date="2023-10-02", version="2.0",
      approval="approved", status="current-approved", op="replace", leaf="L-TLV-US-P41-002", modifies="L-TLV-US-P41-001",
      grades=_g("TLV", TLV_K, mgs="NF / Ph. Eur.; vegetable origin only"),
      change="Magnesium stearate restricted to vegetable origin following supplier change (Supplement S-003)."),
 dict(docId="TLV-EU-SPEC-0000", product="TLV", market=EU, seq="0000", date="2022-09-15", version="1.0",
      approval="approved", status="current-approved", op="new", leaf="L-TLV-EU-P41-001", modifies=None,
      grades=_g("TLV", TLV_K, mgs="Ph. Eur. / NF; vegetable origin only")),
 dict(docId="ZPR-US-SPEC-0003", product="ZPR", market=US, seq="0003", date="2023-08-21", version="1.0",
      approval="not-approved", status="superseded", op="new", leaf="L-ZPR-US-P41-001", modifies=None,
      grades=_g("ZPR", ZPR_K)),
 dict(docId="ZPR-US-SPEC-0010", product="ZPR", market=US, seq="0010", date="2025-01-15", version="2.0",
      approval="approved", status="current-approved", op="replace", leaf="L-ZPR-US-P41-002", modifies="L-ZPR-US-P41-001",
      grades=_g("ZPR", ZPR_K),
      change="Editorial update with the Class 2 resubmission; no change to excipient grades."),
 dict(docId="ZPR-US-SPEC-0014", product="ZPR", market=US, seq="0014", date="2026-11-04", version="3.0",
      approval="pending", status="pending", op="replace", leaf="L-ZPR-US-P41-003", modifies="L-ZPR-US-P41-002",
      grades=_g("ZPR", ZPR_K, hpmc="USP / Ph. Eur.; substitution type 2910, nominal viscosity 5 mPa·s"),
      change="Hypromellose viscosity range tightened to the 5 mPa·s nominal grade (prior approval supplement, pending)."),
 dict(docId="ZPR-EU-SPEC-0000", product="ZPR", market=EU, seq="0000", date="2024-10-01", version="1.0",
      approval="approved", status="current-approved", op="new", leaf="L-ZPR-EU-P41-001", modifies=None,
      grades=_g("ZPR", ZPR_K, talc="Ph. Eur.; free from asbestos per Ph. Eur. monograph 0438")),
 dict(docId="NXF-US-SPEC-0001", product="NXF", market=US, seq="0001", date="2021-12-20", version="1.0",
      approval="approved", status="superseded", op="new", leaf="L-NXF-US-P41-001", modifies=None,
      grades=_g("NXF", NXF_K, flv=FLV_SPEC)),
 dict(docId="NXF-US-SPEC-0004", product="NXF", market=US, seq="0004", date="2023-05-10", version="1.1",
      approval="approved", status="superseded", op="append", leaf="L-NXF-US-P41-A01", modifies="L-NXF-US-P41-001",
      grades={"ps80": PS80_SR}, addendum=True,
      change="Addendum: polysorbate 80 restricted to super-refined grade following the NXF-ox1 investigation (reported in Annual Report 2023)."),
 dict(docId="NXF-US-SPEC-0009", product="NXF", market=US, seq="0009", date="2024-12-02", version="2.0",
      approval="approved", status="current-approved", op="replace", leaf="L-NXF-US-P41-002", modifies="L-NXF-US-P41-001",
      grades=_g("NXF", NXF_K, ps80=PS80_SR, flv=FLV_SPEC),
      change="Consolidates the sequence 0004 addendum into the specification. The addendum leaf is deleted in this sequence."),
 dict(docId="RVS-US-SPEC-0001", product="RVS", market=US, seq="0001", date="2023-02-14", version="1.0",
      approval="approved", status="superseded", op="new", leaf="L-RVS-US-P41-001", modifies=None,
      grades=_g("RVS", RVS_K)),
 dict(docId="RVS-US-SPEC-0008", product="RVS", market=US, seq="0008", date="2024-11-18", version="2.0",
      approval="approved", status="superseded", op="replace", leaf="L-RVS-US-P41-002", modifies="L-RVS-US-P41-001",
      grades=_g("RVS", RVS_K),
      change="Addition of a residual solvents statement for calcium silicate (CBE-30)."),
 dict(docId="RVS-US-SPEC-0015", product="RVS", market=US, seq="0015", date="2025-12-15", version="3.0",
      approval="approved", status="current-approved", op="new", leaf="L-RVS-US-P41-101", modifies=None,
      grades=_g("RVS", ["man", "mcc", "crp", "asp", "csd", "mgs", "lhpc", "cas"]),
      change="New specification document restructured to compendial excipients only. Non-compendial materials (flavours, colourants) are controlled under supplier qualification and are not listed here. Replaces the specification deleted in sequence 0013."),
 dict(docId="RVS-CA-SPEC-0000", product="RVS", market=CA, seq="0000", date="2024-07-22", version="1.0",
      approval="pending", status="under-review", op="new", leaf="L-RVS-CA-P41-001", modifies=None,
      grades=_g("RVS", RVS_K)),
]

# Fileless lifecycle operations (backbone only).
DELETES = [
 dict(app="NDA 216330", product="NXF", market=US, seq="0009", date="2024-12-02",
      leaf="L-NXF-US-P41-A01-DEL", modifies="L-NXF-US-P41-A01"),
 dict(app="NDA 217118", product="RVS", market=US, seq="0013", date="2025-10-06",
      leaf="L-RVS-US-P41-002-DEL", modifies="L-RVS-US-P41-002"),
]

# ─────────────────────── Health authority letters (12) ───────────────────────

LETTERS = [
 dict(docId="HA-L01", kind="FDA Information Request", authority="FDA", product="TLV", market=US,
      date="2025-02-10", to=RAMAN,
      commitments=[dict(text="Provide comparative dissolution profiles at pH 1.2, 4.5 and 6.8 for three commercial-scale batches manufactured with vegetable-origin magnesium stearate.",
                        due="2025-03-12", dueText="within 30 days of the date of this letter",
                        met="met", metBy="SUB-TLV-0007")]),
 dict(docId="HA-L02", kind="FDA Complete Response Letter", authority="FDA", product="ZPR", market=US,
      date="2024-06-20", to=OKAFOR,
      commitments=[dict(text="Provide a nitrosamine risk assessment for ziprenolol hydrochloride drug product, including confirmatory testing for N-nitroso-ziprenolol on three batches, as part of a complete resubmission.",
                        due="2025-06-20", dueText="within one year of the date of this letter, as required by 21 CFR 314.110",
                        met="met", metBy="SUB-ZPR-0010")]),
 dict(docId="HA-L03", kind="EMA Day 120 List of Questions (Major Objections)", authority="EMA", product="ZPR", market=EU,
      date="2025-02-27", to=LINDQVIST,
      commitments=[dict(text="Major Objection 1: justify the control of asbestos in talc and provide the test results for three lots.",
                        due="2025-05-30", dueText="by 30 May 2025 (end of clock-stop)", met="met", metBy="SUB-ZPR-EU-0003"),
                   dict(text="Major Objection 2: provide an ICH Q3D elemental impurities risk assessment that includes the film-coat components.",
                        due="2025-05-30", dueText="by 30 May 2025 (end of clock-stop)", met="not met", metBy=None)],
      overallMet="partially met"),
 dict(docId="HA-L04", kind="Health Canada Screening Deficiency Notice", authority="Health Canada", product="RVS", market=CA,
      date="2024-09-05", to=TREMBLAY,
      commitments=[dict(text="Provide bilingual (English/French) inner and outer labels and a certified Product Information document.",
                        due="2024-10-20", dueText="within 45 calendar days of the date of this notice",
                        met="met", metBy="SUB-RVS-CA-0001")]),
 dict(docId="HA-L05", kind="FDA Information Request", authority="FDA", product="NXF", market=US,
      date="2026-04-30", to=RAMAN,
      commitments=[dict(text="Provide 12-month long-term stability data at 25 °C/60% RH for the three registration batches manufactured with super-refined polysorbate 80.",
                        due="2026-06-30", dueText="by June 30, 2026", met="not met", metBy=None)]),
 dict(docId="HA-L06", kind="FDA Information Request", authority="FDA", product="RVS", market=US,
      date="2026-06-16", to=OKAFOR,
      commitments=[dict(text="Submit a revised dissolution acceptance criterion of Q = 80% at 15 minutes with supporting batch data.",
                        due="2026-08-15", dueText="by August 15, 2026", met="not met", metBy=None)]),
 dict(docId="HA-L07", kind="EMA Post-Authorisation Measure Request", authority="EMA", product="TLV", market=EU,
      date="2026-03-19", to=LINDQVIST,
      commitments=[dict(text="Submit updated long-term stability data for three production-scale batches as post-authorisation measure REC 002.",
                        due="2026-10-01", dueText="by 1 October 2026", met="not met", metBy=None)]),
 dict(docId="HA-L08", kind="Health Canada Notice", authority="Health Canada", product="RVS", market=CA,
      date="2026-10-20", to=TREMBLAY,
      commitments=[dict(text="Update the Product Monograph and labels to add the hepatic impairment warning following the Health Canada safety review.",
                        due="2027-02-28", dueText="no later than February 28, 2027", met="not met", metBy=None)]),
 dict(docId="HA-L09", kind="FDA Information Request", authority="FDA", product="TLV", market=US,
      date="2026-11-05", to=RAMAN,
      commitments=[dict(text="Provide an updated ICH Q3D elemental impurities risk assessment reflecting the change of colloidal silicon dioxide supplier.",
                        due="2026-12-20", dueText="by December 20, 2026", met="not met", metBy=None)]),
 dict(docId="HA-L10", kind="EMA Request for Supplementary Information", authority="EMA", product="ZPR", market=EU,
      date="2025-11-10", to=LINDQVIST,
      commitments=[dict(text="Provide the updated hypromellose specification and batch data for two lots of the 5 mPa·s grade.",
                        due="2026-03-01", dueText="by 1 March 2026", met="met", metBy="SUB-ZPR-EU-0006")]),
 dict(docId="HA-L11", kind="FDA Advice Letter", authority="FDA", product="NXF", market=US,
      date="2026-02-12", to=None,
      commitments=[dict(text="Submit revised carton and container labels with the corrected “Rx only” statement.",
                        due="2026-04-15", dueText="by April 15, 2026", met="met", metBy="SUB-NXF-0011")]),
 dict(docId="HA-L12", kind="Health Canada Notice of Deficiency", authority="Health Canada", product="RVS", market=CA,
      date="2025-12-01", to=TREMBLAY, scanned=True,
      commitments=[dict(text="Provide the Certificate of Suitability (CEP) or equivalent TSE/BSE documentation for magnesium stearate.",
                        due="2026-03-01", dueText="within 90 calendar days of the date of this notice",
                        met="met", metBy="SUB-RVS-CA-0004")]),
]

# Company responses — docType "submission". The commitments review's compareTo reads these.
SUBMISSIONS = [
 dict(docId="SUB-TLV-0007", product="TLV", market=US, seq="0007", date="2025-03-07", responds="HA-L01", signer=RAMAN,
      body="Comparative dissolution profiles at pH 1.2, 4.5 and 6.8 are provided for commercial-scale batches TLV-24-031, TLV-24-032 and TLV-24-035, all manufactured with vegetable-origin magnesium stearate. The f2 similarity factor versus the registration batches is 68, 71 and 74 respectively."),
 dict(docId="SUB-ZPR-0010", product="ZPR", market=US, seq="0010", date="2025-01-15", responds="HA-L02", signer=OKAFOR,
      body="This Class 2 resubmission responds to all deficiencies in the Complete Response Letter. A nitrosamine risk assessment is provided in 3.2.P.5.6, together with confirmatory testing for N-nitroso-ziprenolol on batches ZPR-23-004, ZPR-23-005 and ZPR-23-007; all results were below the limit of quantitation (0.03 ppm)."),
 dict(docId="SUB-ZPR-EU-0003", product="ZPR", market=EU, seq="0003", date="2025-05-28", responds="HA-L03", signer=LINDQVIST,
      body="Major Objection 1: asbestos test results for talc lots T-2209, T-2214 and T-2301 by the Ph. Eur. 0438 method are provided; all complied. Major Objection 2: the elemental impurities risk assessment for the film-coat components is in progress at the coating supplier and will be provided with the Day 180 responses."),
 dict(docId="SUB-RVS-CA-0001", product="RVS", market=CA, seq="0001", date="2024-10-15", responds="HA-L04", signer=TREMBLAY,
      body="Bilingual inner and outer labels and the certified Product Information document are enclosed in Module 1.3."),
 dict(docId="SUB-ZPR-EU-0006", product="ZPR", market=EU, seq="0006", date="2026-02-20", responds="HA-L10", signer=LINDQVIST,
      body="The updated hypromellose specification (substitution type 2910, nominal viscosity 5 mPa·s) and batch data for lots H5-2511 and H5-2602 are provided in 3.2.P.4.1."),
 dict(docId="SUB-NXF-0011", product="NXF", market=US, seq="0011", date="2026-04-08", responds="HA-L11", signer=None,
      body="Revised carton and container labels with the corrected “Rx only” statement are provided in Module 1.14.1."),
 dict(docId="SUB-RVS-CA-0004", product="RVS", market=CA, seq="0004", date="2026-02-25", responds="HA-L12", signer=TREMBLAY,
      body="The EDQM Certificate of Suitability R1-CEP 2019-114-Rev 02 for vegetable-origin magnesium stearate is enclosed in Module 3.2.R."),
]

# ─────────────────────── Approval letters (7) ───────────────────────
STAB_COMMIT = {
 "TLV": "continue the registration stability study STP-TLV-001 through 36 months and place the first three commercial-scale batches on long-term stability at 25 °C/60% RH under protocol STP-TLV-005, reporting results in each Annual Report",
 "ZPR": "continue long-term stability testing of the three primary batches under protocol STP-ZPR-002 through 48 months and submit the data in the Annual Report",
 "NXF": "place the first three commercial batches on long-term stability under protocol STP-NXF-003, in both upright and inverted orientations, and report results annually",
 "RVS": "place one production batch of each strength (5 mg and 20 mg) on long-term stability annually under protocol STP-RVS-004",
}

APPROVALS = [
 dict(docId="AP-TLV-0001", product="TLV", app="NDA 214567", date="2023-05-18", refs=["0001"], kind="NDA approval", stab=True),
 dict(docId="AP-TLV-0006", product="TLV", app="NDA 214567", date="2024-03-14", refs=["0006"], kind="Supplement S-003 approval", stab=False,
      what="the change to vegetable-origin magnesium stearate and the revised excipient specification"),
 dict(docId="AP-ZPR-0010", product="ZPR", app="NDA 215902", date="2025-07-15", refs=["0010"], kind="NDA approval", stab=True),
 dict(docId="AP-NXF-0001", product="NXF", app="NDA 216330", date="2022-11-02", refs=["0001"], kind="NDA approval", stab=True),
 dict(docId="AP-NXF-0009", product="NXF", app="NDA 216330", date="2025-08-20", refs=["0009"], kind="Supplement S-006 approval", stab=False,
      what="the consolidated excipient specification including the super-refined polysorbate 80 requirement"),
 dict(docId="AP-RVS-0001", product="RVS", app="NDA 217118", date="2024-01-10", refs=["0001"], kind="NDA approval", stab=True),
 dict(docId="AP-RVS-0015", product="RVS", app="NDA 217118", date="2026-07-02", refs=["0013", "0015"], kind="Supplement S-004 approval", stab=False,
      what="the restructured excipient specification and the revised description of the crospovidone grade"),
]

# ─────────────────────── Stability (5 protocols, 2 amendments, 2 deviations, 1 report) ───────────────────────
STD_CRIT = [("Assay", "95.0–105.0% of label claim"), ("Total impurities", "Not more than 1.0%"),
            ("Dissolution", "Q = 80% at 30 minutes"), ("Water content", "Not more than 3.0% w/w")]

PROTOCOLS = [
 dict(docId="STP-TLV-001", protocolNo="STP-TLV-001", studyNo="STB-21-014", product="TLV", date="2021-03-02",
      title="Registration stability protocol, Tolvarin 10 mg tablets",
      storage=[("Long-term", "25 °C ± 2 °C / 60% RH ± 5% RH"), ("Accelerated", "40 °C ± 2 °C / 75% RH ± 5% RH")],
      timepoints={"Long-term": "0, 3, 6, 9, 12, 18, 24, 36 months", "Accelerated": "0, 3, 6 months"},
      criteria=STD_CRIT,
      bracketing="Bracketing and matrixing are not applied. The study uses a full design: a single strength in a single pack (HDPE bottle, 30 count), with every batch tested at every timepoint.",
      batches="TLV-20-101, TLV-20-102, TLV-20-104"),
 dict(docId="STP-ZPR-002", protocolNo="STP-ZPR-002", studyNo="STB-22-031", product="ZPR", date="2022-05-11",
      title="Registration stability protocol, Ziprenol 25 mg film-coated tablets",
      storage=[("Long-term", "25 °C ± 2 °C / 60% RH ± 5% RH"), ("Long-term (Zone IVb)", "30 °C ± 2 °C / 75% RH ± 5% RH"),
               ("Accelerated", "40 °C ± 2 °C / 75% RH ± 5% RH")],
      timepoints={"Long-term": "0, 3, 6, 9, 12, 18, 24, 36, 48 months", "Long-term (Zone IVb)": "0, 3, 6, 9, 12, 18, 24, 36 months",
                  "Accelerated": "0, 3, 6 months"},
      criteria=[("Assay", "95.0–105.0% of label claim"), ("N-nitroso-ziprenolol", "Not more than 26.5 ng/day"),
                ("Total impurities", "Not more than 1.5%"), ("Dissolution", "Q = 80% at 30 minutes")],
      bracketing="Bracketing is applied across blister pack sizes: the 14-count and 90-count packs are tested and bracket the 28-count and 56-count packs. This is justified under ICH Q1D because all pack sizes use the same PVC/PVdC/aluminium blister material, the same cavity geometry and the same tablet, so the extremes represent the intermediate sizes.",
      batches="ZPR-22-011, ZPR-22-012, ZPR-22-015"),
 dict(docId="STP-NXF-003", protocolNo="STP-NXF-003", studyNo="STB-20-007", product="NXF", date="2020-09-14",
      title="Registration stability protocol, Nexafor 50 mg/5 mL oral solution",
      storage=[("Long-term", "25 °C ± 2 °C / 60% RH ± 5% RH, upright and inverted"),
               ("Accelerated", "40 °C ± 2 °C / NMT 25% RH, upright and inverted")],
      timepoints={"Long-term": "0, 3, 6, 9, 12, 18, 24, 36 months", "Accelerated": "0, 1, 3, 6 months"},
      criteria=[("Assay", "95.0–105.0% of label claim"), ("NXF-ox1", "Not more than 0.5%"),
                ("pH", "4.2–4.8"), ("Sodium benzoate content", "80.0–110.0% of label claim")],
      bracketing="Bracketing is applied across fill volumes: the 60 mL and 240 mL presentations are tested and bracket the 120 mL presentation. This is justified under ICH Q1D because all presentations use the same amber PET bottle resin and closure, and the headspace-to-fill ratio of the 120 mL presentation lies between the two extremes.",
      batches="NXF-20-001, NXF-20-002, NXF-20-003"),
 dict(docId="STP-RVS-004", protocolNo="STP-RVS-004", studyNo="STB-23-002", product="RVS", date="2023-01-09",
      title="Registration stability protocol, Rivastel orodispersible tablets 5 mg, 10 mg, 20 mg",
      storage=[("Long-term", "25 °C ± 2 °C / 60% RH ± 5% RH"), ("Accelerated", "40 °C ± 2 °C / 75% RH ± 5% RH")],
      timepoints={"Long-term": "0, 3, 6, 9, 12, 18, 24, 36 months", "Accelerated": "0, 3, 6 months"},
      criteria=[("Assay", "95.0–105.0% of label claim"), ("Total impurities", "Not more than 1.0%"),
                ("Disintegration", "Not more than 30 seconds"), ("Water content", "Not more than 4.0% w/w")],
      bracketing=None,  # PLANT: bracketing used, no justification anywhere
      bracketingUse="Only the 5 mg and 20 mg strengths are placed on stability; the 10 mg strength is bracketed.",
      batches="RVS-22-501, RVS-22-502, RVS-22-503 (5 mg); RVS-22-601, RVS-22-602, RVS-22-603 (20 mg)"),
 dict(docId="STP-TLV-005", protocolNo="STP-TLV-005", studyNo="STB-23-019", product="TLV", date="2023-06-26",
      title="Post-approval commitment stability protocol, Tolvarin 10 mg tablets, commercial batches",
      storage=[("Long-term", "25 °C ± 2 °C / 60% RH ± 5% RH")],
      timepoints={"Long-term": "0, 3, 6, 9, 12, 18, 24, 36, 48 months"},
      criteria=STD_CRIT,
      bracketing="Bracketing and matrixing are not applied; each of the three commercial batches is fully tested at every timepoint.",
      batches="first three commercial batches"),
]

AMENDMENTS = [
 dict(docId="STP-TLV-001-A1", protocolNo="STP-TLV-001", studyNo="STB-21-014", product="TLV", date="2022-08-03", number=1,
      reason="Significant change in dissolution was observed at the 6-month accelerated timepoint.",
      change="An intermediate storage condition of 30 °C ± 2 °C / 65% RH ± 5% RH is added, with testing at 0, 6, 9 and 12 months.",
      addStorage=("Intermediate", "30 °C ± 2 °C / 65% RH ± 5% RH"), addTimepoints=("Intermediate", "0, 6, 9, 12 months")),
 dict(docId="STP-NXF-003-A1", protocolNo="STP-NXF-003", studyNo="STB-20-007", product="NXF", date="2025-09-15", number=1,
      reason="Support for the proposed 48-month shelf life.",
      change="The 36-month long-term timepoint is replaced by a 48-month timepoint. All other timepoints are unchanged.",
      replaceTimepoints=("Long-term", "0, 3, 6, 9, 12, 18, 24, 48 months")),  # PLANT: amendment changes a timepoint
]

DEVIATIONS = [
 dict(docId="DEV-2025-0142", protocolNo="STP-ZPR-002", studyNo="STB-22-031", product="ZPR", date="2025-03-04",
      title="Late pull of 6-month Zone IVb samples",
      desc="The 6-month samples stored at 30 °C/75% RH for batch ZPR-22-012 were pulled and tested 9 days after the scheduled date because of a chamber maintenance shutdown.",
      impact="Assessed as no impact: the pull window in the protocol is ± 14 days for timepoints of 6 months and beyond.",
      capa="CAPA-25-077: chamber maintenance to be scheduled outside pull windows."),
 dict(docId="DEV-2026-0031", protocolNo="STP-RVS-004", studyNo="STB-23-002", product="RVS", date="2026-02-17",
      title="Out-of-trend assay result at 9 months, 20 mg",
      desc="Assay for batch RVS-22-602 (20 mg) at 9 months, 25 °C/60% RH, was 96.1% against a trend projection of 98.4%. The result is within specification but outside the 95% prediction interval.",
      impact="Laboratory investigation found no assignable cause. Additional 10-month pull scheduled; trend to be reassessed at 12 months.",
      capa="CAPA-26-012: add a statistical trending review at each pull for the 20 mg strength."),
]

STUDY_REPORTS = [
 dict(docId="SR-STB-21-014-24M", protocolNo="STP-TLV-001", studyNo="STB-21-014", product="TLV", date="2023-04-12",
      title="Interim stability report, 24 months, Tolvarin 10 mg tablets (study STB-21-014)",
      deviations=["A temperature excursion to 27.1 °C for 4 hours occurred in the 25 °C/60% RH chamber on 14 October 2022 (deviation DEV-2022-0388); assessed as no impact on product quality."]),
]
