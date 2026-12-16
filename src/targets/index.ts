import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type RunResult, run, tail } from "../proc.ts";

export type Target = "codex" | "claude" | "gemini";
export const TARGETS: Target[] = ["codex", "claude", "gemini"];

export interface Call {
  target: Target;
  prompt: string;
  cwd: string;
  write: boolean;
  schema?: string;
  timeoutMs: number;
  onStart?: Parameters<typeof run>[2]["onStart"];
}

export class TargetError extends Error {
  constructor(
    message: string,
    readonly code: 1 | 3 | 124,
  ) {
    super(message);
  }
}

const help = new Map<string, string>();
/** Read a CLI's --help once, to see which flags this installed version supports. */
export function helpText(bin: string, args: string[]): string {
  const key = `${bin} ${args.join(" ")}`;
  if (!help.has(key)) {
    try {
      help.set(
        key,
        execFileSync(bin, [...args, "--help"], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
          timeout: 15_000,
        }),
      );
    } catch (error) {
      const e = error as { stdout?: string; stderr?: string; code?: string };
      if (e.code === "ENOENT") throw new TargetError(`${bin} is not installed or not on PATH`, 3);
      help.set(key, `${e.stdout ?? ""}${e.stderr ?? ""}`);
    }
  }
  return help.get(key) as string;
}

const bin = (t: Target): string => process.env[`CROSS_AGENT_${t.toUpperCase()}_BIN`] ?? t;

export interface Built {
  file: string;
  args: string[];
  notes: string[];
  readResult: (r: RunResult) => string;
  cleanup: () => void;
}

export function build(c: Call): Built {
  const file = bin(c.target);
  const notes: string[] = [];
  if (c.target === "codex") {
    const h = helpText(file, ["exec"]);
    const dir = mkdtempSync(join(tmpdir(), "cross-agent-"));
    const out = join(dir, "last.txt");
    const args = ["exec", "--sandbox", c.write ? "workspace-write" : "read-only", "-o", out];
    if (h.includes("--ephemeral")) args.push("--ephemeral");
    else notes.push("this Codex version has no --ephemeral, so the run may be saved to its history");
    if (h.includes("--skip-git-repo-check")) args.push("--skip-git-repo-check");
    if (c.schema && h.includes("--output-schema")) args.push("--output-schema", c.schema);
    args.push(c.prompt);
    return {
      file,
      args,
      notes,
      readResult: (r) => {
        try {
          return readFileSync(out, "utf8");
        } catch {
          return r.stdout;
        }
      },
      cleanup: () => rmSync(dir, { recursive: true, force: true }),
    };
  }
  if (c.target === "claude") {
    const h = helpText(file, []);
    const args = ["-p", c.prompt, "--permission-mode", c.write ? "acceptEdits" : "plan"];
    if (h.includes("--output-format")) args.push("--output-format", "json");
    if (h.includes("--no-session-persistence")) args.push("--no-session-persistence");
    else notes.push("this Claude Code version has no --no-session-persistence");
    return {
      file,
      args,
      notes,
      readResult: (r) => {
        try {
          const j = JSON.parse(r.stdout) as { result?: string; is_error?: boolean };
          return typeof j.result === "string" ? j.result : r.stdout;
        } catch {
          return r.stdout;
        }
      },
      cleanup: () => undefined,
    };
  }
  const h = helpText(file, []);
  const args = ["-p", c.prompt];
  if (h.includes("--approval-mode")) args.push("--approval-mode", c.write ? "auto_edit" : "plan");
  else
    notes.push(
      c.write
        ? "this Gemini CLI has no --approval-mode: --write is not supported"
        : "this Gemini CLI has no read-only plan mode; tools that need approval are not auto-approved, but it was not run in a sandbox",
    );
  if (h.includes("--output-format")) args.push("--output-format", "json");
  return {
    file,
    args,
    notes,
    readResult: (r) => {
      try {
        const j = JSON.parse(r.stdout) as { response?: string };
        return typeof j.response === "string" ? j.response : r.stdout;
      } catch {
        return r.stdout;
      }
    },
    cleanup: () => undefined,
  };
}

const GEMINI_EXIT: Record<number, string> = {
  42: "Gemini rejected the input (exit 42): check the prompt and flags",
  53: "Gemini stopped after too many turns (exit 53)",
};

/** Run the target once. A non-zero exit, a timeout or an empty answer is always an error with the stderr tail. */
export async function ask(c: Call): Promise<{ text: string; notes: string[] }> {
  const b = build(c);
  if (c.write && c.target === "gemini" && b.notes.some((n) => n.includes("not supported")))
    throw new TargetError(b.notes.join("; "), 1);
  try {
    const r = await run(b.file, b.args, { cwd: c.cwd, timeoutMs: c.timeoutMs, onStart: c.onStart });
    if (r.timedOut)
      throw new TargetError(
        `${c.target} timed out after ${Math.round(c.timeoutMs / 1000)}s; its process tree was killed`,
        124,
      );
    if (r.code === 127 && /ENOENT/.test(r.stderr))
      throw new TargetError(`${c.target} is not installed or not on PATH`, 3);
    if (r.code !== 0) {
      const auth = /not logged in|login|api key|authenticate|unauthor/i.test(r.stderr);
      throw new TargetError(
        `${c.target} failed${r.code === null ? ` (${r.signal})` : ` with exit ${r.code}`}${c.target === "gemini" && r.code && GEMINI_EXIT[r.code] ? `: ${GEMINI_EXIT[r.code]}` : ""}${auth ? " (is it logged in?)" : ""}\n${tail(r.stderr || r.stdout)}`,
        auth ? 3 : 1,
      );
    }
    const text = b.readResult(r).trim();
    if (!text) throw new TargetError(`${c.target} returned an empty answer\n${tail(r.stderr)}`, 1);
    return { text, notes: b.notes };
  } finally {
    b.cleanup();
  }
}
