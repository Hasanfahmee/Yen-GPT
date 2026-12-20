# Yen GPT

**Reason it through.** Yen GPT is a Socratic learning tutor plus a college information assistant, built for the MSc project *Yen GPT*.

- **Reasoning tutor.** Bring a problem in Math, Physics, Code, Essays or any subject. Yen GPT guides you through five steps (What do you know? Where is it hard? What could you try? Find the principle. Teach it back) with hints on request and no direct answers, a free-form Socratic chat you can switch to at any time, and a reasoning record that keeps your whole journey.
- **College assistant.** Universal search and an AI assistant over a college's published documents, notices, FAQs and contacts. Every answer cites its source, and it refuses when the documents do not cover a question or when it would need a student's personal records. Staff manage content at `/college/manage`.

Docs: [setup](docs/SETUP.md) · [module traceability](docs/MODULES.md) · [architecture](docs/ARCHITECTURE.md) · [evaluation](docs/EVALUATION.md) · [user guide](docs/USER_GUIDE.md) · [demo script](docs/DEMO_SCRIPT.md) · [GitHub upload guide](docs/GITHUB_UPLOAD.md) · [synopsis and viva slides](docs/project-documents/)

Quick start: `npm install`, configure `.env` (see `.env.example`), `npm run db:migrate`, `npm run seed:college`, `npm run dev`.

The sample college data in `data/college-sample` is fictional. Replace it with authorised documents before real use.

---

# Yen GPT

A Socratic AI tutor designed to guide your thinking with questions rather
than give the answer.

- **Guided** works a topic toward a goal through a sequence of thinking moves,
  then writes a proof card of what you reasoned out.
- **Chat** is a free-form Socratic tutor with streaming replies and file
  upload.
- **Reading** takes you through one document at a time, asking what it argues
  and what you make of it.

Built for instructors: courses, materials, per-course guidance, and a view of
how a class is reading.

## Stack

Next.js 16 (App Router) + React 19 + TypeScript, Tailwind CSS v4, Drizzle over
Supabase Postgres, Supabase Auth and Storage, Vercel AI SDK with Google Gemini.

## Getting started

You will need a Supabase project and a Gemini API key.

```bash
npm install
cp .env.example .env          # only if .env does not already exist; fill in the values
npm run db:migrate
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) and create an account.

`.env.example` lists the configuration variables. File uploads also need a one-time
storage setup:

```bash
npx tsx scripts/setup-storage.ts
npx tsx scripts/setup-storage-rls.ts   # prints SQL to paste into Supabase
```

## Scripts

| Command                 | What it does                                         |
| ----------------------- | ---------------------------------------------------- |
| `npm run dev`           | Dev server on :3000                                  |
| `npm run build`         | Production build                                     |
| `npm run typecheck`     | TypeScript, no emit                                  |
| `npm run lint`          | ESLint                                               |
| `npm run db:migrate`    | Apply migrations                                     |
| `npm run db:verify`     | Check live schema security (read-only)               |
| `npm run test:security` | Run security regression tests in isolated PostgreSQL |
| `npm run eval`          | Prompt eval harness                                  |
| `npm run test:e2e`      | Playwright E2E tests                                 |
