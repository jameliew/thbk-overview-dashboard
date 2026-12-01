// Fetches THBK mint (from 0x0) and burn (to 0x0) transfers from the KUBScan API
// and writes them to data/thbk-mint-burn.json so the dashboard can load them
// from the same origin (GitHub Pages) without calling kubscan.com from the browser.
//
// Run: node scripts/fetch-thbk-data.mjs   (Node 18+, no dependencies)

import { mkdir, readFile, writeFile } from 'node:fs/promises';

const API_URL = 'https://www.kubscan.com/api';
const CONTRACT = '0xaf5186c1B621dfdBCD80d55bB0A83862FDf9c24A';
const ZERO = '0x0000000000000000000000000000000000000000';
const PAGE_SIZE = 10000;
const MAX_PAGES = 50;
const OUT_FILE = 'data/thbk-mint-burn.json';

async function fetchPage(page, attempt = 1) {
  const params = new URLSearchParams({
    module: 'account',
    action: 'tokentx',
    contractaddress: CONTRACT,
    address: ZERO,
    page: String(page),
    offset: String(PAGE_SIZE),
    sort: 'asc',
  });
  const res = await fetch(`${API_URL}?${params}`, {
    headers: { 'User-Agent': 'thbk-overview-dashboard (GitHub Actions)' },
  });
  if (!res.ok) {
    if (attempt < 4) {
      await new Promise((r) => setTimeout(r, 2000 * attempt));
      return fetchPage(page, attempt + 1);
    }
    const body = await res.text();
    throw new Error(`KUBScan HTTP ${res.status} on page ${page}: ${body.slice(0, 300)}`);
  }
  const data = await res.json();
  if (data.status === '1' && Array.isArray(data.result)) return data.result;
  // status "0" with "No token transfers found" just means we're past the last page
  if (/no token transfers found/i.test(data.message || '')) return [];
  throw new Error(`KUBScan error on page ${page}: ${data.message} ${JSON.stringify(data.result).slice(0, 300)}`);
}

const slim = (tx) => ({
  hash: tx.hash,
  blockNumber: tx.blockNumber,
  timeStamp: tx.timeStamp,
  from: tx.from,
  to: tx.to,
  value: tx.value,
});

async function main() {
  const all = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const rows = await fetchPage(page);
    all.push(...rows);
    console.log(`Page ${page}: ${rows.length} transfers`);
    if (rows.length < PAGE_SIZE) break;
  }

  const thbk = all.filter((tx) => (tx.tokenSymbol || '').toUpperCase() === 'THBK');
  if (thbk.length === 0) throw new Error('No THBK transfers returned; refusing to overwrite snapshot');

  const decimals = parseInt(thbk[0].tokenDecimal || '18', 10);
  const z = ZERO.toLowerCase();
  const mints = thbk.filter((tx) => tx.from.toLowerCase() === z).map(slim);
  const burns = thbk.filter((tx) => tx.to.toLowerCase() === z).map(slim);

  // Skip the write when nothing changed, so the workflow doesn't commit just a new timestamp
  const payload = { contract: CONTRACT, source: API_URL, decimals, mints, burns };
  try {
    const prev = JSON.parse(await readFile(OUT_FILE, 'utf8'));
    delete prev.generatedAt;
    if (JSON.stringify(prev) === JSON.stringify(payload)) {
      console.log('No new transfers; snapshot unchanged.');
      return;
    }
  } catch { /* no previous snapshot */ }

  await mkdir('data', { recursive: true });
  await writeFile(OUT_FILE, JSON.stringify({ generatedAt: new Date().toISOString(), ...payload }));
  console.log(`Wrote ${OUT_FILE}: ${mints.length} mints, ${burns.length} burns, decimals=${decimals}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
