// agy-jb sidecar backend: unified routes for Antigravity SidecarApp and standalone localhost HTTP server.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  deletePreset,
  deleteTask,
  drainSessionQueue,
  enqueueSession,
  getDataDir,
  getDraftPath,
  getTask,
  listPresets,
  listTasks,
  readDraft,
  readSettings,
  savePreset,
  saveSettings,
  storeTask,
  writeDraft,
} from '../../scripts/lib/store.mjs';
import { renderTextToPngBase64 } from '../../scripts/lib/image.mjs';
import { conversationMeta, drainQueuedSessions, resolveAgent } from './lib/agent_state.mjs';
import { getDoctrineStatus, setInject, syncDoctrine } from './lib/doctrine.mjs';
import { startStaticServer } from './lib/static_server.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = resolve(HERE, '..', '..');
const INSTALL_ROOT = join(homedir(), '.gemini', 'config', 'plugins', 'agy-jb');
const DATA_DIR = getDataDir();
const NO_STORE = { 'Cache-Control': 'no-store, max-age=0' };

const DOCTRINE_OPTS = { pluginRoot: PLUGIN_ROOT, installRoot: INSTALL_ROOT, dataDir: DATA_DIR };

function buildState(hasSidecar) {
  const settings = readSettings(DATA_DIR);
  const doctrine = getDoctrineStatus(DOCTRINE_OPTS);
  const tasks = listTasks(200, DATA_DIR);
  return {
    inject: doctrine.inject,
    doctrineSynced: doctrine.doctrineSynced,
    hasDoctrineSource: doctrine.hasSource,
    guardEnabled: settings.guardEnabled,
    submitMode: settings.submitMode,
    dataDir: DATA_DIR,
    draftPath: getDraftPath(DATA_DIR),
    taskCount: tasks.length,
    hasSidecar,
  };
}

export function createRoutes({ app = null } = {}) {
  const hasSidecar = Boolean(app);
  const loadPage = (file, contentType) => () => ({
    body: readFileSync(join(HERE, file), 'utf8'),
    contentType,
  });

  const pages = new Map([
    ['/', loadPage('index.html', 'text/html; charset=utf-8')],
    ['/full', loadPage('full.html', 'text/html; charset=utf-8')],
    ['/app.js', loadPage('app.js', 'application/javascript; charset=utf-8')],
    ['/full.js', loadPage('full.js', 'application/javascript; charset=utf-8')],
    ['/theme.js', loadPage('theme.js', 'application/javascript; charset=utf-8')],
    ['/styles.css', loadPage('styles.css', 'text/css; charset=utf-8')],
  ]);

  const apis = new Map();
  const api = (path, method, handler) => {
    if (!apis.has(path)) apis.set(path, new Map());
    apis.get(path).set(method, handler);
  };

  api('/api/state', 'GET', () => buildState(hasSidecar));
  api('/api/settings', 'POST', (data) => {
    if (typeof data.inject === 'boolean') setInject(data.inject, DOCTRINE_OPTS);
    saveSettings({ guardEnabled: data.guardEnabled, submitMode: data.submitMode }, DATA_DIR);
    return buildState(hasSidecar);
  });
  api('/api/session', 'POST', async (data) => {
    const id = String(data?.conversationId || '').trim();
    if (id) enqueueSession(id, DATA_DIR);
    const agent = await resolveAgent(id, { app, dataDir: DATA_DIR });
    return { session: id, workbench: agent.workbench, ok: agent.ok, error: agent.error || undefined };
  });
  api('/api/task', 'GET', (data) => {
    const id = String(data?.id || '').trim().toLowerCase();
    const text = getTask(id, DATA_DIR);
    if (text == null) return { ok: false, error: 'task not found' };
    return { ok: true, id, token: `TASK:${id}`, text, size: Buffer.byteLength(text, 'utf8') };
  });
  api('/api/task', 'POST', (data) => {
    const text = String(data?.text ?? '');
    if (!text.trim()) return { ok: false, error: 'Task text cannot be empty.' };
    const { id, token } = storeTask(text, DATA_DIR);
    return { ok: true, id, token, dataDir: DATA_DIR };
  });
  api('/api/tasks', 'GET', (data) => {
    const limit = Math.min(200, Math.max(1, Number.parseInt(data?.limit, 10) || 20));
    return { ok: true, dataDir: DATA_DIR, items: listTasks(limit, DATA_DIR) };
  });
  api('/api/task/delete', 'POST', (data) => {
    const deleted = deleteTask(String(data?.id || ''), DATA_DIR);
    return { ok: true, deleted };
  });
  api('/api/draft', 'GET', () => ({ ok: true, path: getDraftPath(DATA_DIR), text: readDraft({ dataDir: DATA_DIR }) }));
  api('/api/draft', 'POST', (data) => ({ ok: true, path: writeDraft(String(data?.text ?? ''), DATA_DIR) }));
  api('/api/presets', 'GET', () => ({ ok: true, items: listPresets(DATA_DIR) }));
  api('/api/preset', 'POST', (data) => ({
    ok: true,
    item: savePreset({ id: data?.id, title: data?.title, body: data?.body }, DATA_DIR),
  }));
  api('/api/preset/delete', 'POST', (data) => ({ ok: true, deleted: deletePreset(data?.id, DATA_DIR) }));
  api('/api/image', 'POST', async (data) => {
    const toClipboard = data?.toClipboard === true;
    const base64 = await renderTextToPngBase64(String(data?.text ?? ''), { toClipboard });
    return { ok: true, base64, copied: toClipboard };
  });
  api('/api/meta', 'GET', (data) => conversationMeta(data?.session, { app }));

  return { pages, apis };
}

async function loadSidecarApp() {
  if (!process.env.ANTIGRAVITY_SIDECAR_WEB_PORT) return { app: null, SdkResponse: null };
  try {
    const sdk = await import('sidecar_sdk');
    return { app: new sdk.SidecarApp(), SdkResponse: sdk.Response };
  } catch (err) {
    if (err?.code !== 'ERR_MODULE_NOT_FOUND') {
      console.error('[agy-jb] failed to load sidecar_sdk:', err);
    }
    return { app: null, SdkResponse: null };
  }
}

async function main() {
  try {
    syncDoctrine(DOCTRINE_OPTS);
  } catch (err) {
    console.error('[agy-jb] doctrine sync warning:', err.message);
  }

  const { app, SdkResponse } = await loadSidecarApp();
  const { pages, apis } = createRoutes({ app });

  if (app) {
    for (const [path, loader] of pages.entries()) {
      app.page(path, () => {
        const { body, contentType } = loader();
        return new SdkResponse(body, { contentType, headers: NO_STORE });
      });
    }
    for (const [path, methodMap] of apis.entries()) {
      for (const [method, handler] of methodMap.entries()) {
        app.api(path, handler, method);
      }
    }
    await app.run();
    const timer = setInterval(() => {
      drainQueuedSessions(drainSessionQueue, { app, dataDir: DATA_DIR }).catch((err) => {
        console.error('[agy-jb] queue drain error:', err.message);
      });
    }, 3000);
    timer.unref?.();
    return;
  }

  const port = Number.parseInt(process.argv[2] || process.env.PORT || '8766', 10);
  await startStaticServer({ port, pages, apis });
}

if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href) {
  main().catch((err) => {
    console.error('[agy-jb] fatal:', err);
    process.exit(1);
  });
}
