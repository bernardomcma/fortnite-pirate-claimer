const HISTORY_KEY = 'ptHistory';

const kpiTotal = document.getElementById('kpiTotal');
const kpiSaved = document.getElementById('kpiSaved');
const kpiBundles = document.getElementById('kpiBundles');
const kpiSingles = document.getElementById('kpiSingles');
const searchInput = document.getElementById('searchInput');
const filterSelect = document.getElementById('filterSelect');
const sortSelect = document.getElementById('sortSelect');
const itemsGrid = document.getElementById('itemsGrid');
const emptyState = document.getElementById('emptyState');
const exportHtmlBtn = document.getElementById('exportHtmlBtn');
const exportJsonBtn = document.getElementById('exportJsonBtn');
const importJsonBtn = document.getElementById('importJsonBtn');
const importFileInput = document.getElementById('importFileInput');
const clearBtn = document.getElementById('clearBtn');

let allItems = [];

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

function updateKpis(items) {
  const total = items.length;
  const saved = items.reduce((acc, it) => acc + (Number(it.basePrice) || 0), 0);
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
    if (filter === 'bundle' && !it.isBundle) return false;
    if (filter === 'single' && it.isBundle) return false;
    if (filter === 'via-bundle' && !it.viaBundle) return false;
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

    const media = it.image
      ? `<img src="${esc(it.image)}" alt="${esc(it.title)}" loading="lazy" />`
      : `<span class="item-card__placeholder">${esc(it.type || 'Item')}</span>`;

    const savedTag = it.basePrice > 0
      ? `<span class="tag tag--lime">Saved ${it.basePrice} VB</span>`
      : `<span class="tag tag--lime">0 VB</span>`;

    const originTag = it.viaBundle
      ? `<span class="tag tag--sky">Via Bundle</span>`
      : it.isBundle
        ? `<span class="tag tag--sky">Bundle</span>`
        : `<span class="tag">${esc(it.type || 'Cosmetic')}</span>`;

    card.innerHTML = `
      <div class="item-card__media">${media}</div>
      <div class="item-card__body">
        <h3 class="item-card__title">${esc(it.title)}</h3>
        <div class="item-card__meta">
          ${originTag}
          ${savedTag}
        </div>
        <div class="item-card__date">Claimed ${esc(formatDate(it.claimedAt))}</div>
      </div>
    `;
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
  const totalSaved = items.reduce((acc, it) => acc + (Number(it.basePrice) || 0), 0);
  const cardsHtml = items
    .map(
      (it) => `
      <article class="card">
        ${it.image ? `<img src="${esc(it.image)}" alt="${esc(it.title)}" />` : ''}
        <div class="body">
          <h3>${esc(it.title)}</h3>
          <p class="meta">${esc(it.type)} &bull; Saved ${Number(it.basePrice) || 0} V-Bucks</p>
          <p class="date">${esc(formatDate(it.claimedAt))}</p>
        </div>
      </article>`
    )
    .join('\n');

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
    .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:14px}
    .card{background:#16213e;border:2px solid #f4f7ff;border-radius:4px;box-shadow:4px 4px 0 #03060d;overflow:hidden}
    .card img{width:100%;height:150px;object-fit:cover;border-bottom:2px solid #f4f7ff;display:block}
    .body{padding:12px}
    h3{margin:0 0 6px;font-size:15px}
    .meta,.date{margin:0;font-size:12px;color:#8ea4d2}
  </style>
</head>
<body>
  <header>
    <h1>PIRATE VAULT ARCHIVE</h1>
    <span class="pill">${items.length} ITEMS &bull; ${totalSaved.toLocaleString('en-US')} V-BUCKS SAVED</span>
  </header>
  <main class="grid">${cardsHtml}</main>
</body>
</html>`;
}

async function loadHistory() {
  const data = await chrome.storage.local.get([HISTORY_KEY]);
  allItems = Array.isArray(data[HISTORY_KEY]) ? data[HISTORY_KEY] : [];
  updateKpis(allItems);
  renderGrid();
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[HISTORY_KEY]) {
    allItems = Array.isArray(changes[HISTORY_KEY].newValue) ? changes[HISTORY_KEY].newValue : [];
    updateKpis(allItems);
    renderGrid();
  }
});

searchInput.addEventListener('input', renderGrid);
filterSelect.addEventListener('change', renderGrid);
sortSelect.addEventListener('change', renderGrid);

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
    if (!Array.isArray(parsed)) throw new Error('Invalid JSON format');
    const data = await chrome.storage.local.get([HISTORY_KEY]);
    const existing = Array.isArray(data[HISTORY_KEY]) ? data[HISTORY_KEY] : [];
    const byId = new Map(existing.map((it) => [it.offerId, it]));
    let added = 0;
    for (const item of parsed) {
      if (item && typeof item.offerId === 'string' && !byId.has(item.offerId)) {
        byId.set(item.offerId, item);
        added++;
      }
    }
    await chrome.storage.local.set({ [HISTORY_KEY]: [...byId.values()] });
    alert(`Imported ${added} new items into Pirate Vault.`);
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
  await chrome.storage.local.set({ [HISTORY_KEY]: [] });
});

loadHistory();
