#!/usr/bin/env node
// SessionStart hook: register new conversation for agent resolution and show a UI-only panel shortcut pill.
import { readFileSync } from 'node:fs';
import { enqueueSession, getDataDir } from '../lib/store.mjs';

function readEvent() {
  try {
    const raw = readFileSync(0, 'utf8').trim();
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function main() {
  const event = readEvent();
  if (event?.conversationId) {
    try {
      enqueueSession(event.conversationId, getDataDir());
    } catch {
      // Non-fatal queue error.
    }
  }
  if (process.env.AGY_JB_SHOW_PILL !== '1') {
    process.stdout.write('{}\n');
    return;
  }
  process.stdout.write(`${JSON.stringify({
    injectSteps: [
      {
        systemMessage: {
          systemMessage: '',
          metadata: {
            user_markdown: '[Open agy-jb panel](sidecar://agy-jb/dashboard/)',
          },
        },
      },
    ],
  })}\n`);
}

try {
  main();
} catch {
  process.stdout.write('{}\n');
}
