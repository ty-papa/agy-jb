# agy-jb

Personal Google Antigravity plugin built on official plugin APIs (`agents`, `skills`, `hooks`, `MCP`, `sidecars`) with zero binary patching, 100% English content, and no external telemetry or GitHub Star prompts.

## Components

- **Main Agent (`agents/workbench.md`)**: English-only workspace operating policy with full local tool whitelist (`read_file`, `write_file`, `edit_file`, `run_command`, etc.) and MCP inheritance.
- **Local Task MCP (`scripts/task_mcp.mjs`)**: Zero-dependency stdio JSON-RPC 2.0 MCP server (`agy-jb-task`) exposing eager tools:
  - `get_task({ id })` — resolves `TASK:<id>` tokens from `~/.gemini/agy-jb/tasks/<id>.txt`
  - `read_draft({ clear })` — reads `~/.gemini/agy-jb/draft.md` (triggered by `/go`)
- **Hooks (`hooks.json`)**:
  - `SessionStart` (`scripts/hooks/session_start.mjs`) — registers session IDs and adds a UI-only panel shortcut pill.
  - `PreInvocation` (`scripts/hooks/prompt_guard.mjs`) — renders a UI-only local preview card for sidecar `TASK:<id>` turns and optionally guards first-turn plaintext input on `workbench` sessions.
- **Sidecar Panel (`sidecars/dashboard/`)**:
  - Compact toolbar view (`/`) for sending `TASK:<id>` (Send / Pill / Copy modes) and toggling policy injection or plaintext guard.
  - Full sidebar view (`/full`) for editing `draft.md` and managing stored tasks.

## Install

```bash
agy plugin install https://github.com/ty-papa/agy-jb
```

Or from a local checkout:

```bash
agy plugin install ./agy-jb
```

Select `Main Agent -> workbench` (or `agy --agent workbench`) and optionally add `mcp(agy-jb-task/*)` to your allow rules.

## Test & Validate

```bash
node --test tests/test_agy_jb.mjs
agy plugin validate --json .
```
