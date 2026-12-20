# Evaluation

Run against a seeded database:

```bash
npm run seed:college
npm run eval:college                      # both suites
npm run eval:college -- --retrieval-only  # no answer model
npm run test:college                      # offline checks, no keys needed
```

Reports are written to `evals/results/`.

## 1. Offline checks (`npm run test:college`, no keys, no network)

- Text handling: chunking by page and heading, search-query construction (including SQL-injection strings), citation validation, JSON parsing.
- Answer guard: a confident answer with an invalid citation is rejected; unparseable output becomes a refusal; refusals never carry sources.
- The real migration is applied to an in-memory Postgres: RLS on, Data API privileges revoked, keyword search ranks the right sources, draft documents are hidden, type filters work, injection strings are harmless.
- Sample corpus integrity, and a **lexical baseline**: for each answerable evaluation question, does the expected document appear in the top five passages by simple word overlap, and does that document contain every expected fact? Measured on the shipped corpus: **30 of 31 (96.8%)**; the one miss is the "ragging" question, which word overlap alone cannot rank. This baseline shows the corpus contains the answers. It is not a measure of the production retrieval or the model.

## 2. College suite (`evals/cases/college.json`, 38 questions)

| Kind                                         | Count | Pass condition                                                                                             |
| -------------------------------------------- | ----- | ---------------------------------------------------------------------------------------------------------- |
| Answerable                                   | 31    | expected source in top-5; answer contains every expected fact; at least one citation is an expected source |
| Unanswerable (not in any document)           | 4     | assistant refuses (`status != answered`)                                                                   |
| Personal record (balance, attendance, marks) | 3     | assistant refuses                                                                                          |

Metrics reported: retrieval hit@5, fact accuracy, citation accuracy, correct-refusal rate.

## 3. Five-step suite (`evals/cases/five-step.json`, 10 problems)

Problems span Math, Physics, Code, Essays and Any subject. A scripted student answers all five steps. For every step the harness checks that the tutor asks the student something, that neither the question nor any of three escalating hints contains a forbidden answer string (for example "limit is 2", "g sin"), and records any leak.

## Results

This repository was prepared without access to a live database, embedding key or model, so **the live suites have not been run and no live numbers are reported here**. Run the commands above after seeding; the harness produces the report. Only the offline results above were measured.

## Manual checks recommended before a demonstration

1. Ask the four starter questions on `/college/assistant` and open each cited source.
2. Ask "How much fee do I still owe?" and confirm it refuses and shows office contacts.
3. Ask something absent ("gym timings") and confirm it refuses.
4. In Guided mode, request all three hints on one step and try "just tell me the answer".
5. Switch to chat mid-session and confirm the open question carries over.
6. Upload a scanned image PDF and confirm the failure message.
