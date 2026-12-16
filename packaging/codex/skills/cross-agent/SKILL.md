---
name: cross-agent
description: Get a second-opinion code review or plan review from Claude Code or Gemini CLI. Use when the user asks for another agent's view on a diff or plan. Don't use for edits.
---

# cross-agent

- `cross-agent review claude|gemini [--base REF] [--adversarial]` reviews the working-tree diff.
- `cross-agent plan-review claude|gemini --file PLAN.md` critiques a plan.
- `cross-agent ask claude|gemini "<question>"` asks about this project.
- Results are a findings table. Everything is read-only. Report failures as printed; do not retry with other flags.
