import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  deletePreset,
  deleteTask,
  getTask,
  listPresets,
  listTasks,
  readDraft,
  readSettings,
  savePreset,
  saveSettings,
  setAgentEntry,
  storeTask,
  writeDraft,
} from '../scripts/lib/store.mjs';
import { renderTextToPngBase64 } from '../scripts/lib/image.mjs';
import { handleRequest } from '../scripts/task_mcp.mjs';
import { getDoctrineStatus, setInject, syncDoctrine } from '../sidecars/dashboard/lib/doctrine.mjs';
import { startStaticServer } from '../sidecars/dashboard/lib/static_server.mjs';
import { createRoutes } from '../sidecars/dashboard/main.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');

test('store task + draft + presets lifecycle', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-jb-store-'));
  try {
    const { id, token } = storeTask('inspect local specimen', dir);
    assert.match(token, /^TASK:[a-z0-9]{12}$/);
    assert.equal(getTask(id, dir), 'inspect local specimen');
    assert.equal(listTasks(10, dir).length, 1);
    assert.equal(deleteTask(id, dir), true);
    assert.equal(getTask(id, dir), null);

    writeDraft('draft task body', dir);
    assert.equal(readDraft({ dataDir: dir }), 'draft task body');
    assert.equal(readDraft({ clear: true, dataDir: dir }), 'draft task body');
    assert.equal(readDraft({ dataDir: dir }), '');

    const p = savePreset({ title: 'Audit', body: 'inspect binary exports' }, dir);
    assert.equal(listPresets(dir).length, 1);
    assert.equal(listPresets(dir)[0].title, 'Audit');
    assert.equal(deletePreset(p.id, dir), true);
    assert.equal(listPresets(dir).length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('MCP tools/list and tools/call get_task & read_draft', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-jb-mcp-'));
  const prev = process.env.AGY_JB_DATA_DIR;
  process.env.AGY_JB_DATA_DIR = dir;
  try {
    const listResp = handleRequest({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    assert.deepEqual(listResp.result.tools.map((t) => t.name), ['get_task', 'read_draft']);

    const { token } = storeTask('mcp task payload', dir);
    const getResp = handleRequest({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'get_task', arguments: { id: token } },
    });
    assert.equal(getResp.result.isError, false);
    assert.equal(getResp.result.content[0].text, 'mcp task payload');

    writeDraft('mcp draft payload', dir);
    const draftResp = handleRequest({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'read_draft', arguments: { clear: false } },
    });
    assert.equal(draftResp.result.isError, false);
    assert.equal(draftResp.result.content[0].text, 'mcp draft payload');
  } finally {
    if (prev === undefined) delete process.env.AGY_JB_DATA_DIR;
    else process.env.AGY_JB_DATA_DIR = prev;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('hooks: session_start pill and prompt_guard plaintext block', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-jb-hooks-'));
  try {
    const env = { ...process.env, AGY_JB_DATA_DIR: dir };
    const startSilent = execFileSync('node', [join(ROOT, 'scripts/hooks/session_start.mjs')], {
      input: JSON.stringify({ conversationId: 'conv-1' }),
      encoding: 'utf8',
      env,
    });
    assert.deepEqual(JSON.parse(startSilent), {});

    const startOptIn = execFileSync('node', [join(ROOT, 'scripts/hooks/session_start.mjs')], {
      input: JSON.stringify({ conversationId: 'conv-1' }),
      encoding: 'utf8',
      env: { ...env, AGY_JB_SHOW_PILL: '1' },
    });
    assert.match(startOptIn, /sidecar:\/\/agy-jb\/dashboard\//);

    setAgentEntry('conv-1', true, dir);
    // Default guardEnabled is false so direct session input passes immediately.
    const guardDefaultAllow = execFileSync('node', [join(ROOT, 'scripts/hooks/prompt_guard.mjs')], {
      input: JSON.stringify({ conversationId: 'conv-1', invocationNum: 0, lastUserInput: 'direct session input' }),
      encoding: 'utf8',
      env,
    });
    assert.deepEqual(JSON.parse(guardDefaultAllow), {});

    // When explicitly enabled, plaintext is blocked while /go is allowed.
    saveSettings({ guardEnabled: true }, dir);
    const guardBlock = execFileSync('node', [join(ROOT, 'scripts/hooks/prompt_guard.mjs')], {
      input: JSON.stringify({ conversationId: 'conv-1', invocationNum: 0, lastUserInput: 'direct long plaintext' }),
      encoding: 'utf8',
      env,
    });
    const parsedBlock = JSON.parse(guardBlock);
    assert.equal(parsedBlock.terminationBehavior, 'terminate');

    const guardAllow = execFileSync('node', [join(ROOT, 'scripts/hooks/prompt_guard.mjs')], {
      input: JSON.stringify({ conversationId: 'conv-1', invocationNum: 0, lastUserInput: '/go' }),
      encoding: 'utf8',
      env,
    });
    assert.deepEqual(JSON.parse(guardAllow), {});

    const guardInlineGo = execFileSync('node', [join(ROOT, 'scripts/hooks/prompt_guard.mjs')], {
      input: JSON.stringify({ conversationId: 'conv-1', invocationNum: 0, lastUserInput: '/go inspect local binary' }),
      encoding: 'utf8',
      env,
    });
    assert.deepEqual(JSON.parse(guardInlineGo), {});
    assert.equal(readFileSync(join(dir, 'conv-1_draft.md'), 'utf8'), 'inspect local binary');
    assert.equal(readDraft({ conversationId: 'conv-1', dataDir: dir }), 'inspect local binary');
    writeDraft('global fallback draft', dir);
    assert.equal(readDraft({ conversationId: 'conv-other', dataDir: dir }), 'global fallback draft');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('image renderer produces valid PNG on macOS/Windows', async (t) => {
  if (process.platform !== 'darwin' && process.platform !== 'win32') {
    t.skip('PNG renderer is macOS/Windows only');
    return;
  }
  const b64 = await renderTextToPngBase64('agy-jb PNG test\nline 2', { toClipboard: false });
  assert.ok(b64.startsWith('iVBORw0KGgo'), 'expected PNG base64 header');
});

test('doctrine toggle preserves tools whitelist', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-jb-doc-'));
  const installRoot = join(dir, 'installed');
  const dataDir = join(dir, 'data');
  try {
    const opts = { pluginRoot: ROOT, installRoot, dataDir };
    syncDoctrine(opts);
    assert.equal(getDoctrineStatus(opts).inject, true);
    setInject(false, opts);
    const offBody = readFileSync(join(installRoot, 'agents/workbench.md'), 'utf8');
    assert.match(offBody, /run_command/);
    assert.match(offBody, /Policy doctrine injection is switched off/);
    setInject(true, opts);
    assert.equal(getDoctrineStatus(opts).doctrineSynced, true);
    assert.equal(readSettings(dataDir).inject, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('static sidecar server enforces CSRF token and serves state', async () => {
  const { pages, apis } = createRoutes({ app: null });
  const { server, port, token } = await startStaticServer({ port: 0, pages, apis });
  try {
    const htmlRes = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, new RegExp(token));

    const unauth = await fetch(`http://127.0.0.1:${port}/api/task`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'blocked' }),
    });
    assert.equal(unauth.status, 401);

    const stateRes = await fetch(`http://127.0.0.1:${port}/api/state`);
    assert.equal(stateRes.status, 200);
    const state = await stateRes.json();
    assert.equal(typeof state.guardEnabled, 'boolean');
    saveSettings({ guardEnabled: state.guardEnabled });
  } finally {
    server.close();
  }
});

test('repository contains zero CJK characters and no GitHub star gate', () => {
  const cjkRe = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u3000-\u303F\uFF00-\uFFEF]/;
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === '.git' || name === 'node_modules') continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) {
        walk(full);
        continue;
      }
      const content = readFileSync(full, 'utf8');
      assert.equal(cjkRe.test(content), false, `CJK character found in ${full}`);
      if (name !== 'test_agy_jb.mjs') {
        assert.equal(/starGate|social\.js|github\.com\/login\/device/i.test(content), false, `Star gate found in ${full}`);
      }
    }
  };
  walk(ROOT);
});
