import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../../src/lib/db/schema";

const require = createRequire(import.meta.url);
export const source = (path: string) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
export const migration = (name: string) => source(`drizzle/${name}.sql`);

// Execute real server functions with an isolated database and explicit service
// stubs. Unknown application imports fail rather than loading .env or a client.
export function loadServer<T>(path: string, mocks: Record<string, unknown>): T {
  const code = ts.transpileModule(source(path), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  const compiledModule = { exports: {} };
  new Function("require", "module", "exports", code)(
    (name: string) => {
      if (Object.hasOwn(mocks, name)) return mocks[name];
      if (name.startsWith("@/")) throw new Error(`Unmocked service: ${name}`);
      return require(name);
    },
    compiledModule,
    compiledModule.exports,
  );
  return compiledModule.exports as T;
}

export const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const [
  alice,
  bob,
  aliceChat,
  bobChat,
  aliceMessage,
  bobMessage,
  courseId,
] = [1, 2, 3, 4, 5, 6, 7].map(id);

export async function fixture() {
  const pg = new PGlite();
  await pg.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    grant usage on schema public, auth to anon, authenticated, service_role;
    create table public.users (id uuid primary key, email text not null,
      display_name text, avatar_url text, created_at timestamptz not null default now());
    alter table public.users enable row level security;
    create type public.usage_kind as enum ('scaffold');
  `);
  for (const name of ["users_self_select", "users_self_update"]) {
    const policy = migration("0001_auth_trigger_and_rls").match(
      new RegExp(`CREATE POLICY "${name}"[\\s\\S]*?;`),
    );
    if (!policy) throw new Error(`Missing fixture policy ${name}`);
    await pg.exec(policy[0]);
  }
  for (const name of [
    "0003_light_metal_master",
    "0004_panoramic_iron_man",
    "0011_attachment_transcript",
    "0012_attachment_storage_purge",
  ])
    await pg.exec(migration(name));
  // Unrelated course prerequisites; actual server queries use the Drizzle schema.
  await pg.exec(`
    create type course_status as enum ('active', 'archived');
    create type course_role as enum ('student', 'instructor');
    create table courses (id uuid primary key, owner_id uuid not null references users(id),
      title text not null, description text not null default '', subject_slug text not null default 'other',
      join_code text not null unique, restricted boolean not null default true,
      guidance jsonb, starters jsonb, material_revision integer not null default 0,
      reading jsonb, status course_status not null default 'active',
      created_at timestamptz not null default now(), updated_at timestamptz not null default now());
    create table course_members (id uuid primary key default gen_random_uuid(),
      course_id uuid not null references courses(id), user_id uuid not null references users(id),
      role course_role not null default 'student', created_at timestamptz not null default now(), unique(course_id,user_id));
    create table course_invites (id uuid primary key default gen_random_uuid(),
      course_id uuid not null references courses(id), email text not null, invited_by uuid references users(id),
      accepted_at timestamptz, created_at timestamptz not null default now(), unique(course_id,email));
    alter table chats add column course_id uuid references courses(id);
    alter table chat_messages add column sources jsonb;
    alter table chat_attachments add column transcribe_claimed_at timestamptz;
    create table chat_upload_events (id uuid primary key default gen_random_uuid(),
      user_id uuid not null, chat_id uuid not null, storage_path text not null unique,
      size_bytes integer not null, created_at timestamptz not null default now(),
      completed_at timestamptz, cleanup_after timestamptz, deleted_at timestamptz);
    alter table chat_upload_events enable row level security;
    create table rate_limits (key text primary key, window_start timestamptz not null, count integer not null);
    grant all on all tables in schema public to anon, authenticated, service_role;
    insert into auth.users values ('${alice}', 'alice@example.test'), ('${bob}', 'bob@example.test');
    insert into public.users (id,email) select id,email from auth.users;
    insert into chats(id,user_id) values ('${aliceChat}','${alice}'), ('${bobChat}','${bob}');
    insert into chat_messages(id,chat_id,role,content) values
      ('${aliceMessage}','${aliceChat}','user','Alice message'),
      ('${bobMessage}','${bobChat}','user','Bob message');
    insert into courses(id,owner_id,title,join_code) values ('${courseId}','${bob}','Course','joincode');
  `);
  const db = drizzle(pg, { schema });
  const events: Array<{ event: string; data: unknown }> = [];
  const mocks: Record<string, unknown> = {
    "@/lib/db": { db, schema },
    "@/lib/db/schema": schema,
    "@/lib/server/audit": {
      logEvent: (event: string, data: unknown) => events.push({ event, data }),
      errorName: (error: unknown) =>
        error instanceof Error ? error.name : "UnknownError",
    },
    "@/lib/supabase/server": {
      createClient: () => {
        throw new Error("Network forbidden in tests");
      },
    },
    "@/lib/server/admin": {},
    "@/lib/server/chat-proof-availability": {
      isChatProofAvailable: async () => false,
    },
    "@/lib/server/course-materials": {
      sweepStalledMaterials: async () => 0,
      cleanupExpiredMaterialUploads: async () => 0,
    },
    "@/lib/server/course-upload-cleanup": {
      drainCourseUploadCleanup: async () => 0,
    },
    "@/lib/supabase/admin": {
      getAdminClient: () => {
        throw new Error("Network forbidden in tests");
      },
    },
    "@/lib/server/chat-upload-ledger": {
      drainChatUploadCleanup: async () => 0,
      reconcileChatUploadOrphans: async () => 0,
      tryChatUploadCleanup: async () => {},
    },
  };
  mocks["@/lib/attachments-shared"] = loadServer(
    "src/lib/attachments-shared.ts",
    mocks,
  );
  mocks["@/lib/server/attachment-security"] = loadServer(
    "src/lib/server/attachment-security.ts",
    mocks,
  );
  return { pg, db, mocks, events };
}
