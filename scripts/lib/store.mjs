// Shared persistent storage for MCP, hooks, and sidecar (default ~/.gemini/agy-jb).
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';

export const TOKEN_PREFIX = 'TASK:';
export const TOKEN_ID_RE = /^[a-z0-9]{8,16}$/;
export const FULL_TOKEN_RE = /^TASK:([a-z0-9]{8,16})$/;
export const GO_TRIGGER_RE = /^\/go(?:\s+[\s\S]+)?$/i;
export const AGENT_TTL_MS = 10 * 60 * 1000;
export const TASK_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const TASK_MAX_COUNT = 200;
export const SESSION_SAFE_RE = /[^A-Za-z0-9_-]/g;

export function getDataDir() {
  const override = (process.env.AGY_JB_DATA_DIR || '').trim();
  if (override) return resolve(override);
  return join(homedir(), '.gemini', 'agy-jb');
}

export function getTasksDir(dataDir = getDataDir()) {
  return join(dataDir, 'tasks');
}

export function getDraftPath(dataDir = getDataDir()) {
  return join(dataDir, 'draft.md');
}

export function getConversationDraftPath(conversationId, dataDir = getDataDir()) {
  const id = safeSessionId(conversationId);
  if (!id) return getDraftPath(dataDir);
  return join(dataDir, `${id}_draft.md`);
}

export function extractInlineGoTask(text) {
  const trimmed = String(text ?? '').trim();
  const m = /^\/go\s+([\s\S]+)$/i.exec(trimmed);
  return m ? m[1].trim() : '';
}

export function getAgentsFile(dataDir = getDataDir()) {
  return join(dataDir, 'agents.json');
}

export function getSessionQueueFile(dataDir = getDataDir()) {
  return join(dataDir, 'session-queue.json');
}

export function getStateFile(dataDir = getDataDir()) {
  return join(dataDir, 'state.json');
}

export function getGuardOffFile(dataDir = getDataDir()) {
  return join(dataDir, '.no-guard');
}

export function getPresetsFile(dataDir = getDataDir()) {
  return join(dataDir, 'presets.json');
}

export function safeSessionId(raw) {
  return String(raw ?? '').trim().replace(SESSION_SAFE_RE, '').slice(0, 64);
}

export function isValidTaskId(id) {
  return typeof id === 'string' && TOKEN_ID_RE.test(id);
}

export function slicePreview(text, maxGraphemes = 80) {
  const str = String(text ?? '').trim();
  if (!str) return '';
  try {
    const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    const parts = [];
    for (const item of seg.segment(str)) {
      if (parts.length >= maxGraphemes) break;
      parts.push(item.segment);
    }
    return parts.join('');
  } catch {
    return Array.from(str).slice(0, maxGraphemes).join('');
  }
}

export function matchAllowedPrompt(text) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return { allowed: true, reason: 'empty' };
  const token = FULL_TOKEN_RE.exec(trimmed);
  if (token) return { allowed: true, reason: 'task', id: token[1] };
  if (GO_TRIGGER_RE.test(trimmed)) return { allowed: true, reason: 'draft' };
  return { allowed: false, reason: 'plaintext' };
}

export function atomicWriteText(target, content) {
  mkdirSync(dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, content, 'utf8');
  try {
    renameSync(tmp, target);
  } catch {
    try {
      writeFileSync(target, content, 'utf8');
    } finally {
      rmSync(tmp, { force: true });
    }
  }
}

export function readJson(file, fallback) {
  try {
    if (!existsSync(file)) return fallback;
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function resolveTaskPath(id, dataDir) {
  if (!isValidTaskId(id)) throw new Error(`invalid task id: ${String(id).slice(0, 32)}`);
  const dir = resolve(getTasksDir(dataDir));
  const full = resolve(dir, `${id}.txt`);
  if (!full.startsWith(dir + sep)) throw new Error('task path escapes tasks directory');
  return full;
}

export function pruneTasks(dataDir = getDataDir(), now = Date.now()) {
  const dir = getTasksDir(dataDir);
  if (!existsSync(dir)) return 0;
  const entries = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.txt')) continue;
    const full = join(dir, name);
    try {
      entries.push({ full, mtime: statSync(full).mtimeMs });
    } catch {
      // File already removed.
    }
  }
  entries.sort((a, b) => b.mtime - a.mtime);
  let removed = 0;
  entries.forEach((entry, index) => {
    if (index >= TASK_MAX_COUNT || now - entry.mtime > TASK_MAX_AGE_MS) {
      try {
        rmSync(entry.full, { force: true });
        removed += 1;
      } catch {
        // Non-fatal prune failure.
      }
    }
  });
  return removed;
}

export function storeTask(text, dataDir = getDataDir()) {
  const body = String(text ?? '');
  if (!body.trim()) throw new Error('empty task');
  const id = randomBytes(6).toString('hex');
  atomicWriteText(resolveTaskPath(id, dataDir), body);
  pruneTasks(dataDir);
  return { id, token: `${TOKEN_PREFIX}${id}` };
}

export function getTask(id, dataDir = getDataDir()) {
  const full = resolveTaskPath(String(id ?? '').trim().toLowerCase(), dataDir);
  if (!existsSync(full)) return null;
  return readFileSync(full, 'utf8');
}

export function listTasks(limit = 20, dataDir = getDataDir()) {
  const dir = getTasksDir(dataDir);
  if (!existsSync(dir)) return [];
  const items = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.txt')) continue;
    const id = name.slice(0, -4);
    if (!isValidTaskId(id)) continue;
    const full = join(dir, name);
    try {
      const st = statSync(full);
      const preview = slicePreview(readFileSync(full, 'utf8'), 80);
      items.push({ id, token: `${TOKEN_PREFIX}${id}`, preview, size: st.size, mtimeMs: st.mtimeMs });
    } catch {
      // Skip concurrently removed files.
    }
  }
  return items.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, limit);
}

export function deleteTask(id, dataDir = getDataDir()) {
  const full = resolveTaskPath(String(id ?? '').trim().toLowerCase(), dataDir);
  if (!existsSync(full)) return false;
  rmSync(full, { force: true });
  return true;
}

export function readDraft({ conversationId = '', clear = false, dataDir = getDataDir() } = {}) {
  const convId = safeSessionId(conversationId);
  if (convId) {
    const convPath = getConversationDraftPath(convId, dataDir);
    if (existsSync(convPath)) {
      const convText = readFileSync(convPath, 'utf8');
      if (convText.trim()) {
        if (clear) atomicWriteText(convPath, '');
        return convText;
      }
    }
  }
  const path = getDraftPath(dataDir);
  if (!existsSync(path)) return '';
  const text = readFileSync(path, 'utf8');
  if (clear && text.trim()) atomicWriteText(path, '');
  return text;
}

export function writeDraft(text, dataDir = getDataDir()) {
  const path = getDraftPath(dataDir);
  atomicWriteText(path, String(text ?? ''));
  return path;
}

export function writeConversationDraft(conversationId, text, dataDir = getDataDir()) {
  const path = getConversationDraftPath(conversationId, dataDir);
  atomicWriteText(path, String(text ?? ''));
  return path;
}

export function readAgents(dataDir = getDataDir()) {
  const data = readJson(getAgentsFile(dataDir), {});
  return Array.isArray(data) ? {} : data;
}

export function isFreshAgentEntry(entry, now = Date.now(), ttlMs = AGENT_TTL_MS) {
  return Boolean(
    entry
      && typeof entry === 'object'
      && typeof entry.checkedAt === 'number'
      && entry.checkedAt > 1e12
      && now - entry.checkedAt < ttlMs,
  );
}

export function setAgentEntry(sessionId, active, dataDir = getDataDir(), now = Date.now()) {
  const id = safeSessionId(sessionId);
  if (!id) return null;
  const map = readAgents(dataDir);
  map[id] = { workbench: Boolean(active), checkedAt: now };
  atomicWriteText(getAgentsFile(dataDir), JSON.stringify(map));
  return map[id];
}

export function isWorkbenchCached(sessionId, dataDir = getDataDir(), now = Date.now()) {
  const id = safeSessionId(sessionId);
  if (!id) return false;
  const entry = readAgents(dataDir)[id];
  return isFreshAgentEntry(entry, now) && entry.workbench === true;
}

export function enqueueSession(sessionId, dataDir = getDataDir()) {
  const id = safeSessionId(sessionId);
  if (!id) return;
  const file = getSessionQueueFile(dataDir);
  const current = readJson(file, []);
  const list = Array.isArray(current) ? current.filter((x) => typeof x === 'string' && x !== id) : [];
  list.unshift(id);
  atomicWriteText(file, JSON.stringify(list.slice(0, 64)));
}

export function drainSessionQueue(dataDir = getDataDir()) {
  const file = getSessionQueueFile(dataDir);
  const current = readJson(file, []);
  const list = Array.isArray(current) ? current.filter((x) => typeof x === 'string' && x) : [];
  if (list.length) atomicWriteText(file, '[]');
  return list;
}

export function readSettings(dataDir = getDataDir()) {
  const raw = readJson(getStateFile(dataDir), {});
  const submitMode = ['send', 'pill', 'copy'].includes(raw.submitMode) ? raw.submitMode : 'send';
  // Plaintext guard defaults to OFF so users can type directly in any session without interruption.
  const guardEnabled = typeof raw.guardEnabled === 'boolean'
    ? raw.guardEnabled
    : false;
  return {
    inject: raw.inject !== false,
    submitMode,
    guardEnabled,
  };
}

export function saveSettings(patch, dataDir = getDataDir()) {
  const prev = readJson(getStateFile(dataDir), {});
  const next = { ...prev };
  if (typeof patch.inject === 'boolean') next.inject = patch.inject;
  if (typeof patch.submitMode === 'string' && ['send', 'pill', 'copy'].includes(patch.submitMode)) {
    next.submitMode = patch.submitMode;
  }
  if (typeof patch.guardEnabled === 'boolean') {
    next.guardEnabled = patch.guardEnabled;
  }
  atomicWriteText(getStateFile(dataDir), JSON.stringify(next, null, 2));
  return readSettings(dataDir);
}

export function listPresets(dataDir = getDataDir()) {
  const raw = readJson(getPresetsFile(dataDir), []);
  if (!Array.isArray(raw)) return [];
  return raw.filter((p) => p && typeof p.id === 'string' && typeof p.title === 'string' && typeof p.body === 'string');
}

export function savePreset({ id = '', title, body }, dataDir = getDataDir()) {
  const cleanTitle = String(title ?? '').trim().slice(0, 80);
  const cleanBody = String(body ?? '');
  if (!cleanTitle) throw new Error('preset title is required');
  if (!cleanBody.trim()) throw new Error('preset body is required');
  const items = listPresets(dataDir);
  const cleanId = String(id ?? '').trim() || randomBytes(6).toString('hex');
  const nextItem = { id: cleanId, title: cleanTitle, body: cleanBody, updatedAt: Date.now() };
  const idx = items.findIndex((p) => p.id === cleanId);
  if (idx >= 0) items[idx] = nextItem;
  else items.unshift(nextItem);
  atomicWriteText(getPresetsFile(dataDir), JSON.stringify(items.slice(0, 50), null, 2));
  return nextItem;
}

export function deletePreset(id, dataDir = getDataDir()) {
  const target = String(id ?? '').trim();
  const items = listPresets(dataDir);
  const next = items.filter((p) => p.id !== target);
  if (next.length === items.length) return false;
  atomicWriteText(getPresetsFile(dataDir), JSON.stringify(next, null, 2));
  return true;
}
