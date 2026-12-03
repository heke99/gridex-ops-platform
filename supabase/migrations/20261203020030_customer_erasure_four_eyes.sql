-- GDPR erasure: four-eyes control (owner decision 2026-12-02,
-- docs/gdpr/erasure-flow.md). Internal Gridex OPS control for erasure and
-- irreversible anonymisation:
-- 1. The first handler proposes the exact scope: categories, the affected
--    object ids per erasable category, the preserved categories and (when
--    Gridex is processor) the controller's instruction. The scope is hashed.
-- 2. A second person with customers.erasure.execute in the same company
--    reviews scope and preservation and approves that exact plan hash.
--    Self-approval is refused by the command and by a table constraint.
-- 3. Only the proposer executes. Execution recomputes the scope; a different
--    hash refuses (customer_erasure_scope_changed) and needs a new proposal
--    and a new approval.
-- 4. gridex_decide_customer_erasure_v1 keeps 'reject' (no data changes) and
--    refuses a single-handler 'execute'. Unexecuted single-handler decisions
--    are withdrawn to 'assessed' with an audit row.
-- 5. gridex_anonymize_customer_v1 is no longer executable by service_role;
--    only the approved case (and re-apply of an executed erasure) reaches it.
-- 6. Re-applying an imported ledger entry requires a person other than the
--    importer, so a crafted import cannot erase data with one person.
-- Audit rows name proposer, approver and executor and never contain erased values.

-- 1. Columns ------------------------------------------------------------------

ALTER TABLE public.customer_erasure_cases
  ADD COLUMN proposal_plan jsonb CHECK (proposal_plan IS NULL OR jsonb_typeof(proposal_plan) = 'object'),
  ADD COLUMN proposal_scope jsonb CHECK (proposal_scope IS NULL OR jsonb_typeof(proposal_scope) = 'object'),
  ADD COLUMN proposal_plan_hash text CHECK (proposal_plan_hash IS NULL OR proposal_plan_hash ~ '^[0-9a-f]{64}$'),
  ADD COLUMN proposal_rationale text CHECK (proposal_rationale IS NULL OR length(proposal_rationale) BETWEEN 10 AND 2000),
  ADD COLUMN proposed_at timestamptz,
  ADD COLUMN proposed_by uuid,
  ADD COLUMN approved_plan_hash text CHECK (approved_plan_hash IS NULL OR approved_plan_hash ~ '^[0-9a-f]{64}$'),
  ADD COLUMN approval_rationale text CHECK (approval_rationale IS NULL OR length(approval_rationale) BETWEEN 10 AND 2000),
  ADD COLUMN approved_at timestamptz,
  ADD COLUMN approved_by uuid,
  ADD COLUMN four_eyes_required boolean NOT NULL DEFAULT true;

ALTER TABLE public.customer_erasure_ledger ADD COLUMN recorded_by uuid;

-- 2. Transition of existing rows ----------------------------------------------

-- Erasures executed before this control stay as they are (documented legacy).
UPDATE public.customer_erasure_cases SET four_eyes_required = false WHERE executed_at IS NOT NULL;

-- Unexecuted single-handler decisions are withdrawn and need a proposal and approval.
ALTER TABLE public.customer_erasure_cases DROP CONSTRAINT customer_erasure_cases_state;
ALTER TABLE public.customer_erasure_cases DROP CONSTRAINT customer_erasure_cases_status_check;

INSERT INTO public.audit_logs (actor_user_id, company_id, entity_type, entity_id, action, metadata)
SELECT decided_by, company_id, 'customer_erasure_case', id::text, 'customer_erasure.decision_withdrawn',
  jsonb_build_object('case_reference', case_reference, 'reason', 'four_eyes_required',
    'migration', '20261203020030_customer_erasure_four_eyes')
FROM public.customer_erasure_cases WHERE status = 'decided';

UPDATE public.customer_erasure_cases
SET status = 'assessed', decision_outcome = NULL, decision_rationale = NULL, decision_plan = NULL,
    decided_at = NULL, decided_by = NULL, updated_at = now()
WHERE status = 'decided';

-- 3. Constraints --------------------------------------------------------------

ALTER TABLE public.customer_erasure_cases
  ADD CONSTRAINT customer_erasure_cases_status_check CHECK (
    status IN ('assessed', 'proposed', 'approved', 'executing', 'completed', 'rejected', 'cancelled')),
  ADD CONSTRAINT customer_erasure_cases_state CHECK (
    (status = 'assessed' AND decision_outcome IS NULL AND proposed_at IS NULL AND approved_at IS NULL)
    OR (status = 'proposed' AND decision_outcome IS NULL AND proposed_at IS NOT NULL AND approved_at IS NULL)
    OR (status = 'approved' AND decision_outcome = 'execute' AND decision_plan IS NOT NULL AND approved_at IS NOT NULL)
    OR (status IN ('executing', 'completed') AND decision_outcome = 'execute' AND decision_plan IS NOT NULL)
    OR (status = 'rejected' AND decision_outcome = 'reject')
    OR (status = 'cancelled' AND cancel_reason IS NOT NULL)),
  ADD CONSTRAINT customer_erasure_cases_proposal_complete CHECK (
    (proposed_at IS NULL) = (proposed_by IS NULL)
    AND (proposed_at IS NULL) = (proposal_plan IS NULL)
    AND (proposed_at IS NULL) = (proposal_scope IS NULL)
    AND (proposed_at IS NULL) = (proposal_plan_hash IS NULL)
    AND (proposed_at IS NULL) = (proposal_rationale IS NULL)),
  ADD CONSTRAINT customer_erasure_cases_approval_complete CHECK (
    (approved_at IS NULL) = (approved_by IS NULL)
    AND (approved_at IS NULL) = (approved_plan_hash IS NULL)
    AND (approved_at IS NULL) = (approval_rationale IS NULL)
    AND (approved_at IS NULL OR proposed_at IS NOT NULL)),
  -- The approver is never the proposer, and approves exactly the proposed plan.
  ADD CONSTRAINT customer_erasure_cases_no_self_approval CHECK (
    approved_by IS NULL OR approved_by <> proposed_by),
  ADD CONSTRAINT customer_erasure_cases_approval_matches_proposal CHECK (
    approved_plan_hash IS NULL OR approved_plan_hash = proposal_plan_hash),
  -- Execution needs an approval by someone else and is done by the proposer.
  ADD CONSTRAINT customer_erasure_cases_four_eyes_execution CHECK (
    NOT four_eyes_required OR status NOT IN ('executing', 'completed')
    OR (approved_at IS NOT NULL AND executed_by = proposed_by AND executed_by <> approved_by)),
  ADD CONSTRAINT customer_erasure_cases_four_eyes_legacy CHECK (four_eyes_required OR executed_at IS NOT NULL);

DROP INDEX public.customer_erasure_cases_one_open_uidx;
CREATE UNIQUE INDEX customer_erasure_cases_one_open_uidx
  ON public.customer_erasure_cases (company_id, customer_id)
  WHERE status IN ('assessed', 'proposed', 'approved', 'executing');

-- The legacy flag can never be set on new cases or switched off later.
CREATE FUNCTION public.gridex_customer_erasure_four_eyes_flag_guard_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF (TG_OP = 'INSERT' AND NOT NEW.four_eyes_required)
     OR (TG_OP = 'UPDATE' AND NEW.four_eyes_required IS DISTINCT FROM OLD.four_eyes_required) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'customer_erasure_four_eyes_flag_immutable';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.gridex_customer_erasure_four_eyes_flag_guard_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER customer_erasure_four_eyes_flag_guard BEFORE INSERT OR UPDATE OF four_eyes_required
  ON public.customer_erasure_cases FOR EACH ROW EXECUTE FUNCTION public.gridex_customer_erasure_four_eyes_flag_guard_v1();

-- 4. Scope and plan hash ------------------------------------------------------

-- Exact scope of a plan: per erasable category the ids of the rows the
-- execution changes or removes, the preserved categories and the controller's
-- instruction. Ids only; never values.
CREATE FUNCTION public.gridex_customer_erasure_scope_v1(
  p_company_id uuid, p_customer_id uuid, p_plan jsonb, p_instruction jsonb
) RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
  v_erasable text[];
  v_objects jsonb := '{}'::jsonb;
  v_customer jsonb := jsonb_build_array(p_customer_id);
BEGIN
  SELECT coalesce(array_agg(value ORDER BY value), ARRAY[]::text[]) INTO v_erasable
  FROM jsonb_array_elements_text(coalesce(p_plan -> 'erasable', '[]'::jsonb));

  IF 'identity_master' = ANY (v_erasable) THEN
    -- gridex_anonymize_customer_v1 rewrites the customer and its dependent rows.
    v_objects := v_objects || jsonb_build_object('identity_master', jsonb_build_object(
      'customers', v_customer,
      'customer_addresses', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_addresses x
                             WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id),
      'customer_contacts', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_contacts x
                            WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id),
      'customer_portal_accounts', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_portal_accounts x
                                   WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id),
      'customer_portal_identities', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_portal_identities x
                                     WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id),
      'customer_internal_notes', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_internal_notes x
                                  WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id)));
  END IF;
  IF 'contact_channels' = ANY (v_erasable) THEN
    v_objects := v_objects || jsonb_build_object('contact_channels', jsonb_build_object(
      'customers', (SELECT coalesce(jsonb_agg(c.id), '[]'::jsonb) FROM public.customers c
                    WHERE c.id = p_customer_id AND c.company_id = p_company_id
                      AND (c.email IS NOT NULL OR c.invoice_email IS NOT NULL OR c.phone IS NOT NULL)),
      'customer_contacts', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_contacts x
                            WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id
                              AND (x.name IS NOT NULL OR x.email IS NOT NULL OR x.phone IS NOT NULL OR x.title IS NOT NULL
                                   OR x.metadata <> '{}'::jsonb))));
  END IF;
  IF 'portal_access' = ANY (v_erasable) THEN
    v_objects := v_objects || jsonb_build_object('portal_access', jsonb_build_object(
      'customer_portal_accounts', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_portal_accounts x
                                   WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id),
      'customer_portal_identities', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_portal_identities x
                                     WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id)));
  END IF;
  IF 'internal_notes' = ANY (v_erasable) THEN
    v_objects := v_objects || jsonb_build_object('internal_notes', jsonb_build_object(
      'customer_internal_notes', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_internal_notes x
                                  WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id
                                    AND (x.body NOT IN ('[Anteckning borttagen vid anonymisering]', '[Anteckning borttagen vid radering]')
                                         OR x.note IS NOT NULL OR x.metadata <> '{}'::jsonb))));
  END IF;
  IF 'support_attachments' = ANY (v_erasable) THEN
    v_objects := v_objects || jsonb_build_object('support_attachments', jsonb_build_object(
      'customer_case_attachments', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_case_attachments x
                                    WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id)));
  END IF;
  IF 'supporting_documents' = ANY (v_erasable) THEN
    v_objects := v_objects || jsonb_build_object('supporting_documents', jsonb_build_object(
      'customer_documents', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_documents x
                             WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id
                               AND public.gridex_customer_erasure_document_class_v1(x) = 'supporting_documents')));
  END IF;
  IF 'projections' = ANY (v_erasable) THEN
    v_objects := v_objects || jsonb_build_object('projections', jsonb_build_object(
      'customer_readiness_snapshots', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_readiness_snapshots x
                                       WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id)));
  END IF;

  RETURN jsonb_build_object(
    'customerId', p_customer_id,
    'categories', (SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('key', x ->> 'key', 'action', x ->> 'action',
                     'reason', x ->> 'reason', 'retainUntil', x ->> 'retainUntil')) ORDER BY x ->> 'key'), '[]'::jsonb)
                   FROM jsonb_array_elements(coalesce(p_plan -> 'categories', '[]'::jsonb)) x),
    'erasable', to_jsonb(v_erasable),
    'preserved', (SELECT coalesce(jsonb_agg(x ->> 'key' ORDER BY x ->> 'key'), '[]'::jsonb)
                  FROM jsonb_array_elements(coalesce(p_plan -> 'categories', '[]'::jsonb)) x WHERE x ->> 'action' = 'retain'),
    'objects', v_objects,
    'instruction', CASE WHEN p_instruction IS NULL THEN 'null'::jsonb
                   ELSE jsonb_build_object('reference', p_instruction ->> 'reference', 'instructedAction', p_instruction ->> 'instructedAction') END);
END $$;

-- jsonb text output is canonical (sorted keys), so equal scopes hash equally.
CREATE FUNCTION public.gridex_customer_erasure_scope_hash_v1(p_scope jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT encode(sha256(convert_to(p_scope::text, 'UTF8')), 'hex')
$$;

CREATE FUNCTION public.gridex_customer_erasure_scope_counts_v1(p_scope jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT coalesce(jsonb_object_agg(c.key, (SELECT coalesce(sum(jsonb_array_length(t.value)), 0) FROM jsonb_each(c.value) t)), '{}'::jsonb)
  FROM jsonb_each(coalesce(p_scope -> 'objects', '{}'::jsonb)) c
$$;

REVOKE ALL ON FUNCTION public.gridex_customer_erasure_scope_v1(uuid, uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_customer_erasure_scope_hash_v1(jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_customer_erasure_scope_counts_v1(jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- 5. Commands -----------------------------------------------------------------

CREATE FUNCTION public.gridex_propose_customer_erasure_v1(
  p_company_id uuid, p_case_id uuid, p_actor_user_id uuid, p_proposal jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_case public.customer_erasure_cases%rowtype;
  v_rationale text := btrim(coalesce(p_proposal ->> 'rationale', ''));
  v_plan jsonb;
  v_scope jsonb;
  v_hash text;
BEGIN
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
  IF jsonb_typeof(p_proposal) IS DISTINCT FROM 'object' OR length(v_rationale) NOT BETWEEN 10 AND 2000 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_erasure_decision_invalid';
  END IF;
  v_case := public.gridex_customer_erasure_lock_case_v1(p_company_id, p_case_id);
  IF v_case.status <> 'assessed' THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_case_state_invalid', DETAIL = v_case.status;
  END IF;
  IF v_case.gridex_role = 'processor' THEN
    IF v_case.instruction IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_controller_instruction_required';
    END IF;
    IF v_case.instruction ->> 'instructedAction' IS DISTINCT FROM 'erase' THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_decision_conflicts_with_instruction';
    END IF;
  END IF;
  PERFORM 1 FROM public.customers WHERE id = v_case.customer_id AND company_id = p_company_id FOR UPDATE;
  v_plan := public.gridex_customer_erasure_plan_v1(p_company_id, v_case.customer_id);
  IF jsonb_array_length(v_plan -> 'erasable') = 0 THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_nothing_erasable';
  END IF;
  v_scope := public.gridex_customer_erasure_scope_v1(p_company_id, v_case.customer_id, v_plan,
    CASE WHEN v_case.gridex_role = 'processor' THEN v_case.instruction END);
  v_hash := public.gridex_customer_erasure_scope_hash_v1(v_scope);

  UPDATE public.customer_erasure_cases
  SET status = 'proposed', inventory = v_plan, proposal_plan = v_plan, proposal_scope = v_scope, proposal_plan_hash = v_hash,
      proposal_rationale = v_rationale, proposed_at = now(), proposed_by = p_actor_user_id, updated_at = now()
  WHERE id = v_case.id;
  PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_erasure_case', v_case.id,
    'customer_erasure.proposed', jsonb_build_object('case_reference', v_case.case_reference, 'plan_hash', v_hash,
      'proposed_by', p_actor_user_id, 'categories', v_scope -> 'erasable', 'preserved', v_scope -> 'preserved',
      'object_counts', public.gridex_customer_erasure_scope_counts_v1(v_scope), 'gridex_role', v_case.gridex_role,
      'instruction_reference', v_case.instruction ->> 'reference'));
  RETURN jsonb_build_object('caseId', v_case.id, 'status', 'proposed', 'planHash', v_hash, 'scope', v_scope, 'plan', v_plan);
END $$;

CREATE FUNCTION public.gridex_approve_customer_erasure_v1(
  p_company_id uuid, p_case_id uuid, p_actor_user_id uuid, p_approval jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_case public.customer_erasure_cases%rowtype;
  v_rationale text := btrim(coalesce(p_approval ->> 'rationale', ''));
  v_reviewed text := p_approval ->> 'planHash';
  v_plan jsonb;
  v_hash text;
BEGIN
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
  IF jsonb_typeof(p_approval) IS DISTINCT FROM 'object' OR length(v_rationale) NOT BETWEEN 10 AND 2000
     OR coalesce(v_reviewed, '') !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_erasure_approval_invalid';
  END IF;
  v_case := public.gridex_customer_erasure_lock_case_v1(p_company_id, p_case_id);
  IF v_case.status <> 'proposed' THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_case_state_invalid', DETAIL = v_case.status;
  END IF;
  IF p_actor_user_id = v_case.proposed_by THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'customer_erasure_self_approval_forbidden';
  END IF;
  -- The approver approves the plan version they reviewed, and it must still be current.
  IF v_reviewed IS DISTINCT FROM v_case.proposal_plan_hash THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_scope_changed';
  END IF;
  PERFORM 1 FROM public.customers WHERE id = v_case.customer_id AND company_id = p_company_id FOR UPDATE;
  v_plan := public.gridex_customer_erasure_plan_v1(p_company_id, v_case.customer_id);
  v_hash := public.gridex_customer_erasure_scope_hash_v1(public.gridex_customer_erasure_scope_v1(
    p_company_id, v_case.customer_id, v_plan, CASE WHEN v_case.gridex_role = 'processor' THEN v_case.instruction END));
  IF v_hash IS DISTINCT FROM v_case.proposal_plan_hash THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_scope_changed',
      HINT = 'Omfattningen har ändrats sedan förslaget. Gör en ny bedömning och ett nytt förslag.';
  END IF;

  UPDATE public.customer_erasure_cases
  SET status = 'approved', approved_plan_hash = v_case.proposal_plan_hash, approval_rationale = v_rationale,
      approved_at = now(), approved_by = p_actor_user_id,
      decision_outcome = 'execute', decision_plan = v_case.proposal_plan, decision_rationale = v_case.proposal_rationale,
      decided_at = now(), decided_by = p_actor_user_id, updated_at = now()
  WHERE id = v_case.id;
  PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_erasure_case', v_case.id,
    'customer_erasure.approved', jsonb_build_object('case_reference', v_case.case_reference, 'plan_hash', v_case.proposal_plan_hash,
      'proposed_by', v_case.proposed_by, 'approved_by', p_actor_user_id, 'categories', v_case.proposal_scope -> 'erasable',
      'preserved', v_case.proposal_scope -> 'preserved'));
  RETURN jsonb_build_object('caseId', v_case.id, 'status', 'approved', 'planHash', v_case.proposal_plan_hash);
END $$;

CREATE FUNCTION public.gridex_return_customer_erasure_proposal_v1(
  p_company_id uuid, p_case_id uuid, p_actor_user_id uuid, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_case public.customer_erasure_cases%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
BEGIN
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
  IF length(v_reason) NOT BETWEEN 5 AND 500 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_erasure_cancel_reason_invalid';
  END IF;
  v_case := public.gridex_customer_erasure_lock_case_v1(p_company_id, p_case_id);
  IF v_case.status <> 'proposed' THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_case_state_invalid', DETAIL = v_case.status;
  END IF;
  UPDATE public.customer_erasure_cases
  SET status = 'assessed', proposal_plan = NULL, proposal_scope = NULL, proposal_plan_hash = NULL, proposal_rationale = NULL,
      proposed_at = NULL, proposed_by = NULL, updated_at = now()
  WHERE id = v_case.id;
  PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_erasure_case', v_case.id,
    'customer_erasure.proposal_returned', jsonb_build_object('case_reference', v_case.case_reference,
      'plan_hash', v_case.proposal_plan_hash, 'proposed_by', v_case.proposed_by, 'returned_by', p_actor_user_id,
      'reason', v_reason));
  RETURN jsonb_build_object('caseId', v_case.id, 'status', 'assessed');
END $$;

-- 'reject' changes no data and stays a single-handler decision; 'execute' needs four eyes.
CREATE OR REPLACE FUNCTION public.gridex_decide_customer_erasure_v1(
  p_company_id uuid, p_case_id uuid, p_actor_user_id uuid, p_decision jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_case public.customer_erasure_cases%rowtype;
  v_outcome text := p_decision ->> 'outcome';
  v_rationale text := btrim(coalesce(p_decision ->> 'rationale', ''));
BEGIN
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
  IF jsonb_typeof(p_decision) IS DISTINCT FROM 'object' OR v_outcome IS NULL OR v_outcome NOT IN ('execute', 'reject')
     OR length(v_rationale) NOT BETWEEN 10 AND 2000 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_erasure_decision_invalid';
  END IF;
  IF v_outcome = 'execute' THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_four_eyes_required',
      HINT = 'Föreslå omfattningen; en annan behörig person godkänner innan du verkställer.';
  END IF;
  v_case := public.gridex_customer_erasure_lock_case_v1(p_company_id, p_case_id);
  IF v_case.status <> 'assessed' THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_case_state_invalid', DETAIL = v_case.status;
  END IF;
  IF v_case.gridex_role = 'processor' THEN
    IF v_case.instruction IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_controller_instruction_required';
    END IF;
    IF v_case.instruction ->> 'instructedAction' IS DISTINCT FROM 'reject' THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_decision_conflicts_with_instruction';
    END IF;
  END IF;
  UPDATE public.customer_erasure_cases
  SET status = 'rejected', decision_outcome = 'reject', decision_rationale = v_rationale, decided_at = now(),
      decided_by = p_actor_user_id, closed_at = now(), closed_by = p_actor_user_id, updated_at = now()
  WHERE id = v_case.id;
  PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_erasure_case', v_case.id,
    'customer_erasure.rejected', jsonb_build_object('case_reference', v_case.case_reference, 'outcome', 'reject',
      'gridex_role', v_case.gridex_role, 'instruction_reference', v_case.instruction ->> 'reference'));
  RETURN jsonb_build_object('caseId', v_case.id, 'status', 'rejected');
END $$;

-- A new assessment withdraws any proposal and approval.
CREATE OR REPLACE FUNCTION public.gridex_reassess_customer_erasure_case_v1(p_company_id uuid, p_case_id uuid, p_actor_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_case public.customer_erasure_cases%rowtype;
  v_plan jsonb;
BEGIN
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
  v_case := public.gridex_customer_erasure_lock_case_v1(p_company_id, p_case_id);
  IF v_case.status NOT IN ('assessed', 'proposed', 'approved') THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_case_state_invalid', DETAIL = v_case.status;
  END IF;
  v_plan := public.gridex_customer_erasure_plan_v1(p_company_id, v_case.customer_id);
  UPDATE public.customer_erasure_cases
  SET status = 'assessed', inventory = v_plan, assessed_at = now(), decision_outcome = NULL, decision_rationale = NULL,
      decision_plan = NULL, decided_at = NULL, decided_by = NULL,
      proposal_plan = NULL, proposal_scope = NULL, proposal_plan_hash = NULL, proposal_rationale = NULL,
      proposed_at = NULL, proposed_by = NULL,
      approved_plan_hash = NULL, approval_rationale = NULL, approved_at = NULL, approved_by = NULL, updated_at = now()
  WHERE id = v_case.id;
  PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_erasure_case', v_case.id,
    'customer_erasure.reassessed', jsonb_build_object('case_reference', v_case.case_reference,
      'previous_status', v_case.status, 'withdrawn_plan_hash', v_case.proposal_plan_hash, 'erasable', v_plan -> 'erasable'));
  RETURN jsonb_build_object('caseId', v_case.id, 'status', 'assessed', 'inventory', v_plan);
END $$;

CREATE OR REPLACE FUNCTION public.gridex_cancel_customer_erasure_case_v1(
  p_company_id uuid, p_case_id uuid, p_actor_user_id uuid, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_case public.customer_erasure_cases%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
BEGIN
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
  IF length(v_reason) NOT BETWEEN 5 AND 500 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_erasure_cancel_reason_invalid';
  END IF;
  v_case := public.gridex_customer_erasure_lock_case_v1(p_company_id, p_case_id);
  IF v_case.status NOT IN ('assessed', 'proposed', 'approved') THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_case_state_invalid', DETAIL = v_case.status;
  END IF;
  -- Proposal and approval stay on the cancelled case as evidence; the decision is withdrawn.
  UPDATE public.customer_erasure_cases
  SET status = 'cancelled', cancel_reason = v_reason, decision_outcome = NULL, decision_rationale = NULL, decision_plan = NULL,
      decided_at = NULL, decided_by = NULL, closed_at = now(), closed_by = p_actor_user_id, updated_at = now()
  WHERE id = v_case.id;
  PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_erasure_case', v_case.id,
    'customer_erasure.cancelled', jsonb_build_object('case_reference', v_case.case_reference, 'previous_status', v_case.status));
  RETURN jsonb_build_object('caseId', v_case.id, 'status', 'cancelled');
END $$;

CREATE OR REPLACE FUNCTION public.gridex_execute_customer_erasure_v1(p_company_id uuid, p_case_id uuid, p_actor_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_case public.customer_erasure_cases%rowtype;
  v_plan jsonb;
  v_hash text;
  v_categories text[];
  v_objects jsonb;
  v_status text;
BEGIN
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
  v_case := public.gridex_customer_erasure_lock_case_v1(p_company_id, p_case_id);
  IF v_case.status <> 'approved' OR v_case.decision_outcome IS DISTINCT FROM 'execute' THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_case_state_invalid', DETAIL = v_case.status;
  END IF;
  IF p_actor_user_id IS DISTINCT FROM v_case.proposed_by OR p_actor_user_id = v_case.approved_by THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'customer_erasure_executor_must_be_proposer';
  END IF;
  PERFORM 1 FROM public.customers WHERE id = v_case.customer_id AND company_id = p_company_id FOR UPDATE;

  v_plan := public.gridex_customer_erasure_plan_v1(p_company_id, v_case.customer_id);
  v_hash := public.gridex_customer_erasure_scope_hash_v1(public.gridex_customer_erasure_scope_v1(
    p_company_id, v_case.customer_id, v_plan, CASE WHEN v_case.gridex_role = 'processor' THEN v_case.instruction END));
  IF v_hash IS DISTINCT FROM v_case.approved_plan_hash THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_scope_changed',
      HINT = 'Omfattningen har ändrats sedan godkännandet. Gör en ny bedömning, ett nytt förslag och ett nytt godkännande.';
  END IF;
  SELECT coalesce(array_agg(value), ARRAY[]::text[]) INTO v_categories
  FROM jsonb_array_elements_text(v_case.decision_plan -> 'erasable');
  IF cardinality(v_categories) = 0 THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_nothing_erasable';
  END IF;

  v_objects := public.gridex_customer_erasure_apply_v1(p_company_id, v_case.customer_id, p_actor_user_id, v_case.id, v_categories);

  INSERT INTO public.customer_erasure_ledger (company_id, customer_id, case_id, case_reference, categories, executed_at, executed_by,
    source, recorded_by)
  VALUES (p_company_id, v_case.customer_id, v_case.id, v_case.case_reference, v_categories, now(), p_actor_user_id,
    'execution', p_actor_user_id);

  v_status := CASE WHEN jsonb_array_length(v_objects) > 0 THEN 'executing' ELSE 'completed' END;
  UPDATE public.customer_erasure_cases
  SET status = v_status, executed_at = now(), executed_by = p_actor_user_id,
      closed_at = CASE WHEN v_status = 'completed' THEN now() END,
      closed_by = CASE WHEN v_status = 'completed' THEN p_actor_user_id END,
      updated_at = now()
  WHERE id = v_case.id;

  PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_erasure_case', v_case.id,
    'customer_erasure.executed', jsonb_build_object('case_reference', v_case.case_reference, 'customer_id', v_case.customer_id,
      'categories', to_jsonb(v_categories), 'storage_objects', jsonb_array_length(v_objects),
      'plan_hash', v_case.approved_plan_hash, 'proposed_by', v_case.proposed_by, 'approved_by', v_case.approved_by,
      'executed_by', p_actor_user_id));
  IF v_status = 'completed' THEN
    PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_erasure_case', v_case.id,
      'customer_erasure.completed', jsonb_build_object('case_reference', v_case.case_reference));
  END IF;
  RETURN jsonb_build_object('caseId', v_case.id, 'status', v_status, 'categories', to_jsonb(v_categories),
    'storageObjects', v_objects);
END $$;

-- Imported entries carry the importer; re-applying them needs a second person.
CREATE OR REPLACE FUNCTION public.gridex_customer_erasure_ledger_import_v1(p_company_id uuid, p_actor_user_id uuid, p_document jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  e jsonb;
  v_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_categories text[];
  v_inserted integer := 0;
  v_present integer := 0;
  v_missing integer := 0;
  v_rows integer;
BEGIN
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
  IF jsonb_typeof(p_document) IS DISTINCT FROM 'object'
     OR p_document ->> 'format' IS DISTINCT FROM 'gridex-customer-erasure-ledger/v1'
     OR p_document ->> 'companyId' IS DISTINCT FROM p_company_id::text
     OR jsonb_typeof(p_document -> 'entries') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_document -> 'entries') > 10000 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_erasure_ledger_document_invalid';
  END IF;
  FOR e IN SELECT value FROM jsonb_array_elements(p_document -> 'entries') LOOP
    IF jsonb_typeof(e) IS DISTINCT FROM 'object' OR coalesce(e ->> 'customerId', '') !~ v_uuid
       OR coalesce(e ->> 'caseId', '') !~ v_uuid OR coalesce(e ->> 'executedBy', '') !~ v_uuid
       OR coalesce(e ->> 'caseReference', '') !~ '^GDPR-[0-9]{8}-[0-9A-F]{8}$'
       OR jsonb_typeof(e -> 'categories') IS DISTINCT FROM 'array' OR e ->> 'executedAt' IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_erasure_ledger_document_invalid';
    END IF;
    SELECT coalesce(array_agg(value), ARRAY[]::text[]) INTO v_categories FROM jsonb_array_elements_text(e -> 'categories');
    IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id = (e ->> 'customerId')::uuid AND company_id = p_company_id) THEN
      v_missing := v_missing + 1;
      CONTINUE;
    END IF;
    INSERT INTO public.customer_erasure_ledger (company_id, customer_id, case_id, case_reference, categories, executed_at, executed_by,
      source, recorded_by)
    VALUES (p_company_id, (e ->> 'customerId')::uuid, (e ->> 'caseId')::uuid, e ->> 'caseReference', v_categories,
      (e ->> 'executedAt')::timestamptz, (e ->> 'executedBy')::uuid, 'import', p_actor_user_id)
    ON CONFLICT (company_id, customer_id, case_id) DO NOTHING;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows = 1 THEN v_inserted := v_inserted + 1; ELSE v_present := v_present + 1; END IF;
  END LOOP;
  PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'company', p_company_id,
    'customer_erasure.ledger_imported', jsonb_build_object('inserted', v_inserted, 'already_present', v_present,
      'customer_missing', v_missing, 'imported_by', p_actor_user_id));
  RETURN jsonb_build_object('inserted', v_inserted, 'alreadyPresent', v_present, 'customerMissing', v_missing);
END $$;

CREATE OR REPLACE FUNCTION public.gridex_reapply_customer_erasure_v1(p_company_id uuid, p_customer_id uuid, p_actor_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_violations text[];
  v_case_id uuid;
  v_objects jsonb;
BEGIN
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
  PERFORM 1 FROM public.customers WHERE id = p_customer_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'customer_not_found_for_tenant';
  END IF;
  SELECT case_id INTO v_case_id FROM public.customer_erasure_ledger
  WHERE company_id = p_company_id AND customer_id = p_customer_id ORDER BY executed_at DESC, id DESC LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'customer_erasure_ledger_entry_missing';
  END IF;
  v_violations := public.gridex_customer_erasure_violations_v1(p_company_id, p_customer_id);
  IF cardinality(v_violations) = 0 THEN
    RETURN jsonb_build_object('customerId', p_customer_id, 'reapplied', '[]'::jsonb, 'storageObjects', '[]'::jsonb);
  END IF;
  -- A category known only from an entry this actor imported is not re-applied by the same actor.
  IF EXISTS (
    SELECT 1 FROM unnest(v_violations) v(category)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.customer_erasure_ledger l
      WHERE l.company_id = p_company_id AND l.customer_id = p_customer_id AND v.category = ANY (l.categories)
        AND (l.source = 'execution' OR l.recorded_by IS DISTINCT FROM p_actor_user_id))) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'customer_erasure_reapply_requires_second_person',
      HINT = 'Loggposten importerades av dig. En annan behörig person återapplicerar raderingen.';
  END IF;
  v_objects := public.gridex_customer_erasure_apply_v1(p_company_id, p_customer_id, p_actor_user_id, v_case_id, v_violations);
  PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer', p_customer_id,
    'customer_erasure.reapplied', jsonb_build_object('categories', to_jsonb(v_violations),
      'storage_objects', jsonb_array_length(v_objects), 'ledger_case_id', v_case_id));
  RETURN jsonb_build_object('customerId', p_customer_id, 'reapplied', to_jsonb(v_violations), 'storageObjects', v_objects);
END $$;

-- 6. Grants -------------------------------------------------------------------

-- Irreversible anonymisation only through the approved case or the re-apply of an executed erasure.
REVOKE EXECUTE ON FUNCTION public.gridex_anonymize_customer_v1(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.gridex_propose_customer_erasure_v1(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_approve_customer_erasure_v1(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_return_customer_erasure_proposal_v1(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_propose_customer_erasure_v1(uuid, uuid, uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_approve_customer_erasure_v1(uuid, uuid, uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_return_customer_erasure_proposal_v1(uuid, uuid, uuid, text) TO service_role;

COMMENT ON TABLE public.customer_erasure_cases IS
  'GDPR erasure cases (docs/gdpr/erasure-flow.md). Four eyes: proposer, a different approver in the same company, the proposer executes the approved plan hash. Written only by the gridex_*_customer_erasure_* commands.';
