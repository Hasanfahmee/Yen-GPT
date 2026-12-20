/**
 * Read-only DB sanity check. Run: `npm run db:verify`
 *
 * Confirms that:
 *   - All tables/enums exported by the schema exist
 *   - RLS is enabled on every public table, including unmodeled tables
 *   - Legacy policy counts match and server-only tables have no browser access
 *   - The auth.users → public.users trigger is installed
 *   - Subjects are seeded
 */
import "dotenv/config";
import postgres from "postgres";
import {
  expectedEnums,
  expectedPolicyCount,
  enumValueFailures,
  serverOnlyTables,
  tableSecurityFailures,
  type EnumValue,
  type TableSecurity,
} from "./db-security";

const sql = postgres(process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? "", {
  prepare: false,
  max: 1,
  connect_timeout: 10,
  connection: { statement_timeout: 10000 },
});

const ok = (msg: string) => console.log(`  \x1b[32m✓\x1b[0m ${msg}`);
const fail = (msg: string) => console.log(`  \x1b[31m✗\x1b[0m ${msg}`);

async function main() {
  let failures = 0;

  console.log("\n▸ Tables");
  const tables = await sql<TableSecurity[]>`
    select c.relname as table_name, c.relrowsecurity as rls
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
    order by c.relname
  `;
  const tableFailures = tableSecurityFailures(tables);
  for (const issue of tableFailures) {
    fail(issue);
    failures++;
  }
  if (tableFailures.length === 0)
    ok(`all ${tables.length} public tables have RLS`);

  console.log("\n▸ Policies");
  const policies = await sql<{ tablename: string; policyname: string }[]>`
    select tablename, policyname
    from pg_policies
    where schemaname = 'public'
    order by tablename, policyname
  `;
  const policyCounts = policies.reduce<Record<string, number>>((acc, p) => {
    acc[p.tablename] = (acc[p.tablename] ?? 0) + 1;
    return acc;
  }, {});

  for (const [name, expected] of Object.entries(expectedPolicyCount)) {
    const got = policyCounts[name] ?? 0;
    if (got === expected) {
      ok(`${name}: ${got} polic${got === 1 ? "y" : "ies"}`);
    } else {
      fail(
        `${name}: expected ${expected} policies, got ${got}; review policy drift`,
      );
      failures++;
    }
  }

  console.log("\n▸ Server-only Data API access");
  for (const name of serverOnlyTables) {
    if ((policyCounts[name] ?? 0) !== 0) {
      fail(`${name}: unexpected policies on a server-only table`);
      failures++;
    }
  }
  // Effective checks include inherited/PUBLIC grants and column-level grants,
  // which looking at information_schema.table_privileges alone would miss.
  const access = await sql<
    {
      table_name: string;
      role_name: string;
      table_access: boolean;
      column_access: boolean;
    }[]
  >`
    select c.relname as table_name, r.rolname as role_name,
      has_table_privilege(r.oid, c.oid,
        'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as table_access,
      has_any_column_privilege(r.oid, c.oid,
        'SELECT,INSERT,UPDATE,REFERENCES') as column_access
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    cross join pg_roles r
    where n.nspname = 'public'
      and c.relname in ${sql([...serverOnlyTables])}
      and r.rolname in ('anon', 'authenticated')
  `;
  if (access.length !== serverOnlyTables.length * 2) {
    fail("missing server-only tables or Supabase browser roles");
    failures++;
  }
  for (const row of access) {
    if (row.table_access || row.column_access) {
      fail(`${row.role_name} still has direct privileges on ${row.table_name}`);
      failures++;
    } else {
      ok(`${row.role_name}: no direct privileges on ${row.table_name}`);
    }
  }

  console.log("\n▸ Profile email protection");
  const profileAccess = await sql<{ role_name: string; can_update: boolean }[]>`
    select rolname as role_name,
      (has_table_privilege(oid, 'public.users', 'UPDATE')
       or has_any_column_privilege(oid, 'public.users', 'UPDATE')) as can_update
    from pg_roles where rolname in ('anon', 'authenticated')
  `;
  for (const row of profileAccess) {
    if (row.can_update) {
      fail(`${row.role_name}: unexpected direct profile update access`);
      failures++;
    } else ok(`${row.role_name}: profile edits require the server`);
  }
  const emailTriggers = await sql<{ tgname: string }[]>`
    select tgname from pg_trigger
    where tgrelid = 'auth.users'::regclass
      and tgname = 'on_auth_user_email_updated' and tgenabled = 'O'
  `;
  if (emailTriggers.length !== 1) {
    fail("verified email synchronization trigger missing or disabled");
    failures++;
  } else ok("verified email synchronization trigger enabled");
  const [emailDrift] = await sql<{ mismatches: number }[]>`
    select count(*)::integer as mismatches from public.users p
    join auth.users a on a.id = p.id
    where a.email is not null and p.email is distinct from a.email
  `;
  if (emailDrift.mismatches !== 0) {
    fail(`${emailDrift.mismatches} profile email mirrors differ from Auth`);
    failures++;
  } else ok("profile emails match authoritative Auth records");

  console.log("\n▸ Auth trigger");
  const triggers = await sql<{ tgname: string }[]>`
    select tgname
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'auth' and c.relname = 'users'
      and t.tgname = 'on_auth_user_created'
  `;
  if (triggers.length === 1) {
    ok("on_auth_user_created trigger installed on auth.users");
  } else {
    fail("on_auth_user_created trigger NOT installed");
    failures++;
  }

  console.log("\n▸ Seed data");
  const subjects = await sql<{ slug: string; label: string }[]>`
    select slug, label from public.subjects order by sort_order
  `;
  if (subjects.length >= 6) {
    ok(
      `${subjects.length} subjects seeded: ${subjects.map((s) => s.slug).join(", ")}`,
    );
  } else {
    fail(`expected ≥6 subjects, got ${subjects.length}`);
    failures++;
  }

  console.log("\n▸ Schema enums");
  const enums = await sql<{ typname: string }[]>`
    select t.typname from pg_type t
    join pg_namespace n on n.oid = t.typnamespace
    where t.typtype = 'e' and n.nspname = 'public'
      and t.typname in ${sql(expectedEnums)}
    order by t.typname
  `;
  if (enums.length === expectedEnums.length) {
    ok(`all ${expectedEnums.length} enums present`);
  } else {
    fail(
      `missing enums: ${expectedEnums.filter((name) => !enums.some((e) => e.typname === name)).join(", ")}`,
    );
    failures++;
  }

  const enumValues = await sql<EnumValue[]>`
    select t.typname as enum_name, e.enumlabel as value
    from pg_type t
    join pg_namespace n on n.oid = t.typnamespace
    join pg_enum e on e.enumtypid = t.oid
    where n.nspname = 'public' and t.typname in ${sql(expectedEnums)}
  `;
  const enumIssues = enumValueFailures(enumValues);
  for (const issue of enumIssues) {
    fail(issue);
    failures++;
  }
  if (enumIssues.length === 0) ok("all required enum values present");

  await sql.end();

  console.log(
    failures === 0
      ? "\n\x1b[32mAll checks passed.\x1b[0m\n"
      : `\n\x1b[31m${failures} check(s) failed.\x1b[0m\n`,
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(async (err: unknown) => {
  // Connection errors can contain endpoints or credentials; keep output inert.
  console.error(
    `Database verification failed (${err instanceof Error ? err.name : "unknown error"}).`,
  );
  await sql.end({ timeout: 1 });
  process.exitCode = 1;
});
