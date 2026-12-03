// How one answer looks in the grid. Status and value are different things:
//   ok          -> the value (a choice is a coloured dot and a word; an overdue date is red)
//   not_found   -> "Not found" in muted text, never an empty cell
//   unverified  -> "Unverified" with a warning icon and NO value beside it
// Colour only carries meaning: green = fine, orange = needs a look, red = flagged.
import { Classes, Colors, Icon } from "@blueprintjs/core";
import type { Cell, Question } from "../schema/types.ts";
import { choiceIntent, type ChoiceIntent } from "../src/intents.ts";
import { isOverdueCell } from "../src/summary.ts";
import { Dot } from "./kit.tsx";

export const tagIntent = (i: ChoiceIntent) => (i === "none" ? undefined : i);
export const INTENT_COLOR: Record<ChoiceIntent, string> = {
  success: Colors.GREEN3, warning: Colors.ORANGE3, danger: Colors.RED3, none: Colors.GRAY3,
};

/** Display text for a value. Tolerant of shape, so one odd cell can never take down the grid. */
export function valueText(q: Question, c: Cell): string {
  const v = (c.value ?? {}) as Record<string, unknown>;
  if (Array.isArray(v.items)) return (v.items as unknown[]).map(String).join("; ");
  if (Array.isArray(v.rows)) return (v.rows as unknown[][]).map((r) => (Array.isArray(r) ? r.join(" · ") : String(r))).join(" | ");
  const own = v[q.answer === "date" ? "date" : q.answer === "choice" ? "choice" : "text"];
  if (own != null) return String(own);
  const first = Object.values(v)[0];
  return first == null ? "" : typeof first === "string" ? first : JSON.stringify(first);
}

/** settled: the row's outcome is a good one (e.g. "met"), so a past due date is not overdue. See rowSettled. */
export function CellView({ q, c, today, wrap, settled }: { q: Question; c: Cell | undefined; today: string; wrap?: boolean; settled?: boolean }) {
  const clip: React.CSSProperties = wrap ? {} : { display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
  if (!c) return <span className={Classes.TEXT_MUTED}>Not run</span>;
  if (c.status === "unverified") {
    return <span className={Classes.TEXT_MUTED} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <Icon icon="warning-sign" size={12} color={Colors.ORANGE3} />Unverified</span>;
  }
  if (c.status === "not_found") return <span className={Classes.TEXT_MUTED}>Not found</span>;
  if (q.answer === "choice") {
    const choice = (c.value as { choice: string }).choice;
    return <Dot color={INTENT_COLOR[choiceIntent(q, choice)]}>{choice}</Dot>;
  }
  const text = valueText(q, c);
  if (isOverdueCell(q, c, today, settled)) return <span style={{ ...clip, color: Colors.RED3 }} title={text}>{text}, overdue</span>;
  return <span style={clip} title={text}>{text}</span>;
}

/** Cells the reviewer should look at: a flagged choice, or no verified answer. */
export const needsReview = (q: Question, c: Cell | undefined) =>
  !!c && (c.status === "unverified" ||
    (c.status === "ok" && q.answer === "choice" && choiceIntent(q, (c.value as { choice: string }).choice) === "danger"));
