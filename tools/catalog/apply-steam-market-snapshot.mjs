#!/usr/bin/env node

// Applies a snapshot from fetch-steam-market-snapshot.mjs to every price source:
// the reference tables in design/reference and the capsule catalogues.
// Items without a Steam listing keep their previous price.
//
//   node tools/catalog/apply-steam-market-snapshot.mjs [--input <file>] [--write]

import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DIRECT_STICKER_EVENTS, escapeCell, splitRow } from './shared.mjs';

const args = process.argv.slice(2);
const inputIndex = args.indexOf('--input');
const INPUT = inputIndex >= 0 ? args[inputIndex + 1] : join(tmpdir(), 'cs2-steam-market-snapshot.json');
const WRITE = args.includes('--write');

const snapshot = JSON.parse(readFileSync(INPUT, 'utf8'));
if (!snapshot.finished_at) throw new Error('The snapshot is incomplete. Run the fetch script again to finish it.');
const verifiedAt = snapshot.finished_at;
const steam = new Map(Object.entries(snapshot.prices));

const outputs = [];
const stats = {};
const jumps = [];
const estimated = [];
const unpriced = [];
function track(label, name, before, after) {
    const entry = stats[label] ??= { total: 0, updated: 0, changed: 0 };
    entry.total += 1;
    if (after === undefined) return;
    entry.updated += 1;
    if (after !== before) entry.changed += 1;
    if (before > 0 && (after / before > 20 || before / after > 20)) jumps.push({ label, name, before, after });
}

function rowText(cells) {
    return `| ${cells.map(cell => escapeCell(cell)).join(' | ')} |`;
}

function setVerifiedAt(markdown) {
    return markdown.replace(/^> Verified at: .+\.$/m, `> Verified at: ${verifiedAt}.`);
}

// --- Skins and containers ---------------------------------------------------

const SKIN_REFERENCE = 'design/reference/skin-price.md';
const WEARS = ['Factory New', 'Minimal Wear', 'Field-Tested', 'Well-Worn', 'Battle-Scarred'];

function readJson(file) {
    return JSON.parse(readFileSync(file, 'utf8'));
}

function catalogueNames() {
    const names = new Set();
    const addItem = (item, prefixes) => {
        const special = item.skin.startsWith('★');
        const finish = special ? item.skin.slice(1).trim() : item.skin;
        for (const prefix of prefixes) {
            const base = `${special ? '★ ' : ''}${prefix}${item.weapon}`;
            if (special && finish.toLowerCase() === 'vanilla') names.add(base);
            else for (const wear of WEARS) names.add(`${base} | ${finish} (${wear})`);
        }
    };
    for (const [file, prefixes] of [
        ['public/data/cases.json', ['', 'StatTrak™ ']],
        ['public/data/armory.json', ['', 'StatTrak™ ']],
        ['public/data/souvenirs.json', ['Souvenir ']]
    ]) {
        for (const entry of readJson(file).cases) {
            names.add(entry.name);
            for (const item of Object.values(entry.items ?? {}).flat()) addItem(item, prefixes);
        }
    }
    return names;
}

function updateSkinReference() {
    const markdown = readFileSync(SKIN_REFERENCE, 'utf8');
    const lines = markdown.trimEnd().split('\n');
    const tableStart = lines.findIndex(line => line.startsWith('| ---'));
    const rows = new Map(lines.slice(tableStart + 1).map(splitRow).map(cells => [cells[0], cells]));
    for (const name of catalogueNames()) if (steam.has(name) && !rows.has(name)) rows.set(name, null);

    for (const [name, cells] of rows) {
        const price = steam.get(name);
        track('skins and containers', name, cells ? Number(cells[1]) : 0, price);
        if (price !== undefined) rows.set(name, [name, price.toFixed(2), '—', verifiedAt, 'steam-market']);
    }
    const sorted = [...rows.values()].sort((a, b) => a[0].localeCompare(b[0], 'en-US'));
    const current = sorted.filter(cells => cells[4] === 'steam-market').length;
    outputs.push([SKIN_REFERENCE, `${[
        '# Steam Skin and Case Price Reference',
        '',
        '> Canonical price input for weapon skins, souvenir skins, weapon cases, and terminals used by the simulator.',
        '> Source: Steam Community Market lowest sell listing in USD, collected by `fetch-steam-market-snapshot.mjs`.',
        '> Variants without a current listing keep the last known Steam price and its original date and source.',
        '> Prices are snapshots and are refreshed from Steam at runtime when an item is visible.',
        `> Bulk snapshot: ${snapshot.started_at}.`,
        `> Verified at: ${verifiedAt}.`,
        '',
        `Priced market variants: ${sorted.length}. Current Steam listings: ${current}. Last known prices: ${sorted.length - current}.`,
        '',
        '| Market hash name | Steam price (USD) | Listings | Updated at | Source |',
        '| --- | ---: | ---: | --- | --- |',
        ...sorted.map(rowText)
    ].join('\n')}\n`]);
}

// --- Major stickers and music kits ------------------------------------------

// A reference with a store price table ("| Foil | 150 | 60% | 0.59 |") covers items
// still sold in the game, so a dearer market listing is not their real price.
function storePrices(markdown) {
    return new Map([...markdown.matchAll(/^\| (Paper|Foil|Holo|Gold) \| \d+ \| \d+% \| ([\d.]+) \|$/gm)]
        .map(match => [match[1], Number(match[2])]));
}

function updateMarketReference(file, idPrefix, basis) {
    const markdown = readFileSync(file, 'utf8');
    const store = storePrices(markdown);
    const lines = markdown.split('\n').map(line => {
        if (!line.startsWith(`| ${idPrefix}`)) return line;
        const cells = splitRow(line);
        const finish = cells[1].match(/\((Foil|Holo|Gold)\b/)?.[1] ?? 'Paper';
        const storePrice = store.get(finish);
        const listing = steam.get(cells[1]);
        const useStore = storePrice !== undefined && (listing === undefined || listing > storePrice);
        const price = useStore ? storePrice : listing;
        track(file.split('/').at(-1), cells[1], Number(cells[3]), price);
        if (price === undefined) return line;
        // Listing counts belong to the earlier quote, so they are cleared.
        return rowText([cells[0], cells[1], cells[2], price.toFixed(2), '—', useStore ? 'CS2 Store listing' : basis]);
    });
    outputs.push([file, setVerifiedAt(lines.join('\n'))]);
}

// --- Capsules, charms, pins, patches and music kit boxes ---------------------

// Catalogue containers whose market name differs.
const CONTAINER_NAMES = {
    'Berlin 2019 Legends Sticker Capsule': 'Berlin 2019 Legends (Holo-Foil)',
    'Berlin 2019 Returning Challengers (Holo/Foil)': 'Berlin 2019 Returning Challengers (Holo-Foil)',
    'Berlin 2019 Minor Challengers (Holo/Foil)': 'Berlin 2019 Minor Challengers (Holo-Foil)',
    'Katowice 2019 Legends Sticker Capsule': 'Katowice 2019 Legends (Holo-Foil)',
    'Katowice 2019 Minor Challengers Sticker Capsule': 'Katowice 2019 Minor Challengers (Holo-Foil)',
    'Boston 2018 Legends Sticker Capsule': 'Boston 2018 Legends (Holo-Foil)',
    'Boston 2018 Challengers Sticker Capsule': 'Boston 2018 Returning Challengers (Holo-Foil)',
    'Kraków 2017 Legends Sticker Capsule': 'Krakow 2017 Legends (Holo-Foil)',
    'Kraków 2017 Challengers Sticker Capsule': 'Krakow 2017 Challengers (Holo-Foil)',
    'Atlanta 2017 Legends Sticker Capsule': 'Atlanta 2017 Legends (Holo-Foil)',
    'Atlanta 2017 Challengers Sticker Capsule': 'Atlanta 2017 Challengers (Holo-Foil)',
    'Cologne 2016 Legends Sticker Capsule': 'Cologne 2016 Legends (Holo-Foil)',
    'Cologne 2016 Challengers Sticker Capsule': 'Cologne 2016 Challengers (Holo-Foil)',
    'MLG Columbus 2016 Legends Sticker Capsule': 'MLG Columbus 2016 Legends (Holo-Foil)',
    'MLG Columbus 2016 Challengers Sticker Capsule': 'MLG Columbus 2016 Challengers (Holo-Foil)',
    'Cluj-Napoca 2015 Legends Sticker Capsule': 'DreamHack Cluj-Napoca 2015 Legends (Foil)',
    'Cluj-Napoca 2015 Challengers Sticker Capsule': 'DreamHack Cluj-Napoca 2015 Challengers (Foil)',
    'Cologne 2015 Legends Sticker Capsule': 'ESL One Cologne 2015 Legends (Foil)',
    'Cologne 2015 Challengers Sticker Capsule': 'ESL One Cologne 2015 Challengers (Foil)',
    'Katowice 2015 Legends Sticker Capsule': 'ESL One Katowice 2015 Legends (Holo-Foil)',
    'Katowice 2015 Challengers Sticker Capsule': 'ESL One Katowice 2015 Challengers (Holo-Foil)'
};
// Teams whose market name differs at one event.
const TEAM_NAMES = [
    [/Gambit Esports(?=.*Kraków 2017)/, 'Gambit'],
    [/Sprout(?=.*Boston 2018)/, 'Sprout Esports'],
    [/Cloud9(?=.*(?:Katowice|Cologne) 2015)/, 'Cloud9 G2A']
];

/** Ignores case, accents, spacing and punctuation: "Kraków" matches "Krakow". */
function looseName(name) {
    return name.normalize('NFKD').toLowerCase().replace(/\band\b/g, '').replace(/[^a-z0-9™]+/g, '');
}
const looseSteam = new Map([...steam].map(([name, price]) => [looseName(name), price]));

function itemPriceFor(name) {
    if (steam.has(name)) return steam.get(name);
    const alias = TEAM_NAMES.reduce((result, [pattern, value]) => result.replace(pattern, value), name);
    return steam.get(alias) ?? looseSteam.get(looseName(alias));
}

const PLACEHOLDER_PRICE = 0.1;
const COMPARABLE = 'Steam comparable';

/** "Gold | Boston 2018" for a Major sticker, otherwise null. */
function comparableKey(name) {
    const match = name.match(/^Sticker \| .+?(?: \((Foil|Holo|Gold|Glitter|Lenticular)\))? \| (.+ 20\d\d)$/);
    return match ? `${match[1] ?? 'Paper'} | ${match[2]}` : null;
}
const comparables = new Map();
for (const [name, price] of steam) {
    const key = comparableKey(name);
    if (key) comparables.set(key, [...(comparables.get(key) ?? []), price]);
}
function comparablePrice(name) {
    const prices = comparables.get(comparableKey(name))?.sort((a, b) => a - b);
    return prices?.[Math.floor(prices.length / 2)];
}

function updateCapsules(file) {
    const data = readJson(file);
    for (const entry of data.capsules) {
        const price = steam.get(CONTAINER_NAMES[entry.name] ?? entry.name);
        track(`${file.split('/').at(-1)} containers`, entry.name, entry.price, price);
        if (price !== undefined) entry.price = price;
        for (const item of Object.values(entry.tiers ?? {}).flat()) {
            if (entry.type === 'patch_pack' && !item.market_hash_name.startsWith('Patch | ')) {
                item.market_hash_name = `Patch | ${item.market_hash_name}`;
            }
            const name = item.market_hash_name;
            const itemPrice = itemPriceFor(name);
            track(`${file.split('/').at(-1)} items`, name, item.market_price, itemPrice);
            if (itemPrice !== undefined) {
                item.market_price = itemPrice;
                delete item.price_basis;
            } else if (item.market_price <= PLACEHOLDER_PRICE || item.price_basis === COMPARABLE) {
                // Never priced before: use the median of the same finish and event.
                const estimate = comparablePrice(name);
                if (estimate !== undefined) {
                    item.market_price = estimate;
                    item.price_basis = COMPARABLE;
                    estimated.push(`${name}: ${estimate}`);
                } else unpriced.push(name);
            }
        }
    }
    data.catalog.price_source = 'Steam Community Market';
    data.catalog.price_verified_at = verifiedAt;
    outputs.push([file, `${JSON.stringify(data, null, 2)}\n`]);
}

updateSkinReference();
for (const event of DIRECT_STICKER_EVENTS) updateMarketReference(event.reference, 'sticker-', 'Steam listing');
updateMarketReference('design/reference/music-kit-market.md', 'music_kit-', 'Steam Community Market');
updateCapsules('public/data/capsules.json');
updateCapsules('public/data/others.json');

console.table(stats);
console.log(`${jumps.length} prices moved more than 20x:`);
for (const jump of jumps.slice(0, 20)) console.log(`  ${jump.name}: ${jump.before} -> ${jump.after}`);
console.log(`${estimated.length} estimated from comparable stickers, for example ${estimated.slice(0, 3).join('; ')}`);
console.log(`${unpriced.length} placeholder prices remain: ${unpriced.join(', ')}`);
if (WRITE) {
    for (const [file, text] of outputs) writeFileSync(file, text);
    console.log(`Wrote ${outputs.length} files.`);
} else {
    console.log('Dry run. Pass --write to update the files.');
}
