// Start a review. Visual hierarchy, top to bottom:
//   1. page title + one line
//   2. Ready-made reviews: three simple cards (name, one line, Start) — the primary choice
//   3. Your own review types: a lighter list, with "Create your own" in its heading — secondary
// Details (columns, what you provide, what it checks) live on the next page, not on the cards.
// Cards and rows also accept PDFs dropped on them.
import { Button, Card, Classes, Colors, H4, H6, Spinner } from "@blueprintjs/core";
import { useState, useEffect, type ReactNode } from "react";
import type { Template } from "../schema/types.ts";
import { api, dropped, href } from "./api.ts";
import { DeleteTemplate } from "./DeleteTemplate.tsx";
import { docTypesLabel } from "./labels.ts";
import { PageHeader } from "./kit.tsx";

export function lookupText(t: Template): string[] {
  return t.questions.filter((q) => q.compareTo?.from === "related").map((q) => {
    const c = q.compareTo as { docType: string; market?: string; latestApproved?: true };
    const label = docTypesLabel([c.docType]);
    const what = label.charAt(0).toLowerCase() + label.slice(1); // keep acronyms like SmPC intact
    return `${q.name}: compares against ${c.latestApproved ? `the current approved ${what}` : what}${c.market ? ` (${c.market})` : ""} already in the library`;
  });
}

const pdfs = (list: FileList) => [...list].filter((f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"));

/** Click, Enter/Space, or drop PDFs: all start the review. */
function useStart(t: Template, go: (t: Template, files?: File[]) => void) {
  const [over, setOver] = useState(false);
  return {
    over,
    props: {
      role: "button", tabIndex: 0, "aria-label": `Start ${t.name}`,
      onClick: () => go(t),
      onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(t); } },
      onDragOver: (e: React.DragEvent) => { e.preventDefault(); setOver(true); },
      onDragLeave: () => setOver(false),
      onDrop: (e: React.DragEvent) => { e.preventDefault(); setOver(false); const f = pdfs(e.dataTransfer.files); go(t, f.length ? f : undefined); },
    },
  };
}

function ReadyCard({ t, go }: { t: Template; go: (t: Template, files?: File[]) => void }) {
  const { over, props } = useStart(t, go);
  return (
    <Card elevation={over ? 2 : 0} interactive {...props}
      style={{ display: "flex", flexDirection: "column", gap: 8, padding: 20, outline: over ? `2px dashed ${Colors.BLUE3}` : undefined }}>
      <H4 style={{ margin: 0 }}>{t.name}</H4>
      <p className={Classes.TEXT_MUTED} style={{ margin: 0, flex: 1 }}>{t.description}</p>
      <div><Button intent="primary" rightIcon="arrow-right" text="Start" onClick={(e) => { e.stopPropagation(); go(t); }} /></div>
    </Card>
  );
}

function OwnRow({ t, go, last, onDeleted }: { t: Template; go: (t: Template, files?: File[]) => void; last: boolean; onDeleted: () => void }) {
  const { over, props } = useStart(t, go);
  return (
    <div {...props}
      style={{ display: "flex", alignItems: "center", gap: 16, padding: "10px 16px", cursor: "pointer",
        borderBottom: last ? undefined : `1px solid ${Colors.LIGHT_GRAY2}`, background: over ? Colors.LIGHT_GRAY5 : undefined }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <strong>{t.name}</strong>
        <div className={`${Classes.TEXT_MUTED} ${Classes.TEXT_OVERFLOW_ELLIPSIS}`}>{t.description}</div>
      </div>
      <Button minimal rightIcon="arrow-right" text="Start" onClick={(e) => { e.stopPropagation(); go(t); }} />
      <DeleteTemplate id={t.id} name={t.name} onDeleted={onDeleted} />
    </div>
  );
}

function Group({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section style={{ marginBottom: 32 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10, minHeight: 24 }}>
        <H6 className={Classes.TEXT_MUTED} style={{ margin: 0, textTransform: "uppercase", letterSpacing: "0.04em" }}>{title}</H6>
        {action}
      </div>
      {children}
    </section>
  );
}

export function TaskHome() {
  const [templates, setTemplates] = useState<Template[]>();
  const load = () => api.templates().then(setTemplates);
  useEffect(() => { load(); }, []);
  if (!templates) return <Spinner />;
  const builtIn = templates.filter((t) => t.builtIn);
  const custom = templates.filter((t) => !t.builtIn);
  const go = (t: Template, files?: File[]) => { if (files) dropped.set(t.id, files); location.hash = href.launch(t.id); };

  return (
    <div style={{ maxWidth: 1100 }}>
      <PageHeader title="Start a review" subtitle="Choose what to check, then add the documents. You can also drag PDFs onto a review." />

      <Group title="Ready-made">
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 16 }}>
          {builtIn.map((t) => <ReadyCard key={t.id} t={t} go={go} />)}
        </div>
      </Group>

      <Group title="Your own"
        action={<Button minimal small icon="add" text="Create your own" aria-label="Create your own review type"
          onClick={() => (location.hash = href.newTemplate())} />}>
        {custom.length === 0
          ? <p className={Classes.TEXT_MUTED}>None yet. Create one when the ready-made reviews don't fit.</p>
          : <Card elevation={0} style={{ padding: 0 }}>{custom.map((t, i) => <OwnRow key={t.id} t={t} go={go} last={i === custom.length - 1} onDeleted={load} />)}</Card>}
      </Group>
    </div>
  );
}
