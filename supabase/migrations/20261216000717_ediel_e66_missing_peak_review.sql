-- U 25.A-5 p.127 permits literal NULL for F521. A qualified missing peak
-- waits for review. It is neither a reading nor a completed reception.
BEGIN;
SET LOCAL lock_timeout='3s';

CREATE TABLE gridex_e66_intake.missing_peak_holds (
  source_id uuid PRIMARY KEY REFERENCES gridex_e66_intake.work(source_id),
  company_id uuid NOT NULL,
  environment text NOT NULL CHECK (environment IN ('test','production')),
  mailbox_id uuid NOT NULL,
  reception_id uuid NOT NULL,
  payload_sha256 text NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
  profile_checksum text NOT NULL CHECK (profile_checksum ~ '^[a-f0-9]{64}$'),
  actor_id uuid NOT NULL,
  lease_token uuid NOT NULL,
  assessment_id uuid NOT NULL,
  transaction_id text NOT NULL CHECK (length(transaction_id) BETWEEN 1 AND 35),
  held_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON gridex_e66_intake.missing_peak_holds FROM PUBLIC,anon,authenticated,service_role;


-- Physical scope only. The caller owns the protected original, active guide,
-- legal party and committed internal_review/none decision for this exact IDE.
-- Compile the immutable wire constants from the pinned edition once.
DO $compile$
DECLARE
  rules CONSTANT jsonb := gridex_ediel_rules.current_edition();
  utilts CONSTANT text := rules#>>'{regler,UTILTS-VERSION,perioder,2,params,versioner,0}';
  definition text := $definition$
CREATE FUNCTION gridex_e66_intake.is_missing_peak_v1(p_raw text,p_application text,p_tx text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path TO pg_catalog AS $peak$
DECLARE
  tokens jsonb := gridex_utilts_binding.wire_tokens_v1(p_raw);
  t jsonb;
  pos integer;
  ide integer;
  seq integer;
  qty integer;
  stamp text;
BEGIN
  IF jsonb_typeof(tokens) IS DISTINCT FROM 'array'
    OR nullif(btrim(p_tx),'') IS NULL
    OR (p_application ~ '^23-(DDQ|DGI)-E66-(S|T)$') IS NOT TRUE
    OR tokens#>>'{0,tag}' IS DISTINCT FROM 'UNB'
    OR tokens#>'{0,elements,7}' IS DISTINCT FROM jsonb_build_array(p_application)
    OR tokens#>>'{1,tag}' IS DISTINCT FROM 'UNH'
    OR tokens#>'{1,elements,2}' IS DISTINCT FROM '["UTILTS","D","02B","UN","@utilts@"]'::jsonb
    OR tokens#>>'{2,tag}' IS DISTINCT FROM 'BGM'
    OR tokens#>>'{2,elements,1,0}' IS DISTINCT FROM 'E66'
    OR tokens#>>'{-2,tag}' IS DISTINCT FROM 'UNT'
    OR tokens#>>'{-1,tag}' IS DISTINCT FROM 'UNZ'
  THEN RETURN false; END IF;

  FOR t IN SELECT value FROM jsonb_array_elements(tokens) LOOP
    pos := (t->>'index')::integer;
    CASE t->>'tag'
      WHEN 'UNB' THEN IF pos<>0 THEN RETURN false; END IF;
      WHEN 'UNH' THEN IF pos<>1 THEN RETURN false; END IF;
      WHEN 'BGM' THEN IF pos<>2 THEN RETURN false; END IF;
      WHEN 'UNT' THEN IF pos<>jsonb_array_length(tokens)-2 THEN RETURN false; END IF;
      WHEN 'UNZ' THEN IF pos<>jsonb_array_length(tokens)-1 THEN RETURN false; END IF;
      WHEN 'IDE' THEN
        IF ide IS NOT NULL OR t#>'{elements,1}' IS DISTINCT FROM '["24"]'::jsonb
          OR t#>'{elements,2}' IS DISTINCT FROM jsonb_build_array(p_tx)
        THEN RETURN false; END IF;
        ide := pos;
      WHEN 'SEQ' THEN
        IF ide IS NULL OR seq IS NOT NULL OR nullif(btrim(t#>>'{elements,2,0}'),'') IS NULL
        THEN RETURN false; END IF;
        seq := pos;
      WHEN 'QTY' THEN
        IF seq IS NULL OR qty IS NOT NULL
          OR t->'elements' IS DISTINCT FROM '[["QTY"],["42","NULL"]]'::jsonb
        THEN RETURN false; END IF;
        qty := pos;
      WHEN 'DTM' THEN
        -- U 25.A-5 p.94: optional F530b belongs directly to its SG11 QTY.
        -- Registration time F512 before the first SEQ is independent.
        IF (seq IS NOT NULL AND t#>>'{elements,1,0}'='597') OR qty IS NOT NULL THEN
          stamp := t#>>'{elements,1,1}';
          IF qty IS NULL OR pos<>qty+1 OR (stamp ~ '^[0-9]{12}$') IS NOT TRUE
            OR t->'elements' IS DISTINCT FROM jsonb_build_array(jsonb_build_array('DTM'),jsonb_build_array('597',stamp,'203'))
            OR substr(stamp,9,2)::integer>23 OR right(stamp,2)::integer>59
          THEN RETURN false; END IF;
          PERFORM make_date(left(stamp,4)::integer,substr(stamp,5,2)::integer,substr(stamp,7,2)::integer);
        END IF;
      ELSE NULL;
    END CASE;
  END LOOP;
  RETURN qty IS NOT NULL;
EXCEPTION WHEN datetime_field_overflow OR invalid_text_representation THEN RETURN false;
END
$peak$;
$definition$;
BEGIN
  IF rules->>'editionDataHash' IS DISTINCT FROM '8dddc773d751cf4d04f77f993801854ef73388b360f55f3c7f1ed195431a88af'
     OR utilts IS NULL OR utilts !~ '^[A-Z0-9]{6}$'
  THEN RAISE EXCEPTION 'Unexpected Ediel wire profile edition'; END IF;
  definition := replace(definition, '@utilts@', utilts);
  EXECUTE definition;
END
$compile$;
REVOKE ALL ON FUNCTION gridex_e66_intake.is_missing_peak_v1(text,text,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_e66_intake.hold_missing_peak_v1(
  p_company uuid, p_environment text, p_mailbox uuid, p_source uuid,
  p_actor uuid, p_lease uuid, p_assessment uuid, p_tx text
) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $hold$
DECLARE
  w gridex_e66_intake.work;
  src public.ediel_messages;
  saved gridex_e66_intake.missing_peak_holds;
  basis jsonb;
  ctx jsonb;
  answer jsonb;
  reason CONSTANT text := 'UTILTS_MISSING_PEAK_REVIEW';
BEGIN
  PERFORM gridex_utilts_binding.lock_storage_graph_v1();
  PERFORM gridex_e66_intake.require_dispatch_scope(p_company,p_environment,p_mailbox,p_actor);
  SELECT * INTO STRICT w FROM gridex_e66_intake.work
    WHERE (source_id,company_id,environment,mailbox_id)=(p_source,p_company,p_environment,p_mailbox)
    FOR UPDATE;
  SELECT * INTO saved FROM gridex_e66_intake.missing_peak_holds WHERE source_id=p_source;
  IF saved.source_id IS NULL THEN
    w:=gridex_e66_intake.require_registration_rejection_claim_v1(
      p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  ELSIF w.phase IS DISTINCT FROM 'missing_peak_review' OR w.lease_token IS NOT NULL
    OR (saved.company_id,saved.environment,saved.mailbox_id,saved.reception_id,saved.payload_sha256,
        saved.actor_id,saved.lease_token,saved.assessment_id,saved.transaction_id) IS DISTINCT FROM
       (p_company,p_environment,p_mailbox,w.reception_id,w.payload_sha256,p_actor,p_lease,p_assessment,p_tx)
  THEN RAISE EXCEPTION 'e66_missing_peak_replay_changed' USING ERRCODE='55000'; END IF;

  SELECT * INTO STRICT src FROM public.ediel_messages
    WHERE (id,company_id,environment)=(p_source,p_company,p_environment) AND message_standard='edifact'
    FOR UPDATE;
  ctx:=gridex_ediel_inbound_context.require_v1(p_company,p_source);
  IF ctx->>'applicationReference' IS DISTINCT FROM src.application_reference
    OR NOT coalesce(CASE split_part(src.application_reference,'-',2)
      WHEN 'DDQ' THEN ctx->>'actorRole' IN ('electricity_supplier','supplier')
      WHEN 'DGI' THEN ctx->>'actorRole' IN ('energy_service_company','esco')
      END,false)
  THEN RAISE EXCEPTION 'e66_missing_peak_context_changed' USING ERRCODE='55000'; END IF;
  basis:=gridex_ediel_source_rules.require_v1(p_company,p_source);
  IF basis->>'version' IS DISTINCT FROM '25-A-5:r5'
    OR basis#>>'{snapshot,version}' IS DISTINCT FROM '25-A-5:r5'
    OR basis#>>'{snapshot,rulePack,market}' IS DISTINCT FROM 'electricity'
    OR basis#>>'{snapshot,rulePack,family}' IS DISTINCT FROM 'UTILTS'
    OR basis#>>'{snapshot,rulePack,guide_version}' IS DISTINCT FROM '25-A-5'
    OR basis#>>'{snapshot,rulePack,guide_revision}' IS DISTINCT FROM '5'
    OR coalesce(basis->>'sourceHash','') !~ '^[a-f0-9]{64}$'
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(basis#>'{snapshot,guideSources}') s
      WHERE s->>'source_type'='technical_guide' AND s->>'revision'='25-A-5'
        AND s->>'source_hash'='b76a61b9aa6f136771e5db4948296d1b632b8d775314eb6c93783595ae419db2')
    OR gridex_e66_intake.is_missing_peak_v1(src.raw_payload,src.application_reference,p_tx) IS NOT TRUE
  THEN RAISE EXCEPTION 'e66_missing_peak_source_unverified' USING ERRCODE='55000'; END IF;

  -- Bind the worker's assessment to the current canonical decision and
  -- original guide. Refuse mixed sources even if just one IDE was held.
  PERFORM 1 FROM gridex_received_sources.validation_assessments a
  JOIN gridex_received_sources.utilts_transaction_validations t
    ON (t.assessment_id,t.source_message_id,t.company_id,t.environment,t.source_payload_hash)
      =(a.id,a.source_message_id,a.company_id,a.environment,a.source_payload_hash)
  WHERE (a.id,a.source_message_id,a.company_id,a.environment,a.source_payload_hash)
    =(p_assessment,p_source,p_company,p_environment,w.payload_sha256)
    AND a.facts_text::jsonb->>'syntaxDecision'='accepted'
    AND a.facts_text::jsonb->>'applicationDecision'='manual_review'
    AND a.facts_text::jsonb->>'functionalDecision'='manual_review'
    AND (a.facts_text::jsonb#>>'{rulePackEvidence,rulePackId}',
         a.facts_text::jsonb#>>'{rulePackEvidence,messageProfileId}',
         a.facts_text::jsonb#>>'{rulePackEvidence,version}',
         a.facts_text::jsonb#>>'{rulePackEvidence,sourceHash}')
      =(basis->>'rulePackId',basis->>'messageProfileId',basis->>'version',basis->>'sourceHash')
    AND jsonb_array_length(t.transaction_facts_text::jsonb->'transactions')=1
    AND t.transaction_facts_text::jsonb#>>'{transactions,0,transactionId}'=p_tx
    AND NOT EXISTS (SELECT FROM gridex_received_sources.validation_assessments child
                    WHERE child.previous_assessment_id=a.id)
  FOR SHARE OF a,t;
  IF NOT FOUND THEN RAISE EXCEPTION 'e66_missing_peak_assessment_changed' USING ERRCODE='55000'; END IF;
  PERFORM gridex_received_sources.require_utilts_transaction_v1(
    p_company,p_source,p_tx,'internal_review','none',jsonb_build_array(reason));

  -- A pending registration rejection can still be claimable. It has a
  -- different owner and must never be replaced with this review.
  IF EXISTS (SELECT FROM gridex_e66_intake.registration_rejections WHERE source_id=p_source)
    OR EXISTS (SELECT FROM public.ediel_messages a WHERE a.company_id=p_company AND a.environment=p_environment
      AND a.related_message_id=p_source AND a.direction='outbound'
      AND a.message_family IN ('APERAK','UTILTS_ERR'))
  THEN RAISE EXCEPTION 'e66_missing_peak_prior_effect' USING ERRCODE='55000'; END IF;

  answer:=jsonb_build_object('kind','missing_peak_review','sourceId',p_source,
    'assessmentId',p_assessment,'transactionId',p_tx,'reason',reason,'replayed',saved.source_id IS NOT NULL);
  IF saved.source_id IS NOT NULL THEN
    IF saved.profile_checksum IS DISTINCT FROM basis->>'sourceHash'
      OR gridex_e66_intake.request_upgrade_state_v1(p_source) IS DISTINCT FROM 'hold_qualification_unverified'
    THEN RAISE EXCEPTION 'e66_missing_peak_replay_changed' USING ERRCODE='55000'; END IF;
    RETURN answer;
  END IF;
  IF gridex_e66_intake.request_upgrade_state_v1(p_source) IS DISTINCT FROM 'qualify_normally'
  THEN RAISE EXCEPTION 'e66_missing_peak_prior_effect' USING ERRCODE='55000'; END IF;

  INSERT INTO gridex_e66_intake.missing_peak_holds
    (source_id,company_id,environment,mailbox_id,reception_id,payload_sha256,profile_checksum,
     actor_id,lease_token,assessment_id,transaction_id)
  VALUES (p_source,p_company,p_environment,p_mailbox,w.reception_id,w.payload_sha256,basis->>'sourceHash',
          p_actor,p_lease,p_assessment,p_tx);
  INSERT INTO public.ediel_message_events
    (company_id,ediel_message_id,message_id,event_type,event_status,message,payload,event_payload,created_by)
  VALUES (p_company,p_source,p_source,'validated','warning',
          'E66 väntar på granskning av saknad maxeffekt i fält 521.',answer,answer,p_actor);
  UPDATE gridex_e66_intake.work
    SET phase='missing_peak_review',lease_actor=NULL,lease_token=NULL,lease_until=NULL
    WHERE source_id=p_source AND phase='qualification' AND lease_actor=p_actor AND lease_token=p_lease
      AND lease_until>clock_timestamp();
  IF NOT FOUND THEN RAISE EXCEPTION 'e66_missing_peak_stale_claim' USING ERRCODE='55000'; END IF;
  RETURN answer;
END
$hold$;
REVOKE ALL ON FUNCTION gridex_e66_intake.hold_missing_peak_v1(uuid,text,uuid,uuid,uuid,uuid,uuid,text)
  FROM PUBLIC,anon,authenticated,service_role;

-- Preserve the existing RPC OID, service-role ACL and all other operations.
DO $adapter$
DECLARE
  owner oid := 'public.gridex_commit_e66_qualification_v1(uuid,text,uuid,uuid,uuid,uuid,jsonb)'::regprocedure;
  before_metadata jsonb;
  body text;
  definition text;
  anchor text := $anchor$ IF p_transactions = '{"operation":"hold_sg11_format_review"}'::jsonb THEN$anchor$;
  addition text := $entry$ IF p_transactions->>'operation'='hold_missing_peak_review' THEN
  IF jsonb_typeof(p_transactions->'transactionId') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_transactions->'assessmentId') IS DISTINCT FROM 'string'
    OR (p_transactions->>'assessmentId')::uuid::text IS DISTINCT FROM p_transactions->>'assessmentId'
    OR p_transactions - ARRAY['operation','assessmentId','transactionId'] <> '{}'::jsonb
  THEN RAISE EXCEPTION 'e66_missing_peak_command_invalid' USING ERRCODE='22023'; END IF;
  RETURN gridex_e66_intake.hold_missing_peak_v1(
    p_company,p_environment,p_mailbox,p_source,p_actor,p_lease,
    (p_transactions->>'assessmentId')::uuid,p_transactions->>'transactionId');
 END IF;
$entry$;
BEGIN
  SELECT p.prosrc,pg_get_functiondef(owner),to_jsonb(p)-'prosrc'
    INTO STRICT body,definition,before_metadata FROM pg_catalog.pg_proc p WHERE p.oid=owner;
  IF encode(sha256(convert_to(body,'UTF8')),'hex')
    IS DISTINCT FROM '9dca94504b24fd68b2c7c58f839716a4e8dec73038ef9be95c3b2d6065b42b39'
    OR strpos(body,anchor)=0 THEN
    RAISE EXCEPTION 'e66_missing_peak_adapter_owner_changed';
  END IF;
  EXECUTE replace(definition,body,replace(body,anchor,addition||anchor));
  IF (SELECT to_jsonb(p)-'prosrc' FROM pg_catalog.pg_proc p WHERE p.oid=owner)
       IS DISTINCT FROM before_metadata
    OR (SELECT p.prosrc FROM pg_catalog.pg_proc p WHERE p.oid=owner)
       IS DISTINCT FROM replace(body,anchor,addition||anchor)
  THEN RAISE EXCEPTION 'e66_missing_peak_adapter_changed'; END IF;
END
$adapter$;
SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
