CREATE TYPE "public"."college_doc_status" AS ENUM('uploading', 'processing', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "public"."college_source_type" AS ENUM('document', 'notice', 'faq', 'contact', 'info');--> statement-breakpoint
CREATE TABLE "college_chunks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_type" "college_source_type" NOT NULL,
	"source_id" uuid NOT NULL,
	"title" text NOT NULL,
	"topic" text DEFAULT 'info' NOT NULL,
	"locator" text,
	"page" integer,
	"idx" integer NOT NULL,
	"content" text NOT NULL,
	"content_tsv" "tsvector" GENERATED ALWAYS AS (to_tsvector('english', "title" || ' ' || "content")) STORED,
	"embedding" vector(768),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "college_chunks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "college_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"role" text DEFAULT '' NOT NULL,
	"department" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"location" text DEFAULT '' NOT NULL,
	"hours" text DEFAULT '' NOT NULL,
	"topic" text DEFAULT 'help' NOT NULL,
	"emergency" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "college_contacts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "college_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"topic" text DEFAULT 'info' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"file_name" text NOT NULL,
	"storage_path" text DEFAULT '' NOT NULL,
	"media_type" text NOT NULL,
	"size_bytes" integer DEFAULT 0 NOT NULL,
	"content_hash" text,
	"status" "college_doc_status" DEFAULT 'uploading' NOT NULL,
	"error" text,
	"page_count" integer DEFAULT 0 NOT NULL,
	"chunk_count" integer DEFAULT 0 NOT NULL,
	"effective_date" timestamp with time zone,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "college_documents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "college_faqs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"question" text NOT NULL,
	"answer" text NOT NULL,
	"topic" text DEFAULT 'help' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "college_faqs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "college_info" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"value" text NOT NULL,
	"sort_order" smallint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "college_info" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "college_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"kind" text DEFAULT 'notice' NOT NULL,
	"topic" text DEFAULT 'info' NOT NULL,
	"department" text,
	"pinned" boolean DEFAULT false NOT NULL,
	"event_date" timestamp with time zone,
	"deadline" timestamp with time zone,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "college_notices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "college_documents" ADD CONSTRAINT "college_documents_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "college_faqs" ADD CONSTRAINT "college_faqs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "college_notices" ADD CONSTRAINT "college_notices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "college_chunks_source_idx" ON "college_chunks" USING btree ("source_type","source_id","idx");--> statement-breakpoint
CREATE INDEX "college_chunks_topic_idx" ON "college_chunks" USING btree ("topic");--> statement-breakpoint
CREATE INDEX "college_chunks_embedding_idx" ON "college_chunks" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "college_chunks_content_tsv_idx" ON "college_chunks" USING gin ("content_tsv");--> statement-breakpoint
CREATE INDEX "college_contacts_emergency_idx" ON "college_contacts" USING btree ("emergency");--> statement-breakpoint
CREATE INDEX "college_documents_topic_idx" ON "college_documents" USING btree ("topic");--> statement-breakpoint
CREATE INDEX "college_documents_status_idx" ON "college_documents" USING btree ("status");--> statement-breakpoint
CREATE INDEX "college_documents_hash_idx" ON "college_documents" USING btree ("content_hash");--> statement-breakpoint
CREATE INDEX "college_faqs_topic_idx" ON "college_faqs" USING btree ("topic");--> statement-breakpoint
CREATE UNIQUE INDEX "college_info_key_idx" ON "college_info" USING btree ("key");--> statement-breakpoint
CREATE INDEX "college_notices_published_idx" ON "college_notices" USING btree ("published_at");--> statement-breakpoint
CREATE INDEX "college_notices_kind_idx" ON "college_notices" USING btree ("kind");--> statement-breakpoint
-- College content is server-only. RLS is on with no policies; revoke the
-- Data API roles' table privileges too, so a future policy cannot expose it.
REVOKE ALL PRIVILEGES ON TABLE
  public.college_documents,
  public.college_notices,
  public.college_faqs,
  public.college_contacts,
  public.college_info,
  public.college_chunks
FROM PUBLIC, anon, authenticated;
