/**
 * Bridge script (isolated world)
 * Syncs settings from chrome.storage.local, persists claimed items to ptHistory,
 * and relays commands between the extension popup and main-world content.js.
 */
(() => {
  const root = document.documentElement;
  const HISTORY_KEY = 'ptHistory';

  const syncSettings = async () => {
    try {
      const { ptDryRun = true, ptConcurrency = 1 } = await chrome.storage.local.get([
        'ptDryRun',
        'ptConcurrency'
      ]);
      root.dataset.ptDryRun = ptDryRun ? '1' : '0';
      root.dataset.ptConcurrency = String(Math.min(5, Math.max(1, Number(ptConcurrency) || 1)));
    } catch {
      root.dataset.ptDryRun = '1';
      root.dataset.ptConcurrency = '1';
    }
  };

  syncSettings();

  async function saveClaimedItem(item) {
    if (!item || !item.offerId) return;
    try {
      const data = await chrome.storage.local.get([HISTORY_KEY]);
      const history = Array.isArray(data[HISTORY_KEY]) ? data[HISTORY_KEY] : [];
      const existingIdx = history.findIndex((entry) => entry.offerId === item.offerId);
      if (existingIdx >= 0) {
        return;
      }
      history.unshift({
        offerId: item.offerId,
        title: item.title || item.offerId,
        type: item.type || 'Item',
        isBundle: Boolean(item.isBundle),
        viaBundle: Boolean(item.viaBundle),
        basePrice: Number(item.basePrice) || 0,
        image: item.image || '',
        imageFull: item.imageFull || '',
        claimedAt: item.claimedAt || new Date().toISOString(),
        source: item.source || 'claimed'
      });
      await chrome.storage.local.set({ [HISTORY_KEY]: history });
    } catch {
      // Ignore storage write errors
    }
  }

  // Latest shop contents, used by the Vault's "Not in Vault" list
  document.addEventListener('pt:snapshot', (ev) => {
    try {
      const snap = JSON.parse(ev.detail);
      if (!snap || !Array.isArray(snap.offers)) return;
      // Prices drop to 0 once you own a dynamic bundle, so keep the highest
      // price each offer has ever shown (lets the Vault price manual entries).
      chrome.storage.local.get('ptPriceSeen').then(({ ptPriceSeen = {} }) => {
        for (const o of snap.offers) {
          const p = Number(o.basePrice) || 0;
          if (p > (ptPriceSeen[o.offerId] || 0)) ptPriceSeen[o.offerId] = p;
        }
        chrome.storage.local.set({ ptShopSnapshot: snap, ptPriceSeen });
      }).catch(() => chrome.storage.local.set({ ptShopSnapshot: snap }));
    } catch {
      // Ignore malformed snapshots
    }
  });

  document.addEventListener('pt:recorded', (ev) => {
    if (ev?.detail) {
      saveClaimedItem(ev.detail);
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.ptDryRun) root.dataset.ptDryRun = changes.ptDryRun.newValue ? '1' : '0';
    if (changes.ptConcurrency) {
      root.dataset.ptConcurrency = String(
        Math.min(5, Math.max(1, Number(changes.ptConcurrency.newValue) || 1))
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

    if (msg?.type === 'pt:syncOwned') {
      document.dispatchEvent(new CustomEvent('pt:syncOwned'));
      reply({ ok: true });
      return true;
    }

    return false;
  });
})();
