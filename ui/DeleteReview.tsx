// Delete a review, with a confirmation that says what happens. Used on the reviews list and a review's page.
import { Alert, Button, Callout } from "@blueprintjs/core";
import { useState } from "react";
import { api } from "./api.ts";

export function DeleteReview({ id, name, runs, onDeleted, small }: {
  id: string; name: string; runs?: number; onDeleted: () => void; small?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  return (
    <>
      <Button minimal small={small} icon="trash" intent="danger" text={small ? undefined : "Delete"} aria-label={`Delete ${name}`}
        onClick={(e) => { e.stopPropagation(); setErr(undefined); setOpen(true); }} />
      <Alert isOpen={open} intent="danger" icon="trash" confirmButtonText="Delete review" cancelButtonText="Cancel" loading={busy}
        onCancel={() => setOpen(false)}
        onConfirm={async () => {
          setBusy(true);
          try { await api.deleteReview(id); setOpen(false); onDeleted(); }
          catch (e) { setErr((e as Error).message); }
          finally { setBusy(false); }
        }}>
        <p>Delete <strong>{name}</strong>?</p>
        <p>This removes the review{runs != null ? ` and its ${runs} run${runs === 1 ? "" : "s"}` : " and its runs"}. Its documents stay in the library.
          The files are moved to <code>data/trash/</code>, so a mistake can still be undone.</p>
        {err && <Callout intent="danger">{err}</Callout>}
      </Alert>
    </>
  );
}
