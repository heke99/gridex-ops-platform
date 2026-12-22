-- Customer matching on customers.legal_identity_key in the canonical
-- onboarding RPC (samlad åtgärdsplan 2026-12-19, plan 4.3 punkt 4.2).
--
-- gridex_onboard_customer_graph_core compared customers.normalized_personal_number
-- and normalized_org_number, which are digits only: '121212-1212' and
-- '19121212-1212' are the same person but different digits. An existing customer
-- stored in the other format was not found, so the RPC created a new customer
-- and the insert then hit customers_company_legal_identity_uidx with a raw
-- database error (public intake: no review case; staff: no candidate).
--
-- Changes, all inside the matching step (the audit_logs INSERT and every write
-- are byte-identical):
--  * the payload's legal identity key is computed with the same function the
--    customers trigger uses (gridex_swedish_legal_identity_v1, Stockholm date),
--    and a customer with that legal_identity_key is a candidate. The
--    digit-only comparisons stay, so rows without a key (invalid or listed
--    duplicates) are still found; one customer found both ways counts once.
--  * a selected customer (link_selected) is no longer reported as a legal
--    identity mismatch when only the format differs: the stored and entered
--    personnummer/organisationsnummer normalise to the same identity. An
--    entered value that cannot be normalised keeps the old digit comparison.
--
-- Fail closed: the core body must be exactly edacde4c (20261023232109, requalified
-- by 20261030131500); each anchor must occur exactly once; the result must be
-- exactly 75bbd130. Owner, SECURITY DEFINER, search_path and grants are kept.
-- The audit19 source contract still pins edacde4c for this core; it is not
-- changed here (see the delivery report: requalify edacde4c -> 75bbd130 with
-- the next audit19 batch).
BEGIN;

DO $qb11_onboard_core_legal_identity$
DECLARE
  v_oid oid := to_regprocedure('public.gridex_onboard_customer_graph_core(jsonb)');
  v_before_profile jsonb;
  v_body text;
  c_before_0 constant text := $needle$  v_candidate_count integer := 0;
$needle$;
  c_after_0 constant text := $needle$  v_candidate_count integer := 0;
  v_identity_today date := (statement_timestamp() at time zone 'Europe/Stockholm')::date;
  v_identity_key text;
$needle$;
  c_before_1 constant text := $needle$  v_existing_customer_id := nullif(btrim(p_command->>'existing_customer_id'), '')::uuid;
$needle$;
  c_after_1 constant text := $needle$  -- customers.legal_identity_key (SE1 10 digits / SE2 12 digits) finds the same
  -- person or organisation whatever format the identity was stored in.
  v_identity_key := public.gridex_swedish_legal_identity_v1(
    v_customer_payload->>'org_number', v_customer_payload->>'personal_number', v_identity_today);
  v_existing_customer_id := nullif(btrim(p_command->>'existing_customer_id'), '')::uuid;
$needle$;
  c_before_2 constant text := $needle$            nullif(btrim(v_customer_payload->>'personal_number'),'') is not null
            and c.normalized_personal_number is distinct from
                public.gridex_normalize_personal_number(v_customer_payload->>'personal_number')
$needle$;
  c_after_2 constant text := $needle$            nullif(btrim(v_customer_payload->>'personal_number'),'') is not null
            and c.normalized_personal_number is distinct from
                public.gridex_normalize_personal_number(v_customer_payload->>'personal_number')
            and (
              public.gridex_normalize_swedish_identity(v_customer_payload->>'personal_number','person',v_identity_today) is null
              or public.gridex_normalize_swedish_identity(c.personal_number,'person',v_identity_today) is distinct from
                 public.gridex_normalize_swedish_identity(v_customer_payload->>'personal_number','person',v_identity_today)
            )
$needle$;
  c_before_3 constant text := $needle$            nullif(btrim(v_customer_payload->>'org_number'),'') is not null
            and c.normalized_org_number is distinct from
                public.gridex_normalize_org_number(v_customer_payload->>'org_number')
$needle$;
  c_after_3 constant text := $needle$            nullif(btrim(v_customer_payload->>'org_number'),'') is not null
            and c.normalized_org_number is distinct from
                public.gridex_normalize_org_number(v_customer_payload->>'org_number')
            and (
              public.gridex_normalize_swedish_identity(v_customer_payload->>'org_number','organization',v_identity_today) is null
              or public.gridex_normalize_swedish_identity(c.org_number,'organization',v_identity_today) is distinct from
                 public.gridex_normalize_swedish_identity(v_customer_payload->>'org_number','organization',v_identity_today)
            )
$needle$;
  c_before_4 constant text := $needle$           and c.normalized_org_number = public.gridex_normalize_org_number(v_customer_payload->>'org_number')      ) matches
$needle$;
  c_after_4 constant text := $needle$           and c.normalized_org_number = public.gridex_normalize_org_number(v_customer_payload->>'org_number')
        union all
        select c.id
          from public.customers c
         where c.company_id = v_company_id
           and v_identity_key is not null
           and c.legal_identity_key = v_identity_key
      ) matches
$needle$;
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'onboarding_core_missing' USING ERRCODE = '42883';
  END IF;
  SELECT prosrc, to_jsonb(p) - 'prosrc' INTO STRICT v_body, v_before_profile FROM pg_proc p WHERE p.oid = v_oid;
  IF encode(sha256(convert_to(v_body, 'UTF8')), 'hex') <> 'edacde4cbe5c0dfdd7cd89a14cc40ad5f84ef4737e7a5e93a3a13b01147e7f27'
     OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = v_oid)
     OR (SELECT proconfig FROM pg_proc WHERE oid = v_oid) IS DISTINCT FROM ARRAY['search_path=public, extensions, pg_catalog, pg_temp'] THEN
    RAISE EXCEPTION 'onboarding_core_exact_predecessor_required' USING ERRCODE = '42501';
  END IF;
  IF (length(v_body) - length(replace(v_body, c_before_0, ''))) <> length(c_before_0) OR strpos(v_body, c_after_0) <> 0 THEN
    RAISE EXCEPTION 'onboarding_core_legal_identity_anchor_0_required' USING ERRCODE = '42501';
  END IF;
  v_body := replace(v_body, c_before_0, c_after_0);
  IF (length(v_body) - length(replace(v_body, c_before_1, ''))) <> length(c_before_1) OR strpos(v_body, c_after_1) <> 0 THEN
    RAISE EXCEPTION 'onboarding_core_legal_identity_anchor_1_required' USING ERRCODE = '42501';
  END IF;
  v_body := replace(v_body, c_before_1, c_after_1);
  IF (length(v_body) - length(replace(v_body, c_before_2, ''))) <> length(c_before_2) OR strpos(v_body, c_after_2) <> 0 THEN
    RAISE EXCEPTION 'onboarding_core_legal_identity_anchor_2_required' USING ERRCODE = '42501';
  END IF;
  v_body := replace(v_body, c_before_2, c_after_2);
  IF (length(v_body) - length(replace(v_body, c_before_3, ''))) <> length(c_before_3) OR strpos(v_body, c_after_3) <> 0 THEN
    RAISE EXCEPTION 'onboarding_core_legal_identity_anchor_3_required' USING ERRCODE = '42501';
  END IF;
  v_body := replace(v_body, c_before_3, c_after_3);
  IF (length(v_body) - length(replace(v_body, c_before_4, ''))) <> length(c_before_4) OR strpos(v_body, c_after_4) <> 0 THEN
    RAISE EXCEPTION 'onboarding_core_legal_identity_anchor_4_required' USING ERRCODE = '42501';
  END IF;
  v_body := replace(v_body, c_before_4, c_after_4);
  IF encode(sha256(convert_to(v_body, 'UTF8')), 'hex') <> '75bbd130fb6e165fa1abbfcaafec7d05de24ceb7cd05a35934fa70ca0c693c8b' THEN
    RAISE EXCEPTION 'onboarding_core_unexpected_result' USING ERRCODE = '42501';
  END IF;
  EXECUTE format(
    'CREATE OR REPLACE FUNCTION public.gridex_onboard_customer_graph_core(p_command jsonb) RETURNS jsonb '
    'LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''public'', ''extensions'', ''pg_catalog'', ''pg_temp'' AS %L',
    v_body);
  IF (SELECT to_jsonb(p) - 'prosrc' FROM pg_proc p WHERE p.oid = v_oid) IS DISTINCT FROM v_before_profile
     OR (SELECT encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') FROM pg_proc WHERE oid = v_oid)
        <> '75bbd130fb6e165fa1abbfcaafec7d05de24ceb7cd05a35934fa70ca0c693c8b' THEN
    RAISE EXCEPTION 'onboarding_core_metadata_must_be_preserved' USING ERRCODE = '42501';
  END IF;
END
$qb11_onboard_core_legal_identity$;

COMMIT;
