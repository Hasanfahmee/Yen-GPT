-- Attachment metadata is created and edited exclusively by guarded server
-- operations. Storage object policies are separate and remain unchanged.
ALTER TABLE public.chat_attachments ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS chat_attachments_own_all ON public.chat_attachments;--> statement-breakpoint
REVOKE ALL PRIVILEGES ON TABLE public.chat_attachments FROM PUBLIC, anon, authenticated;--> statement-breakpoint
-- Profile edits go through the authenticated settings action. The email
-- mirror must never be writable by a browser role.
DROP POLICY IF EXISTS users_self_update ON public.users;--> statement-breakpoint
REVOKE UPDATE ON TABLE public.users FROM PUBLIC, anon, authenticated;--> statement-breakpoint
-- Table-level REVOKE does not remove independently granted column privileges.
DO $$
DECLARE
  attachment_columns text;
  profile_columns text;
BEGIN
  SELECT string_agg(quote_ident(attname), ', ') INTO attachment_columns
    FROM pg_attribute WHERE attrelid = 'public.chat_attachments'::regclass
      AND attnum > 0 AND NOT attisdropped;
  EXECUTE format(
    'REVOKE SELECT (%1$s), INSERT (%1$s), UPDATE (%1$s), REFERENCES (%1$s) ON public.chat_attachments FROM PUBLIC, anon, authenticated',
    attachment_columns
  );
  SELECT string_agg(quote_ident(attname), ', ') INTO profile_columns
    FROM pg_attribute WHERE attrelid = 'public.users'::regclass
      AND attnum > 0 AND NOT attisdropped;
  EXECUTE format(
    'REVOKE UPDATE (%s) ON public.users FROM PUBLIC, anon, authenticated',
    profile_columns
  );
END;
$$;--> statement-breakpoint
-- Auth changes this field after its email-change verification flow completes.
CREATE OR REPLACE FUNCTION public.sync_verified_user_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.email IS NOT NULL THEN
    UPDATE public.users SET email = NEW.email WHERE id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.sync_verified_user_email() FROM PUBLIC, anon, authenticated;--> statement-breakpoint
DROP TRIGGER IF EXISTS on_auth_user_email_updated ON auth.users;--> statement-breakpoint
CREATE TRIGGER on_auth_user_email_updated
  AFTER UPDATE OF email ON auth.users
  FOR EACH ROW
  WHEN (OLD.email IS DISTINCT FROM NEW.email)
  EXECUTE FUNCTION public.sync_verified_user_email();--> statement-breakpoint
-- Repair existing mirrors using the authoritative Auth record.
UPDATE public.users AS profile
SET email = identity.email
FROM auth.users AS identity
WHERE identity.id = profile.id
  AND identity.email IS NOT NULL
  AND profile.email IS DISTINCT FROM identity.email;
