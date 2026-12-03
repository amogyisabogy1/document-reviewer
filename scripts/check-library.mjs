// End-to-end check that the library is dynamic, through the running server's own endpoints:
// add a real PDF, confirm its metadata, see it everywhere the library is used, edit it, run a review on it,
// then put the library back exactly as it was.
// Usage: node scripts/check-library.mjs [pdf]   (server on BASE, default http://127.0.0.1:5180)
// Metadata is proposed by Claude when the server has a key (one small call); the review runs on the free test model.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";

const B = process.env.BASE ?? "http://127.0.0.1:5180";
const PDF = process.argv[2] ?? "corpus/real/epar-src/wakix-pi.pdf";
const DUP = "corpus/real/approval-extra/761258-approval.pdf"; // already in the library
const ANCHOR = "UP-WAKIX-QUALITY"; // its CMC comparison looks up Wakix product information in the library
const get = async (u) => (await fetch(B + u)).json();
const post = async (u, b) => (await fetch(B + u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) })).json();
const upload = async (path, name) => (await fetch(`${B}/api/uploads?filename=${encodeURIComponent(name)}`, { method: "POST", body: readFileSync(path) })).json();
let ok = true;
const check = (name, cond, extra = "") => { ok &&= !!cond; console.log(`${cond ? "✓" : "✗"} ${name}${extra ? `  (${extra})` : ""}`); };
const timed = async (f) => { const t = Date.now(); const r = await f(); return [r, ((Date.now() - t) / 1000).toFixed(1) + " s"]; };
const lookup = async () => {
  const pre = await post("/api/preflight", { templateId: "cmc-excipients-eu-epar-test", picked: [ANCHOR] });
  return pre.units?.[0]?.lookups?.find((l) => l.questionId === "vsPI");
};

const before = await get("/api/docs");
const metaBefore = await get("/api/meta");
const lookBefore = await lookup();
console.log(`library: ${before.length} documents; Wakix product information lookup: ${lookBefore?.status} ${lookBefore?.docs?.join(", ") ?? ""}\n`);

// 1. Stage: new bytes get a new id; the same bytes twice, or bytes already in the library, are recognised.
const staged = await upload(PDF, "wakix-product-information.pdf");
check("a new PDF is staged with its own id", staged.docId && !staged.duplicateOf, staged.docId);
const again = await upload(PDF, "wakix-again.pdf");
check("the same file dropped twice is recognised", again.duplicateOf === staged.docId);
const dup = await upload(DUP, "penpulimab-approval.pdf");
check("a file already in the library is recognised as that document", before.some((d) => d.docId === dup.duplicateOf), dup.duplicateOf);
const id = staged.docId;
let reviewId;
try {
  // 2. Parse and propose metadata (incremental: only this file is parsed).
  const [proc, tProc] = await timed(() => post("/api/uploads/process", { docIds: [id], model: metaBefore.models[0] }));
  const p = proc[0];
  check("parsed and metadata proposed", p && !p.error && p.fields?.docType, `${tProc}, ${p?.pageCount} pages, proposed by ${p?.proposedBy}: ${p?.fields?.docType} / ${p?.fields?.productCode} / ${p?.fields?.market}`);

  // 3. A person confirms (here: the proposal, with the type and product made explicit).
  const fields = { ...p.fields, docType: "product-information", productCode: "WAKIX", product: p.fields.product ?? "Wakix (pitolisant)", market: "European Union" };
  const [conf, tConf] = await timed(() => post("/api/uploads/confirm", { items: [{ docId: id, fields }] }));
  check("confirmed metadata is stored", conf[0]?.docType === "product-information" && conf[0]?.productCode === "WAKIX", tConf);

  // 4. It now appears everywhere the library is used, without a restart.
  const after = await get("/api/docs");
  check("the library lists it", after.length === before.length + 1 && after.some((d) => d.docId === id), `${after.length} documents`);
  check("filtering by type finds it", (await get("/api/docs?docType=product-information")).some((d) => d.docId === id));
  check("filtering by product finds it", (await get("/api/docs?productCode=WAKIX")).some((d) => d.docId === id));
  const src = await get(`/api/source?docId=${id}&docVersion=1.0&page=2`);
  check("its pages can be opened in the source viewer", (src.text ?? "").length > 200, `page 2: ${(src.text ?? "").length} characters`);
  const look = await lookup();
  check("reviews see it: the Wakix comparison now finds two product information documents and asks which one",
    look?.status === "ambiguous" && (look.candidates ?? look.docs).includes(id), `${look?.status}: ${(look?.candidates ?? look?.docs)?.join(", ")}`);

  // 5. Editing metadata updates in place.
  const [, tEdit] = await timed(() => post("/api/uploads/confirm", { items: [{ docId: id, fields: { ...fields, title: "Wakix product information (full SmPC)" } }] }));
  check("an edited title shows at once", (await get("/api/docs")).find((d) => d.docId === id)?.title === "Wakix product information (full SmPC)", tEdit);

  // 6. A review can be launched on it (free test model) and its answers cite it.
  const r = await post("/api/reviews", { templateId: "ha-commitments", name: "ZZ library check", documents: { from: "upload", docIds: [id] }, uploaded: [id], model: "mock" });
  reviewId = r.id;
  for (let i = 0; i < 1200; i++) { const j = await get(`/api/jobs/${r.jobId}`); if (j.phase === "done" || j.phase === "failed") break; await new Promise((s) => setTimeout(s, 250)); }
  const run = await get(`/api/runs/${(await get(`/api/reviews/${reviewId}/runs`))[0]?.runId}`);
  const cites = Object.values(run.cells ?? {}).flatMap((row) => Object.values(row)).flatMap((c) => c.citations ?? []);
  check("a review runs on it and its answers cite it", cites.length > 0 && cites.every((c) => c.docId === id), `${cites.length} citations`);
} finally {
  // 7. Put everything back: the review to trash, the upload out of the library.
  if (reviewId) await fetch(`${B}/api/reviews/${reviewId}`, { method: "DELETE" });
  const reg = JSON.parse(readFileSync("corpus/uploads/uploads.json", "utf8"));
  const entry = reg.files.find((f) => f.docId === id);
  if (entry) {
    reg.files = reg.files.filter((f) => f.docId !== id);
    writeFileSync("corpus/uploads/uploads.json", JSON.stringify(reg, null, 2));
    mkdirSync("data/trash/library-check", { recursive: true });
    if (existsSync(`corpus/${entry.path}`)) renameSync(`corpus/${entry.path}`, `data/trash/library-check/${id}-${Date.now()}.pdf`);
    execFileSync(".venv/bin/python", ["-I", "scripts/parse_corpus.py", "--incremental"]);
  }
}
const end = await get("/api/docs");
const lookEnd = await lookup();
check("afterwards the library is as it was", end.length === before.length && !end.some((d) => d.docId === id), `${end.length} documents`);
check("and the Wakix comparison resolves as before", lookEnd?.status === lookBefore?.status && String(lookEnd?.docs) === String(lookBefore?.docs), `${lookEnd?.status}`);
process.exit(ok ? 0 : 1);
