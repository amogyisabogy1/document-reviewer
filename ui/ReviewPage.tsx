// One review: what it is, a short summary of what needs attention, the documents and questions behind it,
// and the results. Same hierarchy as every page: breadcrumb, title, muted line, then panels.
import { AnchorButton, Button, Classes, Colors, Collapse, HTMLTable, Spinner } from "@blueprintjs/core";
import { useEffect, useState } from "react";
import type { DocumentMeta, Review, ReviewInstance } from "../schema/types.ts";
import type { RunResult } from "../src/engine/run.ts";
import { summarize } from "../src/summary.ts";
import { api, href, launchedJobs } from "./api.ts";
import { INTENT_COLOR } from "./CellView.tsx";
import { DeleteReview } from "./DeleteReview.tsx";
import { fmtDate } from "./format.ts";
import { Dot, PageHeader, Panel, SectionLabel } from "./kit.tsx";
import { docTypeLabel } from "./labels.ts";
import { Results } from "./Results.tsx";

const NOTSET = <span className={Classes.TEXT_MUTED}>Not set</span>;

function Stat({ value, label, color }: { value: number | string; label: string; color?: string }) {
  return (
    <div style={{ borderTop: `1px solid ${Colors.LIGHT_GRAY1}`, paddingTop: 10, minWidth: 140 }}>
      <div style={{ fontSize: 26, fontWeight: 600, lineHeight: 1.1, color }}>{value}</div>
      <div className={Classes.TEXT_MUTED}>{label}</div>
    </div>
  );
}

export function ReviewPage({ reviewId, runId }: { reviewId: string; runId?: string }) {
  const [data, setData] = useState<{ review: Review; instance: ReviewInstance }>();
  const [run, setRun] = useState<RunResult>();
  const [today, setToday] = useState(new Date().toLocaleDateString("sv-SE"));
  const [docs, setDocs] = useState<DocumentMeta[]>([]);
  const [showInputs, setShowInputs] = useState(false);
  const [autoJob] = useState(() => { const j = launchedJobs.get(reviewId); launchedJobs.delete(reviewId); return j; });

  useEffect(() => { api.review(reviewId).then(setData); api.meta().then((m) => setToday(m.today)); }, [reviewId]);
  useEffect(() => {
    if (!run) return;
    const ids = new Set(run.scope.units);
    api.docs().then((all) => setDocs(all.filter((d) => ids.has(d.docId) || data?.instance.uploaded.includes(d.docId))));
  }, [run, data]);
  if (!data) return <Spinner />;
  const { review, instance: i } = data;
  const s = run ? summarize(review, run, today) : null;
  const docDateQ = review.splitBy ? review.questions.find((q) => q.perDocument && q.answer === "date") : undefined;
  const hasDates = review.questions.some((q) => q.answer === "date" && !(review.splitBy && q.perDocument));
  const breakdown = s?.choices.filter((c) => c.intent !== "success") ?? [];

  return (
    <div>
      <PageHeader
        crumbs={[{ text: "Reviews", href: href.reviews() }, { text: i.name }]}
        title={i.name}
        subtitle={`${i.template.name}. Started ${fmtDate(i.createdAt)}${i.uploaded.length ? `, with ${i.uploaded.length} file${i.uploaded.length === 1 ? "" : "s"} added` : ""}.`}
        actions={<>
          <Button minimal icon={showInputs ? "chevron-up" : "chevron-down"} text="Documents and questions" onClick={() => setShowInputs(!showInputs)} />
          {run && <AnchorButton minimal icon="export" text="Export" title="Download as CSV for Excel" href={api.exportUrl(i.id, run.runId)} />}
          <DeleteReview id={i.id} name={i.name} onDeleted={() => (location.hash = href.reviews())} />
        </>} />

      {s && (
        <div style={{ marginBottom: 20 }}>
          <div style={{ display: "flex", gap: 32, flexWrap: "wrap" }}>
            <Stat value={s.flagged} label="Need review" color={s.flagged ? Colors.RED3 : undefined} />
            {hasDates && <Stat value={s.overdue} label="Past due date" color={s.overdue ? Colors.RED3 : undefined} />}
            {docDateQ && <Stat value={s.docOverdue} label={`${docDateQ.name} passed, outcome unknown`} color={s.docOverdue ? Colors.ORANGE3 : undefined} />}
            <Stat value={s.notFound} label="Not found" />
            <Stat value={s.rows} label={`Rows from ${run!.scope.units.length} documents`} />
          </div>
          {breakdown.length > 0 && (
            <div style={{ display: "flex", gap: 20, flexWrap: "wrap", marginTop: 12 }}>
              {breakdown.map((c) => <Dot key={c.questionId + c.choice} color={INTENT_COLOR[c.intent]}>{c.count} {c.choice}</Dot>)}
              {s.unverified > 0 && <Dot color={Colors.ORANGE3}>{s.unverified} unverified</Dot>}
            </div>
          )}
        </div>
      )}

      <Collapse isOpen={showInputs}>
        <Panel style={{ marginBottom: 16 }}>
          <SectionLabel>Documents</SectionLabel>
          <HTMLTable compact style={{ width: "100%", marginBottom: 16 }}>
            <thead><tr><th>Document</th><th>Type</th><th>Product</th><th>Market</th><th>Application, sequence</th><th>Source</th></tr></thead>
            <tbody>{docs.map((d) => (
              <tr key={d.docId + d.docVersion}>
                <td>{d.title ?? d.docId}<br /><small className={Classes.TEXT_MUTED}>{d.docId} v{d.docVersion}{d.ocr ? ", scanned" : ""}</small></td>
                <td>{docTypeLabel(d.docType)}</td><td>{d.product ?? d.productCode ?? NOTSET}</td><td>{d.market ?? NOTSET}</td>
                <td>{[d.applicationNumber, d.sequence].filter(Boolean).join(", ") || NOTSET}</td>
                <td className={Classes.TEXT_MUTED}>{i.uploaded.includes(d.docId) ? "Added for this review" : "Library"}</td>
              </tr>
            ))}</tbody>
          </HTMLTable>
          <SectionLabel>Questions, as they were when this review started</SectionLabel>
          <HTMLTable compact style={{ width: "100%" }}>
            <tbody>{review.questions.map((q) => (
              <tr key={q.id}>
                <td style={{ width: 200 }}><strong>{q.name}</strong>{q.id === review.splitBy && <div className={Classes.TEXT_MUTED}><small>Each item listed is a row</small></div>}</td>
                <td>{q.ask}{q.compareTo && <div className={Classes.TEXT_MUTED}><small>Compared with: {docTypeLabel((q.compareTo as { docType: string }).docType).toLowerCase()}</small></div>}</td>
              </tr>
            ))}</tbody>
          </HTMLTable>
        </Panel>
      </Collapse>

      <Results reviewId={reviewId} runId={runId} onRun={setRun} autoJob={autoJob} />
      {!run && !autoJob && <p style={{ marginTop: 8 }}><a href={href.reviews()}>Back to reviews</a></p>}
    </div>
  );
}
