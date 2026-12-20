/** Isolated comparison only: no application DB, credentials or network. */
import { performance } from "node:perf_hooks";
import { mock } from "node:test";
import { adminUsageFixture } from "./admin-usage-fixture";

async function main() {
  mock.timers.enable({ apis: ["Date"], now: new Date("2026-09-23T12:00:00Z") });
  const median = (values: number[]) =>
    [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
  for (const [name, users, events, messages] of [
    ["small", 100, 10_000, 10_000],
    ["large", 5_000, 500_000, 300_000],
    ["recent-heavy", 5_000, 500_000, 300_000],
  ] as const) {
    const recentHeavy = name === "recent-heavy";
    const snapshotTime = recentHeavy
      ? "2026-09-27T23:59:00Z"
      : "2026-09-23T12:00:00Z";
    mock.timers.setTime(new Date(snapshotTime).getTime());
    const historySeconds = (recentHeavy ? 14 : 180) * 86400;
    const seedEnd = new Date(
      new Date(snapshotTime).getTime() - 1000,
    ).toISOString();
    const ctx = await adminUsageFixture();
    try {
      await ctx.pg.exec(`
      insert into users select md5(g::text)::uuid, '${seedEnd}'::timestamptz - ((g * 997) % ${historySeconds}) * interval '1 second' from generate_series(1,${users}) g;
      insert into usage_events select md5((g % ${users})::text)::uuid, '${seedEnd}'::timestamptz - ((g * 997) % ${historySeconds}) * interval '1 second', 400 + g % 1000, 100 + g % 500, 'chat' from generate_series(1,${events}) g;
      insert into chat_messages select md5((g % ${users})::text)::uuid, '${seedEnd}'::timestamptz - ((g * 997) % ${historySeconds}) * interval '1 second' from generate_series(1,${messages}) g;
      insert into chats select case when g % 2 = 0 then md5(g::text)::uuid else null end from generate_series(1,${users * 3}) g;
      insert into sessions select case when g % 2 = 0 then 'completed' else 'active' end from generate_series(1,${users * 2}) g;
      insert into courses select 'active' from generate_series(1,${Math.max(10, users / 10)}) g;
      insert into course_members select md5(g::text)::uuid from generate_series(1,${users}) g;
      insert into course_materials select 1000000 from generate_series(1,100) g;
      insert into chat_attachments select 100000 from generate_series(1,${users}) g;
      analyze;
    `);
      for (let i = 0; i < 2; i++) {
        await ctx.baseline.adminUsageSnapshot();
        await ctx.current.adminUsageSnapshot();
      }
      const candidates = {
        before: ctx.baseline,
        after: ctx.current,
      };

      const timings = {
        before: [] as number[],
        after: [] as number[],
      };
      const payloads: Record<string, number> = {};
      for (let i = 0; i < 7; i++)
        for (const key of (i % 2
          ? ["after", "before"]
          : ["before", "after"]) as Array<keyof typeof candidates>) {
          const start = performance.now();
          const result = await candidates[key].adminUsageSnapshot();
          timings[key].push(performance.now() - start);
          payloads[key] = Buffer.byteLength(JSON.stringify(result));
        }
      const plans: Record<string, unknown> = {};
      for (const key of ["before", "after"] as const) {
        await candidates[key].adminUsageSnapshot();
        const query = ctx.queries.at(-1)!;
        const explained = await ctx.pg.query<Record<string, unknown>>(
          `explain (analyze, format json) ${query.sql}`,
          query.params,
        );
        const scans: string[] = [];
        const aggregates: unknown[] = [];
        function visit(value: unknown) {
          if (!value || typeof value !== "object") return;
          if (
            "Node Type" in value &&
            ["Aggregate", "Sort"].includes(
              String(Reflect.get(value, "Node Type")),
            )
          )
            aggregates.push(
              Object.fromEntries(
                [
                  "Node Type",
                  "Strategy",
                  "Actual Total Time",
                  "Actual Rows",
                  "HashAgg Batches",
                  "Disk Usage",
                  "Sort Method",
                  "Sort Space Used",
                  "Sort Space Type",
                ]
                  .filter((key) => key in value)
                  .map((key) => [key, Reflect.get(value, key)]),
              ),
            );
          if ("Relation Name" in value)
            scans.push(
              `${Reflect.get(value, "Node Type")}:${Reflect.get(value, "Relation Name")}`,
            );
          for (const child of Object.values(value))
            if (Array.isArray(child)) child.forEach(visit);
            else visit(child);
        }
        visit(explained.rows);
        plans[key] = { scans, aggregates };
      }
      console.log(
        JSON.stringify({
          name,
          users,
          events,
          messages,
          runs: 7,
          snapshotTime,
          historyDays: historySeconds / 86400,
          milliseconds: Object.fromEntries(
            Object.entries(timings).map(([key, samples]) => [
              key,
              {
                median: median(samples),
                min: Math.min(...samples),
                max: Math.max(...samples),
              },
            ]),
          ),
          payloadBytes: payloads,
          scans: plans,
        }),
      );
    } finally {
      await ctx.pg.close();
    }
  }
  mock.timers.reset();
}
void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
