# Changelog

## v2.5.0 — Fullscreen item viewer

- **Cards show the whole item.** Vault cards and the exported HTML used to crop each image to a 150 px strip, which cut off heads and feet. Images now sit in a square frame and are scaled to fit, not cropped.
- **Fullscreen view.** Click any item in the Vault or in an exported HTML file to open it fullscreen, with its name, type, V-Bucks value and claim date. Use **← / →** (or the on-screen arrows) to browse in the order the grid shows, including your current filter and sort, and **Esc** or a click on the backdrop to close.
- **Sharper images.** New claims and shop reads also save Epic's largest image size (`imageFull`), and the fullscreen view uses it. Existing Vault entries get theirs filled in from the latest shop read, if the item is still in the shop. Otherwise the view uses the thumbnail you already have.
- **The exported HTML stands alone:** the viewer is built into the file itself, so it still works when opened from your Downloads folder.

## v2.4.2 — Vault prices for owned bundles

**The bug:** bundles added with **Not in Vault** after you'd already claimed them by hand showed **0 V-Bucks**. Fortnite prices a *dynamic* bundle by the items you don't own yet. Once you own it, the shop reports `basePrice: 0`, and that's the value the Vault copied.

### Fixes

- **Edit any price.** Click the **Saved … VB** tag on a Vault card to change the value. Items with no known price now show **Price unknown · set** instead of "0 VB", and a hand-set price is marked with ✎. The filter menu has a new **Price unknown** option.
- **Prices are remembered.** Every time the shop is read, the extension keeps the highest price each item has ever shown (`ptPriceSeen`). A bundle you claim by hand later is priced at what it cost before you owned it. Not in Vault uses this too, and shows **? VB** when no price is known.
- **More price fields are checked.** When `basePrice` is 0, the extension tries `regularPrice`, `originalPrice` and similar fields, then the sum of the bundle's item prices. Comma strings like `"1,500"` are parsed. *Unverified:* it isn't confirmed yet whether Epic's data includes these fields. Use `ptFindOffer()` (below) to check.
- **Missing details are filled in.** Entries that show an offer ID instead of a name (from before v2.3's jam track fix), have no image, or have a generic "Cosmetic" type get their name, album art and type from the latest shop read. A price you set by hand is never overwritten.
- **Readable type labels:** *MainItemType* shows as *Item*, *VehicleAndBonus* as *Vehicle + Bonus*, *backbling* as *Back Bling*, and so on.

### New console helper

`ptFindOffer('Bundle Name')` (run in DevTools on the fortnite.com shop tab) returns the raw shop data for that offer as JSON text. Use it to see which price fields Epic actually sends.

## v2.4.1 — Faster claiming, tuned from a full 168-item run

A complete run's request log (269 requests, 23 minutes) showed where the time went:

- **Waiting on dropped requests took 62% of the run** (14.3 of 23.2 minutes). Epic dropped 36% of requests and never sent a single 429.
- **Successful requests are fast:** claims took 1.2 s on average and at most 2.4 s. Nothing answered between 2.5 s and the 8 s timeout, so the extra waiting bought nothing.
- **Spacing doesn't help:** the drop rate was the same (35%) whether the previous request ended 0–1 s or 1–2 s earlier, so the 0.8 s pause between claims was wasted time.
- **Dropped requests never reach Epic:** every one of the 93 retried purchases came back "Claimed", never "Already owned".

### Changes

- **Timeouts:** 4 s for claims and 5 s for shop reads (was 8 s for both).
- **Retry delay after a dropped request:** 0.5 s (was 1.5 s).
- **Pause between claims:** 0.25 s (was 0.8 s).
- **End-of-run retry pass.** Items that get no answer after 5 tries go back in a queue. After everything else is done, the extension waits 5 s, fetches a fresh CSRF token and tries them once more. In the run above, 2 items would otherwise have been skipped.
- **Background-tab warning.** Browsers slow down timers in hidden tabs, sometimes to once a minute. That turned two 8 s timeouts into 37 s and 46 s stalls, and the log shows the tab was in the background for about 20% of the run. The log now says when this happens.

**Estimated effect:** replaying that run's exact sequence of drops and successes with the new settings gives about 11 minutes instead of 20.5, roughly 4 s per item. Concurrency 2 could halve that again, since no rate limiting has been seen. Watch the log for `429`.

**Unchanged:** an "already owned" reply after a dropped attempt still counts as *owned*, not *claimed*. In real runs those were items a bundle had just granted, so counting them as claimed would double-count V-Bucks Saved.

## v2.4.0 — Vault: "Not in Vault" list, remove/undo, accurate totals

### Why

If you claimed some items on another computer, or before installing this, the Vault never recorded them, so the totals were low. **Sync Owned** works the other way and overcounts: it adds every item you own from the current shop, including ones you bought with V-Bucks long ago.

### New: "Not in Vault" list

The Vault page has a new **Not in Vault** button. It lists items from the current Item Shop that aren't in your Vault yet.

- **Filter by ownership:** *Owned on Epic* (the default), *Not owned* or *All*. You can also search by name.
- **Pick items and add them.** Tick the items you claimed elsewhere, choose the **Claimed on** date, and click **Add N to Vault**. The button shows the V-Bucks total of your selection.
- **Undo:** right after adding, an **Undo** button appears for 8 seconds.
- **Manual tag:** added items are tagged **Manual**.
- **Where the list comes from:** the most recent time the extension read the shop, which happens whenever you open fortnite.com/item-shop, press Refresh or run a claim. **Rescan shop** re-reads it from your open shop tab, or opens one if none is open.

### New: remove items, with Undo

Every Vault card has a **Remove** button, shown when you hover over the card. Use it to take out items that Sync Owned added but that you actually bought. An **Undo** button appears for 8 seconds after each removal.

### New: source tags and filters

- **Tags:** new entries record where they came from. Items added by Sync Owned show a **Synced** tag, and items added by hand show **Manual**. Claims made by the tool have no tag.
- **Filters:** the filter menu now includes *Claimed by tool*, *Added manually* and *Sync Owned*.
- **Older entries:** items recorded before v2.4.0 have no tag, so they count as *Claimed by tool*.

### Fix: "V-Bucks Saved" no longer double counts bundles

Items unlocked by a bundle (tagged **Via Bundle**) were counted at their own full price on top of the bundle's price. They still count toward **Total Claimed**, but not toward **V-Bucks Saved**, since the bundle's price already covers them. The exported HTML total uses the same rule.

### Import / export

- **Export JSON and Import JSON already existed.** To move a Vault between computers, export on one and import on the other. Import only adds items that aren't already there, so it's safe to repeat.
- **Import now tells you what happened:** how many items were added, how many were already in the Vault, and how many entries were invalid.
- **Older files still work:** exports from earlier versions import fine, and their items count as *Claimed by tool*.

### Smaller fixes

- **Jam tracks get a thumbnail.** Their album art is a plain URL rather than an image object, and it used to be dropped.
- **Types are readable:** internal names like `sparks_song` now show as *Jam Track*.
- **Sync Owned's tooltip** now says that it adds everything you own from the current shop, and points to the Not in Vault list instead.

## v2.3.0 — Reliability fixes

Fork of [bernardomcma/fortnite-pirate-claimer](https://github.com/bernardomcma/fortnite-pirate-claimer) v2.2.0. These changes came from debugging real claim runs that kept stalling.

### What was going wrong

Request logs from several runs showed that fortnite.com was **silently dropping roughly 40% of requests**. A request either came back in under 2 seconds or never came back at all. This hit every endpoint about equally: the shop catalog, jam tracks, the CSRF token, the balance check and purchases. There were no HTTP 429 responses and no `Retry-After` headers, so it isn't rate limiting.

In v2.2.0 every `fetch` waits forever, so one dropped request froze the whole run:

- The log would sit at "Dry Run active" forever, because the shop load hung during the "View all" expansion.
- With concurrency 3, three dropped purchase requests got all three workers stuck, and the run stopped after about 12 bundles.
- **Stop** couldn't interrupt it, because the stop flag is only checked between items.

### Fixes

- **Timeouts on every request (8 s).** Normal responses take 0.4–1.6 s, so anything slower than 8 s has been dropped. (Shortened to 4–5 s in v2.4.1.)
- **Retries.** Shop, jam track, CSRF and balance reads, and purchases, are retried up to 5 times, 1.5 s apart. Retrying a purchase is safe: if Epic already granted the item, the retry comes back as "already owned".
- **Real backoff only when Epic asks for it.** On a 429 or 5xx the extension waits for `Retry-After` (capped at 120 s), or 5 s, 20 s, 45 s if there isn't one.
- **CSRF refresh.** If Epic rejects the CSRF token, a fresh one is fetched and the claim is retried once.
- **Stop works immediately.** It now cancels the request in progress instead of waiting for it.
- **0.8 s pause between real claims.**
- **Default concurrency is now 1** (was 3). One request at a time is steadier and avoids the all-workers-stuck failure.

### Jam track fixes

- **Names show up.** On `/item-shop/jam-tracks`, the offer sits inside `track.forSale`, but the title, artist, ownership and album art are on the parent `track`. Jam tracks now show as "Song - Artist" instead of a raw `v2:/…` offer ID.
- **Owned jam tracks are skipped.** Ownership is read from the parent `track`, so tracks you already own aren't requested again on every run.
- **"TBD" placeholder tracks are skipped.** Epic lists unreleased placeholder songs (for example `TBD (SID_Placeholder_688)`) that the Pirate Token doesn't make free. Epic rejected them anyway, because `expectedTotalPrice` is always `0`, and now they aren't attempted at all.

### New: request log

Every request is recorded: method, path, offer ID and title, HTTP status, duration, response size, Cloudflare `cf-ray`, any `Retry-After`, and any error. On-screen log lines, run start and end markers (with a count of dropped requests) and your V-Bucks balance at each check are recorded too. The log is useful for working out why a run stalled.

- **Export it** with the **Export log** button on the in-page HUD, or by typing `ptExportLog()` in DevTools on the fortnite.com tab. You get a `.json` file.
- **Clear it** with `ptClearLog()`.
- **Storage:** up to 3,000 entries in fortnite.com's `localStorage`, so it survives page reloads. Nothing is sent anywhere.
- **Never recorded:** cookies, CSRF tokens and response bodies.

### Optional: skip the "View all" expansion

Type `ptSkipExpand(true)` in DevTools to leave out "View all" sections such as Jam Tracks. `ptSkipExpand(false)` turns them back on.

### Tips

- **Keep the fortnite.com tab visible**, ideally in its own window that isn't minimized. Browsers slow down timers in background tabs to about once a minute, and logs from a backgrounded run showed 20 s timeouts taking 31–54 s to fire.
- **Keep one fortnite.com tab open.** Each tab runs its own copy of the claimer.
- **If a run stops early, run it again.** Owned items are skipped, so a second pass only picks up what was missed.

### Unchanged safety guarantees

- Only offers with `finalPrice === 0` in `MtxCurrency` that aren't owned are claimed.
- `expectedTotalPrice: '0'` is still hardcoded on every purchase.
- The V-Bucks balance is checked before, mid-run and after, and the run aborts if it drops.
- No external requests: everything goes to same-origin `www.fortnite.com` paths.
