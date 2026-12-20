CREATE TABLE "chat_upload_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"chat_id" uuid NOT NULL,
	"storage_path" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"cleanup_after" timestamp with time zone,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "chat_upload_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "chat_attachments" ADD COLUMN "transcribe_claimed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "course_materials" ADD COLUMN "upload_state" text DEFAULT 'committed' NOT NULL;--> statement-breakpoint
ALTER TABLE "course_materials" ADD COLUMN "reserved_bytes" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "course_materials" ADD COLUMN "upload_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "course_materials" ADD COLUMN "finalized_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "course_materials" ADD COLUMN "reading_generation_claimed_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_upload_events_path_idx" ON "chat_upload_events" USING btree ("storage_path");--> statement-breakpoint
CREATE INDEX "chat_upload_events_user_day_idx" ON "chat_upload_events" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "chat_upload_events_cleanup_idx" ON "chat_upload_events" USING btree ("cleanup_after");--> statement-breakpoint
REVOKE ALL ON public.chat_upload_events FROM PUBLIC, anon, authenticated;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.chat_upload_events TO service_role;--> statement-breakpoint
ALTER TABLE public.chat_upload_events ADD CONSTRAINT chat_upload_events_size_check CHECK (size_bytes >= 0);--> statement-breakpoint
ALTER TABLE public.course_materials ADD CONSTRAINT course_materials_upload_state_check
  CHECK (upload_state IN ('reserved', 'committed', 'rejected', 'deleted', 'cleaning'));--> statement-breakpoint
ALTER TABLE public.course_materials ADD CONSTRAINT course_materials_reserved_bytes_check CHECK (reserved_bytes >= 0);--> statement-breakpoint
-- Seed only internally consistent historical metadata. Receipts intentionally
-- have no cascading foreign key: deleting a conversation must retain its usage
-- and the cleanup path. The unique path prevents duplicate accounting.
INSERT INTO public.chat_upload_events
  (id, user_id, chat_id, storage_path, size_bytes, created_at, completed_at, deleted_at)
SELECT a.id, a.user_id, a.chat_id, a.storage_path, greatest(a.size_bytes, 0),
  a.created_at, a.created_at, a.storage_deleted_at
FROM public.chat_attachments a
JOIN public.chats c ON c.id = a.chat_id AND c.user_id = a.user_id
WHERE (a.message_id IS NULL OR EXISTS (
  SELECT 1 FROM public.chat_messages m WHERE m.id = a.message_id AND m.chat_id = a.chat_id AND m.role = 'user'
)) AND split_part(a.storage_path, '/', 1) = a.user_id::text
  AND split_part(a.storage_path, '/', 2) = a.chat_id::text
  AND array_length(string_to_array(a.storage_path, '/'), 1) = 3
  AND split_part(a.storage_path, '/', 3) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](png|jpg|webp|gif|pdf)$'
ON CONFLICT DO NOTHING;--> statement-breakpoint
-- Also cover the rollout window while the previous server still writes rows.
CREATE FUNCTION public.track_chat_upload() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.chats c WHERE c.id=NEW.chat_id AND c.user_id=NEW.user_id)
    AND split_part(NEW.storage_path, '/', 1)=NEW.user_id::text
    AND split_part(NEW.storage_path, '/', 2)=NEW.chat_id::text
    AND array_length(string_to_array(NEW.storage_path, '/'), 1)=3
    AND split_part(NEW.storage_path, '/', 3) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](png|jpg|webp|gif|pdf)$'
  THEN
    INSERT INTO public.chat_upload_events
      (id,user_id,chat_id,storage_path,size_bytes,created_at,completed_at)
    VALUES (NEW.id,NEW.user_id,NEW.chat_id,NEW.storage_path,greatest(NEW.size_bytes,0),NEW.created_at,NEW.created_at)
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.track_chat_upload() FROM PUBLIC, anon, authenticated;--> statement-breakpoint
CREATE TRIGGER track_chat_upload AFTER INSERT ON public.chat_attachments
  FOR EACH ROW EXECUTE FUNCTION public.track_chat_upload();--> statement-breakpoint
CREATE FUNCTION public.queue_deleted_chat_upload() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.chat_upload_events SET cleanup_after = now()
  WHERE id = OLD.id AND storage_path = OLD.storage_path
    AND user_id = OLD.user_id AND chat_id = OLD.chat_id AND deleted_at IS NULL;
  RETURN OLD;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.queue_deleted_chat_upload() FROM PUBLIC, anon, authenticated;--> statement-breakpoint
CREATE TRIGGER queue_deleted_chat_upload AFTER DELETE ON public.chat_attachments
  FOR EACH ROW EXECUTE FUNCTION public.queue_deleted_chat_upload();
