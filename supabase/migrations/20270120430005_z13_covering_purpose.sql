-- r4456: NY.45. Scope only proven V origins. Missing or inconsistent
-- provenance keeps the existing blocker. VH uses its own unchanged path.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

-- A permission may later be linked to other assignments. Only the original
-- request owner can establish the purpose of that particular Z13.
CREATE FUNCTION public.gridex_z13_prior_purposes_v1(
  p_company_id uuid, p_customer_id uuid, p_environment text,
  p_receiver_ediel_id text, p_message_ids uuid[]
) RETURNS TABLE(message_id uuid,permission_id uuid,sharing boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT m.id,q.id,EXISTS(
    SELECT FROM public.energy_sharing_service_links l
    WHERE (l.company_id,l.assignment_id)=(o.company_id,o.assignment_id)
  )
  FROM public.ediel_messages m
  JOIN gridex_service_permission.origins o
    ON (o.company_id,o.message_id,o.message_code)=(m.company_id,m.id,'Z13')
  JOIN public.metering_permissions q
    ON (q.company_id,q.customer_id,q.id,q.outbound_z13_message_id)=(m.company_id,m.customer_id,o.permission_id,m.id)
  JOIN public.ediel_service_assignments a
    ON (a.company_id,a.customer_id,a.id,a.environment,a.mode)=(m.company_id,m.customer_id,o.assignment_id,m.environment,'V')
  WHERE (m.company_id,m.customer_id,m.environment,m.receiver_ediel_id)=(p_company_id,p_customer_id,p_environment,p_receiver_ediel_id)
    AND (m.direction,m.message_family,m.message_code)=('outbound','PRODAT','Z13')
    AND m.id=ANY(p_message_ids) AND p_environment IN ('test','production') AND nullif(btrim(p_receiver_ediel_id),'') IS NOT NULL
    AND (o.basis->>'companyId',o.basis->>'customerId',o.basis->>'permissionId',o.basis->>'assignmentId',
         o.basis->>'mode',o.basis->>'environment',o.basis->>'legalReceiverId')
        =(m.company_id::text,m.customer_id::text,q.id::text,a.id::text,'V',m.environment,m.receiver_ediel_id)
$$;
REVOKE ALL ON FUNCTION public.gridex_z13_prior_purposes_v1(uuid,uuid,text,text,uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_z13_prior_purposes_v1(uuid,uuid,text,text,uuid[]) TO service_role;

DO $migration$
DECLARE
  target regprocedure:='gridex_service_permission.z13_covering_v1(public.ediel_service_assignments,public.metering_permissions)'::regprocedure;
  anchor constant text:='      AND NOT gridex_service_permission.history_closed_locally_v1(a.company_id, q.id)';
  addition constant text:=$scope$
      AND (a.mode<>'V' OR NOT EXISTS (
        SELECT FROM public.ediel_messages original
        CROSS JOIN LATERAL public.gridex_z13_prior_purposes_v1(
          a.company_id,a.customer_id,a.environment,original.receiver_ediel_id,ARRAY[original.id]) prior
        WHERE original.company_id=a.company_id AND original.id=q.outbound_z13_message_id
          AND prior.permission_id=q.id AND prior.sharing<>EXISTS(
            SELECT FROM public.energy_sharing_service_links requested
            WHERE (requested.company_id,requested.assignment_id)=(a.company_id,a.id))
      ))$scope$;
  original text;
  revised text;
  properties jsonb;
BEGIN
  SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT original,properties FROM pg_proc p WHERE oid=target;
  IF encode(sha256(convert_to(original,'UTF8')),'hex')<>'939b8564369f93f9948e93d1cca1299d8c5d7c8ec2cd6348dff056015a0f6ab7'
     OR cardinality(string_to_array(original,anchor))<>2
  THEN RAISE EXCEPTION 'z13_covering_purpose_predecessor_changed'; END IF;
  revised:=replace(original,anchor,anchor||addition);
  EXECUTE replace(pg_get_functiondef(target),original,revised);
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=target AND p.prosrc=revised
      AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='bd9c9adcb52fec5f0d8452adf6ad10f265c06b49901b625a0328e32b0dcd4ec6'
      AND to_jsonb(p)-'prosrc'=properties)
  THEN RAISE EXCEPTION 'z13_covering_purpose_postimage_changed'; END IF;
END $migration$;
COMMIT;
