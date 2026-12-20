ALTER TYPE "public"."usage_kind" ADD VALUE 'proof';--> statement-breakpoint
CREATE TABLE "chat_proof_generations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"proof_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
    "request_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"source_hash" text NOT NULL,
	"generator_version" text NOT NULL,
	"base_revision_id" uuid,
	"status" text DEFAULT 'pending' NOT NULL,
	"phase" text DEFAULT 'generate' NOT NULL,
	"completed_chunks" integer DEFAULT 0 NOT NULL,
	"total_chunks" integer DEFAULT 0 NOT NULL,
	"snapshot" jsonb,
	"chunk_results" jsonb,
	"lease_token" uuid,
	"lease_expires_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"outcome" text,
	"reason" text,
	"error" text,
	"usage_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chat_proof_generations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "chat_proof_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"proof_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"content" jsonb NOT NULL,
	"source_hash" text NOT NULL,
	"coverage" jsonb NOT NULL,
	"source_message_ids" jsonb NOT NULL,
	"evidence" jsonb NOT NULL,
	"metadata" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chat_proof_revisions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "chat_proofs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chat_id" uuid NOT NULL,
	"current_revision_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chat_proofs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_proof_revisions_parent_id_idx" ON "chat_proof_revisions" USING btree ("proof_id","id");--> statement-breakpoint
ALTER TABLE "chat_proof_generations" ADD CONSTRAINT "chat_proof_generations_proof_id_chat_proofs_id_fk" FOREIGN KEY ("proof_id") REFERENCES "public"."chat_proofs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_proof_generations" ADD CONSTRAINT "chat_proof_generations_base_revision_fk" FOREIGN KEY ("proof_id","base_revision_id") REFERENCES "public"."chat_proof_revisions"("proof_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_proof_revisions" ADD CONSTRAINT "chat_proof_revisions_proof_id_chat_proofs_id_fk" FOREIGN KEY ("proof_id") REFERENCES "public"."chat_proofs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_proofs" ADD CONSTRAINT "chat_proofs_chat_id_chats_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."chats"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_proofs" ADD CONSTRAINT "chat_proofs_current_revision_fk" FOREIGN KEY ("id","current_revision_id") REFERENCES "public"."chat_proof_revisions"("proof_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_proof_generations_source_idx" ON "chat_proof_generations" USING btree ("proof_id","source_hash","generator_version");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_proof_generations_request_idx" ON "chat_proof_generations" USING btree ("proof_id","request_id");--> statement-breakpoint
CREATE INDEX "chat_proof_generations_expiry_idx" ON "chat_proof_generations" USING btree ("status","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_proof_revisions_version_idx" ON "chat_proof_revisions" USING btree ("proof_id","version");--> statement-breakpoint

CREATE UNIQUE INDEX "chat_proofs_chat_unique_idx" ON "chat_proofs" USING btree ("chat_id");
--> statement-breakpoint
-- Server-only, including deployments with broad default grants.
REVOKE ALL PRIVILEGES ON TABLE public.chat_proofs, public.chat_proof_revisions,
  public.chat_proof_generations FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.chat_proofs,
  public.chat_proof_revisions, public.chat_proof_generations TO service_role;
--> statement-breakpoint
CREATE FUNCTION public.guard_chat_proof_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'Saved proof revisions are immutable';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER chat_proof_revision_immutable BEFORE UPDATE ON public.chat_proof_revisions
FOR EACH ROW EXECUTE FUNCTION public.guard_chat_proof_revision();
--> statement-breakpoint
CREATE FUNCTION public.guard_chat_proof_identity() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.chat_id IS DISTINCT FROM OLD.chat_id THEN
    RAISE EXCEPTION 'Proof ownership is immutable';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER chat_proof_identity_immutable BEFORE UPDATE ON public.chat_proofs
FOR EACH ROW EXECUTE FUNCTION public.guard_chat_proof_identity();
--> statement-breakpoint
-- A removed message or attachment must never remain in a reusable temporary
-- snapshot. This also revokes the worker token so late provider results cannot
-- publish deleted evidence. Historical successful revisions remain explicit.
CREATE FUNCTION public.invalidate_deleted_chat_proof_source() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.chat_proof_generations AS generation
  SET status = 'failed', error = 'source_deleted', reason = 'A source message or attachment was deleted. Generate again from the remaining conversation.',
      snapshot = NULL, chunk_results = NULL, lease_token = NULL, lease_expires_at = NULL,
      updated_at = now()
  FROM public.chat_proofs AS proof
  WHERE generation.proof_id = proof.id AND proof.chat_id = OLD.chat_id
    AND generation.status IN ('pending', 'running');
  RETURN OLD;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.invalidate_deleted_chat_proof_source() FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
CREATE TRIGGER chat_proof_message_deleted BEFORE DELETE ON public.chat_messages
FOR EACH ROW EXECUTE FUNCTION public.invalidate_deleted_chat_proof_source();
--> statement-breakpoint
CREATE TRIGGER chat_proof_attachment_deleted BEFORE DELETE ON public.chat_attachments
FOR EACH ROW EXECUTE FUNCTION public.invalidate_deleted_chat_proof_source();

