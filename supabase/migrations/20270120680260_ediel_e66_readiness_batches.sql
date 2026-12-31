-- SIM-65: varje kvart i en E66 prövade hela serien och filen på nytt, både när värdet sparades och när det bedömdes.
-- Kostnaden växte därför med seriens längd, och ett dygn med 2 880 kvartar tog flera minuter.
-- Nu prövas serien en gång per transaktion och flera värden sparas eller bedöms i samma transaktion.
-- Varje värde får samma prövning, samma underlag och samma spår som förut.
BEGIN;
SET LOCAL lock_timeout='5s';

-- Nyckeln till ett värdes underlag: raden och mätvärdet precis som de är sparade. Ändras någon av dem gäller inte svaret längre.
CREATE FUNCTION gridex_billing_source.basis_key_v1(p_company uuid,p_value uuid) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT concat_ws('/',n.company_id,n.id,n.ctid,n.xmin,m.id,m.ctid,m.xmin) FROM public.normalized_metering_values n
  LEFT JOIN public.metering_values m ON m.id=n.source_metering_value_id AND m.company_id=n.company_id
  WHERE n.company_id=p_company AND n.id=p_value
$$;
REVOKE ALL ON FUNCTION gridex_billing_source.basis_key_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Prövar flera värdens underlag på en gång och minns svaren i den här transaktionen. bases_v1 låser källorna, mätvärdena och
-- raderna, och låsen gäller transaktionen ut. Ett fel för ett värde sparas som fel och höjs när just det värdet bedöms.
CREATE FUNCTION gridex_billing_source.remember_bases_v1(p_company uuid,p_values uuid[],p_period uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE entries jsonb; first_at timestamptz; last_at timestamptz; supply jsonb;
BEGIN
 -- Källorna till leveransperioden låses i samma ordning som när ett ensamt värde bedöms.
 PERFORM gridex_billing_source.lock_values_v1(p_company,p_values,p_period);
 entries:=gridex_billing_source.bases_v1(p_company,p_values,true,true);
 FOR i IN 1..cardinality(p_values) LOOP
  PERFORM gridex_utilts_binding.remember_reading_v1('gridex_billing_source.basis_v1',gridex_billing_source.basis_key_v1(p_company,p_values[i]),entries->(i-1));
 END LOOP;
 IF p_period IS NULL THEN RETURN; END IF;
 -- Ett godkänt leveransunderlag för hela tiden gäller också varje del av den. Tiden används bara som gränser i prövningen
 -- och står inte i svaret. Går hela tiden inte att godkänna prövas varje värde för sig, som förut.
 SELECT min(n.period_start),max(n.period_end) INTO first_at,last_at FROM public.normalized_metering_values n WHERE n.company_id=p_company AND n.id=ANY(p_values);
 supply:=gridex_received_sources.billing_supply_basis_v1(p_company,p_period,first_at,last_at);
 IF supply IS NOT NULL THEN
  PERFORM gridex_utilts_binding.remember_reading_v1('gridex_received_sources.billing_supply_basis_v1',gridex_received_sources.supply_basis_key_v1(p_company,p_period),
   jsonb_build_object('from',first_at,'to',last_at,'basis',supply));
 END IF;
END $$;
REVOKE ALL ON FUNCTION gridex_billing_source.remember_bases_v1(uuid,uuid[],uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_received_sources.supply_basis_key_v1(p_company uuid,p_period uuid) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT concat_ws('/',p.company_id,p.id,p.ctid,p.xmin) FROM public.customer_supply_periods p WHERE p.company_id=p_company AND p.id=p_period
$$;
REVOKE ALL ON FUNCTION gridex_received_sources.supply_basis_key_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

DO $change$
DECLARE v record; body text;
BEGIN
 FOR v IN SELECT * FROM (VALUES
  ('gridex_billing_source.basis_v1(uuid,uuid)','685b7a81f3f138410f542bbc475fe04e',
   $o$ RETURN gridex_billing_source.basis_entry_v1(gridex_billing_source.bases_v1(p_company,ARRAY[p_value],true,false)->0);$o$,
   $n$ -- Har samma transaktion redan prövat och låst just den här raden (remember_bases_v1) gäller det svaret.
 RETURN gridex_billing_source.basis_entry_v1(coalesce(
  gridex_utilts_binding.prepared_reading_v1('gridex_billing_source.basis_v1',gridex_billing_source.basis_key_v1(p_company,p_value)),
  gridex_billing_source.bases_v1(p_company,ARRAY[p_value],true,false)->0));$n$),
  ('gridex_received_sources.billing_supply_basis_v1(uuid,uuid,timestamptz,timestamptz)','491f20cb184d27060b8e65e4873295e5',
   $o$DECLARE b jsonb;
BEGIN
$o$,
   $n$DECLARE b jsonb;
BEGIN
 -- Har samma transaktion redan godkänt en tid som rymmer hela den här (remember_bases_v1) gäller det svaret.
 b:=gridex_utilts_binding.prepared_reading_v1('gridex_received_sources.billing_supply_basis_v1',gridex_received_sources.supply_basis_key_v1(p_company_id,p_period_id));
 IF p_start<p_end AND p_start>=(b->>'from')::timestamptz AND p_end<=(b->>'to')::timestamptz THEN RETURN b->'basis'; END IF;
$n$),
  ('public.gridex_read_e66_readiness_batch_v1(uuid,text,uuid,uuid,uuid,uuid,integer)','af2460b61aaf9d9b5b2f4b9028ad2ee0',
   'p_limit NOT BETWEEN 1 AND 16 THEN','p_limit NOT BETWEEN 1 AND 64 THEN'),
  ('public.gridex_consume_dispatched_e66_metering_v1(uuid,text,uuid,uuid,uuid,uuid,integer,integer)','d8a5131c8c6707d6a032cf0374b18a6e',
   'p_limit NOT BETWEEN 1 AND 8','p_limit NOT BETWEEN 1 AND 32'),
  ('public.gridex_consume_dispatched_e66_metering_v1(uuid,text,uuid,uuid,uuid,uuid,integer,integer)',NULL,
   $o$ normalized_id uuid; target_ordinal integer; stop_ordinal integer;$o$,
   $n$ normalized_id uuid; target_ordinal integer; stop_ordinal integer; graph text; contract_hash bytea;$n$),
  ('public.gridex_consume_dispatched_e66_metering_v1(uuid,text,uuid,uuid,uuid,uuid,integer,integer)',NULL,
   $o$ FOR target_ordinal IN job.next_ordinal..stop_ordinal-1 LOOP
  SELECT * INTO STRICT saved FROM gridex_e66_intake.consume_owned_e66_meter_v1(
   job.company_id,job.source_id,job.transaction_id,target_ordinal,p_actor,owned_contract
  );$o$,
   $n$ -- Avtalet packas upp en gång. Första värdet prövas helt mot den sparade serien i consume_e66_value_v1, som i consume_mixed_chunk_v1.
 owned_contract:=owned_contract||'{}'::jsonb;
 contract_hash:=sha256(convert_to(owned_contract::text,'UTF8'));
 SELECT p.graph_key INTO graph FROM gridex_e66_intake.meter_source_probe_v1(job.company_id,job.source_id,job.transaction_id,job.next_ordinal) p;
 FOR target_ordinal IN job.next_ordinal..stop_ordinal-1 LOOP
  SELECT * INTO STRICT saved FROM gridex_e66_intake.consume_e66_value_v1(
   job.company_id,job.source_id,job.transaction_id,target_ordinal,p_actor,owned_contract,NULL,
   CASE WHEN target_ordinal>job.next_ordinal THEN graph END,contract_hash
  );$n$),
  ('public.gridex_consume_dispatched_e66_metering_v1(uuid,text,uuid,uuid,uuid,uuid,integer,integer)',NULL,
   $o$ RETURN jsonb_build_object('nextOrdinal',stop_ordinal);$o$,
   $n$ PERFORM gridex_utilts_binding.keep_series_check_v1(p_source);
 RETURN jsonb_build_object('nextOrdinal',stop_ordinal);$n$)
 ) x(own,predecessor,old_text,new_text) LOOP
  IF v.predecessor IS NOT NULL AND (SELECT md5(prosrc) FROM pg_proc WHERE oid=v.own::regprocedure) IS DISTINCT FROM v.predecessor THEN RAISE EXCEPTION 'e66_batches_predecessor_changed:%',v.own; END IF;
  body:=pg_get_functiondef(v.own::regprocedure);
  IF length(body)-length(replace(body,v.old_text,''))<>length(v.old_text) THEN RAISE EXCEPTION 'e66_batches_text_missing:%',v.own; END IF;
  EXECUTE replace(body,v.old_text,v.new_text);
 END LOOP;
END $change$;

-- En stor fil prövas i många transaktioner. Prövningen av seriens oföränderliga innehåll sparas tills filen är klar (högst ett dygn),
-- med samma minne som filer med flera serier redan använder. Lås, ägare, kvittens och kontrollsummor prövas fortfarande varje gång.
CREATE FUNCTION gridex_utilts_binding.keep_series_check_v1(p_source uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT EXISTS(SELECT FROM public.ediel_messages m WHERE m.id=p_source AND m.message_code='E66' AND octet_length(m.raw_payload)>=32768) THEN RETURN; END IF;
 PERFORM gridex_utilts_binding.keep_series_v1(p_source);
 IF EXISTS(SELECT FROM gridex_utilts_binding.prepared_readings p WHERE p.transaction_id=pg_current_xact_id_if_assigned()
   AND p.reader='gridex_utilts_binding.stored_contract_tokens_v1' AND p.kept_version IS NULL) THEN
  PERFORM gridex_utilts_binding.keep_readings_v1(p_source,ARRAY['gridex_utilts_binding.stored_contract_tokens_v1']);
 END IF;
END $$;
REVOKE ALL ON FUNCTION gridex_utilts_binding.keep_series_check_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;

ALTER TABLE gridex_e66_metering_stage.chunk_receipts DROP CONSTRAINT chunk_receipts_requested_limit_check;
ALTER TABLE gridex_e66_metering_stage.chunk_receipts ADD CONSTRAINT chunk_receipts_requested_limit_check CHECK (requested_limit BETWEEN 1 AND 32);

-- Bedömer flera värden i samma transaktion: alla eller inget. Bolag, person, brevlåda, reservation och fil prövas under samma lås som
-- gridex_commit_e66_readiness_v1, en gång före och en gång efter. Varje värde sparas av samma skrivare och med samma underlag som förut.
CREATE FUNCTION public.gridex_commit_e66_readiness_batch_v1(p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid,p_next integer,p_values jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE w gridex_e66_intake.work%rowtype; j gridex_e66_metering_stage.jobs%rowtype; item jsonb; own boolean; at integer; amount integer; ids uuid[]; periods integer; period uuid;
BEGIN
 PERFORM gridex_utilts_binding.lock_storage_graph_v1();
 PERFORM gridex_e66_intake.require_dispatch_scope(p_company,p_environment,p_mailbox,p_actor);
 IF jsonb_typeof(p_values) IS DISTINCT FROM 'array' OR p_next IS NULL OR p_next<0 THEN RAISE EXCEPTION 'e66_readiness_batch_invalid' USING ERRCODE='22023'; END IF;
 amount:=jsonb_array_length(p_values);
 IF amount NOT BETWEEN 1 AND 64 THEN RAISE EXCEPTION 'e66_readiness_batch_limit' USING ERRCODE='22023'; END IF;
 SELECT * INTO w FROM gridex_e66_intake.work x
 WHERE x.source_id=p_source AND x.company_id=p_company AND x.environment=p_environment AND x.mailbox_id=p_mailbox FOR UPDATE;
 IF w.phase IS DISTINCT FROM 'readiness' OR w.lease_actor IS DISTINCT FROM p_actor OR p_lease IS NULL
   OR w.lease_token IS DISTINCT FROM p_lease OR w.lease_until<=clock_timestamp()
 THEN RAISE EXCEPTION 'e66_readiness_stale'; END IF;
 SELECT * INTO j FROM gridex_e66_metering_stage.jobs x
 WHERE x.source_id=p_source AND x.company_id=p_company AND x.environment=p_environment AND x.raw_hash=w.payload_sha256 FOR UPDATE;
 -- Värdena ska vara filens nästa värden, i ordning, och varje värde ska höra till sin plats i filen.
 IF NOT FOUND OR j.next_ordinal<>j.observation_count OR j.ready_ordinal IS DISTINCT FROM p_next OR p_next+amount>j.observation_count
   OR NOT EXISTS(SELECT FROM gridex_e66_intake.qualified q
    WHERE q.source_id=p_source AND q.transaction_id=j.transaction_id AND q.contract_hash=j.contract_hash)
   OR EXISTS(SELECT FROM jsonb_array_elements(p_values) WITH ORDINALITY x(v,n)
    LEFT JOIN gridex_e66_metering_stage.effects e ON e.source_id=p_source
     AND (e.ordinal,e.metering_id::text,e.normalized_id::text)=(p_next+n::integer-1,x.v->>'meteringId',x.v->>'normalizedId')
    WHERE e.source_id IS NULL OR jsonb_typeof(x.v->'gate') IS DISTINCT FROM 'object'
     OR x.v#>>'{gate,billing_status}' IS DISTINCT FROM 'billable' OR x.v#>>'{gate,billing_gate_status}' IS DISTINCT FROM 'eligible')
 THEN RAISE EXCEPTION 'e66_readiness_unavailable' USING ERRCODE='P0U01'; END IF;
 IF gridex_e66_intake.request_upgrade_state_v1(p_source) NOT IN ('matched_basis','unmatched')
 THEN RAISE EXCEPTION 'e66_existing_work_held_for_qualified_reply' USING ERRCODE='55000'; END IF;
 -- Samma ordning på låsen som när ett ensamt värde bedöms.
 PERFORM gridex_ediel_ack_replay.lock_current_graph_v2();
 PERFORM gridex_bilateral_prodat.lock_supply_v1();
 PERFORM gridex_regulated_supply.lock_graph_v1();
 SELECT array_agg(e.normalized_id ORDER BY e.ordinal) INTO ids FROM gridex_e66_metering_stage.effects e WHERE e.source_id=p_source AND e.ordinal>=p_next AND e.ordinal<p_next+amount;
 SELECT count(DISTINCT coalesce(v#>>'{gate,supply_period_id}','')),min(v#>>'{gate,supply_period_id}')::uuid INTO periods,period FROM jsonb_array_elements(p_values) x(v);
 -- Värden i flera leveransperioder skulle låsa periodernas källor i fel ordning. De bedöms därför i var sin omgång.
 IF periods<>1 THEN RAISE EXCEPTION 'e66_readiness_batch_periods' USING ERRCODE='22023'; END IF;
 PERFORM gridex_billing_source.remember_bases_v1(p_company,ids,period);
 FOR at IN 0..amount-1 LOOP
  item:=p_values->at;
  SELECT m.source_ediel_message_id=p_source AND item#>>'{gate,source_message_id}'=p_source::text INTO own FROM public.metering_values m WHERE m.id=(item->>'meteringId')::uuid AND m.company_id=p_company;
  IF own THEN
   PERFORM public.gridex_set_metering_billing_gate(p_company,(item->>'meteringId')::uuid,(item->>'normalizedId')::uuid,item->'gate');
   UPDATE gridex_e66_metering_stage.jobs SET ready_ordinal=p_next+at+1 WHERE source_id=p_source;
  ELSE
   -- Ett värde som en annan fil äger skrivs inte. Det prövas helt av den befintliga funktionen.
   PERFORM public.gridex_commit_e66_readiness_v1(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease,p_next+at,(item->>'meteringId')::uuid,(item->>'normalizedId')::uuid,item->'gate');
  END IF;
 END LOOP;
 PERFORM gridex_utilts_binding.keep_series_check_v1(p_source);
 -- Behörigheten kan ha en sluttid. Den och reservationen ska gälla också när allt är skrivet.
 PERFORM gridex_e66_intake.require_dispatch_scope(p_company,p_environment,p_mailbox,p_actor);
 IF w.lease_until<=clock_timestamp() THEN RAISE EXCEPTION 'e66_readiness_stale'; END IF;
 RETURN jsonb_build_object('nextOrdinal',p_next+amount);
END $$;
REVOKE ALL ON FUNCTION public.gridex_commit_e66_readiness_batch_v1(uuid,text,uuid,uuid,uuid,uuid,integer,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_commit_e66_readiness_batch_v1(uuid,text,uuid,uuid,uuid,uuid,integer,jsonb) TO service_role;
COMMIT;
