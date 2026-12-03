// Launch a review from a template:
//   1. Add documents: dropped files and/or documents picked from the library
//   2. Confirm what each new file is (details proposed by the model, corrected by a person)
//   3. Check what each row will be compared against, name it, and launch
// Layout follows ui/kit.tsx: breadcrumb → title → muted subtitle → panels with small section labels;
// one primary action per step, bottom right.
import { Button, Callout, Classes, Colors, FormGroup, HTMLSelect, HTMLTable, InputGroup, NonIdealState, Spinner } from "@blueprintjs/core";
import { useEffect, useState } from "react";
import type { DocumentMeta, MetadataFields, Template } from "../schema/types.ts";
import { api, dropped, href, launchedJobs, type Meta, type Preflight, type Proposal } from "./api.ts";
import { DocPicker } from "./DocPicker.tsx";
import { DropZone } from "./DropZone.tsx";
import { Dot, PageHeader, Panel, SectionLabel, Steps } from "./kit.tsx";
import { docTypeLabel, docTypesLabel, fieldLabel, modelOptions } from "./labels.ts";
import { lookupText } from "./TaskHome.tsx";

// Markets offered when confirming metadata: those already in the library, plus the usual ones.
const COMMON_MARKETS = ["United States", "European Union", "Canada"];
const STEPS = ["Add documents", "Confirm what they are", "Check and launch"];

export function Launch({ templateId }: { templateId: string }) {
  const [t, setT] = useState<Template>();
  const [meta, setMeta] = useState<Meta>();
  const [library, setLibrary] = useState<DocumentMeta[]>([]);
  const [files, setFiles] = useState<File[]>(() => { const f = dropped.get(templateId) ?? []; dropped.delete(templateId); return f; });
  const [picked, setPicked] = useState<string[]>([]);
  const [showLibrary, setShowLibrary] = useState(false);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState<string>();
  const [err, setErr] = useState<string>();
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [edits, setEdits] = useState<Record<string, MetadataFields>>({});
  const [staged, setStaged] = useState<string[]>([]);
  const [pre, setPre] = useState<Preflight>();
  const [name, setName] = useState("");
  const [model, setModel] = useState("mock");

  useEffect(() => {
    api.template(templateId).then((x) => { setT(x); setName(`${x.name}, ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`); });
    api.meta().then((m) => { setMeta(m); setModel(m.models.includes("anthropic") ? "anthropic" : m.models[0]); });
    api.docs().then(setLibrary);
  }, [templateId]);
  if (!t || !meta) return <Spinner />;

  const accepts = t.inputs?.accepts ?? [];
  const primary = t.inputs?.anchorType ?? accepts[0];
  const required = t.inputs?.requires ?? [];
  const missingFor = (f?: MetadataFields) => !f || (primary && f.docType !== primary) ? [] : required.filter((k) => !f[k as keyof MetadataFields]);
  const count = files.length + picked.length;

  const readDocuments = async () => {
    setErr(undefined);
    // Same limit as the server (POST /api/uploads in src/server.ts). Checked here so the message names the file, instead of the
    // browser's "Load failed" when the server closes the connection on an oversized upload.
    const big = files.filter((f) => f.size > 50 * 1024 * 1024);
    if (big.length) {
      setErr(`${big.map((f) => `${f.name} (${(f.size / 1048576).toFixed(0)} MB)`).join(", ")} ${big.length === 1 ? "is" : "are"} larger than the 50 MB upload limit. Remove ${big.length === 1 ? "it" : "them"}, or compress or split the PDF.`);
      return;
    }
    try {
      const ids: string[] = [];
      for (const [i, f] of files.entries()) {
        setBusy(`Uploading ${i + 1} of ${files.length}: ${f.name}`);
        ids.push((await api.stage(f)).docId);
      }
      setStaged(ids);
      setBusy(model === "anthropic" ? "Reading the documents and working out what each one is…" : "Reading the documents…");
      const ps = await api.process([...new Set([...ids, ...picked])], model);
      setProposals(ps);
      setEdits(Object.fromEntries(ps.filter((p) => p.fields).map((p) => [p.docId, p.fields!])));
      setStep(1);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(undefined); }
  };

  const confirmDocuments = async () => {
    setErr(undefined); setBusy("Saving document details…");
    try {
      const mine = proposals.filter((p) => p.fields && p.proposedBy !== "library");
      if (mine.length) await api.confirm(mine.map((p) => ({ docId: p.docId, fields: edits[p.docId] })));
      setBusy("Checking what each document will be compared against…");
      setPre(await api.preflight(t.id, proposals.filter((p) => p.fields).map((p) => p.docId)));
      setStep(2);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(undefined); }
  };

  const launch = async () => {
    setErr(undefined); setBusy("Starting the review…");
    try {
      const r = await api.launch({ templateId: t.id, name, documents: pre!.documents, uploaded: staged, model });
      launchedJobs.set(r.id, r.jobId);
      location.hash = href.review(r.id);
    } catch (e) { setErr((e as Error).message); setBusy(undefined); }
  };

  const set = (docId: string, patch: Partial<MetadataFields>) => setEdits({ ...edits, [docId]: { ...edits[docId], ...patch } });
  const blocking = proposals.filter((p) => p.fields && missingFor(edits[p.docId]).length).length;
  const checks = lookupText(t).map((l) => l.split(": ").slice(1).join(": "));
  // Only templates with a comparison question (CMC vs label, letters vs later approval) show what each row is compared against.
  const compares = t.questions.some((q) => q.compareTo);
  // Only bundles (a protocol read with its amendments and deviations) have anything to show here.
  const together = !!pre?.units.some((u) => u.docs.length > 1);

  /** Bottom bar: secondary on the left, the one primary action on the right. It sticks to the bottom of the window,
   *  so the next step is in reach without scrolling past a long list of documents (120 letters). */
  const footer = (left: React.ReactNode, right: React.ReactNode) => (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 16,
      position: "sticky", bottom: 0, zIndex: 2, padding: "12px 0", background: Colors.LIGHT_GRAY5,
      borderTop: `1px solid ${Colors.LIGHT_GRAY2}` }}>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>{left}</div>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>{right}</div>
    </div>
  );

  return (
    <div style={{ maxWidth: 1100 }}>
      <PageHeader crumbs={[{ text: "Start a review", href: href.tasks() }, { text: t.name }]} title={t.name} subtitle={t.description} />
      <Steps steps={STEPS} current={step} />
      {err && <Callout intent="danger" style={{ marginBottom: 12 }}>{err}</Callout>}
      {busy && <Callout icon={<Spinner size={16} />} style={{ marginBottom: 12 }}>{busy}</Callout>}

      {step === 0 && (
        <>
          <Panel>
            <SectionLabel>Your files</SectionLabel>
            <DropZone onFiles={(f) => setFiles([...files, ...f.filter((x) => !files.some((y) => y.name === x.name && y.size === x.size))])}
              title={`Drop ${accepts.length ? docTypesLabel(accepts).toLowerCase() : "PDFs"} here`} />
            {files.length > 0 && (
              <div style={{ marginTop: 12 }}>
                {files.map((f, i) => (
                  <div key={f.name + i} style={{ display: "flex", alignItems: "center", gap: 12, padding: "6px 0", borderBottom: `1px solid ${Colors.LIGHT_GRAY2}` }}>
                    <span style={{ flex: 1 }}>{f.name}</span>
                    <span className={Classes.TEXT_MUTED}>{(f.size / 1024).toFixed(0)} KB</span>
                    <Button minimal small icon="cross" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))} />
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel style={{ marginTop: 16 }}>
            <SectionLabel action={!showLibrary && <Button minimal small icon="folder-open" text="Choose from the library" onClick={() => setShowLibrary(true)} />}>
              Documents already in the library {picked.length > 0 && `· ${picked.length} chosen`}
            </SectionLabel>
            {showLibrary
              ? <DocPicker docs={accepts.length ? library.filter((d) => accepts.includes(d.docType)) : library} selected={picked} onChange={setPicked}
                  emptyText="No library documents of the expected types." />
              : <p className={Classes.TEXT_MUTED} style={{ margin: 0 }}>Use documents that were added before, instead of or as well as new files.</p>}
          </Panel>

          {checks.length > 0 && <p className={Classes.TEXT_MUTED} style={{ margin: "12px 2px 0" }}>Also checks: {checks.join("; ")}.</p>}
          {footer(
            meta.models.length > 1 ? <><span className={Classes.TEXT_MUTED}>Read with</span>
              <HTMLSelect minimal value={model} options={modelOptions(meta.models)} onChange={(e) => setModel(e.target.value)} /></> : <span />,
            <Button intent="primary" rightIcon="arrow-right" disabled={!count || !!busy} onClick={readDocuments}
              text={count ? `Continue with ${count} document${count === 1 ? "" : "s"}` : "Continue"} />,
          )}
        </>
      )}

      {step === 1 && (
        <>
          <Panel padding={0}>
            <div style={{ padding: "16px 20px 8px" }}>
              <SectionLabel>Check each document</SectionLabel>
              <p className={Classes.TEXT_MUTED} style={{ margin: 0 }}>
                {proposals.some((p) => p.proposedBy !== "library") ? "New files were read and their details filled in for you. Correct anything that's wrong." : "These come from the library and were checked when they were added."}
                {required.length > 0 && <> Each {docTypeLabel(primary ?? "").toLowerCase().replace(/s$/, "")} needs: {required.map(fieldLabel).join(", ")}.</>}
              </p>
            </div>
            <div style={{ overflowX: "auto", padding: "0 9px 8px" }}>
              <HTMLTable compact style={{ width: "100%" }}>
                <thead><tr><th style={{ width: "28%" }}>Document</th><th>Type</th><th>Product</th><th>Market</th><th>Application</th><th>Date</th><th>Protocol</th></tr></thead>
                <tbody>
                  {proposals.map((p) => {
                    if (!p.fields) return <tr key={p.docId}><td>{p.filename}</td><td colSpan={6}><Dot color={Colors.RED3}>{p.error}</Dot></td></tr>;
                    const f = edits[p.docId];
                    const ro = p.proposedBy === "library";
                    const miss = missingFor(f);
                    // A product read from this document that the library does not have yet (kept from the proposal, so
                    // it stays in the list after someone picks another product and changes their mind).
                    const fresh = p.fields.productCode && !meta.products.some((x) => x.code === p.fields!.productCode)
                      ? { code: p.fields.productCode, name: p.fields.product ?? p.fields.productCode } : undefined;
                    const bad = (k: string) => (miss.includes(k) ? "danger" : undefined);
                    const txt = (k: keyof MetadataFields, w = 120) => (
                      <InputGroup small value={(f[k] as string) ?? ""} disabled={ro} intent={bad(k)} style={{ width: w }}
                        onChange={(e) => set(p.docId, { [k]: e.target.value || null })} />
                    );
                    const plain = (v: string | null | undefined) => v ? <span>{v}</span> : <span className={Classes.TEXT_MUTED}>Not set</span>;
                    if (ro) {
                      // Library documents were confirmed before: show their details as plain text, not locked inputs.
                      return (
                        <tr key={p.docId}>
                          <td><div>{f.title}</div><small className={Classes.TEXT_MUTED}>From the library</small></td>
                          <td>{plain(docTypeLabel(f.docType))}</td><td>{plain(f.product ?? f.productCode)}</td><td>{plain(f.market)}</td>
                          <td>{plain(f.applicationNumber)}</td><td style={{ whiteSpace: "nowrap" }}>{plain(f.submissionDate)}</td><td>{plain(f.protocolNo)}</td>
                        </tr>
                      );
                    }
                    return (
                      <tr key={p.docId}>
                        <td>
                          <div>{p.filename}</div>
                          <small className={Classes.TEXT_MUTED}>New file{p.ocr ? " · scanned (OCR)" : ""}</small>
                        </td>
                        <td><HTMLSelect value={f.docType} onChange={(e) => set(p.docId, { docType: e.target.value })} style={{ minWidth: 190 }}
                          options={[...new Set([f.docType, ...accepts, ...meta.docTypes.filter((d) => d !== "unknown")])].map((d) => ({ value: d, label: docTypeLabel(d) }))} /></td>
                        <td><HTMLSelect value={f.productCode ?? ""} style={{ minWidth: 190 }}
                          onChange={(e) => { const pr = [...meta.products, ...(fresh ? [fresh] : [])].find((x) => x.code === e.target.value); set(p.docId, { productCode: pr?.code ?? null, product: pr?.name ?? null }); }}
                          options={[{ value: "", label: miss.includes("productCode") ? "Choose…" : "Not set" },
                            // A product read from this document that the library does not have yet.
                            ...(fresh ? [{ value: fresh.code, label: `${fresh.name} (new)` }] : []),
                            ...meta.products.map((x) => ({ value: x.code, label: x.name }))]} />
                          {miss.includes("productCode") && <div><Dot color={Colors.RED3}><small>needed</small></Dot></div>}</td>
                        <td><HTMLSelect value={f.market ?? ""} onChange={(e) => set(p.docId, { market: e.target.value || null })} style={{ minWidth: 140 }}
                          options={[{ value: "", label: miss.includes("market") ? "Choose…" : "Not set" }, ...[...new Set([...meta.markets, ...COMMON_MARKETS])].sort()]} />
                          {miss.includes("market") && <div><Dot color={Colors.RED3}><small>needed</small></Dot></div>}</td>
                        <td>{txt("applicationNumber", 130)}</td><td>{txt("submissionDate", 105)}</td><td>{txt("protocolNo", 110)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </HTMLTable>
            </div>
          </Panel>
          {footer(
            <>{blocking > 0 && <Dot color={Colors.ORANGE3}>{blocking} document{blocking === 1 ? " is" : "s are"} missing details; those rows may come back not found</Dot>}
              <Button minimal icon="arrow-left" text="Back" onClick={() => setStep(0)} disabled={!!busy} /></>,
            <Button intent="primary" rightIcon="arrow-right" text="Confirm and continue" onClick={confirmDocuments} disabled={!!busy} />,
          )}
        </>
      )}

      {step === 2 && pre && (
        <>
          {pre.units.length === 0 ? (
            <Panel><NonIdealState icon="warning-sign" title="Nothing to review"
              description={t.inputs?.anchorType ? `This review needs at least one ${docTypeLabel(t.inputs.anchorType).toLowerCase().replace(/s$/, "")}. None of the documents is one.` : "No documents were chosen."} /></Panel>
          ) : (
            <Panel padding={0}>
              <div style={{ padding: "16px 20px 8px" }}>
                <SectionLabel>What will be reviewed</SectionLabel>
                <p className={Classes.TEXT_MUTED} style={{ margin: 0 }}>
                  {pre.units.length} document{pre.units.length === 1 ? "" : "s"} · {pre.questionsPerRow} questions each{pre.splitsRows ? " · rows are split once the documents are read" : ""}.
                </p>
              </div>
              <div style={{ padding: "0 9px 8px" }}><HTMLTable compact style={{ width: "100%" }}>
                <thead><tr><th>Document</th>{together && <th>Read together with</th>}{compares && <th>Compared against</th>}</tr></thead>
                <tbody>{pre.units.map((u) => (
                  <tr key={u.unitId}>
                    <td>{u.docs[0].title ?? u.unitId}{u.missing.length > 0 && <div><Dot color={Colors.ORANGE3}><small>missing {u.missing.map(fieldLabel).join(", ")}</small></Dot></div>}</td>
                    {together && <td className={Classes.TEXT_MUTED}>{u.docs.slice(1).map((d) => d.title ?? d.docId).join("; ") || "Nothing else"}</td>}
                    {compares && <td>{u.lookups.length === 0 ? <span className={Classes.TEXT_MUTED}>Not compared</span> : u.lookups.map((l) => (
                      <div key={l.questionId}>
                        {l.status === "resolved"
                          ? <Dot color={Colors.GREEN3}>{l.docs.join(", ")}{l.pending.length ? <span className={Classes.TEXT_MUTED}> · pending {l.pending.join(", ")}</span> : null}</Dot>
                          : <Dot color={Colors.ORANGE3}>{l.status === "missing"
                              ? `Nothing in the library: will answer "${t.questions.find((q) => q.id === l.questionId)?.onMissing ?? "not found"}"`
                              : `Several candidates: held as "${t.questions.find((q) => q.id === l.questionId)?.onAmbiguous ?? "not found"}"`}</Dot>}
                      </div>
                    ))}</td>}
                  </tr>
                ))}</tbody>
              </HTMLTable></div>
            </Panel>
          )}
          <Panel style={{ marginTop: 16 }}>
            <div style={{ display: "flex", gap: 16, alignItems: "flex-end", flexWrap: "wrap" }}>
              <FormGroup label="Name this review" style={{ flex: 1, minWidth: 280, marginBottom: 0 }}>
                <InputGroup value={name} onChange={(e) => setName(e.target.value)} />
              </FormGroup>
              {meta.models.length > 1 && <FormGroup label="Model" style={{ marginBottom: 0 }}>
                <HTMLSelect value={model} options={modelOptions(meta.models)} onChange={(e) => setModel(e.target.value)} />
              </FormGroup>}
            </div>
            {model === "mock" && <p className={Classes.TEXT_MUTED} style={{ margin: "10px 0 0" }}>
              No API key is set, so this runs the offline test model. Its answers are crude.</p>}
          </Panel>
          {footer(
            <Button minimal icon="arrow-left" text="Back" onClick={() => setStep(1)} disabled={!!busy} />,
            <Button intent="primary" icon="play" text="Launch review" disabled={!pre.units.length || !name.trim() || !!busy} onClick={launch} />,
          )}
        </>
      )}
    </div>
  );
}
