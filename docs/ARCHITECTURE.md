# Architecture

## Stack

Next.js 16 (App Router, React 19, TypeScript), Supabase (Auth, Postgres with pgvector, private Storage), Drizzle ORM, Vercel AI SDK with Google Gemini for generation and embeddings.

The synopsis lists Python, FastAPI, React and a vector database such as Chroma or FAISS. The delivered system uses an equivalent architecture on the stack the existing codebase was built on: a TypeScript server instead of FastAPI, and pgvector inside Postgres instead of a separate vector store. Retrieval-augmented generation, source-grounded answers and the tutoring flow are implemented as the synopsis describes.

## Two subsystems on one platform

```
Student browser
   |
   |-- Reasoning tutor ------ /session/*, /chat -----> guided.ts / chat.ts ----> Gemini
   |                                                     (five steps, hints, Socratic chat)
   |-- College assistant ---- /college/* ------------> answer.ts / retrieve.ts
                                                          |            |
                                                          |            +-- Postgres: college_chunks
                                                          |                 (tsvector keyword index + pgvector embeddings)
                                                          +--> Gemini (grounded JSON answer)
Staff browser -- /college/manage --> documents.ts / content.ts --> indexing.ts --> college_chunks
                                           |
                                           +--> Supabase Storage bucket "college-documents" (private)
```

## Five-step reasoning flow

- Steps are fixed in `src/lib/guided.ts`: prior knowledge, locate difficulty, explore approaches, find the principle, teach back.
- `generateMove` writes one question per step. The system prompt forbids stating the answer, solving any part of the problem, praising or summarising, and treats student text as data.
- The subject (Math, Physics, Code, Essays, Any) changes how a concrete attempt is framed, never what the tutor reveals.
- Hints (`POST /api/session/[id]/hint`) escalate over three levels per step, are stored in `hints`, count toward `sessions.hints_used`, and are capped. The reasoning record states how many hints were requested.
- A student can leave Guided at any time. `continue-chat.ts` creates a Socratic chat seeded with the problem, completed steps, and the open question.
- Ending a session writes the reasoning record: the model summarises what the student did, and the page also shows every question, answer, hint and revision verbatim.

## College assistant

**Ingestion.** Staff upload a PDF, .txt or .md directly to a private storage bucket through a signed URL, then `finalize` extracts text (PDFs by page with `unpdf`, Markdown by heading), splits it into overlapping passages, stores them, and embeds them. Notices, FAQs, contacts and college facts are indexed the same way when saved. If embeddings fail, the text is still keyword-searchable and can be embedded later from Manage.

**Retrieval.** Keyword candidates (`to_tsquery`, OR of prefix terms, `ts_rank_cd`) and vector candidates (cosine distance under a threshold) are fused with reciprocal-rank fusion. Documents that are not `ready` are never returned. Either half can be empty and the other still answers.

**Answering.** The top eight passages are numbered and given to the model with strict rules: answer only from sources, copy numbers exactly, refuse personal-record questions, prefer the later source on conflict, return JSON `{sufficient, answer, citations}`.

**Grounding checks, in code, after the model replies.**

1. Output must parse as the expected JSON, otherwise the reply is the standard refusal.
2. Citations that do not point at a source the model was shown are removed.
3. A "sufficient" answer with no valid citation is treated as insufficient.
4. If retrieval returns nothing, the model is not called.
5. Sources shown to the student come from the database rows, never from model text.

Refusals include the college office contacts.

## Security and privacy

- All `college_*` tables have RLS enabled with no policies and `REVOKE ALL` for `anon` and `authenticated`. They are reached only by server code (verified in `tests/college/retrieve-db.test.ts` and `scripts/db-security.ts`).
- Staff routes return 404 to non-staff. Staff are `ADMIN_EMAILS` plus `COLLEGE_STAFF_EMAILS`.
- Uploaded files are private; students open them through a one-hour signed URL after sign-in.
- Questions and search queries are rate limited per user, counted against the daily AI budget, and screened for control-text injection.
- The assistant does not persist conversations. Question text is not written to logs, only status and counts.
- The assistant reads no personal records.

## Limits to know about

- Scanned PDFs with no text layer fail with a clear message; OCR is not included.
- Answer quality depends on the documents uploaded. Outdated or conflicting documents produce outdated or conflicting answers; give documents effective dates and delete superseded ones.
- Only PDF, text and Markdown are accepted. Word and PowerPoint files should be exported to PDF first.
