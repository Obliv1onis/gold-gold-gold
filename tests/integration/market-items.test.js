import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getMusicKitPreviewId } from '../../src/foundation/music-kit-previews.js';

const data = JSON.parse(fs.readFileSync('public/data/market-items.json', 'utf8'));
const items = data.items ?? [];
const stickers = items.filter(item => item.capsuleType === 'sticker_capsule');
const musicKits = items.filter(item => item.capsuleType === 'music_kit_box');

describe('Standalone market catalogue', () => {
  it.each([
    ['Cologne 2026', 1371],
    ['Singapore 2026', 792],
  ])('contains every %s sticker exactly once', (event, count) => {
    const names = stickers.map(item => item.market_hash_name).filter(name => name.endsWith(`| ${event}`));
    expect(names).toHaveLength(count);
    expect(new Set(names).size).toBe(count);
  });

  it('contains only stickers from known direct-purchase Majors', () => {
    expect(stickers).toHaveLength(1371 + 792);
  });

  it('contains all twenty FURIA champion autographs', () => {
    const champions = stickers.filter(item => /Champion\) \| Singapore 2026$/.test(item.market_hash_name));
    expect(champions).toHaveLength(20);
  });

  it('contains every direct-market music kit in Normal and StatTrak variants', () => {
    expect(musicKits).toHaveLength(108);
    expect(new Set(musicKits.map(item => item.market_hash_name)).size).toBe(108);
    expect(musicKits.every(item => item.rarity === 'high_grade')).toBe(true);
    expect(musicKits.map(item => item.market_hash_name)).toEqual(expect.arrayContaining([
      'Music Kit | The Verkkars, EZ4ENCE',
      'StatTrak™ Music Kit | The Verkkars, EZ4ENCE',
      'Music Kit | ALRT, DOPAMINE HIT',
      'StatTrak™ Music Kit | ALRT, DOPAMINE HIT',
      'Music Kit | Starjunk 95, Industrial Sunset Memories',
      'StatTrak™ Music Kit | Starjunk 95, Industrial Sunset Memories',
      ...[
        'ALLEYCVT & LEVEL UP, BELIEVE',
        'Arcando & Pirapus, Ultrasound',
        'DJ DIESEL & Hairitage, BANG YOUR HEAD',
        'F.O.O.L, Criminals',
        'Noisestorm, Crab Rave',
        'Pegboard Nerds, Disconnected',
        'Tristam & Braken, Flight',
        'Vicetone & Cozi Zuehlsdorff, Nevada',
      ].flatMap(name => [`Music Kit | ${name}`, `StatTrak™ Music Kit | ${name}`]),
    ]));
  });

  it('provides a playable preview for every direct-market music kit', () => {
    expect(musicKits.filter(item => !getMusicKitPreviewId(item.name))).toEqual([]);
  });

  it('contains complete market metadata and Steam prices', () => {
    expect(data.catalog.price_source).toContain('Steam Community Market');
    expect(items.every(item => item.id && item.image_url && item.rarity)).toBe(true);
    expect(items.every(item => item.market_price > 0)).toBe(true);
    expect(musicKits.every(item => item.market_price > 0)).toBe(true);
    expect(data.catalog.estimated_items)
      .toBe(items.filter(item => item.price_basis === 'Steam comparable').length);
  });

  it('uses only supported sticker rarities', () => {
    const supported = new Set(['high_grade', 'remarkable', 'exotic', 'extraordinary']);
    expect(items.every(item => supported.has(item.rarity))).toBe(true);
  });
});
