# cross-agent-plugin: use Codex, Claude Code or Gemini CLI from each other for a second-opinion review

```
cross-agent review codex                 # from Claude Code or Gemini: review my working-tree diff
cross-agent review claude --base main    # branch against main
cross-agent plan-review gemini --file PLAN.md
cross-agent review codex --background    # then: cross-agent status / result r-7f3a / cancel r-7f3a
```

One CLI, three packagings (`packaging/claude`, `packaging/codex`, `packaging/gemini`), each calling the other agents through their own headless modes: `codex exec`, `claude -p`, `gemini -p`. No daemon, no session hooks, no env-file edits, no direct API calls.

- **Never orphans.** Each call is one child in its own process group with a timeout (`--timeout`, default 600 s); timeout and cancel kill the whole tree (`kill(-pgid)`, `taskkill /T /F`). Stale background jobs are reaped on every call.
- **Loud failures.** A non-zero exit, a timeout, Gemini exit 42/53 or an empty answer is an error with the stderr tail, never a silent empty review. Exit codes: 0 ok, 1 target failed, 2 usage, 3 target missing or not logged in, 124 timeout.
- **Structured findings.** `{severity, file, line, issue, fix}` rendered as one table (Codex via `--output-schema`, others via a JSON contract in the prompt). If the reviewer does not return valid JSON you get its raw answer plus a warning.
- **Read-only by default** (Codex `--sandbox read-only`, Claude `--permission-mode plan`, Gemini `--approval-mode plan`), no history where the CLI supports it (`--ephemeral`, `--no-session-persistence`). Flags are detected from each installed CLI's `--help`, and anything unsupported is reported as a note.
- `delegate <target> --write <task>` works only in a fresh `git worktree` under `.cross-agent/wt/` and returns a patch for you to `git apply`.
- It refuses to target the agent you are inside (`--host` or `CROSS_AGENT_HOST`) unless you pass `--self`. Nothing is written outside `.cross-agent/`.

## Limits

- Tested against the installed Codex 0.45.0, Claude Code 2.1.284 and Gemini CLI 0.1.18 only through their `--help`; a real review through each CLI was not run, and older versions lack some flags (`--ephemeral`, `--approval-mode`, `--output-format`), so those protections are reduced and the CLI says so.
- The Claude plugin, Codex skill and Gemini extension manifests were written from the documented shapes and not loaded into each host.
- No transcript transfer between agents.

MIT licensed.
