CREATE TYPE "public"."reading_genre" AS ENUM('article', 'policy_case');--> statement-breakpoint
CREATE TYPE "public"."reading_mode" AS ENUM('comprehension', 'judgment');--> statement-breakpoint
CREATE TYPE "public"."reading_move" AS ENUM('elicit', 'ground', 'challenge', 'extend', 'probe', 'scaffold', 'hint');--> statement-breakpoint
CREATE TYPE "public"."reading_origin" AS ENUM('generated', 'instructor');--> statement-breakpoint
CREATE TYPE "public"."reading_tier" AS ENUM('basic', 'advanced');--> statement-breakpoint
ALTER TYPE "public"."material_status" ADD VALUE 'archived';--> statement-breakpoint
CREATE TABLE "reading_questions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"material_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"facet" text NOT NULL,
	"mode" "reading_mode" NOT NULL,
	"tier" "reading_tier" NOT NULL,
	"ordinal" integer NOT NULL,
	"prompt" text NOT NULL,
	"anchors" jsonb,
	"origin" "reading_origin" DEFAULT 'generated' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reading_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"material_id" uuid NOT NULL,
	"status" "session_status" DEFAULT 'active' NOT NULL,
	"coverage" jsonb,
	"report" jsonb,
	"pasted" boolean DEFAULT false NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"elapsed_seconds" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reading_turns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"turn_num" smallint NOT NULL,
	"question_id" uuid,
	"move" "reading_move" NOT NULL,
	"prompt" text NOT NULL,
	"interpretation" text,
	"answer" text,
	"position" text,
	"basis" text,
	"tension" text,
	"pressure" text,
	"verdict" text,
	"gap" text,
	"cited_pages" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "course_materials" ADD COLUMN "page_text" jsonb;--> statement-breakpoint
ALTER TABLE "course_materials" ADD COLUMN "brief" jsonb;--> statement-breakpoint
ALTER TABLE "courses" ADD COLUMN "reading" jsonb;--> statement-breakpoint
ALTER TABLE "reading_questions" ADD CONSTRAINT "reading_questions_material_id_course_materials_id_fk" FOREIGN KEY ("material_id") REFERENCES "public"."course_materials"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_questions" ADD CONSTRAINT "reading_questions_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_sessions" ADD CONSTRAINT "reading_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_sessions" ADD CONSTRAINT "reading_sessions_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_sessions" ADD CONSTRAINT "reading_sessions_material_id_course_materials_id_fk" FOREIGN KEY ("material_id") REFERENCES "public"."course_materials"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_turns" ADD CONSTRAINT "reading_turns_session_id_reading_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."reading_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_turns" ADD CONSTRAINT "reading_turns_question_id_reading_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."reading_questions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "reading_questions_material_ordinal_idx" ON "reading_questions" USING btree ("material_id","ordinal");--> statement-breakpoint
CREATE INDEX "reading_questions_material_idx" ON "reading_questions" USING btree ("material_id","enabled");--> statement-breakpoint
CREATE INDEX "reading_sessions_user_idx" ON "reading_sessions" USING btree ("user_id","started_at");--> statement-breakpoint
CREATE INDEX "reading_sessions_material_idx" ON "reading_sessions" USING btree ("course_id","material_id");--> statement-breakpoint
CREATE UNIQUE INDEX "reading_turns_session_num_idx" ON "reading_turns" USING btree ("session_id","turn_num");