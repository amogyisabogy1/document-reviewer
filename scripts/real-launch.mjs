// Launch a review the way the launch page does: preflight the chosen documents, then launch with a spending cap.
// node scripts/real-launch.mjs <templateId> <name> <maxCostUSD> <docId,docId,...>
const B = process.env.BASE ?? "http://127.0.0.1:5180";
const [templateId, name, cap, ids] = process.argv.slice(2);
const post = async (u, b) => (await fetch(B + u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) })).json();
const picked = ids.split(",");
const pre = await post("/api/preflight", { templateId, picked });
if (pre.error || !pre.units) { console.error(pre); process.exit(1); }
console.log(`${name}: ${pre.units.length} documents ready; ${pre.note ?? ""}`);
const r = await post("/api/reviews", { templateId, name, documents: pre.documents, uploaded: [], model: "anthropic", maxCostUSD: Number(cap) });
console.log(JSON.stringify(r));
