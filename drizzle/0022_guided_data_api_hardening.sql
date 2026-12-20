-- Guided records feed private history, account exports, and Portfolio of Proof.
-- They are written only by guarded Next.js server operations. The original
-- ownership policies still let a browser fabricate completed sessions and AI
-- summaries through the Supabase Data API, bypassing every application check.
DROP POLICY IF EXISTS "sessions_own_all" ON public.sessions;--> statement-breakpoint
DROP POLICY IF EXISTS "steps_via_session" ON public.steps;--> statement-breakpoint
DROP POLICY IF EXISTS "hints_via_step" ON public.hints;--> statement-breakpoint
DROP POLICY IF EXISTS "confidence_via_session" ON public.confidence_ratings;--> statement-breakpoint
DROP POLICY IF EXISTS "retrospectives_via_session" ON public.retrospectives;--> statement-breakpoint
DROP POLICY IF EXISTS "portfolio_owner_all" ON public.portfolio_pins;--> statement-breakpoint
DROP POLICY IF EXISTS "portfolio_public_read" ON public.portfolio_pins;--> statement-breakpoint
REVOKE ALL PRIVILEGES ON TABLE
  public.sessions,
  public.steps,
  public.hints,
  public.confidence_ratings,
  public.retrospectives,
  public.portfolio_pins
FROM PUBLIC, anon, authenticated;--> statement-breakpoint
-- Table-level revokes do not remove independently granted per-column access.
DO $$
DECLARE
  guided_table text;
  guided_columns text;
BEGIN
  FOREACH guided_table IN ARRAY ARRAY[
    'sessions',
    'steps',
    'hints',
    'confidence_ratings',
    'retrospectives',
    'portfolio_pins'
  ]
  LOOP
    SELECT string_agg(quote_ident(attname), ', ')
      INTO guided_columns
      FROM pg_attribute
      WHERE attrelid = format('public.%I', guided_table)::regclass
        AND attnum > 0
        AND NOT attisdropped;
    EXECUTE format(
      'REVOKE SELECT (%1$s), INSERT (%1$s), UPDATE (%1$s), REFERENCES (%1$s) ON TABLE public.%2$I FROM PUBLIC, anon, authenticated',
      guided_columns,
      guided_table
    );
  END LOOP;
END;
$$;--> statement-breakpoint
-- The trusted Supabase service role remains usable if a deployment does not
-- already inherit privileges. The application database owner also bypasses
-- RLS and retains its normal server-side CRUD.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.sessions,
  public.steps,
  public.hints,
  public.confidence_ratings,
  public.retrospectives,
  public.portfolio_pins
TO service_role;
