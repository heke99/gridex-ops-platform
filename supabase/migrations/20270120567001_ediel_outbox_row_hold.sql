-- r4456: SV.02, J10, 6.3. En rad som inte klarar sin egen kontroll får inte stoppa sändkön för alla bolag.
-- Bygger på 10.2b (20270120540200), som håller raden och öppnar uppgiften, och på 4.2d (20270120566001).
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

-- Radens egna fel. Allt annat, till exempel lås, serialisering, tidsgräns, saknad behörighet, saknad
-- funktion eller saknad regelutgåva, gäller fler än raden och ska fortfarande avbryta hämtningen.
-- r4456-prodat-27c-reply.test.ts jämför listan med koderna som kontrollerna verkligen kan ge.
CREATE FUNCTION gridex_ediel_outbox_claim.row_error_v1(p_state text, p_message text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
SELECT CASE
 -- Radens innehåll går inte att läsa som tal, datum eller id.
 WHEN p_state IN ('22P02','22007','22008','22003') THEN true
 -- Exakt en rad krävdes i ett underlag, men ingen eller flera fanns. Regelregistrets egna fel har en kod.
 WHEN p_state IN ('P0002','P0003') AND p_message !~ '^[a-z0-9_]+(:|$)' THEN true
 WHEN p_state IN ('P0001','P0002','P0U01','22023','23502','23503','23514','42501','55000') THEN
  split_part(p_message, ':', 1) = ANY (regexp_split_to_array(btrim($codes$
  ack_original_inbound_source_required ack_original_read_scope_required ack_original_tenant_basis_ambiguous
  assigned_prodat_negative_223_own_object_required assigned_prodat_negative_311_current_process_required assigned_prodat_negative_ack_scope_required
  assigned_prodat_negative_reply_source_required bilateral_customer_source_actual_party_minute_required
  bilateral_customer_source_cannot_mint_death_fact bilateral_customer_source_canonical_accepted_required
  bilateral_customer_source_current_exact_dso_agreement_required bilateral_customer_source_current_owned_site_required
  bilateral_customer_source_current_owned_supply_contract_point_required bilateral_customer_source_exact_current_legal_supplier_required
  bilateral_customer_source_immutable_received_original_required bilateral_customer_source_original_required
  bilateral_customer_source_own_parties_clock_reference_required bilateral_customer_source_unique_canonical_required
  bilateral_customer_source_whole_original_required bilateral_customer_source_z06e_required bilateral_prodat_outbound_recorded_actor_forbidden
  bilateral_prodat_outbound_recorded_original_required bilateral_prodat_outbound_recorded_profile_required canonical_ediel_rule_pack_required
  canonical_rule_pack_invalid_request canonical_rule_pack_resolution_count company_new_business_input_invalid e66_completion_unavailable
  e66_existing_work_held_for_qualified_reply ediel_accepted_projection_ambiguous ediel_accepted_projection_expected_recipient_required
  ediel_accepted_projection_frozen_plan_invalid ediel_accepted_projection_original_changed ediel_accepted_projection_receipt_invalid
  ediel_accepted_projection_scope_required ediel_ack_current_captured_role_unavailable ediel_ack_guide_original_basis_changed
  ediel_ack_replay_actor_not_authorized ediel_ack_replay_actual_source_unavailable ediel_ack_replay_legal_scope_invalid
  ediel_ack_replay_original_basis_mismatch ediel_ack_replay_own_outcome_mismatch ediel_ack_replay_own_response_ambiguous
  ediel_ack_replay_physical_source_mismatch ediel_ack_replay_private_own_wire_unavailable ediel_ack_replay_scope_required
  ediel_ack_replay_sequence_mismatch ediel_ack_service_actor_not_authorized ediel_ack_service_scope_ack_unqualified
  ediel_ack_service_scope_captured_grant_not_current ediel_ack_service_scope_captured_set_invalid ediel_ack_service_scope_contract_unqualified
  ediel_ack_service_scope_current_grant_required ediel_ack_service_scope_dso_unqualified ediel_ack_service_scope_positive_reference_invalid
  ediel_ack_service_scope_positive_reference_unavailable ediel_ack_service_scope_prodat_own_commit_required ediel_ack_service_scope_receipt_changed
  ediel_ack_service_scope_receipt_unavailable ediel_ack_service_scope_source_unqualified ediel_ack_service_scope_unavailable
  ediel_ack_service_scope_upstream_relation_ambiguous ediel_business_ack_creation_outcome_changed ediel_business_ack_current_actor_required
  ediel_business_ack_own_original_required ediel_business_ack_private_relation_changed ediel_common_header_current_identity_unavailable
  ediel_common_header_negative_current_route_required ediel_common_header_negative_route_binding_required ediel_common_header_negative_scope_invalid
  ediel_common_header_negative_witness_required ediel_common_header_rejection_basis_required ediel_common_header_route_basis_mismatch
  ediel_duplicate_exact_103_required ediel_duplicate_known_own_reference_required ediel_duplicate_native_103_wire_required
  ediel_duplicate_object_reference_mismatch ediel_duplicate_strict_96a_scope_held ediel_fresh_ack_envelope_invalid ediel_header_envelope_retired
  ediel_historical_ack_guide_basis_unavailable ediel_historical_common_header_basis_unavailable ediel_historical_identity_basis_unavailable
  ediel_historical_outbound_owner_witness_unavailable ediel_historical_prodat_ack_scope_basis_unavailable ediel_historical_rule_pack_basis_unavailable
  ediel_historical_technical_ack_basis_unavailable ediel_historical_technical_ack_private_chain_unavailable ediel_inbound_legal_context_required
  ediel_native_ack_guide_invalid ediel_native_ack_guide_source_required ediel_native_err_document_date_future
  ediel_original_bytes_retention_tombstoned ediel_original_err_reason_scope_unavailable ediel_original_mailbox_smtp_custody_required
  ediel_original_mailbox_source_required ediel_outbound_owner_witness_scope_invalid ediel_outbox_message_missing ediel_outbox_message_tenant_mismatch
  ediel_outbox_requires_outbound_message ediel_outbox_rule_pack_snapshot_missing ediel_prescribed_reply_route_basis_required
  ediel_prodat_ack_contradictory_own_outcome ediel_prodat_ack_physical_scope_required ediel_prodat_ack_scope_already_fixed
  ediel_prodat_ack_scope_conflicting_outcome ediel_prodat_ack_scope_original_changed ediel_prodat_ack_source_scope_required
  ediel_registered_original_guide_unavailable ediel_source_rule_pack_basis_required ediel_technical_ack_basis_required
  ediel_technical_ack_file_part_has_no_contrl ediel_technical_ack_original_ambiguous ediel_technical_ack_route_count
  ediel_technical_ack_smtp_account_unqualified ediel_technical_endpoint_unqualified ediel_technical_intake_original_custody_required
  ediel_utilts_reference_source_unavailable ediel_wire_reference_duplicate_in_source ediel_wire_reference_source_invalid
  outbound_dispatch_prodat_edition_expired permission_committed_effect_source_conflict permission_committed_own_application_conflict
  permission_final_response_own_effect_uncommitted permission_final_response_scope_required prodat_application_original_owner_unavailable
  prodat_application_original_rule_witness_mismatch prodat_bilateral_recorded_source_authority_required
  prodat_confirmed_death_response_canonical_scope_required prodat_confirmed_death_response_committed_availability_required
  prodat_confirmed_death_response_complete_readset_required prodat_confirmed_death_response_current_owner_required
  prodat_confirmed_death_response_original_guide_required prodat_confirmed_death_response_own_effect_unavailable
  prodat_confirmed_death_response_own_party_clock_reference_required prodat_confirmed_death_response_own_plan_required
  prodat_confirmed_death_response_physical_scope_required prodat_confirmed_death_response_result_required
  prodat_confirmed_death_response_scope_required prodat_confirmed_death_response_source_required prodat_confirmed_death_response_whole_object_required
  prodat_customer_primary_response_original_changed prodat_customer_primary_response_own_effect_required
  prodat_customer_primary_response_own_effect_unavailable prodat_customer_primary_response_own_plan_unavailable
  prodat_domain_response_frozen_owner_changed prodat_domain_response_frozen_owner_required prodat_domain_response_original_guide_unavailable
  prodat_domain_response_own_effect_required prodat_domain_response_own_effect_unavailable prodat_domain_response_own_plan_unavailable
  prodat_domain_response_scope_required prodat_domain_response_source_required prodat_mixed_ack_committed_own_results_required
  prodat_mixed_ack_own_commit_mismatch prodat_mixed_ack_whole_source_success_forbidden prodat_response_established_original_changed
  prodat_response_frozen_owner_binding_changed prodat_response_frozen_owner_binding_unavailable prodat_response_native_scope_invalid
  prodat_response_original_owner_unavailable prodat_response_original_rule_witness_mismatch prodat_source_function_original_owner_unavailable
  prodat_structural_response_frozen_binding_changed prodat_structural_response_original_changed prodat_structural_response_original_guide_unavailable
  prodat_structural_response_own_effect_unavailable prodat_structural_response_own_plan_unavailable prodat_structural_response_scope_required
  prodat_structural_response_source_required source_selection_scope_unavailable supply_final_response_admitted_canonical_required
  supply_final_response_own_effect_required supply_final_response_own_effect_uncommitted supply_final_response_scope_required
  supply_final_response_source_changed supply_reception_source_changed supply_rescission_recorded_original_required
  utilts_consumption_contract_conflict utilts_consumption_decimal_source_conflict utilts_consumption_identity_unsupported
  utilts_consumption_membership_incomplete utilts_consumption_not_accepted utilts_consumption_raw_conflict utilts_consumption_source_binding_invalid
  utilts_consumption_source_unavailable utilts_err_application_response_authority_unavailable utilts_err_own_functional_facet_required
  utilts_err_own_reservation_unavailable utilts_err_own_source_unavailable utilts_functional_original_rule_witness_mismatch
  utilts_functional_owner_evidence_required utilts_functional_owner_outcome_mismatch utilts_positive_ack_storage_unavailable
  utilts_s01_area_identity_conflict utilts_s01_area_source_basis_unavailable utilts_settlement_area_identity_conflict
$codes$, E' \n'), '\s+'))
 ELSE false END
$$;
REVOKE ALL ON FUNCTION gridex_ediel_outbox_claim.row_error_v1(text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION gridex_ediel_outbox_claim.row_error_v1(text,text) TO service_role;

-- Tar raderna som hämtningen redan har låst. Först alla på en gång. Faller en rads egen kontroll tas de en
-- och en. Raden som faller blir blockerad och lämnas aldrig ut. Övriga tas som vanligt, i samma ordning.
CREATE FUNCTION gridex_ediel_outbox_claim.take_v1(p_ids uuid[], p_worker_id text) RETURNS public.ediel_outbox[]
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE taken public.ediel_outbox[]; part public.ediel_outbox[]; one uuid; code text; state text;
BEGIN
 BEGIN
  WITH updated AS (
   UPDATE public.ediel_outbox o
   SET status = 'sending', locked_at = now(), locked_by = p_worker_id,
    attempts = coalesce(o.attempts, 0) + 1,
    send_attempt_count = coalesce(o.send_attempt_count, 0) + 1,
    current_send_attempt_id = gen_random_uuid(),
    updated_at = now()
   WHERE o.id = ANY (p_ids)
   RETURNING o AS item
  )
  SELECT array_agg(u.item ORDER BY array_position(p_ids, (u.item).id)) FILTER (WHERE (u.item).status = 'sending')
  INTO taken FROM updated u;
  RETURN coalesce(taken, ARRAY[]::public.ediel_outbox[]);
 EXCEPTION WHEN SQLSTATE 'P0001' OR SQLSTATE 'P0002' OR SQLSTATE 'P0003' OR SQLSTATE 'P0U01' OR SQLSTATE '22023'
  OR SQLSTATE '23502' OR SQLSTATE '23503' OR SQLSTATE '23514' OR SQLSTATE '42501' OR SQLSTATE '55000'
  OR SQLSTATE '22P02' OR SQLSTATE '22007' OR SQLSTATE '22008' OR SQLSTATE '22003' THEN
  GET STACKED DIAGNOSTICS state = RETURNED_SQLSTATE, code = MESSAGE_TEXT;
  IF gridex_ediel_outbox_claim.row_error_v1(state, code) IS NOT TRUE THEN RAISE; END IF;
 END;
 IF cardinality(p_ids) > 1 THEN
  taken := ARRAY[]::public.ediel_outbox[];
  FOREACH one IN ARRAY p_ids LOOP
   part := gridex_ediel_outbox_claim.take_v1(ARRAY[one], p_worker_id);
   taken := taken || part;
  END LOOP;
  RETURN taken;
 END IF;
 -- Radens fel är konstaterat. Triggern från 10.2b återställer räknare och lås och öppnar uppgiften.
 UPDATE public.ediel_outbox o SET status = 'blocked', blocked_reason = 'ediel_outbox_row_check_failed',
  last_error = CASE WHEN code ~ '^[a-z0-9_]+(:|$)' THEN split_part(code, ':', 1) ELSE 'sqlstate_' || state END, updated_at = now()
 WHERE o.id = p_ids[1];
 RETURN ARRAY[]::public.ediel_outbox[];
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_outbox_claim.take_v1(uuid[],text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION gridex_ediel_outbox_claim.take_v1(uuid[],text) TO service_role;

DO $migration$
DECLARE
 item record; edit jsonb; prior text; body text; attrs jsonb;
BEGIN
 FOR item IN SELECT * FROM (VALUES
 ('gridex_ediel_outbox_claim.claim_v1(text,uuid,integer,text,interval)','743526b4a6a1746e756c80c40079efd5d1b792ab3f05ab99d12c1129881f6443',jsonb_build_array(
  jsonb_build_array('stale record; held boolean;','stale record; waiting_ids uuid[]; chosen uuid[]; tried uuid[] := ARRAY[]::uuid[];'),
  jsonb_build_array($a$FOR pass IN 1..100 LOOP
    WITH waiting AS MATERIALIZED ($a$,$b$-- Ordningen räknas en gång per hämtning, också när flera rader i följd inte kan tas.
    WITH waiting AS MATERIALIZED ($b$),
  jsonb_build_array($a$    ), candidates AS (
      SELECT o.id FROM public.ediel_outbox o JOIN ordered q ON q.id = o.id
      WHERE o.status IN ('prepared', 'queued') AND (o.locked_at IS NULL OR o.locked_at < stale_threshold)
      ORDER BY q.place
$a$,$b$    )
    SELECT coalesce(array_agg(q.id ORDER BY q.place), ARRAY[]::uuid[]) INTO waiting_ids
    FROM (SELECT * FROM ordered ORDER BY place LIMIT greatest(1, least(coalesce(p_limit, 25), 100)) + 500) q;

    FOR pass IN 1..100 LOOP
    SELECT coalesce(array_agg(c.id ORDER BY array_position(waiting_ids, c.id)), ARRAY[]::uuid[]) INTO chosen FROM (
      SELECT o.id FROM public.ediel_outbox o
      WHERE o.id = ANY (waiting_ids) AND o.id <> ALL (tried)
        AND o.status IN ('prepared', 'queued') AND (o.locked_at IS NULL OR o.locked_at < stale_threshold)
      ORDER BY array_position(waiting_ids, o.id)
$b$),
  jsonb_build_array($a$      FOR UPDATE OF o SKIP LOCKED
    ), updated AS (
      UPDATE public.ediel_outbox o
      SET status = 'sending', locked_at = now(), locked_by = p_worker_id,
          attempts = coalesce(o.attempts, 0) + 1,
          send_attempt_count = coalesce(o.send_attempt_count, 0) + 1,
          current_send_attempt_id = gen_random_uuid(),
          updated_at = now()
      WHERE o.id IN (SELECT id FROM candidates)
      RETURNING o AS item
    )
    SELECT coalesce(array_agg(u.item ORDER BY (SELECT q.place FROM ordered q WHERE q.id = (u.item).id))
                      FILTER (WHERE (u.item).status = 'sending'),
                    ARRAY[]::public.ediel_outbox[]), bool_and((u.item).status = 'blocked')
    INTO items, held FROM updated u;
    EXIT WHEN p_limit IS DISTINCT FROM 1 OR held IS NOT TRUE;
$a$,$b$      FOR UPDATE OF o SKIP LOCKED
    ) c;
    items := gridex_ediel_outbox_claim.take_v1(chosen, p_worker_id);
    -- Körjournalen begär en rad i taget och stannar vid tomt svar. Gå vidare om raden inte kunde tas.
    EXIT WHEN p_limit IS DISTINCT FROM 1 OR cardinality(items) > 0 OR cardinality(chosen) = 0;
    tried := tried || chosen;
$b$))),
 -- En blockerad rad kan inte sändas. Den ska gå att hålla även när samma kontroll nekar den. Varje väg
 -- tillbaka till kön prövas i sin helhet, som tidigare.
 ('public.gridex_validate_ediel_outbox_tenant_and_snapshot()','7560cef8e6bba45fe5db81164f971a37146cc575cdf7c461e73b62de6d968788',jsonb_build_array(
  jsonb_build_array($a$  select * into m from public.ediel_messages where id=new.ediel_message_id;$a$,
   $b$  if tg_op='UPDATE' and new.status='blocked' and new.blocked_reason='ediel_outbox_row_check_failed' then
    if old.status in ('prepared','queued') and new.company_id is not distinct from old.company_id
       and new.ediel_message_id=old.ediel_message_id then return new; end if;
  end if;
  select * into m from public.ediel_messages where id=new.ediel_message_id;$b$))),
 ('gridex_unattributed_intake.refuse_erased_answer_queue_v1()','433988370593440f5cf0d9a64d9fcfac5d01b9ff6513329e2c1f6cd09d767556',jsonb_build_array(
  jsonb_build_array($a$    IF NEW.status = 'blocked' THEN
$a$,$b$    IF NEW.status = 'blocked' AND NEW.blocked_reason = 'ediel_outbox_row_check_failed' THEN
      -- Köhämtningen har redan konstaterat radens fel.
      reason := NEW.blocked_reason;
    ELSIF NEW.status = 'blocked' THEN
$b$),
  -- Pekar raden på ett annat bolags meddelande får uppgiften inte avslöja det.
  jsonb_build_array($a$    VALUES (NEW.company_id, NEW.ediel_message_id, reason, 'Ny sändning av svaret stoppades',
      CASE WHEN$a$,$b$    VALUES (NEW.company_id, CASE WHEN reason <> 'ediel_outbox_row_check_failed' OR answer_environment IS NOT NULL THEN NEW.ediel_message_id END, reason,
      CASE WHEN reason = 'ediel_outbox_row_check_failed' THEN 'Meddelandet stoppades i sändkön' ELSE 'Ny sändning av svaret stoppades' END,
      CASE WHEN reason = 'ediel_outbox_row_check_failed'
        THEN 'Meddelandet klarade inte kontrollen när det skulle skickas och är stoppat. Uppgifterna det bygger på kan ha ändrats, till exempel svarsvägen eller regelutgåvan. Rätta orsaken och skicka sedan meddelandet på nytt.'
        WHEN$b$),
  jsonb_build_array($a$'messageFamily', answer_family))
    ON CONFLICT (ediel_message_id, issue_type) DO NOTHING;$a$,$b$'messageFamily', answer_family)
        || CASE WHEN reason = 'ediel_outbox_row_check_failed' THEN jsonb_build_object('errorCode', NEW.last_error) ELSE '{}'::jsonb END)
    -- Stoppas samma meddelande igen ska uppgiften synas igen.
    ON CONFLICT (ediel_message_id, issue_type) DO UPDATE SET status = 'open', payload = EXCLUDED.payload, updated_at = now()
      WHERE ediel_manual_review_items.issue_type = 'ediel_outbox_row_check_failed';$b$))),
 -- Omsändningen låser meddelandet före utkorgsraden (13.6). Hämtningen håller redan utkorgsraden och får
 -- därför inte vänta på meddelandet. Är det upptaget ligger raden kvar i kön, orörd, till nästa hämtning.
 ('gridex_ediel_header_negative_birth.retired_outbox_v1()','c80cd35b062b0e487d2691dac4ea97d3fbfe7bee741c2ddeb080fd2f581addd9',jsonb_build_array(
  jsonb_build_array($a$ PERFORM FROM public.ediel_messages m WHERE m.company_id=NEW.company_id AND m.id=NEW.ediel_message_id
   AND m.environment=NEW.environment AND m.message_family='APERAK'
   AND m.execution_context_snapshot ? 'prodatCommonHeaderNegativeWitnessId' FOR SHARE;
 IF NOT FOUND$a$,$b$ IF TG_OP='UPDATE' AND NEW.status='sending' THEN
  BEGIN
   PERFORM FROM public.ediel_messages m WHERE m.company_id=NEW.company_id AND m.id=NEW.ediel_message_id
     AND m.environment=NEW.environment AND m.message_family='APERAK'
     AND m.execution_context_snapshot ? 'prodatCommonHeaderNegativeWitnessId' FOR SHARE NOWAIT;
  EXCEPTION WHEN lock_not_available THEN RETURN NULL;
  END;
 ELSE
  PERFORM FROM public.ediel_messages m WHERE m.company_id=NEW.company_id AND m.id=NEW.ediel_message_id
    AND m.environment=NEW.environment AND m.message_family='APERAK'
    AND m.execution_context_snapshot ? 'prodatCommonHeaderNegativeWitnessId' FOR SHARE;
 END IF;
 IF NOT FOUND$b$)))
 ) v(signature,digest,edits) LOOP
  SELECT p.prosrc, to_jsonb(p)-'prosrc' INTO STRICT prior, attrs FROM pg_proc p WHERE p.oid = item.signature::regprocedure;
  IF encode(sha256(convert_to(prior,'UTF8')),'hex') IS DISTINCT FROM item.digest THEN
   RAISE EXCEPTION 'ediel_outbox_row_hold_prerequisite_changed:%', item.signature USING ERRCODE='55000';
  END IF;
  body := prior;
  FOR edit IN SELECT value FROM jsonb_array_elements(item.edits) LOOP
   IF cardinality(string_to_array(body, edit->>0)) <> 2 THEN
    RAISE EXCEPTION 'ediel_outbox_row_hold_patch_point_changed:%', item.signature USING ERRCODE='55000';
   END IF;
   body := replace(body, edit->>0, edit->>1);
  END LOOP;
  EXECUTE replace(pg_get_functiondef(item.signature::regprocedure), prior, body);
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid = item.signature::regprocedure AND p.prosrc = body AND to_jsonb(p)-'prosrc' = attrs) THEN
   RAISE EXCEPTION 'ediel_outbox_row_hold_metadata_changed:%', item.signature USING ERRCODE='55000';
  END IF;
 END LOOP;
END
$migration$;

CREATE OR REPLACE TRIGGER ediel_wrong_recipient_answer_not_requeued
  BEFORE INSERT OR UPDATE OF status, ediel_message_id ON public.ediel_outbox FOR EACH ROW
  WHEN (NEW.status IN ('draft', 'prepared', 'queued', 'sending')
    OR (NEW.status = 'blocked' AND NEW.blocked_reason IN ('ediel_wrong_recipient_receipt_check_failed', 'ediel_outbox_row_check_failed')))
  EXECUTE FUNCTION gridex_unattributed_intake.refuse_erased_answer_queue_v1();
COMMIT;
