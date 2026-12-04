const dryRunEl = document.getElementById('dryRun');
const concurrencyEl = document.getElementById('concurrency');
const startBtn = document.getElementById('startBtn');
const stopBtn = document.getElementById('stopBtn');
const refreshBtn = document.getElementById('refreshBtn');
const statFree = document.getElementById('statFree');
const statClaimed = document.getElementById('statClaimed');
const statSkipped = document.getElementById('statSkipped');
const statusMsg = document.getElementById('statusMsg');
const stateDot = document.getElementById('stateDot');
const stateLabel = document.getElementById('stateLabel');
const logBox = document.getElementById('logBox');

let pollTimer = null;

function isFortniteUrl(url = '') {
  return url.startsWith('https://www.fortnite.com/item-shop');
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function updateStartLabel() {
  startBtn.textContent = dryRunEl.checked ? 'Simular Coleta' : 'Resgatar Tudo';
}

function renderStatus(data) {
  if (!data) return;

  statFree.textContent = data.free == null ? '--' : String(data.free);
  statClaimed.textContent = String(data.claimed ?? 0);
  statSkipped.textContent = String(data.skipped ?? 0);

  startBtn.disabled = Boolean(data.running);
  stopBtn.disabled = !data.running;

  if (data.running) {
    stateDot.dataset.state = 'running';
    stateLabel.textContent = 'Rodando';
  } else if (!data.loggedIn) {
    stateDot.dataset.state = 'warn';
    stateLabel.textContent = 'Deslogado';
  } else {
    stateDot.dataset.state = 'ready';
    stateLabel.textContent = 'Pronto';
  }

  if (data.statusText) {
    statusMsg.textContent = data.statusText;
  }

  if (Array.isArray(data.logs)) {
    logBox.innerHTML = '';
    for (const item of data.logs) {
      const div = document.createElement('div');
      div.className = `log-entry ${item.kind || 'info'}`;
      div.textContent = item.entry;
      logBox.appendChild(div);
    }
    logBox.scrollTop = logBox.scrollHeight;
  }
}

async function loadSettings() {
  const saved = await chrome.storage.local.get(['ptDryRun', 'ptConcurrency']);
  if (typeof saved.ptDryRun === 'boolean') dryRunEl.checked = saved.ptDryRun;
  if (typeof saved.ptConcurrency === 'number') concurrencyEl.value = saved.ptConcurrency;
  updateStartLabel();
}

async function saveSettings() {
  const concurrency = Math.min(5, Math.max(1, Number(concurrencyEl.value) || 3));
  concurrencyEl.value = concurrency;
  await chrome.storage.local.set({
    ptDryRun: dryRunEl.checked,
    ptConcurrency: concurrency
  });
  updateStartLabel();
}

async function pollTab() {
  const tab = await getActiveTab();
  if (!tab || !isFortniteUrl(tab.url)) {
    stateDot.dataset.state = 'warn';
    stateLabel.textContent = 'Fora da Loja';
    statusMsg.textContent = 'Abra https://www.fortnite.com/item-shop para usar.';
    startBtn.disabled = true;
    stopBtn.disabled = true;
    refreshBtn.disabled = true;
    return;
  }

  refreshBtn.disabled = false;
  try {
    const res = await chrome.tabs.sendMessage(tab.id, { type: 'pt:status' });
    if (res?.ok) renderStatus(res);
  } catch {
    stateDot.dataset.state = 'warn';
    stateLabel.textContent = 'Recarregar';
    statusMsg.textContent = 'Recarregue a aba da Loja do Fortnite.';
  }
}

dryRunEl.addEventListener('change', saveSettings);
concurrencyEl.addEventListener('change', saveSettings);

refreshBtn.addEventListener('click', async () => {
  const tab = await getActiveTab();
  if (!tab) return;
  await chrome.tabs.sendMessage(tab.id, { type: 'pt:refresh' }).catch(() => {});
  setTimeout(pollTab, 400);
});

startBtn.addEventListener('click', async () => {
  await saveSettings();
  const tab = await getActiveTab();
  if (!tab || !isFortniteUrl(tab.url)) return;
  await chrome.tabs.sendMessage(tab.id, {
    type: 'pt:claim',
    dryRun: dryRunEl.checked
  }).catch(() => {});
  pollTab();
});

stopBtn.addEventListener('click', async () => {
  const tab = await getActiveTab();
  if (!tab) return;
  await chrome.tabs.sendMessage(tab.id, { type: 'pt:stop' }).catch(() => {});
  pollTab();
});

loadSettings().then(() => {
  pollTab();
  pollTimer = setInterval(pollTab, 700);
});

window.addEventListener('unload', () => {
  if (pollTimer) clearInterval(pollTimer);
});
