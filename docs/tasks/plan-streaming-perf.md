# Plan: streaming performance (patch batching, incremental markdown)

Repo `~/src/herdr-chat`. Work on a new branch from `main` (the tree is on `feat/bg-tasks-strip` with unrelated edits; do not mix).

## Goal
Less CPU and RAM while an answer streams, in the host and in the chat mod, without changing what the chat shows.

## What the code already does (corrects the earlier guess)
- Host already batches: `Chat.schedule()` flushes at most every 50 ms (`host/chat.ts`), urgent state via `setImmediate`.
- highlight.js and mermaid are already off the host's start (`warmRender`, `host/render.ts`); closed code blocks and mermaid renders are cached by hash (`CACHE_MAX` 400).
- Mod timeline is virtualized.
- Mod splits markdown into chunks, one `TextView` per chunk, with stable ids `md-<item>-<i>` (`rich.js` `mdChunks`).

## Real suspects (from reading, NOT measured)
1. **Wire cost O(n²)**: each flush sends the whole streaming item (full `text` plus every `block`, highlighted `lines` included). A 1500-word answer is re-sent ~20×/s.
2. **Host re-split**: `render.prepare` re-runs `splitBlocks` over the whole text each flush.
3. **Mod redraw**: each patch → `store.patch` → `cx.notify()` on the whole chat view; `mdChunks` re-splits the whole text and every `TextView.markdown` of a closed chunk gets the same text again (unknown whether GPUI skips the re-parse).
4. **Bun/host RSS**: out of scope (host is ~94 MB with the `dist/` build, already switched).

## Design
**Step 0 – Measure first (gate).** Add a repeatable streaming benchmark: one scripted long answer replayed through the host (fixture, no real model), recording host CPU/RSS, bytes sent per patch, and in the mod the time per patch and per frame (existing `debug.js` trace). Decide steps 2–4 from the numbers; drop any that don't move them.

**Step 1 – Host: skip unchanged work.** In `render.prepare`, reuse the previous `splitBlocks` result for the stable prefix: only re-split from the start of the last open block. Keep the cache keys unchanged. No protocol change.

**Step 2 – Wire: append-only deltas for streaming assistant text** (only if step 0 shows bytes dominate). New patch field `append: [{ id, blockIndex, text }]` for the open tail; closed blocks are sent once. Gated by a protocol capability in `welcome` so an old mod keeps getting full items. Snapshot and resync stay full. Mod `store.js` applies the append and bumps `version` once.

**Step 3 – Mod: freeze closed markdown chunks.** In `rich.js`/`timeline.js`, cache each chunk's element by `(id, text)`; only the last open chunk changes per patch. Coalesce notifies: one `cx.notify()` per frame for a burst of records (flag on `onRecord`, flushed once).

**Step 4 – Verify and document.** Re-run step 0's benchmark, record before/after in the PR, update `CHANGELOG.md` and `docs/`.

## Task table
| # | Task | Files | Effort | Model | Group |
|---|---|---|---|---|---|
| 0 | Benchmark + baseline numbers | `tests/bench/`, `host/` (test hook only), `debug.js` | M | Opus | A |
| 1 | Host incremental split | `host/render.ts`, `host/blocks.ts`, tests | M | Sonnet | B (after 0) |
| 2 | Append deltas + capability | `host/chat.ts`, `host/server.ts`, `host/client.ts`, `store.js`, `connection.js`, protocol doc, tests | L | Opus | C (after 0, only if justified) |
| 3 | Mod chunk cache + notify coalescing | `rich.js`, `timeline.js`, `main.js` | M | Sonnet | B (after 0, parallel with 1; touches different files) |
| 4 | Re-measure, docs, changelog | `CHANGELOG.md`, `docs/` | S | Sonnet | D |

Each task owns its files; 1 and 3 can run in parallel.

## Risks
- Protocol change (step 2) must not break old mods or hosts: capability flag, full fallback, resync on any `seq` gap (already handled).
- Mod changes are UI: validated by build and tests only, NOT tested live, unless I open the chat and check streaming, selection and scroll.
- Selectable text (`.selectable(true)`) must survive a frozen chunk.

## Verify (manual, in the app)
1. Stream a long answer with headings, lists, a table and code blocks; text and spacing identical to before.
2. Select text in a finished chunk while the answer streams; selection stays.
3. Scroll up during streaming; no jump.
4. Kill the host mid-stream and reconnect; snapshot resyncs.

## Findings while executing (pivot)
- Baseline (`tests/bench/streaming.ts`, 10.8 KB answer): 227 patches, 2.83 MB on the wire (263x), host CPU ~220 ms, RSS ~127 MB. The cost was the wire, not host CPU.
- Step 2 done: deltas cut the wire to 251 KB (23x). Host CPU and RSS unchanged.
- Step 3 as planned is **already in the mod**: records of a batch are processed together and `onFlush` does one `cx.notify()` per batch (`connection.js`); finished markdown and code blocks are retained views (`syncCode`/`codeview.js`), only the open block is rebuilt per frame. Dropped.
- Step 1 (host incremental split) saves a fraction of ~210 ms CPU per long answer: not worth it before the live profile.
- Open: whether the mod is still slow in the live app. Needs a profile there (`debug.js` trace: time per patch and per frame, `syncCode` scanning the last 400 items on every patch) before touching UI code.

## Todo
- [x] 0 Benchmark and baseline
- [~] 1 Host incremental split: skipped (low value, see findings)
- [x] 2 Append deltas (wire 2.83 MB -> 251 KB)
- [~] 3 Mod chunk cache and notify coalescing: already present; dropped
- [ ] 3b Live profile of the mod while streaming; then decide (e.g. `syncCode` only on upserted items)
- [ ] 4 CHANGELOG entry
