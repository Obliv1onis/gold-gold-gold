/** Helpers shared by the catalogue fetch and sync scripts. */

import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const API_ROOT = 'https://raw.githubusercontent.com/ByMykel/CSGO-API/main/public/api/en';
const RETRYABLE_STATUSES = [429, 500, 502, 503];

export const STICKERS_URL = `${API_ROOT}/stickers.json`;
export const MUSIC_KITS_URL = `${API_ROOT}/music_kits.json`;

export const STICKER_RARITIES = {
  rarity_rare: 'high_grade',
  rarity_mythical: 'remarkable',
  rarity_legendary: 'exotic',
  rarity_ancient: 'extraordinary',
};

/** Majors whose stickers are bought directly instead of unboxed from capsules. */
export const DIRECT_STICKER_EVENTS = [
  { name: 'Cologne 2026', reference: 'design/reference/cologne-2026-stickers.md', stickers: 1371 },
  { name: 'Singapore 2026', reference: 'design/reference/singapore-2026-stickers.md', stickers: 792 },
];

export function delay(ms) {
  return new Promise(resolveDelay => setTimeout(resolveDelay, ms));
}

export async function fetchJson(url, { attempts = 8, backoff = 3000 } = {}) {
  for (let attempt = 1; ; attempt++) {
    let failure;
    try {
      const response = await fetch(url, {
        headers: { 'user-agent': 'cs2-case-sim catalog sync' },
        signal: AbortSignal.timeout(30000),
      });
      if (response.ok) return await response.json();
      failure = new Error(`${url} returned HTTP ${response.status}`);
      if (!RETRYABLE_STATUSES.includes(response.status)) attempt = attempts;
    } catch (error) {
      failure = error;
    }
    if (attempt >= attempts) throw failure;
    await delay(Math.min(30000, attempt * backoff));
  }
}

/** Load a local snapshot when a path is given, otherwise download the URL. */
export async function loadSource(source, fallbackUrl) {
  return source ? JSON.parse(await readFile(resolve(source), 'utf8')) : fetchJson(fallbackUrl);
}

export function escapeCell(value) {
  return String(value ?? '').replaceAll('\\', '\\\\').replaceAll('|', '\\|').replaceAll('\n', ' ');
}

export function splitRow(line) {
  return line.slice(1, -1).split(/(?<!\\)\|/).map(cell => cell.trim().replaceAll('\\|', '|').replaceAll('\\\\', '\\'));
}

/** Parse the rows of a Markdown reference table whose first cell starts with idPrefix. */
export function parseReferenceRows(markdown, idPrefix) {
  return markdown.split('\n')
    .filter(line => line.startsWith(`| ${idPrefix}`))
    .map(splitRow)
    .map(([id, marketHashName, rarity, price, quantity, priceBasis]) => ({
      id,
      marketHashName,
      rarity,
      marketPrice: price === '—' ? null : Number(price),
      quantity: quantity === '—' ? null : Number(quantity),
      priceBasis,
    }));
}

export function parseVerifiedAt(markdown) {
  return markdown.match(/^> Verified at: (.+)\.$/m)?.[1] ?? null;
}
