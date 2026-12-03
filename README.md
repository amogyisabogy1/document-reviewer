# Bulk document review for regulatory affairs

Pick a review template and a set of documents. The app returns a grid of answers, and each answer is cited to a quote
that code has checked against the source PDF. [SUMMARY.md](SUMMARY.md) is the one-page summary of the design and its
tradeoffs.

## Run it

Needs Node 22.18+ and Python 3.9+. Reading scanned PDFs that you upload uses Apple Vision OCR, so it needs macOS
(with the Xcode command line tools); everything else runs anywhere.

```sh
npm ci
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python -I scripts/parse_corpus.py   # builds the document library from corpus/uploads (about 2 minutes)
npm run build && npm start
```

Open **http://127.0.0.1:5180**.

No API key is needed to view the results. To run Claude on new reviews or uploads, copy `.env.example` to `.env` and
set `ANTHROPIC_API_KEY`. Without a key, new runs use an offline test model.

## Where the outputs are

Open the **Reviews** tab. It holds one finished review for each of the three tasks:

- **CMC:** excipient grade, justification, guidance, spec check across 40 sections
- **HA letters:** commitment, due date, met, owner across 120 letters
- **Stability:** 6 questions across 15 protocols

Click any cell to open the source page with its quote highlighted.

## Check the numbers

```sh
npm run fixtures && npm test && npm run eval   # accuracy against outside answer keys, offline
node scripts/verify-citations.ts               # re-checks every shipped citation against the PDFs
```

More detail (command line, project layout, Postgres scaffolding): [DETAILS.md](DETAILS.md).
