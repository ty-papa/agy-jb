// Sync dark/light theme with OS preference.
(() => {
  const mq = window.matchMedia?.('(prefers-color-scheme: light)');
  const applyTheme = () => {
    document.documentElement.dataset.theme = mq?.matches ? 'light' : 'dark';
  };
  applyTheme();
  mq?.addEventListener?.('change', applyTheme);
})();
