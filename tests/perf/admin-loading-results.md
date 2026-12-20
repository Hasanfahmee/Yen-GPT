# Admin loading and recovery changes

The weekly analytics and stored admin data are retained. No live database writes, schema migration, commit or push were performed for this change.

## Implemented behavior

| Change | Effect | Verified difference |
| --- | --- | --- |
| Management opens first; Analytics has its own tab | Professor access and course controls do not wait for analytics | Initial analytics reads: 1 → 0 |
| Combined management refresh; consolidated lists | Fewer sequential database/network round trips | Populated refresh: 2 → 1 HTTP requests; 9 → 3 app database statements, including proxy rate limits, excluding auth transport |
| Lazy chart component and retained tab state | Charts load when needed; changing tabs preserves forms, selected metrics and the snapshot | Switching back to loaded Analytics makes no new request |
| Coalesced concurrent analytics reads | Overlapping authorized requests share one snapshot operation in each process | Tests verify one operation for overlapping reads; subsequent refreshes read fresh data |
| Isolated read-only analytics connection | A stalled analytics connection cannot occupy a slot in the shared app pool | Six-second statement timeout, eight-second overall executor deadline, forced socket cleanup; no query retry |
| Separate refresh, retry and error state | Management remains available if analytics fails; previous data stays visible | Browser checks cover failed refreshes, pending analytics, tab switching and manual retry |
| Bounded browser requests and explicit write uncertainty | A stalled request stops showing as pending; a timed-out write is not automatically retried | Fifteen-second browser request deadline including response body; unmount aborts pending requests |
| Mint selected tab, keyboard navigation, mobile layouts | Clear selection in both themes and usable keyboard/touch controls | Light/dark desktop/mobile browser checks |
| Final feedback polish | Management confirms a successful refresh; Analytics shows its UTC snapshot time near Refresh and explicitly explains retained data after failure | Refresh/state checks plus four final theme/width visual checks |

The analytics eight-second deadline starts after authentication and proxy rate-limit work. It is not an eight-second guarantee for the entire HTTP request. Client aborts end the browser wait but do not prove a write was cancelled on the server. Writes therefore explain that their outcome is unconfirmed and advise refreshing before retrying.

The isolated reader pays connection, authentication and transaction setup for each actual analytics operation (BEGIN READ ONLY, SET LOCAL timeout, analytics query, COMMIT). This is a deliberate reliability tradeoff; it is not a claim that analytics itself is faster. SQL computation and weekly definitions are unchanged.

## Measured load

See [management benchmark](admin-management-results.md) for reproducible SQL and raw data. In the isolated 5,000-user fixture, grants changed from 4.02 to 5.05 ms and courses from 5.71 to 6.89 ms, while each list changed from three statements to one. Roughly one extra millisecond of local database work per list is exchanged for fewer database round trips. Actual page-load improvement depends on network latency and pool conditions and has not been measured against the live database.

The earlier [weekly analytics benchmark](admin-usage-results.md) still describes the analytics SQL cost: the recent-heavy 500,000-event case took about 240 ms versus 76 ms for the old totals-only query. This work does not eliminate that additional computation; it runs only when Analytics is opened or explicitly refreshed. No periodic polling, persisted aggregates, new indexes, chart package, or completed server snapshot cache were added.

The latest production build's direct-entry admin JavaScript is 100,626 gzip bytes, versus 101,944 bytes in the preceding saved analytics build (1,318 fewer bytes). This is only a manifest-based code-download comparison, not complete page traffic or a load-time measurement; framework/runtime transitive chunks are excluded. Chart code is deferred. Raw current measurements are in `admin-loading-bundles.json`.

## Verification

- 158 security/server tests pass, including authorization-before-query, private response handling, separated workloads, concurrent read sharing, exact list results, UTC weekly metrics and bounded connection cleanup.
- 14 admin browser checks pass using actual components with isolated API/data fixtures, including themes, widths, keyboard interactions, retained state, timeout recovery and no automatic write retry.
- Production build, TypeScript and scoped lint pass. The final refreshed UI strings were verified in the built client chunk.
- Local development process remains listening on 127.0.0.1:3000. This process check and isolated tests do not constitute a live authenticated latency measurement.
