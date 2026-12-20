/**
 * Prints or applies the Storage RLS policy SQL for the chat-uploads bucket.
 *
 * Run: `npx tsx scripts/setup-storage-rls.ts`
 * Apply after deploying the guarded upload route:
 * `npx tsx scripts/setup-storage-rls.ts --apply`
 *
 * Supabase deliberately restricts policy changes on storage.objects to an
 * owner-level actor. If the configured database role cannot change these
 * policies, run the printed SQL through the Supabase Dashboard SQL Editor.
 *
 * To apply these once: open the Supabase Dashboard, go to the SQL Editor,
 * paste the block below, and run it. (Or Storage > Policies > New policy.)
 *
 * Paths are "{userId}/{chatId}/{uuid}.{ext}", so folder[1] is the owner id.
 * Browser sessions may read/delete only their own files. New uploads must
 * use the guarded server route, which checks ownership and reserves quota
 * before writing through the protected server storage client.
 */

import "dotenv/config";
import postgres from "postgres";

const SQL = `
-- Structura: chat-uploads bucket access, scoped to each user's own folder.
-- Paste into Supabase Dashboard > SQL Editor and run once.

drop policy if exists "chat_uploads_insert" on storage.objects;
drop policy if exists "chat_uploads_server_insert" on storage.objects;
drop policy if exists "chat_uploads_server_update" on storage.objects;
drop policy if exists "chat_uploads_select" on storage.objects;
drop policy if exists "chat_uploads_delete" on storage.objects;

-- Restrictive also closes any broader legacy permissive INSERT policy.
-- The service_role used by the guarded route bypasses RLS.
create policy "chat_uploads_server_insert" on storage.objects
  as restrictive for insert to anon, authenticated
  with check (bucket_id <> 'chat-uploads');

-- Existing objects cannot be overwritten or moved into this bucket through
-- a broader legacy UPDATE policy either.
create policy "chat_uploads_server_update" on storage.objects
  as restrictive for update to anon, authenticated
  using (bucket_id <> 'chat-uploads')
  with check (bucket_id <> 'chat-uploads');

create policy "chat_uploads_select" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'chat-uploads'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

create policy "chat_uploads_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'chat-uploads'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );
`;

async function apply() {
  const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
  if (!url) throw new Error("No database connection configured");
  const sql = postgres(url, {
    prepare: false,
    max: 1,
    connect_timeout: 10,
    connection: { statement_timeout: 15000 },
  });
  try {
    await sql.begin(async (tx) => {
      await tx.unsafe(SQL);
    });
    console.log("Chat Storage writes now require the guarded server route.");
  } finally {
    await sql.end({ timeout: 1 });
  }
}

if (process.argv.includes("--apply")) {
  apply().catch((error: unknown) => {
    const code =
      typeof error === "object" && error && "code" in error
        ? String(error.code)
        : "unknown";
    console.error(
      `Storage policy update failed (${code}). No policy changes were committed.`,
    );
    process.exitCode = 1;
  });
} else {
  console.log(SQL);
}
