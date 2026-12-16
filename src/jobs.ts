import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { alive, killTree } from "./proc.ts";

export const DIR = ".cross-agent";

export interface Job {
  id: string;
  target: string;
  mode: string;
  pid: number;
  pgid: number;
  started: string;
  status: "running" | "done" | "failed" | "cancelled";
  resultPath: string | null;
  error?: string;
}

const dir = (root: string): string => join(root, DIR, "jobs");
const file = (root: string, id: string): string => join(dir(root), `${id}.json`);

export function ensure(root: string): void {
  mkdirSync(dir(root), { recursive: true });
  mkdirSync(join(root, DIR, "results"), { recursive: true });
  if (!existsSync(join(root, DIR, ".gitignore"))) writeFileSync(join(root, DIR, ".gitignore"), "*\n");
}

export const newId = (): string => `r-${Math.random().toString(16).slice(2, 6)}`;
export const resultFile = (root: string, id: string, ext = "md"): string =>
  join(root, DIR, "results", `${id}.${ext}`);

export function write(root: string, job: Job): void {
  ensure(root);
  writeFileSync(file(root, job.id), `${JSON.stringify(job, null, 2)}\n`);
}

export function read(root: string, id: string): Job | null {
  try {
    return JSON.parse(readFileSync(file(root, id), "utf8")) as Job;
  } catch {
    return null;
  }
}

/** Every job, with running ones whose process has gone marked failed (stale). Runs on every call. */
export function all(root: string): Job[] {
  if (!existsSync(dir(root))) return [];
  const jobs = readdirSync(dir(root))
    .filter((n) => n.endsWith(".json"))
    .flatMap((n) => {
      const j = read(root, n.slice(0, -5));
      return j ? [j] : [];
    });
  for (const j of jobs) {
    if (j.status === "running" && !alive(j.pid)) {
      j.status = existsSync(j.resultPath ?? "") ? "done" : "failed";
      j.error =
        j.status === "failed" ? "the process is gone and left no result (stale job reaped)" : undefined;
      write(root, j);
    }
  }
  return jobs.sort((a, b) => a.started.localeCompare(b.started));
}

export function cancel(root: string, id: string): "cancelled" | "not-running" | "unknown" {
  const j = read(root, id);
  if (!j) return "unknown";
  if (j.status !== "running") return "not-running";
  killTree(j.pid, j.pgid);
  j.status = "cancelled";
  write(root, j);
  return "cancelled";
}
