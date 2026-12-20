# Setup

1. `npm install`
2. Copy `.env.example` to `.env` and fill in Supabase, `DATABASE_URL`, `DIRECT_URL`, `GOOGLE_GENERATIVE_AI_API_KEY`, `ADMIN_EMAILS`, and optionally `COLLEGE_STAFF_EMAILS`.
3. Enable the `vector` extension in Supabase (Database > Extensions).
4. `npm run db:migrate` (applies migrations including `0023_college_assistant`).
5. `npx tsx scripts/setup-storage.ts` (creates storage buckets; the college bucket is also created on first upload).
6. `npm run seed:college` loads the **sample** corpus for the fictional "Yen Demo College". Use `-- --reset` to wipe college content first.
7. `npm run dev`, sign up with an `ADMIN_EMAILS` address, open **College > Manage**.

## Using real college material

Replace the sample corpus. In **Manage > Documents**, upload each handbook, circular, fee structure, calendar and form guide as a PDF (or .txt/.md), choose its topic, and set an effective date. Fill **College details**, **Contacts** (mark emergency numbers) and **FAQs**, and publish notices. Only upload material the college has authorised for students. Delete superseded documents so the assistant cannot cite them.

## Scripts

| Command                            | Purpose                                   |
| ---------------------------------- | ----------------------------------------- |
| `npm run dev` / `build` / `start`  | Run the app                               |
| `npm run lint`, `npx tsc --noEmit` | Static checks                             |
| `npm run test:college`             | College unit and database tests (offline) |
| `npm run test:security`            | Existing data-access and security suite   |
| `npm run seed:college`             | Load the sample college corpus            |
| `npm run eval:college`             | Live evaluation (needs keys)              |
| `npm run eval`                     | Existing tutor prompt evaluation          |
