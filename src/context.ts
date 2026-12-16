import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

export const MAX_BYTES = 120_000;

export interface Context {
  text: string;
  truncated: boolean;
  files: string[];
}

function git(cwd: string, args: string[]): string {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      maxBuffer: 64 << 20,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const msg = (error as { stderr?: string }).stderr?.toString().trim().split("\n").pop() ?? "git failed";
    throw new Error(`git: ${msg}`);
  }
}

/** The diff to review: the working tree against HEAD, or against --base. Capped so the prompt stays small. */
export function diffContext(cwd: string, base?: string): Context {
  const range = base ? [`${base}...HEAD`] : ["HEAD"];
  let diff = git(cwd, ["diff", "--no-color", "--no-ext-diff", ...range]);
  if (!base) {
    const untracked = git(cwd, ["ls-files", "-o", "--exclude-standard"]).split("\n").filter(Boolean);
    for (const f of untracked.slice(0, 20)) {
      try {
        diff += `\ndiff --git a/${f} b/${f}\nnew file\n${readFileSync(`${cwd}/${f}`, "utf8")
          .split("\n")
          .map((l) => `+${l}`)
          .join("\n")}\n`;
      } catch {
        // unreadable or binary
      }
    }
  }
  const files = git(cwd, ["diff", "--name-only", ...range])
    .split("\n")
    .filter(Boolean);
  if (!diff.trim())
    throw new Error(
      base ? `no changes between ${base} and HEAD` : "no changes to review (the working tree matches HEAD)",
    );
  const truncated = Buffer.byteLength(diff) > MAX_BYTES;
  return {
    text: truncated
      ? `${Buffer.from(diff).subarray(0, MAX_BYTES).toString("utf8")}\n…(diff truncated at ${MAX_BYTES} bytes; ${files.length} files changed)`
      : diff,
    truncated,
    files,
  };
}

export function planContext(file: string | undefined, stdin: string): string {
  const text = file ? readFileSync(file, "utf8") : stdin;
  if (!text.trim()) throw new Error("plan-review needs a plan file or text on stdin");
  return text.length > MAX_BYTES ? `${text.slice(0, MAX_BYTES)}\n…(plan truncated)` : text;
}
