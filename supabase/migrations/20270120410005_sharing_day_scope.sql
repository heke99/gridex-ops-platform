-- r4456: GD4, NY.61, NY.66. End dates include the last day of sharing.
-- Keep proof, activation and local withdrawal checks in the existing paths.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout='5s';

DO $migration$
DECLARE
 day_fn regprocedure:='gridex_production_settings.sharing_day_v1(uuid,uuid,date,jsonb)';
 attach_fn regprocedure:='gridex_production_settings.attach_sharing_v1(jsonb)';
 lines_fn regprocedure:='gridex_production_settings.sharing_lines_valid_v1(jsonb,jsonb)';
 body text:=pg_get_functiondef(day_fn);
 attached text:=pg_get_functiondef(attach_fn);
 lines text:=pg_get_functiondef(lines_fn);
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=day_fn)
      IS DISTINCT FROM 'ad4e72476080571da9d1f4bdf9ae53ef88fb8685c65456b5c2de9a42a1438e1c'
 OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=attach_fn)
      IS DISTINCT FROM '686b166736467d6b6604b4d33c9c1f807ed94570018b479a3a41765b87aa1d99'
 OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=lines_fn)
      IS DISTINCT FROM 'bf7f979b7c5580d3dc6e8dbe56510b22eeb19141ce63f230d1739f000c3a4942'
 THEN RAISE EXCEPTION 'production_sharing_day_source_changed'; END IF;

 -- Both the participant set and competing claims must respect the same end.
 body:=replace(body,$old$c.status<>'avvisad'$old$,$new$c.status<>'avvisad'
    AND (c.status<>'avslutad' OR c.sharing_end_date IS NULL OR c.sharing_end_date>=p_day)$new$);
 body:=replace(body,'c.status,c.confirmed_at','c.status,c.sharing_end_date,c.confirmed_at');
 body:=replace(body,$old$IF pair.status<>'bekraftad'$old$,$new$IF (pair.status='bekraftad'
    OR (pair.status='avslutad' AND pair.sharing_end_date>=p_day)) IS NOT TRUE$new$);

 -- External recipients have an explicitly reviewed registration, not a local
 -- meter or supply. Never infer one from a missing customer or contract.
 body:=replace(body,'SELECT * INTO STRICT recipient FROM',$new$IF NOT output.external_supplier THEN
  SELECT * INTO STRICT recipient FROM$new$);
 body:=replace(body,$old$claims:='[]'; own_fraction$old$,$new$END IF;
  claims:='[]'; own_fraction$new$);
 body:=replace(body,$old$IF review->>'reviewId' IS NULL$old$,$new$IF review->>'reviewId' IS NULL
    OR review->'external' IS DISTINCT FROM to_jsonb(output.external_supplier)$new$);
 body:=replace(body,'recipients:=array_append(recipients,recipient.id);',$new$IF output.external_supplier THEN
   allocations:=allocations||(jsonb_build_object('reviewId',reviews[1],'pointId',output.id,'external',true,
    'share',trim_scale(own_fraction)::text)
    ||CASE WHEN cardinality(reviews)>1 THEN jsonb_build_object('reviewIds',reviews) ELSE '{}'::jsonb END);
   CONTINUE;
  END IF;
  recipients:=array_append(recipients,recipient.id);$new$);
 body:=replace(body,$old$gridex_billing_source.bases_v1(p_company,ARRAY(SELECT id FROM vals ORDER BY id),true,true)$old$,
  $new$CASE WHEN cardinality(recipients)>0 THEN gridex_billing_source.bases_v1(p_company,ARRAY(SELECT id FROM vals ORDER BY id),true,true)
    ELSE '[]'::jsonb END$new$);
 body:=replace(body,'CASE WHEN n.measured IS NOT NULL',$new$CASE WHEN a->'external'='true'::jsonb THEN a
     WHEN n.measured IS NOT NULL$new$);
 EXECUTE body;

 -- A dated, completed case explains why its share disappeared. Unexplained
 -- changes to even one earlier registration must still go to review.
 attached:=replace(attached,$old$AND i#>>'{sharing,caseId}' IS NOT NULL$old$,
 $new$AND i#>>'{sharing,caseId}' IS NOT NULL
   AND EXISTS (
    SELECT FROM jsonb_array_elements_text(coalesce(i#>'{sharing,caseIds}',jsonb_build_array(i#>>'{sharing,caseId}'))) refs(case_id)
    WHERE NOT EXISTS (SELECT FROM public.energy_sharing_cases ended
     WHERE ended.company_id=s.company_id AND ended.id=refs.case_id::uuid AND ended.status='avslutad'
      AND ended.sharing_end_date<((i->>'start')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date)
   )$new$);
 EXECUTE attached;

 -- A reimbursement for unused energy requires consumption evidence.
 -- Otherwise the full declared share is deducted and unused kWh are unknown.
 lines:=replace(lines,'measured,i?''sharing'' has_sharing,',$new$measured,i?'sharing' has_sharing,
    EXISTS (SELECT FROM jsonb_array_elements(i#>'{sharing,outputs}') o WHERE o->'external'='true'::jsonb) has_external,$new$);
 lines:=replace(lines,'bool_or(has_sharing) has_sharing','bool_or(has_sharing) has_sharing,bool_or(has_external) has_external');
 lines:=replace(lines,'bool_or(has_sharing) included,','bool_or(has_sharing) included,bool_or(has_external) external_present,');
 lines:=replace(lines,'bool_and((NOT coalesce(unsupported,false))',$new$bool_and((NOT coalesce(unsupported,false))
     AND NOT (has_external AND pay_unused IS NOT DISTINCT FROM 'true'::jsonb)$new$);
 lines:=replace(lines,$old$AND unused IS NOT DISTINCT FROM (l->>'unusedSharedKwh')::numeric$old$,
  $new$AND CASE WHEN external_present THEN NOT l?'unusedSharedKwh'
     ELSE unused IS NOT DISTINCT FROM (l->>'unusedSharedKwh')::numeric END$new$);
 EXECUTE lines;
END $migration$;
COMMIT;
