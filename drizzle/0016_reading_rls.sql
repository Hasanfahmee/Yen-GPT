-- Reading records and assessor anchors are accessed only through guarded
-- Next.js server operations. No browser-role policies are intentionally added.
ALTER TABLE "public"."reading_questions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."reading_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."reading_turns" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- Remove legacy/default Data API grants as well as enabling RLS. The trusted
-- server connection keeps its existing privileges; no student data is changed.
REVOKE ALL PRIVILEGES ON TABLE
  "public"."reading_questions",
  "public"."reading_sessions",
  "public"."reading_turns"
FROM PUBLIC, anon, authenticated;
