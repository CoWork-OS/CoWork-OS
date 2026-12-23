# Runtime benchmarks for December 14, 2026

The largest measured desktop improvement came from reading a long timeline. Median time from selecting a task to receiving timeline data fell from **176.0 ms to 21.5 ms (8.19×)** in a matched repository comparison. With all four changes together, the final fixture reached **24.6 ms at p50 and 47.6 ms at p95**. These measurements cover local data delivery. They do not measure final paint, model generation or end-to-end task completion.

## Desktop task switching

Each production Electron launch used a fresh synthetic profile with four tasks. Task 01 held 2,000 events and the others held eight each. The fixture selected tasks 04 through 01 twice. Three alternating pairs varied only the database repository implementation for filtered event reads and indexing, before later startup changes.

| Median timeline data time per launch | Pair 1 | Pair 2 | Pair 3 | Median of medians |
| --- | ---: | ---: | ---: | ---: |
| Before | 176.0 ms | 172.3 ms | 176.0 ms | 176.0 ms |
| After | 17.3 ms | 22.6 ms | 21.5 ms | 21.5 ms |

The final combined run completed all eight switches. With eight samples, p95 is the slowest sample. First rows can include cached content. One earlier startup run missed the first-click budget.

| Combined run | p95 | Budget |
| --- | ---: | ---: |
| Timeline data received | 47.6 ms | 75 ms |
| First rows available | 100.8 ms | 125 ms |

On a separate 24-task fixture with short histories, eight distinct selections reduced `task:get` calls from 16 to 8. Median data time went from 19.5 to 20.3 ms. Fewer calls did not produce a measurable latency win there.

## Reading the component results

These are local synthetic workloads on macOS with Node.js 24.24.0. The four branches share base `0c57a1a70`. Each row compares the saved baseline for that change (sometimes an earlier optimization pass) with the combined replay. The tables use elapsed milliseconds and divide before by after. **Below 1× means slower.** Ratios cannot be multiplied or extrapolated to the whole app.

Sampling varied by workload. For example, stream and event seek comparisons used four warmups and 11 alternating timed samples, while skill discovery used one warmup. Some runs overlapped builds. Small differences may reflect noise.

### [#1087](https://github.com/CoWork-OS/CoWork-OS/pull/1087) · Sessions, event history and memory

Commit `2f3fd5f16` narrows history reads, reuses prepared SQLite statements and seeks directly to events by ID or alias. Filtered reads defer legacy conversion writes to full history reads. Progress tracking avoids repeated scans, and memory recall limits ranking work to the best matches.

| Workload | Before (ms) | After (ms) | Speedup |
| --- | ---: | ---: | ---: |
| Refresh session contract, 10,000 items | 59.999 | 0.3275 | 183.20× |
| Progress with recent plan, 10,000 events | 67.45 | 0.62225 | 108.40× |
| Progress with old plan, 10,000 events | 63.164 | 28.302 | 2.23× |
| Hybrid recall, release checklist, 20,000 items | 5.969 | 2.192 | 2.72× |
| Markdown recall, 5,000 items | 21.893 | 3.086 | 7.09× |
| Latest plan, 20,000 events | 3.43496 | 0.06917 | 49.66× |
| Wide resume tail | 0.46562 | 0.501 | 0.93× |
| Jump to early event, 64 of 20,000 rows | 3.2185 | 0.19458 | 16.54× |
| First page, 20,000 events | 0.17067 | 0.15038 | 1.13× |
| Recent event detail | 1.92654 | 0.01308 | 147.29× |
| Early event detail | 0.03913 | 0.01192 | 3.28× |
| Older page with legacy cursor | 0.97563 | 0.13108 | 7.44× |
| Child history, every event changes files | 0.23804 | 0.26483 | 0.90× |
| Child history, every tenth event changes files | 0.31996 | 0.26675 | 1.20× |

Building the alias index took 5.63 ms for 28,060 events with 276 alternate IDs. A 300-insert rollback went from 39.876 to 38.757 ms, reversing an earlier 37.81 to 38.31 ms result. Write performance was inconclusive.

### [#1088](https://github.com/CoWork-OS/CoWork-OS/pull/1088) · Provider streams and context

Commit `e4338a884` shares a UTF-8 line buffer across readers to avoid rescanning long partial lines. It defers hashing incompatible reasoning blocks and reduces work in transcript compaction and cost queries. The largest stream gains came from one 1 MiB ASCII message arriving in 4 KiB chunks. Short-message tests used 1,000 messages of 128 characters in 1 KiB chunks.

| Workload | Before (ms) | After (ms) | Speedup |
| --- | ---: | ---: | ---: |
| Azure SSE, long message | 16.25592 | 0.26004 | 62.51× |
| MCP HTTP SSE, long message | 36.96387 | 0.71467 | 51.72× |
| MCP stdout, long message | 18.636 | 0.62379 | 29.88× |
| Azure SSE, short messages | 0.293 | 0.19321 | 1.52× |
| MCP HTTP SSE, short messages | 0.781 | 0.50212 | 1.56× |
| MCP stdout, short messages | 0.35925 | 0.349 | 1.03× |
| Foreign reasoning, 120 × 4,096 characters, no new binding | 0.63542 | 0.00423 | 150.22× |
| Same reasoning with new binding | 0.57625 | 0.57485 | 1.00× |
| Hard compaction, 32 edits | 2.885 | 0.574 | 5.03× |
| Hard compaction, small chat | 0.018 | 0.019 | 0.95× |

### [#1089](https://github.com/CoWork-OS/CoWork-OS/pull/1089) · Skills, workspace search and CSV tools

Commit `b95701c36` shares environment discovery within a catalog, skips the initial skill debounce, filters filenames before reading contents and reuses parsed CSV data. Local, guest and gateway catalog hashes matched. Search benefited most when filename filters excluded most files.

| Workload | Before (ms) | After (ms) | Speedup |
| --- | ---: | ---: | ---: |
| First discovery, 154 bundled skills | 109.71 | 7.129 | 15.39× |
| Grep, 3,000 files, 60 matching *.test.ts filenames | 443.49 | 75.22 | 5.90× |
| Grep, 3,000 files, no filename matches | 413.86 | 39.93 | 10.36× |
| Disk content-only search, 80 files | 18.68 | 19.042 | 0.98× |
| Absent literal, 20 logs of 50,000 short lines | 113.216 | 52.028 | 2.18× |
| Read and summarize 4,000 orders | 12.55342 | 2.18525 | 5.74× |
| Same orders with grouped report check | 22.8705 | 6.27071 | 3.65× |

### [#1090](https://github.com/CoWork-OS/CoWork-OS/pull/1090) · Renderer, timelines and diffs

Commit `dbd0a35d7` updates a compact view of streamed events, reuses task data and diff work, and avoids repeated scans when grouping events and comparing citations. Resolving syntax aliases reduced the grammar candidates from 23 to 13.

| Workload | Before (ms) | After (ms) | Speedup |
| --- | ---: | ---: | ---: |
| 1,200 mixed events, 100 stream updates | 13.786 | 8.472 | 1.63× |
| 1,200 mixed events, 100 new rows | 31.587 | 8.294 | 3.81× |
| 10 grep and 850 mixed events, 100 stream updates | 51.168 | 5.049 | 10.13× |
| Team view, 30 roles, 40 jobs, 300 tasks | 15.339 | 0.709 | 21.63× |
| Archive server render, 200 sessions | 7.69 | 1.759 | 4.37× |
| Citation comparison, 200 rows | 57.9628 | 4.6964 | 12.34× |
| Status groups and approvals, 10,000 events | 11.53396 | 3.85146 | 2.99× |
| Ordinary Markdown, 1,000 lines | 0.17158 | 0.05312 | 3.23× |
| Syntax detection, 6,389 log characters | 13.15817 | 6.18442 | 2.13× |
| Review diff, 2,000 lines, separated edits | 106.0859 | 0.9282 | 114.29× |
| Review diff, single edit | 0.3604 | 0.2063 | 1.75× |

## Verification and reproduction

On the combined tree, 2,190 targeted tests in 147 files and 377 supplemental tests in 23 files passed after allowing macOS uptime access for the rerun. The performance fixtures covered 35 tests. All 13 local benchmark scripts completed. Renderer type checking, Electron, daemon and CLI TypeScript builds, the production Vite build, lint, changed-file formatting and Gitleaks passed locally.

Each branch also passed its changed tests independently against the common base. Counts were 416 for #1087, 266 for #1088, 461 for #1089 and 432 for #1090. Suites overlap. See the linked PRs for current CI results.

To exercise the combined changes, start from the common base with all four code PRs applied. Use Node.js 24, installed dependencies and a desktop session. Run from the repository root.

```sh
npm run qa:perf:fixtures
npm run qa:perf:profile -- --mode=prod --profile-mode=fixture --fixture-task-count=4 --fixture-event-count=2000 --fixture-turn-count=150 --switches=8 --require-desktop
```

The recorded run used a fresh production build with `--no-build` and a temporary profiler copy that bound remote debugging to `127.0.0.1` and selected the loaded `/dist/renderer/index.html` target to skip a transient window. The commands above exercise the repository fixtures and desktop workload. The one-off component scripts and saved intermediate baselines are local, so the commands cannot regenerate every table row. No live provider or production user data was used.
