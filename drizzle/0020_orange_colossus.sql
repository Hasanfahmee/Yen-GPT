-- Chats and their messages are created only by guarded server routes.  The
-- original browser policy authenticated only chat ownership, so a caller could
-- attach an owned chat to any extant course UUID through the Data API.
--
-- The migration runner wraps a migration in a transaction.  This exclusive
-- lock prevents a direct API write from racing the legacy repair and policy
-- removal, so the new boundary becomes visible atomically at commit.
ALTER TABLE public.courses
  ADD COLUMN IF NOT EXISTS material_revision integer NOT NULL DEFAULT 0;--> statement-breakpoint
-- Existing starter questions may have been generated from material that was
-- archived before this revision existed. Drop the cache once so the hardened
-- query regenerates it only from the current eligible corpus.
UPDATE public.courses
SET starters = NULL,
    material_revision = material_revision + 1
WHERE starters IS NOT NULL;--> statement-breakpoint
LOCK TABLE public.chats, public.chat_messages IN ACCESS EXCLUSIVE MODE;--> statement-breakpoint
ALTER TABLE public.chats ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS chats_own_all ON public.chats;--> statement-breakpoint
DROP POLICY IF EXISTS chat_messages_via_chat ON public.chat_messages;--> statement-breakpoint
REVOKE ALL PRIVILEGES ON TABLE public.chats, public.chat_messages
  FROM PUBLIC, anon, authenticated;--> statement-breakpoint
-- Table grants do not revoke independently granted per-column privileges.
DO $$
DECLARE
  chat_columns text;
  message_columns text;
BEGIN
  SELECT string_agg(quote_ident(attname), ', ') INTO chat_columns
    FROM pg_attribute
    WHERE attrelid = 'public.chats'::regclass
      AND attnum > 0
      AND NOT attisdropped;
  EXECUTE format(
    'REVOKE SELECT (%1$s), INSERT (%1$s), UPDATE (%1$s), REFERENCES (%1$s) ON public.chats FROM PUBLIC, anon, authenticated',
    chat_columns
  );

  SELECT string_agg(quote_ident(attname), ', ') INTO message_columns
    FROM pg_attribute
    WHERE attrelid = 'public.chat_messages'::regclass
      AND attnum > 0
      AND NOT attisdropped;
  EXECUTE format(
    'REVOKE SELECT (%1$s), INSERT (%1$s), UPDATE (%1$s), REFERENCES (%1$s) ON public.chat_messages FROM PUBLIC, anon, authenticated',
    message_columns
  );
END;
$$;--> statement-breakpoint
-- A valid association is one the chat owner can currently access.  This also
-- deliberately detaches chats of removed members, matching the product rule
-- that their chats remain but no longer use the former course's grounding.
UPDATE public.chats AS chat
SET course_id = NULL
WHERE chat.course_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM public.courses AS course
    WHERE course.id = chat.course_id
      AND (
        course.owner_id = chat.user_id
        OR EXISTS (
          SELECT 1
          FROM public.course_members AS member
          WHERE member.course_id = course.id
            AND member.user_id = chat.user_id
        )
      )
  );--> statement-breakpoint
-- The database connection used by trusted server code is the owner / service
-- role and continues to perform all guarded CRUD.  Retain explicit service
-- role CRUD in case a deployment did not grant it separately.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.chats, public.chat_messages
  TO service_role;
