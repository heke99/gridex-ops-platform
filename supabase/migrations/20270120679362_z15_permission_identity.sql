-- ES-13, ES-24, AT-30, AT-31 (SIM-05). Z15 bär samma ärendereferens (RFF+LI) som ett EVENTUELLT Z18. När nätägaren själv
-- avslutar finns inget Z18 och referensen är ny. Tillståndets id (RFF+Z09) är då nyckeln, tillsammans med anläggningen och
-- den nätägare som lämnade tillståndet. Har vi sänt ett Z18 gäller dess referens fortfarande. Z15C prövas mot det Z15 som
-- annulleras av den befintliga regeln.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION gridex_received_sources.z15_permissions_v1(p_company_id uuid, p_environment text, p_sender text, p_own jsonb) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT array_agg(DISTINCT p.id ORDER BY p.id) FROM public.metering_permissions p
 JOIN public.metering_permission_sites s ON s.company_id=p.company_id AND s.metering_permission_id=p.id
 JOIN public.ediel_messages z ON z.company_id=p.company_id AND z.id=coalesce(p.source_z13_message_id,p.outbound_z13_message_id) AND z.environment=p_environment
 WHERE p.company_id=p_company_id AND p.grid_owner_ediel_id=p_sender AND nullif(p_own->>'li','') IS NOT NULL
  AND s.facility_id=nullif(p_own->>'point','') AND s.metadata->>'permissionId'=nullif(p_own->>'permissionId','')
  AND (p_own->>'reason'='Z24' OR NOT EXISTS(SELECT FROM public.ediel_messages t WHERE t.company_id=p.company_id AND t.id=p.outbound_z18_message_id
   AND t.environment=p_environment AND t.direction='outbound' AND t.message_code='Z18' AND gridex_received_sources.sent_source_is_current_v1(t) IS TRUE
   AND NOT EXISTS(SELECT FROM jsonb_array_elements(coalesce(gridex_received_sources.permission_partition_wire_v1(t.raw_payload)->'objects','[]'))o WHERE o->>'li'=p_own->>'li')))
$$;
REVOKE ALL ON FUNCTION gridex_received_sources.z15_permissions_v1(uuid,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

DO $m$
DECLARE change record;body text;grants aclitem[];settings text[];
BEGIN
 FOR change IN SELECT * FROM (VALUES
  (1,'public.ediel_apply_permission_source_v1(uuid,uuid,uuid,uuid)',
   'AND p.rff_li_reference=own->>''li'' AND nullif(own->>''li'','''') IS NOT NULL;
',
   'AND p.rff_li_reference=own->>''li'' AND nullif(own->>''li'','''') IS NOT NULL;
   IF ids IS NULL AND m.message_code=''Z15'' THEN ids:=gridex_received_sources.z15_permissions_v1(m.company_id,m.environment,wire->>''sender'',own);END IF;
'),
  (2,'gridex_received_sources.apply_permission_group_v1(uuid,uuid,uuid,uuid,jsonb,uuid,jsonb,boolean)',
   'AND EXISTS(SELECT FROM jsonb_array_elements(wire->''objects'') o WHERE nullif(o->>''li'','''') IS NOT NULL AND o->>''li''=mp.rff_li_reference)
',
   'AND (EXISTS(SELECT FROM jsonb_array_elements(wire->''objects'') o WHERE nullif(o->>''li'','''') IS NOT NULL AND o->>''li''=mp.rff_li_reference)
    OR (m.message_code=''Z15'' AND p_expected_permission_id IS NOT NULL AND NOT EXISTS(SELECT FROM jsonb_array_elements(wire->''objects'') o
     WHERE (mp.id=ANY(gridex_received_sources.z15_permissions_v1(m.company_id,m.environment,wire->>''sender'',o))) IS NOT TRUE)))
'),
  (3,'gridex_received_sources.apply_permission_group_v1(uuid,uuid,uuid,uuid,jsonb,uuid,jsonb,boolean)',
   'IF end_time IS NULL OR a->>''li'' IS DISTINCT FROM p.rff_li_reference OR',
   'IF end_time IS NULL OR (a->>''li'' IS DISTINCT FROM p.rff_li_reference AND (p.id=ANY(gridex_received_sources.z15_permissions_v1(m.company_id,m.environment,wire->>''sender'',a))) IS NOT TRUE) OR'),
  (4,'gridex_received_sources.review_permission_ending_v1(public.ediel_messages,uuid,integer)',
   'AND p.rff_li_reference=nullif(own->>''li'','''');
',
   'AND p.rff_li_reference=nullif(own->>''li'','''');
  IF ids IS NULL THEN ids := gridex_received_sources.z15_permissions_v1(m.company_id,m.environment,wire->>''sender'',own); END IF;
'),
  (5,'gridex_received_sources.permission_held_deviations_v1(public.ediel_messages,jsonb,text)',
   '  v_point := v_point OR v_request IS NOT NULL;
',
   '  v_point := v_point OR v_request IS NOT NULL;
  -- Ett Z15 med egen referens hör till ärendet när tillståndets id och anläggningen gör det.
  IF p_message.message_code = ''Z15'' AND NOT v_case AND gridex_received_sources.z15_permissions_v1(p_message.company_id, p_message.environment,
    gridex_received_sources.permission_partition_wire_v1(p_message.raw_payload) ->> ''sender'', p_own) IS NOT NULL THEN
    v_case := true; v_bound := true;
  END IF;
'),
  (6,'gridex_service_permission.unapplied_history_messages_v1(uuid,uuid,text)',
   'WHERE p.li ~ ''[^A-Za-z0-9 _./-]'' OR position(p.li IN m.raw_payload) > 0
',
   'WHERE p.li ~ ''[^A-Za-z0-9 _./-]'' OR position(p.li IN m.raw_payload) > 0
      OR p_code = ''Z15'' AND EXISTS (SELECT FROM public.metering_permission_sites s WHERE s.company_id = p_company_id AND s.metering_permission_id = p.id
        AND nullif(s.metadata ->> ''permissionId'', '''') IS NOT NULL
        AND (s.metadata ->> ''permissionId'' ~ ''[^A-Za-z0-9 _./-]'' OR position(s.metadata ->> ''permissionId'' IN m.raw_payload) > 0))
'),
  (7,'gridex_service_permission.unapplied_history_messages_v1(uuid,uuid,text)',
   '    WHERE o ->> ''li'' = p.li
',
   '    WHERE (o ->> ''li'' = p.li OR p_code = ''Z15'' AND EXISTS (SELECT FROM public.metering_permission_sites s WHERE s.company_id = p_company_id
        AND s.metering_permission_id = p.id AND s.facility_id = o ->> ''point'' AND s.metadata ->> ''permissionId'' = nullif(o ->> ''permissionId'', '''')))
')) v(n,own,old_text,new_text) ORDER BY n LOOP
  body:=pg_get_functiondef(change.own::regprocedure);
  SELECT proacl,proconfig INTO grants,settings FROM pg_proc WHERE oid=change.own::regprocedure;
  IF (length(body)-length(replace(body,change.old_text,'')))/length(change.old_text)<>1 THEN RAISE EXCEPTION 'z15_permission_identity_anchor:%',change.n;END IF;
  EXECUTE replace(body,change.old_text,change.new_text);
  IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=change.own::regprocedure AND p.proacl IS NOT DISTINCT FROM grants AND p.proconfig IS NOT DISTINCT FROM settings AND p.prosecdef) THEN RAISE EXCEPTION 'z15_permission_identity_rights:%',change.n;END IF;
 END LOOP;
END $m$;
COMMIT;
