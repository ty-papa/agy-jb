# agy-jb

Personal Google Antigravity plugin built on official plugin APIs (`agents`, `skills`, `hooks`, `MCP`, `sidecars`) with zero binary patching, 100% English content, and no external telemetry or GitHub Star prompts.

## Highlights

- **Direct session input enabled by default**: The plaintext guard defaults to **OFF** so you can type directly in any `workbench` session without being blocked; toggle it on in the panel anytime.
- **Main Agent (`agents/workbench.md`)**: English-only workspace operating policy with full local tool whitelist, MCP inheritance, compaction continuity, and image-task reading.
- **Local Task MCP (`scripts/task_mcp.mjs`)**: Zero-dependency stdio JSON-RPC 2.0 MCP server (`agy-jb-task`) exposing eager tools `get_task` and `read_draft`.
- **Upgraded Sidecar Panel (`sidecars/dashboard/`)**:
  - **Compact view (`/`)**: Auto-growing composer, **Send** (`Cmd/Ctrl+Enter`), **PNG** render & clipboard copy (`Cmd/Ctrl+Shift+Enter`, native macOS AppKit & Windows PowerShell), **Run /go**, quick **Presets** chips, and **Recent tasks** (load or resend in one click).
  - **Manage view (`/full`)**: `draft.md` editor with **Save & Run /go**, **Prompt presets** manager, and searchable **Stored tasks**.

## One-command Install / Update

macOS / Linux:

```bash
./install.sh
# Use ./install.sh --keep-helm-a to keep helm-a installed
```

Windows (PowerShell):

```powershell
.\install.ps1
```

Or install directly via `agy`:

```bash
agy plugin install https://github.com/ty-papa/agy-jb
```

Select `Main Agent -> workbench` (or `agy --agent workbench`) and optionally add `mcp(agy-jb-task/*)` to your Antigravity Allow rules.

## Test & Validate

```bash
node --test tests/test_agy_jb.mjs
agy plugin validate --json .
```
