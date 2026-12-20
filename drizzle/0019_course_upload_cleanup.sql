CREATE TABLE "course_upload_cleanup" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"course_id" uuid NOT NULL,
	"material_id" uuid NOT NULL,
	"storage_path" text NOT NULL,
	"cleanup_after" timestamp with time zone NOT NULL,
	"claimed_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "course_upload_cleanup" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "course_materials" ADD COLUMN "processing_claimed_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "course_upload_cleanup_path_idx" ON "course_upload_cleanup" USING btree ("storage_path");--> statement-breakpoint
CREATE INDEX "course_upload_cleanup_due_idx" ON "course_upload_cleanup" USING btree ("cleanup_after","deleted_at");--> statement-breakpoint
CREATE INDEX "course_materials_upload_expiry_idx" ON "course_materials" USING btree ("upload_expires_at");--> statement-breakpoint
REVOKE ALL ON public.course_upload_cleanup FROM PUBLIC, anon, authenticated;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.course_upload_cleanup TO service_role;--> statement-breakpoint
-- A deleted course or account must not erase the path while its signed
-- upload token can still recreate the object. This queue has no cascade FK.
CREATE FUNCTION public.queue_deleted_course_material() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.course_upload_cleanup
    (course_id, material_id, storage_path, cleanup_after)
  VALUES (
    OLD.course_id,
    OLD.id,
    OLD.storage_path,
    greatest(now(), coalesce(OLD.upload_expires_at, now()))
  )
  ON CONFLICT (storage_path) DO UPDATE SET
    course_id = EXCLUDED.course_id,
    material_id = EXCLUDED.material_id,
    cleanup_after = greatest(
      public.course_upload_cleanup.cleanup_after,
      EXCLUDED.cleanup_after
    ),
    claimed_at = NULL,
    deleted_at = NULL;
  RETURN OLD;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.queue_deleted_course_material() FROM PUBLIC, anon, authenticated;--> statement-breakpoint
CREATE TRIGGER queue_deleted_course_material
AFTER DELETE ON public.course_materials
FOR EACH ROW EXECUTE FUNCTION public.queue_deleted_course_material();
