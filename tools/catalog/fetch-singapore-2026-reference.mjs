#!/usr/bin/env node

/**
 * Build the Singapore 2026 sticker reference from upstream metadata and the
 * fixed Major Shop token prices.
 *
 * Usage: node tools/catalog/fetch-singapore-2026-reference.mjs [--source stickers.json]
 */

import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { STICKERS_URL, STICKER_RARITIES, escapeCell, loadSource } from './shared.mjs';

const EVENT = 'Singapore 2026';
const OUTPUT = resolve('design/reference/singapore-2026-stickers.md');
const USD_PER_TOKEN = 0.99 / 100;
// Fixed Major Shop prices and the discounts running since 2026-12-16.
const FINISHES = {
  high_grade:    { label: 'Paper', tokens: 25,   discount: 0.40 },
  remarkable:    { label: 'Foil',  tokens: 150,  discount: 0.60 },
  exotic:        { label: 'Holo',  tokens: 800,  discount: 0.75 },
  extraordinary: { label: 'Gold',  tokens: 3000, discount: 0.75 },
};

const sourceIndex = process.argv.indexOf('--source');
const source = sourceIndex < 0 ? null : process.argv[sourceIndex + 1];

function salePrice({ tokens, discount }) {
  return (Math.round(tokens * (1 - discount)) * USD_PER_TOKEN).toFixed(2);
}

const stickers = (await loadSource(source, STICKERS_URL))
  .filter(item => item.name?.startsWith('Sticker | ') && item.name.endsWith(`| ${EVENT}`))
  .sort((a, b) => a.name.localeCompare(b.name, 'en-US'));
if (!stickers.length) throw new Error(`No ${EVENT} stickers found upstream`);

const lines = [
  `# ${EVENT} Sticker Market Reference`,
  '',
  `> Canonical input for the simulator's standalone ${EVENT} market catalogue.`,
  `> Sticker metadata: [ByMykel/CSGO-API](${STICKERS_URL}).`,
  '> Prices: fixed in-game Major Shop prices in USD at $0.99 per 100 tokens, including the sale that started on 2026-12-16, or the Steam Community Market listing when that is lower. The app refreshes visible items from the Steam Community Market.',
  `> Verified at: ${new Date().toISOString()}.`,
  '',
  '| Finish | Tokens | Discount | Sale price (USD) |',
  '| --- | ---: | ---: | ---: |',
  ...Object.values(FINISHES).map(finish => (
    `| ${finish.label} | ${finish.tokens} | ${Math.round(finish.discount * 100)}% | ${salePrice(finish)} |`
  )),
  '',
  `Items: ${stickers.length}.`,
  '',
  '| API ID | Market hash name | Rarity | Price (USD) | Listings | Price basis |',
  '| --- | --- | --- | ---: | ---: | --- |',
];
for (const item of stickers) {
  const rarity = STICKER_RARITIES[item.rarity?.id];
  if (!rarity) throw new Error(`${item.name}: unknown rarity ${item.rarity?.id}`);
  lines.push(
    `| ${escapeCell(item.id)} | ${escapeCell(item.name)} | ${rarity} | `
    + `${salePrice(FINISHES[rarity])} | — | CS2 Store listing |`,
  );
}

await writeFile(OUTPUT, `${lines.join('\n')}\n`);
console.log(`Wrote ${stickers.length} stickers to ${OUTPUT}`);
