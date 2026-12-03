// What the reviewer sees about one answer: the answer, every verified quote with where it is, how a
// comparison was made, and, when there is no answer, what was searched and why. Quiet labelled sections.
import { Blockquote, Button, Callout, Classes, H5 } from "@blueprintjs/core";
import type { ReactNode } from "react";
import type { Cell, Question } from "../schema/types.ts";
import type { AttemptLog } from "../src/engine/cell.ts";
import { CellView, valueText } from "./CellView.tsx";
import { SectionLabel } from "./kit.tsx";

const OUTCOME: Record<string, string> = { ok: "answered", not_found: "found nothing", invalid: "answer rejected", error: "failed" };

function Part({ label, children }: { label: string; children: ReactNode }) {
  return <div style={{ marginTop: 16 }}><SectionLabel>{label}</SectionLabel>{children}</div>;
}

export function Evidence({ q, c, attempts, today, onOpenSource, title, context, settled }: {
  q: Question; c: Cell | undefined; attempts?: AttemptLog[]; today: string; onOpenSource?: () => void;
  title?: string; context?: string; settled?: boolean;
}) {
  if (!c) return <p className={Classes.TEXT_MUTED}>This answer has not been run.</p>;
  const model = c.tier === "frontier" ? "the most capable model" : c.tokensUsed ? "the fast model" : null;
  return (
    <div>
      <H5 style={{ margin: 0 }}>{title ?? q.name}</H5>
      {context && <div className={Classes.TEXT_MUTED} style={{ marginTop: 2 }}>{context}</div>}

      <div style={{ marginTop: 14, fontSize: 15 }}><CellView q={q} c={c} today={today} wrap settled={settled} /></div>
      {c.status === "ok" && (q.answer === "list" || q.answer === "table") && <div style={{ marginTop: 4 }}>{valueText(q, c)}</div>}
      <small className={Classes.TEXT_MUTED}>{model ? `Answered by ${model}${c.routeReason ? `, because ${c.routeReason}` : ""}.` : "Answered without a model."} Question: {q.ask}</small>

      {c.status === "unverified" && (
        <Callout intent="warning" icon="warning-sign" style={{ marginTop: 12 }}>
          The answer quoted text that could not be found in the document, so no answer is shown.
        </Callout>
      )}

      {c.citations.length > 0 && (
        <Part label={c.citations.length === 1 ? "Evidence" : `Evidence (${c.citations.length} quotes)`}>
          {c.citations.map((ci) => (
            <div key={ci.chunkId + ci.charStart} style={{ marginBottom: 10 }}>
              <Blockquote style={{ margin: 0 }}>{ci.quote}</Blockquote>
              <small className={Classes.TEXT_MUTED}>{ci.docId} v{ci.docVersion}, page {ci.page}{ci.verified ? "" : ". This quote was not found in the document"}</small>
            </div>
          ))}
        </Part>
      )}
      {c.note && <Part label="How this was decided"><p style={{ margin: 0 }}>{c.note}</p></Part>}
      {c.resolution && <Part label="Compared with"><p style={{ margin: 0 }}>{c.resolution}</p></Part>}
      {c.searchedScope && <Part label={c.status === "not_found" ? "What was searched" : "Searched for the comparison"}><p style={{ margin: 0 }}>{c.searchedScope}</p></Part>}
      {c.status !== "ok" && attempts && attempts.length > 0 && (
        <Part label="What happened">
          {attempts.map((a, i) => (
            <p key={i} style={{ margin: "0 0 4px" }}>{a.tier === "frontier" ? "Most capable model" : "Fast model"}: {OUTCOME[a.outcome]}{a.reasons.length ? `. ${a.reasons.join("; ")}` : ""}.</p>
          ))}
        </Part>
      )}
      {onOpenSource && c.citations.length > 0 && (
        <div style={{ marginTop: 16 }}><Button icon="document-open" text="Show in the document" onClick={onOpenSource} /></div>
      )}
    </div>
  );
}
