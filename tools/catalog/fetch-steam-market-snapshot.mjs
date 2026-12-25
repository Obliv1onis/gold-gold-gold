#!/usr/bin/env node

// Downloads the current lowest listing (USD) of every CS2 item on the Steam
// Community Market. The market lists one entry per item group (all exteriors of a
// skin, or a sticker with its slab), so groups are expanded afterwards.
// Progress is saved, so an interrupted run continues where it stopped.
//
//   node tools/catalog/fetch-steam-market-snapshot.mjs [--output <file>] [--fresh]

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { delay } from './shared.mjs';

const args = process.argv.slice(2);
const outputIndex = args.indexOf('--output');
const OUTPUT = outputIndex >= 0 ? args[outputIndex + 1] : join(tmpdir(), 'cs2-steam-market-snapshot.json');
const MARKET = 'https://steamcommunity.com/market';
const PAGE_SIZE = 100;
const WORKERS = 3;
const MAX_AGE_MS = 12 * 60 * 60 * 1000;

function emptyState() {
    return { started_at: new Date().toISOString(), pages: {}, total: null, prices: {}, groups: {}, expanded: {} };
}

function loadState() {
    if (args.includes('--fresh') || !existsSync(OUTPUT)) return emptyState();
    const state = JSON.parse(readFileSync(OUTPUT, 'utf8'));
    return Date.now() - Date.parse(state.started_at) > MAX_AGE_MS ? emptyState() : state;
}

const state = loadState();
function save() {
    writeFileSync(`${OUTPUT}.tmp`, JSON.stringify(state));
    renameSync(`${OUTPUT}.tmp`, OUTPUT);
}

// Steam limits the search and the item pages separately, so each has its own
// schedule. Being limited slows the schedule down and lengthens the next pause.
function createLane(label, interval) {
    return { label, interval, nextAt: 0, pauses: 0 };
}
const searchLane = createLane('Search', 1500);
const groupLane = createLane('Groups', 700);

async function waitForTurn(lane) {
    while (lane.nextAt > Date.now()) await delay(lane.nextAt - Date.now());
    lane.nextAt = Date.now() + lane.interval;
}

function backOff(lane) {
    // Requests already under way when the limit hit must not count twice.
    if (lane.nextAt > Date.now() + 10000) return;
    lane.pauses += 1;
    lane.interval = Math.min(4000, Math.round(lane.interval * 1.25));
    const pause = Math.min(300, 60 * lane.pauses);
    lane.nextAt = Date.now() + pause * 1000;
    save();
    console.log(`${lane.label} rate limited: waiting ${pause} s, then one request every ${lane.interval} ms`);
}

async function request(lane, url, headers) {
    for (let attempt = 0; attempt < 10; attempt += 1) {
        await waitForTurn(lane);
        try {
            const response = await fetch(url, { headers, signal: AbortSignal.timeout(25000) });
            if (response.ok) {
                const data = await response.json();
                lane.pauses = 0;
                return data;
            }
            if (response.status === 404) return null;
            if (response.status === 429) {
                backOff(lane);
                continue;
            }
        } catch { /* retried below */ }
        await delay(1000 * (attempt + 1));
    }
    throw new Error(`Steam did not answer: ${url}`);
}

async function runPool(jobs, worker, label) {
    let next = 0;
    let done = 0;
    const failures = [];
    await Promise.all(Array.from({ length: WORKERS }, async () => {
        while (next < jobs.length) {
            const job = jobs[next++];
            try {
                await worker(job);
            } catch (error) {
                failures.push(error.message);
            }
            done += 1;
            if (done % 50 === 0) {
                save();
                console.log(`${label}: ${done}/${jobs.length}`);
            }
        }
    }));
    save();
    if (failures.length) {
        console.error(`${label}: ${failures.length} failed, run again to retry. ${failures[0]}`);
        process.exitCode = 1;
    }
}

function parsePrice(text) {
    const value = Number(String(text || '').replace(/[$,]/g, ''));
    return Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : null;
}

async function fetchPage(start) {
    const query = [{
        appid: 730, strQuery: '', filters: {}, price: { eCurrency: 1 }, accessoryFilters: {},
        sort: 1, direction: 1, start, count: PAGE_SIZE
    }];
    const url = `${MARKET}/actions?q=Search&qp=${encodeURIComponent(JSON.stringify(query))}`;
    const { data } = await request(searchLane, url, { 'x-valve-request-type': 'queryAction' });
    if (data?.eResult !== 1) throw new Error(`Unexpected search result at ${start}`);
    state.total = data.total_count;
    for (const result of data.results) {
        const price = result.eCurrency === 1 ? parsePrice(result.strMinSellSubtotal) : null;
        if (price) state.prices[result.strHash] = price;
        const group = result.asset_description?.market_bucket_group_id;
        if (group) state.groups[group] = result.asset_description.market_bucket_group_name;
    }
    state.pages[start] = data.results.length;
}

// The list already has the exact price when an entry carries the group's own name.
// Skins, knives, gloves and music kits have further variants behind it.
function needsExpanding(name) {
    if (name.startsWith('Sealed Graffiti')) return false;
    return !(name in state.prices) || name.startsWith('★') || name.startsWith('Music Kit');
}

async function expandGroup(id) {
    const data = await request(groupLane, `${MARKET}/listings/730/${id}`, {
        'x-valve-request-type': 'routeData',
        'x-valve-loader-index': '3'
    });
    if (!Array.isArray(data?.buckets)) throw new Error(`No price list for ${state.groups[id]} (${id})`);
    for (const bucket of data.buckets) {
        const cents = Number(bucket.min_price);
        if (cents > 0 && String(bucket.strPrice).startsWith('$')) state.prices[bucket.bucket_id] = cents / 100;
    }
    state.expanded[id] = data.buckets.length;
}

const pendingPages = () => Array.from({ length: Math.ceil(state.total / PAGE_SIZE) }, (_, index) => index * PAGE_SIZE)
    .filter(start => !(start in state.pages));
const pendingGroups = () => Object.keys(state.groups)
    .filter(id => !(id in state.expanded) && needsExpanding(state.groups[id]));

if (state.total === null) await fetchPage(0);
// Groups found by an earlier run can be expanded while the remaining pages load.
await Promise.all([
    runPool(pendingPages(), fetchPage, 'pages'),
    runPool(pendingGroups(), expandGroup, 'groups')
]);
await runPool(pendingGroups(), expandGroup, 'new groups');
if (process.exitCode) process.exit();
state.finished_at = new Date().toISOString();
save();
console.log(`${Object.keys(state.prices).length} Steam prices saved to ${OUTPUT}`);
