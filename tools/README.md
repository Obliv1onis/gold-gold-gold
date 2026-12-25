# Data maintenance

The JSON files in `public/data/` are runtime assets. Treat them as generated
catalogues rather than hand-editing large item pools.

## Canonical workflow

1. Download the current `crates.json` from the upstream CS2 catalogue.
2. Run both catalogue syncs:

   ```bash
   npm run data:sync:cases -- --source /path/to/crates.json --write
   npm run data:sync:containers -- --source /path/to/crates.json --write
   ```
3. Run `npm run data:audit`, `npm test`, and `npm run build`.
4. Run `npm run docs:reference` to regenerate every Markdown catalogue under
   `design/reference/` from the validated runtime data.

Use `npm run docs:reference:check` in review or CI to fail when those generated
documents no longer match the JSON catalogues.

`tools/catalog/sync-cases.mjs` updates container names, images, and normal skin
pools while retaining local prices and the project's compact legacy
rare-special pools. It imports full rare-special data for newly supported
containers such as Gallery Case and Dead Hand Terminal.

`tools/catalog/sync-containers.mjs` refreshes sticker contents, rebuilds the
souvenir catalogue, and synchronizes music boxes, patch collections, and pin
capsules. Local prices, stable IDs, and bundled music-kit preview IDs are
retained when a source container can be matched. Cologne 2026 and Singapore 2026
are deliberately excluded because Valve replaced traditional capsules/packages
with direct sticker purchases and crafted souvenirs for those events.

Directly purchased items live in `public/data/market-items.json`. To add another
Major, create its reference document, register it in `DIRECT_STICKER_EVENTS` in
`tools/catalog/shared.mjs`, then run `npm run data:sync:market -- --write` and
`npm run data:sync:translations`.

## Refreshing prices

```bash
npm run data:fetch:steam-prices          # download current Steam prices
npm run data:sync:steam-prices           # skins, containers, capsules, references
npm run data:sync:market -- --write      # Major stickers and music kits
npm run docs:reference
```

The fetch step reads the lowest listing of the whole CS2 section of the Steam
Community Market. Steam limits the request rate, so it waits when told to and
can take a while. Progress is saved to the system temporary folder; run the
command again to continue after an interruption, or add `-- --fresh` to start
over. Items without a current listing keep their previous price.

## Legacy scripts

The Python files at the root of `tools/` document earlier one-off imports and
price/image patches. They are retained for provenance, but new catalogue work
should use the scripts in `tools/catalog/` so updates stay repeatable.
