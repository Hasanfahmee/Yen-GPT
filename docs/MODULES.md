# Module traceability

Every module in `yen_gpt_modules.pdf`, and where it lives in the code.

## Core platform (10 modules)

| #   | Module                                                                                                                               | Implementation                                                                                                                       |
| --- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Welcome / landing page: branding, "Reason it through.", introduction, sign in, sign up                                               | `src/app/(app)/page.tsx` (signed-out view), `src/app/auth/*`                                                                         |
| 2   | Sample problems: Dive Deep (Psychology of Power), Research Question (AI and Inequality), Strengthen Argument (Sharpen a Weak Thesis) | `src/components/onboarding/sample-data.ts`, opened by `/session/new?sample=<key>`                                                    |
| 3   | Problem input: plain language; Math, Physics, Code, Essays, any subject                                                              | `src/app/(app)/session/new/new-session-form.tsx`, subjects in `src/lib/guided.ts` (`PROBLEM_SUBJECTS`)                               |
| 4   | Five-step reasoning: What do you know? Where is it hard? What could you try? Find the principle. Teach it back.                      | `src/lib/guided.ts` (`FIVE_STEPS`, `STEP_META`), prompts in `src/lib/server/ai/guided.ts`, step tracker in `session-view.tsx`        |
| 5   | Guided mode: structured steps, AI asks, user develops the answer, hints on request, no direct answers                                | `src/app/api/session/[id]/{move,answer,hint,end}`; hint cap `MAX_HINTS_PER_STEP = 3`; persona forbids answers                        |
| 6   | Socratic chat: free-form, AI questioning, switch from Guided at any time                                                             | `/chat`, `src/lib/server/ai/prompts/chat.md`; "Switch to Socratic chat" button calls `continue-chat-action.ts` and works mid-session |
| 7   | Reasoning record: tracks thoughts, preserves the journey                                                                             | `src/components/session/reasoning-record.tsx`, `/proof/[id]`, `steps` + `hints` tables                                               |
| 8   | Authentication: sign in, sign up, account access                                                                                     | Supabase Auth, `src/app/auth/*`, `src/lib/auth.ts`                                                                                   |
| 9   | Problem session workspace: active problem, conversation, step navigation, Guided/Chat switch, hint interaction                       | `src/app/(app)/session/[id]/session-view.tsx`                                                                                        |
| 10  | Reasoning session output: completed reasoning, teach-back, record of approach                                                        | `src/components/session/completion.tsx`, `proof-card.tsx`, `/proof/[id]`, `/portfolio`                                               |

## College modules (26)

All college content is stored in six server-only tables (`college_*`) and flattened into one searchable passage table, `college_chunks`. Topics are defined in `src/lib/college.ts`; each topic page is `/college/topics/<slug>`.

| #   | Module                        | Implementation                                                                                                             |
| --- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 1   | College information           | `info` topic, `college_info` rows shown on `/college`, edited in Manage > College details                                  |
| 2   | Notices and announcements     | `/college/notices`; kinds: notice, department, exam, holiday, circular, event, deadline; pinning; event and deadline dates |
| 3   | Documents and PDFs            | `/college/documents`; PDF, .txt, .md upload at `/college/manage`; open via signed URL                                      |
| 4   | Fees and payments             | `fees` topic (published fee structure, due dates, late fees, refunds)                                                      |
| 5   | Fines and penalties           | `fines` topic                                                                                                              |
| 6   | Student account               | `accounts` topic (what a record holds, how to correct it)                                                                  |
| 7   | ID card                       | `id-card` topic (rules, lost and duplicate procedure)                                                                      |
| 8   | Academic information          | `academics` topic                                                                                                          |
| 9   | Previous question papers      | `question-papers` topic                                                                                                    |
| 10  | Exams                         | `exams` topic                                                                                                              |
| 11  | Attendance                    | `attendance` topic                                                                                                         |
| 12  | Timetable                     | `timetable` topic                                                                                                          |
| 13  | Faculty and departments       | `faculty` topic                                                                                                            |
| 14  | Library                       | `library` topic                                                                                                            |
| 15  | Cafeteria                     | `cafeteria` topic                                                                                                          |
| 16  | Transportation                | `transport` topic                                                                                                          |
| 17  | Hostel                        | `hostel` topic                                                                                                             |
| 18  | College rules and regulations | `rules` topic                                                                                                              |
| 19  | Campus                        | `campus` topic                                                                                                             |
| 20  | Scholarships                  | `scholarships` topic                                                                                                       |
| 21  | Forms and applications        | `forms` topic                                                                                                              |
| 22  | Certificates                  | `certificates` topic                                                                                                       |
| 23  | Events and activities         | `events` topic                                                                                                             |
| 24  | Help and support              | `/college/help`: contacts (with emergency numbers), grievance cell, FAQs                                                   |
| 25  | AI College Assistant          | `/college/assistant`, `src/lib/server/college/answer.ts`, `POST /api/college/ask`                                          |
| 26  | Universal college search      | `/college/search`, `src/lib/server/college/retrieve.ts`, `GET /api/college/search`                                         |

## What "information modules" means

The synopsis scopes the college side to answering from published material and excludes connection to a college ERP. So modules such as fees, attendance, exams, ID card and student account provide the published rules, amounts, deadlines, procedures and contacts. They do not show a student's live balance, attendance percentage, marks or application status, and they cannot take payments or submit forms. Each topic page states what is left to the college office (`officeOnly` in `src/lib/college.ts`), and the assistant refuses personal-record questions and points to the office.
