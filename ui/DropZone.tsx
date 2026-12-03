// A drop target for PDFs: one dashed area with one message and one button. Blueprint has no drag-and-drop
// component, so this uses the browser's drag events; the hidden file input is the click/keyboard path.
import { Button, Classes, Colors, Icon } from "@blueprintjs/core";
import { useRef, useState } from "react";

export function DropZone({ onFiles, title = "Drop PDFs here" }: { onFiles: (f: File[]) => void; title?: string }) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const take = (list: FileList | null | undefined) => {
    const pdfs = [...(list ?? [])].filter((f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"));
    if (pdfs.length) onFiles(pdfs);
  };
  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files); }}
      style={{ border: `1px dashed ${over ? Colors.BLUE3 : Colors.GRAY4}`, borderRadius: 6, background: over ? Colors.LIGHT_GRAY4 : Colors.LIGHT_GRAY5,
        padding: "28px 16px", display: "flex", flexDirection: "column", alignItems: "center", gap: 8, textAlign: "center" }}>
      <Icon icon="cloud-upload" size={20} color={Colors.GRAY3} />
      <div style={{ fontWeight: 600 }}>{title}</div>
      <div className={Classes.TEXT_MUTED}>or</div>
      <Button icon="folder-open" text="Browse files" onClick={() => input.current?.click()} />
      <input ref={input} type="file" accept="application/pdf" multiple hidden onChange={(e) => { take(e.target.files); e.target.value = ""; }} />
    </div>
  );
}
