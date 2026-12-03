import { Button, Card, H3, HTMLTable, Spinner, Tag } from "@blueprintjs/core";
import { useEffect, useState } from "react";
import type { Template } from "../schema/types.ts";
import { api, href } from "./api.ts";
import { DeleteTemplate } from "./DeleteTemplate.tsx";
import { docTypesLabel } from "./labels.ts";

export function Templates() {
  const [ts, setTs] = useState<Template[]>();
  const load = () => api.templates().then(setTs);
  useEffect(() => { load(); }, []);
  if (!ts) return <Spinner />;
  return (
    <Card elevation={0}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <H3 style={{ margin: 0 }}>Templates</H3>
        <Button intent="primary" icon="add" text="Create a template" onClick={() => (location.hash = href.newTemplate())} />
      </div>
      <HTMLTable compact interactive style={{ width: "100%" }}>
        <thead><tr><th>Template</th><th>Questions</th><th>Drop</th><th /></tr></thead>
        <tbody>{ts.map((t) => (
          <tr key={t.id} onClick={() => (location.hash = href.editTemplate(t.id))}>
            <td><strong>{t.name}</strong> <Tag minimal>v{t.version}</Tag> {t.builtIn && <Tag minimal intent="primary">built-in</Tag>}<br /><small>{t.description}</small></td>
            <td>{t.questions.filter((q) => q.id !== t.splitBy).map((q) => q.name).join(", ")}</td>
            <td>{docTypesLabel(t.inputs?.accepts) || "Any"}</td>
            <td style={{ whiteSpace: "nowrap" }} onClick={(e) => e.stopPropagation()}>
              <Button small intent="primary" icon="play" text="Run" onClick={() => (location.hash = href.launch(t.id))} />{" "}
              <Button small icon="duplicate" text="Duplicate" onClick={() => (location.hash = href.newTemplate(t.id))} />
              {!t.builtIn && <>{" "}<DeleteTemplate id={t.id} name={t.name} onDeleted={load} /></>}
            </td>
          </tr>
        ))}</tbody>
      </HTMLTable>
    </Card>
  );
}
