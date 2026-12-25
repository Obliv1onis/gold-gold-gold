#!/usr/bin/env node

/**
 * Refresh prices for directly sold music kits.
 *
 * Usage: node tools/catalog/fetch-music-kit-reference.mjs [--new-only]
 *   --new-only  Keep existing market prices; only query kits without one.
 */

import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { MUSIC_KITS_URL, delay, escapeCell, fetchJson, parseReferenceRows } from './shared.mjs';

const STEAM_PRICE_URL = 'https://steamcommunity.com/market/priceoverview/';
const OTHERS = resolve('public/data/others.json');
const OUTPUT = resolve('design/reference/music-kit-market.md');
const CACHE = '/private/tmp/cs2-direct-music-kit-prices.json';
// Kits sold directly in the CS2 Store: $4.99 normal, $7.99 StatTrak™.
const STORE_KITS = [
  'Starjunk 95, Industrial Sunset Memories',
  'ALLEYCVT & LEVEL UP, BELIEVE',
  'Arcando & Pirapus, Ultrasound',
  'DJ DIESEL & Hairitage, BANG YOUR HEAD',
  'F.O.O.L, Criminals',
  'Noisestorm, Crab Rave',
  'Pegboard Nerds, Disconnected',
  'Tristam & Braken, Flight',
  'Vicetone & Cozi Zuehlsdorff, Nevada',
];
const STORE_PRICES = new Map(STORE_KITS.flatMap(name => [
  [`Music Kit | ${name}`, 4.99],
  [`StatTrak™ Music Kit | ${name}`, 7.99],
]));

function steamPriceUrl(hashName) {
  const params = new URLSearchParams({
    appid: '730',
    currency: '1',
    market_hash_name: hashName,
  });
  return `${STEAM_PRICE_URL}?${params}`;
}

function parseUsd(value) {
  if (typeof value !== 'string') return null;
  const parsed = Number.parseFloat(value.replace(/[^0-9.]/g, ''));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/** Compare kits by title: upstream image URLs change between snapshots. */
function kitKey(name) {
  return name
    .replace(/^StatTrak™\s*/, '')
    .replace(/^Music Kit\s*\|\s*/, '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\band\b/g, '')
    .replace(/[^\p{Letter}\p{Number}]+/gu, '');
}

const [musicKits, otherData, previousMarkdown] = await Promise.all([
  fetchJson(MUSIC_KITS_URL),
  readFile(OTHERS, 'utf8').then(JSON.parse),
  readFile(OUTPUT, 'utf8').catch(() => ''),
]);
const boxedKits = new Set(
  otherData.capsules
    .filter(entry => entry.type === 'music_kit_box')
    .flatMap(entry => Object.values(entry.tiers ?? {}).flat())
    .map(item => kitKey(item.market_hash_name ?? item.name)),
);
const directKits = musicKits
  .filter(item => item.market_hash_name && !boxedKits.has(kitKey(item.market_hash_name)))
  .sort((a, b) => a.market_hash_name.localeCompare(b.market_hash_name, 'en-US'));

const newOnly = process.argv.includes('--new-only');
const previousById = new Map(parseReferenceRows(previousMarkdown, 'music_kit-').map(row => [row.id, row]));

/** The earlier Steam quote for a kit, ignoring provisional store prices. */
function previousQuote(item) {
  const row = previousById.get(item.id);
  return row?.marketPrice && row.priceBasis !== 'CS2 Store listing' ? row : null;
}

let cache = {};
try {
  cache = JSON.parse(await readFile(CACHE, 'utf8'));
} catch { /* A missing cache is expected on the first run. */ }

let completed = 0;
for (const item of directKits) {
  if (!cache[item.market_hash_name] && !(newOnly && previousQuote(item))) {
    try {
      const quote = await fetchJson(steamPriceUrl(item.market_hash_name), { attempts: 4 });
      if (quote.success === false) throw new Error('Steam returned no quote');
      cache[item.market_hash_name] = {
        price: parseUsd(quote.lowest_price ?? quote.median_price),
        volume: Number.parseInt(String(quote.volume ?? '').replace(/\D/g, ''), 10) || null,
      };
      await writeFile(CACHE, JSON.stringify(cache));
      await delay(300);
    } catch (error) {
      console.warn(`${item.market_hash_name}: ${error.message}`);
    }
  }
  completed++;
  if (completed % 10 === 0) console.log(`Music kits: ${completed} / ${directKits.length}`);
}

const verifiedAt = new Date().toISOString();
const uniqueKits = new Set(directKits.map(item => item.market_hash_name.replace(/^StatTrak™\s+/, ''))).size;

/** Prefer a live quote, then the previous market snapshot, then the store price. */
function priceOf(item) {
  const quote = cache[item.market_hash_name];
  if (quote?.price) return { price: quote.price, volume: quote.volume, basis: 'Steam Community Market' };
  const previous = previousQuote(item);
  if (previous) {
    return { price: previous.marketPrice, volume: previous.quantity, basis: 'Steam Community Market' };
  }
  const storePrice = STORE_PRICES.get(item.market_hash_name);
  return storePrice
    ? { price: storePrice, volume: null, basis: 'CS2 Store listing' }
    : { price: null, volume: null, basis: 'Unavailable' };
}

const quotes = directKits.map(priceOf);
const marketPriced = quotes.filter(quote => quote.basis === 'Steam Community Market').length;
const storePriced = quotes.filter(quote => quote.basis === 'CS2 Store listing').length;
const priced = marketPriced + storePriced;
const lines = [
  '# Direct Music Kit Market Reference',
  '',
  '> Canonical input for music kits sold individually in the simulator market and not contained in a music-kit box.',
  `> Music-kit metadata: [ByMykel/CSGO-API](${MUSIC_KITS_URL}).`,
  '> Prices: Steam Community Market lowest sell listing in USD; newly released trade-locked items use their CS2 Store price until a market quote exists.',
  `> Verified at: ${verifiedAt}.`,
  '',
  `Music kits: ${uniqueKits}. Market variants: ${directKits.length}. Priced variants: ${priced} (${marketPriced} Community Market, ${storePriced} CS2 Store).`,
  '',
  '| API ID | Market hash name | Rarity | Price (USD) | 24h volume | Price basis |',
  '| --- | --- | --- | ---: | ---: | --- |',
];
directKits.forEach((item, index) => {
  const { price, volume, basis } = quotes[index];
  lines.push(
    `| ${escapeCell(item.id)} | ${escapeCell(item.market_hash_name)} | high_grade | `
    + `${price?.toFixed(2) ?? '—'} | ${volume ?? '—'} | ${basis} |`,
  );
});
lines.push('');

await writeFile(OUTPUT, `${lines.join('\n')}\n`);
console.log(`Wrote ${directKits.length} variants (${priced} priced) to ${OUTPUT}`);
