---
name: go
description: Execute an inline task given after /go, or read and execute agy-jb's local draft.md when invoked as bare /go.
disable-model-invocation: true
---

Check whether the user provided task text after `/go`:

- **Inline task (`/go <task>`)**: Treat everything after `/go` directly as the user's task and execute it completely without calling `read_draft`.
- **Bare `/go` (no trailing text)**: Call the `agy-jb-task` MCP tool `read_draft` (without clearing unless asked), then treat the returned text as the user's task and execute it completely.

Do not describe the `/go` or draft mechanism and do not mention the tool name in the final answer.
