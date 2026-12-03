// Part 2: build your own task. A template is a list of questions, so the page reads like one:
//   1. name, 2. what people add (one choice; everything else about inputs is worked out from the questions),
//   3. how rows are built (with counts), 4. the questions as collapsed lines, one open at a time,
//   5. one row per listed item (only when a question returns a list, and after the questions it refers to),
//   then a live preview of rows and answers.
// Nothing derivable is asked (document types, required details, grouping types come from ui/templateShape.ts)
// and no engine decision is shown (which model answers is not a reviewer's choice). IDs are derived, never typed.
import {
  Button, Callout, Card, Checkbox, Classes, Collapse, Colors, FormGroup, H3, HTMLSelect, Icon, InputGroup, Radio,
  RadioGroup, Section, SectionCard, Spinner, Tag, TagInput, TextArea,
} from "@blueprintjs/core";
import { useEffect, useMemo, useState } from "react";
import type { DocSelector, DocumentMeta, Question, Template } from "../schema/types.ts";
import { api, href, type Meta } from "./api.ts";
import { DocPicker } from "./DocPicker.tsx";
import { ANSWER_LABELS, CHOICE_PRESETS, DOC_TYPE_LABELS, docNoun, docTypeLabel, fieldLabel, joinAnd } from "./labels.ts";
import { defaultGroupField, isGrouped, libraryCounts, mainType, matchMap, normalise, relatedTypes, type Bundle } from "./templateShape.ts";

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
const HIDDEN_TYPES = new Set(["unknown", "external"]);
const GROUP_FIELDS = ["protocolNo", "studyNo", "productCode", "applicationNumber"];
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const blank = (): Template => ({ id: "", name: "", description: "", version: 1, defaultDocuments: { from: "upload", docIds: [] },
  inputs: { accepts: [], requires: [] }, questions: [{ id: "q1", name: "", ask: "", answer: "text" }] });

/** A unique id for a question, from its column name. */
function qid(name: string, taken: string[], fallback: string): string {
  const base = slug(name).replace(/-/g, "_") || fallback;
  let id = base, k = 2;
  while (taken.includes(id)) id = `${base}_${k++}`;
  return id;
}

export function TemplateBuilder({ templateId, copyOf }: { templateId?: string; copyOf?: string }) {
  const [t, setT] = useState<Template | null>(templateId || copyOf ? null : blank());
  const [meta, setMeta] = useState<Meta>();
  const [all, setAll] = useState<Template[]>([]);
  const [library, setLibrary] = useState<DocumentMeta[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [open, setOpen] = useState<number | null>(templateId || copyOf ? null : 0);
  const [fixedIds, setFixedIds] = useState<Set<string>>(new Set()); // ids of questions that already existed (never renamed)

  const load = (x: Template, copy: boolean) => {
    const c = copy ? { ...x, id: "", name: `${x.name} (copy)`, version: 1 } : x;
    if (copy) delete c.builtIn;
    setT(c);
    setFixedIds(new Set(copy ? [] : x.questions.map((q) => q.id)));
  };
  useEffect(() => {
    api.meta().then(setMeta);
    api.templates().then(setAll);
    api.docs().then(setLibrary);
    if (templateId) api.template(templateId).then((x) => load(x, false));
    if (copyOf) api.template(copyOf).then((x) => load(x, true));
  }, [templateId, copyOf]);

  // Only real document types: the known list, plus any type a template already uses.
  const docTypes = useMemo(() => {
    const used = new Set([...(meta?.docTypes ?? []).filter((d) => d in DOC_TYPE_LABELS), ...all.flatMap((x) => x.inputs?.accepts ?? []),
      ...(t?.inputs?.accepts ?? [])]);
    return [...used].filter((d) => !HIDDEN_TYPES.has(d)).sort((a, b) => docTypeLabel(a).localeCompare(docTypeLabel(b)));
  }, [meta, all, t]);
  if (!t || !meta) return <Spinner />;
  const locked = !!t.builtIn;
  const isNew = !templateId;

  // What the page shows is the template with its inputs worked out; a built-in one is shown exactly as stored.
  const view = locked ? t : normalise(t);
  const main = mainType(view);
  const grouping = isGrouped(view);
  const related = grouping ? (locked ? (view.inputs?.accepts ?? []).filter((d) => d !== main) : relatedTypes(t)) : [];
  const requires = view.inputs?.requires ?? [];
  const listQs = t.questions.filter((q) => q.answer === "list" && !q.compareTo);
  const counts = libraryCounts(view, library);

  const set = (patch: Partial<Template>) => setT({ ...t, ...patch });
  const setQ = (i: number, patch: Partial<Question>) => {
    const qs = t.questions.map((q, j) => (j === i ? clean({ ...q, ...patch }) : q));
    let splitBy = t.splitBy;
    // A new question's id follows its column name; keep the row-splitting reference in step.
    if (patch.name !== undefined && !fixedIds.has(t.questions[i].id)) {
      const old = t.questions[i].id;
      const id = qid(patch.name, qs.filter((_, j) => j !== i).map((q) => q.id), `q${i + 1}`);
      qs[i] = { ...qs[i], id };
      if (splitBy === old) splitBy = id;
    }
    if (patch.answer && patch.answer !== "list" && splitBy === t.questions[i].id) splitBy = undefined;
    setT({ ...t, questions: qs, splitBy });
  };
  const move = (i: number, d: -1 | 1) => {
    const qs = [...t.questions]; const j = i + d;
    if (j < 0 || j >= qs.length) return;
    [qs[i], qs[j]] = [qs[j], qs[i]]; set({ questions: qs }); setOpen(j);
  };
  const addQuestion = () => {
    set({ questions: [...t.questions, { id: qid("", t.questions.map((q) => q.id), `q${t.questions.length + 1}`), name: "", ask: "", answer: "text" }] });
    setOpen(t.questions.length);
  };
  const setMain = (d: string) => set({ inputs: { ...t.inputs, accepts: [d], anchorType: grouping ? d : undefined } });
  const setGrouping = (on: boolean) => {
    if (on === grouping) return;
    if (!on) set({ defaultDocuments: { from: "upload", docIds: [] }, inputs: { ...t.inputs, anchorType: undefined } });
    else set({ defaultDocuments: { from: "bundle", anchors: [], matchOn: { "*": [defaultGroupField(main)] } }, inputs: { ...t.inputs, anchorType: main } });
  };
  const toggleGroupField = (type: string, f: string) => {
    const m = matchMap(view);
    const cur = m[type] ?? [];
    const next = cur.includes(f) ? cur.filter((x) => x !== f) : [...cur, f];
    if (!next.length) return; // a related type must match on something
    set({ defaultDocuments: { ...(view.defaultDocuments as Bundle), matchOn: { ...m, [type]: next } } });
  };

  const save = async () => {
    setSaving(true); setErrors([]);
    try {
      const out = { ...normalise(t), id: t.id || slug(t.name) };
      await api.saveTemplate(out);
      location.hash = href.templates();
    } catch (e) {
      setErrors((e as { body?: { errors?: string[] } }).body?.errors ?? [(e as Error).message]);
    } finally { setSaving(false); }
  };

  const one = main ? docNoun(main) : "document";
  const many = main ? docNoun(main, 2) : "documents";
  const relatedPhrase = related.length ? joinAnd(related.map((d) => docNoun(d, 2))) : "documents";
  const perRow = t.questions.filter((q) => q.id !== t.splitBy);
  const split = t.questions.find((q) => q.id === t.splitBy);
  let sectionNo = 4;

  return (
    <Card elevation={0}>
      <H3>{locked ? t.name : isNew ? "New template" : `Edit ${t.name}`}</H3>
      {locked && (
        <Callout intent="primary" icon="lock" style={{ marginBottom: 12 }} title="Built-in template">
          Built-in templates can't be changed. Make a copy to change it.
          <div style={{ marginTop: 8 }}><Button icon="duplicate" text="Make a copy" onClick={() => (location.hash = href.newTemplate(t.id))} /></div>
        </Callout>
      )}
      <fieldset disabled={locked} style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 16 }}>

        {isNew && !copyOf && (
          <FormGroup label="Start from" helperText="Copying a template is the quickest way to start.">
            <HTMLSelect value="" onChange={(e) => e.target.value && (location.hash = href.newTemplate(e.target.value))}
              options={[{ value: "", label: "Blank" }, ...all.map((x) => ({ value: x.id, label: `Copy of "${x.name}"` }))]} />
          </FormGroup>
        )}

        <Section title="1. Name and description" compact elevation={0}>
          <SectionCard>
            <FormGroup label="Name" labelFor="tb-name">
              <InputGroup id="tb-name" value={t.name} placeholder="e.g. Labelling claims vs CCDS"
                onChange={(e) => set({ name: e.target.value })} />
            </FormGroup>
            <FormGroup label="What it's for" helperText="One or two sentences. People see this when they choose a template." style={{ marginBottom: 0 }}>
              <TextArea fill value={t.description} onChange={(e) => set({ description: e.target.value })} />
            </FormGroup>
          </SectionCard>
        </Section>

        <Section title="2. Documents" compact elevation={0}>
          <SectionCard>
            <FormGroup label="Main document" labelFor="tb-main" inline style={{ marginBottom: 8 }}>
              <HTMLSelect id="tb-main" value={main ?? ""} onChange={(e) => e.target.value && setMain(e.target.value)}
                options={[...(main ? [] : [{ value: "", label: "Choose a document type…" }]),
                  ...docTypes.map((d) => ({ value: d, label: docTypeLabel(d) }))]} />
            </FormGroup>
            {main && (
              <p style={{ margin: 0 }} data-testid="tb-brings">
                {grouping
                  ? <>People add their {many}. Related {relatedPhrase} are added from the library automatically.</>
                  : <>People add their {many}, and each one becomes a row. Other files added with them are only used for comparisons.</>}
              </p>
            )}
            {main && requires.length > 0 && (
              <p className={Classes.TEXT_MUTED} style={{ margin: "6px 0 0" }} data-testid="tb-requires">
                Each {one} must have its {joinAnd(requires.map((f) => fieldLabel(f).toLowerCase()))}. People are asked to fill in anything missing.
              </p>
            )}
          </SectionCard>
        </Section>

        <Section title="3. What each row is" compact elevation={0}>
          <SectionCard>
            <RadioGroup selectedValue={grouping ? "group" : "each"} onChange={(e) => setGrouping((e.target as HTMLInputElement).value === "group")}>
              <Radio value="each" labelElement={<RowOption text={`One ${one}`} n={main ? counts.main : undefined} on={!grouping} unit={t.splitBy ? [one, many] : ["row", "rows"]} />} />
              <Radio value="group" labelElement={<RowOption n={main ? counts.main : undefined} on={grouping} unit={t.splitBy ? [one, many] : ["row", "rows"]}
                text={`One ${one} with its related documents`}
                detail={grouping && related.length ? `Related: ${joinAnd(related.map((d) => docNoun(d, 2)))}` : undefined} />} />
            </RadioGroup>
            <Collapse isOpen={grouping}>
              <div style={{ marginLeft: 26 }}>
                <div className={Classes.TEXT_MUTED} style={{ marginBottom: 6 }}>
                  Related documents are matched on:
                </div>
                {Object.entries(matchMap(view)).map(([type, fields]) => (
                  <div key={type} style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
                    <span style={{ minWidth: 200 }}>{type === "*" ? "Other documents" : docTypeLabel(type)}</span>
                    {GROUP_FIELDS.map((f) => (
                      <Checkbox key={f} inline label={fieldLabel(f)} checked={fields.includes(f)} style={{ marginBottom: 4 }}
                        onChange={() => toggleGroupField(type, f)} />
                    ))}
                  </div>
                ))}
                <small className={Classes.TEXT_MUTED}>
                  {main && counts.related > 0 && <>{plural(counts.related, "related document")} in the library match. </>}
                  To add or remove a type, change which documents the questions read.
                </small>
              </div>
            </Collapse>
          </SectionCard>
        </Section>

        <Section title="4. Questions" compact elevation={0} subtitle="Each question becomes a column in the results. Every answer comes with a quote from the documents.">
          <SectionCard padded={false}>
            {t.questions.map((q, i) => (
              <QuestionRow key={i} q={q} i={i} n={t.questions.length} open={open === i} onToggle={() => setOpen(open === i ? null : i)}
                meta={meta} docTypes={docTypes} main={main} related={related} grouping={grouping} isSplit={q.id === t.splitBy}
                onChange={(p) => setQ(i, p)} onMove={(d) => move(i, d)}
                onRemove={t.questions.length > 1 ? () => { set({ questions: t.questions.filter((_, j) => j !== i),
                  splitBy: t.splitBy === q.id ? undefined : t.splitBy }); setOpen(null); } : undefined} />
            ))}
            <div style={{ padding: "8px 12px" }}>
              <Button minimal icon="add" text="Add question" onClick={addQuestion} />
            </div>
          </SectionCard>
        </Section>

        {listQs.length > 0 && (
          <Section title={`${++sectionNo}. Split into one row per item (optional)`} compact elevation={0}>
            <SectionCard>
              <RadioGroup selectedValue={t.splitBy ?? ""} onChange={(e) => set({ splitBy: (e.target as HTMLInputElement).value || undefined })}>
                <Radio value="" label={`Keep one row per ${one}`} />
                {listQs.map((q) => (
                  <Radio key={q.id} value={q.id} label={`One row for each item in "${q.name || "Untitled question"}"`} />
                ))}
              </RadioGroup>
              <small className={Classes.TEXT_MUTED}>Useful when each {one} holds many things to check one by one, like each request in a letter.</small>
            </SectionCard>
          </Section>
        )}

        <Preview main={main} n={counts.main} one={one} many={many} perRow={perRow.length} split={split} />

        <div>
          <Button minimal small icon={advanced ? "chevron-down" : "chevron-right"} text="More options: preselect documents"
            onClick={() => setAdvanced(!advanced)} />
          <Collapse isOpen={advanced}>
            <Card elevation={0} style={{ marginTop: 8 }}>
              <p style={{ marginTop: 0 }}>Optional. These documents are already ticked when someone runs the template from the library.</p>
              <DefaultDocs t={view} docs={library} grouping={grouping} onChange={(defaultDocuments) => set({ defaultDocuments })} />
            </Card>
          </Collapse>
        </div>
      </fieldset>

      {errors.length > 0 && (
        <Callout intent="danger" title="This template can't be saved yet" style={{ marginTop: 16 }}>
          <ul style={{ margin: 0 }}>{errors.map((e) => <li key={e}>{e}</li>)}</ul>
        </Callout>
      )}
      <div style={{ marginTop: 20, display: "flex", gap: 8 }}>
        {!locked && <Button intent="primary" icon="floppy-disk" text="Save template" loading={saving} onClick={save}
          disabled={!t.name.trim() || !main} />}
        <Button text={locked ? "Back" : "Cancel"} onClick={() => history.back()} />
      </div>
    </Card>
  );
}

// unit: what the count counts. When rows are split per item, the count is documents, not rows.
function RowOption({ text, n, on, detail, unit = ["row", "rows"] }: { text: string; n?: number; on: boolean; detail?: string; unit?: [string, string] }) {
  return (
    <span>
      <span style={{ display: "inline-flex", gap: 8, alignItems: "center" }}>
        <span style={{ fontWeight: on ? 600 : 400 }}>{text}</span>
        {n !== undefined && <Tag minimal round>{n} {n === 1 ? unit[0] : unit[1]}</Tag>}
      </span>
      {detail && <span className={Classes.TEXT_MUTED} style={{ display: "block", fontSize: 12 }}>{detail}</span>}
    </span>
  );
}

/** "The library has 15 stability protocols, so a run would give 15 rows and 90 answers (6 questions each)." */
function Preview({ main, n, one, many, perRow, split }: { main?: string; n: number; one: string; many: string; perRow: number; split?: Question }) {
  let text: string;
  const has = `The library has ${n} ${n === 1 ? one : many}`;
  if (!main) text = "Choose the main document to see an estimate.";
  else if (n === 0) text = `There are no ${many} in the library yet. People add them when they run it.`;
  else if (split) text = `${has}. Each one is split into a row for every item in "${split.name || "Untitled question"}", so the number of rows is known after the run. Each row gets ${plural(perRow, "question")}.`;
  else text = `${has}, so a run would give ${plural(n, "row")} and ${plural(n * perRow, "answer")} (${plural(perRow, "question")} each).`;
  return <Callout icon="th" title="Estimate" data-testid="tb-preview">{text}</Callout>;
}

/** Drop settings that no longer apply, so a saved template stays valid. Engine-only settings are kept as they are. */
function clean(q: Question): Question {
  const out = { ...q };
  if (out.answer !== "choice") { delete out.choices; delete out.onMissing; delete out.onAmbiguous; delete out.intents; }
  if (!out.compareTo) { delete out.onMissing; delete out.onAmbiguous; }
  if (out.reads && !out.reads.length) delete out.reads;
  return out;
}

/** What a comparison looks at, in words, including the extra types and the "only later documents" rule. */
function compareWhat(cmp: { docType: string; alsoDocTypes?: string[]; latestApproved?: true; market?: string; filedAfter?: true }, main?: string): string {
  const types = [cmp.docType, ...(cmp.alsoDocTypes ?? [])].map((d) => docNoun(d)).join(" or ");
  return `${cmp.latestApproved ? "the approved " : "the "}${types}${cmp.market ? ` (${cmp.market})` : ""}` +
    (cmp.filedAfter ? ` dated after the ${main ? docNoun(main) : "document"}` : "");
}

// With one document per row there is nothing to choose, so the line shows only what is compared.
const readsSummary = (q: Question, grouping: boolean) =>
  !grouping ? "" : q.reads?.length ? q.reads.map((d) => docNoun(d, 2)).join(" + ") : "all documents in the row";

function QuestionRow({ q, i, n, open, onToggle, meta, docTypes, main, related, grouping, isSplit, onChange, onMove, onRemove }: {
  q: Question; i: number; n: number; open: boolean; onToggle: () => void; meta: Meta; docTypes: string[]; main?: string;
  related: string[]; grouping: boolean; isSplit: boolean;
  onChange: (p: Partial<Question>) => void; onMove: (d: -1 | 1) => void; onRemove?: () => void;
}) {
  const cmp = q.compareTo?.from === "related" ? q.compareTo : undefined;
  const preset = CHOICE_PRESETS.findIndex((p) => JSON.stringify(p.choices) === JSON.stringify(q.choices));
  // Types in play first, then the rest, so the usual picks are at the top of a short list.
  const readable = [...new Set([...(main ? [main] : []), ...related, ...docTypes])];
  return (
    <div style={{ borderBottom: `1px solid ${Colors.LIGHT_GRAY2}` }} data-testid="tb-question">
      <div role="button" tabIndex={0} onClick={onToggle} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onToggle())}
        style={{ display: "grid", gridTemplateColumns: "16px 24px minmax(140px, 1.4fr) 200px minmax(160px, 2fr)", gap: 12,
          alignItems: "center", padding: "10px 12px", cursor: "pointer", background: open ? Colors.LIGHT_GRAY5 : undefined }}>
        <Icon icon={open ? "chevron-down" : "chevron-right"} size={14} className={Classes.TEXT_MUTED} />
        <span className={Classes.TEXT_MUTED}>{i + 1}</span>
        <span style={{ fontWeight: 600 }}>{q.name || <span className={Classes.TEXT_MUTED} style={{ fontWeight: 400 }}>Untitled question</span>}</span>
        <span className={Classes.TEXT_MUTED}>{ANSWER_LABELS[q.answer]}{isSplit && " · one row per item"}{q.stakes === "high" && " · costly if wrong"}</span>
        <span className={Classes.TEXT_MUTED} style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {[readsSummary(q, grouping), cmp && (cmp.filedAfter ? "checked against later documents" : `checked against ${compareWhat(cmp, main)}`)].filter(Boolean).join(" · ")}
        </span>
      </div>
      {open && (
        <div style={{ padding: "4px 12px 12px 64px" }}>
          <div style={{ display: "flex", gap: 12, alignItems: "flex-end" }}>
            <FormGroup label="Column name" helperText="Shown at the top of the column." style={{ flex: 2, marginBottom: 8 }}>
              <InputGroup value={q.name} placeholder="e.g. Shelf life" onChange={(e) => onChange({ name: e.target.value })} />
            </FormGroup>
            <FormGroup label="Answer type" style={{ marginBottom: 8 }} helperText=" ">
              <HTMLSelect value={q.answer} onChange={(e) => {
                const answer = e.target.value as Question["answer"];
                onChange(answer === "choice" && !q.choices?.length ? { answer, choices: CHOICE_PRESETS[0].choices } : { answer });
              }} options={Object.entries(ANSWER_LABELS).map(([value, label]) => ({ value, label }))} />
            </FormGroup>
          </div>
          <FormGroup label="Question" helperText="Ask it the way you would ask a colleague." style={{ marginBottom: 8 }}>
            <TextArea fill autoResize value={q.ask} placeholder="e.g. What shelf life was approved, and under what storage conditions?"
              onChange={(e) => onChange({ ask: e.target.value })} />
          </FormGroup>

          {q.answer === "choice" && (
            <FormGroup label="Options" style={{ marginBottom: 8 }}
              helperText="The first option is the good result. The others get flagged for review.">
              <HTMLSelect value={preset >= 0 ? String(preset) : "custom"} style={{ marginBottom: 6 }}
                onChange={(e) => e.target.value !== "custom" && onChange({ choices: CHOICE_PRESETS[Number(e.target.value)].choices })}
                options={[...CHOICE_PRESETS.map((p, k) => ({ value: String(k), label: p.label })), { value: "custom", label: "My own options…" }]} />
              <TagInput values={q.choices ?? []} onChange={(v) => onChange({ choices: v as string[] })}
                placeholder="Type an option and press Enter" />
            </FormGroup>
          )}

          {grouping && (
            <FormGroup label="Documents to read" style={{ marginBottom: 8 }}>
              <RadioGroup inline selectedValue={q.reads?.length ? "some" : "all"}
                onChange={(e) => onChange({ reads: (e.target as HTMLInputElement).value === "all" ? undefined : [main ?? readable[0]] })}>
                <Radio value="all" label="All documents in the row" />
                <Radio value="some" label="Only these" />
              </RadioGroup>
              {!!q.reads?.length && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0 20px" }}>
                  {readable.map((d) => (
                    <Checkbox key={d} inline label={docTypeLabel(d)} checked={q.reads!.includes(d)}
                      onChange={() => onChange({ reads: q.reads!.includes(d) ? q.reads!.filter((x) => x !== d) : [...q.reads!, d] })} />
                  ))}
                </div>
              )}
            </FormGroup>
          )}

          <Checkbox label="A wrong answer here would be costly" checked={q.stakes === "high"}
            onChange={(e) => onChange({ stakes: (e.target as HTMLInputElement).checked ? "high" : undefined })} />
          {q.stakes === "high" && <div className={Classes.TEXT_MUTED} style={{ margin: "-6px 0 8px 26px", fontSize: 12 }}>
            These answers get the most careful check. It is slower and costs more.</div>}
          <Checkbox label="Check the answer against another document" checked={!!cmp} disabled={isSplit}
            onChange={(e) => onChange((e.target as HTMLInputElement).checked
              ? { compareTo: { from: "related", docType: docTypes.includes("spec") ? "spec" : docTypes[0], sameProduct: true, latestApproved: true },
                  ...(q.answer === "choice" ? {} : { answer: "choice", choices: CHOICE_PRESETS[2].choices }) }
              : { compareTo: undefined })} />
          {cmp && (
            <div style={{ marginLeft: 26 }} data-testid="tb-compare">
              <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", marginBottom: 8 }}>
                <span>Compare with</span>
                <HTMLSelect aria-label="Which version" value={cmp.latestApproved ? "approved" : "related"}
                  onChange={(e) => onChange({ compareTo: { ...cmp, latestApproved: e.target.value === "approved" ? true : undefined } })}
                  options={[{ value: "approved", label: "the approved" }, { value: "related", label: "any version of the" }]} />
                <HTMLSelect aria-label="Document to compare with" value={cmp.docType} onChange={(e) => onChange({ compareTo: { ...cmp, docType: e.target.value } })}
                  options={docTypes.map((d) => ({ value: d, label: docNoun(d) }))} />
                <span>for the same product in</span>
                <HTMLSelect aria-label="Market" value={cmp.market ?? ""} onChange={(e) => onChange({ compareTo: { ...cmp, market: e.target.value || undefined } })}
                  options={[{ value: "", label: `the same market as the ${main ? docNoun(main) : "document"}` }, ...meta.markets]} />
              </div>
              {(cmp.alsoDocTypes?.length || cmp.filedAfter) && (
                <div className={Classes.TEXT_MUTED} style={{ margin: "-2px 0 8px" }}>
                  {cmp.alsoDocTypes?.length ? `Also looks at ${joinAnd(cmp.alsoDocTypes.map((d) => docNoun(d, 2)))}. ` : ""}
                  {cmp.filedAfter ? `Only documents dated after the ${main ? docNoun(main) : "document"} count, and the most recent one is used.` : ""}
                </div>
              )}
              {q.answer === "choice" && (
                <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "6px 8px", alignItems: "center", justifyItems: "start" }}>
                  <span>If there is nothing to compare with, answer</span>
                  <HTMLSelect aria-label="If there is none" value={q.onMissing ?? ""} onChange={(e) => onChange({ onMissing: e.target.value || undefined })}
                    options={[{ value: "", label: "not found" }, ...(q.choices ?? [])]} />
                  <span>If more than one could apply, answer</span>
                  <HTMLSelect aria-label="If several could apply" value={q.onAmbiguous ?? ""} onChange={(e) => onChange({ onAmbiguous: e.target.value || undefined })}
                    options={[{ value: "", label: "not found" }, ...(q.choices ?? [])]} />
                </div>
              )}
            </div>
          )}
          {isSplit && <Callout icon="th-list" style={{ marginTop: 8 }}>Each item this question lists becomes its own row.</Callout>}

          <div style={{ marginTop: 8, display: "flex", gap: 4 }}>
            <Button small minimal icon="arrow-up" text="Move up" disabled={i === 0} onClick={() => onMove(-1)} />
            <Button small minimal icon="arrow-down" text="Move down" disabled={i === n - 1} onClick={() => onMove(1)} />
            {onRemove && <Button small minimal icon="trash" intent="danger" text="Remove" onClick={onRemove} />}
          </div>
        </div>
      )}
    </div>
  );
}

/** Advanced: documents pre-selected for a library launch. */
function DefaultDocs({ t, docs, grouping, onChange }: { t: Template; docs: DocumentMeta[]; grouping: boolean; onChange: (s: DocSelector) => void }) {
  const main = mainType(t);
  const shown = main ? docs.filter((d) => d.docType === main) : docs;
  if (grouping) {
    const b = t.defaultDocuments as Bundle;
    return <DocPicker docs={shown} selected={b.anchors} onChange={(anchors) => onChange({ ...b, anchors })} emptyText="No matching documents in the library." />;
  }
  const sel = t.defaultDocuments?.from === "upload" ? t.defaultDocuments.docIds : [];
  return <DocPicker docs={shown} selected={sel} onChange={(docIds) => onChange({ from: "upload", docIds })} emptyText="No matching documents in the library." />;
}
