// Human names for document types. Internal ids stay in data; people see these.
export const DOC_TYPE_LABELS: Record<string, string> = {
  "ectd-module-3": "Module 3 sections (3.2.P.4)",
  "spec": "Specifications",
  "ha-letter": "Health authority letters",
  "submission": "Our submissions and responses",
  "approval-letter": "Approval letters",
  "protocol": "Stability protocols",
  "amendment": "Protocol amendments",
  "deviation": "Deviation reports",
  "study-report": "Study reports",
  "certificate-of-analysis": "Certificates of analysis",
  "assessment-report-quality": "Assessment reports (quality section)",
  "product-information": "Product information (SmPC)",
  "external": "External references",
  "unknown": "Unclassified",
};

export const docTypeLabel = (t: string) => DOC_TYPE_LABELS[t] ?? t.replace(/-/g, " ");
export const docTypesLabel = (ts: string[] = []) => ts.map(docTypeLabel).join(", ");

// Model names as people know them.
export const modelLabel = (m: string) => (m === "anthropic" ? "Claude" : m === "mock" ? "Mock (free, for testing)" : m);
export const modelOptions = (ms: string[]) => ms.map((m) => ({ value: m, label: modelLabel(m) }));

// Document metadata fields as people know them (for "each document must have" and grouping).
export const FIELD_LABELS: Record<string, string> = {
  productCode: "Product", market: "Market", applicationNumber: "Application number", sequence: "eCTD sequence",
  section: "eCTD section", protocolNo: "Protocol number", studyNo: "Study number", approvalStatus: "Approval status",
};
export const fieldLabel = (f: string) => FIELD_LABELS[f] ?? f;

// Answer types as people think of them.
export const ANSWER_LABELS: Record<string, string> = {
  text: "Text", date: "Date", list: "List", table: "Table", choice: "Pick one option",
};

// Ready-made option sets for "one of a set of options" questions.
export const CHOICE_PRESETS: { label: string; choices: string[] }[] = [
  { label: "Yes / no / cannot determine", choices: ["yes", "no", "cannot determine"] },
  { label: "Met / not met / partially met / cannot determine", choices: ["met", "not met", "partially met", "cannot determine"] },
  { label: "Consistent / broader than spec / narrower than spec / not comparable / no spec found", choices: ["consistent", "broader than spec", "narrower than spec", "not comparable", "no spec found"] },
  { label: "Low / medium / high risk", choices: ["low", "medium", "high"] },
];

// Document types as a noun in a sentence: [one, many]. "Each stability protocol needs...", "15 stability protocols".
const DOC_TYPE_NOUNS: Record<string, [string, string]> = {
  "ectd-module-3": ["Module 3 section (3.2.P.4)", "Module 3 sections (3.2.P.4)"],
  "spec": ["specification", "specifications"],
  "ha-letter": ["health authority letter", "health authority letters"],
  "submission": ["submission or response", "submissions and responses"],
  "approval-letter": ["approval letter", "approval letters"],
  "protocol": ["stability protocol", "stability protocols"],
  "amendment": ["protocol amendment", "protocol amendments"],
  "deviation": ["deviation report", "deviation reports"],
  "study-report": ["study report", "study reports"],
  "certificate-of-analysis": ["certificate of analysis", "certificates of analysis"],
  "assessment-report-quality": ["assessment report (quality section)", "assessment reports (quality section)"],
  "product-information": ["product information document (SmPC)", "product information documents (SmPC)"],
};
export const docNoun = (t: string, n = 1) => (DOC_TYPE_NOUNS[t] ?? [t.replace(/-/g, " "), `${t.replace(/-/g, " ")}s`])[n === 1 ? 0 : 1];

/** "a, b and c" */
export const joinAnd = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
