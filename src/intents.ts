// How a comparison's choice is coloured, and what counts as "flagged". Shared by the grid,
// the source viewer's prev/next, and the eval harness, so they can never disagree.
// Pure: no Node or browser imports.
import type { Question } from "../schema/types.ts";

export type ChoiceIntent = "success" | "warning" | "danger" | "none";

/** Default: first choice = success; onMissing / onAmbiguous = warning; any other choice = danger.
 *  A question's `intents` map overrides per choice (e.g. a legitimate difference that must not be flagged). */
export function choiceIntent(q: Question, choice: string): ChoiceIntent {
  if (q.intents?.[choice]) return q.intents[choice];
  if (choice === q.onMissing || choice === q.onAmbiguous) return "warning";
  if (q.choices?.[0] === choice) return "success";
  return "danger";
}

export const isFlagged = (q: Question, choice: string) => choiceIntent(q, choice) === "danger";
