// agy-jb full sidebar manager client (draft.md editor + stored tasks list).
(() => {
  const $ = (id) => document.getElementById(id);
  let allTasks = [];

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

  async function loadTasks() {
    const res = await api('/api/tasks?limit=200');
    allTasks = Array.isArray(res.items) ? res.items : [];
    renderTasks();
  }

  $('save-draft-btn').addEventListener('click', async () => {
    $('draft-status').textContent = 'Saving...';
    try {
      await api('/api/draft', { method: 'POST', body: { text: $('draft-input').value } });
      $('draft-status').textContent = 'Saved.';
    } catch (err) {
      $('draft-status').textContent = String(err.message || err);
    }
  });
  $('refresh-tasks-btn').addEventListener('click', loadTasks);
  $('task-search').addEventListener('input', renderTasks);

  Promise.all([loadDraft(), loadTasks()]).catch((err) => {
    $('draft-status').textContent = String(err.message || err);
  });
})();
