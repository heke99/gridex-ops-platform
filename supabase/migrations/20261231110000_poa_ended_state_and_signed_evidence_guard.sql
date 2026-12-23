-- A fullmakt that has ended stays ended, and a signed fullmakt keeps its
-- signing evidence. Forward only; replaces no applied migration.
--
-- 1. gridex_power_of_attorney_revocation_stamp_v1 (latest definition
--    20261211000100_data_attribution_poa_company_point.sql) still stamps
--    revoked_at when a fullmakt is revoked, but no longer clears it when the
--    status leaves 'revoked'. Clearing it put a revoked fullmakt back in force
--    and lost the time of the revocation.
-- 2. gridex_power_of_attorney_terminal_guard_v1 (BEFORE UPDATE, every writer,
--    service_role included, no bypass):
--    a. refuses any status change out of an ended status: revoked, replaced,
--       expired, rejected, and their synonyms annulled and superseded (the same
--       set lib/customers/poaReadiness.ts derivePowerOfAttorneyLifecycleStatus
--       treats as revoked/replaced). A new fullmakt is required instead.
--    b. never clears or moves revoked_at once it is set.
--    c. once a fullmakt is signed or accepted (status signed/active/accepted/
--       completed, an ended status, or signed_at set) its signing evidence is
--       never replaced: signer_name, signer_identity_number, method, signed_at,
--       accepted_at, legal_text_version_id, legal_bundle_version_document_id
--       and signed_scope_snapshot may only be filled in while empty, and
--       evidence_payload and fullmakt_snapshot may only gain keys (new @> old).
--    Legitimate transitions keep working: draft/sent/pending_verification to
--    signed, signed to revoked/replaced/expired, pending_verification to
--    revoked/expired/rejected, the expiry sweep, verification RPC, archive and
--    evidence completion (additions only), and notes/metadata/document updates
--    on any row.
-- PostgreSQL fires BEFORE triggers of one event in name order. The guard is
-- named so it runs after the triggers that fill fields on update
-- (legal_reference_normalize, materialize_website_snapshot, online_capture_guard,
-- revocation_stamp, signed_scope_immutable, sync_expires_at) and therefore
-- checks the final row; verified_before_signed runs after it and changes nothing.

CREATE OR REPLACE FUNCTION public.gridex_power_of_attorney_revocation_stamp_v1()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
BEGIN
  -- A fullmakt that becomes revoked gets its revocation time. The time is never
  -- cleared here; gridex_power_of_attorney_terminal_guard_v1 refuses leaving
  -- 'revoked' and any change of a set revoked_at.
  IF NEW.status = 'revoked' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'revoked') THEN
    NEW.revoked_at := coalesce(NEW.revoked_at, statement_timestamp());
  END IF;
  RETURN NEW;
END
$$;

COMMENT ON FUNCTION public.gridex_power_of_attorney_revocation_stamp_v1() IS
  'Stamps revoked_at when a fullmakt becomes revoked. Never clears it (20261219110000).';

CREATE OR REPLACE FUNCTION public.gridex_power_of_attorney_terminal_guard_v1()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  v_ended constant text[] := ARRAY['revoked', 'annulled', 'replaced', 'superseded', 'expired', 'rejected'];
  v_signed constant text[] := ARRAY['signed', 'active', 'accepted', 'completed'];
  v_old_status text := lower(btrim(coalesce(OLD.status, '')));
  v_changed text[];
BEGIN
  IF v_old_status = ANY (v_ended) AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'power_of_attorney_ended',
      DETAIL = format('A fullmakt with status %s has ended and keeps that status. A new fullmakt is required.', OLD.status);
  END IF;

  IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'power_of_attorney_revocation_immutable',
      DETAIL = 'The time a fullmakt was revoked is never cleared or changed.';
  END IF;

  IF v_old_status = ANY (v_signed) OR v_old_status = ANY (v_ended) OR OLD.signed_at IS NOT NULL THEN
    v_changed := array_remove(ARRAY[
      CASE WHEN nullif(btrim(OLD.signer_name), '') IS NOT NULL
             AND NEW.signer_name IS DISTINCT FROM OLD.signer_name THEN 'signer_name' END,
      CASE WHEN nullif(btrim(OLD.signer_identity_number), '') IS NOT NULL
             AND NEW.signer_identity_number IS DISTINCT FROM OLD.signer_identity_number THEN 'signer_identity_number' END,
      CASE WHEN nullif(btrim(OLD.method), '') IS NOT NULL
             AND NEW.method IS DISTINCT FROM OLD.method THEN 'method' END,
      CASE WHEN OLD.signed_at IS NOT NULL
             AND NEW.signed_at IS DISTINCT FROM OLD.signed_at THEN 'signed_at' END,
      CASE WHEN OLD.accepted_at IS NOT NULL
             AND NEW.accepted_at IS DISTINCT FROM OLD.accepted_at THEN 'accepted_at' END,
      CASE WHEN OLD.legal_text_version_id IS NOT NULL
             AND NEW.legal_text_version_id IS DISTINCT FROM OLD.legal_text_version_id THEN 'legal_text_version_id' END,
      CASE WHEN OLD.legal_bundle_version_document_id IS NOT NULL
             AND NEW.legal_bundle_version_document_id IS DISTINCT FROM OLD.legal_bundle_version_document_id
           THEN 'legal_bundle_version_document_id' END,
      CASE WHEN OLD.signed_scope_snapshot IS NOT NULL
             AND OLD.signed_scope_snapshot NOT IN ('[]'::jsonb, 'null'::jsonb)
             AND NEW.signed_scope_snapshot IS DISTINCT FROM OLD.signed_scope_snapshot THEN 'signed_scope_snapshot' END,
      CASE WHEN OLD.evidence_payload IS NOT NULL
             AND OLD.evidence_payload NOT IN ('{}'::jsonb, 'null'::jsonb)
             AND NOT coalesce(NEW.evidence_payload @> OLD.evidence_payload, false) THEN 'evidence_payload' END,
      CASE WHEN OLD.fullmakt_snapshot IS NOT NULL
             AND OLD.fullmakt_snapshot NOT IN ('{}'::jsonb, 'null'::jsonb)
             AND NOT coalesce(NEW.fullmakt_snapshot @> OLD.fullmakt_snapshot, false) THEN 'fullmakt_snapshot' END
    ], NULL);
    IF cardinality(v_changed) > 0 THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'power_of_attorney_signed_evidence_immutable',
        DETAIL = 'The signing evidence of a signed or ended fullmakt is only filled in, never replaced: '
                 || array_to_string(v_changed, ', ') || '.';
    END IF;
  END IF;

  RETURN NEW;
END
$$;

COMMENT ON FUNCTION public.gridex_power_of_attorney_terminal_guard_v1() IS
  'An ended fullmakt (revoked, annulled, replaced, superseded, expired, rejected) keeps its status, a set revoked_at is never cleared or changed, and the signing evidence of a signed or ended fullmakt is only filled in, never replaced (20261219110000).';

REVOKE ALL ON FUNCTION public.gridex_power_of_attorney_terminal_guard_v1() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS powers_of_attorney_terminal_guard_tg ON public.powers_of_attorney;
CREATE TRIGGER powers_of_attorney_terminal_guard_tg
  BEFORE UPDATE ON public.powers_of_attorney
  FOR EACH ROW EXECUTE FUNCTION public.gridex_power_of_attorney_terminal_guard_v1();
