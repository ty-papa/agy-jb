#!/usr/bin/env node
// PreInvocation hook: renders UI-only task preview cards for sidecar TASK:<id> turns
// and optionally guards direct plaintext first-turn prompts on workbench sessions.
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  atomicWriteText,
  enqueueSession,
  extractInlineGoTask,
  getDataDir,
  getTask,
  isWorkbenchCached,
  matchAllowedPrompt,
  readJson,
  readSettings,
  slicePreview,
  writeConversationDraft,
} from '../lib/store.mjs';

const BLOCK_MESSAGE = 'Blocked: avoid pasting long plaintext directly. Submit via the agy-jb panel (TASK:<id>) or save to draft.md and send /go. You can disable the plaintext guard in the panel.';
const BLOCK_MARK = 'avoid pasting long plaintext directly';
const LEDGER_FILE = 'guard-ledger.json';
const CARD_LEDGER_FILE = 'task-card-ledger.json';
const CARD_PREVIEW_GRAPHEMES = 180;
const TAIL_BYTES = 256 * 1024;
const LEDGER_MAX_ENTRIES = 60;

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

function allow() {
  process.stdout.write('{}\n');
}

function hashText(text) {
  return createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex').slice(0, 24);
}

function expandHome(p) {
  const s = String(p || '').trim();
  if (!s) return '';
  return s.startsWith('~') ? join(homedir(), s.slice(1)) : s;
}

function extractUserText(content) {
  const raw = String(content || '');
  const m = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/.exec(raw);
  return (m ? m[1] : raw).trim();
}

function readTranscriptRecords(event, convId) {
  const candidates = [];
  if (event.transcriptPath) candidates.push(expandHome(event.transcriptPath));
  if (convId) {
    candidates.push(join(homedir(), '.gemini', 'antigravity', 'brain', convId, '.system_generated', 'logs', 'transcript.jsonl'));
  }
  for (const file of candidates) {
    try {
      if (!file || !existsSync(file)) continue;
      const size = statSync(file).size;
      if (size <= 0) continue;
      const start = Math.max(0, size - TAIL_BYTES);
      const len = size - start;
      const fd = openSync(file, 'r');
      let text;
      try {
        const buf = Buffer.alloc(len);
        readSync(fd, buf, 0, len, start);
        text = buf.toString('utf8');
      } finally {
        closeSync(fd);
      }
      if (start > 0) {
        const nl = text.indexOf('\n');
        text = nl >= 0 ? text.slice(nl + 1) : '';
      }
      const out = [];
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        try {
          const rec = JSON.parse(line);
          if (rec && typeof rec === 'object') out.push(rec);
        } catch {
          // Ignore partial or malformed lines.
        }
      }
      if (out.length) return out;
    } catch {
      // Try next candidate path.
    }
  }
  return null;
}

function analyzeLastUserTurn(records) {
  if (!Array.isArray(records)) return null;
  let uIdx = -1;
  for (let i = records.length - 1; i >= 0; i--) {
    const r = records[i];
    if (r.type === 'USER_INPUT' || r.source === 'USER_EXPLICIT') {
      uIdx = i;
      break;
    }
  }
  if (uIdx < 0) return null;
  const userRec = records[uIdx];
  const latestPrompt = extractUserText(userRec.content);
  const after = records.slice(uIdx + 1);

  let hasSidecarTrigger = false;
  let hasPriorBlock = false;
  for (const r of after) {
    const c = String(r.content || '');
    if (r.type === 'SYSTEM_MESSAGE' && (/\[Message\][\s\S]*?sender=system/i.test(c) || /content=TASK:[a-z0-9]{8,16}\b/i.test(c))) {
      hasSidecarTrigger = true;
    }
    if (r.type === 'ERROR_MESSAGE' && c.includes(BLOCK_MARK)) {
      hasPriorBlock = true;
    }
  }

  const key = `${userRec.step_index ?? uIdx}:${userRec.created_at || ''}:${hashText(latestPrompt)}`;
  return { key, latestPrompt, hasSidecarTrigger, hasPriorBlock };
}

function loadLedger(dataDir) {
  return readJson(join(dataDir, LEDGER_FILE), {});
}

function saveLedgerEntry(dataDir, convId, entry) {
  try {
    const ledger = loadLedger(dataDir);
    ledger[convId] = entry;
    const keys = Object.keys(ledger);
    if (keys.length > LEDGER_MAX_ENTRIES) {
      keys
        .sort((a, b) => Number(ledger[a]?.at || 0) - Number(ledger[b]?.at || 0))
        .slice(0, keys.length - LEDGER_MAX_ENTRIES)
        .forEach((k) => { delete ledger[k]; });
    }
    atomicWriteText(join(dataDir, LEDGER_FILE), JSON.stringify(ledger));
  } catch {
    // Non-fatal ledger error.
  }
}

function findLatestSidecarTaskTurn(records) {
  if (!Array.isArray(records) || !records.length) return null;
  let lastUserIdx = -1;
  for (let i = records.length - 1; i >= 0; i--) {
    const r = records[i];
    if (r?.type === 'USER_INPUT' || r?.source === 'USER_EXPLICIT') {
      lastUserIdx = i;
      break;
    }
  }
  for (let i = records.length - 1; i > lastUserIdx; i--) {
    const r = records[i];
    if (r?.type !== 'SYSTEM_MESSAGE') continue;
    const m = /content=TASK:([a-z0-9]{8,16})\b/i.exec(String(r.content || ''));
    if (!m) continue;
    const token = `TASK:${m[1].toLowerCase()}`;
    return {
      id: m[1].toLowerCase(),
      token,
      key: `${r.step_index ?? 'na'}:${r.created_at || ''}:${token}`,
    };
  }
  return null;
}

function emitTaskCard(dataDir, convId, scTask) {
  let text = null;
  try { text = getTask(scTask.id, dataDir); } catch { text = null; }
  if (text === null) return 'skip';

  const ledger = readJson(join(dataDir, CARD_LEDGER_FILE), {});
  if (ledger?.[convId]?.key && ledger[convId].key === scTask.key) return 'duplicate';
  try {
    const next = { ...ledger, [convId]: { key: scTask.key, at: Date.now() } };
    const keys = Object.keys(next);
    if (keys.length > 60) {
      keys.sort((a, b) => Number(next[a]?.at || 0) - Number(next[b]?.at || 0))
        .slice(0, keys.length - 60)
        .forEach((k) => { delete next[k]; });
    }
    atomicWriteText(join(dataDir, CARD_LEDGER_FILE), JSON.stringify(next));
  } catch {
    // Continue emitting card even if ledger write fails.
  }

  const raw = String(text).trim();
  const short = slicePreview(raw, CARD_PREVIEW_GRAPHEMES);
  const preview = short === raw ? raw : `${short}...`;
  const escapeHtml = (s) => String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const bodyLines = preview ? preview.split(/\r?\n/).map(escapeHtml).join('<br>') : '(empty task)';
  const markdown =
    '<span style="display:block; margin:6px 0; padding:6px 10px; border-left:3px solid #e0712f; background-color:rgba(224,113,47,0.10); border-radius:5px; animation: fade-in 0.4s ease-out both;">' +
    '<span style="color:#d25924; font-weight:600; font-size:12px;">TASK</span> ' +
    `<span style="font-family:monospace; opacity:0.75; font-size:12px;">${scTask.token}</span>` +
    `<br><span style="line-height:1.5;">${bodyLines}</span></span>`;

  process.stdout.write(`${JSON.stringify({
    injectSteps: [
      {
        systemMessage: {
          systemMessage: '',
          metadata: { user_markdown: markdown },
        },
      },
    ],
  })}\n`);
  return 'emitted';
}

function main() {
  const event = readEvent();
  if (!event) return allow();

  if (typeof event.invocationNum === 'number' && event.invocationNum > 0) {
    return allow();
  }

  const dataDir = getDataDir();
  const convId = event.conversationId;
  if (convId) {
    const inlineGo = extractInlineGoTask(event.lastUserInput);
    if (inlineGo) {
      try {
        writeConversationDraft(convId, inlineGo, dataDir);
      } catch {
        // Non-fatal draft save failure.
      }
    }
  }
  if (convId && process.env.AGY_JB_TASK_CARD !== '0') {
    try {
      const scTask = findLatestSidecarTaskTurn(readTranscriptRecords(event, convId));
      if (scTask) {
        const cardState = emitTaskCard(dataDir, convId, scTask);
        if (cardState === 'emitted') return;
        if (cardState === 'duplicate') return allow();
      }
    } catch {
      // Non-fatal preview card failure.
    }
  }
  if (process.env.AGY_JB_GUARD === '0' || !readSettings(dataDir).guardEnabled) {
    return allow();
  }

  if (!convId || !isWorkbenchCached(convId, dataDir)) {
    if (convId) {
      try { enqueueSession(convId, dataDir); } catch { /* ignore */ }
    }
    return allow();
  }

  const verdict = matchAllowedPrompt(event.lastUserInput);
  if (verdict.allowed) return allow();

  const inputHash = hashText(event.lastUserInput);
  const turn = analyzeLastUserTurn(readTranscriptRecords(event, convId));
  if (turn && matchAllowedPrompt(turn.latestPrompt).allowed) {
    return allow();
  }

  const ledger = loadLedger(dataDir);
  const seen = ledger[convId];

  if (turn) {
    if (turn.hasSidecarTrigger) return allow();
    if (turn.hasPriorBlock) return allow();
    if (seen?.key && seen.key === turn.key) return allow();
    if (turn.latestPrompt && turn.latestPrompt !== String(event.lastUserInput ?? '').trim()) return allow();
  } else if (seen?.hash && seen.hash === inputHash) {
    return allow();
  }

  saveLedgerEntry(dataDir, convId, { key: turn?.key || '', hash: inputHash, at: Date.now() });
  process.stdout.write(`${JSON.stringify({
    injectSteps: [
      {
        errorMessage: {
          userMessage: BLOCK_MESSAGE,
        },
      },
    ],
    terminationBehavior: 'terminate',
  })}\n`);
}

try {
  main();
} catch {
  allow();
}
