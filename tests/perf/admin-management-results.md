# Admin management query consolidation

Run: `node --import tsx tests/perf/admin-management.ts`

Isolated PGlite fixture: 5,000 users, 200 grants, 2,000 courses, 20,000 memberships and 10,000 materials. Relevant indexes mirror the application: primary keys, unique grant email, course owner, unique membership `(course_id,user_id)`, membership user and material course. Unused fields are omitted, so this is not a production-size row-layout simulation. No application credentials, network requests or live database access are used.

Seven alternating warm measurements after two warmup pairs, including query construction, embedded database execution and result mapping:

| List | Statements before → after | Local median before → after | Local range before / after |
| --- | --- | --- | --- |
| Grants | 3 → 1 | 4.02 → 5.05 ms | 3.59–4.97 / 4.91–5.39 ms |
| Courses | 3 → 1 | 5.71 → 6.89 ms | 5.10–6.32 / 6.75–7.51 ms |

Exact output parity is asserted before timing. Separate security tests cover missing accounts, mixed-case email matching, revoked grants, active-only course totals, empty lists, stable newest-200 course selection, ISO dates and independent membership/material totals.

The consolidation **does not reduce local SQL execution time in this fixture**: it adds roughly one millisecond per list. Its measured benefit is reducing each list from three sequential database requests to one. Any user-visible latency benefit depends on the real database/network round-trip time and pool conditions, which this test does not measure. Query count is not a substitute for measuring production response latency.

The final grant query restricts normalized account lookup and active-owner aggregation to accounts represented by grants. The course query separately aggregates memberships and files within the selected newest 200 courses, avoiding count multiplication. The preserved baseline is `admin-management-baseline.ts`; raw final measurements are `admin-management-results.jsonl`.

With the independently tested management endpoint and proxy, a populated management Refresh changes from two HTTP requests and nine app database statements (six list reads, one analytics read, two rate-limit writes) to one HTTP request and three statements (two list reads, one rate-limit write). Analytics is opt-in and excluded from that management comparison; Supabase authentication transport is also excluded.
