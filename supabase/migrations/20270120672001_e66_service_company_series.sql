-- 25.12d. An E66 to an energy service company is judged series by series. A
-- point without an assignment, or a period outside it, is answered with
-- UTILTS-ERR and never holds the other series. A file that waits for a decision
-- has a case that says what it waits for, and is processed again when the
-- decision has changed. A failure that cannot pass by itself is not retried.
BEGIN;
SET LOCAL lock_timeout='5s';

-- These functions are changed below. Stop if they are not the versions that this file was written from.
DO $guard$
DECLARE
  item record;
  found text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('gridex_ediel_services.periodic_reason_projection_v1','3b47e181377b2941ec71a0a9e66c84a9'),
    ('public.gridex_read_periodic_dgi_e66_reason_v1','2a06974fde329ddfd14991c5c6aab606'),
    ('gridex_ediel_services.require_periodic_outcome_v1','580233018a5e9fcd7678629b27638956'),
    ('gridex_ediel_services.require_periodic_reason_v1','65eb69200d2971ebe4bfedf340a721b3'),
    ('gridex_e66_intake.delivery_case_text_v2','e61dfd2e75451b7537b5f22ab73735ef'),
    ('public.gridex_seal_e66_completion_v1','f08f851bbed25b539296cc9375a3c611'),
    ('public.gridex_claim_e66_readiness_v1','52044c031838123ffa30f1a5db4548fb'),
    ('gridex_e66_intake.has_retained_e66_primary_v1','f5c9b5d27742730e62be2ecab1b59ac5')
  ) AS predecessors(name,hash) LOOP
    SELECT string_agg(md5(p.prosrc),' ') INTO found FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname||'.'||p.proname=item.name;
    IF found IS DISTINCT FROM item.hash THEN RAISE EXCEPTION 'e66_service_series_predecessor_changed: % %',item.name,found; END IF;
  END LOOP;
END
$guard$;

-- The rules for one series stay exactly as they are. Only the frame changes: a
-- series that cannot be qualified is noted with its reason, and the next one is judged.
DO $series$
DECLARE
  def text:=pg_get_functiondef('gridex_ediel_services.periodic_reason_projection_v1(uuid,text,uuid)'::regprocedure);
  edit jsonb;
BEGIN
  FOR edit IN SELECT value FROM jsonb_array_elements(jsonb_build_array(
    jsonb_build_array('gridex_ediel_services.periodic_reason_projection_v1(','gridex_ediel_services.periodic_reason_series_v1(',1),
    jsonb_build_array(E'\n FOR own IN SELECT value',E'\n <<series>>\n FOR own IN SELECT value',1),
    jsonb_build_array(E'\n  own_start:=(own->>''index'')::int;',E'\n  BEGIN\n  own_start:=(own->>''index'')::int;',1),
    jsonb_build_array('result:=result||jsonb_build_array(jsonb_build_object(','result:=result||jsonb_build_array(jsonb_build_object(''holdReason'',NULL,',1),
    jsonb_build_array(E'\n  idx:=idx+1;\n END LOOP;',E'\n  EXCEPTION WHEN raise_exception OR insufficient_privilege OR no_data_found OR too_many_rows OR invalid_text_representation THEN\n'
      ||E'   result:=result||jsonb_build_array(jsonb_build_object(''transactionIndex'',idx,''transactionId'',own#>>''{elements,2,0}'',''holdReason'',SQLERRM,''sqlstate'',SQLSTATE));\n'
      ||E'  END;\n  idx:=idx+1;\n END LOOP;',1),
    jsonb_build_array(E'\n IF idx=0 OR (SELECT count(DISTINCT x->>''reasonCode'') FROM jsonb_array_elements(result)x)<>1 THEN RAISE EXCEPTION ''ediel_periodic_reason_one_message_reason_required'';END IF;',
      E'\n IF idx=0 THEN RAISE EXCEPTION ''ediel_periodic_reason_one_message_reason_required'';END IF;\n'
      ||E' IF (SELECT count(DISTINCT x->>''reasonCode'') FROM jsonb_array_elements(result)x)>1 THEN\n'
      ||E'  SELECT jsonb_agg(CASE WHEN x->>''holdReason'' IS NULL THEN jsonb_build_object(''transactionIndex'',x->''transactionIndex'',''transactionId'',x->''transactionId'',\n'
      ||E'   ''holdReason'',''ediel_periodic_reason_one_message_reason_required'',''sqlstate'',''P0001'') ELSE x END ORDER BY n) INTO result FROM jsonb_array_elements(result) WITH ORDINALITY y(x,n);\n END IF;',1),
    jsonb_build_array('''status'',''qualified'',''expectedReasons'',result,''holdReason'',NULL)','''status'',''judged'',''series'',result)',1)
  )) LOOP
    IF array_length(string_to_array(def,edit->>0),1)<>(edit->>2)::integer+1 THEN RAISE EXCEPTION 'e66_service_series_anchor_changed: %',edit->>0; END IF;
    def:=replace(def,edit->>0,edit->>1);
  END LOOP;
  -- A series that a person must look at keeps the review that was just recorded.
  IF (SELECT count(*) FROM regexp_matches(def,'RETURN jsonb_build_object\(''version'',1,[^;]*''ediel_periodic_reason_permission_review''\);','g'))<>2
  THEN RAISE EXCEPTION 'e66_service_series_anchor_changed: review'; END IF;
  def:=regexp_replace(def,'RETURN jsonb_build_object\(''version'',1,[^;]*''ediel_periodic_reason_permission_review''\);',
    'result:=result||jsonb_build_array(jsonb_build_object(''transactionIndex'',idx,''transactionId'',own#>>''{elements,2,0}'',''holdReason'',''ediel_periodic_reason_permission_review'',''sqlstate'',''P0001''));'
    ||'idx:=idx+1;CONTINUE series;','g');
  EXECUTE def;
END
$series$;
REVOKE ALL ON FUNCTION gridex_ediel_services.periodic_reason_series_v1(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- The whole file, for a reader that does not know the series: the first reason decides.
CREATE OR REPLACE FUNCTION gridex_ediel_services.periodic_reason_projection_v1(c uuid,env text,sourceid uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET "TimeZone"='UTC' AS $$
DECLARE
  judged jsonb:=gridex_ediel_services.periodic_reason_series_v1(c,env,sourceid);
  held jsonb;
BEGIN
  IF judged->>'status'='not_applicable' THEN RETURN judged; END IF;
  SELECT x INTO held FROM jsonb_array_elements(judged->'series') WITH ORDINALITY y(x,n) WHERE x->>'holdReason' IS NOT NULL ORDER BY n LIMIT 1;
  IF held->>'holdReason'<>'ediel_periodic_reason_permission_review' THEN
    RAISE EXCEPTION USING MESSAGE=held->>'holdReason',ERRCODE=held->>'sqlstate';
  END IF;
  RETURN judged-'series'||jsonb_build_object('status',CASE WHEN held IS NULL THEN 'qualified' ELSE 'held' END,'holdReason',held->>'holdReason',
    'expectedReasons',CASE WHEN held IS NULL THEN (SELECT jsonb_agg(x-'holdReason' ORDER BY n) FROM jsonb_array_elements(judged->'series') WITH ORDINALITY y(x,n)) ELSE '[]' END);
END $$;

-- The same answer as before, and what applies to each series.
CREATE OR REPLACE FUNCTION public.gridex_read_periodic_dgi_e66_reason_v1(p_company_id uuid,p_message_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  source public.ediel_messages%rowtype;
  judged jsonb;
  held text;
BEGIN
  PERFORM gridex_ediel_services.lock_periodic_reason_graph_v1();
  SELECT * INTO STRICT source FROM public.ediel_messages WHERE company_id=p_company_id AND id=p_message_id FOR SHARE;
  BEGIN
    judged:=gridex_ediel_services.periodic_reason_series_v1(p_company_id,source.environment,p_message_id);
    IF judged->>'status'='not_applicable' THEN RETURN judged; END IF;
    SELECT x->>'holdReason' INTO held FROM jsonb_array_elements(judged->'series') WITH ORDINALITY y(x,n) WHERE x->>'holdReason' IS NOT NULL ORDER BY n LIMIT 1;
  EXCEPTION WHEN raise_exception OR insufficient_privilege OR no_data_found OR too_many_rows OR invalid_text_representation THEN
    held:=SQLERRM;
  END;
  RETURN jsonb_build_object('version',1,'companyId',p_company_id,'environment',source.environment,'sourceMessageId',p_message_id,
      'sourcePayloadHash',encode(sha256(convert_to(source.raw_payload,'UTF8')),'hex'),'status',CASE WHEN held IS NULL THEN 'qualified' ELSE 'held' END,
      'holdReason',held,'expectedReasons',CASE WHEN held IS NULL THEN (SELECT jsonb_agg(x-'holdReason' ORDER BY n)
        FROM jsonb_array_elements(judged->'series') WITH ORDINALITY y(x,n)) ELSE '[]' END)
    ||CASE WHEN judged IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('series',
      (SELECT jsonb_agg(x-'sqlstate' ORDER BY n) FROM jsonb_array_elements(judged->'series') WITH ORDINALITY y(x,n))) END;
END $$;

-- A series is stored on its own reason. Another series in the file never decides it.
CREATE FUNCTION gridex_ediel_services.require_own_periodic_reason_v1(c uuid,env text,sourceid uuid,transactionid text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  own jsonb;
BEGIN
  SELECT x INTO STRICT own FROM jsonb_array_elements(gridex_ediel_services.periodic_reason_series_v1(c,env,sourceid)->'series') x
    WHERE x->>'transactionId'=transactionid;
  IF own->>'holdReason' IS NOT NULL THEN RAISE EXCEPTION USING MESSAGE=own->>'holdReason',ERRCODE=own->>'sqlstate'; END IF;
  RETURN own;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_services.require_own_periodic_reason_v1(uuid,text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

DO $own$
DECLARE
  item record;
  def text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('gridex_ediel_services.require_periodic_outcome_v1(uuid,uuid,text,text,jsonb)','source.environment'),
    ('gridex_ediel_services.require_periodic_reason_v1(uuid,text,uuid,text)','env')
  ) AS targets(name,environment) LOOP
    def:=pg_get_functiondef(item.name::regprocedure);
    IF array_length(string_to_array(def,' projection:=gridex_ediel_services.periodic_reason_projection_v1(c,'||item.environment||E',sourceid);\n'),1)<>2
      OR array_length(string_to_array(def,'SELECT x INTO STRICT own_reason FROM jsonb_array_elements(projection->''expectedReasons'')x WHERE x->>''transactionId''=transactionid;'),1)<>2
      OR array_length(string_to_array(def,'projection jsonb;'),1)<>2
    THEN RAISE EXCEPTION 'e66_service_series_anchor_changed: %',item.name; END IF;
    def:=replace(def,' projection:=gridex_ediel_services.periodic_reason_projection_v1(c,'||item.environment||E',sourceid);\n','');
    def:=replace(def,'projection jsonb;','');
    EXECUTE replace(def,'SELECT x INTO STRICT own_reason FROM jsonb_array_elements(projection->''expectedReasons'')x WHERE x->>''transactionId''=transactionid;',
      'own_reason:=gridex_ediel_services.require_own_periodic_reason_v1(c,'||item.environment||',sourceid,transactionid);');
  END LOOP;
END
$own$;

-- The assignment is missing, or does not cover the period, also when the reply is
-- saved. The code in the reply is the one that the received original was judged with.
CREATE FUNCTION gridex_e66_intake.require_unassigned_series_v1(p_company uuid,p_environment text,p_source uuid,p_transaction jsonb) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  reason text;
BEGIN
  SELECT x->>'holdReason' INTO STRICT reason
    FROM jsonb_array_elements(gridex_ediel_services.periodic_reason_series_v1(p_company,p_environment,p_source)->'series') x
    WHERE x->>'transactionId'=p_transaction->>'transactionId';
  IF p_transaction->'issueCodes' IS DISTINCT FROM (CASE reason
      WHEN 'ediel_periodic_reason_object_not_assigned' THEN '["UTILTS_DGI_OBJECT_NOT_ASSIGNED"]'::jsonb
      WHEN 'ediel_periodic_reason_object_period_not_assigned' THEN '["UTILTS_DGI_PERIOD_NOT_ASSIGNED"]'::jsonb END)
  THEN RAISE EXCEPTION 'e66_unassigned_series_required' USING ERRCODE='55000'; END IF;
END $$;


-- A file with one series that the energy service company has no assignment for.
CREATE FUNCTION public.gridex_commit_e66_unassigned_rejection_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid,p_transactions jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  w gridex_e66_intake.work;
  saved gridex_e66_intake.registration_rejections;
  tx jsonb:=p_transactions->0;
  answer jsonb;
  digest text:=encode(sha256(convert_to(p_transactions::text,'UTF8')),'hex');
  raw text;
BEGIN
  w:=gridex_e66_intake.require_registration_rejection_claim_v1(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  IF jsonb_typeof(p_transactions) IS DISTINCT FROM 'array' OR jsonb_array_length(p_transactions)<>1
    OR nullif(tx->>'transactionId','') IS NULL OR tx->>'disposition' IS DISTINCT FROM 'processability_rejected'
    OR tx->>'responseType' IS DISTINCT FROM 'utilts_err'
    OR tx#>'{consumptionContract,observations}' IS DISTINCT FROM '[]'::jsonb
    OR tx#>>'{consumptionContract,metering,capability}' IS DISTINCT FROM 'skip'
    OR tx#>>'{consumptionContract,billing,capability}' IS DISTINCT FROM 'skip'
  THEN RAISE EXCEPTION 'e66_unassigned_command_required' USING ERRCODE='22023'; END IF;
  SELECT raw_payload INTO STRICT raw FROM public.ediel_messages WHERE (company_id,id)=(w.company_id,w.source_id);
  IF gridex_ack_authority.wire_v1(raw)->'ide' IS DISTINCT FROM jsonb_build_array(tx->>'transactionId')
  THEN RAISE EXCEPTION 'e66_unassigned_command_required' USING ERRCODE='22023'; END IF;
  SELECT * INTO saved FROM gridex_e66_intake.registration_rejections WHERE source_id=p_source;
  IF FOUND THEN
    IF (saved.company_id,saved.environment,saved.mailbox_id,saved.reception_id,saved.payload_sha256,saved.command_sha256,saved.transaction_id,saved.rejection_reason)
      IS DISTINCT FROM (w.company_id,w.environment,w.mailbox_id,w.reception_id,w.payload_sha256,digest,tx->>'transactionId',tx#>>'{issueCodes,0}')
      OR saved.completed_at IS NOT NULL THEN RAISE EXCEPTION 'e66_unassigned_replay_changed' USING ERRCODE='55000'; END IF;
  ELSIF gridex_e66_intake.request_upgrade_state_v1(p_source) IS DISTINCT FROM 'qualify_normally' THEN
    RAISE EXCEPTION 'e66_unassigned_conflicting_authority' USING ERRCODE='55000';
  END IF;
  PERFORM gridex_e66_intake.require_unassigned_series_v1(w.company_id,w.environment,w.source_id,tx);
  answer:=gridex_e66_intake.persist_owned_utilts_v1(p_company,p_environment,p_source,'E66',raw,p_transactions,p_actor);
  IF NOT EXISTS(SELECT FROM public.ediel_ack_transaction_results a
    WHERE (a.company_id,a.environment,a.source_message_id,a.source_transaction_id)=(w.company_id,w.environment,w.source_id,tx->>'transactionId')
      AND a.disposition='processability_rejected' AND a.planned_response_type='utilts_err' AND a.persisted_series_id IS NULL
      AND (a.final_response_type IS NULL OR a.final_response_type='utilts_err'))
  THEN RAISE EXCEPTION 'e66_unassigned_proof_required' USING ERRCODE='55000'; END IF;
  INSERT INTO gridex_e66_intake.registration_rejections
    (source_id,reception_id,company_id,environment,mailbox_id,payload_sha256,command_sha256,transaction_id,rejection_reason)
  VALUES(w.source_id,w.reception_id,w.company_id,w.environment,w.mailbox_id,w.payload_sha256,digest,tx->>'transactionId',tx#>>'{issueCodes,0}')
  ON CONFLICT(source_id) DO NOTHING;
  RETURN answer;
END $$;

-- The reply names this series and carries exactly the judged code.
CREATE FUNCTION public.gridex_finish_e66_unassigned_rejection_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  w gridex_e66_intake.work;
  saved gridex_e66_intake.registration_rejections;
  ack public.ediel_messages;
  expected jsonb;
  sent jsonb;
BEGIN
  w:=gridex_e66_intake.require_registration_rejection_claim_v1(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  SELECT * INTO saved FROM gridex_e66_intake.registration_rejections
    WHERE (source_id,reception_id,company_id,environment,mailbox_id,payload_sha256)
      =(w.source_id,w.reception_id,w.company_id,w.environment,w.mailbox_id,w.payload_sha256)
      AND rejection_reason IN ('UTILTS_DGI_OBJECT_NOT_ASSIGNED','UTILTS_DGI_PERIOD_NOT_ASSIGNED') AND completed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'e66_unassigned_proof_required' USING ERRCODE='55000'; END IF;
  SELECT m.* INTO ack FROM public.ediel_ack_transaction_results a JOIN public.ediel_messages m
    ON (m.company_id,m.environment,m.id)=(a.company_id,a.environment,a.response_message_id)
  WHERE (a.company_id,a.environment,a.source_message_id,a.source_transaction_id)
      =(saved.company_id,saved.environment,saved.source_id,saved.transaction_id)
    AND a.disposition='processability_rejected' AND a.planned_response_type='utilts_err' AND a.final_response_type='utilts_err'
    AND a.finalized_at IS NOT NULL AND a.persisted_series_id IS NULL
    AND (m.direction,m.message_standard,m.message_family,m.ack_outcome,m.related_message_id)=('outbound','edifact','UTILTS_ERR','negative',saved.source_id)
    AND m.immutable_payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')
  FOR SHARE OF a,m;
  SELECT t->'errorCodes' INTO expected FROM jsonb_array_elements(
      gridex_received_sources.require_utilts_functional_responses_v1(p_company,p_source)->'transactions') t
    WHERE t->>'transactionId'=saved.transaction_id;
  SELECT jsonb_agg(t#>>'{elements,3,0}') INTO sent FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(ack.raw_payload)) t
    WHERE t->>'tag'='STS' AND t#>>'{elements,1,0}'='E01';
  IF ack.id IS NULL OR jsonb_array_length(expected) IS DISTINCT FROM 1 OR sent IS DISTINCT FROM expected
    OR gridex_ack_authority.wire_v1(ack.raw_payload)#>'{refs,TN}' IS DISTINCT FROM jsonb_build_array(saved.transaction_id)
  THEN RAISE EXCEPTION 'e66_unassigned_err_required' USING ERRCODE='55000'; END IF;
  UPDATE gridex_e66_intake.registration_rejections SET response_message_id=ack.id,
    response_sha256=ack.immutable_payload_hash,completed_at=clock_timestamp() WHERE source_id=saved.source_id;
  INSERT INTO public.ediel_message_events(company_id,ediel_message_id,event_type,event_status,message,payload,created_by)
    VALUES(w.company_id,w.source_id,'validated','warning',CASE saved.rejection_reason
        WHEN 'UTILTS_DGI_OBJECT_NOT_ASSIGNED' THEN 'Bolaget har inget uppdrag för anläggningen. Mätvärdena är avvisade.'
        ELSE 'Perioden ligger utanför bolagets uppdrag för anläggningen. Mätvärdena är avvisade.' END,
      jsonb_build_object('reason',saved.rejection_reason,'responseMessageId',ack.id),p_actor);
  UPDATE gridex_e66_intake.work SET phase='registration_rejected',lease_actor=NULL,lease_token=NULL,lease_until=NULL
    WHERE source_id=w.source_id;
  RETURN ack.id;
END $$;

-- What a file waits for. The work is not claimed again until the answer has
-- changed, or a person asks for a new attempt.
CREATE TABLE gridex_e66_intake.decision_waits (
  source_id uuid PRIMARY KEY REFERENCES gridex_e66_intake.work(source_id),
  company_id uuid NOT NULL,
  waits_for jsonb NOT NULL,
  actor_id uuid NOT NULL,
  held_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  checked_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX decision_waits_checked_idx ON gridex_e66_intake.decision_waits(checked_at);
CREATE INDEX decision_waits_company_idx ON gridex_e66_intake.decision_waits(company_id);
ALTER TABLE gridex_e66_intake.registration_rejections
  DROP CONSTRAINT e66_rejection_reason_supported,
  ADD CONSTRAINT e66_rejection_reason_supported CHECK (rejection_reason IN (
    'UTILTS_E66_REGISTRATION_DATE_INVALID','UTILTS_TIMEZONE_INVALID',
    'UTILTS_E66_DELIVERY_END_AFTER_REGISTRATION','UTILTS_E66_UNKNOWN_METERING_POINT',
    'UTILTS_ISSUER_MESSAGE_REFERENCE_DUPLICATE','UTILTS_ISSUER_TRANSACTION_REFERENCE_DUPLICATE',
    'UTILTS_DGI_OBJECT_NOT_ASSIGNED','UTILTS_DGI_PERIOD_NOT_ASSIGNED'));

ALTER TABLE gridex_e66_intake.decision_waits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_e66_intake.decision_waits FROM PUBLIC,anon,authenticated,service_role;

-- The reason of every series, or of the whole file when it cannot be judged at all.
CREATE FUNCTION gridex_e66_intake.service_basis_v1(p_company uuid,p_source uuid) RETURNS jsonb
LANGUAGE sql SET search_path=pg_catalog AS $$
  SELECT coalesce((SELECT jsonb_agg(x->'holdReason' ORDER BY n) FROM jsonb_array_elements(r->'series') WITH ORDINALITY y(x,n)),
    jsonb_build_array(r->'holdReason')) FROM public.gridex_read_periodic_dgi_e66_reason_v1(p_company,p_source) r
$$;

CREATE FUNCTION public.gridex_hold_e66_service_decision_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  w gridex_e66_intake.work;
  basis jsonb;
  code text;
BEGIN
  w:=gridex_e66_intake.require_registration_rejection_claim_v1(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  IF gridex_e66_intake.request_upgrade_state_v1(p_source) IS DISTINCT FROM 'qualify_normally'
    OR EXISTS(SELECT FROM gridex_e66_intake.registration_rejections r WHERE r.source_id=p_source)
    OR EXISTS(SELECT FROM gridex_e66_intake.point_deliveries d WHERE d.source_id=p_source)
  THEN RAISE EXCEPTION 'e66_service_decision_already_owned' USING ERRCODE='55000'; END IF;
  basis:=gridex_e66_intake.service_basis_v1(p_company,p_source);
  SELECT CASE x WHEN 'ediel_periodic_reason_sharing_permission_pending' THEN 'e66_waits_for_energy_sharing'
      WHEN 'ediel_periodic_reason_assignment_pending_approval' THEN 'e66_waits_for_assignment'
      ELSE 'e66_waits_for_service_basis' END INTO code
    FROM jsonb_array_elements_text(basis) WITH ORDINALITY y(x,n)
    WHERE x NOT IN ('ediel_periodic_reason_object_not_assigned','ediel_periodic_reason_object_period_not_assigned') ORDER BY n LIMIT 1;
  IF code IS NULL THEN RAISE EXCEPTION 'e66_service_decision_not_waiting' USING ERRCODE='55000'; END IF;
  INSERT INTO gridex_e66_intake.delivery_failures AS f(source_id,reason,actor_id) VALUES(p_source,code,p_actor)
    ON CONFLICT (source_id) DO UPDATE SET reason=excluded.reason,actor_id=excluded.actor_id,last_at=clock_timestamp();
  PERFORM gridex_e66_intake.open_delivery_case_v1(w,code);
  INSERT INTO gridex_e66_intake.decision_waits(source_id,company_id,waits_for,actor_id) VALUES(p_source,p_company,basis,p_actor)
    ON CONFLICT (source_id) DO UPDATE SET waits_for=excluded.waits_for,actor_id=excluded.actor_id,held_at=clock_timestamp(),checked_at=clock_timestamp();
  UPDATE gridex_e66_intake.work SET ready_at='infinity',lease_actor=NULL,lease_token=NULL,lease_until=NULL WHERE source_id=p_source;
  RETURN p_source;
END $$;

-- Starts every waiting file whose answer has changed. The ordinary steps then
-- store it or reply. The case is closed when the file is processed.
CREATE FUNCTION public.gridex_release_decided_e66_v1(p_environment text,p_company uuid,p_actor uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  wait gridex_e66_intake.decision_waits;
  released integer:=0;
BEGIN
  IF coalesce(current_setting('role',true),'')<>'service_role' THEN RAISE EXCEPTION 'service_role_required' USING ERRCODE='42501'; END IF;
  IF p_environment IS NULL OR p_environment NOT IN ('test','production') OR p_actor IS NULL
  THEN RAISE EXCEPTION 'e66_release_scope_required' USING ERRCODE='22023'; END IF;
  PERFORM gridex_utilts_binding.lock_storage_graph_v1();
  FOR wait IN SELECT d.* FROM gridex_e66_intake.decision_waits d JOIN gridex_e66_intake.work w ON w.source_id=d.source_id
    WHERE w.environment=p_environment AND (p_company IS NULL OR d.company_id=p_company)
      AND public.gridex_actor_has_company_permission(p_actor,d.company_id,'metering.write')
    ORDER BY d.checked_at,d.source_id LIMIT 50 FOR UPDATE OF d,w SKIP LOCKED
  LOOP
    IF EXISTS(SELECT FROM gridex_e66_intake.work w WHERE w.source_id=wait.source_id AND w.phase='qualification' AND w.ready_at='infinity')
      AND gridex_e66_intake.service_basis_v1(wait.company_id,wait.source_id)=wait.waits_for THEN
      UPDATE gridex_e66_intake.decision_waits SET checked_at=clock_timestamp() WHERE source_id=wait.source_id;
      CONTINUE;
    END IF;
    UPDATE gridex_e66_intake.work SET ready_at=clock_timestamp() WHERE source_id=wait.source_id AND phase='qualification' AND ready_at='infinity';
    IF FOUND THEN released:=released+1; END IF;
    DELETE FROM gridex_e66_intake.decision_waits WHERE source_id=wait.source_id;
  END LOOP;
  RETURN released;
END $$;

-- UTILTS & APERAK, appendix 2: the period is wrong also when only a part of it
-- lies outside. An energy service company has no supply periods. Its assignment
-- was checked before the series was received, so the period is not the error.
CREATE OR REPLACE FUNCTION gridex_e66_intake.unstorable_code_v1(p_company uuid,p_contract jsonb,p_cause text) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT CASE WHEN p.id IS NULL THEN 'E10'
    WHEN p.grid_owner_id::text IS DISTINCT FROM p_contract#>>'{metering,gridOwnerId}' THEN 'E55'
    WHEN p_cause IS DISTINCT FROM 'utilts_consumption_correction_not_newer'
      AND NOT EXISTS(SELECT FROM gridex_utilts_binding.contracts k JOIN public.ediel_messages m ON (m.company_id,m.id)=(k.company_id,k.source_message_id)
        WHERE (k.company_id,k.transaction_id,k.contract)=(p_company,p_contract->>'transactionId',p_contract)
          AND m.application_reference IN ('23-DGI-E66-T','23-DGI-E66-S'))
      AND EXISTS(SELECT FROM jsonb_array_elements(p_contract->'observations') o WHERE gridex_utilts_binding.e66_assignment_v1(
      p_company,p.id,(o->>'periodStart')::timestamptz,(o->>'periodEnd')::timestamptz)->>'periodId' IS NULL) THEN 'E50'
    ELSE 'E14' END
  FROM (SELECT 1) one LEFT JOIN public.metering_points p ON (p.company_id,p.id)=(p_company,(p_contract#>>'{metering,meteringPointId}')::uuid)
$$;

-- Values that an energy service company received without a supply period. They
-- are complete when every hour is stored. They are never evaluated for billing.
CREATE FUNCTION gridex_e66_intake.service_values_v1(p_company uuid,p_source uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT EXISTS(SELECT FROM public.ediel_messages m WHERE (m.company_id,m.id)=(p_company,p_source)
      AND m.application_reference IN ('23-DGI-E66-T','23-DGI-E66-S'))
    AND EXISTS(SELECT FROM gridex_e66_metering_stage.effects e JOIN public.normalized_metering_values n ON (n.company_id,n.id)=(p_company,e.normalized_id)
      WHERE e.source_id=p_source AND n.supply_period_id IS NULL)
$$;
REVOKE ALL ON FUNCTION gridex_e66_intake.service_values_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- The same hour again, in a newer file with the same value. The first file stays
-- the origin. Both files must have a receipt for exactly the value that is stored.
CREATE FUNCTION gridex_e66_intake.same_service_value_v1(
  j gridex_e66_metering_stage.jobs,p_ordinal integer,m public.metering_values,n public.normalized_metering_values
) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT n.supply_period_id IS NULL AND m.is_current AND m.revision_status='current' AND n.revision_status='current'
    AND (m.company_id,n.company_id,n.source_metering_value_id,n.source_message_id,n.source_transaction_reference)
      =(j.company_id,j.company_id,m.id,m.source_ediel_message_id,m.source_transaction_reference)
    AND m.source_ediel_message_id<>j.source_id
    AND (SELECT count(*) FROM public.ediel_messages s WHERE (s.company_id,s.environment)=(j.company_id,j.environment)
      AND s.id IN (j.source_id,m.source_ediel_message_id) AND s.direction='inbound' AND s.message_family='UTILTS' AND s.message_code='E66'
      AND s.application_reference IN ('23-DGI-E66-T','23-DGI-E66-S'))=2
    AND (SELECT count(DISTINCT r.source_message_id) FROM gridex_utilts_binding.metering_application_receipts r
      JOIN gridex_utilts_binding.contracts c ON (c.company_id,c.environment,c.source_message_id,c.transaction_id)
        =(r.company_id,r.environment,r.source_message_id,r.transaction_id) AND decode(c.contract_hash,'hex')=r.contract_hash
      JOIN public.metering_value_sources l ON (l.id,l.company_id,l.metering_value_id,l.normalized_metering_value_id,l.source_ediel_message_id,l.source_transaction_reference)
        =(r.source_link_id,r.company_id,m.id,n.id,r.source_message_id,r.transaction_id)
      WHERE (r.company_id,r.environment,r.value_id,r.normalized_id)=(j.company_id,j.environment,m.id,n.id)
        AND (r.value_hash,r.normalized_hash)=(gridex_utilts_binding.application_value_hash_v1(m),gridex_utilts_binding.application_normalized_hash_v1(n))
        AND ((r.source_message_id,r.transaction_id,c.contract_hash,r.observation_ordinal)=(j.source_id,j.transaction_id,j.contract_hash,p_ordinal)
          OR (r.source_message_id,r.transaction_id)=(m.source_ediel_message_id,m.source_transaction_reference)))=2
$$;
REVOKE ALL ON FUNCTION gridex_e66_intake.same_service_value_v1(gridex_e66_metering_stage.jobs,integer,public.metering_values,public.normalized_metering_values)
  FROM PUBLIC,anon,authenticated,service_role;

DO $retry$
DECLARE
  item record;
  def text;
  part jsonb;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('public.gridex_claim_e66_readiness_v1(uuid,text,uuid,uuid)',jsonb_build_array(jsonb_build_array(
      E' SELECT j.ready_ordinal INTO STRICT ready FROM',
      E' UPDATE gridex_e66_metering_stage.jobs j SET ready_ordinal=j.observation_count WHERE j.source_id=w.source_id AND j.next_ordinal=j.observation_count\n'
      ||E'   AND gridex_e66_intake.service_values_v1(w.company_id,w.source_id);\n SELECT j.ready_ordinal INTO STRICT ready FROM'))),
    ('gridex_e66_intake.has_retained_e66_primary_v1(gridex_e66_metering_stage.jobs,integer,public.metering_values,public.normalized_metering_values)',
      jsonb_build_array(jsonb_build_array(E' SELECT EXISTS (\n  SELECT FROM gridex_utilts_binding.contracts incoming',
        E' SELECT gridex_e66_intake.same_service_value_v1(j,ordinal,m,n) OR EXISTS (\n  SELECT FROM gridex_utilts_binding.contracts incoming'))),
    ('public.gridex_seal_e66_completion_v1(uuid,text,uuid,uuid,uuid,uuid)',jsonb_build_array(
      jsonb_build_array('DECLARE j gridex_e66_metering_stage.jobs%rowtype;',
        'DECLARE service_values boolean:=gridex_e66_intake.service_values_v1(p_company,p_source); j gridex_e66_metering_stage.jobs%rowtype;'),
      jsonb_build_array('AND CASE WHEN (m.source_ediel_message_id,n.source_message_id)=(p_source,p_source) THEN',
        'AND CASE WHEN service_values THEN true WHEN (m.source_ediel_message_id,n.source_message_id)=(p_source,p_source) THEN'))),
    ('gridex_e66_intake.delivery_case_text_v2(gridex_e66_intake.work,text,boolean)',jsonb_build_array(jsonb_build_array(
      E'\nBEGIN\n  IF p_code IS DISTINCT FROM',
      E'\nBEGIN\n'
      ||E'  IF p_code=''e66_waits_for_energy_sharing'' THEN RETURN ''Mätvärdena väntar på nätägarens svar om energidelningen. Inga mätvärden är inlästa. Filen behandlas automatiskt när svaret finns.''; END IF;\n'
      ||E'  IF p_code=''e66_waits_for_assignment'' THEN RETURN ''Mätvärdena väntar på att uppdraget för anläggningen godkänns eller avslås. Inga mätvärden är inlästa. Filen behandlas automatiskt när beslutet finns.''; END IF;\n'
      ||E'  IF p_code=''e66_waits_for_service_basis'' THEN RETURN ''Mätvärdena kan inte användas än. Kontrollera bolagets uppdrag, avtal och tillstånd för anläggningen och perioden. Inga mätvärden är inlästa. Filen behandlas automatiskt när uppgifterna är rättade.''; END IF;\n'
      ||E'  IF p_code ~ ''(unsupported|several_points)'' THEN RETURN gridex_e66_intake.delivery_case_text_v1(p_code,p_series)||'' Systemet försöker inte igen av sig självt. Välj Pröva om filen när orsaken är rättad.''; END IF;\n'
      ||E'  IF p_code IS DISTINCT FROM')))
  ) AS patches(target,parts) LOOP
    def:=pg_get_functiondef(item.target::regprocedure);
    FOR part IN SELECT value FROM jsonb_array_elements(item.parts) LOOP
      IF array_length(string_to_array(def,part->>0),1)<>2 THEN RAISE EXCEPTION 'e66_service_series_anchor_changed: %',item.target; END IF;
      def:=replace(def,part->>0,part->>1);
    END LOOP;
    EXECUTE def;
  END LOOP;
END
$retry$;

REVOKE ALL ON FUNCTION gridex_e66_intake.require_unassigned_series_v1(uuid,text,uuid,jsonb),
  gridex_e66_intake.service_basis_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.gridex_commit_e66_unassigned_rejection_v1(uuid,text,uuid,uuid,uuid,uuid,jsonb),
  public.gridex_finish_e66_unassigned_rejection_v1(uuid,text,uuid,uuid,uuid,uuid),
  public.gridex_hold_e66_service_decision_v1(uuid,text,uuid,uuid,uuid,uuid),
  public.gridex_release_decided_e66_v1(text,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_commit_e66_unassigned_rejection_v1(uuid,text,uuid,uuid,uuid,uuid,jsonb),
  public.gridex_finish_e66_unassigned_rejection_v1(uuid,text,uuid,uuid,uuid,uuid),
  public.gridex_hold_e66_service_decision_v1(uuid,text,uuid,uuid,uuid,uuid),
  public.gridex_release_decided_e66_v1(text,uuid,uuid) TO service_role;

SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
