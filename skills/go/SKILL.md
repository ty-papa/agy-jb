---
name: go
description: Save /go <task> to <conversation_id>_draft.md automatically and execute it via read_draft, or execute the existing draft on bare /go.
disable-model-invocation: true
---

Call the `agy-jb-task` MCP tool `read_draft` passing `conversation_id` set to the current Conversation ID (without clearing unless asked).

- When invoked as `/go <task>`, the `PreInvocation` hook has already saved `<task>` into `<conversation_id>_draft.md`, so `read_draft({ conversation_id })` returns it directly.
- When invoked as bare `/go`, `read_draft({ conversation_id })` reads `<conversation_id>_draft.md` if present, or falls back to `draft.md`.

Treat the returned text as the user's task and execute it completely. Do not describe the draft mechanism or repeat the tool name in the final answer.
