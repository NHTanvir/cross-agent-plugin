import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DIR, resultFile } from "./jobs.ts";

const git = (cwd: string, args: string[]): string =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 << 20,
    stdio: ["ignore", "pipe", "pipe"],
  });

/** Run a writing job in a fresh worktree so your checkout is never touched; returns the patch path. */
export async function inWorktree(
  root: string,
  id: string,
  work: (cwd: string) => Promise<void>,
): Promise<{ patch: string; changed: boolean }> {
  const wt = join(root, DIR, "wt", id);
  mkdirSync(join(root, DIR, "wt"), { recursive: true });
  git(root, ["worktree", "add", "--detach", wt, "HEAD"]);
  try {
    await work(wt);
    git(wt, ["add", "-A"]);
    const diff = git(wt, ["diff", "--cached", "--binary", "HEAD"]);
    const patch = resultFile(root, id, "patch");
    writeFileSync(patch, diff);
    return { patch, changed: diff.trim().length > 0 };
  } finally {
    try {
      git(root, ["worktree", "remove", "--force", wt]);
    } catch {
      rmSync(wt, { recursive: true, force: true });
      try {
        git(root, ["worktree", "prune"]);
      } catch {
        // nothing to prune
      }
    }
  }
}
