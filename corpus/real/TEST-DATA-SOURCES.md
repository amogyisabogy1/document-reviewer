# Outside answer keys for the real data (downloaded 2 Dec 2026)

| Folder | Source | Use as a key for |
|---|---|---|
| `dailymed/` | DailyMed SPL XML for the 10 FDA products (`spls-NDA*.json` lookups, `NDA*.spl.xml`), parsed into `inactive-ingredients.json` (inactive ingredients with UNII codes, plus label storage text) | CMC excipient lists; US storage conditions |
| `pmr/` | FDA postmarketing requirements and commitments database (fda.gov/media/71024), `pmrpmc_commitments.txt`, tilde separated | HA commitments: description, due date, status. CMC commitments are left out of this database by FDA (proprietary) |
| `crl-extra/` | The 2 CRLs linked from arca.inc not already in `crl/`: NDA 209531, NDA 205508 (download.open.fda.gov) | More letters |
| `lifesci-diamond/` | arca.inc LifeSci Diamond benchmark, public 10 tasks (CC BY 4.0). Fictional documents, specialist-reviewed rubrics. `cross-document-consistency-03` (DS spec vs batch analyses vs justification), `-04` (P.1 composition, P.7, P.8.1, P.8.3 vs USPI 2/3/11/16) | Spec contradiction and stability consistency with a reviewed key. Carries a canary: never use for training |
| `arca-data/` | arca `crl-quality-topics.csv`: 173 letters flagged by quality topic (keyword matched) | Weak check that CRL request lists cover the right topics |

DailyMed caveats: 212782 (Shilpa bortezomib) SPL has no structured inactive ingredients. The 215212 meropenem SPL is the WG Critical Care listing and says sodium carbonate; the label PDF in fda/215212 says "sodium bicarbonate, anhydrous" and later "sodium as sodium carbonate", so the source itself is inconsistent.

## Added for the real-data test reviews (2 Dec 2026)

- `approval-extra/`: Drugs@FDA approval letters for BLA 761258 (penpulimab, approved 23 Apr 2025) and BLA 761338
  (Steqeyma, approved 17 Dec 2024), so "Met?" on those pilot letters has evidence in the library.
- `crl-extra/*-searchable.pdf`: the two extra CRLs after Apple Vision OCR (both were scans).
- `answer-key.json`: compiled by `scripts/compile_real_keys.py`. Omlonti (215092) has no excipient key: its DailyMed
  record lists 3 of the label's inactive ingredients. Rizafilm has no storage key: its DailyMed record is a
  repackager's and has no storage text. Bortezomib (212782) has no excipient key: no structured list.
- Library change: the 2020 bortezomib letter (`UP-212782ORIG1S000OTHERACTIONLTRS-2`) now has product code BORTEZOMIB,
  like the other bortezomib files, so its later approval letter is found.

## Added for the brief-size reviews (2 Dec 2026)

Every file below is in the app's library (`corpus/uploads`), added through the app's upload flow. The sources are
kept here so the sets can be rebuilt; this folder is not shipped.

- `crl-120/`: 88 more FDA complete response letters from openFDA (open.fda.gov/data/crl; PDFs at
  `https://download.open.fda.gov/crl/<file>`), listed with their openFDA records in `crl-120/selection.json`.
  Chosen from `fda/openfda-crl-all.json`: newest first, one per application, skipping applications already in the
  library, 44 later approved and 44 not, dated 2022 to 2026. `raw/` is as downloaded; `ready/` has an OCR text layer
  on image-only pages (59 files, `OCR_MIN_CHARS=20 scripts/ocr/ocr_pdf.py`). Registered by
  `scripts/real-register-letters.mjs` with company, date and application number from the openFDA record.
- `epar-src/` and `epar/`: 16 more EMA medicines (rinvoq, skyrizi, evrysdi, wegovy, mounjaro, jyseleca, lumykras,
  tepmetko, livtencity, cibinqo, kaftrio, leqvio, beyfortus, bimzelx, calquence, retsevmo) from ema.europa.eu:
  the public assessment report and product information, fetched by `scripts/real/fetch_epars.py` and cut by
  `scripts/real/extract_epar.py` into the "Quality aspects" section and the SmPC 6.1 list of excipients. Registered
  by `scripts/real-register-epars.mjs`. Their excipient and shelf-life keys come from the full SmPC.
- The 9 FDA product quality reviews were added earlier from Drugs@FDA review packages (accessdata.fda.gov).
