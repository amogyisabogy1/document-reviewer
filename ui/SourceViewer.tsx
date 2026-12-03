// The cited span, highlighted in its surrounding page text. One column per cited document,
// so a comparison shows the filing and the spec side by side. Document text is set in a serif
// face so source material never looks like the tool's own text.
import { Breadcrumbs, Button, ButtonGroup, Callout, Card, Colors, H5, NonIdealState, Spinner, Tag } from "@blueprintjs/core";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Citation, DocumentMeta, PageRecord, Review } from "../schema/types.ts";
import type { RunResult } from "../src/engine/run.ts";
import { api, href, type Meta } from "./api.ts";
import { Evidence } from "./Evidence.tsx";
import { rowDateSettled, unitSettled } from "../src/summary.ts";
import { cellAt, flaggedCells } from "./Results.tsx";

const SERIF = 'Georgia, "Times New Roman", Times, serif';
type PageView = { doc: DocumentMeta; page: PageRecord; text: string };

export function SourceViewer({ reviewId, runId, rowId, questionId }: { reviewId: string; runId: string; rowId: string; questionId: string }) {
  const [review, setReview] = useState<Review>();
  const [run, setRun] = useState<RunResult>();
  const [meta, setMeta] = useState<Meta>();
  const [pages, setPages] = useState<Record<string, PageView>>({});
  const [name, setName] = useState("");
  useEffect(() => { api.review(reviewId).then((x) => { setReview(x.review); setName(x.instance.name); }); api.run(runId).then(setRun); api.meta().then(setMeta); }, [reviewId, runId]);

  const q = review?.questions.find((x) => x.id === questionId);
  const cell = run && review ? cellAt(run, review, rowId, questionId) : undefined;
  // A perDocument answer belongs to the document itself: its "row" is the unit.
  const row = run?.rows.find((r) => r.rowId === rowId) ??
    (run?.rows.some((r) => r.unitId === rowId) && run.cells[rowId]?.[questionId] ? { rowId, unitId: rowId } : undefined);

  // Group citations by document version, then by page.
  const groups = useMemo(() => {
    const g = new Map<string, { docId: string; docVersion: string; pages: Map<number, Citation[]> }>();
    for (const c of cell?.citations ?? []) {
      const k = `${c.docId}@${c.docVersion}`;
      if (!g.has(k)) g.set(k, { docId: c.docId, docVersion: c.docVersion, pages: new Map() });
      const p = g.get(k)!.pages;
      p.set(c.page, [...(p.get(c.page) ?? []), c]);
    }
    return [...g.values()];
  }, [cell]);

  useEffect(() => {
    for (const grp of groups) for (const p of grp.pages.keys()) {
      const k = `${grp.docId}@${grp.docVersion}#${p}`;
      if (!pages[k]) api.source(grp.docId, grp.docVersion, p).then((v) => setPages((s) => ({ ...s, [k]: v })));
    }
  }, [groups]); // eslint-disable-line react-hooks/exhaustive-deps

  const flagged = useMemo(() => (run && review ? flaggedCells(run, review) : []), [run, review]);
  const pos = flagged.findIndex((f) => f.rowId === rowId && f.qid === questionId);
  const go = (i: number) => { const f = flagged[i]; if (f) location.hash = href.source(reviewId, runId, f.rowId, f.qid); };

  if (!review || !run || !meta) return <Spinner />;
  if (!q || !row) return <NonIdealState icon="error" title="No such cell in this run" />;

  const side = (docId: string) => docId === row.unitId ? "This document"
    : new RegExp(`newer version, [^.]*\\b${docId}\\b`).test(cell?.resolution ?? "") ? "Newer version, not approved" : "Compared with";

  // People read the item and the question, not internal ids: "croscarmellose sodium · Grade / standard".
  const label = row.key ?? (Object.values(pages).find((v) => v.doc.docId === row.unitId)?.doc.title ?? row.unitId);
  return (
    <div>
      <div style={{ marginBottom: 12 }}>
        <Breadcrumbs items={[{ text: "Reviews", href: href.reviews(), icon: "th" }, { text: name || reviewId, href: href.review(reviewId, runId) },
          { text: `${label} · ${q.name}` }]} />
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <Button icon="arrow-left" text="Back to grid" onClick={() => (location.hash = href.review(reviewId, runId))} />
        <ButtonGroup>
          <Button icon="chevron-left" text="Previous flagged" disabled={pos <= 0 && flagged.length > 0 ? pos === 0 || flagged.length === 0 : flagged.length === 0}
            onClick={() => go(pos < 0 ? flagged.length - 1 : pos - 1)} />
          <Button disabled text={flagged.length ? `${pos >= 0 ? pos + 1 : "–"} of ${flagged.length} flagged` : "No flagged cells"} />
          <Button rightIcon="chevron-right" text="Next flagged" disabled={flagged.length === 0 || pos === flagged.length - 1}
            onClick={() => go(pos + 1)} />
        </ButtonGroup>
      </div>

      <div style={{ display: "flex", gap: 16, alignItems: "flex-start" }}>
        <Card elevation={0} style={{ width: 340, flexShrink: 0 }}>
          <Evidence q={q} c={cell} today={meta.today} settled={row && row.rowId !== row.unitId ? rowDateSettled(review, run, row, q) : unitSettled(review, run, rowId)} title={`${q.name} · ${label}`} attempts={run.attempts[`${rowId}|${questionId}`]} />
        </Card>
        {groups.length === 0 ? (
          <Card elevation={0} style={{ flex: 1 }}>
            <NonIdealState icon="document" title="Nothing to show"
              description={cell?.status === "not_found" ? "There is no citation: the answer was not found in the documents searched (see left)."
                : "There is no verified citation for this cell, so no source span can be shown."} />
          </Card>
        ) : groups.map((grp) => (
          <Card key={grp.docId + grp.docVersion} elevation={0} style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", marginBottom: 8 }}>
              <Tag intent={side(grp.docId) === "This document" ? "primary" : side(grp.docId).startsWith("Newer") ? "warning" : undefined}>{side(grp.docId)}</Tag>
              <H5 style={{ margin: 0 }}>{grp.docId}</H5><Tag minimal>v{grp.docVersion}</Tag>
            </div>
            {[...grp.pages.entries()].sort((a, b) => a[0] - b[0]).map(([p, cites]) => {
              const v = pages[`${grp.docId}@${grp.docVersion}#${p}`];
              return (
                <div key={p} style={{ marginBottom: 16 }}>
                  {v ? <>
                    <small>{v.doc.title} · page {p} of {v.doc.pageCount}{v.doc.sequence ? ` · seq ${v.doc.sequence}` : ""}</small>
                    {v.page.textSource === "ocr" && (
                      <Callout intent="warning" icon="eye-open" style={{ margin: "6px 0" }}>
                        This page's text came from OCR. The highlighted words are what OCR read, which can differ from what a person sees on the scan.
                      </Callout>
                    )}
                    <PageText text={v.text} offset={v.page.charStart} cites={cites} />
                  </> : <Spinner size={20} />}
                </div>
              );
            })}
          </Card>
        ))}
      </div>
    </div>
  );
}

function PageText({ text, offset, cites }: { text: string; offset: number; cites: Citation[] }) {
  const first = useRef<HTMLElement>(null);
  useEffect(() => { first.current?.scrollIntoView({ block: "center", behavior: "smooth" }); }, [text]);
  const spans = cites.map((c) => [c.charStart - offset, c.charEnd - offset] as const).sort((a, b) => a[0] - b[0]);
  const parts: React.ReactNode[] = [];
  let at = 0;
  spans.forEach(([s, e], i) => {
    if (s > at) parts.push(text.slice(at, s));
    parts.push(<mark key={i} ref={i === 0 ? first : undefined} style={{ background: Colors.GOLD5, color: Colors.DARK_GRAY1 }}>{text.slice(Math.max(s, at), e)}</mark>);
    at = Math.max(at, e);
  });
  parts.push(text.slice(at));
  return (
    <div style={{ fontFamily: SERIF, fontSize: 15, lineHeight: 1.55, whiteSpace: "pre-wrap", maxHeight: "70vh", overflowY: "auto" }}>
      {parts}
    </div>
  );
}
