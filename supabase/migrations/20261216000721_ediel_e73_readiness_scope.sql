-- Preserve the installed AI party checks, owner and ACL. Fail on source drift.
DO $readiness$
DECLARE
 definition text := pg_get_functiondef('gridex_ediel_readiness.source_scope(public.ediel_messages)'::regprocedure);
 dates text := $dates$i.actor_id=relation.counterparty_actor_id AND i.identifier_type='EdielId' AND (i.valid_from IS NULL OR i.valid_from<=current_date) AND (i.valid_to IS NULL OR i.valid_to>=current_date)$dates$;
 scoped_dates text := $scope$i.actor_id=relation.counterparty_actor_id AND i.identifier_type='EdielId' AND
    CASE WHEN family='UTILTS' AND code='E73' THEN
      (i.valid_from IS NULL OR i.valid_from<=(now() AT TIME ZONE 'Europe/Stockholm')::date)
      AND (i.valid_to IS NULL OR i.valid_to>(now() AT TIME ZONE 'Europe/Stockholm')::date)
    ELSE (i.valid_from IS NULL OR i.valid_from<=current_date) AND (i.valid_to IS NULL OR i.valid_to>=current_date) END$scope$;
 original text := $old$ SELECT count(DISTINCT a.role_code),min(a.role_code) INTO role_count,role FROM public.tenant_actor_roles a WHERE a.company_id=m.company_id AND a.environment='production' AND a.actor_id=legal_actor AND a.valid_from<=now() AND (a.valid_to IS NULL OR a.valid_to>now())
  AND own_projection->'senderRoles' ? CASE a.role_code WHEN 'electricity_supplier' THEN 'supplier' WHEN 'energy_service_company' THEN 'esco' ELSE a.role_code END;
 IF role_count<>1 THEN RAISE EXCEPTION 'ediel_scoped_capability_evidence_required'; END IF;
 IF role IN ('energy_service_company','esco') THEN
  BEGIN assignment:=nullif(m.parsed_payload->>'serviceAssignmentId','')::uuid; EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'ediel_scoped_capability_evidence_required'; END;
  IF assignment IS NULL THEN RAISE EXCEPTION 'ediel_scoped_capability_evidence_required'; END IF;
 END IF;$old$;
 replacement text := $new$ IF family='UTILTS' AND code='E73' THEN
  DECLARE
   app text := tokens#>>'{0,elements,7,0}';
   qualifier text := split_part(app,'-',2);
   target text := split_part(app,'-',3);
   parties jsonb;
   markers jsonb;
   recipient text;
   binding jsonb;
   today date := (now() AT TIME ZONE 'Europe/Stockholm')::date;
  BEGIN
   IF app IS NULL OR app NOT IN ('23-DDQ-E66-S','23-DDQ-E66-T','23-DDQ-S02-S','23-DGI-E66-T')
      OR m.message_standard IS DISTINCT FROM 'edifact'
      OR m.application_reference IS DISTINCT FROM app
      OR tokens#>'{0,elements,7}' IS DISTINCT FROM jsonb_build_array(app)
      OR m.sender_ediel_id IS DISTINCT FROM wire_sender
      OR coalesce(m.receiver_ediel_id,'') !~ '^[0-9]{5}$'
      OR tokens#>'{0,elements,2}' IS DISTINCT FROM jsonb_build_array(m.sender_ediel_id,'ZZ')
      OR tokens#>'{0,elements,3}' IS DISTINCT FROM jsonb_build_array(m.receiver_ediel_id,'ZZ') THEN
    RAISE EXCEPTION 'ediel_scoped_capability_evidence_required';
   END IF;

   SELECT jsonb_agg(t->'elements' ORDER BY ord) FILTER (WHERE t->>'tag'='NAD'),
          jsonb_agg(t->'elements' ORDER BY ord) FILTER (WHERE t->>'tag' IN ('MKS','RFF','STS'))
     INTO parties,markers FROM jsonb_array_elements(tokens) WITH ORDINALITY AS x(t,ord)
     HAVING count(*) FILTER (WHERE t->>'tag'='IDE')=1
        AND max(ord) FILTER (WHERE t->>'tag'='MKS') < min(ord) FILTER (WHERE t->>'tag'='NAD')
        AND max(ord) FILTER (WHERE t->>'tag'='NAD') < min(ord) FILTER (WHERE t->>'tag'='IDE')
        AND max(ord) FILTER (WHERE t->>'tag'='IDE') < min(ord) FILTER (WHERE t->>'tag'='STS');
   recipient := parties#>>'{1,2,0}';
   IF coalesce(recipient,'') !~ '^[0-9]{5}$' OR coalesce(legal_id,'') !~ '^[0-9]{5}$'
      OR parties IS DISTINCT FROM jsonb_build_array(
       jsonb_build_array(ARRAY['NAD'],ARRAY['MS'],ARRAY[legal_id,'SVK','260']),
       jsonb_build_array(ARRAY['NAD'],ARRAY['MR'],ARRAY[recipient,'SVK','260']),
       jsonb_build_array(ARRAY['NAD'],ARRAY[qualifier]))
      OR markers IS DISTINCT FROM jsonb_build_array(
       jsonb_build_array(ARRAY['MKS'],ARRAY['23'],ARRAY[CASE target WHEN 'S02' THEN 'E04' ELSE 'E02' END,'','260']),
       jsonb_build_array(ARRAY['STS'],ARRAY['7'],ARRAY[''],
         CASE WHEN target='S02' THEN ARRAY['Z01','SVK','260']
              WHEN qualifier='DGI' THEN ARRAY['E23','','260'] ELSE ARRAY['E88','','260'] END),
       jsonb_build_array(ARRAY['RFF'],ARRAY[target])) THEN
    RAISE EXCEPTION 'ediel_scoped_capability_evidence_required';
   END IF;

   role := CASE qualifier WHEN 'DDQ' THEN 'electricity_supplier' ELSE 'energy_service_company' END;
   IF (own_projection->'senderRoles' ? CASE qualifier WHEN 'DDQ' THEN 'supplier' ELSE role END) IS NOT TRUE
      OR NOT EXISTS (SELECT FROM public.tenant_actor_roles a WHERE a.company_id=m.company_id
        AND a.environment='production' AND a.actor_id=legal_actor AND a.role_code=role
        AND a.valid_from<=now() AND (a.valid_to IS NULL OR a.valid_to>now())) THEN
    RAISE EXCEPTION 'ediel_scoped_capability_evidence_required';
   END IF;
   IF relation.id IS NOT NULL AND (
      nullif(btrim(relation.edi_agreement_reference),'') IS NULL
      OR (relation.edi_agreement_signed_on<=today AND relation.svk_approved_on<=today) IS NOT TRUE
      OR NOT EXISTS (SELECT FROM unnest(relation.mandate_roles) AS r(val) WHERE lower(val)=role)
      OR jsonb_array_length(transport_identifiers) IS DISTINCT FROM 1
      OR transport_identifiers#>'{0,is_verified}' IS DISTINCT FROM 'true'::jsonb
      OR (transport_identifiers#>>'{0,valid_to}')::date<=today) THEN
    RAISE EXCEPTION 'ediel_scoped_capability_evidence_required';
   END IF;

   IF qualifier='DGI' THEN
    binding := gridex_utilts_binding.dgi_e73_binding_v1(m);
    assignment := (binding->>'mandateId')::uuid;
    IF assignment IS NULL OR binding->>'sender' IS DISTINCT FROM legal_id
       OR binding->>'receiver' IS DISTINCT FROM recipient
       OR m.parsed_payload#>>'{structuralSource,kind}' IS DISTINCT FROM 'z14'
       OR m.parsed_payload#>>'{structuralSource,assignmentId}' IS DISTINCT FROM assignment::text
       OR (m.parsed_payload ? 'serviceAssignmentId' AND
           m.parsed_payload->>'serviceAssignmentId' IS DISTINCT FROM assignment::text) THEN
     RAISE EXCEPTION 'ediel_scoped_capability_evidence_required';
    END IF;
   ELSIF m.parsed_payload#>>'{structuralSource,kind}'='z14'
      OR m.parsed_payload#>>'{structuralSource,assignmentId}' IS NOT NULL
      OR m.parsed_payload->>'serviceAssignmentId' IS NOT NULL THEN
    RAISE EXCEPTION 'ediel_scoped_capability_evidence_required';
   END IF;
  END;
 ELSE
$new$ || original || E'\n END IF;';
BEGIN
 IF length(definition)-length(replace(definition,original,'')) <> length(original)
    OR length(definition)-length(replace(definition,dates,'')) <> 3*length(dates)
    OR position('dgi_e73_binding_v1' IN definition)>0 THEN
  RAISE EXCEPTION 'Unexpected E73 readiness source scope';
 END IF;
 EXECUTE replace(replace(definition,dates,scoped_dates),original,replacement);
END $readiness$;
