#!/usr/bin/env node

import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  DIRECT_STICKER_EVENTS,
  MUSIC_KITS_URL,
  STICKERS_URL,
  loadSource,
  parseReferenceRows,
  parseVerifiedAt,
} from './shared.mjs';

const MUSIC_REFERENCE = 'design/reference/music-kit-market.md';
const OUTPUT = resolve('public/data/market-items.json');

function parseArgs(argv) {
  const args = { source: null, musicSource: null, write: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--source') args.source = argv[++i];
    else if (argv[i] === '--music-source') args.musicSource = argv[++i];
    else if (argv[i] === '--write') args.write = true;
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const [musicMarkdown, ...stickerMarkdowns] = await Promise.all(
  [MUSIC_REFERENCE, ...DIRECT_STICKER_EVENTS.map(event => event.reference)]
    .map(file => readFile(resolve(file), 'utf8')),
);
const musicRows = parseReferenceRows(musicMarkdown, 'music_kit-');
if (!musicRows.length) throw new Error(`No music-kit rows found in ${MUSIC_REFERENCE}`);
const stickerRows = DIRECT_STICKER_EVENTS.flatMap((event, index) => {
  const rows = parseReferenceRows(stickerMarkdowns[index], 'sticker-');
  if (!rows.length) throw new Error(`No sticker rows found in ${event.reference}`);
  return rows.map(row => ({ ...row, event: event.name }));
});
const [sourceItems, musicSourceItems] = await Promise.all([
  loadSource(args.source, STICKERS_URL),
  loadSource(args.musicSource, MUSIC_KITS_URL),
]);
const sourceById = new Map(sourceItems.map(item => [item.id, item]));
const musicSourceById = new Map(musicSourceItems.map(item => [item.id, item]));

// Stickers without a Steam image yet point at GitHub raw, which throttles
// hotlinking; jsDelivr serves the same repository from a CDN.
function imageUrl(source) {
  return source?.image?.replace(
    'https://raw.githubusercontent.com/ByMykel/counter-strike-image-tracker/main/',
    'https://cdn.jsdelivr.net/gh/ByMykel/counter-strike-image-tracker@main/',
  ) ?? null;
}

const errors = [];
const stickerItems = stickerRows.map(row => {
  const source = sourceById.get(row.id);
  if (!source || source.name !== row.marketHashName) errors.push(`${row.id}: source name mismatch`);
  return {
    id: row.id,
    name: row.marketHashName,
    market_hash_name: row.marketHashName,
    image_url: imageUrl(source),
    rarity: row.rarity,
    market_price: row.marketPrice,
    price_source: 'steam',
    price_basis: row.priceBasis || 'Steam listing',
    steam_listings: row.quantity,
    capsuleType: 'sticker_capsule',
    capsuleName: `${row.event} Direct Sticker Market`,
  };
});
const musicItems = musicRows.map(row => {
  const source = musicSourceById.get(row.id);
  if (!source || source.market_hash_name !== row.marketHashName) errors.push(`${row.id}: music source name mismatch`);
  return {
    id: row.id,
    name: row.marketHashName,
    market_hash_name: row.marketHashName,
    image_url: imageUrl(source),
    rarity: row.rarity,
    market_price: row.marketPrice,
    price_source: 'steam',
    price_basis: row.priceBasis || 'Steam Community Market',
    steam_volume: row.quantity,
    capsuleType: 'music_kit_box',
    capsuleName: 'Direct Steam Music Kit Market',
  };
});
if (errors.length) throw new Error(errors.slice(0, 20).join('\n'));
const items = [...stickerItems, ...musicItems];

const output = {
  format_version: '1.0',
  catalog: {
    source_references: [
      ...DIRECT_STICKER_EVENTS.map(event => event.reference),
      MUSIC_REFERENCE,
    ],
    metadata_sources: [STICKERS_URL, MUSIC_KITS_URL],
    price_source: 'Steam Community Market / CS2 Store (USD)',
    price_verified_at: [musicMarkdown, ...stickerMarkdowns].map(parseVerifiedAt).filter(Boolean).sort().at(-1) ?? null,
    items: items.length,
    sticker_items: stickerItems.length,
    music_kit_items: musicItems.length,
    direct_music_kits: new Set(musicItems.map(item => item.market_hash_name.replace(/^StatTrak™\s+/, ''))).size,
    priced_items: items.filter(item => item.market_price !== null).length,
    estimated_items: items.filter(item => item.price_basis === 'Steam comparable').length,
    missing_images: items.filter(item => !item.image_url).length,
  },
  items,
};

if (!args.write) {
  console.log(
    `Dry run: ${stickerItems.length} direct Major stickers + ${musicItems.length} direct music-kit variants `
    + `(${output.catalog.priced_items} priced). Pass --write to update ${OUTPUT}.`,
  );
} else {
  await writeFile(OUTPUT, `${JSON.stringify(output, null, 2)}\n`);
  console.log(`Wrote ${items.length} standalone market items to ${OUTPUT}.`);
}
