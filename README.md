# Pirate Token Claim All

![Pirate Token Claim All Banner](./assets/banner.jpg)

> **Fork note:** this is a fork of [bernardomcma/fortnite-pirate-claimer](https://github.com/bernardomcma/fortnite-pirate-claimer) with reliability fixes for fortnite.com dropping requests: timeouts, retries, a working Stop, jam track fixes and an exportable request log. See [CHANGELOG.md](./CHANGELOG.md) for details.

A **100% local** Chrome & Microsoft Edge extension (Manifest V3) with a **neo-brutalist** UI to automatically claim all eligible free (`0 V-Bucks`) items in the Fortnite Item Shop (`https://www.fortnite.com/item-shop`) while your **Pirate Shop Access Token** is active.

---

## Features

- **One-Click Batch Claiming:** Reads the official Item Shop data (`/item-shop.data`), auto-expands **"View All" / "Ver Tudo"** sections (such as Jam Tracks / Music), and sends the same `POST /item-shop/purchase.data` request as Epic's own Confirm button.
- **Bundles First:** Claims bundles before individual items and refreshes the shop afterward so singles already unlocked by a bundle are skipped automatically.
- **Triple V-Bucks Safety Guard:**
  1. Only targets offers with `pricing.finalPrice === 0` and `currencyType === 'MtxCurrency'` that are not already `owned`.
  2. Hardcodes `expectedTotalPrice: '0'` on every purchase request.
  3. Checks your V-Bucks wallet balance (`/item-shop/resources/get-profile.data`) before, mid-run, and after claiming — aborts immediately if the balance ever drops.
- **Survives dropped requests:** fortnite.com sometimes never answers a request. Claims time out after 4 s and shop reads after 5 s (real replies come back in under about 2.5 s). Timed-out requests are retried, items that get no answer are tried once more at the end of the run, and the extension only backs off for longer when Epic sends a 429 or 5xx, so a run keeps going instead of freezing.
- **Vault bookkeeping:** **Not in Vault** lists current shop items that aren't recorded yet, so you can add ones you claimed on another computer, with a claim date. Each card has **Remove** with Undo, entries are tagged by source (Manual, Synced), and **V-Bucks Saved** no longer double counts items that came with a bundle.
- **Request log:** Click **Export log** on the in-page HUD (or run `ptExportLog()` in DevTools) to download a JSON log of every request, with status, timing and errors. Cookies and tokens are never recorded.
- **Dry Run Mode:** Enabled by default so you can test shop scanning and logs without sending any real `POST` requests.
- **Pirate Vault (`index.html`):** Persistently stores every claimed item in `chrome.storage.local` with thumbnails, V-Bucks saved, search/filter/sort, **Sync Owned** (to import already-owned shop items), **Import JSON**, and one-click export to **standalone HTML** or **JSON**.
- **Neo-Brutalist UI:** Warm `#f2ede1` / `#14120f` palette (automatic light/dark mode), crisp `2px` borders, solid offset shadows, flat `#ccff00` / `#ff4d8d` / `#7bb0ff` accents, and local `Space Grotesk` typography.
- **Zero Telemetry / Fully Local:** No external servers, no analytics, and no reading of `document.cookie`. The only permissions are `storage` and `https://www.fortnite.com/*`. The request log is kept in fortnite.com's `localStorage` on your machine and never leaves it.

---

## Installation (Developer Mode)

1. Clone or download this repository:
   ```bash
   git clone <this repository's URL>
   ```
2. Open `chrome://extensions` (or `edge://extensions`).
3. Enable **Developer mode** in the top-right corner.
4. Click **Load unpacked** and select the `fortnite-pirate-claimer` folder.

---

## Usage

1. Go to [fortnite.com/item-shop](https://www.fortnite.com/item-shop) and sign in to your Epic Games account.
2. Open the extension popup (or use the floating HUD in the bottom-right corner of the shop).
3. Run once with **Dry Run Mode** checked to verify detected free items.
4. Uncheck **Dry Run Mode** and click **Claim All**.

---

## Troubleshooting

- **Keep the shop tab visible.** Browsers throttle background tabs, which slows the run to a crawl. Give the shop its own window and don't minimize it.
- **Use one fortnite.com tab.** Each tab runs its own copy of the claimer.
- **Leave Concurrency at 1** (the default) unless your log shows no dropped requests.
- **If a run stops early, run it again.** Already-owned items are skipped.
- **Still stuck?** Click **Export log** and check the `status`, `ms` and `err` fields. A `TimeoutError` means Epic dropped that request, and `429` means you're being rate limited.

---

## Project Structure

```text
fortnite-pirate-claimer/
├── assets/
│   ├── banner.jpg
│   ├── theme.css
│   ├── fonts/
│   └── icons/
├── bridge.js       # Isolated-world bridge & chrome.storage.local history saver
├── content.js      # .data reader, V-Bucks guard, claim pool & on-page HUD
├── history.css     # Pirate Vault archive styles
├── history.js      # Pirate Vault KPIs, filtering & HTML/JSON export
├── index.html      # Pirate Vault (claimed items archive page)
├── overlay.css     # Neo-brutalist styles for the on-page HUD
├── popup.html      # Extension popup markup
├── popup.css       # Extension popup styles
├── popup.js        # Popup state polling and controls
├── manifest.json   # Manifest V3 configuration
└── LICENSE         # MIT License
```

---

## Disclaimer

This project is independent and not affiliated with Epic Games. Automating Item Shop actions may violate the Epic Games Terms of Service — use at your own risk and always test with **Dry Run Mode** first.
