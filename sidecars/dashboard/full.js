// agy-jb full sidebar manager client (draft.md editor + presets manager + stored tasks list).
(() => {
  const $ = (id) => document.getElementById(id);
  let allTasks = [];
  let allPresets = [];

  function metaToken() {
    return document.querySelector('meta[name="agy-jb-token"]')?.getAttribute('content') || '';
  }

  async function api(path, { method = 'GET', body } = {}) {
    const opts = { method };
    if (body !== undefined) opts.body = JSON.stringify(body);
    let res;
    if (window.sidecar && typeof window.sidecar.fetch === 'function') {
      res = await window.sidecar.fetch(path, opts);
    } else {
      const headers = { 'Content-Type': 'application/json' };
      const tok = metaToken();
      if (tok) headers['X-Sidecar-Token'] = tok;
      res = await fetch(path, { ...opts, headers });
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function renderPresets() {
    const list = $('presets-list');
    list.textContent = '';
    if (!allPresets.length) {
      const empty = document.createElement('p');
      empty.className = 'muted-count';
      empty.textContent = 'No presets saved yet.';
      list.appendChild(empty);
      return;
    }
    for (const item of allPresets) {
      const row = document.createElement('div');
      row.className = 'task-row';

      const info = document.createElement('div');
      info.className = 'task-info';
      const title = document.createElement('div');
      title.className = 'setting-title';
      title.textContent = item.title;
      const prev = document.createElement('div');
      prev.className = 'task-preview';
      prev.textContent = item.body;
      info.append(title, prev);

      const actions = document.createElement('div');
      actions.className = 'row';
      const toDraft = document.createElement('button');
      toDraft.type = 'button';
      toDraft.className = 'btn-ghost';
      toDraft.textContent = 'To draft';
      toDraft.addEventListener('click', () => {
        $('draft-input').value = item.body;
        $('draft-status').textContent = 'Loaded into draft (not saved yet).';
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-ghost';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', async () => {
        await api('/api/preset/delete', { method: 'POST', body: { id: item.id } });
        await loadPresets();
      });

      actions.append(toDraft, delBtn);
      row.append(info, actions);
      list.appendChild(row);
    }
  }

  function renderTasks() {
    const q = ($('task-search').value || '').trim().toLowerCase();
    const list = $('tasks-list');
    list.textContent = '';
    const filtered = allTasks.filter((t) => !q || t.token.toLowerCase().includes(q) || t.preview.toLowerCase().includes(q));
    $('task-count-badge').textContent = `${allTasks.length} tasks`;
    if (!filtered.length) {
      const empty = document.createElement('p');
      empty.className = 'muted-count';
      empty.textContent = 'No stored tasks.';
      list.appendChild(empty);
      return;
    }
    for (const item of filtered) {
      const row = document.createElement('div');
      row.className = 'task-row';

      const info = document.createElement('div');
      info.className = 'task-info';
      const tok = document.createElement('code');
      tok.className = 'token-value';
      tok.textContent = item.token;
      const prev = document.createElement('div');
      prev.className = 'task-preview';
      prev.textContent = item.preview;
      info.append(tok, prev);

      const actions = document.createElement('div');
      actions.className = 'row';
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn-ghost';
      copyBtn.textContent = 'Copy';
      copyBtn.addEventListener('click', () => navigator.clipboard?.writeText(item.token));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-ghost';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', async () => {
        await api('/api/task/delete', { method: 'POST', body: { id: item.id } });
        await loadTasks();
      });

      actions.append(copyBtn, delBtn);
      row.append(info, actions);
      list.appendChild(row);
    }
  }

  async function loadDraft() {
    const res = await api('/api/draft');
    $('draft-input').value = res.text || '';
    $('draft-path-label').textContent = res.path || '';
  }

  async function loadPresets() {
    const res = await api('/api/presets');
    allPresets = Array.isArray(res.items) ? res.items : [];
    renderPresets();
  }

  async function loadTasks() {
    const res = await api('/api/tasks?limit=200');
    allTasks = Array.isArray(res.items) ? res.items : [];
    renderTasks();
  }

  async function saveDraft() {
    $('draft-status').textContent = 'Saving...';
    await api('/api/draft', { method: 'POST', body: { text: $('draft-input').value } });
    $('draft-status').textContent = 'Saved.';
  }

  $('save-draft-btn').addEventListener('click', () => saveDraft().catch((err) => {
    $('draft-status').textContent = String(err.message || err);
  }));
  $('run-draft-btn').addEventListener('click', async () => {
    try {
      await saveDraft();
      const convId = window.sidecar?.conversationId || '';
      if (window.sidecar?.agent?.sendMessage && convId) {
        await window.sidecar.agent.sendMessage('/go', convId);
        $('draft-status').textContent = 'Saved and sent /go.';
      } else {
        await navigator.clipboard?.writeText('/go');
        $('draft-status').textContent = 'Saved. Copied /go to clipboard.';
      }
    } catch (err) {
      $('draft-status').textContent = String(err.message || err);
    }
  });
  $('add-preset-btn').addEventListener('click', async () => {
    const title = $('preset-title').value.trim();
    const body = $('preset-body').value.trim();
    if (!title || !body) {
      $('preset-status').textContent = 'Title and body required.';
      return;
    }
    try {
      await api('/api/preset', { method: 'POST', body: { title, body } });
      $('preset-title').value = '';
      $('preset-body').value = '';
      $('preset-status').textContent = 'Saved.';
      await loadPresets();
    } catch (err) {
      $('preset-status').textContent = String(err.message || err);
    }
  });
  $('refresh-tasks-btn').addEventListener('click', loadTasks);
  $('task-search').addEventListener('input', renderTasks);

  Promise.all([loadDraft(), loadPresets(), loadTasks()]).catch((err) => {
    $('draft-status').textContent = String(err.message || err);
  });
})();
