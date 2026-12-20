# Admin weekly analytics: isolated load check

This records the initial analytics implementation and its bundle/test measurements. The later [admin loading changes](admin-loading-results.md) move analytics behind an on-demand tab and isolate its database connection. The SQL measurements below remain applicable to the analytics query; the initial-load description, bundle sizes and validation counts are historical.

Run: `node --import tsx tests/perf/admin-usage.ts`

Measured locally with Node 24.20.0 and PGlite, fixed historical-case clock 2026-09-23 12:00 UTC and recent-heavy clock 2026-09-27 23:59 UTC. Each case uses two warmup pairs followed by seven alternating baseline/new measurements. Times include query construction, embedded database execution and result mapping. Data includes historical and recent events, repeated users, existing production-style `(user_id, created_at)` and `(chat_id, created_at)` indexes, and ancillary dashboard tables. No production database, network requests or writes were used.

| Fixture | Before median (range), ms | After median (range), ms | JSON payload |
| --- | --- | --- | --- |
| 100 users; 10,000 usage events; 10,000 messages; historical spread | 2.00 (1.93–2.06) | 2.32 (2.14–2.71) | 297 → 1,299 bytes |
| 5,000 users; 500,000 usage events; 300,000 messages; 180-day spread | 72.21 (69.14–90.83) | 48.21 (45.33–56.70) | 314 → 1,347 bytes |
| 5,000 users; 500,000 usage events; 300,000 messages; recent 14-day spread | 76.15 (75.66–87.26) | 239.90 (237.68–242.06) | 319 → 1,450 bytes |

The new query adds seven daily points and two weekly summaries. Small-case overhead is approximately 0.33 ms; the historical large-case median drops approximately 33.2%. Both implementations issue one SQL statement, with no per-day round trips. `EXPLAIN ANALYZE` shows usage-event base-table scans decrease from three to one in all three cases; the message base-table scan remains one. Recent usage is grouped by UTC day and user once, then reused for daily and weekly aggregates.

**Load warning:** the recent-heavy case adds approximately **164 ms (3.15× the baseline query time)**. Its snapshot is Sunday 2026-09-27 at 23:59 UTC, so almost two complete weeks of events contribute to the comparison. Unlike the historical distribution, most of the 500,000 events need grouping. This is meaningful additional database work for the added analytics, not a universal performance improvement. It remains a single on-demand query, but repeated/concurrent dashboard loads at this scale warrant production measurement.

These embedded PostgreSQL fixtures do not establish production latency, pool behavior under concurrent requests, cold-cache behavior, or performance for every event distribution. The existing indexes do not lead with the global date filter, so large historical tables still require a sequential scan. A date-first index may help historical data but is unlikely to remove the recent-heavy grouping cost when almost every event qualifies. Potential followups include profiling aggregate sort/hash work and comparing equivalent aggregate shapes; no caching, freshness change, index migration or persisted summary was introduced. A production-scale query plan and telemetry are needed before selecting a mitigation.

The preserved pre-change implementation is `admin-usage-baseline.ts`. New-user counting intentionally changes from a rolling seven-day window to the current Monday-start UTC calendar week; current and previous analytics also exclude events at or after their snapshot cutoff. Those correctness changes mean the new payload is not expected to be identical to the old payload.

Raw output for the reported run: `admin-usage-results.jsonl`. Fixtures and clock are deterministic; timing varies with host load.

## Final query-shape investigation

Three equivalent alternatives were checked with exact output comparisons across all three deterministic fixtures. None was adopted.

| Shape | Small median | Historical large median | Recent-heavy median |
| --- | --- | --- | --- |
| Current user/day aggregation (raw-alternative run) | 2.22 ms | 44.33 ms | 238.75 ms |
| Materialized raw recent events | 2.08 ms | 43.63 ms | 504.87 ms |
| Inlined raw recent events | 2.65 ms | 66.32 ms | 667.62 ms |
| Current user/day aggregation (rollup run) | 2.35 ms | 45.41 ms | 249.19 ms |
| Additional per-user totals rollup | 2.38 ms | 46.71 ms | 238.49 ms |

The original recent-heavy hash aggregate had 70,000 user/day groups, one hash batch and no disk spill. Its subsequent distinct-user sort used an external merge with 3,432 KB of disk space. Raw variants sorted 250,048/499,950 rows and spilled 9,312/18,608 KB, explaining their regression. The narrow rollup removed the distinct sort with a 5,000-row hash aggregate (one batch, no disk), but its recent-heavy timing range (232–272 ms) overlapped the original (238–308 ms), with slight regressions in the other scenarios. The evidence was insufficient for another production query change.

Compact raw measurements and plan details are saved in `admin-usage-alternatives.jsonl` and `admin-usage-rollup-results.jsonl`. Experimental implementations were removed; the runnable benchmark continues to compare the preserved pre-feature baseline with the final application query. No global database memory settings were changed. The retained worst-case finding remains approximately 240 ms versus 76 ms locally, not a claim of universal speed improvement.


## Browser load and interaction verification

The production admin route's direct-entry JavaScript totals **98,426 → 101,944 gzip bytes**, an increase of **3,518 bytes (3.6%)** for the weekly overview and management polish. This is a code-download measurement, not a page-load-time change. The manifest method excludes framework/runtime transitive chunks and is not a complete page network budget. Raw route results are in `admin-ui-bundle-results.json`; the sampled chat, reading, portfolio and sign-in direct-entry JavaScript totals were unchanged. Shared CSS was not measured separately.

The charts use HTML/CSS and React already present in the app. No chart library, new analytics tracking, AI calls, background polling or persistent analytics cache was introduced. Seven daily points are computed in the existing server snapshot; selecting metrics/days and filtering management lists needs no requests. Explicit refresh reads the existing admin endpoints. Browser tests advanced the clock two minutes and confirmed no recurring requests.

The UI now includes weekly summaries, same-elapsed-period comparisons, an interactive daily chart, exact counts on keyboard/touch selection, clear future-day and zero-baseline states, professor/course search and status filters, themed form fields, an updated loading view, and refresh recovery that retains the previous snapshot on failure. These are usability improvements; no numeric usability-speed claim is made.

Validation: production build and TypeScript pass, lint passes, 142 security tests pass, and all 9 admin browser checks pass. Browser checks use the real components with isolated data/API fixtures, covering light/dark desktop/mobile, filtering, keyboard chart interaction, zero activity, destructive-action confirmation/failure, refresh retry and no polling. No live admin data was modified during testing. Nothing was committed or pushed.
