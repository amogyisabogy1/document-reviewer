// Delete flow test: creates two throwaway reviews on the offline test model (free), deletes one from the list (after a cancel) and one
// from its own page, and checks they end up in data/trash. Touches nothing else.
import { webkit } from "playwright";
import { existsSync, readdirSync } from "node:fs";
const B = "http://127.0.0.1:5180";
const post = (u, b) => fetch(B + u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.json());
const make = async (name) => {
  const r = await post("/api/reviews", { templateId: "ha-commitments", name, documents: { from: "upload", docIds: ["UP-CRL-BLA761311-20260629-REDACTED"] }, uploaded: [], model: "mock" });
  for (let i = 0; i < 60; i++) { const j = await (await fetch(`${B}/api/jobs/${r.jobId}`)).json(); if (j.phase === "done") break; await new Promise((s) => setTimeout(s, 250)); }
  return r.id;
};
const a = await make("ZZ throwaway delete test A"), b2 = await make("ZZ throwaway delete test B");
const listed = async () => (await (await fetch(`${B}/api/reviews`)).json()).map((x) => x.instance.id);
const br = await webkit.launch(); const p = await br.newPage({ viewport: { width: 1440, height: 1000 } });
const errs = []; p.on("pageerror", (e) => errs.push(e.message));
let ok = true; const check = (name, cond) => { ok &&= cond; console.log(`${cond ? "✓" : "✗"} ${name}`); };

await p.goto(`${B}/#/reviews`, { waitUntil: "networkidle" });
const rowA = p.locator("tr", { hasText: "ZZ throwaway delete test A" });
await rowA.getByRole("button", { name: /Delete ZZ throwaway delete test A/ }).click();
check("confirm dialog says what happens", await p.getByText("Its documents stay in the library").isVisible());
await p.getByRole("button", { name: "Cancel" }).click(); await p.waitForTimeout(300);
check("cancel keeps the review", (await listed()).includes(a));
await rowA.getByRole("button", { name: /Delete ZZ throwaway delete test A/ }).click();
await p.getByRole("button", { name: "Delete review" }).click(); await p.waitForTimeout(800);
check("delete from list removes it", !(await listed()).includes(a) && !(await rowA.count()));

await p.goto(`${B}/#/reviews/${b2}`, { waitUntil: "networkidle" }); await p.waitForTimeout(500);
await p.getByRole("button", { name: /Delete ZZ throwaway delete test B/ }).click();
await p.getByRole("button", { name: "Delete review" }).click(); await p.waitForTimeout(800);
check("delete from review page returns to the list", p.url().endsWith("#/reviews"));
check("and removes it", !(await listed()).includes(b2));

const trash = readdirSync("data/trash");
check("both are in data/trash with their runs", [a, b2].every((id) => { const d = trash.find((t) => t.startsWith(id)); return d && existsSync(`data/trash/${d}/${id}.json`) && readdirSync(`data/trash/${d}/runs`).length === 1; }));
check("no page errors", errs.length === 0);
await br.close(); process.exit(ok ? 0 : 1);
