export const CONTRACT = `Reply with ONLY a JSON object (a fenced \`\`\`json block is fine) shaped like:
{"summary": "<two sentences>", "findings": [{"severity": "high|medium|low", "file": "<path>", "line": <integer or null>, "issue": "<what is wrong>", "fix": "<what to do>"}]}
Report only real problems you can point to. An empty findings list is a valid answer. Do not edit any files.`;

export type Mode = "review" | "adversarial" | "plan-review" | "ask";

export function prompt(mode: Mode, body: string, extra = ""): string {
  const intro: Record<Mode, string> = {
    review:
      "You are doing a second-opinion code review of the change below. Look for bugs, missing tests, security problems and risky behaviour changes.",
    adversarial:
      "You are an adversarial reviewer. Assume the change below is wrong and try to break it: edge cases, concurrency, failure paths, abuse.",
    "plan-review":
      "You are reviewing a plan before any code is written. Find gaps, wrong assumptions, risky steps and missing checks. Use the file field for the plan section or step.",
    ask: "Answer the question below about the project in the current folder. Be specific and cite files.",
  };
  return mode === "ask"
    ? `${intro.ask}\n\n${body}\n${extra}`
    : `${intro[mode]}\n\n${extra ? `${extra}\n\n` : ""}${body}\n\n${CONTRACT}`;
}
