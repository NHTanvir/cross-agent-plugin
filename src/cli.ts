import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { diffContext, planContext } from "./context.ts";
import { parseFindings, table } from "./findings.ts";
import * as jobs from "./jobs.ts";
import { type Mode, prompt } from "./prompts.ts";
import { ask, TARGETS, type Target, TargetError } from "./targets/index.ts";
import { inWorktree } from "./worktree.ts";

export interface Io {
  out(text: string): void;
  err(text: string): void;
  cwd: string;
  readStdin(): string;
}

export const COMMANDS: [string, string][] = [
  [
    "review <codex|claude|gemini> [--base REF] [--adversarial] [--background]",
    "Second-opinion review of your working-tree diff (or a branch against REF)",
  ],
  ["plan-review <target> [--file PLAN.md]", "Critique a plan from a file or stdin"],
  ["ask <target> <question...>", "Ask another agent about this project (read-only)"],
  [
    "delegate <target> --write <task...>",
    "Let another agent make changes in a fresh git worktree; returns a patch",
  ],
  ["status | result <id> | cancel <id>", "Background jobs"],
];

const OPTIONS = {
  base: { type: "string" },
  adversarial: { type: "boolean" },
  background: { type: "boolean" },
  file: { type: "string" },
  write: { type: "boolean" },
  self: { type: "boolean" },
  host: { type: "string" },
  timeout: { type: "string" },
  json: { type: "boolean" },
  "job-id": { type: "string" },
  help: { type: "boolean", short: "h" },
} as const;

class UsageError extends Error {}

export const help = (): string =>
  [
    "Usage: cross-agent <command>",
    "",
    ...COMMANDS.map(([u, d]) => `  ${u.padEnd(74)} ${d}`),
    "",
    "Read-only by default. Exit codes: 0 ok, 1 target failed, 2 usage, 3 target missing or not logged in, 124 timeout.",
  ].join("\n");

export async function main(argv: string[], io: Io): Promise<number> {
  try {
    return await run(argv, io);
  } catch (error) {
    if (error instanceof TargetError) {
      io.err(`error: ${error.message}`);
      return error.code;
    }
    io.err(`error: ${(error as Error).message}`);
    return error instanceof UsageError ? 2 : 1;
  }
}

function target(value: string | undefined, host: string | undefined, self: boolean): Target {
  if (!value || !TARGETS.includes(value as Target))
    throw new UsageError(`the first argument must be one of: ${TARGETS.join(", ")}`);
  if (!self && (host ?? process.env.CROSS_AGENT_HOST) === value)
    throw new UsageError(
      `you are already inside ${value}. Pick another target, or pass --self to ask it anyway`,
    );
  return value as Target;
}

function timeout(v: string | undefined): number {
  const s = v === undefined ? 600 : Number(v);
  if (!Number.isFinite(s) || s < 5) throw new UsageError("--timeout must be a number of seconds, at least 5");
  return s * 1000;
}

async function review(
  io: Io,
  t: Target,
  mode: Mode,
  body: string,
  extra: string,
  root: string,
  timeoutMs: number,
  write = false,
  onStart?: Parameters<typeof ask>[0]["onStart"],
): Promise<string> {
  const { text, notes } = await ask({
    target: t,
    prompt: prompt(mode, body, extra),
    cwd: root,
    write,
    schema: resolve(dirname(fileURLToPath(import.meta.url)), "..", "schemas", "findings.json"),
    timeoutMs,
    onStart,
  });
  for (const n of notes) io.err(`note: ${n}`);
  if (mode === "ask") return text;
  const parsed = parseFindings(text);
  if (parsed.warning) io.err(`warning: ${parsed.warning}`);
  return parsed.review ? table(parsed.review) : text;
}

async function run(argv: string[], io: Io): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: OPTIONS,
    allowPositionals: true,
    strict: true,
  });
  const [command, a, ...rest] = positionals;
  if (values.help || !command) {
    io.out(help());
    return command || values.help ? 0 : 2;
  }
  const root = resolve(io.cwd);
  const ms = timeout(values.timeout);
  jobs.all(root);

  if (command === "status") {
    const list = jobs.all(root);
    if (!list.length) io.out("no jobs");
    for (const j of list)
      io.out(
        `${j.id}  ${j.status.padEnd(9)} ${j.target} ${j.mode}  ${j.started}${j.error ? `  (${j.error})` : ""}`,
      );
    return 0;
  }
  if (command === "result") {
    const j = a ? jobs.read(root, a) : null;
    if (!j) throw new UsageError(`no job ${a ?? ""}`);
    if (j.status === "running") {
      io.err(`${j.id} is still running`);
      return 1;
    }
    if (!j.resultPath) {
      io.err(`${j.id} ${j.status}${j.error ? `: ${j.error}` : ""}`);
      return 1;
    }
    io.out(readFileSync(j.resultPath, "utf8").trimEnd());
    return 0;
  }
  if (command === "cancel") {
    const r = a ? jobs.cancel(root, a) : "unknown";
    io.out(
      r === "cancelled" ? `cancelled ${a}` : r === "not-running" ? `${a} is not running` : `no job ${a}`,
    );
    return r === "unknown" ? 1 : 0;
  }

  const t = target(a, values.host, values.self ?? false);

  if (values["job-id"]) {
    // hidden worker used by --background: run the saved request and write the result file
    const j = jobs.read(root, values["job-id"]);
    if (!j) return 1;
    const req = JSON.parse(readFileSync(jobs.resultFile(root, j.id, "request.json"), "utf8")) as {
      mode: Mode;
      body: string;
      extra: string;
    };
    try {
      const text = await review(io, t, req.mode, req.body, req.extra, root, ms);
      writeFileSync(jobs.resultFile(root, j.id), `${text}\n`);
      j.status = "done";
      j.resultPath = jobs.resultFile(root, j.id);
    } catch (error) {
      j.status = "failed";
      j.error = (error as Error).message.split("\n")[0];
    }
    jobs.write(root, j);
    return j.status === "done" ? 0 : 1;
  }

  if (command === "delegate") {
    if (!values.write)
      throw new UsageError(
        "delegate needs --write: the agent will make changes, in a separate git worktree, and you get a patch",
      );
    const task = rest.join(" ");
    if (!task) throw new UsageError("usage: cross-agent delegate <target> --write <task...>");
    jobs.ensure(root);
    const id = jobs.newId();
    const { patch, changed } = await inWorktree(root, id, async (wt) => {
      const { notes } = await ask({
        target: t,
        prompt: `${task}\n\nMake the change in this working copy. Do not commit.`,
        cwd: wt,
        write: true,
        timeoutMs: ms,
      });
      for (const n of notes) io.err(`note: ${n}`);
    });
    io.out(changed ? `patch: ${patch}\nApply it with: git apply ${patch}` : "the agent made no changes");
    return 0;
  }

  let mode: Mode;
  let body: string;
  const extra = "";
  if (command === "review") {
    mode = values.adversarial ? "adversarial" : "review";
    const d = diffContext(root, values.base);
    body = `Changed files: ${d.files.join(", ")}\n\n${d.text}`;
    if (d.truncated) io.err("warning: the diff was truncated to keep the prompt small");
  } else if (command === "plan-review") {
    mode = "plan-review";
    body = planContext(values.file, values.file ? "" : io.readStdin());
  } else if (command === "ask") {
    mode = "ask";
    body = rest.join(" ");
    if (!body) throw new UsageError("usage: cross-agent ask <target> <question...>");
  } else throw new UsageError(`unknown command "${command}". Run cross-agent --help`);

  if (values.background) {
    jobs.ensure(root);
    const id = jobs.newId();
    writeFileSync(jobs.resultFile(root, id, "request.json"), JSON.stringify({ mode, body, extra }));
    const child = spawn(
      process.execPath,
      [
        process.argv[1] as string,
        command,
        t,
        "--job-id",
        id,
        "--timeout",
        String(ms / 1000),
        ...(values.self ? ["--self"] : []),
      ],
      { cwd: root, detached: true, stdio: "ignore" },
    );
    child.unref();
    jobs.write(root, {
      id,
      target: t,
      mode,
      pid: child.pid as number,
      pgid: child.pid as number,
      started: new Date().toISOString(),
      status: "running",
      resultPath: null,
    });
    io.out(`started ${id}. Check with: cross-agent status   Get it with: cross-agent result ${id}`);
    return 0;
  }
  io.out(await review(io, t, mode, body, extra, root, ms));
  return 0;
}
