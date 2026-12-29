// agy-jb compact panel client (English-only, auto-grow composer, presets, recent tasks, PNG render, /go).
(() => {
  const $ = (id) => document.getElementById(id);
  const MAX_BODY_BUDGET = 1024 * 1024 - 4096;
  const encoder = new TextEncoder();

  let currentState = {
    inject: null,
    doctrineSynced: null,
    hasDoctrineSource: null,
    guardEnabled: false,
    submitMode: 'send',
    dataDir: '',
    draftPath: '',
    hasSidecar: false,
  };
  let sessionStatus = { checked: false, ok: false, workbench: false };
  let lastToken = '';
  let submitSeq = 0;
  let imageSeq = 0;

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

  async function copyText(text) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fallback below.
    }
    try {
      const el = document.createElement('textarea');
      el.value = text;
      el.style.position = 'fixed';
      el.style.opacity = '0';
      document.body.appendChild(el);
      el.select();
      const ok = document.execCommand('copy');
      el.remove();
      return ok;
    } catch {
      return false;
    }
  }

  function autoGrow(el) {
    el.style.height = 'auto';
    el.style.height = `${Math.min(340, Math.max(104, el.scrollHeight))}px`;
  }

  function syncResultStack() {
    $('result-stack').hidden = $('token-bar').hidden && $('status-line').hidden && $('preview-wrap').hidden;
  }

  function setStatus(text, tone = '') {
    const el = $('status-line');
    el.hidden = !text;
    el.textContent = text;
    el.className = `status-line${tone ? ` ${tone}` : ''}`;
    syncResultStack();
  }

  function showToken(token) {
    lastToken = token;
    $('token-bar').hidden = !token;
    $('token-text').textContent = token;
    syncResultStack();
  }

  function toFileUri(dir, id) {
    const base = String(dir || '').replace(/\\/g, '/').replace(/\/+$/, '');
    const prefix = base.startsWith('/') ? 'file://' : 'file:///';
    return `${prefix}${base}/tasks/${id}.txt`;
  }

  function renderHeader() {
    const badge = $('status-badge');
    let label = currentState.inject === null ? 'unknown' : 'standalone';
    let cls = 'badge';
    if (currentState.inject === false) {
      label = 'policy off';
    } else if (sessionStatus.checked && sessionStatus.ok) {
      label = sessionStatus.workbench ? 'workbench' : 'other agent';
      cls = sessionStatus.workbench ? 'badge ok' : 'badge bad';
    } else if (sessionStatus.checked) {
      label = 'unknown';
    } else if (window.sidecar?.conversationId) {
      label = 'checking';
    }
    badge.textContent = label;
    badge.className = cls;
  }

  function renderBanners() {
    const box = $('banners');
    box.textContent = '';
    const msgs = [];
    if (sessionStatus.checked && sessionStatus.ok && !sessionStatus.workbench) {
      msgs.push('Active session is not using the workbench agent. Select Main Agent -> workbench.');
    }
    if (currentState.hasDoctrineSource === false) {
      msgs.push('Policy source agents/workbench.md not found.');
    }
    box.hidden = msgs.length === 0;
    for (const msg of msgs) {
      const p = document.createElement('p');
      p.className = 'banner';
      p.textContent = msg;
      box.appendChild(p);
    }
  }

  function renderState() {
    const mode = currentState.submitMode || 'send';
    const labels = { send: 'Send', pill: 'Add pill', copy: 'Copy token' };
    $('submit-btn-label').textContent = labels[mode] || 'Send';
    document.querySelectorAll('[data-submit-mode]').forEach((btn) => {
      const active = btn.dataset.submitMode === mode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    $('inject-toggle').checked = Boolean(currentState.inject);
    $('guard-toggle').checked = Boolean(currentState.guardEnabled);
    $('draft-path').textContent = currentState.draftPath || '';
    $('draft-path').title = currentState.draftPath || '';
    renderHeader();
    renderBanners();
  }

  async function dispatchToken(token, { id = '', dataDir = '' } = {}) {
    const mode = currentState.submitMode || 'send';
    const convId = window.sidecar?.conversationId || '';
    if (mode === 'send') {
      if (window.sidecar?.agent?.sendMessage && convId) {
        try {
          await window.sidecar.agent.sendMessage(token, convId);
          return { ok: true, msg: `Sent ${token}` };
        } catch (err) {
          const copied = await copyText(token);
          return { ok: copied, msg: copied ? `Send failed (${err.message}); copied ${token}` : `Send failed: ${err.message}` };
        }
      }
      const copied = await copyText(token);
      return { ok: copied, msg: copied ? `Copied ${token}` : 'Failed to copy token.' };
    }
    if (mode === 'pill' && id && window.sidecar?.ui?.addArtifactComment && dataDir) {
      window.sidecar.ui.addArtifactComment({
        id: `agy-jb-${id}`,
        uri: toFileUri(dataDir, id),
        comment: token,
        selection: token,
        pageTitle: 'agy-jb',
        ...(convId ? { fallbackConversationId: convId } : {}),
      });
      return { ok: true, msg: `Added pill for ${token}` };
    }
    const copied = await copyText(token);
    return { ok: copied, msg: copied ? `Copied ${token}` : 'Failed to copy token.' };
  }

  async function submitTask() {
    const seq = ++submitSeq;
    const input = $('task-input');
    const text = input.value.trim();
    if (!text) return setStatus('Enter a task first.', 'bad');
    if (encoder.encode(text).length > MAX_BODY_BUDGET) return setStatus('Task exceeds 1 MiB limit.', 'bad');

    setStatus('Saving...', '');
    $('preview-wrap').hidden = true;
    try {
      const created = await api('/api/task', { method: 'POST', body: { text } });
      if (seq !== submitSeq) return;
      if (!created.ok) throw new Error(created.error || 'store failed');
      showToken(created.token);
      const res = await dispatchToken(created.token, { id: created.id, dataDir: created.dataDir });
      if (seq !== submitSeq) return;
      if (res.ok && currentState.submitMode === 'send' && input.value.trim() === text) {
        input.value = '';
        $('char-count').textContent = '0';
        autoGrow(input);
      }
      setStatus(res.msg, res.ok ? 'ok' : 'bad');
      loadRecentTasks().catch(() => {});
    } catch (err) {
      if (seq === submitSeq) setStatus(String(err.message || err), 'bad');
    }
  }

  async function renderImage() {
    const seq = ++imageSeq;
    const text = $('task-input').value.trim();
    if (!text) return setStatus('Enter a task first.', 'bad');
    if (encoder.encode(text).length > MAX_BODY_BUDGET) return setStatus('Task exceeds 1 MiB limit.', 'bad');
    setStatus('Rendering PNG...', '');
    try {
      const res = await api('/api/image', { method: 'POST', body: { text, toClipboard: true } });
      if (seq !== imageSeq) return;
      if (!res.ok) throw new Error(res.error || 'render failed');
      const slot = $('image-preview-slot');
      slot.textContent = '';
      const img = document.createElement('img');
      img.className = 'preview-img';
      img.alt = 'Rendered task PNG';
      img.src = `data:image/png;base64,${res.base64}`;
      slot.appendChild(img);
      $('preview-wrap').hidden = false;
      setStatus(res.copied ? 'PNG copied to clipboard. Paste directly in chat.' : 'PNG rendered.', 'ok');
    } catch (err) {
      if (seq === imageSeq) setStatus(String(err.message || err), 'bad');
    }
  }

  async function runGo() {
    const convId = window.sidecar?.conversationId || '';
    if (window.sidecar?.agent?.sendMessage && convId) {
      try {
        await window.sidecar.agent.sendMessage('/go', convId);
        return setStatus('Sent /go to active session.', 'ok');
      } catch (err) {
        const copied = await copyText('/go');
        return setStatus(copied ? `Send failed (${err.message}); copied /go` : String(err.message), copied ? '' : 'bad');
      }
    }
    const copied = await copyText('/go');
    setStatus(copied ? 'Copied /go to clipboard.' : 'Failed to copy /go.', copied ? 'ok' : 'bad');
  }

  async function loadPresets() {
    const res = await api('/api/presets');
    const items = Array.isArray(res.items) ? res.items : [];
    const bar = $('presets-bar');
    bar.textContent = '';
    bar.hidden = items.length === 0;
    for (const preset of items.slice(0, 12)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip';
      btn.textContent = preset.title;
      btn.title = preset.body.slice(0, 200);
      btn.addEventListener('click', () => {
        const input = $('task-input');
        input.value = input.value.trim() ? `${input.value.trim()}\n\n${preset.body}` : preset.body;
        $('char-count').textContent = String(input.value.length);
        autoGrow(input);
        input.focus();
      });
      bar.appendChild(btn);
    }
  }

  async function loadRecentTasks() {
    const res = await api('/api/tasks?limit=5');
    const items = Array.isArray(res.items) ? res.items : [];
    const sec = $('recent-section');
    const list = $('recent-list');
    list.textContent = '';
    sec.hidden = items.length === 0;
    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'recent-row';

      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'recent-text';
      loadBtn.title = `${item.token} — Click to load into editor`;
      loadBtn.textContent = item.preview || item.token;
      loadBtn.addEventListener('click', async () => {
        try {
          const full = await api(`/api/task?id=${encodeURIComponent(item.id)}`);
          if (full.ok) {
            const input = $('task-input');
            input.value = full.text;
            $('char-count').textContent = String(input.value.length);
            autoGrow(input);
            input.focus();
          }
        } catch (err) {
          setStatus(String(err.message || err), 'bad');
        }
      });

      const resendBtn = document.createElement('button');
      resendBtn.type = 'button';
      resendBtn.className = 'btn-xs';
      resendBtn.textContent = 'Send';
      resendBtn.addEventListener('click', async () => {
        showToken(item.token);
        const r = await dispatchToken(item.token, { id: item.id, dataDir: currentState.dataDir });
        setStatus(r.msg, r.ok ? 'ok' : 'bad');
      });

      row.append(loadBtn, resendBtn);
      list.appendChild(row);
    }
  }

  async function updateSettings(patch) {
    const prev = { ...currentState };
    currentState = { ...currentState, ...patch };
    renderState();
    try {
      currentState = await api('/api/settings', { method: 'POST', body: patch });
      renderState();
    } catch (err) {
      currentState = prev;
      setStatus(String(err.message || err), 'bad');
      renderState();
    }
  }

  async function boot() {
    const input = $('task-input');
    $('char-count').textContent = String(input.value.length);
    autoGrow(input);
    try {
      currentState = await api('/api/state');
    } catch (err) {
      setStatus(String(err.message || err), 'bad');
    }
    renderState();
    loadPresets().catch(() => {});
    loadRecentTasks().catch(() => {});

    const convId = window.sidecar?.conversationId;
    if (convId) {
      try {
        const res = await api('/api/session', { method: 'POST', body: { conversationId: convId } });
        sessionStatus = { checked: true, ok: Boolean(res.ok), workbench: Boolean(res.workbench) };
      } catch {
        sessionStatus = { checked: true, ok: false, workbench: false };
      }
      renderHeader();
      renderBanners();
    }
  }

  $('submit-btn').addEventListener('click', submitTask);
  $('image-btn').addEventListener('click', renderImage);
  $('go-btn').addEventListener('click', runGo);
  $('preview-close-btn').addEventListener('click', () => {
    $('preview-wrap').hidden = true;
    syncResultStack();
  });
  $('save-preset-btn').addEventListener('click', async () => {
    const body = $('task-input').value.trim();
    if (!body) return setStatus('Write text in the editor before saving a preset.', 'bad');
    const title = window.prompt('Preset name:', body.slice(0, 24));
    if (!title || !title.trim()) return;
    try {
      await api('/api/preset', { method: 'POST', body: { title: title.trim(), body } });
      await loadPresets();
      setStatus(`Saved preset "${title.trim()}".`, 'ok');
    } catch (err) {
      setStatus(String(err.message || err), 'bad');
    }
  });
  $('recent-refresh-btn').addEventListener('click', () => loadRecentTasks().catch(() => {}));
  $('task-input').addEventListener('input', (e) => {
    $('char-count').textContent = String(e.target.value.length);
    autoGrow(e.target);
  });
  $('task-input').addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.key !== 'Enter') return;
    e.preventDefault();
    if (e.shiftKey) renderImage();
    else submitTask();
  });
  document.querySelectorAll('[data-submit-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.submitMode;
      if (next && next !== currentState.submitMode) updateSettings({ submitMode: next });
    });
  });
  $('token-copy-btn').addEventListener('click', async () => {
    if (!lastToken) return;
    const ok = await copyText(lastToken);
    setStatus(ok ? `Copied ${lastToken}` : 'Failed to copy token.', ok ? 'ok' : 'bad');
  });
  $('inject-toggle').addEventListener('change', (e) => updateSettings({ inject: e.target.checked }));
  $('guard-toggle').addEventListener('change', (e) => updateSettings({ guardEnabled: e.target.checked }));
  $('copy-draft-path').addEventListener('click', async () => {
    if (await copyText(currentState.draftPath || '')) setStatus('Draft path copied.', 'ok');
  });

  boot();
})();
