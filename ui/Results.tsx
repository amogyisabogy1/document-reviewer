// The results grid and the evidence panel. Rows are grouped under each document's real title (when a
// review splits documents into items), so internal IDs are not repeated on every row. Selecting an
// answer shows its evidence on the right.
import { Button, Callout, Classes, Colors, HTMLSelect, HTMLTable, NonIdealState, ProgressBar, SegmentedControl, Spinner } from "@blueprintjs/core";
import { Fragment, useEffect, useMemo, useState } from "react";
import type { Cell, DocumentMeta, Question, Review } from "../schema/types.ts";
import type { RunResult } from "../src/engine/run.ts";
import { api, href, type Job, type Meta, type RunSummary } from "./api.ts";
import { rowDateSettled, unitSettled } from "../src/summary.ts";
import { CellView, needsReview } from "./CellView.tsx";
import { Evidence } from "./Evidence.tsx";
import { fmtDateTime } from "./format.ts";
import { Panel } from "./kit.tsx";
import { modelLabel, modelOptions } from "./labels.ts";

export type Sel = { rowId: string; qid: string };
const shortModel = (m: string) => modelLabel(m).replace(/ \(.*/, "");

/** The cell for (row, question). The split question's cell lives on the unit; synthesise it for display. */
export function cellAt(run: RunResult, review: Review, rowId: string, qid: string): Cell | undefined {
  if (qid === review.splitBy) {
    const row = run.rows.find((r) => r.rowId === rowId);
    const unit = row && run.splitCells[row.unitId];
    if (!row || !unit) return undefined;
    if (!row.key) return unit;
    return { ...unit, value: { items: [row.key] }, citations: row.splitCitation ? [row.splitCitation] : [] };
  }
  return run.cells[rowId]?.[qid];
}

export function flaggedCells(run: RunResult, review: Review): Sel[] {
  const out: Sel[] = [];
  for (const row of run.rows) for (const q of review.questions)
    if (q.id !== review.splitBy && needsReview(q, cellAt(run, review, row.rowId, q.id))) out.push({ rowId: row.rowId, qid: q.id });
  return out;
}

export function Results({ reviewId, runId, onRun, autoJob }: { reviewId: string; runId?: string; onRun?: (r: RunResult | undefined) => void; autoJob?: string }) {
  const [review, setReview] = useState<Review>();
  const [meta, setMeta] = useState<Meta>();
  const [docs, setDocs] = useState<Map<string, DocumentMeta>>(new Map());
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [run, setRun] = useState<RunResult>();
  const [model, setModel] = useState<string>();
  const [job, setJob] = useState<Job & { id: string }>();
  const [err, setErr] = useState<string>();
  const [sel, setSel] = useState<Sel>();
  const [show, setShow] = useState<"all" | "review">("all");

  useEffect(() => {
    api.meta().then(setMeta);
    api.docs().then((ds) => setDocs(new Map(ds.map((d) => [d.docId, d]))));
    api.review(reviewId).then((x) => setReview(x.review)).catch((e) => setErr(e.message));
    api.runs(reviewId).then(setRuns);
  }, [reviewId]);
  useEffect(() => {
    const id = runId ?? runs[0]?.runId;
    if (id) api.run(id).then((r) => { setRun(r); onRun?.(r); }); else { setRun(undefined); onRun?.(undefined); }
    setSel(undefined);
  }, [runId, runs]);
  useEffect(() => { if (autoJob) setJob({ id: autoJob, reviewId, done: 0, total: 0, phase: "starting" }); }, [autoJob, reviewId]);
  useEffect(() => {
    if (!job || job.phase === "done" || job.phase === "failed") return;
    const t = setTimeout(async () => {
      const j = await api.job(job.id);
      setJob({ ...j, id: job.id });
      if (j.phase === "done" && j.runId) { setRuns(await api.runs(reviewId)); location.hash = href.review(reviewId, j.runId); }
    }, 600);
    return () => clearTimeout(t);
  }, [job, reviewId]);

  const flagged = useMemo(() => (run && review ? flaggedCells(run, review) : []), [run, review]);
  if (err) return <NonIdealState icon="error" title="Could not load this review" description={err} />;
  if (!review || !meta) return <Spinner />;

  // "Run again" uses the model this run used, unless it is no longer available.
  const runModel = model ?? (run && meta.models.includes(run.model) ? run.model : meta.models[0]);
  const split = review.questions.find((q) => q.id === review.splitBy);
  // perDocument questions are answered once per document and shown on the document's line, not as a column.
  const docQs = split ? review.questions.filter((q) => q.perDocument) : [];
  const cols: Question[] = [...(split ? [split] : []), ...review.questions.filter((q) => q.id !== review.splitBy && !docQs.includes(q))];
  const flaggedRows = new Set(flagged.map((f) => f.rowId));
  const rows = run ? run.rows.filter((r) => show === "all" || flaggedRows.has(r.rowId) || r.blocked) : [];
  const running = job && job.phase !== "done" && job.phase !== "failed";
  const docTitle = (id: string) => docs.get(id)?.title ?? id;
  const docMeta = (id: string) => { const d = docs.get(id); return [id, d?.product, d?.market].filter(Boolean).join(" · "); };
  const groups = split ? [...new Set(rows.map((r) => r.unitId))] : [];

  const start = async () => {
    setErr(undefined);
    try { const { jobId } = await api.startRun(reviewId, runModel); setJob({ id: jobId, reviewId, done: 0, total: 0, phase: "starting" }); }
    catch (e) { setJob({ id: "x", reviewId, done: 0, total: 0, phase: "failed", error: (e as Error).message }); }
  };

  const cellTd = (row: RunResult["rows"][number], q: Question) => {
    const active = sel?.rowId === row.rowId && sel.qid === q.id;
    return (
      <td key={q.id} onClick={() => setSel({ rowId: row.rowId, qid: q.id })}
        style={{ cursor: "pointer", maxWidth: 0, background: active ? Colors.LIGHT_GRAY4 : undefined,
          boxShadow: active ? `inset 3px 0 0 ${Colors.BLUE3}` : undefined }}>
        <CellView q={q} c={cellAt(run!, review, row.rowId, q.id)} today={meta.today}
          settled={rowDateSettled(review, run!, row, q)} />
      </td>
    );
  };

  const selQ = sel && review.questions.find((q) => q.id === sel.qid);
  const selDoc = !!sel && docQs.some((q) => q.id === sel.qid);
  const selRow = sel && (selDoc ? { rowId: sel.rowId, unitId: sel.rowId, key: undefined } : run?.rows.find((r) => r.rowId === sel.rowId));

  return (
    <div style={{ display: "flex", gap: 16, alignItems: "flex-start" }}>
      <Panel padding={0} style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", padding: "12px 16px" }}>
          <SegmentedControl small value={show} onValueChange={(v) => setShow(v as "all" | "review")}
            options={[{ value: "all", label: `All rows (${run?.rows.length ?? 0})` }, { value: "review", label: `Needs review (${flaggedRows.size})` }]} />
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            {runs.length > 1 && (
              <HTMLSelect minimal value={run?.runId ?? ""} onChange={(e) => (location.hash = href.review(reviewId, e.target.value))}
                options={runs.map((r) => ({ value: r.runId, label: `Run of ${fmtDateTime(r.startedAt)}, ${shortModel(r.model)}` }))} />
            )}
            {meta.models.length > 1 && <>
              <small className={Classes.TEXT_MUTED} style={{ marginLeft: 8 }}>Next run with</small>
              <HTMLSelect minimal value={runModel} options={modelOptions(meta.models)} onChange={(e) => setModel(e.target.value)} aria-label="Model for the next run" />
            </>}
            <Button icon="refresh" text="Run again" loading={!!running} onClick={start} />
          </div>
        </div>
        {running && <div style={{ padding: "0 16px 12px" }}><small className={Classes.TEXT_MUTED}>{job!.phase}{job!.total ? `, ${job!.done} of ${job!.total}` : ""}</small>
          <ProgressBar intent="primary" value={job!.total ? job!.done / job!.total : undefined} /></div>}
        {job?.phase === "failed" && <Callout intent="danger" style={{ margin: "0 16px 12px" }} title="The run failed">{job.error}</Callout>}

        {!run ? (
          <NonIdealState icon="th" title="No results yet" description={running ? "The review is running. Results appear here when it finishes." : "Run the review to see results."} />
        ) : (
          <>
            {!run.scope.confirmed && <Callout intent="warning" style={{ margin: "0 16px 12px" }}>{run.scope.note}.</Callout>}
            <div style={{ overflowX: "auto", borderTop: `1px solid ${Colors.LIGHT_GRAY2}` }}>
              <HTMLTable compact interactive style={{ width: "100%", tableLayout: "fixed" }}>
                <thead><tr>{!split && <th style={{ width: 240 }}>Document</th>}{cols.map((q) => <th key={q.id}>{q.name}</th>)}</tr></thead>
                <tbody>
                  {split ? groups.map((unitId) => (
                    <Fragment key={unitId}>
                      <tr style={{ background: Colors.LIGHT_GRAY5 }}>
                        <td colSpan={cols.length} style={{ paddingTop: 10 }}>
                          <strong>{docTitle(unitId)}</strong>
                          <span className={Classes.TEXT_MUTED} style={{ marginLeft: 10 }}><small>{docMeta(unitId)}</small></span>
                          {docQs.map((q) => {
                            const active = sel?.rowId === unitId && sel.qid === q.id;
                            return (
                              <span key={q.id} role="button" tabIndex={0} onClick={() => setSel({ rowId: unitId, qid: q.id })}
                                onKeyDown={(e) => { if (e.key === "Enter") setSel({ rowId: unitId, qid: q.id }); }}
                                style={{ marginLeft: 16, cursor: "pointer", padding: "1px 6px", borderRadius: 3, display: "inline-flex", gap: 4,
                                  background: active ? Colors.LIGHT_GRAY3 : undefined, boxShadow: active ? `inset 3px 0 0 ${Colors.BLUE3}` : undefined }}>
                                <small className={Classes.TEXT_MUTED}>{q.name}:</small>
                                <small><CellView q={q} c={run.cells[unitId]?.[q.id]} today={meta.today} settled={unitSettled(review, run, unitId)} /></small>
                              </span>
                            );
                          })}
                        </td>
                      </tr>
                      {rows.filter((r) => r.unitId === unitId).map((row) => (
                        <tr key={row.rowId}>
                          {row.blocked
                            ? <td colSpan={cols.length} className={Classes.TEXT_MUTED}>No items could be listed for this document ({row.blocked}).</td>
                            : cols.map((q) => cellTd(row, q))}
                        </tr>
                      ))}
                    </Fragment>
                  )) : rows.map((row) => (
                    <tr key={row.rowId}>
                      <td>
                        <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={docTitle(row.unitId)}>{docTitle(row.unitId)}</div>
                        <small className={Classes.TEXT_MUTED}>{row.unitId}</small>
                      </td>
                      {row.blocked ? <td colSpan={cols.length} className={Classes.TEXT_MUTED}>{row.blocked}</td> : cols.map((q) => cellTd(row, q))}
                    </tr>
                  ))}
                </tbody>
              </HTMLTable>
            </div>
            <div className={Classes.TEXT_MUTED} style={{ padding: "10px 16px", borderTop: `1px solid ${Colors.LIGHT_GRAY2}` }}>
              <small>{run.rows.length} rows from {run.scope.units.length} documents. Run on {fmtDateTime(run.startedAt)} with {shortModel(run.model)}.</small>
            </div>
          </>
        )}
      </Panel>

      {run && (
        <Panel style={{ width: 400, flexShrink: 0, position: "sticky", top: 16 }}>
          {sel && selQ && selRow ? (
            <Evidence q={selQ} today={meta.today} c={cellAt(run, review, sel.rowId, sel.qid)}
              settled={selDoc ? unitSettled(review, run, sel.rowId) : rowDateSettled(review, run, selRow, selQ)}
              title={selRow.key ?? docTitle(selRow.unitId)}
              context={`${selQ.name} · ${selRow.key ? docTitle(selRow.unitId) : selRow.unitId}`}
              attempts={run.attempts[`${sel.rowId}|${sel.qid}`] ?? (sel.qid === review.splitBy ? run.attempts[`${selRow.unitId}|${sel.qid}`] : undefined)}
              onOpenSource={() => (location.hash = href.source(reviewId, run.runId, sel.rowId, sel.qid))} />
          ) : <NonIdealState icon="select" title="Select an answer" description="Its evidence and sources appear here." />}
        </Panel>
      )}
    </div>
  );
}
