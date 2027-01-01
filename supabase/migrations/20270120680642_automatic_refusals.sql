-- Del 24. Beslutstid styr dagens sammanfattning, även om leveransen sker senare.
BEGIN;
SET LOCAL lock_timeout='5s';

-- Behåll befintliga rättigheter och övriga kontroller. Avbryt om förlagan har ändrats.
DO $patch$
DECLARE
  target regprocedure := 'public.ediel_z04_without_candidate_v1(uuid,uuid,text,text,text)'::regprocedure;
  src text;
  definition text;
BEGIN
  SELECT prosrc,pg_get_functiondef(oid) INTO STRICT src,definition FROM pg_proc WHERE oid=target;
  IF encode(sha256(convert_to(src,'UTF8')),'hex') <> '2314a6a2de9144cd16fa388d577cdb6a87efb6f2d81615ae97c49de34e157ae5' THEN
    RAISE EXCEPTION 'Oväntad förlaga för %',target;
  END IF;
  EXECUTE replace(definition,src,replace(src,$old$    -- En egen kund utan både id-nummer och anläggnings-id går inte att utesluta. Då avgör en person.
    AND NOT EXISTS (SELECT FROM public.customers c WHERE c.company_id=p_company_id
      AND coalesce(nullif(btrim(c.personal_number),''),nullif(btrim(c.org_number),''),nullif(btrim(c.identity_number),''),nullif(btrim(c.organization_number),'')) IS NULL
      AND NOT EXISTS (SELECT FROM public.metering_points p WHERE p.company_id=c.company_id AND p.customer_id=c.id
        AND coalesce(nullif(btrim(p.ediel_metering_point_id),''),nullif(btrim(p.metering_point_id),''),nullif(btrim(p.meter_point_id),''),nullif(btrim(p.site_facility_id),'')) IS NOT NULL)
      AND NOT EXISTS (SELECT FROM public.customer_sites s WHERE s.company_id=c.company_id AND s.customer_id=c.id AND nullif(btrim(s.facility_id),'') IS NOT NULL))$old$,$new$    -- En kund kan ha flera anläggningar. Ett annat anläggnings-id räcker inte för att utesluta kunden.
    AND NOT EXISTS (SELECT FROM public.customers c WHERE c.company_id=p_company_id
      AND coalesce(nullif(btrim(c.personal_number),''),nullif(btrim(c.org_number),''),nullif(btrim(c.identity_number),''),nullif(btrim(c.organization_number),'')) IS NULL)$new$));
END
$patch$;

-- Bara svarsvyn anropar denna funktion. Lämna aldrig ut identitetsnummer eller importunderlag.
CREATE FUNCTION gridex_ediel_answers.customer_gaps_v1(p_company uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
  WITH access AS (
    SELECT public.gridex_user_is_platform_admin() OR public.gridex_actor_has_company_permission(auth.uid(),p_company,'customers.read') AS allowed
  ), missing AS MATERIALIZED (
    SELECT c.id FROM public.customers c WHERE c.company_id=p_company AND coalesce(nullif(btrim(c.personal_number),''),nullif(btrim(c.org_number),''),nullif(btrim(c.identity_number),''),nullif(btrim(c.organization_number),'')) IS NULL
  ), pending AS MATERIALIZED (
    -- En stor inläsning får inte göra svarssidan långsam. De 50 äldsta räcker, fler visas när de är klara.
    SELECT r.id,r.created_at,(
      SELECT (array_agg(c.id))[1] FROM public.customers c
      WHERE c.company_id=p_company AND c.customer_number=nullif(btrim(r.customer_number),'')
      HAVING count(*)=1
    ) AS candidate FROM (
      SELECT q.id,q.created_at,q.customer_number FROM public.tenant_customer_sync_requests q
      WHERE q.company_id=p_company AND q.status='pending_review' AND q.matched_customer_id IS NULL
      ORDER BY q.created_at,q.id LIMIT 50
    ) r
  ), hidden AS MATERIALIZED (
    SELECT gridex_protected_customers.hidden_links_from_caller_v1(true) AS id
  )
  SELECT jsonb_build_object(
    'missing',EXISTS(SELECT FROM missing),'pending',EXISTS(SELECT FROM pending),
    'customerIds',coalesce((SELECT jsonb_agg(x.id ORDER BY x.id) FROM (SELECT id FROM missing
      WHERE access.allowed AND id NOT IN (SELECT id FROM hidden) ORDER BY id LIMIT 50) x),'[]'),
    'imports',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'at',created_at,
      'candidate',CASE WHEN candidate NOT IN (SELECT id FROM hidden) THEN candidate END) ORDER BY created_at,id)
      FROM pending WHERE access.allowed),'[]'))
  FROM access WHERE EXISTS(SELECT FROM missing) OR EXISTS(SELECT FROM pending)
$$;
REVOKE ALL ON FUNCTION gridex_ediel_answers.customer_gaps_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Behåll befintliga rättigheter och övriga kontroller. Avbryt om förlagan har ändrats.
DO $patch$
DECLARE
  target regprocedure := 'public.gridex_ediel_answer_view_v1(uuid)'::regprocedure;
  src text;
  definition text;
BEGIN
  SELECT prosrc,pg_get_functiondef(oid) INTO STRICT src,definition FROM pg_proc WHERE oid=target;
  IF encode(sha256(convert_to(src,'UTF8')),'hex') <> '94ebe11ebae91b3e38effc2eef08d2103eb51f9e76e9df868b69220c12b0b3e7' THEN
    RAISE EXCEPTION 'Oväntad förlaga för %',target;
  END IF;
  EXECUTE replace(definition,src,replace(src,$old$'openLines',o.lines,$old$,$new$'openLines',o.lines,
  'customerGaps',case when m.message_code='Z04' and jsonb_array_length(o.lines)=1 and t.status not in ('done','cancelled')
    and not exists(select from public.ediel_answer_choices x where x.company_id=t.company_id and x.message_id=m.id)
    then gridex_ediel_answers.customer_gaps_v1(t.company_id) end,$new$));
END
$patch$;

-- Samma bolag, miljö och svars-id genom hela kedjan. Inget råinnehåll i ärendelistan.
-- Bolagsrätt och skyddade kunder prövas en gång för hela urvalet. En prövning per svar gjorde arkivet för långsamt.
CREATE FUNCTION gridex_case_overview.automatic_refusal_v1(p_company uuid,p_ack uuid,p_from timestamptz DEFAULT NULL,p_to timestamptz DEFAULT NULL)
RETURNS TABLE(id uuid,reason text,owner_id uuid,sent boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog AS $$
  WITH answers AS MATERIALIZED (
    SELECT a.id,a.company_id,a.environment,a.related_message_id,a.source_operation_id,a.grid_owner_id,a.raw_payload
    FROM public.ediel_messages a
    WHERE (p_company IS NULL OR a.company_id=p_company) AND (p_ack IS NULL OR a.id=p_ack) AND a.direction='outbound' AND a.message_family='APERAK'
      AND a.ack_outcome='negative' AND a.environment='production' AND a.status NOT IN ('cancelled','failed')
      AND (p_from IS NULL OR a.created_at>=p_from) AND (p_to IS NULL OR a.created_at<p_to)
  ), readable AS MATERIALIZED (
    SELECT c.company_id FROM (SELECT DISTINCT company_id FROM answers) c WHERE public.gridex_can_read_company(c.company_id)
  ), hidden AS MATERIALIZED (
    SELECT h.id FROM gridex_protected_customers.hidden_messages_from_caller_v1(true) h(id)
  )
  SELECT a.id,CASE
    WHEN m.message_code='Z04' AND EXISTS (
      SELECT FROM public.ediel_message_events e WHERE e.ediel_message_id=m.id AND e.company_id=m.company_id
        AND e.event_type='validated' AND nullif(e.payload->>'erc','') IS NOT NULL AND e.payload->>'ftx'='105' AND e.payload->'createdAckMessageIds' ? a.id::text
    ) THEN 'Anläggningen är okänd för bolaget'
    WHEN starts_with(a.source_operation_id,'ediel_duplicate103:')
      OR field.code='103' THEN 'Meddelandet har redan tagits emot'
    WHEN field.code='105' THEN 'Anläggningen är okänd för bolaget'
    WHEN field.code='224' THEN 'Det nya mätarnumret saknas eller är felaktigt'
    WHEN field.code='226' THEN 'Ärendereferensen saknas eller stämmer inte'
    WHEN field.code='227' THEN 'Kundens id-nummer saknas eller är felaktigt'
    WHEN field.code='233' THEN 'Anläggningens id saknas eller är felaktigt'
    ELSE 'Uppgifterna i nätägarens meddelande kunde inte godtas' END,
    coalesce(m.grid_owner_id,m.resolved_grid_owner_id,a.grid_owner_id),q.status='sent'
  FROM answers a JOIN readable ON readable.company_id=a.company_id
  JOIN public.ediel_messages m ON m.company_id=a.company_id AND m.id=a.related_message_id AND m.environment=a.environment
  -- Visa det utpekade fältet i det befintliga svaret. Gör ingen ny prövning av felkoden.
  CROSS JOIN LATERAL (
    SELECT substring(a.raw_payload FROM '(?:^|''[[:space:]]*)FTX[+]AAO[+][+]([0-9]{3})::260(?:[+]|''|$)') AS code
  ) field
  CROSS JOIN LATERAL (
    SELECT b.status FROM public.ediel_outbox b WHERE b.company_id=a.company_id AND b.ediel_message_id=a.id
      AND b.environment=a.environment ORDER BY b.created_at DESC,b.generation DESC LIMIT 1
  ) q
  WHERE public.gridex_is_current_session_allowed()
    AND NOT EXISTS (SELECT FROM hidden h WHERE h.id=m.id) AND NOT EXISTS (SELECT FROM hidden h WHERE h.id=a.id)
    AND m.direction='inbound' AND m.message_family='PRODAT' AND q.status IN ('prepared','queued','sending','sent')
    -- Ett dubblettsvar gäller en ny mottagning även om originalet besvarades för hand.
    AND (starts_with(a.source_operation_id,'ediel_duplicate103:') OR
      (starts_with(a.source_operation_id,'ediel_ack:'||m.id::text||':APERAK:')
       AND NOT EXISTS (SELECT FROM public.ediel_answer_choices x WHERE x.company_id=m.company_id AND x.message_id=m.id)))
$$;
REVOKE ALL ON FUNCTION gridex_case_overview.automatic_refusal_v1(uuid,uuid,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION gridex_case_overview.automatic_refusal_v1(uuid,uuid,timestamptz,timestamptz) TO authenticated;

-- Behåll befintliga rättigheter och övriga kontroller. Avbryt om förlagan har ändrats.
DO $patch$
DECLARE
  target regprocedure := 'public.gridex_case_overview_v1(uuid,uuid,text[],jsonb,jsonb,integer,integer)'::regprocedure;
  src text;
  definition text;
BEGIN
  SELECT prosrc,pg_get_functiondef(oid) INTO STRICT src,definition FROM pg_proc WHERE oid=target;
  IF encode(sha256(convert_to(src,'UTF8')),'hex') <> '0284909f99836472278b45769ee4b43bbb4cd58ab992dcade071e97e0437a790' THEN
    RAISE EXCEPTION 'Oväntad förlaga för %',target;
  END IF;
  EXECUTE replace(definition,src,replace(src,$old$  ), stuck AS ($old$,$new$    UNION ALL
    SELECT 'automatiskt_nej',a.id,a.company_id,m.customer_id,m.site_id,f.owner_id,NULL,
      CASE WHEN f.sent THEN 'sent' ELSE 'queued' END,NULL,f.reason,'done','normal','automatiskt_nej',
      a.created_at,a.created_at,a.created_at,NULL,NULL,NULL
    FROM gridex_case_overview.automatic_refusal_v1(p_company_id,NULL,v_from::timestamp AT TIME ZONE 'Europe/Stockholm',
      (v_to+1)::timestamp AT TIME ZONE 'Europe/Stockholm') f
    JOIN public.ediel_messages a ON a.id=f.id JOIN public.ediel_messages m ON m.id=a.related_message_id AND m.company_id=a.company_id
    WHERE 'automatiskt_nej'=ANY(p_sources) AND v_part IS DISTINCT FROM 'oppna'
      AND (p_company_id IS NULL OR a.company_id=p_company_id) AND (p_customer_id IS NULL OR m.customer_id=p_customer_id)
  ), stuck AS ($new$));
END
$patch$;

COMMIT;
