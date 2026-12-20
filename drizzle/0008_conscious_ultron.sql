ALTER TABLE "chat_messages" ADD COLUMN "sources" jsonb;--> statement-breakpoint
ALTER TABLE "course_chunks" ADD COLUMN "page" integer;--> statement-breakpoint
ALTER TABLE "course_materials" ADD COLUMN "content_hash" text;--> statement-breakpoint
CREATE INDEX "course_materials_hash_idx" ON "course_materials" USING btree ("course_id","content_hash");--> statement-breakpoint
CREATE INDEX "course_chunks_fts_idx" ON "course_chunks" USING gin (to_tsvector('english', "content"));