import { type ChildProcess, execFile, spawn } from "node:child_process";

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  signal: string | null;
}

/** Kill a process and everything it started. Posix: the whole process group. Windows: taskkill /T /F. */
export function killTree(pid: number, pgid?: number): void {
  if (process.platform === "win32") {
    execFile("taskkill", ["/PID", String(pid), "/T", "/F"], () => undefined);
    return;
  }
  for (const target of [-(pgid ?? pid), pid]) {
    try {
      process.kill(target, "SIGKILL");
    } catch {
      // already gone
    }
  }
}

export const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

export function tail(text: string, lines = 15): string {
  return text.trimEnd().split("\n").slice(-lines).join("\n");
}

/** One child in its own process group, with a timeout that kills the whole tree. */
export function run(
  file: string,
  args: string[],
  opts: {
    cwd?: string;
    timeoutMs: number;
    input?: string;
    env?: NodeJS.ProcessEnv;
    onStart?: (child: ChildProcess) => void;
  },
): Promise<RunResult> {
  return new Promise((resolve) => {
    const child = spawn(file, args, {
      cwd: opts.cwd,
      env: opts.env ?? process.env,
      detached: process.platform !== "win32",
      stdio: ["pipe", "pipe", "pipe"],
      shell: process.platform === "win32" && /\.(cmd|bat)$/i.test(file),
    });
    opts.onStart?.(child);
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout?.on("data", (c: Buffer) => {
      stdout += c.toString();
    });
    child.stderr?.on("data", (c: Buffer) => {
      stderr += c.toString();
    });
    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid) killTree(child.pid);
    }, opts.timeoutMs);
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ code: 127, stdout, stderr: `${stderr}${e.message}`, timedOut, signal: null });
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (child.pid && process.platform !== "win32") killTree(child.pid);
      resolve({ code, stdout, stderr, timedOut, signal });
    });
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(opts.input ?? "");
  });
}
