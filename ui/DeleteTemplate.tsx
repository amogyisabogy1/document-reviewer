// Delete one of your own templates, with a confirmation. Built-in templates cannot be deleted.
// Reviews keep a frozen copy of their template, so deleting it changes no review.
import { Alert, Button, Callout } from "@blueprintjs/core";
import { useState } from "react";
import { api } from "./api.ts";

export function DeleteTemplate({ id, name, onDeleted }: { id: string; name: string; onDeleted: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  // The button sits inside clickable rows: keep its clicks and keys (and the dialog's, which bubble through the
  // portal) from also opening the row.
  return (
    <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <Button minimal small icon="trash" intent="danger" aria-label={`Delete ${name}`} title="Delete template"
        onClick={() => { setErr(undefined); setOpen(true); }} />
      <Alert isOpen={open} intent="danger" icon="trash" confirmButtonText="Delete template" cancelButtonText="Cancel" loading={busy}
        onCancel={() => setOpen(false)}
        onConfirm={async () => {
          setBusy(true);
          try { await api.deleteTemplate(id); setOpen(false); onDeleted(); }
          catch (e) { setErr((e as Error).message); }
          finally { setBusy(false); }
        }}>
        <p>Delete the template <strong>{name}</strong>?</p>
        <p>Reviews already run with it keep their own copy and do not change. The file is moved to <code>data/trash/</code>,
          so a mistake can still be undone.</p>
        {err && <Callout intent="danger">{err}</Callout>}
      </Alert>
    </span>
  );
}
