// Add EPAR extracts through the app's upload flow: stage, process (parse + proposal), confirm.
// node scripts/real-register-epars.mjs name [name ...]
import { readFileSync } from "node:fs";
const B = process.env.BASE ?? "http://127.0.0.1:5180", DIR = "corpus/real/epar";
const post = async (u, b) => (await fetch(B + u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) })).json();
const names = process.argv.slice(2), staged = [];
for (const n of names) for (const [kind, file] of [["quality", `${n}-quality.pdf`], ["pi", `${n}-pi-excipients.pdf`]]) {
  const r = await (await fetch(`${B}/api/uploads?filename=${file}`, { method: "POST", body: readFileSync(`${DIR}/${file}`) })).json();
  if (r.duplicateOf) console.log("already in library:", file, r.duplicateOf); else staged.push({ n, kind, docId: r.docId });
}
let t = Date.now();
const proc = await post("/api/uploads/process", { docIds: staged.map((s) => s.docId), model: "anthropic" });
console.log(`processed ${proc.length} in ${((Date.now() - t) / 1000).toFixed(0)} s; errors: ${proc.filter((p) => p.error).map((p) => p.docId + ": " + p.error).join("; ") || "none"}`);
const by = Object.fromEntries(proc.map((p) => [p.docId, p]));
const items = staged.filter((s) => by[s.docId] && !by[s.docId].error).map((s) => {
  const f = by[s.docId].fields ?? {};
  return { docId: s.docId, fields: { ...f, docVersion: "1.0", market: "European Union", productCode: s.n.toUpperCase(),
    product: f.product || s.n, docType: s.kind === "quality" ? "assessment-report-quality" : "product-information",
    title: s.kind === "quality" ? `EPAR quality aspects, ${s.n}` : `Product information, 6.1 list of excipients, ${s.n}` } };
});
const conf = await post("/api/uploads/confirm", { items });
console.log(`confirmed ${conf.length}`);
const off = proc.filter((p) => { const s = staged.find((x) => x.docId === p.docId); return p.fields?.docType !== (s.kind === "quality" ? "assessment-report-quality" : "product-information"); });
console.log("proposals with a different type:", off.map((p) => `${p.docId}: ${p.fields?.docType}`).join("; ") || "none");
