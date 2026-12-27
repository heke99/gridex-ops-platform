-- OPS 1c. Check the final row after main's normalisation and stamp triggers.
-- Keep the existing function, signing requirements, audit and RLS intact.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.gridex_keep_ended_power_of_attorney_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE
  elapsed boolean := least(OLD.expires_at,
    public.gridex_poa_validity_end_v1(OLD.valid_to,OLD.valid_until)) <= statement_timestamp();
BEGIN
  IF (OLD.status IN ('revoked','expired','rejected','replaced','annulled','superseded')
      AND NEW.status IS DISTINCT FROM OLD.status)
     OR (OLD.revoked_at IS NOT NULL AND (
         NEW.revoked_at IS DISTINCT FROM OLD.revoked_at OR
         (NEW.status IS DISTINCT FROM OLD.status AND NEW.status <> 'revoked')))
     OR (elapsed AND (
         (NEW.status IS DISTINCT FROM OLD.status AND NEW.status NOT IN ('expired','revoked'))
         OR NEW.valid_to IS DISTINCT FROM OLD.valid_to
         OR NEW.valid_until IS DISTINCT FROM OLD.valid_until
         OR NEW.expires_at IS DISTINCT FROM OLD.expires_at)) THEN
    RAISE EXCEPTION 'power_of_attorney_ended' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_keep_ended_power_of_attorney_v1() FROM PUBLIC,anon,authenticated,service_role;

CREATE TRIGGER powers_of_attorney_terminal_guard_tg BEFORE UPDATE ON public.powers_of_attorney
  FOR EACH ROW EXECUTE FUNCTION public.gridex_keep_ended_power_of_attorney_v1();

-- The portal's paged read is a preflight only. A different external reference
-- can make a resend an INSERT instead of an UPDATE of the revoked row.
CREATE FUNCTION public.gridex_check_portal_poa_history_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $fn$
DECLARE
  prior record;
  prior_scopes text[];
  stopped_at timestamptz;
  document_id text := coalesce(NEW.legal_bundle_version_document_id::text,
    NEW.evidence_payload->>'legal_bundle_version_document_id',
    NEW.fullmakt_snapshot->>'legal_bundle_version_document_id');
  -- tenantSync always persists the normalized scopes in the snapshot, even
  -- when completing a draft whose original signed_scope_snapshot is empty.
  incoming_scopes jsonb := NEW.fullmakt_snapshot->'scopes';
BEGIN
  -- Lock live rows too. A concurrent revocation still looks signed at the
  -- start of this statement. FOR SHARE waits for that UPDATE and checks the
  -- committed version, holding the lock until this write commits or aborts.
  FOR prior IN
    SELECT p.reference, p.status, p.revoked_at,
      least(p.expires_at, public.gridex_poa_validity_end_v1(p.valid_to,p.valid_until)) AS validity_end,
      coalesce(p.legal_bundle_version_document_id::text,
        nullif(btrim(p.evidence_payload->>'legal_bundle_version_document_id'),''),
        nullif(btrim(p.fullmakt_snapshot->>'legal_bundle_version_document_id'),''),
        nullif(btrim(p.metadata->>'legal_bundle_document_id'),''),
        p.legal_text_version_id::text) AS prior_document,
      CASE
        WHEN jsonb_typeof(p.signed_scope_snapshot)='array' THEN p.signed_scope_snapshot
        WHEN jsonb_typeof(p.evidence_payload->'scopes')='array' THEN p.evidence_payload->'scopes'
        WHEN jsonb_typeof(p.fullmakt_snapshot->'scopes')='array' THEN p.fullmakt_snapshot->'scopes'
        WHEN jsonb_typeof(p.scope_summary->'scopes')='array' THEN p.scope_summary->'scopes'
        ELSE '[]'::jsonb
      END AS scopes
    FROM public.powers_of_attorney p
    WHERE p.company_id=NEW.company_id AND p.customer_id=NEW.customer_id
      AND p.contract_id IS NOT DISTINCT FROM NEW.contract_id
      AND p.scope=NEW.scope AND p.id IS DISTINCT FROM NEW.id
    ORDER BY p.id FOR SHARE OF p
  LOOP
    IF prior.revoked_at IS NULL
       AND prior.status NOT IN ('revoked','expired','rejected','replaced','annulled','superseded')
       AND (prior.validity_end IS NULL OR prior.validity_end > statement_timestamp()) THEN
      CONTINUE;
    END IF;
    IF NEW.reference IS NOT NULL AND NEW.reference=prior.reference THEN
      RAISE EXCEPTION 'power_of_attorney_reference_conflict' USING ERRCODE='55000';
    END IF;
    IF prior.prior_document IS NOT NULL AND document_id IS NOT NULL
       AND prior.prior_document <> document_id
       AND prior.prior_document IS DISTINCT FROM NEW.legal_text_version_id::text THEN
      CONTINUE;
    END IF;
    -- Unknown or empty archived scopes cannot rule out a supplier switch.
    SELECT array_agg(lower(btrim(s))) INTO prior_scopes
      FROM jsonb_array_elements_text(prior.scopes) AS scope_value(s)
      WHERE btrim(s)<>'';
    IF prior_scopes IS NOT NULL AND jsonb_typeof(incoming_scopes)='array'
       AND jsonb_array_length(incoming_scopes)>0 AND NOT (incoming_scopes ?| prior_scopes) THEN
      CONTINUE;
    END IF;
    stopped_at := coalesce(prior.revoked_at, prior.validity_end);
    IF stopped_at IS NULL OR NEW.accepted_at IS NULL
       OR NEW.accepted_at <= stopped_at OR NEW.accepted_at > statement_timestamp() THEN
      RAISE EXCEPTION 'power_of_attorney_reference_conflict' USING ERRCODE='55000';
    END IF;
  END LOOP;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_check_portal_poa_history_v1() FROM PUBLIC,anon,authenticated,service_role;

CREATE TRIGGER powers_of_attorney_tenant_acceptance_guard_tg
  BEFORE INSERT OR UPDATE OF accepted_at,accepted_source,status ON public.powers_of_attorney
  FOR EACH ROW WHEN (NEW.accepted_source='customer_portal' AND NEW.scope='supplier_switch'
    AND NEW.status IN ('signed','draft'))
  EXECUTE FUNCTION public.gridex_check_portal_poa_history_v1();

-- The portal can reuse a previously read signed row without updating it.
-- Resolve the mandate again when granting access, including draft activation.
-- The existing pending-verification trigger runs first and leaves a draft.
CREATE FUNCTION public.gridex_require_current_scope_poa_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $fn$
DECLARE
  document_poa public.powers_of_attorney.id%TYPE;
  document_type text;
  mandate_id public.powers_of_attorney.id%TYPE;
  camel text := NEW.metadata->>'powerOfAttorneyId';
  snake text := NEW.metadata->>'power_of_attorney_id';
  mandate record;
BEGIN
  IF NEW.authorization_document_id IS NOT NULL THEN
    SELECT d.power_of_attorney_id, d.document_type INTO document_poa, document_type
      FROM public.customer_authorization_documents d
      WHERE d.company_id=NEW.company_id AND d.customer_id=NEW.customer_id
        AND d.id=NEW.authorization_document_id FOR SHARE OF d;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'power_of_attorney_reference_conflict' USING ERRCODE='55000';
    END IF;
  END IF;

  -- Leave authorizations unrelated to a mandate alone. An existing link
  -- cannot be removed to turn a stale write into such an authorization.
  IF document_poa IS NULL AND document_type IS DISTINCT FROM 'power_of_attorney'
     AND camel IS NULL AND snake IS NULL THEN
    IF TG_OP='UPDATE' AND (OLD.metadata->>'powerOfAttorneyId' IS NOT NULL
       OR OLD.metadata->>'power_of_attorney_id' IS NOT NULL
       OR (OLD.authorization_document_id IS DISTINCT FROM NEW.authorization_document_id
          AND EXISTS (SELECT FROM public.customer_authorization_documents old_doc
            WHERE old_doc.company_id=OLD.company_id AND old_doc.customer_id=OLD.customer_id
              AND old_doc.id=OLD.authorization_document_id AND old_doc.power_of_attorney_id IS NOT NULL))) THEN
      RAISE EXCEPTION 'power_of_attorney_reference_conflict' USING ERRCODE='55000';
    END IF;
    RETURN NEW;
  END IF;

  mandate_id := coalesce(document_poa::text,camel,snake);
  IF mandate_id IS NULL OR (NEW.authorization_document_id IS NOT NULL AND document_poa IS NULL)
     OR camel<>mandate_id::text OR snake<>mandate_id::text
     OR NEW.revoked_at IS NOT NULL
     OR (TG_OP='UPDATE' AND (OLD.revoked_at IS NOT NULL OR OLD.status='revoked')) THEN
    RAISE EXCEPTION 'power_of_attorney_reference_conflict' USING ERRCODE='55000';
  END IF;

  -- An UPDATE already owns the scope row. A revoker locks the mandate
  -- first and then its scopes. Do not deadlock or abort that revocation.
  IF TG_OP='UPDATE' THEN
    SELECT p.status,p.revoked_at,p.expires_at,p.valid_to,p.valid_until INTO mandate
      FROM public.powers_of_attorney p WHERE p.company_id=NEW.company_id
        AND p.customer_id=NEW.customer_id AND p.id=mandate_id FOR SHARE OF p NOWAIT;
  ELSE
    SELECT p.status,p.revoked_at,p.expires_at,p.valid_to,p.valid_until INTO mandate
      FROM public.powers_of_attorney p WHERE p.company_id=NEW.company_id
        AND p.customer_id=NEW.customer_id AND p.id=mandate_id FOR SHARE OF p;
  END IF;
  IF NOT FOUND OR mandate.status IS NULL OR mandate.status NOT IN ('signed','accepted','active')
     OR mandate.revoked_at IS NOT NULL
     OR least(mandate.expires_at,
        public.gridex_poa_validity_end_v1(mandate.valid_to,mandate.valid_until)) <= clock_timestamp() THEN
    RAISE EXCEPTION 'power_of_attorney_reference_conflict' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
EXCEPTION WHEN invalid_text_representation OR lock_not_available THEN
  RAISE EXCEPTION 'power_of_attorney_reference_conflict' USING ERRCODE='55000';
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_require_current_scope_poa_v1() FROM PUBLIC,anon,authenticated,service_role;

CREATE TRIGGER authorization_scopes_require_current_poa_tg
  BEFORE INSERT OR UPDATE OF status,authorization_document_id,metadata,revoked_at ON public.authorization_scopes
  FOR EACH ROW WHEN (NEW.status='active')
  EXECUTE FUNCTION public.gridex_require_current_scope_poa_v1();

-- Preserve owner, ACL and the definer path. Revoke a grant by its document
-- within this company and customer. For a legacy grant without a linked
-- mandate use the recorded reference, never override another mandate.
DO $precondition$
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_proc p
    WHERE p.oid='public.gridex_power_of_attorney_revoke_scopes_v1()'::regprocedure
      AND p.prosecdef AND p.prorettype='trigger'::regtype
      AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=
        'e9fb365c92c21a4aa9ed701883d97d383866a258556196638e28834cb52bb740'
  ) THEN
    RAISE EXCEPTION 'power_of_attorney_revocation_prerequisite_changed' USING ERRCODE='55000';
  END IF;
END
$precondition$;

CREATE OR REPLACE FUNCTION public.gridex_power_of_attorney_revoke_scopes_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $fn$
BEGIN
  IF NEW.company_id IS NULL OR NEW.status IS DISTINCT FROM 'revoked' THEN
    RETURN NEW;
  END IF;
  UPDATE public.authorization_scopes s
     SET status = 'revoked',
         revoked_at = coalesce(s.revoked_at, NEW.revoked_at, statement_timestamp()),
         updated_at = statement_timestamp()
   WHERE s.company_id = NEW.company_id
     AND s.customer_id = NEW.customer_id
     AND (
       (s.authorization_document_id IS NULL AND
         coalesce(s.metadata->>'powerOfAttorneyId',s.metadata->>'power_of_attorney_id')=NEW.id::text)
       OR EXISTS (
         SELECT FROM public.customer_authorization_documents d
         WHERE d.company_id=NEW.company_id AND d.customer_id=NEW.customer_id
           AND d.id=s.authorization_document_id
           AND (d.power_of_attorney_id=NEW.id
                OR (d.power_of_attorney_id IS NULL AND
                  coalesce(s.metadata->>'powerOfAttorneyId',s.metadata->>'power_of_attorney_id')=NEW.id::text))
       )
     )
     AND (s.status IS DISTINCT FROM 'revoked' OR s.revoked_at IS NULL);
  RETURN NEW;
END
$fn$;
COMMIT;
