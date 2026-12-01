# THBK Overview Dashboard

A single-page dashboard that tracks how much **THBK** is minted and burned on KUB Chain. It shows supply totals, monthly trends, whale activity and the top minting and burning wallets, and it can export the results as CSV.

**Live site:** https://jameliew.github.io/thbk-overview-dashboard/

- Token contract: `0xaf5186c1B621dfdBCD80d55bB0A83862FDf9c24A` (KUB Chain)
- Data source: [KUBScan API](https://www.kubscan.com/api), Etherscan-compatible `tokentx`
- Analysis period: 1 Aug 2025 to now

---

## Architecture

The app is a static site with no backend. A scheduled GitHub Action prepares the data, and the page reads it from the same origin.

```
            every 3 h (cron)                                 page load
 ┌──────────────────────────────┐                 ┌──────────────────────────────┐
 │ GitHub Action                │                 │ index.html (GitHub Pages)    │
 │ .github/workflows/           │                 │                              │
 │   fetch-data.yml             │                 │ loadSnapshot()               │
 │   └─ scripts/                │   commits       │   └─ GET data/thbk-mint-     │
 │      fetch-thbk-data.mjs ────┼──► data/thbk-   ─┼──►      burn.json            │
 │        │                     │   mint-burn.json│                              │
 │        ▼                     │                 │ Refresh button               │
 │   KUBScan API (server-side)  │                 │   └─ KUBScan API (live) ─────┼─► on failure,
 └──────────────────────────────┘                 │      falls back to snapshot  │   uses snapshot
                                                  └──────────────────────────────┘
```

### Why a snapshot?

The first version called KUBScan straight from the browser. On some networks those requests failed, for example with HTTP 400 or because a web filter blocked them, and the dashboard was left empty. The current design takes the network call out of the default path:

1. **The GitHub Action** fetches the data on GitHub's servers and commits it as a JSON file.
2. **The page** loads that JSON from the same origin (GitHub Pages), so a filter that blocks third-party APIs doesn't stop it.
3. **Live data is still available** through *Refresh Data*. If that call fails, the page shows the snapshot and says so in a status message.

---

## Repository layout

| Path | Purpose |
|---|---|
| `index.html` | The whole front end: HTML, CSS and JavaScript in one file. Chart.js is loaded from the jsDelivr CDN. |
| `scripts/fetch-thbk-data.mjs` | Node 18+ script with no dependencies. It fetches mint and burn transfers and writes the snapshot. |
| `.github/workflows/fetch-data.yml` | Runs the script every 3 hours (`23 */3 * * *` UTC) or on demand, and commits `data/` only when the data changed. |
| `data/thbk-mint-burn.json` | Generated snapshot. Created by the Action; don't edit it by hand. |

---

## Data pipeline

### Fetching: the script and the browser's live mode

Both paths make the same query:

```
GET https://www.kubscan.com/api
    ?module=account&action=tokentx
    &contractaddress=<THBK contract>
    &address=0x0000000000000000000000000000000000000000
    &page=N&offset=10000&sort=asc
```

- **Querying by the zero address** returns only mint and burn transfers, not every THBK transfer.
- **Paging:** 10,000 rows per page, stopping when a page comes back short. The script also stops after 50 pages.
- **Mints** are transfers *from* `0x0`. **Burns** are transfers *to* `0x0`. Rows are also filtered to `tokenSymbol === 'THBK'`.
- **Decimals** come from the first row's `tokenDecimal`, defaulting to 18.
- **Errors:** an HTTP error, or an API status other than `"1"`, raises an error. The one exception is the message "No token transfers found", which just means the last page has been passed. The script retries up to 3 times with backoff.
- **Safeguards:** the script won't overwrite the snapshot if it finds no THBK transfers. It skips the write when the data is unchanged, so the Action doesn't commit a new timestamp on its own.

### Snapshot format (`data/thbk-mint-burn.json`)

```json
{
  "generatedAt": "2026-12-01T06:23:00.000Z",
  "contract": "0xaf51…c24A",
  "source": "https://www.kubscan.com/api",
  "decimals": 18,
  "mints": [{ "hash": "...", "blockNumber": "...", "timeStamp": "...", "from": "0x0…", "to": "...", "value": "..." }],
  "burns": [{ "hash": "...", "blockNumber": "...", "timeStamp": "...", "from": "...", "to": "0x0…", "value": "..." }]
}
```

Transfers are slimmed down to these six fields to keep the file small. `value` is the raw integer amount as a string, so it still has to be divided by `10^decimals`.

### Analysis (`analyzeMintBurnData` in `index.html`)

Snapshot data and live data go through the same function:

1. **Date filter:** keeps only events on or after `CONFIG.START_DATE` (2025-08-01).
2. **Totals:** total minted, total burned and net supply change (minted − burned), plus event counts and unique users. Minters are counted by the `to` address, burners by the `from` address.
3. **Monthly buckets:** events are grouped by `YYYY-MM` from `timeStamp`, in the viewer's local time zone. Each month gets volume, event count, unique users, largest single transaction and per-wallet volume.
4. **Whales:** for each month, the number of wallets whose *total* mint or burn volume that month is above `CONFIG.WHALE_THRESHOLD` (20,000 THBK).
5. **Top 10 minters and burners:** ranked by total volume across the whole period, with transaction count and average per transaction.

---

## UI

All UI is rendered by `renderDashboard()`, which both load paths call.

| Section | Contents |
|---|---|
| Header | Title, a "Data as of … · source" timestamp and the **Refresh Data** button |
| Status bar | Loading progress and error messages |
| Stat cards | Total Minted, Total Burned, Net Supply Change (with Inflationary/Deflationary label and burn rate) and Analysis Period |
| 📊 Monthly Volume Trends | Chart.js bar chart: minted vs burned per month |
| 📈 Cumulative Net Supply | Chart.js line chart: running total of monthly net change |
| 📅 Monthly Breakdown | Table with volumes, net, event counts and whale counts (mint/burn) |
| 🏆 Top Minters / 🔥 Top Burners | Top 10 wallets by volume |
| 📥 Export Data | CSV downloads, built in the browser |

**Theme:** dark, set through CSS variables in `:root`. Green `#10b981` is used for mint, red `#ef4444` for burn and purple `#8b5cf6` for net.

### CSV exports

| Button | File | Contents |
|---|---|---|
| Monthly Summary | `thbk_monthly_summary.csv` | One row per month: volumes, events, users, whales |
| Whale Addresses | `thbk_whale_addresses.csv` | Top 10 minters and top 10 burners |
| Full Data | `thbk_full_analysis.csv` | Summary totals followed by the monthly volumes and event counts |

---

## Configuration

These settings are in the `CONFIG` object near the top of the `<script>` in `index.html`:

| Key | Default | Meaning |
|---|---|---|
| `THBK_CONTRACT` | `0xaf5186c1…c24A` | Token contract address |
| `START_DATE` | `2025-08-01` | Earliest date included in the analysis |
| `WHALE_THRESHOLD` | `20000` | Monthly THBK volume above which a wallet counts as a whale |
| `API_URL` | `https://www.kubscan.com/api` | Endpoint for the live **Refresh Data** button |
| `SNAPSHOT_URL` | `data/thbk-mint-burn.json` | Snapshot path, relative to the page |

The contract address is also set in `scripts/fetch-thbk-data.mjs`. If you change it in one place, change it in the other too.

---

## Running locally

```bash
# 1. Build a snapshot (Node 18+)
node scripts/fetch-thbk-data.mjs

# 2. Serve the folder. Opening the file directly (file://) blocks fetch().
npx serve .        # or: python -m http.server
```

## Deployment

- **GitHub Pages** serves the repository root from `main`.
- **The Action** needs `contents: write` to commit the snapshot. If its push fails, go to **Settings → Actions → General → Workflow permissions** and choose **Read and write**.
- **Manual refresh:** on the **Actions** tab, open **Fetch THBK data** and click **Run workflow**.
- **Pull before you push:** the Action commits to `main` itself, so run `git pull` before pushing local changes.

## Known limitations

- **Rounding:** amounts are converted with `parseInt(value) / 10^decimals` in JavaScript numbers, so very large totals can lose some precision in the last digits.
- **Time zones:** monthly buckets follow the viewer's local time zone, so an event near a month boundary can land in a different month for viewers in different zones.
- **Snapshot age:** the snapshot can be up to about 3 hours old, plus the time GitHub takes to start the scheduled job.

## License

GPL-3.0. See [LICENSE](LICENSE).
