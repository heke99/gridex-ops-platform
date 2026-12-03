BEGIN;

-- The application receipt belongs to the incoming envelope. The immutable
-- physical primary row and its billing evidence can belong to an earlier E66.
CREATE FUNCTION gridex_e66_intake.has_retained_e66_primary_v1(
 j gridex_e66_metering_stage.jobs, ordinal integer,
 m public.metering_values, n public.normalized_metering_values
) RETURNS boolean
LANGUAGE sql STABLE
SET search_path TO 'pg_catalog'
AS $retained$
 SELECT EXISTS (
  SELECT FROM gridex_utilts_binding.contracts incoming
  JOIN public.ediel_messages envelope
    ON (envelope.company_id,envelope.environment,envelope.id)=(incoming.company_id,incoming.environment,incoming.source_message_id)
  JOIN gridex_utilts_binding.metering_application_receipts applied
    ON (applied.company_id,applied.environment,applied.source_message_id,applied.transaction_id,applied.observation_ordinal)
      =(incoming.company_id,incoming.environment,incoming.source_message_id,incoming.transaction_id,ordinal)
  JOIN public.metering_value_sources incoming_link ON incoming_link.id=applied.source_link_id
  JOIN public.ediel_messages primary_source
    ON (primary_source.company_id,primary_source.environment,primary_source.id)=(j.company_id,j.environment,m.source_ediel_message_id)
  JOIN gridex_utilts_binding.receipts primary_receipt
    ON (primary_receipt.company_id,primary_receipt.environment,primary_receipt.source_message_id)
      =(primary_source.company_id,primary_source.environment,primary_source.id)
  JOIN gridex_utilts_binding.contracts primary_contract
    ON (primary_contract.company_id,primary_contract.environment,primary_contract.source_message_id,primary_contract.transaction_id)
      =(primary_source.company_id,primary_source.environment,primary_source.id,m.source_transaction_reference)
  JOIN gridex_utilts_binding.metering_application_receipts primary_application
    ON (primary_application.company_id,primary_application.environment,primary_application.source_message_id,primary_application.transaction_id)
      =(primary_contract.company_id,primary_contract.environment,primary_contract.source_message_id,primary_contract.transaction_id)
   AND primary_application.observation_ordinal=CASE
       WHEN n.billing_gate_snapshot#>>'{source_basis,observationOrdinal}' ~ '^[0-9]{1,9}$'
       THEN (n.billing_gate_snapshot#>>'{source_basis,observationOrdinal}')::integer END
  JOIN public.metering_value_sources primary_link ON primary_link.id=primary_application.source_link_id
  WHERE (incoming.company_id,incoming.environment,incoming.source_message_id,incoming.transaction_id,incoming.contract_hash)
      =(j.company_id,j.environment,j.source_id,j.transaction_id,j.contract_hash)
   AND envelope.direction='inbound' AND envelope.message_family='UTILTS' AND envelope.message_code='E66'
   AND envelope.grid_owner_data_request_id IS NULL
   AND incoming.contract#>>'{metering,capability}'='write' AND incoming.contract#>>'{billing,capability}'='skip'
   AND incoming.contract#>>'{metering,sourceRequestId}' IS NULL
   AND (m.company_id,n.company_id,n.source_metering_value_id,n.source_message_id,n.source_transaction_reference)
      =(j.company_id,j.company_id,m.id,m.source_ediel_message_id,m.source_transaction_reference)
   AND m.source_ediel_message_id<>j.source_id AND m.source_request_id IS NULL
   AND m.is_current AND m.revision_status='current' AND n.revision_status='current'
   AND (applied.contract_hash,applied.value_id,applied.normalized_id)=(decode(j.contract_hash,'hex'),m.id,n.id)
   AND (incoming_link.company_id,incoming_link.metering_value_id,incoming_link.normalized_metering_value_id,
        incoming_link.source_ediel_message_id,incoming_link.source_transaction_reference)
      =(j.company_id,m.id,n.id,j.source_id,j.transaction_id)
   AND incoming_link.source_line_reference IS NOT DISTINCT FROM (incoming.contract->'observations'->ordinal->>'sourceLineReference')
   AND primary_source.direction='inbound' AND primary_source.message_family='UTILTS' AND primary_source.message_code='E66'
   AND primary_source.grid_owner_data_request_id IS NULL
   AND primary_receipt.membership=jsonb_build_array(primary_contract.transaction_id)
   AND (primary_application.contract_hash,primary_application.value_id,primary_application.normalized_id)
      =(decode(primary_contract.contract_hash,'hex'),m.id,n.id)
   AND (primary_link.company_id,primary_link.metering_value_id,primary_link.normalized_metering_value_id,
        primary_link.source_ediel_message_id,primary_link.source_transaction_reference)
      =(j.company_id,m.id,n.id,m.source_ediel_message_id,m.source_transaction_reference)
   AND primary_link.source_line_reference IS NOT DISTINCT FROM
       (primary_contract.contract->'observations'->primary_application.observation_ordinal->>'sourceLineReference')
   AND (applied.value_hash,applied.normalized_hash)=(primary_application.value_hash,primary_application.normalized_hash)
   AND (applied.value_hash,applied.normalized_hash)=(gridex_utilts_binding.application_value_hash_v1(m),
       gridex_utilts_binding.application_normalized_hash_v1(n))
   AND m.billing_status='billable' AND m.billing_gate_status='eligible'
   AND n.billing_status='billable' AND n.billing_gate_status='eligible'
   AND m.billing_gate_snapshot=n.billing_gate_snapshot AND n.supply_period_id IS NOT NULL
   AND n.billing_gate_snapshot#>>'{supply_source_basis,qualified}'='true'
   AND n.billing_gate_snapshot#>>'{supply_source_basis,periodId}'=n.supply_period_id::text
   AND n.billing_gate_snapshot#>>'{source_basis,qualified}'='true'
   AND n.billing_gate_snapshot#>>'{source_basis,qualityEstablished}'='true'
   AND n.billing_gate_snapshot#>'{source_basis,quality}'='null'::jsonb
   AND n.billing_gate_snapshot#>>'{source_basis,sourceMessageId}'=m.source_ediel_message_id::text
   AND n.billing_gate_snapshot#>>'{source_basis,normalizedValueId}'=n.id::text
   AND n.billing_gate_snapshot#>>'{source_basis,contractHash}'=primary_contract.contract_hash
   AND n.billing_gate_snapshot#>>'{source_basis,sourcePayloadHash}'=primary_receipt.raw_hash
 );
$retained$;
REVOKE ALL ON FUNCTION gridex_e66_intake.has_retained_e66_primary_v1(
 gridex_e66_metering_stage.jobs,integer,public.metering_values,public.normalized_metering_values
) FROM PUBLIC, anon, authenticated, service_role;

-- Rewrite only the pinned bodies. Preserve the original signatures and grants,
-- and roll back the entire migration if any predecessor has diverged.
CREATE FUNCTION pg_temp.rewrite_durable_e66_rpc(
 target regprocedure, original_sha text, revised_sha text, old_fragments text[], new_fragments text[]
) RETURNS void LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $rewrite$
DECLARE f record; replacement text; fragment integer;
BEGIN
 SELECT pg_get_functiondef(p.oid) AS ddl,p.prosrc,p.proowner,to_jsonb(p)-'prosrc' AS metadata
  INTO STRICT f FROM pg_proc p WHERE p.oid=target;
 IF encode(sha256(convert_to(f.prosrc,'UTF8')),'hex') <> original_sha
 THEN RAISE EXCEPTION 'durable_e66_predecessor_changed:%',target; END IF;
 IF f.proowner IS DISTINCT FROM current_user::regrole::oid
 THEN RAISE EXCEPTION 'durable_e66_helper_owner_mismatch:%',target; END IF;
 replacement:=f.prosrc;
 FOR fragment IN 1..cardinality(old_fragments) LOOP
  replacement:=replace(replacement,old_fragments[fragment],new_fragments[fragment]);
 END LOOP;
 IF encode(sha256(convert_to(replacement,'UTF8')),'hex') <> revised_sha
 THEN RAISE EXCEPTION 'durable_e66_replacement_changed:%',target; END IF;
 EXECUTE replace(f.ddl,f.prosrc,replacement);
 IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=target AND (to_jsonb(p)-'prosrc',p.prosrc)=(f.metadata,replacement))
 THEN RAISE EXCEPTION 'durable_e66_rpc_metadata_changed:%',target; END IF;
END
$rewrite$;

SELECT pg_temp.rewrite_durable_e66_rpc('public.gridex_consume_dispatched_e66_metering_v1(uuid,text,uuid,uuid,uuid,uuid,integer,integer)',
 'd068f606474fa1153a15c11948d9f5089c9b8a425bdcf18c70d5aa2b79331404','66f510d1560f361929fef82f09ea2bbb4fe65f7042f75c2fb534d357d98964ca',
 ARRAY[$fragment$WHERE n.company_id=job.company_id AND n.source_message_id=job.source_id
    AND n.source_metering_value_id=saved.id AND n.revision_status='current';$fragment$],
 ARRAY[$fragment$WHERE n.company_id=job.company_id AND n.source_metering_value_id=saved.id AND n.revision_status='current'
    AND CASE WHEN n.source_message_id=job.source_id THEN true
      ELSE gridex_e66_intake.has_retained_e66_primary_v1(job,target_ordinal,saved,n) END;$fragment$]);

SELECT pg_temp.rewrite_durable_e66_rpc('public.gridex_read_e66_readiness_batch_v1(uuid,text,uuid,uuid,uuid,uuid,integer)',
 'e3707219955b8f6f7626e004a712e8981ea27c4b378b8ea8a31201bb8207882b','1cc33794911b974432914cbf697dd12586bd9f9e36bd1af67929cc73374ec0be',
 ARRAY[$fragment$'source_ediel_message_id',p_source$fragment$,
$fragment$ AND m.source_ediel_message_id=p_source$fragment$,
$fragment$ AND n.source_message_id=p_source$fragment$,
$fragment$AND m.is_current AND m.revision_status='current' AND n.revision_status='current';$fragment$],
 ARRAY[$fragment$'source_ediel_message_id',m.source_ediel_message_id$fragment$,
$fragment$$fragment$,
$fragment$$fragment$,
$fragment$AND m.is_current AND m.revision_status='current' AND n.revision_status='current'
   AND CASE WHEN (m.source_ediel_message_id,n.source_message_id)=(p_source,p_source) THEN true
     ELSE gridex_e66_intake.has_retained_e66_primary_v1(j,e.ordinal,m,n) END;$fragment$]);

SELECT pg_temp.rewrite_durable_e66_rpc('public.gridex_commit_e66_readiness_v1(uuid,text,uuid,uuid,uuid,uuid,integer,uuid,uuid,jsonb)',
 '503fe9ab61778f0df04a34c314bb56dbad3eb124442968fbca7693442393f961','ff94aa85aeb55c53717c098cb74e1d0aa8c94b7d776792fc2d05f96ccc8a1104',
 ARRAY[$fragment$
BEGIN
$fragment$,
$fragment$   OR p_gate->>'source_message_id' IS DISTINCT FROM p_source::text
$fragment$,
$fragment$ PERFORM public.gridex_set_metering_billing_gate(p_company,p_metering_id,p_normalized_id,p_gate);$fragment$],
 ARRAY[$fragment$
 m public.metering_values%rowtype; n public.normalized_metering_values%rowtype;
BEGIN
$fragment$,
$fragment$$fragment$,
$fragment$ SELECT * INTO m FROM public.metering_values x WHERE x.id=p_metering_id AND x.company_id=p_company;
 IF m.source_ediel_message_id=p_source AND p_gate->>'source_message_id'=p_source::text THEN
  PERFORM public.gridex_set_metering_billing_gate(p_company,p_metering_id,p_normalized_id,p_gate);
 ELSE
  -- Use the same market-owner lock order as the ordinary billing gate writer.
  PERFORM gridex_bilateral_prodat.lock_supply_v1();
  PERFORM gridex_regulated_supply.lock_graph_v1();
  PERFORM gridex_billing_source.lock_values_v1(p_company,ARRAY[p_normalized_id],nullif(p_gate->>'supply_period_id','')::uuid);
  SELECT * INTO m FROM public.metering_values x WHERE x.id=p_metering_id AND x.company_id=p_company;
  SELECT * INTO n FROM public.normalized_metering_values x WHERE x.id=p_normalized_id AND x.company_id=p_company;
  -- Retained rows must still own the qualified gate that the reader observed.
  -- The incoming envelope advances its own checkpoint and never rewrites that gate.
  IF p_gate->>'source_message_id' IS DISTINCT FROM m.source_ediel_message_id::text
   OR p_gate->>'supply_period_id' IS DISTINCT FROM n.supply_period_id::text
   OR NOT gridex_e66_intake.has_retained_e66_primary_v1(j,p_next,m,n)
   OR gridex_billing_source.basis_v1(p_company,n.id) IS DISTINCT FROM n.billing_gate_snapshot->'source_basis'
   OR gridex_received_sources.billing_supply_basis_v1(p_company,n.supply_period_id,n.period_start,n.period_end)
       IS DISTINCT FROM n.billing_gate_snapshot->'supply_source_basis'
  THEN RAISE EXCEPTION 'e66_readiness_unavailable' USING ERRCODE='P0U01'; END IF;
 END IF;$fragment$]);

SELECT pg_temp.rewrite_durable_e66_rpc('public.gridex_seal_e66_completion_v1(uuid,text,uuid,uuid,uuid,uuid)',
 '5b4b4fc577a20b77e959f58c3bdfe071c1e87cc340c76a1fabbbb6bb4dd8af2c','4bfadbb389e4a3680cc239cf9a2a00fa28dd8e4ec8b0ee16f1f56e1f864c59d8',
 ARRAY[$fragment$ AND m.source_ediel_message_id=p_source$fragment$,
$fragment$
    AND n.source_message_id=p_source$fragment$,
$fragment$  AND m.source_transaction_reference=j.transaction_id$fragment$,
$fragment$  AND n.billing_gate_snapshot#>>'{source_basis,observationOrdinal}'=e.ordinal::text;$fragment$],
 ARRAY[$fragment$$fragment$,
$fragment$$fragment$,
$fragment$  AND CASE WHEN (m.source_ediel_message_id,n.source_message_id)=(p_source,p_source) THEN
  m.source_transaction_reference=j.transaction_id$fragment$,
$fragment$  AND n.billing_gate_snapshot#>>'{source_basis,observationOrdinal}'=e.ordinal::text
  ELSE gridex_e66_intake.has_retained_e66_primary_v1(j,e.ordinal,m,n) END;$fragment$]);

DROP FUNCTION pg_temp.rewrite_durable_e66_rpc(regprocedure,text,text,text[],text[]);
COMMIT;
