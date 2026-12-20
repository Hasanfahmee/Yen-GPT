CREATE TYPE "public"."material_kind" AS ENUM('reference', 'reading');--> statement-breakpoint
ALTER TABLE "course_materials" ADD COLUMN "kind" "material_kind" DEFAULT 'reference' NOT NULL;--> statement-breakpoint
CREATE INDEX "course_materials_kind_idx" ON "course_materials" USING btree ("course_id","kind");