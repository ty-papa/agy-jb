// agy-jb compact panel client (zero inline scripts, English-only).
(() => {
  const $ = (id) => document.getElementById(id);
  const MAX_BODY_BUDGET = 1024 * 1024 - 4096;
  const encoder = new TextEncoder();

  let currentState = {
    inject: null,
    doctrineSynced: null,
    hasDoctrineSource: null,
    guardEnabled: true,
    submitMode: 'send',
    dataDir: '',
    draftPath: '',
    hasSidecar: false,
  };
  let sessionStatus = { checked: false, ok: false, workbench: false };
  let lastToken = '';
  let submitSeq = 0;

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

  function syncResultStack() {
    $('result-stack').hidden = $('token-bar').hidden && $('status-line').hidden;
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

  async function submitTask() {
    const seq = ++submitSeq;
    const input = $('task-input');
    const text = input.value.trim();
    if (!text) return setStatus('Enter a task first.', 'bad');
    if (encoder.encode(text).length > MAX_BODY_BUDGET) return setStatus('Task exceeds 1 MiB limit.', 'bad');

    setStatus('Saving...', '');
    try {
      const created = await api('/api/task', { method: 'POST', body: { text } });
      if (seq !== submitSeq) return;
      if (!created.ok) throw new Error(created.error || 'store failed');
      const { id, token, dataDir } = created;
      showToken(token);

      const mode = currentState.submitMode || 'send';
      const convId = window.sidecar?.conversationId || '';
      if (mode === 'send') {
        if (window.sidecar?.agent?.sendMessage && convId) {
          try {
            await window.sidecar.agent.sendMessage(token, convId);
            if (seq !== submitSeq) return;
            if (input.value.trim() === text) {
              input.value = '';
              $('char-count').textContent = '0';
            }
            return setStatus(`Sent ${token}`, 'ok');
          } catch (err) {
            const copied = await copyText(token);
            return setStatus(copied ? `Send failed (${err.message}); copied ${token}` : `Send failed: ${err.message}`, copied ? '' : 'bad');
          }
        }
        const copied = await copyText(token);
        return setStatus(copied ? `Copied ${token}` : 'Failed to copy token.', copied ? 'ok' : 'bad');
      }

      if (mode === 'pill' && window.sidecar?.ui?.addArtifactComment && dataDir) {
        window.sidecar.ui.addArtifactComment({
          id: `agy-jb-${id}`,
          uri: toFileUri(dataDir, id),
          comment: token,
          selection: token,
          pageTitle: 'agy-jb',
          ...(convId ? { fallbackConversationId: convId } : {}),
        });
        return setStatus(`Added pill for ${token}`, 'ok');
      }

      const copied = await copyText(token);
      setStatus(copied ? `Copied ${token}` : 'Failed to copy token.', copied ? 'ok' : 'bad');
    } catch (err) {
      if (seq === submitSeq) setStatus(String(err.message || err), 'bad');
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
    $('char-count').textContent = String($('task-input').value.length);
    try {
      currentState = await api('/api/state');
    } catch (err) {
      setStatus(String(err.message || err), 'bad');
    }
    renderState();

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
  $('task-input').addEventListener('input', () => {
    $('char-count').textContent = String($('task-input').value.length);
  });
  $('task-input').addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      submitTask();
    }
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
