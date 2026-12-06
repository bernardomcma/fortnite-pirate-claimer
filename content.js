/**
 * Pirate Token Claim All - Main World Script
 * Runs in MAIN world on fortnite.com so it can use same-origin fetch with credentials: 'include'.
 * Never reads cookies, never contacts external domains, and locks expectedTotalPrice to '0'.
 */
(() => {
  if (window.__ptClaimerMainLoaded) return;
  window.__ptClaimerMainLoaded = true;

  const nativeFetch = window.fetch.bind(window);
  const root = document.documentElement;
  const capturedOffers = new Map();

  // Passively capture any .data responses (e.g., when "VER TUDO" / "VIEW ALL" loads more items)
  window.fetch = async (...args) => {
    const res = await nativeFetch(...args);
    try {
      const url = typeof args[0] === 'string' ? args[0] : args[0]?.url || '';
      if (url.includes('.data') && res.ok) {
        const clone = res.clone();
        clone.text().then((txt) => {
          try {
            const decoded = decodeTS(txt);
            for (const o of collectOffers(decoded)) {
              capturedOffers.set(o.offerId, o);
            }
          } catch {
            // Ignore non-TS payloads
          }
        }).catch(() => {});
      }
    } catch {
      // Ignore observer errors
    }
    return res;
  };

  const state = {
    running: false,
    stopped: false,
    loggedIn: false,
    freeCount: null,
    claimed: 0,
    viaBundle: 0,
    skipped: 0,
    statusText: 'Idle...',
    logs: []
  };

  function pushLog(text, kind = 'info') {
    const time = new Date().toLocaleTimeString('en-US', { hour12: false });
    state.logs.push({ entry: `[${time}] ${text}`, kind });
    if (state.logs.length > 40) state.logs.shift();
    syncDataset();
    renderHud();
  }

  function syncDataset() {
    root.dataset.ptRunning = state.running ? '1' : '0';
    root.dataset.ptLoggedIn = state.loggedIn ? '1' : '0';
    root.dataset.ptFree = state.freeCount == null ? '' : String(state.freeCount);
    root.dataset.ptClaimed = String(state.claimed + state.viaBundle);
    root.dataset.ptSkipped = String(state.skipped);
    root.dataset.ptStatus = state.statusText;
    try {
      root.dataset.ptLogs = JSON.stringify(state.logs.slice(-12));
    } catch {
      // Ignore serialization issues
    }
  }

  function decodeTS(text) {
    const arr = JSON.parse(text);
    const SPECIAL = {
      '-1': undefined,
      '-2': null,
      '-3': NaN,
      '-4': Infinity,
      '-5': -Infinity,
      '-6': -0,
      '-7': undefined
    };
    const cache = new Map();

    const hydrate = (i) => {
      if (typeof i !== 'number') return i;
      if (i < 0) return SPECIAL[i];
      if (cache.has(i)) return cache.get(i);
      const v = arr[i];
      if (Array.isArray(v)) {
        if (typeof v[0] === 'string') {
          if (v[0] === 'D') {
            const d = new Date(v[1]).toISOString();
            cache.set(i, d);
            return d;
          }
          if (v[0] === 'Z') {
            const o = {};
            cache.set(i, o);
            return o;
          }
          return v;
        }
        const out = [];
        cache.set(i, out);
        for (const x of v) out.push(hydrate(x));
        return out;
      }
      if (v && typeof v === 'object') {
        const out = {};
        cache.set(i, out);
        for (const k of Object.keys(v)) {
          out[arr[+k.slice(1)]] = hydrate(v[k]);
        }
        return out;
      }
      return v;
    };

    return hydrate(0);
  }

  async function getData(url) {
    const r = await nativeFetch(url, { credentials: 'include' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return decodeTS(await r.text());
  }

  function collectOffers(rootObj) {
    const offers = new Map();
    const seen = new Set();

    (function walk(o, depth) {
      if (!o || depth > 16 || typeof o !== 'object' || seen.has(o)) return;
      seen.add(o);
      if (typeof o.offerId === 'string' && o.pricing) {
        if (!offers.has(o.offerId)) offers.set(o.offerId, o);
        return;
      }
      for (const k of Object.keys(o)) walk(o[k], depth + 1);
    })(rootObj, 0);

    return [...offers.values()];
  }

  const EXPAND_TEXT_RE = /^(ver tudo|view all|see all|show all|ver mais|show more)$/i;

  async function expandViewAllSections() {
    const controls = Array.from(document.querySelectorAll('button, a')).filter((el) => {
      if (el.closest('#pt-nb-hud')) return false;
      const txt = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
      return EXPAND_TEXT_RE.test(txt);
    });

    if (controls.length === 0) return 0;

    let fetchedCount = 0;
    for (const el of controls) {
      if (el.tagName === 'A' && el.getAttribute('href')) {
        const href = el.getAttribute('href');
        try {
          const dataUrl = href.includes('.data') ? href : `${href.split('?')[0]}.data`;
          const decoded = await getData(dataUrl);
          for (const o of collectOffers(decoded)) {
            capturedOffers.set(o.offerId, o);
            fetchedCount++;
          }
        } catch {
          // Fallback to click if direct .data fetch fails
          el.click();
          fetchedCount++;
        }
      } else {
        el.click();
        fetchedCount++;
      }
    }

    if (fetchedCount > 0) {
      await new Promise((r) => setTimeout(r, 1500));
    }
    return fetchedCount;
  }

  async function loadShop(expandAll = true) {
    if (expandAll) {
      await expandViewAllSections();
    }
    const d = await getData('/item-shop.data?_routes=routes%2Fitem-shop._index');
    const data = d?.['routes/item-shop._index']?.data;
    if (!data) throw new Error('Could not read Item Shop data');
    const merged = new Map();
    for (const o of capturedOffers.values()) merged.set(o.offerId, o);
    for (const o of collectOffers(data)) merged.set(o.offerId, o);
    return {
      loggedIn: data.isLoggedIn !== false,
      offers: [...merged.values()]
    };
  }

  async function getCsrf() {
    const d = await getData('/item-shop/resources/csrf-token.data?_routes=routes%2Fitem-shop.resources.csrf-token');
    const t = d?.['routes/item-shop.resources.csrf-token']?.data?.csrfToken;
    if (!t) throw new Error('Could not get Epic CSRF token');
    return t;
  }

  async function getBalance() {
    try {
      const d = await getData('/item-shop/resources/get-profile.data?_routes=routes%2Fitem-shop.resources.get-profile');
      const b = d?.['routes/item-shop.resources.get-profile']?.data?.fortniteProfile?.vbucksWallet?.balance;
      return typeof b === 'number' ? b : null;
    } catch {
      return null;
    }
  }

  const isFree = (o) => o.pricing?.finalPrice === 0 && o.pricing?.currencyType === 'MtxCurrency';
  const isBundle = (o) => o.assetType === 'dynamicbundle' || /bundle/i.test(o.offerMainType || '');
  const isOwned = (o) => o.ownershipStatus === 'owned';
  const getThumb = (o) => {
    const im = Array.isArray(o.image) ? o.image[0] : o.image;
    return im?.sm || im?.md || im?.xs || '';
  };

  function recordClaimedOffer(offer, viaBundle = false) {
    document.dispatchEvent(
      new CustomEvent('pt:recorded', {
        detail: {
          offerId: offer.offerId,
          title: offer.title || offer.offerId,
          type: offer.offerMainType || offer.assetType || 'Cosmetic',
          isBundle: isBundle(offer),
          viaBundle,
          basePrice: offer.pricing?.basePrice || 0,
          image: getThumb(offer),
          claimedAt: new Date().toISOString()
        }
      })
    );
  }

  async function runPool(items, concurrency, worker) {
    let idx = 0;
    const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (idx < items.length && !state.stopped) {
        const current = items[idx++];
        await worker(current);
      }
    });
    await Promise.all(runners);
  }

  async function claimOffer(offer, csrf, dryRun) {
    if (dryRun) {
      return { result: 'claimed', why: 'dry-run' };
    }
    try {
      const r = await nativeFetch('/item-shop/purchase.data', {
        method: 'POST',
        credentials: 'include',
        body: new URLSearchParams({
          csrfToken: csrf,
          offerId: offer.offerId,
          expectedTotalPrice: '0'
        })
      });
      const parsed = decodeTS(await r.text());
      const resData = parsed?.['routes/item-shop.purchase']?.data || parsed?.data || parsed;
      if (resData?.success) {
        return { result: 'claimed' };
      }
      const errMsg = resData?.error || resData?.message || `HTTP ${r.status}`;
      if (/owned|already/i.test(String(errMsg))) {
        return { result: 'owned' };
      }
      return { result: 'failed', why: String(errMsg) };
    } catch (err) {
      return { result: 'failed', why: err.message };
    }
  }

  async function refreshShopSummary() {
    if (!/\/item-shop\/?$/.test(location.pathname)) return;
    try {
      const shop = await loadShop();
      state.loggedIn = shop.loggedIn;
      const targets = shop.offers.filter((o) => isFree(o) && !isOwned(o));
      state.freeCount = targets.length;
      state.statusText = !shop.loggedIn
        ? 'Sign in to Epic to claim items'
        : targets.length > 0
          ? `${targets.length} free items ready`
          : 'No unclaimed free items';
    } catch (err) {
      state.statusText = `Shop read error: ${err.message}`;
    }
    syncDataset();
    renderHud();
  }

  async function startClaim(dryRunOverride) {
    if (state.running) return;
    const dryRun =
      typeof dryRunOverride === 'boolean'
        ? dryRunOverride
        : root.dataset.ptDryRun !== '0';
    const concurrency = Math.min(5, Math.max(1, Number(root.dataset.ptConcurrency) || 3));

    state.running = true;
    state.stopped = false;
    state.claimed = 0;
    state.viaBundle = 0;
    state.skipped = 0;
    state.logs = [];
    state.statusText = dryRun ? 'Running dry run...' : 'Reading Item Shop...';
    syncDataset();
    renderHud();

    pushLog(dryRun ? 'Dry Run active (no real POST requests).' : 'Starting batch claim!');

    try {
      const [shop, startBal] = await Promise.all([loadShop(), getBalance()]);
      state.loggedIn = shop.loggedIn;
      if (!shop.loggedIn) {
        state.statusText = 'Sign in to Epic before starting.';
        pushLog(state.statusText, 'warn');
        return;
      }

      const targets = shop.offers.filter((o) => isFree(o) && !isOwned(o));
      state.freeCount = targets.length;
      if (targets.length === 0) {
        state.statusText = 'No free (0 V-Bucks) items found.';
        pushLog(state.statusText, 'warn');
        return;
      }

      const csrf = dryRun ? 'dry-run' : await getCsrf();
      const bundles = targets
        .filter(isBundle)
        .sort((a, b) => (b.pricing?.basePrice || 0) - (a.pricing?.basePrice || 0));
      let singles = targets.filter((o) => !isBundle(o));

      const processOne = async (offer) => {
        if (state.stopped) return;
        const title = offer.title || offer.offerId;
        const res = await claimOffer(offer, csrf, dryRun);
        if (res.result === 'claimed') {
          state.claimed++;
          if (!dryRun) recordClaimedOffer(offer, false);
          pushLog(`${dryRun ? '[DRY] ' : ''}Claimed: ${title}`, 'ok');
        } else if (res.result === 'owned') {
          state.viaBundle++;
          pushLog(`Already owned: ${title}`, 'info');
        } else {
          state.skipped++;
          pushLog(`Skipped (${res.why}): ${title}`, 'warn');
        }
      };

      if (bundles.length > 0) {
        state.statusText = `Claiming ${bundles.length} bundles first...`;
        pushLog(state.statusText);
        await runPool(bundles, concurrency, processOne);
      }

      if (!state.stopped && singles.length > 0 && bundles.length > 0 && !dryRun) {
        state.statusText = 'Checking items unlocked by bundles...';
        const [shop2, midBal] = await Promise.all([loadShop(false), getBalance()]);
        if (startBal != null && midBal != null && midBal < startBal) {
          throw new Error(`SAFETY STOP: V-Bucks dropped from ${startBal} to ${midBal}!`);
        }
        const freshMap = new Map(shop2.offers.map((o) => [o.offerId, o]));
        const remaining = [];
        for (const s of singles) {
          const f = freshMap.get(s.offerId);
          if (f && isOwned(f)) {
            state.viaBundle++;
            recordClaimedOffer(s, true);
          } else if (f && !isFree(f)) {
            state.skipped++;
          } else {
            remaining.push(s);
          }
        }
        singles = remaining;
      }

      if (!state.stopped && singles.length > 0) {
        state.statusText = `Claiming ${singles.length} individual items...`;
        pushLog(state.statusText);
        await runPool(singles, concurrency, processOne);
      }

      const endBal = await getBalance();
      if (startBal != null && endBal != null && endBal < startBal) {
        throw new Error(`SAFETY STOP: V-Bucks changed (${startBal} → ${endBal})!`);
      }

      state.statusText = state.stopped
        ? `Stopped (${state.claimed} claimed).`
        : `Done: ${state.claimed} claimed, ${state.viaBundle} via bundles.`;
      pushLog(state.statusText, 'ok');
    } catch (err) {
      state.statusText = err.message;
      pushLog(err.message, 'err');
    } finally {
      state.running = false;
      syncDataset();
      renderHud();
    }
  }

  function ensureHud() {
    let hud = document.getElementById('pt-nb-hud');
    if (hud) return hud;
    hud = document.createElement('div');
    hud.id = 'pt-nb-hud';
    hud.innerHTML = `
      <div class="pt-nb-head">
        <span class="pt-nb-wordmark">Pirate Claimer</span>
        <span class="pt-nb-pill" id="pt-nb-count">--</span>
      </div>
      <div class="pt-nb-status" id="pt-nb-status">Loading shop...</div>
      <div class="pt-nb-actions">
        <button type="button" class="pt-nb-btn pt-nb-btn--lime" id="pt-nb-go">Claim</button>
        <button type="button" class="pt-nb-btn pt-nb-btn--pink" id="pt-nb-stop" hidden>Stop</button>
      </div>
    `;
    document.body.appendChild(hud);

    document.getElementById('pt-nb-go').addEventListener('click', () => startClaim());
    document.getElementById('pt-nb-stop').addEventListener('click', () => {
      state.stopped = true;
      state.statusText = 'Stopping...';
      syncDataset();
      renderHud();
    });
    return hud;
  }

  function renderHud() {
    if (!/\/item-shop\/?$/.test(location.pathname)) {
      const existing = document.getElementById('pt-nb-hud');
      if (existing) existing.hidden = true;
      return;
    }
    const hud = ensureHud();
    hud.hidden = false;

    const countEl = document.getElementById('pt-nb-count');
    const statusEl = document.getElementById('pt-nb-status');
    const goBtn = document.getElementById('pt-nb-go');
    const stopBtn = document.getElementById('pt-nb-stop');

    if (countEl) {
      countEl.textContent = state.freeCount == null ? '?' : `${state.freeCount} free`;
    }
    if (statusEl) {
      statusEl.textContent = state.statusText;
    }
    if (goBtn) {
      goBtn.hidden = state.running;
      goBtn.textContent = root.dataset.ptDryRun === '0' ? 'Claim All' : 'Dry Run';
    }
    if (stopBtn) {
      stopBtn.hidden = !state.running;
    }
  }

  async function syncOwnedToVault() {
    if (state.running) return;
    state.statusText = 'Syncing owned shop items...';
    syncDataset();
    renderHud();
    try {
      const shop = await loadShop(true);
      state.loggedIn = shop.loggedIn;
      if (!shop.loggedIn) {
        state.statusText = 'Sign in to Epic to sync owned items.';
        pushLog(state.statusText, 'warn');
        return;
      }
      const ownedItems = shop.offers.filter(
        (o) => isOwned(o) && o.pricing?.currencyType === 'MtxCurrency'
      );
      for (const item of ownedItems) {
        recordClaimedOffer(item, false);
      }
      state.statusText = `Synced ${ownedItems.length} owned shop items to Vault.`;
      pushLog(state.statusText, 'ok');
    } catch (err) {
      state.statusText = `Sync error: ${err.message}`;
      pushLog(state.statusText, 'err');
    }
    syncDataset();
    renderHud();
  }

  document.addEventListener('pt:claim', (ev) => startClaim(ev?.detail?.dryRun));
  document.addEventListener('pt:stop', () => {
    state.stopped = true;
    state.statusText = 'Stopped by user.';
    syncDataset();
    renderHud();
  });
  document.addEventListener('pt:refresh', () => refreshShopSummary());
  document.addEventListener('pt:syncOwned', () => syncOwnedToVault());

  // Initial load + watch SPA route changes
  let lastPath = location.pathname;
  refreshShopSummary();
  setInterval(() => {
    if (location.pathname !== lastPath) {
      lastPath = location.pathname;
      if (/\/item-shop\/?$/.test(lastPath)) {
        refreshShopSummary();
      } else {
        renderHud();
      }
    }
  }, 1000);
})();
