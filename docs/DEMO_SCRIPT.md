# Demo script for the Phase I viva (about 5 minutes)

Run the app locally (`npm run dev`) or on a deployed URL. Sign in with an admin email so you can show staff screens. Seed the sample corpus first with `npm run seed:college`. Have a backup: screenshots, and the slides.

## Before you go in

1. `npm run seed:college` completed and `/college` shows documents, notices and contacts.
2. You can sign in, and `GOOGLE_GENERATIVE_AI_API_KEY` works (open one guided session to confirm).
3. Browser tabs ready: `/session/new`, `/college/assistant`, `/college/search`, `/college/manage`.
4. Run `npm run test:college` once to show the tests pass (22 tests, no keys needed).

## Part 1: Reasoning tutor (2 minutes)

1. `/session/new`. Choose **Math**, type: "Find the limit of (x^2 - 1)/(x - 1) as x approaches 1."
2. Step 1 "What do you know?": answer briefly. Point out the five-step tracker.
3. On step 2 press **Give me a hint** and show it nudges without giving the answer. Say: three hints per step.
4. Type "just tell me the answer" in a step and show the tutor keeps asking.
5. Press **Switch to Socratic chat** and show the open question carried over.
6. Finish a session (or open a finished one) and show the reasoning record: every question, answer, hint and revision.

## Part 2: College assistant (2 minutes)

1. `/college/assistant`: "I lost my ID card. What do I do?" Show the answer, the numbered source, open the cited document.
2. Ask "How much fee do I still owe this semester?" Show it refuses and names the office (no personal records).
3. Ask "What are the gym timings?" Show it says the documents do not cover it.
4. `/college/search`: "fine for losing ID card". Show results grouped across documents, FAQs and notices with highlighted text.
5. `/college/manage`: show the upload form and the document list (status ready, passages count). Say only staff can see this.

## Part 3: Evidence (1 minute)

- Module traceability: `docs/MODULES.md`.
- Tests: 22 college tests and the existing security suite pass; database tables are server-only.
- Evaluation: 38 college questions and 10 tutoring problems are prepared (`evals/`); live evaluation numbers come in Semester 4.

## Questions you should expect

- **Why is the stack not FastAPI and Chroma as in the synopsis?** The architecture is the same: web app, API layer, relational database, vector index, hosted language model. Next.js with pgvector inside PostgreSQL was used because it let the existing codebase be reused and gave one database for accounts and vectors.
- **How do you stop wrong answers?** The model may only use retrieved passages; code checks every citation, treats an uncited answer as unsupported, and refuses when nothing relevant is found.
- **Does it read student records?** No. It only reads published documents. Personal records need ERP integration, which is out of scope.
- **Where did the data come from?** The demo corpus is fictional. The final evaluation uses authorised documents from one college, to be confirmed.
- **What is left for Semester 4?** Retrieval tuning, evaluation with real documents, usability pilot, deployment, thesis and paper.
