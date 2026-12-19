-- AV10 / R04: manual review of two previously accepted IDEs, no consumption.
-- The original positive decisions remain intact. No message is created here.
BEGIN;
SET LOCAL lock_timeout='3s';

CREATE TABLE gridex_e66_intake.separate_peak_holds (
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
  energy_transaction_id text NOT NULL CHECK (length(energy_transaction_id) BETWEEN 1 AND 35
    AND energy_transaction_id <> transaction_id),
  held_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE gridex_e66_intake.separate_peak_holds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_e66_intake.separate_peak_holds FROM PUBLIC,anon,authenticated,service_role;


-- Only admit two complete, physically distinct IDEs on one point and period.
-- This predicate complements the committed canonical assessment, never replaces it.
DO $compile$
DECLARE
  rules CONSTANT jsonb := gridex_ediel_rules.current_edition();
  utilts CONSTANT text := rules#>>'{regler,UTILTS-VERSION,perioder,2,params,versioner,0}';
  definition text := $definition$
CREATE FUNCTION gridex_e66_intake.is_separate_peak_v1(
  p_raw text, p_application text, p_tx text, p_energy text
) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path TO pg_catalog AS $wire$
DECLARE
  tokens jsonb := gridex_utilts_binding.wire_tokens_v1(p_raw);
  mark text := CASE WHEN left(p_raw,3)='UNA' THEN substr(p_raw,6,1) ELSE '.' END;
  t jsonb;
  pos integer;
  current_id text;
  ids text[] := ARRAY[]::text[];
  peak boolean;
  point text;
  period text;
  own_point boolean := false;
  own_period boolean := false;
  product_seen boolean := false;
  unit_seen boolean := false;
  has_seq boolean := false;
  has_qty boolean := false;
  role_seen boolean := false;
  amount text;
BEGIN
  IF p_tx IS NULL OR p_energy IS NULL OR p_tx=p_energy
    OR length(p_tx) NOT BETWEEN 1 AND 35 OR length(p_energy) NOT BETWEEN 1 AND 35
    OR p_tx ~ '[[:cntrl:]]| $' OR p_energy ~ '[[:cntrl:]]| $'
    OR mark NOT IN ('.',',') OR jsonb_typeof(tokens) IS DISTINCT FROM 'array'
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
      WHEN 'NAD' THEN
        IF t#>>'{elements,1,0}' IN ('DDQ','DGI') THEN
          IF current_id IS NOT NULL OR role_seen OR t->'elements' IS DISTINCT FROM
            jsonb_build_array(ARRAY['NAD'],ARRAY[split_part(p_application,'-',2)])
          THEN RETURN false; END IF;
          role_seen:=true;
        END IF;
      WHEN 'IDE' THEN
        IF NOT role_seen OR (current_id IS NOT NULL AND NOT has_qty) THEN RETURN false; END IF;
        current_id := t#>>'{elements,2,0}';
        IF current_id IS NULL OR current_id NOT IN (p_tx,p_energy) OR current_id=ANY(ids)
          OR t->'elements' IS DISTINCT FROM jsonb_build_array(ARRAY['IDE'],ARRAY['24'],ARRAY[current_id])
        THEN RETURN false; END IF;
        ids:=array_append(ids,current_id);
        peak:=current_id=p_tx;
        own_point:=false; own_period:=false; product_seen:=false; unit_seen:=false;
        has_seq:=false; has_qty:=false;
      WHEN 'LOC' THEN
        IF t#>>'{elements,1,0}'='175' THEN RETURN false; END IF;
        IF t#>>'{elements,1,0}'='172' THEN
          point:=coalesce(point,t#>>'{elements,2,0}');
          IF current_id IS NULL OR has_seq OR own_point OR nullif(btrim(point),'') IS NULL
            OR point<>btrim(point) OR point ~ '[[:cntrl:]]'
            OR t->'elements' IS DISTINCT FROM jsonb_build_array(ARRAY['LOC'],ARRAY['172'],ARRAY[point,'','9'])
          THEN RETURN false; END IF;
          own_point:=true;
        END IF;
      WHEN 'DTM' THEN
        IF t#>>'{elements,1,0}'='324' THEN
          period:=coalesce(period,t#>>'{elements,1,1}');
          IF current_id IS NULL OR has_seq OR own_period OR (period ~ '^[0-9]{24}$') IS NOT TRUE
            OR left(period,12)>=right(period,12)
            OR t->'elements' IS DISTINCT FROM jsonb_build_array(ARRAY['DTM'],ARRAY['324',period,'719'])
          THEN RETURN false; END IF;
          own_period:=true;
        END IF;
      WHEN 'LIN' THEN
        IF current_id IS NULL OR has_seq OR product_seen
          OR t->'elements' IS DISTINCT FROM jsonb_build_array(ARRAY['LIN'],ARRAY[''],ARRAY[''],
            ARRAY[CASE WHEN peak THEN '8716867000016' ELSE '8716867000030' END,'','','9'])
        THEN RETURN false; END IF;
        product_seen:=true;
      WHEN 'MEA' THEN
        IF current_id IS NULL OR has_seq OR unit_seen
          OR t->'elements' IS DISTINCT FROM jsonb_build_array(ARRAY['MEA'],ARRAY['AAZ'],ARRAY[''],
            ARRAY[CASE WHEN peak THEN 'KWT' ELSE 'KWH' END])
        THEN RETURN false; END IF;
        unit_seen:=true;
      WHEN 'SEQ' THEN
        IF NOT (own_point AND own_period AND product_seen AND unit_seen)
          OR (has_seq AND NOT has_qty) OR nullif(btrim(t#>>'{elements,2,0}'),'') IS NULL
        THEN RETURN false; END IF;
        has_seq:=true; has_qty:=false;
      WHEN 'QTY' THEN
        amount:=t#>>'{elements,1,1}';
        IF NOT has_seq OR has_qty OR amount IS NULL OR length(amount)>35
          OR t->'elements' IS DISTINCT FROM jsonb_build_array(ARRAY['QTY'],
            ARRAY[CASE WHEN peak THEN '42' ELSE '136' END,amount])
          OR amount !~ (CASE mark WHEN ',' THEN '^-?[0-9]+(,[0-9]+)?$' ELSE '^-?[0-9]+([.][0-9]+)?$' END)
        THEN RETURN false; END IF;
        has_qty:=true;
      ELSE NULL;
    END CASE;
  END LOOP;
  RETURN cardinality(ids)=2 AND has_qty;
END
$wire$;
$definition$;
BEGIN
  IF rules->>'editionDataHash' IS DISTINCT FROM '8dddc773d751cf4d04f77f993801854ef73388b360f55f3c7f1ed195431a88af'
     OR utilts IS NULL OR utilts !~ '^[A-Z0-9]{6}$'
  THEN RAISE EXCEPTION 'Unexpected Ediel wire profile edition'; END IF;
  definition := replace(definition, '@utilts@', utilts);
  EXECUTE definition;
END
$compile$;
REVOKE ALL ON FUNCTION gridex_e66_intake.is_separate_peak_v1(text,text,text,text)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_e66_intake.hold_separate_peak_v1(
  p_company uuid, p_environment text, p_mailbox uuid, p_source uuid,
  p_actor uuid, p_lease uuid, p_assessment uuid, p_tx text, p_energy text
) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $hold$
DECLARE
  w gridex_e66_intake.work;
  src public.ediel_messages;
  saved gridex_e66_intake.separate_peak_holds;
  basis jsonb;
  ctx jsonb;
  answer jsonb;
  facet jsonb;
BEGIN
  PERFORM gridex_utilts_binding.lock_storage_graph_v1();
  PERFORM gridex_e66_intake.require_dispatch_scope(p_company,p_environment,p_mailbox,p_actor);
  SELECT * INTO STRICT w FROM gridex_e66_intake.work
    WHERE (source_id,company_id,environment,mailbox_id)=(p_source,p_company,p_environment,p_mailbox)
    FOR UPDATE;
  SELECT * INTO saved FROM gridex_e66_intake.separate_peak_holds WHERE source_id=p_source;
  IF saved.source_id IS NULL THEN
    w:=gridex_e66_intake.require_registration_rejection_claim_v1(
      p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  ELSIF w.phase IS DISTINCT FROM 'separate_peak_review' OR w.lease_token IS NOT NULL
    OR (saved.company_id,saved.environment,saved.mailbox_id,saved.reception_id,saved.payload_sha256,
        saved.actor_id,saved.lease_token,saved.assessment_id,saved.transaction_id,saved.energy_transaction_id) IS DISTINCT FROM
       (p_company,p_environment,p_mailbox,w.reception_id,w.payload_sha256,p_actor,p_lease,p_assessment,p_tx,p_energy)
  THEN RAISE EXCEPTION 'e66_separate_peak_replay_changed' USING ERRCODE='55000'; END IF;

  SELECT * INTO STRICT src FROM public.ediel_messages
    WHERE (id,company_id,environment)=(p_source,p_company,p_environment) AND message_standard='edifact'
      AND direction='inbound' AND message_family='UTILTS' AND message_code='E66'
      AND immutable_payload_hash=w.payload_sha256
    FOR UPDATE;
  ctx:=gridex_ediel_ack_replay.require_current_source_role_v2(p_company,p_environment,p_source);
  IF ctx->>'applicationReference' IS DISTINCT FROM src.application_reference
    OR NOT coalesce(CASE split_part(src.application_reference,'-',2)
      WHEN 'DDQ' THEN ctx->>'actorRole' IN ('electricity_supplier','supplier')
      WHEN 'DGI' THEN ctx->>'actorRole' IN ('energy_service_company','esco')
      END,false)
  THEN RAISE EXCEPTION 'e66_separate_peak_context_changed' USING ERRCODE='55000'; END IF;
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
    OR gridex_e66_intake.is_separate_peak_v1(src.raw_payload,src.application_reference,p_tx,p_energy) IS NOT TRUE
  THEN RAISE EXCEPTION 'e66_separate_peak_source_unverified' USING ERRCODE='55000'; END IF;

  -- Bind the worker's assessment to the current canonical decision and
  -- original guide. Both transaction decisions must match the original wire.
  SELECT t.transaction_facts_text::jsonb->'transactions' INTO STRICT facet FROM gridex_received_sources.validation_assessments a
  JOIN gridex_received_sources.utilts_transaction_validations t
    ON (t.assessment_id,t.source_message_id,t.company_id,t.environment,t.source_payload_hash)
      =(a.id,a.source_message_id,a.company_id,a.environment,a.source_payload_hash)
  WHERE (a.id,a.source_message_id,a.company_id,a.environment,a.source_payload_hash)
    =(p_assessment,p_source,p_company,p_environment,w.payload_sha256)
    AND a.facts_text::jsonb->>'syntaxDecision'='accepted'
    AND a.facts_text::jsonb->>'applicationDecision'='accepted'
    AND a.facts_text::jsonb->>'functionalDecision'='accepted'
    AND (a.facts_text::jsonb#>>'{rulePackEvidence,rulePackId}',
         a.facts_text::jsonb#>>'{rulePackEvidence,messageProfileId}',
         a.facts_text::jsonb#>>'{rulePackEvidence,version}',
         a.facts_text::jsonb#>>'{rulePackEvidence,sourceHash}')
      =(basis->>'rulePackId',basis->>'messageProfileId',basis->>'version',basis->>'sourceHash')
    AND jsonb_array_length(t.transaction_facts_text::jsonb->'transactions')=2
    AND NOT EXISTS (SELECT FROM gridex_received_sources.validation_assessments child
                    WHERE child.previous_assessment_id=a.id)
  FOR SHARE OF a,t;
  IF NOT (facet @> jsonb_build_array(jsonb_build_object('transactionId',p_tx),
                                    jsonb_build_object('transactionId',p_energy)))
  THEN RAISE EXCEPTION 'e66_separate_peak_assessment_changed' USING ERRCODE='55000'; END IF;
  PERFORM gridex_received_sources.require_utilts_transaction_v1(
    p_company,p_source,p_tx,'accepted','positive_aperak','[]'::jsonb);
  PERFORM gridex_received_sources.require_utilts_transaction_v1(
    p_company,p_source,p_energy,'accepted','positive_aperak','[]'::jsonb);

  -- A pending registration rejection can still be claimable. It has a
  -- different owner and must never be replaced with this review.
  IF EXISTS (SELECT FROM gridex_e66_intake.registration_rejections WHERE source_id=p_source)
    OR EXISTS (SELECT FROM gridex_e66_intake.technical_rejections WHERE source_id=p_source)
    OR EXISTS (SELECT FROM gridex_e66_intake.mixed_qualification_receipts WHERE source_id=p_source)
    OR EXISTS (SELECT FROM gridex_e66_intake.mixed_prelinked_holds WHERE source_id=p_source)
    OR EXISTS (SELECT FROM gridex_e66_intake.missing_peak_holds WHERE source_id=p_source)
    OR EXISTS (SELECT FROM gridex_e66_intake.sg11_format_holds WHERE source_id=p_source)
    OR EXISTS (SELECT FROM gridex_e66_intake.qualified WHERE source_id=p_source)
    OR EXISTS (SELECT FROM gridex_e66_metering_stage.jobs WHERE source_id=p_source)
    OR EXISTS (SELECT FROM gridex_e66_intake.completions WHERE source_id=p_source)
    OR EXISTS (SELECT FROM gridex_e66_request_retry.commands WHERE source_id=p_source)
    OR EXISTS (SELECT FROM public.ediel_ack_transaction_results WHERE source_message_id=p_source)
    OR EXISTS (SELECT FROM gridex_utilts_binding.receipts WHERE source_message_id=p_source)
    OR EXISTS (SELECT FROM gridex_utilts_binding.contracts WHERE source_message_id=p_source)
    OR EXISTS (SELECT FROM public.meter_reading_series WHERE source_ediel_message_id=p_source)
    OR EXISTS (SELECT FROM public.metering_values WHERE source_ediel_message_id=p_source)
    OR EXISTS (SELECT FROM public.metering_value_sources WHERE source_ediel_message_id=p_source)
    OR EXISTS (SELECT FROM public.billing_underlays WHERE company_id=p_company AND payload->>'edielMessageId'=p_source::text)
    OR EXISTS (SELECT FROM public.ediel_messages a WHERE a.company_id=p_company AND a.environment=p_environment
      AND a.related_message_id=p_source AND a.direction='outbound'
      AND (a.message_family IN ('APERAK','UTILTS_ERR')
        OR (a.message_family='UTILTS' AND a.message_code IN ('ERR','UTILTS_ERR'))))
  THEN RAISE EXCEPTION 'e66_separate_peak_prior_effect' USING ERRCODE='55000'; END IF;

  answer:=jsonb_build_object('kind','separate_peak_review','sourceId',p_source,
    'assessmentId',p_assessment,'transactionId',p_tx,'energyTransactionId',p_energy,'replayed',saved.source_id IS NOT NULL);
  IF saved.source_id IS NOT NULL THEN
    IF saved.profile_checksum IS DISTINCT FROM basis->>'sourceHash'
      OR gridex_e66_intake.request_upgrade_state_v1(p_source) IS DISTINCT FROM 'hold_qualification_unverified'
    THEN RAISE EXCEPTION 'e66_separate_peak_replay_changed' USING ERRCODE='55000'; END IF;
    RETURN answer;
  END IF;
  IF gridex_e66_intake.request_upgrade_state_v1(p_source) IS DISTINCT FROM 'qualify_normally'
  THEN RAISE EXCEPTION 'e66_separate_peak_prior_effect' USING ERRCODE='55000'; END IF;

  INSERT INTO gridex_e66_intake.separate_peak_holds
    (source_id,company_id,environment,mailbox_id,reception_id,payload_sha256,profile_checksum,
     actor_id,lease_token,assessment_id,transaction_id,energy_transaction_id)
  VALUES (p_source,p_company,p_environment,p_mailbox,w.reception_id,w.payload_sha256,basis->>'sourceHash',
          p_actor,p_lease,p_assessment,p_tx,p_energy);
  INSERT INTO public.ediel_message_events
    (company_id,ediel_message_id,message_id,event_type,event_status,message,payload,event_payload,created_by)
  VALUES (p_company,p_source,p_source,'validated','warning',
          'E66 med separat maxeffekt och energi väntar på granskning av tilläggsavtal (AV10).',answer,answer,p_actor);
  UPDATE gridex_e66_intake.work
    SET phase='separate_peak_review',lease_actor=NULL,lease_token=NULL,lease_until=NULL
    WHERE source_id=p_source AND phase='qualification' AND lease_actor=p_actor AND lease_token=p_lease
      AND lease_until>clock_timestamp();
  IF NOT FOUND THEN RAISE EXCEPTION 'e66_separate_peak_stale_claim' USING ERRCODE='55000'; END IF;
  RETURN answer;
END
$hold$;
REVOKE ALL ON FUNCTION gridex_e66_intake.hold_separate_peak_v1(uuid,text,uuid,uuid,uuid,uuid,uuid,text,text)
  FROM PUBLIC,anon,authenticated,service_role;

-- Add a disjoint command to the existing service-role RPC. All original
-- operations keep their full bodies, OID and permissions.
DO $adapter$
DECLARE
  owner oid := 'public.gridex_commit_e66_qualification_v1(uuid,text,uuid,uuid,uuid,uuid,jsonb)'::regprocedure;
  before_metadata jsonb;
  body text;
  definition text;
  anchor text := $anchor$ IF p_transactions->>'operation'='hold_peak_energy_review' THEN$anchor$;
  addition text := $entry$ IF p_transactions->>'operation'='hold_separate_peak_review' THEN
  IF jsonb_typeof(p_transactions->'transactionId') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_transactions->'energyTransactionId') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_transactions->'assessmentId') IS DISTINCT FROM 'string'
    OR (p_transactions->>'assessmentId')::uuid::text IS DISTINCT FROM p_transactions->>'assessmentId'
    OR p_transactions - ARRAY['operation','assessmentId','transactionId','energyTransactionId'] <> '{}'::jsonb
  THEN RAISE EXCEPTION 'e66_separate_peak_command_invalid' USING ERRCODE='22023'; END IF;
  RETURN gridex_e66_intake.hold_separate_peak_v1(
    p_company,p_environment,p_mailbox,p_source,p_actor,p_lease,
    (p_transactions->>'assessmentId')::uuid,p_transactions->>'transactionId',p_transactions->>'energyTransactionId');
 END IF;
$entry$;
BEGIN
  SELECT p.prosrc,pg_get_functiondef(owner),to_jsonb(p)-'prosrc'
    INTO STRICT body,definition,before_metadata FROM pg_catalog.pg_proc p WHERE p.oid=owner;
  IF encode(sha256(convert_to(body,'UTF8')),'hex')
    IS DISTINCT FROM 'feccbf908da7b8327c2b5f2acb743c7dc4084c8ee99df0497eaaf265c74b7e5f'
    OR cardinality(string_to_array(body,anchor))<>2 THEN
    RAISE EXCEPTION 'e66_separate_peak_adapter_owner_changed';
  END IF;
  EXECUTE replace(definition,body,replace(body,anchor,addition||anchor));
  IF (SELECT to_jsonb(p)-'prosrc' FROM pg_catalog.pg_proc p WHERE p.oid=owner)
       IS DISTINCT FROM before_metadata
    OR (SELECT p.prosrc FROM pg_catalog.pg_proc p WHERE p.oid=owner)
       IS DISTINCT FROM replace(body,anchor,addition||anchor)
  THEN RAISE EXCEPTION 'e66_separate_peak_adapter_changed'; END IF;
END
$adapter$;
SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
