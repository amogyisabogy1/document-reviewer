// Citation verification. The model gives a chunk ID and a quote; this decides whether
// the quote is really in that chunk and, if so, exactly where.
//
// Order, per spec: normalise whitespace and case -> exact substring -> difflib ratio >= 0.95.
// The location always comes from the chunk record (page) plus the match position inside
// the chunk's own text (charStart/charEnd). Nothing about location comes from the model.
import type { Chunk } from "../schema/types.ts";

export const FUZZY_THRESHOLD = 0.95; // do not loosen

type Norm = { s: string; map: number[] }; // map[i] = index in the original string of normalised char i

/** Lowercase; collapse every whitespace run to one space; trim. Keeps a map back to the original. */
export function normalize(text: string): Norm {
  let s = "";
  const map: number[] = [];
  let pendingSpace = -1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      if (s.length && pendingSpace < 0) pendingSpace = i;
      continue;
    }
    if (pendingSpace >= 0) { s += " "; map.push(pendingSpace); pendingSpace = -1; }
    const low = ch.toLowerCase();
    for (const c of low) { s += c; map.push(i); }
  }
  return { s, map };
}

// ───────── difflib.SequenceMatcher(None, a, b, autojunk=False).ratio(), ported exactly ─────────

export function sequenceRatio(a: string, b: string): number {
  const la = a.length, lb = b.length;
  if (la + lb === 0) return 1;
  const b2j = new Map<string, number[]>();
  for (let j = 0; j < lb; j++) {
    const arr = b2j.get(b[j]);
    if (arr) arr.push(j); else b2j.set(b[j], [j]);
  }
  const longest = (alo: number, ahi: number, blo: number, bhi: number): [number, number, number] => {
    let besti = alo, bestj = blo, bestsize = 0;
    let j2len = new Map<number, number>();
    for (let i = alo; i < ahi; i++) {
      const next = new Map<number, number>();
      for (const j of b2j.get(a[i]) ?? []) {
        if (j < blo) continue;
        if (j >= bhi) break;
        const k = (j2len.get(j - 1) ?? 0) + 1;
        next.set(j, k);
        if (k > bestsize) { besti = i - k + 1; bestj = j - k + 1; bestsize = k; }
      }
      j2len = next;
    }
    while (besti > alo && bestj > blo && a[besti - 1] === b[bestj - 1]) { besti--; bestj--; bestsize++; }
    while (besti + bestsize < ahi && bestj + bestsize < bhi && a[besti + bestsize] === b[bestj + bestsize]) bestsize++;
    return [besti, bestj, bestsize];
  };
  let matches = 0;
  const queue: [number, number, number, number][] = [[0, la, 0, lb]];
  while (queue.length) {
    const [alo, ahi, blo, bhi] = queue.pop()!;
    const [i, j, k] = longest(alo, ahi, blo, bhi);
    if (k) {
      matches += k;
      if (alo < i && blo < j) queue.push([alo, i, blo, j]);
      if (i + k < ahi && j + k < bhi) queue.push([i + k, ahi, j + k, bhi]);
    }
  }
  return (2 * matches) / (la + lb);
}

/** difflib's quick_ratio: an upper bound on ratio, used to skip hopeless windows. */
function quickRatio(a: string, b: string): number {
  const avail = new Map<string, number>();
  for (const c of b) avail.set(c, (avail.get(c) ?? 0) + 1);
  let m = 0;
  for (const c of a) {
    const n = avail.get(c) ?? 0;
    if (n > 0) { m++; avail.set(c, n - 1); }
  }
  return (2 * m) / (a.length + b.length);
}

export type Verification = {
  verified: boolean;
  method: "exact" | "fuzzy" | "none";
  ratio: number;
  charStart?: number; // document offsets (chunk.charStart + position in chunk.text)
  charEnd?: number;
  reason?: string;
};

export function verifyQuote(chunk: Chunk | undefined, quote: string): Verification {
  if (!chunk) return { verified: false, method: "none", ratio: 0, reason: "chunk ID does not exist" };
  const q = normalize(quote);
  if (!q.s) return { verified: false, method: "none", ratio: 0, reason: "empty quote" };
  const c = normalize(chunk.text);

  const locate = (ns: number, ne: number) => ({
    charStart: chunk.charStart + c.map[ns],
    charEnd: chunk.charStart + c.map[ne - 1] + 1,
  });

  const at = c.s.indexOf(q.s);
  if (at >= 0) return { verified: true, method: "exact", ratio: 1, ...locate(at, at + q.s.length) };

  // Fuzzy fallback. ratio = 2M/(|q|+|w|) >= 0.95 is only possible when the window length |w|
  // is within [0.95/1.05 * |q|, 1.05/0.95 * |q|], so only those windows are scored.
  const L = q.s.length;
  const minW = Math.max(1, Math.floor((FUZZY_THRESHOLD / (2 - FUZZY_THRESHOLD)) * L));
  const maxW = Math.ceil(((2 - FUZZY_THRESHOLD) / FUZZY_THRESHOLD) * L);
  let best = { ratio: 0, s: 0, e: 0 };
  for (let s = 0; s < c.s.length; s++) {
    if (s > 0 && c.s[s - 1] !== " " && c.s[s] !== " ") continue; // start on a word boundary
    for (let w = minW; w <= maxW && s + w <= c.s.length; w++) {
      const e = s + w;
      if (e < c.s.length && c.s[e] !== " " && c.s[e - 1] !== " ") continue; // end on a word boundary
      const win = c.s.slice(s, e);
      if (quickRatio(q.s, win) < Math.max(FUZZY_THRESHOLD, best.ratio)) continue;
      const r = sequenceRatio(q.s, win);
      if (r > best.ratio) best = { ratio: r, s, e };
    }
  }
  if (best.ratio >= FUZZY_THRESHOLD) {
    let { s, e } = best;
    while (c.s[s] === " ") s++;
    while (e > s && c.s[e - 1] === " ") e--;
    return { verified: true, method: "fuzzy", ratio: best.ratio, ...locate(s, e) };
  }
  return {
    verified: false, method: "none", ratio: best.ratio,
    reason: best.ratio > 0
      ? `quote not found in chunk ${chunk.id} (closest span: difflib ratio ${best.ratio.toFixed(3)} < ${FUZZY_THRESHOLD})`
      : `quote not found in chunk ${chunk.id} (no span of comparable length reaches difflib ratio ${FUZZY_THRESHOLD})`,
  };
}
