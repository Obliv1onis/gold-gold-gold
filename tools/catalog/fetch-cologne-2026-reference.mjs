#!/usr/bin/env node

import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { STICKERS_URL, STICKER_RARITIES as rarityMap, delay, escapeCell, fetchJson } from './shared.mjs';

const STEAM_SEARCH_URL = 'https://steamcommunity.com/market/search/render/';
const OUTPUT = resolve('design/reference/cologne-2026-stickers.md');
const CACHE = '/private/tmp/cs2-cologne-2026-steam-pages.json';
const PAGE_SIZE = 10;
const STEAM_RETRY = { attempts: 12, backoff: 5000 };

function steamPageUrl(start) {
  const params = new URLSearchParams({
    query: 'Cologne 2026',
    start: String(start),
    count: String(PAGE_SIZE),
    search_descriptions: '0',
    sort_column: 'name',
    sort_dir: 'asc',
    appid: '730',
    norender: '1',
    currency: '1',
    l: 'english',
  });
  params.append('category_730_Type[]', 'tag_CSGO_Tool_Sticker');
  return `${STEAM_SEARCH_URL}?${params}`;
}

const stickers = (await fetchJson(STICKERS_URL, STEAM_RETRY))
  .filter(item => item.name?.startsWith('Sticker | ') && item.name.endsWith('| Cologne 2026'))
  .sort((a, b) => a.name.localeCompare(b.name, 'en-US'));
const expected = new Set(stickers.map(item => item.name));
const normalizedExpected = new Map(stickers.map(item => [item.name.replace(/\s+/g, ' ').trim(), item.name]));
const steamPrices = new Map();
let pageCache = {};
try {
  pageCache = JSON.parse(await readFile(CACHE, 'utf8'));
} catch { /* A missing cache is expected on the first run. */ }

const loadPage = async start => {
  if (pageCache[start]) return pageCache[start];
  const page = await fetchJson(steamPageUrl(start), STEAM_RETRY);
  pageCache[start] = page;
  await writeFile(CACHE, JSON.stringify(pageCache));
  await delay(750);
  return page;
};

const firstPage = await loadPage(0);
const total = firstPage.total_count ?? 0;
const consume = page => {
  for (const result of page.results ?? []) {
    const canonicalName = normalizedExpected.get(result.hash_name?.replace(/\s+/g, ' ').trim());
    if (canonicalName && expected.has(canonicalName)) {
      steamPrices.set(canonicalName, {
        price: Number.isFinite(result.sell_price) ? result.sell_price / 100 : null,
        listings: result.sell_listings ?? null,
      });
    }
  }
};
consume(firstPage);

for (let start = PAGE_SIZE; start < total; start += PAGE_SIZE) {
  consume(await loadPage(start));
  if (start % 100 === 0) console.log(`Steam market: ${Math.min(start + PAGE_SIZE, total)} / ${total}`);
}

const verifiedAt = new Date().toISOString();
const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const rarityMedians = new Map();
for (const rarity of Object.values(rarityMap)) {
  const values = stickers
    .filter(item => (rarityMap[item.rarity?.id] ?? 'high_grade') === rarity)
    .map(item => steamPrices.get(item.name)?.price)
    .filter(Number.isFinite);
  if (values.length) rarityMedians.set(rarity, median(values));
}
const comparableName = name => name.includes(', Ranked)')
  ? name.replace(', Ranked)', ')')
  : name.replace(/\) \| Cologne 2026$/, ', Ranked) | Cologne 2026');
const quotes = new Map(stickers.map(item => {
  const direct = steamPrices.get(item.name);
  if (Number.isFinite(direct?.price)) return [item.name, { ...direct, basis: 'Steam listing' }];
  const comparable = steamPrices.get(comparableName(item.name));
  if (Number.isFinite(comparable?.price)) {
    return [item.name, { price: comparable.price, listings: null, basis: 'Steam comparable' }];
  }
  const rarity = rarityMap[item.rarity?.id] ?? 'high_grade';
  return [item.name, {
    price: rarityMedians.get(rarity),
    listings: null,
    basis: 'Steam rarity median',
  }];
}));
const directCount = [...quotes.values()].filter(quote => quote.basis === 'Steam listing').length;
const estimatedCount = quotes.size - directCount;
const lines = [
  '# Cologne 2026 Sticker Market Reference',
  '',
  '> Canonical input for the simulator\'s standalone Cologne 2026 market catalogue.',
  `> Sticker metadata: [ByMykel/CSGO-API](${STICKERS_URL}).`,
  '> Prices: Steam Community Market lowest sell listing in USD. Items without an active listing use the closest ranked/unranked Steam comparable, then the current Steam rarity median.',
  `> Verified at: ${verifiedAt}.`,
  '',
  `Items: ${stickers.length}. Direct Steam listings: ${directCount}. Estimated from Steam comparables: ${estimatedCount}.`,
  '',
  '| API ID | Market hash name | Rarity | Steam price (USD) | Listings | Price basis |',
  '| --- | --- | --- | ---: | ---: | --- |',
];
for (const item of stickers) {
  const quote = quotes.get(item.name);
  lines.push(
    `| ${escapeCell(item.id)} | ${escapeCell(item.name)} | ${rarityMap[item.rarity?.id] ?? 'high_grade'} | `
    + `${quote.price.toFixed(2)} | ${quote.listings ?? '—'} | ${quote.basis} |`,
  );
}
lines.push('');

await writeFile(OUTPUT, `${lines.join('\n')}\n`);
console.log(`Wrote ${stickers.length} stickers (${directCount} direct, ${estimatedCount} estimated) to ${OUTPUT}`);
