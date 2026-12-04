/**
 * Bridge script (isolated world)
 * Syncs theme/settings from chrome.storage.local and relays commands between
 * the extension popup and main-world content.js without exposing chrome.* to the page.
 */
(() => {
  const root = document.documentElement;

  const syncSettings = async () => {
    try {
      const { ptDryRun = true, ptConcurrency = 3 } = await chrome.storage.local.get([
        'ptDryRun',
        'ptConcurrency'
      ]);
      root.dataset.ptDryRun = ptDryRun ? '1' : '0';
      root.dataset.ptConcurrency = String(Math.min(5, Math.max(1, Number(ptConcurrency) || 3)));
    } catch {
      root.dataset.ptDryRun = '1';
      root.dataset.ptConcurrency = '3';
    }
  };

  syncSettings();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.ptDryRun) root.dataset.ptDryRun = changes.ptDryRun.newValue ? '1' : '0';
    if (changes.ptConcurrency) {
      root.dataset.ptConcurrency = String(
        Math.min(5, Math.max(1, Number(changes.ptConcurrency.newValue) || 3))
      );
    }
  });

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg?.type === 'pt:status') {
      const d = root.dataset;
      let logs = [];
      try {
        logs = d.ptLogs ? JSON.parse(d.ptLogs) : [];
      } catch {
        logs = [];
      }
      reply({
        ok: true,
        onShop: /\/item-shop\/?$/.test(location.pathname),
        loggedIn: d.ptLoggedIn === '1',
        free: d.ptFree != null && d.ptFree !== '' ? Number(d.ptFree) : null,
        claimed: d.ptClaimed ? Number(d.ptClaimed) : 0,
        skipped: d.ptSkipped ? Number(d.ptSkipped) : 0,
        running: d.ptRunning === '1',
        statusText: d.ptStatus || '',
        logs
      });
      return true;
    }

    if (msg?.type === 'pt:claim') {
      root.dataset.ptDryRun = msg.dryRun ? '1' : '0';
      document.dispatchEvent(new CustomEvent('pt:claim', { detail: { dryRun: Boolean(msg.dryRun) } }));
      reply({ ok: true });
      return true;
    }

    if (msg?.type === 'pt:stop') {
      document.dispatchEvent(new CustomEvent('pt:stop'));
      reply({ ok: true });
      return true;
    }

    if (msg?.type === 'pt:refresh') {
      document.dispatchEvent(new CustomEvent('pt:refresh'));
      reply({ ok: true });
      return true;
    }

    return false;
  });
})();
