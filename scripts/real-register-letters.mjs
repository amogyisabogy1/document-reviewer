// Add the 88 openFDA letters through the app's upload flow: stage, process (parse + proposal), confirm.
import { readFileSync, writeFileSync } from "node:fs";
const B = "http://127.0.0.1:5180", DIR = process.env.HOME + "/ra-review/corpus/real/crl-120";
const all = (r => r.results ?? r)(JSON.parse(readFileSync(process.env.HOME + "/ra-review/corpus/real/fda/openfda-crl-all.json", "utf8")));
const sel = JSON.parse(readFileSync(`${DIR}/selection.json`, "utf8"));
const post = async (u, b) => (await fetch(B + u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) })).json();
const staged = [];
for (const s of sel) {
  const name = s.file.replace(/\s+/g, "-");
  const r = await (await fetch(`${B}/api/uploads?filename=${encodeURIComponent(name)}`, { method: "POST", body: readFileSync(`${DIR}/ready/${s.file}`) })).json();
  if (r.duplicateOf) console.log("duplicate", s.file, r.duplicateOf);
  staged.push({ ...s, docId: r.docId, dup: !!r.duplicateOf });
}
console.log("staged", staged.length);
let t = Date.now();
const proc = await post("/api/uploads/process", { docIds: staged.filter((s) => !s.dup).map((s) => s.docId), model: "anthropic" });
console.log(`processed ${proc.length} in ${((Date.now() - t) / 1000).toFixed(0)} s; errors: ${proc.filter((p) => p.error).map((p) => p.docId + ": " + p.error).join("; ") || "none"}`);
const byId = Object.fromEntries(proc.map((p) => [p.docId, p]));
const items = staged.filter((s) => !s.dup && byId[s.docId] && !byId[s.docId].error).map((s) => {
  const rec = all.find((r) => r.file_name === s.file);
  const type = /BLA/i.test(JSON.stringify(rec?.application_number ?? "")) ? "BLA" : /NDA/i.test(JSON.stringify(rec?.application_number ?? "")) ? "NDA" : s.type;
  const [m, d, y] = s.date.split("/");
  const f = byId[s.docId].fields ?? {};
  return { docId: s.docId, fields: { ...f, docVersion: "1.0", docType: "ha-letter", market: "United States",
    applicationNumber: `${type} ${s.app}`, productCode: `${type}${s.app}`, submissionDate: `${y}-${m}-${d}`,
    title: `Complete Response Letter, ${type} ${s.app}, ${s.company}`, product: f.product || `${type} ${s.app}` } };
});
t = Date.now();
const conf = await post("/api/uploads/confirm", { items });
console.log(`confirmed ${conf.length} in ${((Date.now() - t) / 1000).toFixed(1)} s`);
const propType = proc.filter((p) => p.fields?.docType && p.fields.docType !== "ha-letter").map((p) => `${p.docId}: ${p.fields.docType}`);
console.log("proposals that did not say ha-letter:", propType.length, propType.slice(0, 5).join("; "));
writeFileSync(`${DIR}/registered.json`, JSON.stringify(items.map((i) => ({ docId: i.docId, ...i.fields })), null, 1));
