-- Mätvärden från nätägarens mejl går automatiskt till fakturaunderlaget när alla kontroller stämmer.
-- Minsta avvikelse blir ett ärende med skäl. Värdena är en egen kvalificerad källa med kvitto till fil och mejl.
-- Kraven för Ediel-värden är oförändrade. Kräver 20270120679850 och 20270120680000.

-- Kvitton ---------------------------------------------------------------------------------------------

CREATE TABLE gridex_billing_source.mail_source_receipts (
 proposal_id uuid PRIMARY KEY REFERENCES public.metering_mail_proposals(id) ON DELETE CASCADE,
 company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
 case_id uuid NOT NULL,
 inbound_message_id uuid NOT NULL,
 mime_part integer,
 file_sha256 text NOT NULL CHECK (file_sha256~'^[0-9a-f]{64}$'),
 rows_sha256 text NOT NULL CHECK (rows_sha256~'^[0-9a-f]{64}$'),
 sender_sha256 text,
 automatic boolean NOT NULL,
 -- Falskt när nätägaren har märkt värden som beräknade eller preliminära. De faktureras inte.
 final boolean NOT NULL,
 decided_by uuid,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE (company_id,proposal_id),
 CHECK (automatic=(decided_by IS NULL))
);
CREATE TABLE gridex_billing_source.mail_value_receipts (
 metering_value_id uuid PRIMARY KEY REFERENCES public.metering_values(id) ON DELETE CASCADE,
 company_id uuid NOT NULL,
 proposal_id uuid NOT NULL,
 ordinal integer NOT NULL CHECK (ordinal>=0),
 customer_id uuid NOT NULL,
 metering_point_id uuid NOT NULL,
 direction text NOT NULL,
 period_start timestamptz NOT NULL,
 period_end timestamptz NOT NULL,
 kwh numeric NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE (company_id,proposal_id,ordinal),
 FOREIGN KEY (company_id,proposal_id) REFERENCES gridex_billing_source.mail_source_receipts(company_id,proposal_id) ON DELETE CASCADE
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['mail_source_receipts','mail_value_receipts'] LOOP
  EXECUTE format('ALTER TABLE gridex_billing_source.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE gridex_billing_source.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON gridex_billing_source.%I FROM PUBLIC,anon,authenticated,service_role',t);
  EXECUTE format('CREATE TRIGGER immutable_update_delete BEFORE UPDATE OR DELETE ON gridex_billing_source.%I FOR EACH ROW EXECUTE FUNCTION gridex_billing_source.reject_estimate_mutation_v1()',t);
  EXECUTE format('CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON gridex_billing_source.%I FOR EACH STATEMENT EXECUTE FUNCTION gridex_billing_source.reject_estimate_mutation_v1()',t);
 END LOOP;
END $$;

CREATE FUNCTION gridex_billing_source.mail_rows_sha256_v1(p_rows jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$ SELECT encode(sha256(convert_to(p_rows::text,'UTF8')),'hex') $$;

-- Ett mejlvärde är kvalificerat bara när kvittot, förslaget och de två sparade raderna säger exakt samma sak.
CREATE FUNCTION gridex_billing_source.mail_basis_v1(n public.normalized_metering_values,m public.metering_values,p_basis jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog' AS $$
DECLARE v gridex_billing_source.mail_value_receipts%rowtype; s gridex_billing_source.mail_source_receipts%rowtype; p public.metering_mail_proposals%rowtype; r jsonb;
BEGIN
 p_basis:=p_basis||jsonb_build_object('sourceKind','mejl','reason','mail_source_binding_unavailable');
 SELECT * INTO v FROM gridex_billing_source.mail_value_receipts x WHERE x.metering_value_id=m.id AND x.company_id=n.company_id;
 SELECT * INTO s FROM gridex_billing_source.mail_source_receipts x WHERE (x.company_id,x.proposal_id)=(v.company_id,v.proposal_id);
 SELECT * INTO p FROM public.metering_mail_proposals x WHERE (x.company_id,x.id)=(s.company_id,s.proposal_id);
 IF p.id IS NULL THEN RETURN p_basis; END IF;
 r:=p.value_rows->v.ordinal;
 IF p.status IS DISTINCT FROM 'godkant' OR gridex_billing_source.mail_rows_sha256_v1(p.value_rows) IS DISTINCT FROM s.rows_sha256
  OR (p.case_id,p.inbound_message_id,p.file_sha256) IS DISTINCT FROM (s.case_id,s.inbound_message_id,s.file_sha256)
  OR ((r->>'start')::timestamptz,(r->>'end')::timestamptz,(r->>'kwh')::numeric) IS DISTINCT FROM (v.period_start,v.period_end,v.kwh)
  OR (n.period_start,n.period_end,n.quantity_kwh) IS DISTINCT FROM (v.period_start,v.period_end,v.kwh)
  OR (m.period_start,m.period_end,m.value_kwh) IS DISTINCT FROM (v.period_start,v.period_end,v.kwh)
  OR (n.customer_id,n.metering_point_id,n.direction) IS DISTINCT FROM (v.customer_id,v.metering_point_id,v.direction)
  OR (m.customer_id,m.metering_point_id,m.direction) IS DISTINCT FROM (v.customer_id,v.metering_point_id,v.direction)
  OR n.source_metering_value_id IS DISTINCT FROM m.id OR n.source_type IS DISTINCT FROM 'mejl' OR n.unit IS DISTINCT FROM 'kWh'
  OR n.source_transaction_reference IS DISTINCT FROM 'mejl:'||s.proposal_id OR m.source_transaction_reference IS DISTINCT FROM n.source_transaction_reference
  OR m.source_ediel_message_id IS NOT NULL OR n.raw_payload IS DISTINCT FROM m.raw_payload OR n.raw_payload->>'fileSha256' IS DISTINCT FROM s.file_sha256
  OR n.quality_status IS NOT NULL OR m.quality_code IS NOT NULL OR n.product_code IS NOT NULL OR n.register_code IS NOT NULL
  OR n.revision_status IS DISTINCT FROM 'current' OR m.is_current IS DISTINCT FROM true OR m.revision_status IS DISTINCT FROM 'current' THEN RETURN p_basis; END IF;
 IF v.direction<>'consumption' THEN RETURN p_basis||jsonb_build_object('reason','mail_source_not_consumption'); END IF;
 IF NOT s.final THEN RETURN p_basis||jsonb_build_object('reason','mail_source_not_final'); END IF;
 RETURN p_basis||jsonb_build_object('projectionVersion','mail-billing-source-v1','qualified',true,'reason',NULL,'quantityType','136','quality',NULL,'qualityEstablished',true,
  'productCode',NULL,'registerCode',NULL,'contractHash',encode(sha256(convert_to((to_jsonb(s)-'created_at')::text,'UTF8')),'hex'),'sourcePayloadHash',s.file_sha256,'observationOrdinal',v.ordinal,
  'proposalId',s.proposal_id,'inboundMessageId',s.inbound_message_id,'automatic',s.automatic);
END $$;

-- Ändringarna i de befintliga funktionerna. Varje ställe måste finnas exakt en gång.
CREATE FUNCTION pg_temp.mail_patch(p_function regprocedure,p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text:=pg_get_functiondef(p_function); i integer;
BEGIN
 FOR i IN 1..array_length(p_pairs,1) LOOP
  IF cardinality(string_to_array(d,p_pairs[i][1]))<>2 THEN RAISE EXCEPTION 'mail_values_prerequisite_changed: % (%)',p_function,i; END IF;
  d:=replace(d,p_pairs[i][1],p_pairs[i][2]);
 END LOOP;
 EXECUTE d;
END $$;

-- Den enda prövningen av källor. Värden med ett Ediel-meddelande går samma väg som förut.
SELECT pg_temp.mail_patch('gridex_billing_source.bases_v1(uuid,uuid[],boolean,boolean)',ARRAY[
 ARRAY[$a$    IF m.id IS NULL OR s.id IS NULL OR s.direction IS DISTINCT FROM 'inbound'$a$,
  $b$    IF n.source_message_id IS NULL AND m.source_system='mejl' THEN basis:=gridex_billing_source.mail_basis_v1(n,m,basis); EXIT before_precision; END IF;
    IF m.id IS NULL OR s.id IS NULL OR s.direction IS DISTINCT FROM 'inbound'$b$],
 -- Precisionsregeln läser meddelandets egna regler och gäller bara Ediel-värden.
 ARRAY[$a$   IF p_precision AND basis->'qualified' IS NOT DISTINCT FROM 'true'::jsonb THEN$a$,
  $b$   IF p_precision AND basis->'qualified' IS NOT DISTINCT FROM 'true'::jsonb AND basis->>'sourceKind' IS DISTINCT FROM 'mejl' THEN$b$]]);

-- Raden i underlaget pekar på kvittot i stället för ett Ediel-meddelande. Alla andra källor kräver meddelandet som förut.
SELECT pg_temp.mail_patch('public.gridex_billing_underlay_item_gate_guard()',ARRAY[
 ARRAY[$a$if n.source_message_id is null or n.source_metering_value_id is null$a$,
  $b$if (n.source_message_id is null and not exists (select from gridex_billing_source.mail_value_receipts v where v.metering_value_id=n.source_metering_value_id and v.company_id=n.company_id)) or n.source_metering_value_id is null$b$]]);

-- Godkännande -----------------------------------------------------------------------------------------

-- Allt eller inget. Används av både den automatiska prövningen och av personen som granskar en avvikelse.
CREATE FUNCTION gridex_billing_source.store_mail_proposal_v1(p_company_id uuid,p_proposal_id uuid,p_actor_user_id uuid,p_rows_hash text) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
DECLARE p public.metering_mail_proposals; c public.metering_request_cases; v_row jsonb; v_start timestamptz; v_end timestamptz; v_ordinal integer:=-1; v_value public.metering_values;
  v_saved integer := 0; v_skipped integer := 0; v_match jsonb; v_cover jsonb; v_direction text; v_point public.metering_points; v_auto boolean:=p_actor_user_id IS NULL;
BEGIN
  SELECT * INTO p FROM public.metering_mail_proposals WHERE id = p_proposal_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING errcode = 'P0002', message = 'metering_mail_proposal_not_found'; END IF;
  SELECT * INTO STRICT c FROM public.metering_request_cases WHERE id = p.case_id AND company_id = p_company_id FOR UPDATE;
  IF p.status = 'godkant' THEN RETURN jsonb_build_object('saved', 0, 'already', true); END IF;
  IF p.status <> 'forslag' OR p.rows_hash IS DISTINCT FROM p_rows_hash OR jsonb_array_length(p.value_rows) = 0
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(p.issues) i WHERE i ->> 'severity' = 'stopp') THEN
    RAISE EXCEPTION USING errcode = '23514', message = 'metering_mail_proposal_not_approvable'; END IF;
  v_match := public.gridex_metering_supply_period_match_v1(p_company_id, c.metering_point_id, c.period_start, c.period_end);
  IF v_match ->> 'status' IS DISTINCT FROM 'matched' OR v_match ->> 'customerId' IS DISTINCT FROM c.customer_id::text THEN
    RAISE EXCEPTION USING errcode = '23514', message = 'metering_mail_supply_missing'; END IF;
  SELECT * INTO STRICT v_point FROM public.metering_points WHERE id = c.metering_point_id AND company_id = p_company_id;
  v_direction := CASE WHEN coalesce(v_point.product_direction, v_point.measurement_type) = 'production' THEN 'production' ELSE 'consumption' END;
  INSERT INTO gridex_billing_source.mail_source_receipts(proposal_id,company_id,case_id,inbound_message_id,mime_part,file_sha256,rows_sha256,sender_sha256,automatic,final,decided_by)
  SELECT p.id,p_company_id,c.id,p.inbound_message_id,p.mime_part,p.file_sha256,gridex_billing_source.mail_rows_sha256_v1(p.value_rows),
   (SELECT encode(sha256(convert_to(lower(btrim(x.from_email)),'UTF8')),'hex') FROM public.manual_inbound_messages x WHERE x.id=p.inbound_message_id),v_auto,
   NOT EXISTS(SELECT FROM jsonb_array_elements(p.issues) i WHERE i->>'text' LIKE '%beräknade eller preliminära%')
   AND EXISTS(SELECT FROM public.manual_inbound_messages msg WHERE msg.id=p.inbound_message_id
     AND coalesce(msg.body_text,'') !~* '(prelimin|uppskatt|estimer|beräkn)'),p_actor_user_id;
  FOR v_row IN SELECT value FROM jsonb_array_elements(p.value_rows) WITH ORDINALITY ORDER BY ordinality LOOP
    v_ordinal := v_ordinal + 1;
    v_start := (v_row ->> 'start')::timestamptz; v_end := (v_row ->> 'end')::timestamptz;
    IF v_start < c.period_start OR v_end > c.period_end OR v_end <= v_start OR (v_row ->> 'kwh')::numeric IS NULL THEN
      RAISE EXCEPTION USING errcode = '23514', message = 'metering_mail_row_invalid'; END IF;
    -- Nätägarens Ediel-värden går alltid före.
    IF EXISTS (SELECT 1 FROM public.metering_values m WHERE m.company_id = p_company_id AND m.metering_point_id = c.metering_point_id AND m.is_current
      AND m.source_system IS DISTINCT FROM 'mejl' AND m.status IS DISTINCT FROM 'quarantined' AND m.period_start < v_end AND m.period_end > v_start) THEN
      v_skipped := v_skipped + 1; CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM public.metering_values m WHERE m.company_id = p_company_id AND m.metering_point_id = c.metering_point_id AND m.is_current
      AND m.source_system = 'mejl' AND m.period_start < v_end AND m.period_end > v_start AND (m.period_start, m.period_end) <> (v_start, v_end)) THEN
      RAISE EXCEPTION USING errcode = '23514', message = 'metering_mail_overlap'; END IF;
    v_value := public.gridex_ingest_metering_value_atomic(jsonb_build_object(
      'company_id', p_company_id, 'customer_id', c.customer_id, 'site_id', coalesce(v_point.site_id, v_point.customer_site_id),
      'customer_site_id', coalesce(v_point.customer_site_id, v_point.site_id), 'metering_point_id', c.metering_point_id, 'grid_owner_id', c.grid_owner_id,
      'source_request_id', c.data_request_id, 'reading_type', v_direction, 'direction', v_direction, 'unit', 'kWh', 'value_kwh', v_row ->> 'kwh',
      'quality_code', NULL, 'read_at', v_end, 'period_start', v_start, 'period_end', v_end, 'source_system', 'mejl',
      'source_transaction_reference', 'mejl:' || p.id, 'resolution', CASE c.resolution WHEN 'quarter_hour' THEN 'PT15M' WHEN 'hour' THEN 'PT60M' WHEN 'day' THEN 'P1D' ELSE 'P1M' END,
      'canonical_dedupe_key', concat_ws('|', p_company_id, c.metering_point_id, to_char(v_start AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        to_char(v_end AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), v_direction, 'mejl'),
      'raw_payload', jsonb_build_object('source', 'mejl', 'proposalId', p.id, 'caseId', c.id, 'inboundMessageId', p.inbound_message_id, 'fileSha256', p.file_sha256, 'fileName', p.file_name),
      'created_by', p_actor_user_id));
    -- Ett oförändrat värde från ett tidigare godkännande behåller sitt eget kvitto.
    INSERT INTO gridex_billing_source.mail_value_receipts(metering_value_id,company_id,proposal_id,ordinal,customer_id,metering_point_id,direction,period_start,period_end,kwh)
    VALUES(v_value.id,p_company_id,p.id,v_ordinal,c.customer_id,c.metering_point_id,v_direction,v_start,v_end,(v_row->>'kwh')::numeric) ON CONFLICT (metering_value_id) DO NOTHING;
    v_saved := v_saved + 1;
  END LOOP;
  UPDATE public.metering_mail_proposals SET status = 'godkant', decided_at = now(), decided_by = p_actor_user_id,
    decision_note = CASE WHEN v_auto THEN 'Godkänt automatiskt. Alla kontroller stämde.' ELSE decision_note END WHERE id = p.id;
  INSERT INTO public.metering_request_case_events(company_id, case_id, source_key, step, message, actor_user_id)
    VALUES (p_company_id, c.id, 'godkant:' || p.id, 'granska', v_saved || CASE WHEN v_auto THEN ' värden från mejl godkändes automatiskt. Alla kontroller stämde.' ELSE ' värden från mejl godkändes.' END ||
      CASE WHEN v_skipped > 0 THEN ' ' || v_skipped || ' hoppades över eftersom nätägarens egna värden redan finns.' ELSE '' END, p_actor_user_id)
    ON CONFLICT DO NOTHING;
  v_cover := public.gridex_metering_mail_coverage_v1(p_company_id, c.id);
  IF (v_cover ->> 'complete')::boolean THEN
    UPDATE public.metering_request_cases SET status = 'lost', step = 'klart', resolved_at = now(), resolved_by = p_actor_user_id,
      action_code = NULL, action_text = NULL, resolution_note = CASE WHEN v_auto THEN 'Värdena från mejlet godkändes automatiskt.' ELSE 'Värdena från mejlet är godkända.' END, reopened_at = NULL, updated_at = clock_timestamp() WHERE id = c.id;
    -- Mejlbegäran avslutas i samma steg, så att ingen påminnelse kan gå efter godkännandet.
    UPDATE public.manual_email_outbox SET status = 'failed', last_error_code = 'metering_case_stopped', next_attempt_at = NULL, updated_at = now()
      WHERE company_id = p_company_id AND request_id = c.information_request_id AND status IN ('queued', 'blocked_tenant_state');
    UPDATE public.grid_owner_information_requests SET status = 'completed', dispatch_status = 'completed', completed_at = now(), next_follow_up_at = NULL, updated_at = now()
      WHERE company_id = p_company_id AND id = c.information_request_id AND status NOT IN ('completed', 'cancelled');
  ELSE
    UPDATE public.metering_request_cases SET status = 'behover_atgard', step = 'granska', action_code = 'delar_saknas',
      action_text = 'Värden saknas fortfarande för delar av perioden. Välj Be om det som saknas, så skickas en ny begäran till nätägaren.', resolved_at = NULL, resolved_by = NULL, updated_at = clock_timestamp() WHERE id = c.id;
  END IF;
  RETURN jsonb_build_object('saved', v_saved, 'skipped', v_skipped, 'complete', v_cover -> 'complete');
END $$;

CREATE OR REPLACE FUNCTION public.gridex_approve_metering_mail_proposal_v1(p_company_id uuid, p_proposal_id uuid, p_actor_user_id uuid, p_rows_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' SET statement_timeout TO '120s' AS $$
BEGIN
  IF p_actor_user_id IS NULL OR NOT public.gridex_metering_mail_can_handle_v1(p_actor_user_id, p_company_id) THEN
    RAISE EXCEPTION USING errcode = '42501', message = 'metering_mail_forbidden'; END IF;
  -- Samma ordning som när nätägarens egna värden sparas, så att de aldrig korsar varandra.
  PERFORM gridex_utilts_binding.lock_storage_graph_v1();
  RETURN gridex_billing_source.store_mail_proposal_v1(p_company_id, p_proposal_id, p_actor_user_id, p_rows_hash);
END $$;

-- Första skälet till att en person måste titta, eller NULL när alla kontroller stämmer.
CREATE FUNCTION gridex_billing_source.mail_proposal_deviation_v1(p public.metering_mail_proposals,c public.metering_request_cases) RETURNS text
LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog' AS $$
DECLARE i public.manual_inbound_messages%rowtype; v jsonb; v_from text; v_block text; v_match jsonb; v_time tstzmultirange; v_length interval; v_texts text;
 c_limits constant text[]:=ARRAY['document_text_limit','document_unit_limit','document_unit_text_limit','document_cell_limit','document_numeric_precision','document_numeric_display_ambiguous','document_archive_expansion_limit','document_worker_timeout','manual_reply_structure_incomplete'];
BEGIN
 IF c.environment<>'production' THEN RETURN 'Begäran hör till testmiljön.'; END IF;
 -- Avsändaren och att svaret hör till ärendet.
 SELECT * INTO i FROM public.manual_inbound_messages x WHERE x.id=p.inbound_message_id;
 IF i.id IS NULL OR c.information_request_id IS NULL OR NOT coalesce(
   (i.company_id=c.company_id AND i.request_id=c.information_request_id AND i.resolution_status='matched' AND i.extracted_payload->'sender_credible'='true'::jsonb)
   -- Ett svar som bara är för stort för den allmänna läsningen är ändå knutet till vårt ärende.
   OR (i.company_id IS NULL AND i.correlation_evidence#>>'{unverified_candidate,requestId}'=c.information_request_id::text AND i.correlation_evidence#>>'{unverified_candidate,companyId}'=c.company_id::text
    AND i.extracted_payload->'mime_requires_review' IS DISTINCT FROM 'true'::jsonb AND jsonb_typeof(i.correlation_evidence->'source_review_reasons')='array' AND jsonb_array_length(i.correlation_evidence->'source_review_reasons')>0
    AND i.correlation_evidence->'source_review_reasons'<@to_jsonb(c_limits)),false) THEN RETURN 'Svaret är inte säkert kopplat till ärendet.'; END IF;
 v:=i.extracted_payload->'sender_verification'; v_from:=lower(btrim(i.from_email));
 IF v->>'status' IS DISTINCT FROM 'verified' OR v->>'method' IS DISTINCT FROM 'dkim' OR lower(btrim(v->>'from_email')) IS DISTINCT FROM v_from THEN RETURN 'Avsändaren är inte bekräftad.'; END IF;
 IF NOT EXISTS(SELECT FROM public.grid_owner_information_requests q WHERE (q.company_id,q.id)=(c.company_id,c.information_request_id) AND lower(btrim(q.recipient_email))=v_from)
  OR NOT EXISTS(SELECT FROM public.grid_owner_manual_contact_candidates_v1 k WHERE k.grid_owner_id=c.grid_owner_id AND k.channel_type='facility_information_request' AND k.is_enabled AND k.is_verified
   AND k.is_technical_address IS FALSE AND (k.company_id IS NULL OR k.company_id=c.company_id) AND lower(btrim(k.email))=v_from) THEN RETURN 'Svaret kom från en annan adress än nätägarens kontrollerade adress.'; END IF;
 IF i.body_text~*'(prelimin|uppskatt|estimer|beräkn)' THEN RETURN 'Mejlet nämner preliminära, beräknade eller uppskattade värden. Be nätägaren om slutliga värden.'; END IF;
 -- Originalfilen är oförändrad och är den enda filen som behöver tolkas.
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(CASE WHEN jsonb_typeof(i.attachments)='array' THEN i.attachments ELSE '[]' END) a WHERE a->>'sha256'=p.file_sha256 AND a->>'mimePart' IS NOT DISTINCT FROM p.mime_part::text
   AND a->>'sourceRole'='attachment' AND encode(sha256(decode(a->>'contentBase64','base64')),'hex')=p.file_sha256) THEN RETURN 'Originalfilen stämmer inte med det som lästes.'; END IF;
 IF EXISTS(SELECT FROM public.metering_mail_proposals x WHERE (x.company_id,x.case_id)=(c.company_id,c.id) AND x.id<>p.id
   AND (x.status='forslag' OR x.inbound_message_id=p.inbound_message_id)) THEN RETURN 'Nätägaren har skickat flera filer. Det går inte att avgöra vilken som gäller.'; END IF;
 -- Tolkningen: anläggning, enhet, nivå och allt annat som filläsningen har anmärkt på.
 SELECT string_agg(q.t,' ' ORDER BY q.o) INTO v_texts FROM (SELECT x.value->>'text' AS t,x.ordinality AS o FROM jsonb_array_elements(p.issues) WITH ORDINALITY x ORDER BY x.ordinality LIMIT 3) q;
 IF v_texts IS NOT NULL THEN RETURN v_texts; END IF;
 -- Ärendet, leveransen och riktningen.
 v_block:=public.gridex_metering_mail_block_v1(c.company_id,c.id);
 IF v_block IS NOT NULL AND v_block NOT IN ('svar_finns','interna_utkast') THEN RETURN CASE v_block WHEN 'varden_finns' THEN 'Det finns redan värden för perioden.' WHEN 'skyddad_kund' THEN 'Kunden har skyddade uppgifter.'
   WHEN 'leverans_saknas' THEN 'Vi har ingen pågående leverans till kunden för hela perioden.' WHEN 'kunden_angrat' THEN 'Kunden har ångrat avtalet.' WHEN 'natagare_andrad' THEN 'Nätägaren eller kunden för anläggningen har ändrats.'
   WHEN 'behandling_begransad' THEN 'Kundens uppgifter får inte användas just nu.' ELSE 'Ärendet eller begäran har ändrats.' END; END IF;
 v_match:=public.gridex_metering_supply_period_match_v1(c.company_id,c.metering_point_id,c.period_start,c.period_end);
 IF v_match->>'status' IS DISTINCT FROM 'matched' OR v_match->>'customerId' IS DISTINCT FROM c.customer_id::text THEN RETURN 'Vi har ingen pågående leverans till kunden för hela perioden.'; END IF;
 IF EXISTS(SELECT FROM public.customer_supply_periods sp JOIN public.customer_contracts k ON k.id=coalesce(sp.contract_id,sp.customer_contract_id) AND k.company_id=sp.company_id
   WHERE sp.id=(v_match->>'supplyPeriodId')::uuid AND k.termination_reason='move_out') THEN RETURN 'Kunden har flyttat. Slutfakturan kräver att nätägarens värden kommer på vanligt sätt.'; END IF;
 IF EXISTS(SELECT FROM public.metering_points x WHERE (x.company_id,x.id)=(c.company_id,c.metering_point_id) AND coalesce(x.product_direction,x.measurement_type)='production') THEN
  RETURN 'Anläggningen matar in el. Ersättningen kräver att nätägarens värden kommer på vanligt sätt.'; END IF;
 -- Perioden, upplösningen och en komplett serie utan dubbletter eller överlapp.
 IF EXISTS(SELECT FROM jsonb_array_elements(p.value_rows) r CROSS JOIN LATERAL (SELECT (r->>'start')::timestamptz AS s,(r->>'end')::timestamptz AS e,(r->>'kwh')::numeric AS q) x
   CROSS JOIN LATERAL (SELECT x.s AT TIME ZONE 'Europe/Stockholm' AS s,x.e AT TIME ZONE 'Europe/Stockholm' AS e) l
   WHERE x.s IS NULL OR x.e IS NULL OR x.q IS NULL OR x.q<0 OR x.s<c.period_start OR x.e>c.period_end OR x.e<=x.s
    OR NOT CASE c.resolution WHEN 'quarter_hour' THEN x.e-x.s=interval '15 minutes' WHEN 'hour' THEN x.e-x.s=interval '1 hour'
     WHEN 'day' THEN l.s=date_trunc('day',l.s) AND l.e=l.s+interval '1 day'
     ELSE date_trunc('month',l.s)=date_trunc('month',l.e-interval '1 microsecond') AND (x.s=c.period_start OR l.s=date_trunc('month',l.s)) AND (x.e=c.period_end OR l.e=date_trunc('month',l.e)) END) THEN
  RETURN 'Värdena har en annan upplösning än vi bad om.'; END IF;
 SELECT range_agg(tstzrange((r->>'start')::timestamptz,(r->>'end')::timestamptz,'[)')),sum((r->>'end')::timestamptz-(r->>'start')::timestamptz) INTO v_time,v_length FROM jsonb_array_elements(p.value_rows) r;
 IF v_time IS DISTINCT FROM tstzmultirange(tstzrange(c.period_start,c.period_end,'[)')) OR v_length IS DISTINCT FROM c.period_end-c.period_start THEN RETURN 'Serien är inte komplett eller har dubbla värden.'; END IF;
 IF EXISTS(SELECT FROM public.metering_values m WHERE m.company_id=c.company_id AND m.metering_point_id=c.metering_point_id AND m.is_current AND m.status IS DISTINCT FROM 'quarantined'
   AND m.period_start<c.period_end AND m.period_end>c.period_start) THEN RETURN 'Det finns redan värden för delar av perioden.'; END IF;
 RETURN NULL;
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR invalid_parameter_value THEN RETURN 'Värdena eller originalfilen går inte att läsa.';
END $$;

-- Bara servern anropar den. Inga egna val: databasen prövar allt på nytt innan något sparas.
CREATE FUNCTION public.gridex_metering_mail_auto_approve_v1(p_company_id uuid,p_proposal_id uuid,p_rows_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' SET statement_timeout TO '120s' AS $$
DECLARE p public.metering_mail_proposals; c public.metering_request_cases; v_reason text;
BEGIN
 PERFORM gridex_billing_source.require_estimate_service_v1();
 PERFORM gridex_utilts_binding.lock_storage_graph_v1();
 SELECT * INTO p FROM public.metering_mail_proposals WHERE id=p_proposal_id AND company_id=p_company_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING errcode='P0002',message='metering_mail_proposal_not_found'; END IF;
 SELECT * INTO STRICT c FROM public.metering_request_cases WHERE id=p.case_id AND company_id=p_company_id FOR UPDATE;
 IF p.status<>'forslag' OR c.status='lost' THEN RETURN jsonb_build_object('approved',false,'reason',NULL); END IF;
 v_reason:=CASE WHEN p.rows_hash IS DISTINCT FROM p_rows_hash THEN 'Värdena har ändrats sedan filen lästes.' ELSE gridex_billing_source.mail_proposal_deviation_v1(p,c) END;
 IF v_reason IS NOT NULL THEN RETURN jsonb_build_object('approved',false,'reason',v_reason); END IF;
 RETURN gridex_billing_source.store_mail_proposal_v1(p_company_id,p.id,NULL,p_rows_hash)||jsonb_build_object('approved',true);
END $$;

-- Till fakturaunderlaget ------------------------------------------------------------------------------

-- Godkända mejlvärden som ännu inte är prövade för fakturering. Stoppade värden prövas igen en gång per dygn,
-- så att de följer med när till exempel avtalet har rättats. Bolagen turas om och ordningen är slumpad,
-- så att ett värde som väntar på något annat aldrig stänger ute resten.
CREATE FUNCTION public.gridex_metering_mail_billing_queue_v1(p_limit integer) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',q.id,'normalized_id',q.normalized_id,'company_id',q.company_id,'metering_point_id',q.metering_point_id,'period_start',q.period_start,'period_end',q.period_end)
  ORDER BY q.company_id,q.period_start),'[]'::jsonb) FROM (
  SELECT m.id,n.id AS normalized_id,m.company_id,m.metering_point_id,m.period_start,m.period_end FROM gridex_billing_source.mail_value_receipts v
   JOIN gridex_billing_source.mail_source_receipts s ON (s.company_id,s.proposal_id)=(v.company_id,v.proposal_id) AND s.final
   JOIN public.metering_values m ON m.id=v.metering_value_id AND m.company_id=v.company_id AND m.is_current AND m.revision_status='current'
   JOIN public.normalized_metering_values n ON n.source_metering_value_id=m.id AND n.company_id=m.company_id AND n.revision_status='current'
  WHERE v.direction='consumption' AND (n.billing_status='pending_match' OR (n.billing_status IN ('blocked','conflict') AND n.billing_gate_evaluated_at<now()-interval '1 day'))
   AND NOT EXISTS(SELECT FROM public.customer_contracts k WHERE (k.company_id,k.customer_id,k.metering_point_id)=(m.company_id,m.customer_id,m.metering_point_id) AND k.termination_reason='move_out')
  ORDER BY row_number() OVER (PARTITION BY v.company_id ORDER BY random()) LIMIT least(greatest(p_limit,1),5000)) q
$$;

-- Samma spärr som för varje annat värde, för flera värden i ett anrop. Ett nej stoppar hela delen.
CREATE FUNCTION public.gridex_metering_mail_set_billing_gates_v1(p_company_id uuid,p_commands jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' SET statement_timeout TO '120s' AS $$
DECLARE r jsonb; v_count integer:=0;
BEGIN
 PERFORM gridex_billing_source.require_estimate_service_v1();
 FOR r IN SELECT value FROM jsonb_array_elements(p_commands) LOOP
  IF NOT EXISTS(SELECT FROM gridex_billing_source.mail_value_receipts v WHERE (v.company_id,v.metering_value_id)=(p_company_id,(r->>'p_metering_value_id')::uuid)) THEN
   RAISE EXCEPTION 'mail_value_receipt_required' USING ERRCODE='23514'; END IF;
  PERFORM public.gridex_set_metering_billing_gate(p_company_id,(r->>'p_metering_value_id')::uuid,(r->>'p_normalized_value_id')::uuid,r->'p_gate');
  v_count:=v_count+1;
 END LOOP;
 RETURN v_count;
END $$;

-- Årsförbrukningen med känt ursprung, för att pröva om nivån är rimlig. En schablon räknas inte.
CREATE FUNCTION public.gridex_metering_mail_annual_v1(p_company_id uuid,p_customer_id uuid,p_metering_point_id uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT q.kwh FROM (
  SELECT a.annual_kwh AS kwh,CASE a.source WHEN 'grid_owner' THEN 1 WHEN 'contract' THEN 2 ELSE 3 END AS rank,a.created_at AS at FROM gridex_billing_source.annual_consumption_statements a
   WHERE (a.company_id,a.customer_id,a.metering_point_id)=(p_company_id,p_customer_id,p_metering_point_id) AND a.source<>'template'
    AND ((a.source_message_id IS NULL AND (a.source<>'grid_owner' OR a.created_by IS NOT NULL))
      OR (a.source_message_id IS NOT NULL AND a.source='grid_owner' AND gridex_billing_source.verified_annual_source_v1(
        a.company_id,a.customer_id,a.metering_point_id,a.source_message_id,a.annual_kwh)))
  UNION ALL SELECT m.estimated_annual_consumption_kwh,4,NULL FROM public.metering_points m WHERE (m.company_id,m.id,m.customer_id)=(p_company_id,p_metering_point_id,p_customer_id)
  UNION ALL SELECT x.annual_consumption_kwh,5,NULL FROM public.metering_points m JOIN public.customer_sites x ON x.id=coalesce(m.customer_site_id,m.site_id) AND x.company_id=m.company_id AND x.customer_id=p_customer_id
   WHERE (m.company_id,m.id)=(p_company_id,p_metering_point_id)
 ) q WHERE q.kwh>0 AND q.kwh<=100000000 ORDER BY q.rank,q.at DESC LIMIT 1
$$;

-- Rättelse när Ediel-värden kommer senare --------------------------------------------------------------

-- Underlaget minns att det bygger på mejlvärden.
SELECT pg_temp.mail_patch('public.gridex_store_billing_underlay(uuid,jsonb,jsonb,uuid)',ARRAY[
 ARRAY[$a$ IF estimate IS NOT NULL THEN source_basis:=source_basis||jsonb_build_object('estimate',estimate); END IF;$a$,
  $b$ IF estimate IS NOT NULL THEN source_basis:=source_basis||jsonb_build_object('estimate',estimate); END IF;
 IF EXISTS(SELECT FROM unnest(rows_basis) r WHERE r->>'sourceKind'='mejl') THEN source_basis:=source_basis||jsonb_build_object('mail',true); END IF;$b$]]);

SELECT pg_temp.mail_patch('gridex_billing_source.correctable_estimate_v1(public.billing_underlays)',ARRAY[
 ARRAY[$a$b.source_basis ? 'estimate'$a$,$b$b.source_basis ?| ARRAY['estimate','mail']$b$]]);

-- Skillnaden mot ett fakturerat mejlvärde går på nästa faktura, som för en uppskattning. Går det inte, till exempel för
-- att fakturans pris inte är låst här, blir det ett ärende om kreditering som för andra rättade värden.
CREATE FUNCTION gridex_billing_source.mail_corrected_on_next_invoice_v1(p_company uuid,p_underlay uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 SELECT EXISTS(SELECT FROM gridex_billing_source.underlay_bindings b JOIN public.billing_underlays u ON (u.company_id,u.id)=(b.company_id,b.underlay_id)
  WHERE (b.company_id,b.underlay_id)=(p_company,p_underlay) AND b.source_basis ? 'mail' AND gridex_billing_source.correctable_estimate_v1(u))
$$;
SELECT pg_temp.mail_patch('gridex_billing_source.capture_correction_v1()',ARRAY[
 ARRAY[$a$ ORDER BY hit.underlay_id,$a$,$b$ AND NOT gridex_billing_source.mail_corrected_on_next_invoice_v1(new.company_id,hit.underlay_id)
 ORDER BY hit.underlay_id,$b$]]);
SELECT pg_temp.mail_patch('gridex_billing_source.settle_source_underlay_v1(uuid,uuid,text,text,uuid)',ARRAY[
 ARRAY[$a$AND NOT s.source_basis ? 'estimate' AND NOT EXISTS$a$,$b$AND NOT s.source_basis ? 'estimate' AND NOT gridex_billing_source.mail_corrected_on_next_invoice_v1(p_company,s.underlay_id) AND NOT EXISTS$b$]]);
SELECT pg_temp.mail_patch('gridex_billing_source.open_correction_task_v1(public.billing_underlays,public.billing_underlays,text)',ARRAY[
 ARRAY[$a$b.source_basis ? 'estimate')$a$,$b$b.source_basis ?| ARRAY['estimate','mail'])$b$]]);
SELECT pg_temp.mail_patch('public.gridex_read_correctable_estimates_v1(uuid,text,uuid,uuid,uuid)',ARRAY[
 ARRAY[$a$u.source_system IN ('consumption_estimate','normalized_metering_values+consumption_estimate')$a$,
  $b$(u.source_system IN ('consumption_estimate','normalized_metering_values+consumption_estimate')
    -- När även Ediel ingår måste en ersatt rad från endera källan utlösa rättelse.
    OR (b.source_basis ? 'mail' AND EXISTS(SELECT FROM jsonb_array_elements(b.source_basis->'values') e JOIN public.normalized_metering_values n ON n.id=(e->>'normalizedValueId')::uuid AND n.company_id=u.company_id
     WHERE n.revision_status<>'current')))$b$]]);
-- Kundens fakturarad och medarbetarens ärende ska säga rätt sak om vad som rättas.
SELECT pg_temp.mail_patch('public.gridex_read_estimate_corrections_for_underlay_v1(uuid,uuid)',ARRAY[
 ARRAY[$a$'partlyApplied',q.applied<>0,$a$,$b$'measured',EXISTS(SELECT FROM gridex_billing_source.underlay_bindings w WHERE (w.company_id,w.underlay_id)=(o.company_id,o.id) AND NOT w.source_basis ? 'estimate'),'partlyApplied',q.applied<>0,$b$]]);
SELECT pg_temp.mail_patch('public.gridex_open_final_estimate_corrections_v1(uuid,uuid)',ARRAY[
 ARRAY[$a$'Slutlig rättelse av uppskattad förbrukning'$a$,$b$CASE WHEN v_measured THEN 'Slutlig rättelse av förbrukning' ELSE 'Slutlig rättelse av uppskattad förbrukning' END$b$],
 ARRAY[$a$%s fakturerades på %s kWh, helt eller delvis uppskattat. Riktiga mätvärden visar %s kWh.$a$,$b$%s fakturerades på %s kWh, %s. Riktiga mätvärden visar %s kWh.$b$],
 ARRAY[$a$trim_scale(r.total_kwh),trim_scale(r.actual_kwh))$a$,$b$trim_scale(r.total_kwh),CASE WHEN v_measured THEN 'med värden från nätägarens mejl' ELSE 'helt eller delvis uppskattat' END,trim_scale(r.actual_kwh))$b$],
 ARRAY[$a$DECLARE r record;$a$,$b$DECLARE v_measured boolean; r record;$b$],
 ARRAY[$a$  INSERT INTO public.customer_operation_tasks$a$,$b$  v_measured:=EXISTS(SELECT FROM gridex_billing_source.underlay_bindings w WHERE (w.company_id,w.underlay_id)=(p_company_id,r.id) AND NOT w.source_basis ? 'estimate');
  INSERT INTO public.customer_operation_tasks$b$]]);

DO $grants$ DECLARE f regprocedure; BEGIN
 FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='gridex_billing_source'
  AND p.proname IN ('mail_rows_sha256_v1','mail_basis_v1','store_mail_proposal_v1','mail_proposal_deviation_v1','mail_corrected_on_next_invoice_v1') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',f);
 END LOOP;
 FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'
  AND p.proname IN ('gridex_approve_metering_mail_proposal_v1','gridex_metering_mail_auto_approve_v1','gridex_metering_mail_billing_queue_v1','gridex_metering_mail_set_billing_gates_v1','gridex_metering_mail_annual_v1') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f);
 END LOOP;
END $grants$;
