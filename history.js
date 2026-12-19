const HISTORY_KEY = 'ptHistory';
const SNAPSHOT_KEY = 'ptShopSnapshot';
const SEEN_KEY = 'ptPriceSeen'; // highest price each offer has ever shown in the shop
const IMAGE_CACHE_KEY = 'ptImageCache'; // offline WebP Data URLs keyed by offerId
const SHOP_URL = 'https://www.fortnite.com/item-shop';

const $ = (id) => document.getElementById(id);

const kpiTotal = $('kpiTotal');
const kpiSaved = $('kpiSaved');
const kpiBundles = $('kpiBundles');
const kpiSingles = $('kpiSingles');
const searchInput = $('searchInput');
const filterSelect = $('filterSelect');
const sortSelect = $('sortSelect');
const itemsGrid = $('itemsGrid');
const emptyState = $('emptyState');
const exportHtmlBtn = $('exportHtmlBtn');
const cacheImagesBtn = $('cacheImagesBtn');
const exportJsonBtn = $('exportJsonBtn');
const importJsonBtn = $('importJsonBtn');
const importFileInput = $('importFileInput');
const clearBtn = $('clearBtn');

// "Not in Vault" panel
const missingBtn = $('missingBtn');
const missingOverlay = $('missingOverlay');
const missingCloseBtn = $('missingCloseBtn');
const rescanBtn = $('rescanBtn');
const snapshotInfo = $('snapshotInfo');
const missingSearch = $('missingSearch');
const missingOwned = $('missingOwned');
const missingEmpty = $('missingEmpty');
const missingList = $('missingList');
const selectShownBtn = $('selectShownBtn');
const selectNoneBtn = $('selectNoneBtn');
const manualDate = $('manualDate');
const addSelectedBtn = $('addSelectedBtn');

// Undo bar
const snackbar = $('snackbar');
const snackbarText = $('snackbarText');
const undoBtn = $('undoBtn');

let allItems = [];
let snapshot = null; // { at, offers: [...] } from the last shop read
let priceSeen = {}; // offerId -> highest V-Bucks price seen
let imageCache = {}; // offerId -> offline WebP data URL
const selected = new Set(); // offerIds picked in the "Not in Vault" panel
let undoState = null; // { restore: [...items], removeIds: [...ids], timer }
const apiAttempted = new Set(); // offerIds already checked against fortnite-api.com this session

const SOURCE_LABEL = { manual: 'Manual', sync: 'Synced' };

function esc(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDate(iso) {
  try {
    return new Date(iso).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return iso || '';
  }
}

function timeAgo(iso) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

// Epic's internal type names -> readable labels
const TYPE_LABEL = {
  sparks_song: 'Jam Track',
  dynamicbundle: 'Bundle',
  mainitemtype: 'Item',
  mainitemtypeandbonus: 'Item + Bonus',
  vehicleandbonus: 'Vehicle + Bonus',
  outfitpack: 'Outfit Pack',
  backbling: 'Back Bling'
};
function prettyType(t) {
  const key = String(t || '').toLowerCase();
  if (TYPE_LABEL[key]) return TYPE_LABEL[key];
  return String(t || 'Item').replace(/_/g, ' ');
}

const knownPrice = (o) => Math.max(Number(o?.basePrice) || 0, Number(priceSeen[o?.offerId]) || 0);
const priceUnknown = (it) => !it.viaBundle && !(Number(it.basePrice) > 0);

const vb = (n) => `${(Number(n) || 0).toLocaleString('en-US')} VB`;

// Items unlocked by a bundle are already paid for by the bundle's price,
// so they count as claimed but not toward V-Bucks saved.
const savedValue = (it) => (it.viaBundle ? 0 : Number(it.basePrice) || 0);

function updateKpis(items) {
  const total = items.length;
  const saved = items.reduce((acc, it) => acc + savedValue(it), 0);
  const bundles = items.filter((it) => it.isBundle).length;
  const singles = total - bundles;

  kpiTotal.textContent = total.toLocaleString('en-US');
  kpiSaved.textContent = saved.toLocaleString('en-US');
  kpiBundles.textContent = bundles.toLocaleString('en-US');
  kpiSingles.textContent = singles.toLocaleString('en-US');
}

function getFilteredItems() {
  const q = searchInput.value.trim().toLowerCase();
  const filter = filterSelect.value;
  const sort = sortSelect.value;

  const filtered = allItems.filter((it) => {
    const src = it.source || 'claimed';
    if (filter === 'bundle' && !it.isBundle) return false;
    if (filter === 'single' && it.isBundle) return false;
    if (filter === 'via-bundle' && !it.viaBundle) return false;
    if (filter.startsWith('src-') && src !== filter.slice(4)) return false;
    if (filter === 'price-unknown' && !priceUnknown(it)) return false;
    if (q) {
      const hay = `${it.title} ${it.type}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (sort === 'value') {
    filtered.sort((a, b) => (b.basePrice || 0) - (a.basePrice || 0));
  } else if (sort === 'az') {
    filtered.sort((a, b) => String(a.title).localeCompare(String(b.title)));
  } else {
    filtered.sort((a, b) => new Date(b.claimedAt) - new Date(a.claimedAt));
  }

  return filtered;
}

function isExpiredSignedUrl(url) {
  if (!url || !url.includes('X-Amz-Date=')) return false;
  try {
    const u = new URL(url);
    const amzDate = u.searchParams.get('X-Amz-Date'); // YYYYMMDDTHHMMSSZ
    const expires = Number(u.searchParams.get('X-Amz-Expires')) || 0;
    if (!amzDate || !expires) return false;
    const m = amzDate.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
    if (!m) return false;
    const issuedMs = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
    return Date.now() > issuedMs + expires * 1000;
  } catch {
    return false;
  }
}

const getCardImg = (it) => {
  if (imageCache[it.offerId]) return imageCache[it.offerId];
  if (it.image && !isExpiredSignedUrl(it.image)) return it.image;
  return '';
};
const getViewerImg = (it) => {
  if (it.imageFull && !isExpiredSignedUrl(it.imageFull)) return it.imageFull;
  if (it.image && !isExpiredSignedUrl(it.image)) return it.image;
  return imageCache[it.offerId] || '';
};

function renderGrid() {
  const items = getFilteredItems();
  itemsGrid.innerHTML = '';

  if (items.length === 0) {
    emptyState.hidden = false;
    return;
  }

  emptyState.hidden = true;
  const frag = document.createDocumentFragment();

  for (const it of items) {
    const card = document.createElement('article');
    card.className = 'item-card';

    const imgSrc = getCardImg(it);
    const media = imgSrc
      ? `<img src="${esc(imgSrc)}" alt="${esc(it.title)}" loading="lazy" />`
      : `<span class="item-card__placeholder">${esc(prettyType(it.type))}</span>`;

    const savedTag = it.viaBundle
      ? `<span class="tag">In bundle</span>`
      : it.basePrice > 0
        ? `<button type="button" class="tag tag--lime price-edit" title="Click to change the V-Bucks value">Saved ${esc(it.basePrice)} VB${it.priceEdited ? ' ✎' : ''}</button>`
        : `<button type="button" class="tag tag--warn price-edit" title="Epic didn't report a price. Click to enter it">Price unknown · set</button>`;

    const originTag = it.viaBundle
      ? `<span class="tag tag--sky">Via Bundle</span>`
      : it.isBundle
        ? `<span class="tag tag--sky">Bundle</span>`
        : `<span class="tag">${esc(prettyType(it.type || 'Cosmetic'))}</span>`;

    const srcLabel = SOURCE_LABEL[it.source];
    const sourceTag = srcLabel ? `<span class="tag tag--pink">${srcLabel}</span>` : '';

    card.innerHTML = `
      <button type="button" class="btn btn--mini btn--pink item-card__remove" title="Remove from Vault">Remove</button>
      <div class="item-card__media">${media}</div>
      <div class="item-card__body">
        <h3 class="item-card__title">${esc(it.title)}</h3>
        <div class="item-card__meta">
          ${originTag}
          ${savedTag}
          ${sourceTag}
        </div>
        <div class="item-card__date">Claimed ${esc(formatDate(it.claimedAt))}</div>
      </div>
    `;
    card.querySelector('.item-card__remove').addEventListener('click', () => removeItems([it.offerId]));
    card.querySelector('.price-edit')?.addEventListener('click', () => editPrice(it));
    const mediaEl = card.querySelector('.item-card__media');
    mediaEl.title = 'Click to view fullscreen';
    mediaEl.addEventListener('click', () => openViewer(it.offerId));
    const imgEl = mediaEl.querySelector('img');
    if (imgEl) {
      imgEl.addEventListener('error', () => handleBrokenImage(it, imgEl, mediaEl), { once: true });
    }
    frag.appendChild(card);
  }

  itemsGrid.appendChild(frag);
}

function downloadFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildStandaloneHtml(items) {
  const totalSaved = items.reduce((acc, it) => acc + savedValue(it), 0);
  const data = items.map((it) => ({
    title: it.title,
    img: imageCache[it.offerId] || it.imageFull || it.image || '',
    type: it.isBundle ? 'Bundle' : prettyType(it.type),
    saved: it.viaBundle ? 'Included in a bundle' : `Saved ${savedValue(it).toLocaleString('en-US')} V-Bucks`,
    date: formatDate(it.claimedAt)
  }));
  const cardsHtml = items
    .map((it, i) => {
      const cardSrc = getCardImg(it);
      return `
      <article class="card" data-i="${i}" tabindex="0">
        <div class="media">${cardSrc ? `<img src="${esc(cardSrc)}" alt="${esc(it.title)}" loading="lazy" />` : ''}</div>
        <div class="body">
          <h3>${esc(it.title)}</h3>
          <p class="meta">${esc(data[i].type)} &bull; ${esc(data[i].saved)}</p>
          <p class="date">${esc(data[i].date)}</p>
        </div>
      </article>`;
    })
    .join('\n');
  // JSON inside <script>: escape "<" so a title can never close the tag
  const json = JSON.stringify(data).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Pirate Vault — Claimed Items (${items.length})</title>
  <style>
    body{margin:0;padding:24px;background:#0d1426;color:#f4f7ff;font-family:system-ui,-apple-system,sans-serif}
    header{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;padding-bottom:16px;border-bottom:2px solid #00d4ff;margin-bottom:20px}
    .pill{background:#ffe100;color:#0b1224;border:2px solid #03060d;padding:6px 12px;font-weight:700;box-shadow:3px 3px 0 #03060d}
    .hint{margin:0 0 16px;color:#8ea4d2;font-size:13px}
    .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:14px}
    .card{background:#16213e;border:2px solid #f4f7ff;border-radius:4px;box-shadow:4px 4px 0 #03060d;overflow:hidden;cursor:zoom-in}
    .card:focus-visible{outline:3px solid #00d4ff}
    .media{aspect-ratio:1/1;background:#0b1224;border-bottom:2px solid #f4f7ff;display:flex;align-items:center;justify-content:center}
    .media img{width:100%;height:100%;object-fit:contain;display:block}
    .body{padding:12px}
    h3{margin:0 0 6px;font-size:15px}
    .meta,.date{margin:0;font-size:12px;color:#8ea4d2}
    #viewer{position:fixed;inset:0;z-index:10;background:rgba(3,6,13,.94);display:none;align-items:center;justify-content:center;padding:24px 72px}
    #viewer.open{display:flex}
    #viewer figure{margin:0;display:flex;flex-direction:column;align-items:center;gap:14px;max-width:100%;max-height:100%}
    #viewer img{max-width:min(92vw,1100px);max-height:calc(100vh - 170px);object-fit:contain}
    #viewer figcaption{text-align:center}
    #viewer h2{margin:0 0 6px;font-size:22px}
    #viewer p{margin:2px 0;color:#8ea4d2;font-size:14px}
    .nav,.close{position:fixed;background:#16213e;color:#f4f7ff;border:2px solid #f4f7ff;font:700 22px system-ui;cursor:pointer;box-shadow:3px 3px 0 #03060d}
    .nav{top:50%;transform:translateY(-50%);width:48px;height:64px}
    .prev{left:12px}.next{right:12px}
    .close{top:12px;right:12px;font-size:14px;padding:8px 12px;background:#ff3b6b}
  </style>
</head>
<body>
  <header>
    <h1>PIRATE VAULT ARCHIVE</h1>
    <span class="pill">${items.length} ITEMS &bull; ${totalSaved.toLocaleString('en-US')} V-BUCKS SAVED</span>
  </header>
  <p class="hint">Click an item to view it fullscreen. Use ← → to browse and Esc to close.</p>
  <main class="grid">${cardsHtml}</main>
  <div id="viewer" role="dialog" aria-modal="true">
    <button class="nav prev" aria-label="Previous">&larr;</button>
    <figure><img alt="" /><figcaption><h2></h2><p class="m"></p><p class="d"></p><p class="c"></p></figcaption></figure>
    <button class="nav next" aria-label="Next">&rarr;</button>
    <button class="close">Close (Esc)</button>
  </div>
  <script>
    const items = ${json};
    const v = document.getElementById('viewer');
    const img = v.querySelector('img');
    let i = 0;
    function show() {
      const it = items[i];
      img.style.display = it.img ? '' : 'none';
      img.src = it.img; img.alt = it.title;
      v.querySelector('h2').textContent = it.title;
      v.querySelector('.m').textContent = it.type + ' • ' + it.saved;
      v.querySelector('.d').textContent = it.date;
      v.querySelector('.c').textContent = (i + 1) + ' / ' + items.length;
    }
    function open(n) { i = n; show(); v.classList.add('open'); document.body.style.overflow = 'hidden'; }
    function close() { v.classList.remove('open'); img.src = ''; document.body.style.overflow = ''; }
    function step(d) { i = (i + d + items.length) % items.length; show(); }
    document.querySelectorAll('.card').forEach((c) => {
      c.addEventListener('click', () => open(Number(c.dataset.i)));
      c.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(Number(c.dataset.i)); });
    });
    v.querySelector('.prev').addEventListener('click', (e) => { e.stopPropagation(); step(-1); });
    v.querySelector('.next').addEventListener('click', (e) => { e.stopPropagation(); step(1); });
    v.querySelector('.close').addEventListener('click', close);
    v.addEventListener('click', (e) => { if (e.target === v) close(); });
    document.addEventListener('keydown', (e) => {
      if (!v.classList.contains('open')) return;
      if (e.key === 'Escape') close(); else if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'ArrowRight') step(1);
    });
  </script>
</body>
</html>`;
}

async function readHistory() {
  const data = await chrome.storage.local.get([HISTORY_KEY]);
  return Array.isArray(data[HISTORY_KEY]) ? data[HISTORY_KEY] : [];
}

async function loadHistory() {
  const data = await chrome.storage.local.get([HISTORY_KEY, SNAPSHOT_KEY, SEEN_KEY, IMAGE_CACHE_KEY]);
  allItems = Array.isArray(data[HISTORY_KEY]) ? data[HISTORY_KEY] : [];
  snapshot = data[SNAPSHOT_KEY] || null;
  priceSeen = data[SEEN_KEY] || {};
  imageCache = data[IMAGE_CACHE_KEY] && typeof data[IMAGE_CACHE_KEY] === 'object' ? data[IMAGE_CACHE_KEY] : {};
  updateKpis(allItems);
  renderGrid();
  await repairFromShop();
  autoCacheFreshImages();
}

// ===== Fullscreen viewer =====
const viewer = $('viewer');
const viewerImg = $('viewerImg');
const viewerTitle = $('viewerTitle');
const viewerMeta = $('viewerMeta');
const viewerCount = $('viewerCount');
let viewerList = [];
let viewerIndex = 0;

function showViewerItem() {
  const it = viewerList[viewerIndex];
  if (!it) return closeViewer();
  const src = getViewerImg(it);
  viewerImg.hidden = !src;
  viewerImg.onerror = () => {
    const fallback = imageCache[it.offerId];
    if (fallback && viewerImg.src !== fallback) {
      viewerImg.src = fallback;
    } else {
      viewerImg.hidden = true;
    }
  };
  viewerImg.src = src || '';
  viewerImg.alt = it.title;
  viewerTitle.textContent = it.title;
  const saved = it.viaBundle ? 'Included in a bundle' : it.basePrice > 0 ? `Saved ${vb(it.basePrice)}` : 'Price unknown';
  viewerMeta.innerHTML = `
    <span class="tag ${it.isBundle ? 'tag--sky' : ''}">${it.isBundle ? 'Bundle' : esc(prettyType(it.type))}</span>
    <span class="tag tag--lime">${esc(saved)}</span>
    <span class="viewer__date">Claimed ${esc(formatDate(it.claimedAt))}</span>`;
  viewerCount.textContent = `${viewerIndex + 1} / ${viewerList.length}  ·  ← → to browse, Esc to close`;
}

function openViewer(offerId) {
  viewerList = getFilteredItems(); // browse in the order the grid shows
  viewerIndex = Math.max(0, viewerList.findIndex((it) => it.offerId === offerId));
  viewer.hidden = false;
  document.body.style.overflow = 'hidden';
  showViewerItem();
}

function closeViewer() {
  viewer.hidden = true;
  viewerImg.src = '';
  document.body.style.overflow = '';
}

function stepViewer(delta) {
  if (!viewerList.length) return;
  viewerIndex = (viewerIndex + delta + viewerList.length) % viewerList.length;
  showViewerItem();
}

$('viewerPrev').addEventListener('click', (ev) => { ev.stopPropagation(); stepViewer(-1); });
$('viewerNext').addEventListener('click', (ev) => { ev.stopPropagation(); stepViewer(1); });
$('viewerClose').addEventListener('click', closeViewer);
viewer.addEventListener('click', (ev) => {
  if (ev.target === viewer) closeViewer();
});
document.addEventListener('keydown', (ev) => {
  if (viewer.hidden) return;
  if (ev.key === 'Escape') closeViewer();
  else if (ev.key === 'ArrowLeft') stepViewer(-1);
  else if (ev.key === 'ArrowRight') stepViewer(1);
});

// ===== Price editing =====
async function editPrice(it) {
  const current = Number(it.basePrice) || '';
  const input = prompt(`V-Bucks value for "${it.title}"\n(what it would have cost; leave blank to cancel)`, String(current));
  if (input === null || input.trim() === '') return;
  const value = Math.round(Number(input.replace(/[^\d.]/g, '')));
  if (!Number.isFinite(value) || value < 0) return alert('Enter a number of V-Bucks, like 1500.');
  const history = await readHistory();
  const entry = history.find((h) => h.offerId === it.offerId);
  if (!entry) return;
  entry.basePrice = value;
  entry.priceEdited = true;
  await chrome.storage.local.set({ [HISTORY_KEY]: history });
}

// ===== Fill in missing details from shop data =====
// Older entries can have an ID instead of a name, no image, a generic type, or
// a 0 price (owned dynamic bundles). Patch those from the latest shop read and
// the remembered prices. Never touches a price you set by hand.
let repairing = false;
async function repairFromShop() {
  if (repairing) return;
  repairing = true;
  try {
    const byId = new Map((snapshot?.offers || []).map((o) => [o.offerId, o]));
    const history = await readHistory();
    let changed = 0;
    for (const it of history) {
      const o = byId.get(it.offerId);
      let touched = false;
      if (o) {
        if ((!it.title || it.title === it.offerId) && o.title && o.title !== o.offerId) {
          it.title = o.title;
          touched = true;
        }
        if (!it.image && o.image) {
          it.image = o.image;
          touched = true;
        }
        if (!it.imageFull && o.imageFull && o.imageFull !== it.image) {
          it.imageFull = o.imageFull;
          touched = true;
        }
        if ((!it.type || it.type === 'Cosmetic') && o.type && o.type !== 'Cosmetic') {
          it.type = o.type;
          touched = true;
        }
      }
      if (priceUnknown(it) && !it.priceEdited) {
        const p = knownPrice(o || { offerId: it.offerId });
        if (p > 0) {
          it.basePrice = p;
          touched = true;
        }
      }
      if (touched) changed++;
    }
    if (changed) await chrome.storage.local.set({ [HISTORY_KEY]: history });
  } finally {
    repairing = false;
  }
}

// ===== Remove + undo =====
async function removeItems(offerIds) {
  const ids = new Set(offerIds);
  const history = await readHistory();
  const removed = history.filter((it) => ids.has(it.offerId));
  if (!removed.length) return;
  await chrome.storage.local.set({ [HISTORY_KEY]: history.filter((it) => !ids.has(it.offerId)) });
  showUndo(`Removed ${removed.length === 1 ? `"${removed[0].title}"` : `${removed.length} items`}`, {
    restore: removed
  });
}

// Shows a short-lived bar; Undo puts back `restore` items and takes out `removeIds`.
function showUndo(text, { restore = [], removeIds = [] }) {
  if (undoState?.timer) clearTimeout(undoState.timer);
  snackbarText.textContent = text;
  snackbar.hidden = false;
  undoState = {
    restore,
    removeIds,
    timer: setTimeout(() => {
      snackbar.hidden = true;
      undoState = null;
    }, 8000)
  };
}

undoBtn.addEventListener('click', async () => {
  if (!undoState) return;
  const { restore, removeIds, timer } = undoState;
  clearTimeout(timer);
  undoState = null;
  snackbar.hidden = true;
  const drop = new Set(removeIds);
  const history = (await readHistory()).filter((it) => !drop.has(it.offerId));
  const have = new Set(history.map((it) => it.offerId));
  await chrome.storage.local.set({ [HISTORY_KEY]: [...restore.filter((it) => !have.has(it.offerId)), ...history] });
});

// ===== "Not in Vault" panel =====
function missingOffers() {
  if (!snapshot?.offers) return [];
  const inVault = new Set(allItems.map((it) => it.offerId));
  const q = missingSearch.value.trim().toLowerCase();
  const own = missingOwned.value;
  return snapshot.offers
    .filter((o) => !inVault.has(o.offerId))
    .filter((o) => (own === 'owned' ? o.owned : own === 'unowned' ? !o.owned : true))
    .filter((o) => !q || `${o.title} ${o.type}`.toLowerCase().includes(q))
    .sort((a, b) => Number(b.isBundle) - Number(a.isBundle) || String(a.title).localeCompare(String(b.title)));
}

function updateAddButton() {
  const byId = new Map((snapshot?.offers || []).map((o) => [o.offerId, o]));
  let total = 0;
  for (const id of selected) total += knownPrice(byId.get(id));
  addSelectedBtn.disabled = selected.size === 0;
  addSelectedBtn.textContent = selected.size
    ? `Add ${selected.size} to Vault (${vb(total)})`
    : 'Add 0 to Vault';
}

function renderMissing() {
  missingList.innerHTML = '';
  if (!snapshot?.offers) {
    snapshotInfo.textContent = 'No shop data yet.';
    missingEmpty.hidden = false;
    missingEmpty.textContent =
      'Open fortnite.com/item-shop while signed in (or click Rescan shop) so the extension can read what is in the shop.';
    updateAddButton();
    return;
  }

  const inVault = new Set(allItems.map((it) => it.offerId));
  const notInVault = snapshot.offers.filter((o) => !inVault.has(o.offerId));
  const ownedMissing = notInVault.filter((o) => o.owned).length;
  snapshotInfo.textContent =
    `Shop read ${timeAgo(snapshot.at)} · ${snapshot.offers.length} V-Bucks items · ` +
    `${notInVault.length} not in Vault (${ownedMissing} owned on Epic)`;

  // Drop selections that are no longer missing (e.g. added elsewhere)
  for (const id of [...selected]) if (inVault.has(id)) selected.delete(id);

  const rows = missingOffers();
  missingEmpty.hidden = rows.length > 0;
  if (!rows.length) {
    missingEmpty.textContent =
      missingOwned.value === 'owned'
        ? 'Every item you own from the current shop is already in the Vault.'
        : 'Nothing matches.';
  }

  const frag = document.createDocumentFragment();
  for (const o of rows) {
    const li = document.createElement('li');
    li.className = `missing-row${selected.has(o.offerId) ? ' is-selected' : ''}`;
    const thumb = o.image
      ? `<img class="missing-row__thumb" src="${esc(o.image)}" alt="" loading="lazy" />`
      : `<span class="missing-row__thumb"></span>`;
    li.innerHTML = `
      <input type="checkbox" ${selected.has(o.offerId) ? 'checked' : ''} aria-label="Select ${esc(o.title)}" />
      ${thumb}
      <div>
        <div class="missing-row__title">${esc(o.title)}</div>
        <div class="missing-row__meta">
          <span class="tag ${o.isBundle ? 'tag--sky' : ''}">${o.isBundle ? 'Bundle' : esc(prettyType(o.type))}</span>
          ${o.owned ? '<span class="tag tag--gold">Owned</span>' : '<span class="tag">Not owned</span>'}
          ${knownPrice(o) ? '' : '<span class="tag tag--warn">Price unknown</span>'}
        </div>
      </div>
      <span class="missing-row__price">${knownPrice(o) ? vb(knownPrice(o)) : '? VB'}</span>
    `;
    const box = li.querySelector('input');
    const toggle = (on) => {
      if (on) selected.add(o.offerId);
      else selected.delete(o.offerId);
      box.checked = on;
      li.classList.toggle('is-selected', on);
      updateAddButton();
    };
    box.addEventListener('click', (ev) => {
      ev.stopPropagation();
      toggle(box.checked);
    });
    li.addEventListener('click', () => toggle(!selected.has(o.offerId)));
    frag.appendChild(li);
  }
  missingList.appendChild(frag);
  updateAddButton();
}

function openMissing() {
  if (!manualDate.value) manualDate.value = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD, local
  missingOverlay.hidden = false;
  renderMissing();
  missingSearch.focus();
}

function closeMissing() {
  missingOverlay.hidden = true;
}

missingBtn.addEventListener('click', openMissing);
missingCloseBtn.addEventListener('click', closeMissing);
missingOverlay.addEventListener('click', (ev) => {
  if (ev.target === missingOverlay) closeMissing();
});
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && !missingOverlay.hidden) closeMissing();
});
missingSearch.addEventListener('input', renderMissing);
missingOwned.addEventListener('change', renderMissing);

selectShownBtn.addEventListener('click', () => {
  for (const o of missingOffers()) selected.add(o.offerId);
  renderMissing();
});
selectNoneBtn.addEventListener('click', () => {
  selected.clear();
  renderMissing();
});

addSelectedBtn.addEventListener('click', async () => {
  if (!selected.size || !snapshot?.offers) return;
  const byId = new Map(snapshot.offers.map((o) => [o.offerId, o]));
  // Noon local time on the chosen day, so the date doesn't shift across time zones
  const day = manualDate.value ? new Date(`${manualDate.value}T12:00:00`) : new Date();
  const claimedAt = (isNaN(day) ? new Date() : day).toISOString();

  const history = await readHistory();
  const have = new Set(history.map((it) => it.offerId));
  const added = [];
  for (const id of selected) {
    const o = byId.get(id);
    if (!o || have.has(id)) continue;
    added.push({
      offerId: o.offerId,
      title: o.title || o.offerId,
      type: o.type || 'Item',
      isBundle: Boolean(o.isBundle),
      viaBundle: false,
      basePrice: knownPrice(o),
      image: o.image || '',
      imageFull: o.imageFull || '',
      claimedAt,
      source: 'manual'
    });
  }
  selected.clear();
  if (!added.length) return renderMissing();
  await chrome.storage.local.set({ [HISTORY_KEY]: [...added, ...history] });
  showUndo(`Added ${added.length} item${added.length === 1 ? '' : 's'} to the Vault`, {
    removeIds: added.map((it) => it.offerId)
  });
});

rescanBtn.addEventListener('click', async () => {
  rescanBtn.disabled = true;
  rescanBtn.textContent = 'Rescanning…';
  try {
    const tabs = await chrome.tabs.query({ url: 'https://www.fortnite.com/*' });
    const shopTab = tabs.find((t) => {
      try {
        return new URL(t.url).pathname.replace(/\/$/, '') === '/item-shop';
      } catch {
        return false;
      }
    });
    if (shopTab) {
      await chrome.tabs.sendMessage(shopTab.id, { type: 'pt:refresh' });
      snapshotInfo.textContent = 'Reading the shop from your fortnite.com tab…';
    } else {
      await chrome.tabs.create({ url: SHOP_URL, active: false });
      snapshotInfo.textContent = 'Opened fortnite.com/item-shop in a new tab. The list updates once it loads.';
    }
  } catch (err) {
    snapshotInfo.textContent = `Couldn't reach the shop tab: ${err.message}. Reload fortnite.com/item-shop and try again.`;
  } finally {
    setTimeout(() => {
      rescanBtn.disabled = false;
      rescanBtn.textContent = 'Rescan shop';
    }, 3000);
  }
});

// ===== Live updates =====
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes[HISTORY_KEY]) {
    allItems = Array.isArray(changes[HISTORY_KEY].newValue) ? changes[HISTORY_KEY].newValue : [];
    updateKpis(allItems);
    renderGrid();
  }
  if (changes[SNAPSHOT_KEY]) snapshot = changes[SNAPSHOT_KEY].newValue || null;
  if (changes[SEEN_KEY]) priceSeen = changes[SEEN_KEY].newValue || {};
  if (changes[SNAPSHOT_KEY] || changes[SEEN_KEY]) repairFromShop();
  if ((changes[HISTORY_KEY] || changes[SNAPSHOT_KEY]) && !missingOverlay.hidden) renderMissing();
});

searchInput.addEventListener('input', renderGrid);
filterSelect.addEventListener('change', renderGrid);
sortSelect.addEventListener('change', renderGrid);

// ===== Image repair (fortnite-api.com) + offline WebP cache =====
async function lookupFortniteApiImage(title) {
  const raw = String(title || '').trim();
  if (!raw || raw.startsWith('v2:/')) return null;
  const cleanName = raw.includes(' - ') ? raw.split(' - ')[0].trim() : raw;
  const queries = [
    `https://fortnite-api.com/v2/cosmetics/br/search?name=${encodeURIComponent(cleanName)}&matchMethod=full`,
    `https://fortnite-api.com/v2/cosmetics/br/search?name=${encodeURIComponent(cleanName)}&matchMethod=contains`
  ];
  for (const url of queries) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!r.ok) continue;
      const json = await r.json();
      const imgs = json?.data?.images;
      if (!imgs) continue;
      const image = imgs.smallIcon || imgs.icon || imgs.featured || '';
      const imageFull = imgs.featured || imgs.icon || imgs.smallIcon || '';
      if (image) return { image, imageFull };
    } catch {
      // Ignore network/timeout errors
    }
  }
  return null;
}

async function urlToWebpDataUrl(url, maxSize = 180, quality = 0.78) {
  if (!url) return '';
  if (url.startsWith('data:image/')) return url;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  const bmp = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, maxSize / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bmp, 0, 0, w, h);
    return canvas.toDataURL('image/webp', quality);
  } finally {
    bmp.close();
  }
}

async function handleBrokenImage(item, imgEl, mediaEl) {
  if (apiAttempted.has(item.offerId)) {
    mediaEl.innerHTML = `<span class="item-card__placeholder">${esc(prettyType(item.type))}</span>`;
    return;
  }
  apiAttempted.add(item.offerId);
  const found = await lookupFortniteApiImage(item.title);
  if (!found) {
    mediaEl.innerHTML = `<span class="item-card__placeholder">${esc(prettyType(item.type))}</span>`;
    return;
  }
  imgEl.src = found.image;
  const history = await readHistory();
  const target = history.find((x) => x.offerId === item.offerId);
  if (target) {
    target.image = found.image;
    if (found.imageFull) target.imageFull = found.imageFull;
    await chrome.storage.local.set({ [HISTORY_KEY]: history });
  }
}

let cachingImages = false;
async function autoCacheFreshImages() {
  if (cachingImages) return;
  const pending = allItems.filter(
    (it) => !imageCache[it.offerId] && it.image && !isExpiredSignedUrl(it.image)
  );
  if (!pending.length) return;
  cachingImages = true;
  try {
    const nextCache = { ...imageCache };
    let added = 0;
    let idx = 0;
    const worker = async () => {
      while (idx < pending.length) {
        const it = pending[idx++];
        try {
          const dataUrl = await urlToWebpDataUrl(it.image);
          if (dataUrl) {
            nextCache[it.offerId] = dataUrl;
            added++;
          }
        } catch {
          // Ignore individual fetch/decode failures
        }
      }
    };
    await Promise.all(Array.from({ length: 3 }, worker));
    if (added > 0) {
      await chrome.storage.local.set({ [IMAGE_CACHE_KEY]: nextCache });
      imageCache = nextCache;
    }
  } catch {
    // Ignore storage quota errors during background caching
  } finally {
    cachingImages = false;
  }
}

cacheImagesBtn?.addEventListener('click', async () => {
  if (cachingImages || !allItems.length) return;
  cachingImages = true;
  const origLabel = cacheImagesBtn.textContent;
  cacheImagesBtn.disabled = true;

  let cachedCount = 0;
  let repairedCount = 0;
  let failedCount = 0;
  let quotaHit = false;

  try {
    const history = await readHistory();
    const nextCache = { ...imageCache };
    let historyChanged = false;
    let idx = 0;

    const worker = async () => {
      while (idx < history.length && !quotaHit) {
        const it = history[idx++];
        const done = idx;
        if (done % 5 === 0 || done === history.length) {
          cacheImagesBtn.textContent = `Caching ${done}/${history.length}...`;
        }

        if (nextCache[it.offerId]) continue;

        let dataUrl = '';
        if (it.image && !isExpiredSignedUrl(it.image)) {
          try {
            dataUrl = await urlToWebpDataUrl(it.image);
          } catch {
            // Fall back to fortnite-api.com below
          }
        }

        if (!dataUrl) {
          const found = await lookupFortniteApiImage(it.title);
          if (found) {
            it.image = found.image;
            if (found.imageFull) it.imageFull = found.imageFull;
            historyChanged = true;
            repairedCount++;
            try {
              dataUrl = await urlToWebpDataUrl(found.image);
            } catch {
              // Ignore conversion failure
            }
          }
        }

        if (dataUrl) {
          nextCache[it.offerId] = dataUrl;
          cachedCount++;
        } else {
          failedCount++;
        }
      }
    };

    await Promise.all(Array.from({ length: 4 }, worker));

    if (historyChanged) {
      await chrome.storage.local.set({ [HISTORY_KEY]: history });
    }
    try {
      await chrome.storage.local.set({ [IMAGE_CACHE_KEY]: nextCache });
      imageCache = nextCache;
    } catch {
      quotaHit = true;
    }

    renderGrid();
    alert(
      quotaHit
        ? `Storage quota reached while caching images. ${repairedCount} missing URLs repaired.`
        : `Offline image cache complete:\n• ${cachedCount} new thumbnails cached offline\n• ${repairedCount} missing URLs filled via fortnite-api.com\n• ${failedCount} unavailable (e.g., store-only bundles)`
    );
  } finally {
    cacheImagesBtn.textContent = origLabel;
    cacheImagesBtn.disabled = false;
    cachingImages = false;
  }
});

// ===== Export / import =====
exportJsonBtn.addEventListener('click', () => {
  downloadFile(
    `pirate-vault-${new Date().toISOString().slice(0, 10)}.json`,
    JSON.stringify(allItems, null, 2),
    'application/json'
  );
});

importJsonBtn.addEventListener('click', () => {
  importFileInput.click();
});

importFileInput.addEventListener('change', async (ev) => {
  const file = ev.target.files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    // Accept a plain Vault export (array) or an object wrapping one
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : null;
    if (!list) throw new Error('Expected a Pirate Vault JSON export (a list of items)');
    const existing = await readHistory();
    const byId = new Map(existing.map((it) => [it.offerId, it]));
    let added = 0;
    let skipped = 0;
    let invalid = 0;
    for (const item of list) {
      if (!item || typeof item.offerId !== 'string') {
        invalid++;
        continue;
      }
      if (byId.has(item.offerId)) {
        skipped++;
        continue;
      }
      byId.set(item.offerId, {
        offerId: item.offerId,
        title: String(item.title || item.offerId),
        type: String(item.type || 'Item'),
        isBundle: Boolean(item.isBundle),
        viaBundle: Boolean(item.viaBundle),
        basePrice: Number(item.basePrice) || 0,
        image: typeof item.image === 'string' ? item.image : '',
        imageFull: typeof item.imageFull === 'string' ? item.imageFull : '',
        claimedAt: item.claimedAt || new Date().toISOString(),
        source: ['claimed', 'manual', 'sync'].includes(item.source) ? item.source : 'claimed',
        ...(item.priceEdited ? { priceEdited: true } : {})
      });
      added++;
    }
    await chrome.storage.local.set({ [HISTORY_KEY]: [...byId.values()] });
    alert(
      `Imported ${added} new item${added === 1 ? '' : 's'} into Pirate Vault.` +
        (skipped ? `\n${skipped} already in the Vault (kept as is).` : '') +
        (invalid ? `\n${invalid} ${invalid === 1 ? "entry wasn't a valid item" : "entries weren't valid items"} and ${invalid === 1 ? 'was' : 'were'} ignored.` : '')
    );
  } catch (err) {
    alert(`Import failed: ${err.message}`);
  } finally {
    importFileInput.value = '';
  }
});

exportHtmlBtn.addEventListener('click', () => {
  downloadFile(
    `pirate-vault-${new Date().toISOString().slice(0, 10)}.html`,
    buildStandaloneHtml(allItems),
    'text/html'
  );
});

clearBtn.addEventListener('click', async () => {
  if (!allItems.length) return;
  if (!confirm(`Clear all ${allItems.length} saved items from Pirate Vault?`)) return;
  await chrome.storage.local.set({ [HISTORY_KEY]: [], [IMAGE_CACHE_KEY]: {} });
  imageCache = {};
});

loadHistory();
