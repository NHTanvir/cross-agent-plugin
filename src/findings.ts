export interface Finding {
  severity: "high" | "medium" | "low";
  file: string;
  line: number | null;
  issue: string;
  fix: string;
}

export interface Review {
  summary: string;
  findings: Finding[];
}

export interface Parsed {
  review: Review | null;
  raw: string;
  warning?: string;
}

function valid(v: unknown): v is Review {
  if (typeof v !== "object" || v === null) return false;
  const r = v as Review;
  return (
    typeof r.summary === "string" &&
    Array.isArray(r.findings) &&
    r.findings.every(
      (f) =>
        f &&
        ["high", "medium", "low"].includes(f.severity) &&
        typeof f.file === "string" &&
        (f.line === null || Number.isInteger(f.line)) &&
        typeof f.issue === "string" &&
        typeof f.fix === "string",
    )
  );
}

/** Parse the reviewer's JSON, bare or in a fenced block. Anything else falls back to the raw text with a warning. */
export function parseFindings(text: string): Parsed {
  const candidates = [
    text.trim(),
    ...[...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => (m[1] as string).trim()),
  ];
  const brace = text.indexOf("{");
  if (brace !== -1 && text.lastIndexOf("}") > brace)
    candidates.push(text.slice(brace, text.lastIndexOf("}") + 1));
  for (const c of candidates) {
    try {
      const v = JSON.parse(c);
      if (valid(v)) return { review: v, raw: text };
    } catch {
      // try the next candidate
    }
  }
  return {
    review: null,
    raw: text,
    warning: "the reviewer did not return the findings JSON; showing its raw answer",
  };
}

const cell = (s: string): string => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

export function table(r: Review): string {
  const order = { high: 0, medium: 1, low: 2 };
  const rows = [...r.findings].sort((a, b) => order[a.severity] - order[b.severity]);
  return [
    r.summary,
    "",
    ...(rows.length
      ? [
          "| Severity | Where | Issue | Fix |",
          "|---|---|---|---|",
          ...rows.map(
            (f) =>
              `| ${f.severity} | ${cell(f.file)}${f.line ? `:${f.line}` : ""} | ${cell(f.issue)} | ${cell(f.fix)} |`,
          ),
        ]
      : ["No findings."]),
  ].join("\n");
}
