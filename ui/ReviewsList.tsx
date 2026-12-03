// Every launched review, newest first, with what needs attention.
import { Button, Card, Classes, H3, HTMLTable, NonIdealState, Spinner, Tag } from "@blueprintjs/core";
import { useEffect, useState } from "react";
import { api, href, type ReviewItem } from "./api.ts";
import { DeleteReview } from "./DeleteReview.tsx";
import { modelLabel } from "./labels.ts";

const docCount = (i: ReviewItem["instance"]) => {
  const d = i.documents;
  return d.from === "upload" ? d.docIds.length : d.from === "search" ? (d.confirmed.length || "search") : d.from === "bundle" ? d.anchors.length : "Not set";
};

export function ReviewsList() {
  const [items, setItems] = useState<ReviewItem[] | null>(null);
  const [err, setErr] = useState<string>();
  const load = () => api.reviews().then(setItems).catch((e) => setErr(e.message));
  useEffect(() => {
    load();
    const t = setInterval(load, 4000); // keeps running reviews' status fresh
    return () => clearInterval(t);
  }, []);

  if (err) return <NonIdealState icon="error" title="Could not load reviews" description={err} />;
  if (!items) return <Spinner />;
  return (
    <Card elevation={0}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <H3 style={{ margin: 0 }}>Reviews</H3>
        <Button intent="primary" icon="play" text="Run a review" onClick={() => (location.hash = href.tasks())} />
      </div>
      {items.length === 0 ? (
        <NonIdealState icon="clipboard" title="No reviews yet" description="Pick a task and drop its documents to start one."
          action={<Button intent="primary" icon="play" text="Run a review" onClick={() => (location.hash = href.tasks())} />} />
      ) : (
        <HTMLTable compact interactive style={{ width: "100%" }}>
          <thead><tr><th>Review</th><th>Template</th><th>Documents</th><th>Rows</th><th>Needs attention</th><th>Last run</th><th /></tr></thead>
          <tbody>
            {items.map(({ instance: i, lastRun, summary, running }) => (
              <tr key={i.id} onClick={() => (location.hash = href.review(i.id))}>
                <td><strong>{i.name}</strong><br /><small>created {new Date(i.createdAt).toLocaleDateString()}</small></td>
                <td>{i.template.name}</td>
                <td>{docCount(i)}{i.uploaded.length > 0 && <small className={Classes.TEXT_MUTED}> ({i.uploaded.length} added)</small>}</td>
                <td>{summary?.rows ?? <span className={Classes.TEXT_MUTED}>Not run</span>}</td>
                <td style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                  {running && <Tag intent="primary" icon="refresh">running</Tag>}
                  {summary && summary.flagged > 0 && <Tag intent="danger">{summary.flagged} flagged</Tag>}
                  {summary && summary.overdue > 0 && <Tag intent="danger" minimal icon="time">{summary.overdue} overdue</Tag>}
                  {summary && summary.flagged === 0 && summary.overdue === 0 && <Tag intent="success" minimal>nothing flagged</Tag>}
                  {!summary && !running && <Tag minimal>not run</Tag>}
                </td>
                <td>{lastRun ? <>{new Date(lastRun.startedAt).toLocaleString()} <span className={Classes.TEXT_MUTED}>{modelLabel(lastRun.model).replace(/ \(.*/, "")}</span></> : <span className={Classes.TEXT_MUTED}>Never</span>}</td>
                <td onClick={(e) => e.stopPropagation()}>{!running && <DeleteReview small id={i.id} name={i.name} onDeleted={load} />}</td>
              </tr>
            ))}
          </tbody>
        </HTMLTable>
      )}
    </Card>
  );
}
