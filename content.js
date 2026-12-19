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
  let capturedCsrfToken = '';

  // ===== Request log + timed fetch =====
  // Records every request the claimer makes (method, path, status, time, errors)
  // in localStorage. No cookies, CSRF tokens or response bodies are recorded.
  const LOG_KEY = 'ptDebugLog';
  const LOG_MAX = 3000;
  const PACE_MS = 250; // short pause between real claims (spacing doesn't change Epic's drop rate)
  // Epic answers in under ~2.5 s or not at all (measured over hundreds of
  // requests), so give up on a request quickly and send it again.
  const READ_TIMEOUT_MS = 5000; // shop/jam-track pages are up to ~800 KB
  const CLAIM_TIMEOUT_MS = 4000;
  const MAX_TRIES = 5;
  const DROP_RETRY_MS = 500;
  let droppedThisRun = 0;
  let trace = [];
  try { trace = JSON.parse(localStorage.getItem(LOG_KEY) || '[]'); } catch { trace = []; }
  let traceFlushQueued = false;

  function tlog(entry) {
    trace.push({ t: new Date().toISOString(), ...entry });
    if (trace.length > LOG_MAX) trace.splice(0, trace.length - LOG_MAX);
    if (!traceFlushQueued) {
      traceFlushQueued = true;
      setTimeout(() => {
        traceFlushQueued = false;
        try { localStorage.setItem(LOG_KEY, JSON.stringify(trace)); } catch { /* quota */ }
      }, 1000);
    }
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let stopCtl = new AbortController();

  async function tfetch(url, opts = {}, timeoutMs = 30000, meta = {}) {
    const t0 = performance.now();
    const method = opts.method || 'GET';
    const path = String(url).slice(0, 200);
    const signal = AbortSignal.any([AbortSignal.timeout(timeoutMs), stopCtl.signal]);
    try {
      const r = await nativeFetch(url, { ...opts, signal });
      const body = await r.text();
      tlog({
        m: method, path, ...meta, status: r.status, ms: Math.round(performance.now() - t0),
        bytes: body.length,
        retryAfter: r.headers.get('retry-after') || undefined,
        cfRay: r.headers.get('cf-ray') || undefined
      });
      return { status: r.status, ok: r.ok, body, retryAfter: r.headers.get('retry-after') };
    } catch (e) {
      if (e?.name === 'TimeoutError') droppedThisRun++;
      tlog({ m: method, path, ...meta, status: 'ERR', ms: Math.round(performance.now() - t0), err: `${e.name}: ${e.message}` });
      throw e;
    }
  }

  window.ptExportLog = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      version: '2.5.0',
      page: location.pathname,
      concurrency: root.dataset.ptConcurrency,
      dryRun: root.dataset.ptDryRun,
      entries: trace
    };
    const blob = new Blob([JSON.stringify(payload, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `pirate-claimer-log-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };

  window.ptSkipExpand = (on = true) => {
    try { localStorage.setItem('ptSkipExpand', on ? '1' : '0'); } catch {}
    return `View-all expansion ${on ? 'OFF' : 'ON'}`;
  };
  const skipExpand = () => { try { return localStorage.getItem('ptSkipExpand') === '1'; } catch { return false; } };
  window.ptClearLog = () => { trace = []; try { localStorage.removeItem(LOG_KEY); } catch {} };

  function abortInFlight() {
    stopCtl.abort();
    stopCtl = new AbortController();
  }

  function findCsrfToken(obj, depth = 0, seen = new Set()) {
    if (!obj || depth > 8 || typeof obj !== 'object' || seen.has(obj)) return '';
    seen.add(obj);
    if (typeof obj.csrfToken === 'string' && obj.csrfToken) return obj.csrfToken;
    for (const k of Object.keys(obj)) {
      const found = findCsrfToken(obj[k], depth + 1, seen);
      if (found) return found;
    }
    return '';
  }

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
            const token = findCsrfToken(decoded);
            if (token) capturedCsrfToken = token;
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
    refreshing: false,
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
    tlog({ ui: text, kind });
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

  // Reads are safe to repeat: Epic sometimes drops requests silently, so give up
  // after READ_TIMEOUT_MS and retry up to MAX_TRIES times.
  async function getData(url, { timeoutMs = READ_TIMEOUT_MS, maxTries = MAX_TRIES, quiet = false } = {}) {
    let lastErr = null;
    for (let attempt = 1; attempt <= maxTries; attempt++) {
      if (state.stopped) throw new DOMException('Aborted', 'AbortError');
      let r;
      try {
        r = await tfetch(url, { credentials: 'include' }, timeoutMs, attempt > 1 ? { attempt } : {});
      } catch (e) {
        if (e?.name === 'AbortError' || state.stopped) throw e; // user pressed Stop
        lastErr = new Error(`Epic didn't answer ${url.split('?')[0]} after ${maxTries} tries`);
        if (!quiet) pushLog(`Epic dropped ${url.split('?')[0]}, retrying...`, 'warn');
        await sleep(DROP_RETRY_MS);
        continue;
      }
      if (attempt > 1 && (r.status === 429 || r.status >= 500)) await backoff(attempt, r.retryAfter);
      if (r.ok) return decodeTS(r.body);
      lastErr = new Error(`HTTP ${r.status}`);
      if (!(r.status === 429 || r.status >= 500)) throw lastErr;
    }
    throw lastErr;
  }

  function collectOffers(rootObj) {
    const offers = new Map();
    const seen = new Set();

    (function walk(o, depth, parent) {
      if (!o || depth > 16 || typeof o !== 'object' || seen.has(o)) return;
      seen.add(o);
      if (typeof o.offerId === 'string' && o.pricing) {
        let offer = o;
        // Jam tracks wrap the offer as track.forSale; the name, artist and
        // ownership live on the parent track object.
        if (parent && !Array.isArray(parent) && parent.forSale === o) {
          const name = o.title || parent.title || '';
          const artist = typeof parent.artist === 'string' ? parent.artist.trim() : '';
          offer = {
            ...o,
            title: artist && name && !name.includes(artist) ? `${name} - ${artist}` : name || o.offerId,
            ownershipStatus: o.ownershipStatus ?? parent.ownershipStatus,
            offerMainType: o.offerMainType ?? parent.offerMainType,
            assetType: o.assetType ?? parent.assetType ?? 'sparks_song',
            image: o.image ?? parent.media?.albumArtUrl
          };
        }
        // Unreleased "TBD" placeholder tracks can't be claimed (Epic rejects them).
        if (/\bTBD\b/.test(offer.title || '')) return;
        if (!offers.has(offer.offerId)) offers.set(offer.offerId, offer);
        return;
      }
      for (const k of Object.keys(o)) walk(o[k], depth + 1, o);
    })(rootObj, 0, null);

    return [...offers.values()];
  }

  const EXPAND_TEXT_RE = /^(ver tudo|view all|see all|show all|ver mais|show more)$/i;

  async function expandViewAllSections() {
    if (skipExpand()) return 0;
    const controls = Array.from(document.querySelectorAll('button, a')).filter((el) => {
      if (el.closest('#pt-nb-hud')) return false;
      const txt = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
      return EXPAND_TEXT_RE.test(txt);
    });

    if (controls.length === 0) return 0;

    const dataUrls = new Set();
    let clickedButtons = 0;

    for (const el of controls) {
      if (state.stopped) break;
      if (el.tagName === 'A' && el.getAttribute('href')) {
        try {
          const u = new URL(el.getAttribute('href'), location.origin);
          if (u.origin !== location.origin) continue;
          const cleanPath = u.pathname.replace(/\/$/, '');
          if (!cleanPath || cleanPath === location.pathname.replace(/\/$/, '')) continue;
          const dataUrl = cleanPath.endsWith('.data') ? cleanPath : `${cleanPath}.data`;
          dataUrls.add(dataUrl);
        } catch {
          // Ignore malformed hrefs
        }
      } else if (el.tagName === 'BUTTON') {
        el.click();
        clickedButtons++;
      }
    }

    const urls = [...dataUrls];
    let fetchedCount = 0;
    if (urls.length > 0) {
      pushLog(`Expanding ${urls.length + clickedButtons} "View all" section(s)...`);
      await runPool(urls, 2, async (dataUrl) => {
        if (state.stopped) return;
        try {
          const decoded = await getData(dataUrl, { timeoutMs: READ_TIMEOUT_MS, maxTries: 3, quiet: true });
          for (const o of collectOffers(decoded)) {
            capturedOffers.set(o.offerId, o);
            fetchedCount++;
          }
        } catch {
          // Ignore individual section failures; main shop offers are still available
        }
      });
    } else if (clickedButtons > 0) {
      pushLog(`Expanding ${clickedButtons} "View all" section(s)...`);
    }

    if (clickedButtons > 0 && !state.stopped) {
      await sleep(1200);
    }
    return fetchedCount + clickedButtons;
  }

  function readPageLoaderData() {
    const candidates = [
      window.__reactRouterDataRouter?.state?.loaderData,
      window.__reactRouterContext?.state?.loaderData,
      window.__remixContext?.state?.loaderData
    ];
    for (const loaderData of candidates) {
      if (!loaderData || typeof loaderData !== 'object') continue;
      const routeData = loaderData['routes/item-shop._index'];
      if (routeData) {
        return routeData.data || routeData;
      }
    }
    return null;
  }

  function readPageCsrfToken() {
    const candidates = [
      window.__reactRouterDataRouter?.state?.loaderData,
      window.__reactRouterContext?.state?.loaderData,
      window.__remixContext?.state?.loaderData
    ];
    for (const loaderData of candidates) {
      const token = findCsrfToken(loaderData);
      if (token) return token;
    }
    return (
      document.querySelector('input[name="csrfToken"]')?.value ||
      document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') ||
      ''
    );
  }

  let lastRawOffers = [];

  async function loadShop(expandAll = true) {
    let data = null;
    let fetchError = null;
    try {
      const d = await getData('/item-shop.data?_routes=routes%2Fitem-shop._index');
      data = d?.['routes/item-shop._index']?.data || null;
    } catch (err) {
      if (state.stopped || err?.name === 'AbortError') throw err;
      fetchError = err;
    }

    if (!data) {
      data = readPageLoaderData();
    }

    if (expandAll && !state.stopped) {
      await expandViewAllSections();
    }

    const merged = new Map();
    for (const o of capturedOffers.values()) merged.set(o.offerId, o);
    if (data) {
      for (const o of collectOffers(data)) merged.set(o.offerId, o);
    }

    if (!data && merged.size === 0) {
      throw fetchError || new Error('Could not read Item Shop data');
    }

    lastRawOffers = [...merged.values()];
    publishSnapshot(lastRawOffers);
    return {
      loggedIn: data ? data.isLoggedIn !== false : true,
      offers: lastRawOffers
    };
  }

  // A dynamic bundle you already own (fully or partly) can report basePrice 0,
  // so fall back to other price fields, then to the sum of its items' prices.
  const PRICE_KEYS = [
    'regularPrice', 'originalPrice', 'strikeoutPrice', 'fullPrice', 'listPrice',
    'undiscountedPrice', 'preDiscountPrice', 'bundleRegularPrice', 'totalPrice'
  ];
  const priceNum = (v) => {
    const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(/[^\d.]/g, '')) : NaN;
    return Number.isFinite(n) ? n : 0;
  };
  function listPrice(o, depth = 0) {
    if (!o || typeof o !== 'object' || depth > 3) return 0;
    const base = priceNum(o.pricing?.basePrice);
    if (base > 0) return base;
    let best = 0;
    for (const src of [o.pricing || {}, o]) {
      for (const k of PRICE_KEYS) best = Math.max(best, priceNum(src[k]));
    }
    if (best > 0) return best;
    const fin = priceNum(o.pricing?.finalPrice);
    if (fin > 0) return fin;
    for (const key of ['items', 'bundleItems', 'containedItems', 'grants']) {
      if (Array.isArray(o[key])) {
        const sum = o[key].reduce((acc, c) => acc + listPrice(c, depth + 1), 0);
        if (sum > 0) return sum;
      }
    }
    return 0;
  }

  // Console helper for diagnosing prices: ptFindOffer('Bundle Name') returns the raw
  // shop data for matching offers (from the last shop read) as JSON text.
  window.ptFindOffer = (text) => {
    const q = String(text || '').toLowerCase();
    const hits = lastRawOffers.filter((o) => String(o.title || '').toLowerCase().includes(q));
    if (hits.length !== 1) return hits.length ? hits.map((h) => h.title) : 'No match. Open the shop page first.';
    const seen = new WeakSet();
    return JSON.stringify(hits[0], (k, v) => {
      if (v && typeof v === 'object') {
        if (seen.has(v)) return '[repeat]';
        seen.add(v);
      }
      return v;
    }, 1);
  };

  // Hands the Vault page a list of every V-Bucks item currently in the shop
  // (via bridge.js -> chrome.storage.local 'ptShopSnapshot').
  function publishSnapshot(offers) {
    try {
      const list = offers
        .filter((o) => o.pricing?.currencyType === 'MtxCurrency')
        .map((o) => ({
          offerId: o.offerId,
          title: o.title || o.offerId,
          type: o.offerMainType || o.assetType || 'Cosmetic',
          isBundle: isBundle(o),
          basePrice: listPrice(o),
          finalPrice: Number(o.pricing?.finalPrice) || 0,
          owned: isOwned(o),
          image: getThumb(o),
          imageFull: getFull(o)
        }));
      document.dispatchEvent(
        new CustomEvent('pt:snapshot', { detail: JSON.stringify({ at: new Date().toISOString(), offers: list }) })
      );
    } catch {
      // Snapshot is a convenience; never break a run over it
    }
  }

  async function getCsrf() {
    try {
      const d = await getData('/item-shop/resources/csrf-token.data?_routes=routes%2Fitem-shop.resources.csrf-token');
      const t = d?.['routes/item-shop.resources.csrf-token']?.data?.csrfToken || findCsrfToken(d);
      if (t) {
        capturedCsrfToken = t;
        return t;
      }
    } catch (err) {
      if (state.stopped || err?.name === 'AbortError') throw err;
      const fallback = capturedCsrfToken || readPageCsrfToken();
      if (fallback) return fallback;
      throw err;
    }
    const fallback = capturedCsrfToken || readPageCsrfToken();
    if (fallback) return fallback;
    throw new Error('Could not get Epic CSRF token');
  }

  async function getBalance() {
    try {
      const d = await getData('/item-shop/resources/get-profile.data?_routes=routes%2Fitem-shop.resources.get-profile', {
        timeoutMs: READ_TIMEOUT_MS,
        maxTries: 2,
        quiet: true
      });
      const b = d?.['routes/item-shop.resources.get-profile']?.data?.fortniteProfile?.vbucksWallet?.balance;
      if (typeof b === 'number') tlog({ ui: `V-Bucks balance: ${b}` });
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
    if (typeof im === 'string') return im;
    return im?.sm || im?.md || im?.xs || '';
  };
  // Largest available image, for the Vault's fullscreen view
  const getFull = (o) => {
    const im = Array.isArray(o.image) ? o.image[0] : o.image;
    if (typeof im === 'string') return im;
    return im?.xl || im?.lg || im?.md || im?.sm || '';
  };

  // source: 'claimed' (this tool claimed it) or 'sync' (Sync Owned)
  function recordClaimedOffer(offer, viaBundle = false, source = 'claimed') {
    document.dispatchEvent(
      new CustomEvent('pt:recorded', {
        detail: {
          offerId: offer.offerId,
          title: offer.title || offer.offerId,
          type: offer.offerMainType || offer.assetType || 'Cosmetic',
          isBundle: isBundle(offer),
          viaBundle,
          basePrice: listPrice(offer),
          image: getThumb(offer),
          imageFull: getFull(offer),
          claimedAt: new Date().toISOString(),
          source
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

  async function backoff(attempt, retryAfter) {
    const s = Number(retryAfter);
    const ms = Number.isFinite(s) && s > 0 ? Math.min(s, 120) * 1000 : 5000 * attempt * attempt;
    pushLog(`Epic is slow/throttling, waiting ${Math.round(ms / 1000)} s...`, 'warn');
    await sleep(ms);
  }

  async function claimOffer(offer, csrf, dryRun) {
    if (dryRun) {
      return { result: 'claimed', why: 'dry-run' };
    }
    for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
      if (state.stopped) return { result: 'failed', why: 'stopped' };
      let r;
      try {
        r = await tfetch('/item-shop/purchase.data', {
          method: 'POST',
          credentials: 'include',
          body: new URLSearchParams({
            csrfToken: csrf.value,
            offerId: offer.offerId,
            expectedTotalPrice: '0'
          })
        }, CLAIM_TIMEOUT_MS, { offerId: offer.offerId, title: offer.title, attempt });
      } catch {
        if (state.stopped) return { result: 'failed', why: 'stopped' };
        // Dropped request. Epic may still have granted it; a retry is
        // harmless (it comes back as "already owned").
        await sleep(DROP_RETRY_MS);
        continue;
      }
      let resData = null;
      try {
        const parsed = decodeTS(r.body);
        resData = parsed?.['routes/item-shop.purchase']?.data || parsed?.data || parsed;
      } catch { /* non-JSON body, e.g. Cloudflare page */ }
      if (resData?.success) return { result: 'claimed' };
      const rawErr = resData?.error ?? resData?.message ?? `HTTP ${r.status}`;
      const errMsg = typeof rawErr === 'string' ? rawErr : JSON.stringify(rawErr);
      // "Already owned" after a dropped attempt is NOT treated as claimed: in real runs
      // dropped requests never reached Epic (every retry after a drop came back
      // "Claimed"), and the owned-after-drop cases were items a bundle had just granted.
      if (/owned|already/i.test(errMsg)) return { result: 'owned' };
      if (/csrf/i.test(errMsg) && attempt === 1) {
        try { csrf.value = await getCsrf(); } catch { /* retry anyway */ }
        continue;
      }
      if (r.status === 429 || r.status >= 500 || /throttl|too many|rate limit|temporar/i.test(errMsg)) {
        await backoff(attempt, r.retryAfter);
        continue;
      }
      return { result: 'failed', why: errMsg.slice(0, 140) };
    }
    return { result: 'failed', why: `no answer after ${MAX_TRIES} tries` };
  }

  async function refreshShopSummary() {
    if (!/\/item-shop\/?$/.test(location.pathname) || state.refreshing) return;
    state.refreshing = true;
    try {
      const shop = await loadShop(false);
      state.loggedIn = shop.loggedIn;
      const targets = shop.offers.filter((o) => isFree(o) && !isOwned(o));
      state.freeCount = targets.length;
      if (!state.running) {
        state.statusText = !shop.loggedIn
          ? 'Sign in to Epic to claim items'
          : targets.length > 0
            ? `${targets.length} free items ready`
            : 'No unclaimed free items';
      }
    } catch (err) {
      if (!state.running) {
        state.statusText = `Shop read error: ${err.message}`;
      }
    } finally {
      state.refreshing = false;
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
    const concurrency = Math.min(5, Math.max(1, Number(root.dataset.ptConcurrency) || 1));

    state.running = true;
    state.stopped = false;
    stopCtl = new AbortController();
    droppedThisRun = 0;
    tlog({ ui: `RUN START dryRun=${dryRun} concurrency=${concurrency} skipExpand=${skipExpand()}` });
    if (document.hidden) pushLog(BG_WARNING, 'warn');
    state.claimed = 0;
    state.viaBundle = 0;
    state.skipped = 0;
    state.logs = [];
    state.statusText = dryRun ? 'Running dry run...' : 'Reading Item Shop...';
    syncDataset();
    renderHud();

    pushLog(dryRun ? 'Dry Run active (no real POST requests).' : 'Starting batch claim!');

    try {
      const csrfPromise = dryRun
        ? Promise.resolve('dry-run')
        : getCsrf().catch((err) => ({ __csrfErr: err }));
      const [shop, startBal, csrfRes] = await Promise.all([
        loadShop(true),
        getBalance(),
        csrfPromise
      ]);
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

      if (csrfRes && typeof csrfRes === 'object' && csrfRes.__csrfErr) {
        throw csrfRes.__csrfErr;
      }
      const csrf = { value: csrfRes };
      const bundles = targets
        .filter(isBundle)
        .sort((a, b) => (b.pricing?.basePrice || 0) - (a.pricing?.basePrice || 0));
      let singles = targets.filter((o) => !isBundle(o));

      const retryLater = []; // items Epic never answered; tried once more at the end
      const processOne = async (offer, finalPass = false) => {
        if (state.stopped) return;
        const title = offer.title || offer.offerId;
        const res = await claimOffer(offer, csrf, dryRun);
        if (!dryRun && PACE_MS) await sleep(PACE_MS);
        if (res.result === 'claimed') {
          state.claimed++;
          if (!dryRun) recordClaimedOffer(offer, false);
          pushLog(`${dryRun ? '[DRY] ' : ''}Claimed: ${title}`, 'ok');
        } else if (res.result === 'owned') {
          state.viaBundle++;
          pushLog(`Already owned: ${title}`, 'info');
        } else if (!finalPass && /^no answer/.test(res.why || '')) {
          retryLater.push(offer);
          pushLog(`No answer from Epic for ${title}, will retry at the end`, 'warn');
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

      if (!state.stopped && retryLater.length > 0) {
        const again = retryLater.splice(0);
        state.statusText = `Retrying ${again.length} item(s) Epic didn't answer...`;
        pushLog(state.statusText);
        await sleep(5000);
        try {
          csrf.value = await getCsrf();
        } catch {
          // keep the current token
        }
        const untried = new Set(again); // anything not reached (e.g. Stop) counts as skipped
        await runPool(again, concurrency, async (o) => {
          if (state.stopped) return;
          untried.delete(o);
          await processOne(o, true);
        });
        state.skipped += untried.size;
      }
      state.skipped += retryLater.length; // stopped before the retry pass could run

      const endBal = state.stopped ? null : await getBalance();
      if (startBal != null && endBal != null && endBal < startBal) {
        throw new Error(`SAFETY STOP: V-Bucks changed (${startBal} → ${endBal})!`);
      }

      state.statusText = state.stopped
        ? `Stopped (${state.claimed} claimed).`
        : `Done: ${state.claimed} claimed, ${state.viaBundle} via bundles.`;
      pushLog(state.statusText, 'ok');
    } catch (err) {
      if (state.stopped || err?.name === 'AbortError') {
        state.statusText = `Stopped (${state.claimed} claimed).`;
        pushLog(state.statusText, 'warn');
      } else {
        state.statusText = err.message;
        pushLog(err.message, 'err');
      }
    } finally {
      tlog({ ui: `RUN END claimed=${state.claimed} viaBundle=${state.viaBundle} skipped=${state.skipped} dropped=${droppedThisRun}` });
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
        <button type="button" class="pt-nb-btn" id="pt-nb-log" title="Download debug log">Export log</button>
      </div>
    `;
    document.body.appendChild(hud);

    document.getElementById('pt-nb-go').addEventListener('click', () => startClaim());
    document.getElementById('pt-nb-log').addEventListener('click', () => window.ptExportLog());
    document.getElementById('pt-nb-stop').addEventListener('click', () => {
      state.stopped = true;
      abortInFlight();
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
        recordClaimedOffer(item, false, 'sync');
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

  // Browsers slow timers in background tabs (down to once a minute), which
  // turns 4 s timeouts into 30-60 s stalls. Say so in the log when it happens.
  const BG_WARNING = 'This tab is in the background, so the browser is slowing it down. Keep it visible for full speed.';
  document.addEventListener('visibilitychange', () => {
    if (state.running && document.hidden) pushLog(BG_WARNING, 'warn');
  });

  document.addEventListener('pt:claim', (ev) => startClaim(ev?.detail?.dryRun));
  document.addEventListener('pt:stop', () => {
    state.stopped = true;
    abortInFlight();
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
