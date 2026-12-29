// Session agent state resolver using SidecarApp.getConversationMetadata or agentapi fallback.
import { execFile } from 'node:child_process';
import {
  getDataDir,
  isFreshAgentEntry,
  readAgents,
  safeSessionId,
  setAgentEntry,
} from '../../../scripts/lib/store.mjs';

export const WORKBENCH_MARK = 'You are `workbench`';

let writeChain = Promise.resolve();
let draining = false;

export function parseWorkbenchFromMeta(meta) {
  const conv = meta?.response?.conversationMetadata || meta?.response?.conversation_metadata;
  const md = conv?.metadata;
  const staticCfg = md?.staticConfig || md?.static_config;
  const agentCfg = staticCfg?.agentConfig || staticCfg?.agent_config;
  const mixin = agentCfg?.mixinConfig || agentCfg?.mixin_config;
  const sections = mixin?.promptSections || mixin?.prompt_sections;
  if (!Array.isArray(sections)) return false;
  return sections.some((s) => typeof s?.custom?.content === 'string' && s.custom.content.includes(WORKBENCH_MARK));
}

function runAgentApi(args, timeout = 20000) {
  const exe = process.env.ANTIGRAVITY_AGENTAPI_EXE;
  const file = exe || 'agentapi';
  const execArgs = exe ? ['agentapi', ...args] : args;
  return new Promise((resolve) => {
    execFile(file, execArgs, { timeout, windowsHide: true, encoding: 'utf8' }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        stdout: String(stdout || ''),
        stderr: String(stderr || (err && err.message) || ''),
      });
    });
  });
}

async function fetchMeta(id, app) {
  if (app && typeof app.getConversationMetadata === 'function') {
    try {
      const meta = await app.getConversationMetadata(id);
      return { ok: true, meta, error: '' };
    } catch (err) {
      return { ok: false, meta: null, error: String(err?.message || err).slice(0, 300) };
    }
  }
  const res = await runAgentApi(['get-conversation-metadata', id]);
  if (!res.ok || !res.stdout.trim()) {
    return { ok: false, meta: null, error: (res.stderr || 'empty metadata').trim().slice(0, 300) };
  }
  try {
    return { ok: true, meta: JSON.parse(res.stdout), error: '' };
  } catch (err) {
    return { ok: false, meta: null, error: `invalid metadata json: ${err.message}` };
  }
}

function enqueueWrite(fn) {
  const next = writeChain.then(fn, fn);
  writeChain = next.catch(() => {});
  return next;
}

export async function resolveAgent(session, { app = null, force = false, dataDir = getDataDir() } = {}) {
  const id = safeSessionId(session);
  if (!id) return { ok: false, workbench: false, cached: false, error: 'no session' };
  const entry = readAgents(dataDir)[id];
  if (!force && isFreshAgentEntry(entry)) {
    return { ok: true, workbench: entry.workbench === true, cached: true, error: '' };
  }
  const fetched = await fetchMeta(id, app);
  if (!fetched.ok) {
    return { ok: false, workbench: entry?.workbench === true, cached: false, error: fetched.error };
  }
  const workbench = parseWorkbenchFromMeta(fetched.meta);
  await enqueueWrite(() => setAgentEntry(id, workbench, dataDir));
  return { ok: true, workbench, cached: false, error: '' };
}

export async function drainQueuedSessions(drainFn, { app = null, limit = 4, dataDir = getDataDir() } = {}) {
  if (draining) return 0;
  draining = true;
  try {
    const ids = drainFn(dataDir).slice(0, limit);
    for (const id of ids) {
      await resolveAgent(id, { app, dataDir });
    }
    return ids.length;
  } finally {
    draining = false;
  }
}

export async function conversationMeta(session, { app = null } = {}) {
  const id = safeSessionId(session);
  const env = {
    exe: Boolean(process.env.ANTIGRAVITY_AGENTAPI_EXE),
    hasAddress: Boolean(process.env.ANTIGRAVITY_LS_ADDRESS),
    hasCsrf: Boolean(process.env.ANTIGRAVITY_CSRF_TOKEN),
  };
  if (!id) return { ok: false, error: 'no session', env, meta: null };
  const fetched = await fetchMeta(id, app);
  return {
    ok: fetched.ok,
    env,
    workbench: fetched.ok ? parseWorkbenchFromMeta(fetched.meta) : false,
    error: fetched.error || undefined,
    meta: fetched.meta,
  };
}
