// The one "confirm these documents" component. Used for upload selection, for confirming a
// search scope, and for confirming which candidate document a comparison should use.
import { Button, Checkbox, Classes, Colors, InputGroup, NonIdealState, Tag } from "@blueprintjs/core";
import { useMemo, useState } from "react";
import type { DocumentMeta } from "../schema/types.ts";
import { docTypeLabel } from "./labels.ts";

export function DocPicker({ docs, selected, onChange, emptyText = "No documents match." }: {
  docs: DocumentMeta[]; selected: string[]; onChange: (ids: string[]) => void; emptyText?: string;
}) {
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const t = q.toLowerCase();
    return t ? docs.filter((d) => [d.docId, d.title, d.docType, d.product, d.market].join(" ").toLowerCase().includes(t)) : docs;
  }, [docs, q]);
  const set = new Set(selected);
  const toggle = (id: string) => onChange(set.has(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  const allShown = shown.length > 0 && shown.every((d) => set.has(d.docId));
  const someShown = !allShown && shown.some((d) => set.has(d.docId));
  const toggleAll = () => onChange(allShown ? selected.filter((id) => !shown.some((d) => d.docId === id))
    : [...new Set([...selected, ...shown.map((d) => d.docId)])]);
  const mixedTypes = new Set(docs.map((d) => d.docType)).size > 1; // only show the type when it tells documents apart

  return (
    <div>
      <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
        <InputGroup leftIcon="filter" placeholder="Filter documents" value={q} onChange={(e) => setQ(e.target.value)} fill />
        <Tag minimal large style={{ whiteSpace: "nowrap", flexShrink: 0 }}>{selected.length} selected</Tag>
      </div>
      {shown.length === 0 ? <NonIdealState icon="document" title={emptyText} /> : (
        <div style={{ maxHeight: 420, overflowY: "auto", border: `1px solid ${Colors.LIGHT_GRAY2}`, borderRadius: 6 }}>
          {/* Select all: every document shown (all of them, or all that match the filter). */}
          <div role="option" aria-selected={allShown} tabIndex={0} onClick={toggleAll}
            onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); toggleAll(); } }}
            style={{ display: "flex", alignItems: "center", gap: 12, padding: "8px 12px", cursor: "pointer", position: "sticky", top: 0, zIndex: 1,
              background: Colors.LIGHT_GRAY5, borderBottom: `1px solid ${Colors.LIGHT_GRAY2}` }}>
            <Checkbox checked={allShown} indeterminate={someShown} readOnly tabIndex={-1} style={{ margin: 0, pointerEvents: "none" }} />
            <strong>{q ? `Select all ${shown.length} matching "${q}"` : `Select all ${shown.length}`}</strong>
          </div>
          {shown.map((d, i) => {
            const on = set.has(d.docId);
            const metaLine = [d.docId, mixedTypes ? docTypeLabel(d.docType) : null, d.product ?? d.productCode, d.market, d.submissionDate]
              .filter(Boolean).join(" · ");
            return (
              // The row is the one click target (mouse, Space or Enter). The checkbox only shows state:
              // giving it its own handler as well made one click toggle twice, so nothing appeared to happen.
              <div key={`${d.docId}@${d.docVersion}`} role="option" data-doc={d.docId} aria-selected={on} tabIndex={0}
                onClick={() => toggle(d.docId)}
                onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); toggle(d.docId); } }}
                style={{ display: "flex", alignItems: "center", gap: 12, padding: "8px 12px", cursor: "pointer",
                  background: on ? Colors.LIGHT_GRAY5 : undefined, borderTop: i ? `1px solid ${Colors.LIGHT_GRAY3}` : undefined }}>
                <Checkbox checked={on} readOnly tabIndex={-1} style={{ margin: 0, pointerEvents: "none" }} />
                <div style={{ minWidth: 0 }}>
                  <div className={Classes.TEXT_OVERFLOW_ELLIPSIS}>{d.title ?? d.docId}{d.ocr && <span className={Classes.TEXT_MUTED}> · scanned</span>}</div>
                  <small className={`${Classes.TEXT_MUTED} ${Classes.TEXT_OVERFLOW_ELLIPSIS}`} style={{ display: "block" }}>{metaLine}</small>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
