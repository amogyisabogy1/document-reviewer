// Render the built UI in a simulated browser against the running server, route by route,
// and report any JavaScript error. Usage: node test/ui/smoke.mjs [route ...]
import { JSDOM } from "jsdom";
import { readFileSync, readdirSync } from "node:fs";
import { pathToFileURL } from "node:url";

const BASE = (process.env.BASE ?? "http://127.0.0.1:5180").replace(/\/$/, "");
const routes = process.argv.slice(2).length ? process.argv.slice(2) : ["#/", "#/reviews", "#/templates"];
const dom = new JSDOM(`<!doctype html><html><body><div id="root"></div></body></html>`, { url: `${BASE}/${routes[0]}`, pretendToBeVisual: true });
const w = dom.window;
const errors = [];
w.addEventListener("error", (e) => errors.push(`window.onerror: ${e.error?.stack ?? e.message}`));
w.addEventListener("unhandledrejection", (e) => errors.push(`unhandled rejection: ${e.reason?.stack ?? e.reason}`));
const origErr = console.error;
console.error = (...a) => { errors.push("console.error: " + a.map(String).join(" ").slice(0, 600)); };
for (const k of ["window", "document", "navigator", "location", "history", "HTMLElement", "Node", "Element", "getComputedStyle",
  "requestAnimationFrame", "cancelAnimationFrame", "MutationObserver", "addEventListener", "removeEventListener", "Event", "CustomEvent",
  "KeyboardEvent", "MouseEvent", "DocumentFragment", "SVGElement", "HTMLInputElement", "File", "FileList", "DOMParser", "matchMedia", "scrollTo"]) {
  try { Object.defineProperty(globalThis, k, { value: w[k] ?? (k === "matchMedia" ? () => ({ matches: false, addListener() {}, removeListener() {} }) : w[k]), configurable: true, writable: true }); } catch {}
}
globalThis.window.scrollTo = () => {};
w.Element.prototype.scrollIntoView = function () {}; // not implemented in jsdom; real browsers have it
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
w.ResizeObserver = globalThis.ResizeObserver;
const realFetch = globalThis.fetch;
globalThis.fetch = w.fetch = async (u, init) => {
  const url = new URL(typeof u === "string" ? u : u.url, BASE);
  if (url.protocol === "file:") {
    const path = url.pathname.startsWith("/assets/") ? "dist" + url.pathname : url.pathname;
    return new Response(readFileSync(path), { headers: { "content-type": "text/javascript" } });
  }
  return realFetch(url, init);
};

const entry = readdirSync("dist/assets").find((f) => /^index-.*\.js$/.test(f));
await import(pathToFileURL(`dist/assets/${entry}`).href);
const settle = () => new Promise((r) => setTimeout(r, 1500));
for (const route of routes) {
  w.location.hash = route;
  w.dispatchEvent(new w.HashChangeEvent("hashchange"));
  await settle();
  const text = w.document.getElementById("root").textContent.replace(/\s+/g, " ").trim();
  origErr(`\n=== ${route}\n${text.slice(0, 500)}${text.length > 500 ? " …" : ""}`);
}
origErr(`\n${errors.length ? errors.length + " ERRORS:\n" + errors.join("\n---\n") : "no errors"}`);
process.exit(errors.length ? 1 : 0);
