// An index built up file by file (scripts/parse_corpus.py --incremental) must equal one built from scratch.
// Builds a small library from the synthetic fixtures in steps: add files, add a duplicate copy, add then remove a
// file, change metadata, add a corrupt file. Then builds the same final library in one full pass and compares every
// table row for row, plus the keyword search index.
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const SRC = "fixtures/corpus";
const PY = ".venv/bin/python";
type Entry = { path: string; docId: string; title?: string };

test("incremental parsing gives the same index as a full rebuild", { skip: !existsSync(join(SRC, "manifest.json")) || !existsSync(PY) }, () => {
  const all: Entry[] = JSON.parse(readFileSync(join(SRC, "manifest.json"), "utf8")).files;
  const pdfs = all.filter((e) => e.path.endsWith(".pdf") && existsSync(join(SRC, e.path)) && !e.path.includes("-draft"));
  const [f0, f1, f2, f3, f4, gone] = pdfs;
  const corrupt = "submissions/nda214567/0001/m3/32p4-contr-excip/TLV-US-P4-0001-draft.pdf";
  const T = mkdtempSync(join(tmpdir(), "ra-incr-"));
  const env = (corpus: string, db: string) => ({ ...process.env, RA_CORPUS: corpus, RA_INDEX: db, RA_PAGES: join(T, "pages") });
  const put = (corpus: string, rel: string, as = rel) => { mkdirSync(dirname(join(corpus, as)), { recursive: true }); copyFileSync(join(SRC, rel), join(corpus, as)); };
  const manifest = (corpus: string, files: Entry[]) => writeFileSync(join(corpus, "manifest.json"), JSON.stringify({ files }));
  const parse = (corpus: string, db: string, incremental: boolean) =>
    execFileSync(PY, ["-I", "scripts/parse_corpus.py", ...(incremental ? ["--incremental"] : [])], { env: env(corpus, db), encoding: "utf8" });

  try {
    const finalMeta = [{ ...f0, title: "Renamed after confirmation" }, f1, f2, f3, f4];
    // Built up step by step.
    const inc = join(T, "inc"), incDb = join(T, "inc.sqlite");
    for (const f of [f0, f1, f2]) put(inc, f.path);
    manifest(inc, [f0, f1, f2, f3, f4, gone]);
    parse(inc, incDb, true); // no index yet: first build
    put(inc, f3.path); put(inc, f4.path); put(inc, f1.path, "copies/duplicate-of-f1.pdf");
    assert.match(parse(inc, incDb, true), /mode: incremental .*parsed: 2/);
    put(inc, gone.path); parse(inc, incDb, true);
    rmSync(join(inc, gone.path));
    assert.match(parse(inc, incDb, true), /removed: 1/);
    manifest(inc, finalMeta);
    assert.match(parse(inc, incDb, true), /parsed: 0 .*metadata updated: 1/);
    put(inc, corrupt);
    assert.match(parse(inc, incDb, true), /failed: 1/);

    // The same final library in one full pass.
    const full = join(T, "full"), fullDb = join(T, "full.sqlite");
    for (const f of [f0, f1, f2, f3, f4]) put(full, f.path);
    put(full, f1.path, "copies/duplicate-of-f1.pdf"); put(full, corrupt);
    manifest(full, finalMeta);
    assert.match(parse(full, fullDb, false), /mode: full/);

    const a = new DatabaseSync(incDb), b = new DatabaseSync(fullDb);
    for (const t of ["documents", "doc_text", "pages", "chunks", "words", "parse_failures", "ectd_leaves"]) {
      const rows = (db: DatabaseSync) => db.prepare(`SELECT * FROM ${t}`).all().map((r) => JSON.stringify(r)).sort();
      assert.deepEqual(rows(a), rows(b), `table ${t} differs`);
    }
    assert.equal((a.prepare("SELECT title FROM documents WHERE docId = ?").get(f0.docId) as { title: string }).title, "Renamed after confirmation");
    assert.match((a.prepare("SELECT paths FROM documents WHERE docId = ?").get(f1.docId) as { paths: string }).paths, /duplicate-of-f1/);
    for (const db of [a, b]) db.exec("INSERT INTO chunks_fts (chunks_fts) VALUES ('integrity-check')");
    const words = (a.prepare("SELECT text FROM chunks").all() as { text: string }[]).flatMap((r) => r.text.match(/[a-z]{6,}/gi) ?? []).slice(0, 40);
    for (const w of new Set(words)) {
      const hits = (db: DatabaseSync) => (db.prepare("SELECT c.id FROM chunks_fts f JOIN chunks c ON c.rowid = f.rowid WHERE chunks_fts MATCH ?")
        .all(`"${w}"`) as { id: string }[]).map((r) => r.id).sort();
      assert.deepEqual(hits(a), hits(b), `search for "${w}" differs`);
    }
    a.close(); b.close();
  } finally {
    rmSync(T, { recursive: true, force: true });
  }
});
