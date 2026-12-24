-- 1.16f. Kvittensrutter i produktion. Ett svar (CONTRL, APERAK, UTILTS-ERR) väljer en rutt av typen ediel_ack där mottagare,
-- avsändare, adress och referens stämmer. Inget skapade sådana rutter, så ett bolag i drift kunde inte svara sina motparter.
--
-- * T-15, TR.07: svaret går till den ursprungliga avsändarens registrerade adress, den för PRODAT eller den för UTILTS.
--   Adressen kommer ur det verifierade registret och ändras aldrig här. En rutt per bolag, motpart och adress.
-- * TR.11, TR.10: kvittenser sänds med TLS och utan S/MIME.
-- * TR.09, T-13: UTILTS och dess svar har ingen subadress. PRODAT kan ha en registrerad.
-- * TR.08, WD-03, NY.54: svaret sänds från det id i UNB som originalet kom till. Det är bolagets eget eller dess ombuds.
-- * Svaret upprepar originalets referens. Rutten har därför ingen egen, utan är märkt med vilken familj den svarar på.
-- Migreringen skapar, öppnar och ändrar ingen rutt. Rutter som redan finns väljs exakt som förut.
SET lock_timeout='5s';

-- Vilken av motpartens två adresser svaret ska till. Oklart original ger NULL, och då väljs ingen av de nya rutterna.
CREATE FUNCTION gridex_ediel_technical_ack.reply_family_v1(p_message_family text, p_application text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 SELECT CASE WHEN p_message_family='PRODAT' THEN 'PRODAT' WHEN p_message_family IN ('UTILTS','UTILTS_ERR') THEN 'UTILTS'
  WHEN p_message_family IS DISTINCT FROM 'APERAK' THEN NULL
  WHEN p_application~'^23-[A-Z]{2,3}-PRODAT$' THEN 'PRODAT' WHEN p_application~'^23-[A-Z]{2,3}-(E30|E31|E66|S0[1-5]|S07|UTILTS)(-[ST])?$' THEN 'UTILTS' END
$$;
REVOKE ALL ON FUNCTION gridex_ediel_technical_ack.reply_family_v1(text,text) FROM PUBLIC, anon, authenticated, service_role;

-- Pekar rutten fortfarande på en verifierad rad i registret med exakt samma mottagare, subadress och adress?
CREATE FUNCTION gridex_ediel_technical_ack.reply_route_current_v1(p public.ediel_route_profiles, p_address text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT EXISTS(SELECT FROM public.platform_actor_routes x WHERE x.id::text=p.metadata->>'platform_actor_route_id' AND x.environment='production' AND x.registry_market='EL' AND x.is_verified AND x.auto_send_allowed AND x.status='active'
  AND (x.valid_from IS NULL OR x.valid_from<=current_date) AND (x.valid_to IS NULL OR x.valid_to>=current_date) AND lower(x.communication_type)='smtp'
  AND x.message_family=p.metadata->>'replyFamily' AND x.interchange_party_id=p.receiver_ediel_id AND x.communication_address=p_address
  AND nullif(btrim(x.subaddress),'') IS NOT DISTINCT FROM nullif(btrim(p.receiver_subaddress),''))
$$;
REVOKE ALL ON FUNCTION gridex_ediel_technical_ack.reply_route_current_v1(public.ediel_route_profiles,text) FROM PUBLIC, anon, authenticated, service_role;

-- Villkoret för referensen. En vanlig rutt kräver exakt originalets, som förut.
CREATE FUNCTION gridex_ediel_technical_ack.reply_reference_matches_v1(p public.ediel_route_profiles, p_address text, p_application text, p_source_family text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT CASE WHEN p.message_family IS DISTINCT FROM 'EDIEL_ACK' THEN p.application_reference IS NOT DISTINCT FROM p_application
  ELSE coalesce(p.environment='production' AND p.application_reference IS NULL AND p.business_code IS NULL AND p.encryption_mode='none' AND p.transport_security_mode='unencrypted' AND p.tls_required
   AND p.metadata->>'replyFamily'=gridex_ediel_technical_ack.reply_family_v1(p_source_family,p_application)
   AND gridex_ediel_technical_ack.reply_route_current_v1(p,p_address),false) END
$$;
REVOKE ALL ON FUNCTION gridex_ediel_technical_ack.reply_reference_matches_v1(public.ediel_route_profiles,text,text,text) FROM PUBLIC, anon, authenticated, service_role;

DO $migration$
DECLARE target regprocedure; definition text; item record; edit record;
BEGIN
 FOR item IN SELECT * FROM (VALUES
  ('gridex_ediel_technical_ack.select_configured_reply_route_v2(uuid,jsonb,text,text,text,integer)','82b1477014b1a01c476f132f44765d611b15bf616c0ea1f0dec304c9857616d2'),
  ('gridex_ediel_ack_replay.create_v1(uuid,text,uuid,text,uuid,text,text,text,text,jsonb,jsonb)','4936043c5a955aca95c2b748a14aca04c24e0e2673c5a1212f15a6dcb06b1b51'),
  ('gridex_ediel_ack_replay.create_scope_v2(uuid,text,uuid,text,uuid,text,text,text,text,jsonb,jsonb)','7d8a69eca294252fb3245ce789a1df31bbf651434d1ea56d5ab99b88db76d854'),
  ('gridex_ediel_duplicate_responses.create_v1(uuid,uuid,uuid,uuid,jsonb,jsonb)','924acfd9ff0a8a384a65525e2b80f38b54c75336102236e9b4496984d824ac9a')) v(signature,fingerprint) LOOP
  target:=item.signature::regprocedure;
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target) IS DISTINCT FROM item.fingerprint
  THEN RAISE EXCEPTION 'ediel_reply_route_prerequisite_changed' USING ERRCODE='55000',DETAIL=item.signature; END IF;
  definition:=pg_get_functiondef(target);
  FOR edit IN SELECT * FROM (VALUES
   (true,$t$(p.message_family IS NULL OR p.message_family=reply_family)$t$,$t$(p.message_family IS NULL OR p.message_family=reply_family OR p.message_family='EDIEL_ACK')$t$),
   (true,$t$p.application_reference IS NOT DISTINCT FROM u->>'applicationReference'$t$,$t$gridex_ediel_technical_ack.reply_reference_matches_v1(p,r.target_email,u->>'applicationReference',original.message_family)$t$),
   (true,$t$'route_profile_notes',profile.notes);$t$,$t$'route_profile_notes',profile.notes);
 IF profile.message_family='EDIEL_ACK' THEN runtime:=runtime||'{"message_family":null}'::jsonb;END IF;$t$),
   (false,$t$p.application_reference IS NOT DISTINCT FROM m.application_reference$t$,$t$gridex_ediel_technical_ack.reply_reference_matches_v1(p,r.target_email,m.application_reference,s.message_family)
    AND (p.message_family IS DISTINCT FROM 'EDIEL_ACK' OR m.application_reference IS NOT DISTINCT FROM s.application_reference)$t$)) v(selector,before,after)
   WHERE v.selector=(item.signature LIKE '%.select_configured_reply_route_v2(%') LOOP
   IF (length(definition)-length(replace(definition,edit.before,'')))/length(edit.before)<>1 THEN RAISE EXCEPTION 'ediel_reply_route_prerequisite_changed' USING ERRCODE='55000',DETAIL=item.signature; END IF;
   definition:=replace(definition,edit.before,edit.after);
  END LOOP;
  EXECUTE definition;
 END LOOP;
END $migration$;

-- Bolagets id i UNB för en familj: det egna, eller ombudets när bolaget har ett ombud. Kräver ett godkänt aktörstest för familjen.
-- I ett bolag i drift måste avsändaren redan finnas bland bolagets egna uppgifter. Annars är den en egen ändring som skulle spärra
-- bolaget, och rutterna ska i stället skapas före nästa godkännande.
CREATE FUNCTION gridex_ediel_technical_ack.reply_sender_v1(p_company_id uuid, p_family text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE role text; identity jsonb; ids text[]:=ARRAY[]::text[]; approved boolean:=false; unclear boolean:=false;
BEGIN
 IF NOT EXISTS(SELECT FROM public.companies c WHERE c.id=p_company_id AND c.is_active) THEN RETURN '{"problem":"company_not_active"}'; END IF;
 FOREACH role IN ARRAY ARRAY['supplier','esco'] LOOP
  IF gridex_ediel_readiness.new_business_status_v1(p_company_id,role,p_family)->>'status' IS DISTINCT FROM 'approved' THEN CONTINUE; END IF;
  approved:=true;identity:=gridex_ediel_readiness.current_portal_identity_v1(p_company_id,role,p_family);
  IF identity->>'legalEdielId' IS NULL OR NOT identity ? 'transportAgentEdielId' OR jsonb_typeof(identity->'unbEdielIds') IS DISTINCT FROM 'array' THEN unclear:=true;
  ELSE ids:=ids||ARRAY(SELECT jsonb_array_elements_text(identity->'unbEdielIds')); END IF;
 END LOOP;
 IF NOT approved THEN RETURN '{"problem":"actor_test_not_approved"}'; END IF;
 -- UTILTS har aldrig någon subadress (TR.09).
 IF p_family='UTILTS' THEN SELECT array_agg(split_part(x,':',1)) INTO ids FROM unnest(ids) x; END IF;
 IF unclear OR (SELECT count(DISTINCT x) FROM unnest(ids) x)<>1 THEN RETURN '{"problem":"sender_identity_unresolved"}'; END IF;
 IF EXISTS(SELECT FROM public.ediel_production_state s WHERE s.company_id=p_company_id AND s.state='live')
  AND NOT EXISTS(SELECT FROM public.ediel_actor_settings a WHERE a.company_id=p_company_id AND a.environment='production' AND a.is_active AND a.ediel_id=split_part(ids[1],':',1))
  AND NOT EXISTS(SELECT FROM public.ediel_route_profiles p WHERE p.company_id=p_company_id AND p.environment='production' AND p.is_enabled AND p.is_active IS NOT FALSE AND p.sender_ediel_id=split_part(ids[1],':',1))
 THEN RETURN '{"problem":"sender_change_requires_new_approval"}'; END IF;
 RETURN jsonb_build_object('sender',split_part(ids[1],':',1),'subaddress',nullif(split_part(ids[1],':',2),''));
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_technical_ack.reply_sender_v1(uuid,text) FROM PUBLIC, anon, authenticated, service_role;

-- Motparterna som bolaget har affärsrutter till, med registrets adress för varje familj och bolagets kvittensrutt dit.
-- Flera adresser för samma mottagare går inte att välja mellan. De räknas som oklara och får ingen rutt, liksom en adress dit
-- registret inte tillåter automatisk sändning.
CREATE FUNCTION gridex_ediel_technical_ack.reply_route_targets_v1(p_company_id uuid) RETURNS TABLE(reply_family text, receiver text, subaddress text, address text, registry_route_id uuid, receiver_name text, profile_id uuid, state text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 WITH business AS (
  SELECT DISTINCT x.actor_id FROM public.ediel_route_profiles p JOIN public.platform_actor_routes x ON x.id::text=p.metadata->>'platform_actor_route_id'
  WHERE p.company_id=p_company_id AND p.environment='production' AND p.is_active IS NOT FALSE AND p.message_family IN ('PRODAT','UTILTS')
 ), registry AS (
  SELECT x.message_family AS family,x.interchange_party_id AS party,nullif(btrim(x.subaddress),'') AS sub,x.communication_address AS address,x.id,a.name,x.auto_send_allowed AS allowed
  FROM business b JOIN public.platform_actor_routes x ON x.actor_id=b.actor_id JOIN public.platform_market_actors a ON a.id=x.actor_id AND a.status='active'
  WHERE x.environment='production' AND x.registry_market='EL' AND x.is_verified AND x.status='active' AND x.message_family IN ('PRODAT','UTILTS') AND lower(x.communication_type)='smtp'
   AND (x.valid_from IS NULL OR x.valid_from<=current_date) AND (x.valid_to IS NULL OR x.valid_to>=current_date)
   AND nullif(btrim(x.interchange_party_id),'') IS NOT NULL AND nullif(btrim(x.communication_address),'') IS NOT NULL
 ), own AS (
  SELECT p.id,p.metadata->>'platform_actor_route_id' AS registry_id,p.metadata->>'replyFamily' AS family,p.receiver_ediel_id AS party,nullif(btrim(p.receiver_subaddress),'') AS sub,
   p.is_enabled AND r.is_active AS open,gridex_ediel_technical_ack.reply_route_current_v1(p,r.target_email) AS current
  FROM public.ediel_route_profiles p JOIN public.communication_routes r ON r.id=p.communication_route_id AND r.company_id=p_company_id
  WHERE p.company_id=p_company_id AND p.environment='production' AND p.message_family='EDIEL_ACK'
 ), target AS (
  SELECT g.family,g.party,g.sub,min(g.address) AS address,count(DISTINCT lower(btrim(g.address)))>1 OR NOT bool_and(g.allowed) OR (g.family='UTILTS' AND g.sub IS NOT NULL) AS unclear,
   coalesce(min(g.id::text) FILTER (WHERE EXISTS(SELECT FROM own o WHERE o.registry_id=g.id::text)),min(g.id::text)) AS registry_id,min(g.name) AS name
  FROM registry g GROUP BY g.family,g.party,g.sub
 )
 SELECT t.family,t.party,t.sub,t.address,t.registry_id::uuid,t.name,o.id,
  CASE WHEN t.unclear THEN 'unclear' WHEN o.id IS NULL THEN 'missing' WHEN NOT o.current THEN 'outdated' WHEN o.open THEN 'open' ELSE 'closed' END
 FROM target t LEFT JOIN own o ON o.registry_id=t.registry_id
$$;
REVOKE ALL ON FUNCTION gridex_ediel_technical_ack.reply_route_targets_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Skapar bolagets saknade kvittensrutter, avstängda. En rutt vars registeradress har ändrats stängs och får registrets nya.
CREATE FUNCTION public.ediel_prepare_reply_routes_v1(p_actor_user_id uuid, p_company_id uuid, p_smtp_from text, p_smtp_host text, p_smtp_port integer, p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE senders jsonb; sender jsonb; t record; route uuid; made integer:=0; left_over integer;
BEGIN
 IF NOT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id),false) THEN RAISE EXCEPTION 'ediel_reply_routes_forbidden' USING ERRCODE='42501'; END IF;
 IF p_smtp_from IS NULL OR p_smtp_from!~'^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' OR nullif(p_smtp_host,'') IS NULL OR (p_smtp_port BETWEEN 1 AND 65535) IS NOT TRUE THEN RAISE EXCEPTION 'ediel_technical_ack_smtp_account_unqualified' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ediel_reply_routes:'||p_company_id::text,0));
 senders:=jsonb_build_object('PRODAT',gridex_ediel_technical_ack.reply_sender_v1(p_company_id,'PRODAT'),'UTILTS',gridex_ediel_technical_ack.reply_sender_v1(p_company_id,'UTILTS'));
 -- En samlad bild av bolagets uppgifter efteråt i stället för en per rad.
 PERFORM set_config('gridex.skip_ediel_snapshot_trigger','on',true);
 FOR t IN SELECT x.* FROM gridex_ediel_technical_ack.reply_route_targets_v1(p_company_id) x WHERE x.state IN ('missing','outdated') AND NOT senders->x.reply_family ? 'problem'
   ORDER BY x.reply_family,x.receiver,x.subaddress LIMIT greatest(p_limit,0) LOOP
  sender:=senders->t.reply_family;
  IF t.state='outdated' THEN
   UPDATE public.ediel_route_profiles SET is_enabled=false,is_production_ready=false,production_mode='disabled',receiver_ediel_id=t.receiver,receiver_subaddress=t.subaddress,receiver_sub_address=t.subaddress,receiver_email=t.address,
    updated_at=clock_timestamp(),updated_by=p_actor_user_id WHERE id=t.profile_id AND company_id=p_company_id RETURNING communication_route_id INTO route;
   UPDATE public.communication_routes SET is_active=false,target_email=t.address,counterparty_ediel_id=t.receiver,updated_at=clock_timestamp(),updated_by=p_actor_user_id WHERE id=route AND company_id=p_company_id;
  ELSE
   INSERT INTO public.communication_routes(company_id,route_name,is_active,route_scope,route_type,target_system,target_email,environment_type,counterparty_ediel_id,auth_config,created_by,updated_by)
    VALUES(p_company_id,concat_ws(' ','Kvittens',t.reply_family,t.receiver,t.subaddress),false,'ediel_ack','ediel_partner','production_ediel',t.address,'production',t.receiver,
     jsonb_build_object('platform_actor_route_id',t.registry_route_id,'replyFamily',t.reply_family),p_actor_user_id,p_actor_user_id) RETURNING id INTO route;
   INSERT INTO public.ediel_route_profiles(company_id,communication_route_id,route_name,environment,environment_type,is_production_route,is_test_route,is_active,is_enabled,is_production_ready,production_mode,direction,message_standard,payload_format,
     message_family,application_reference,sender_ediel_id,sender_subaddress,sender_sub_address,receiver_ediel_id,receiver_subaddress,receiver_sub_address,receiver_name,receiver_email,
     mailbox,smtp_host,smtp_port,transport_type,encryption_mode,transport_security_mode,tls_required,default_test_flag,ack_mode,metadata,created_by,updated_by)
    VALUES(p_company_id,route,concat_ws(' ','Kvittens',t.reply_family,t.receiver,t.subaddress),'production','production',true,false,true,false,false,'disabled','outbound','edifact','edifact',
     'EDIEL_ACK',NULL,sender->>'sender',sender->>'subaddress',sender->>'subaddress',t.receiver,t.subaddress,t.subaddress,t.receiver_name,t.address,
     p_smtp_from,p_smtp_host,p_smtp_port,'smtp','none','unencrypted',true,0,'none',jsonb_build_object('platform_actor_route_id',t.registry_route_id,'replyFamily',t.reply_family,'materialized_from','ediel_reply_routes'),p_actor_user_id,p_actor_user_id);
  END IF;
  made:=made+1;
 END LOOP;
 PERFORM set_config('gridex.skip_ediel_snapshot_trigger','off',true);
 IF made>0 THEN PERFORM public.canonical_capture_ediel_configuration_snapshot_v1_unchecked(p_company_id,p_actor_user_id,'ediel_route_profiles_changed'); END IF;
 SELECT count(*) FILTER (WHERE x.state IN ('missing','outdated') AND NOT senders->x.reply_family ? 'problem') INTO left_over FROM gridex_ediel_technical_ack.reply_route_targets_v1(p_company_id) x;
 RETURN jsonb_build_object('prepared',made,'remaining',left_over);
END $$;
REVOKE ALL ON FUNCTION public.ediel_prepare_reply_routes_v1(uuid,uuid,text,text,integer,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_prepare_reply_routes_v1(uuid,uuid,text,text,integer,integer) TO service_role;

-- Prövar en avstängd kvittensrutt och öppnar den om allt stämmer. Annars sparas skälen och rutten förblir stängd.
CREATE FUNCTION public.ediel_release_reply_route_v1(p_actor_user_id uuid, p_company_id uuid, p_route_profile_id uuid, p_route_version integer, p_smtp_from text, p_smtp_host text, p_smtp_port integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE p public.ediel_route_profiles%rowtype; r public.communication_routes%rowtype; source jsonb; wire jsonb; registry_text text; family text; own jsonb; blockers text[]:=ARRAY[]::text[]; changed boolean;
BEGIN
 IF NOT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id),false) THEN RAISE EXCEPTION 'ediel_reply_routes_forbidden' USING ERRCODE='42501'; END IF;
 -- Registrets lås tas före radens, i samma ordning som vid sändning.
 SELECT x.metadata->>'platform_actor_route_id' INTO registry_text FROM public.ediel_route_profiles x WHERE x.id=p_route_profile_id AND x.company_id=p_company_id;
 IF registry_text ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN
  BEGIN source:=gridex_registry_import.require_el_route_v1(registry_text::uuid);
  EXCEPTION WHEN raise_exception THEN source:=NULL; END;
 END IF;
 wire:=source->'wire';
 PERFORM pg_advisory_xact_lock(hashtextextended('ediel_reply_routes:'||p_company_id::text,0));
 SELECT * INTO p FROM public.ediel_route_profiles x WHERE x.id=p_route_profile_id AND x.company_id=p_company_id FOR UPDATE;
 IF p.id IS NULL OR p.environment IS DISTINCT FROM 'production' OR p.message_family IS DISTINCT FROM 'EDIEL_ACK' OR p.is_enabled THEN RAISE EXCEPTION 'ediel_reply_route_not_closed' USING ERRCODE='22023'; END IF;
 IF p.route_version IS DISTINCT FROM p_route_version OR p.metadata->>'platform_actor_route_id' IS DISTINCT FROM registry_text THEN RETURN jsonb_build_object('status','changed','blockers','[]'::jsonb); END IF;
 SELECT * INTO r FROM public.communication_routes x WHERE x.id=p.communication_route_id AND x.company_id=p_company_id FOR UPDATE;
 family:=p.metadata->>'replyFamily';

 own:=CASE WHEN family IN ('PRODAT','UTILTS') THEN gridex_ediel_technical_ack.reply_sender_v1(p_company_id,family) ELSE '{"problem":"route_settings_wrong"}' END;
 IF own ? 'problem' THEN blockers:=blockers||(own->>'problem');
 ELSE
  changed:=p.sender_ediel_id IS DISTINCT FROM own->>'sender' OR coalesce(p.sender_subaddress,'')<>coalesce(own->>'subaddress','') OR coalesce(p.sender_sub_address,'')<>coalesce(own->>'subaddress','')
   OR p.mailbox IS DISTINCT FROM p_smtp_from OR p.smtp_host IS DISTINCT FROM p_smtp_host OR p.smtp_port IS DISTINCT FROM p_smtp_port;
  -- I ett bolag i drift är det bolagets egna uppgifter som har ändrats. De godkänns för sig.
  IF changed AND EXISTS(SELECT FROM public.ediel_production_state s WHERE s.company_id=p_company_id AND s.state='live') THEN blockers:=blockers||'sender_change_requires_new_approval'::text; END IF;
 END IF;
 IF p_smtp_from IS NULL OR nullif(p_smtp_host,'') IS NULL OR p_smtp_port IS NULL THEN blockers:=blockers||'mailbox_unresolved'::text; END IF;

 IF wire IS NULL OR NOT gridex_ediel_technical_ack.reply_route_current_v1(p,r.target_email) THEN blockers:=blockers||'registry_route_not_verified'::text;
 ELSIF wire->>'environment' IS DISTINCT FROM 'production' OR wire->>'family' IS DISTINCT FROM family OR wire->>'interchangePartyId' IS DISTINCT FROM p.receiver_ediel_id OR wire->>'address' IS DISTINCT FROM r.target_email
  OR EXISTS(SELECT FROM unnest(ARRAY[p.smtp_to,p.receiver_email]) x(address) WHERE nullif(btrim(x.address),'') IS NOT NULL AND x.address<>r.target_email) THEN blockers:=blockers||'receiver_address_mismatch'::text; END IF;
 IF coalesce(p.receiver_sub_address,'')<>coalesce(p.receiver_subaddress,'') OR coalesce(nullif(p.receiver_message_subaddress,''),p.receiver_subaddress,'')<>coalesce(p.receiver_subaddress,'')
  OR (family='UTILTS' AND nullif(btrim(p.receiver_subaddress),'') IS NOT NULL) THEN blockers:=blockers||'receiver_subaddress_wrong'::text; END IF;
 IF EXISTS(SELECT FROM gridex_ediel_technical_ack.reply_route_targets_v1(p_company_id) t WHERE t.state='unclear' AND t.reply_family=family AND t.receiver=p.receiver_ediel_id AND t.subaddress IS NOT DISTINCT FROM nullif(btrim(p.receiver_subaddress),''))
  THEN blockers:=blockers||'registry_address_unclear'::text; END IF;

 IF r.id IS NULL OR r.route_scope IS DISTINCT FROM 'ediel_ack' OR r.route_type IS DISTINCT FROM 'ediel_partner' OR r.environment_type::text IS DISTINCT FROM 'production' OR p.is_active IS NOT TRUE OR p.is_test_route
  OR p.transport_type IS DISTINCT FROM 'smtp' OR p.message_standard<>'edifact' OR p.payload_format<>'edifact' OR p.default_test_flag<>0 OR p.direction IS DISTINCT FROM 'outbound' OR p.application_reference IS NOT NULL OR p.business_code IS NOT NULL
  OR p.transport_profile_id IS NOT NULL OR p.mailbox_id IS NOT NULL OR p.valid_from>now() OR p.valid_to<=now() THEN blockers:=blockers||'route_settings_wrong'::text; END IF;
 IF p.tls_required IS NOT TRUE OR p.encryption_mode IS DISTINCT FROM 'none' OR p.transport_security_mode IS DISTINCT FROM 'unencrypted' OR p.receiver_certificate_id IS NOT NULL OR p.certificate_id IS NOT NULL OR p.certificate_required
  THEN blockers:=blockers||'transport_security_wrong'::text; END IF;
 -- Två rutter för samma svar stoppar svaret, så då öppnas inte den här.
 IF EXISTS(SELECT FROM public.ediel_route_profiles x JOIN public.communication_routes c ON c.id=x.communication_route_id AND c.company_id=p_company_id
   WHERE x.company_id=p_company_id AND x.id<>p.id AND x.environment='production' AND x.is_enabled AND x.is_active IS NOT FALSE AND c.is_active AND c.route_scope='ediel_ack' AND x.receiver_ediel_id=p.receiver_ediel_id
    AND coalesce(x.receiver_subaddress,x.receiver_sub_address,'')=coalesce(p.receiver_subaddress,'')
    AND CASE WHEN x.message_family='EDIEL_ACK' THEN x.metadata->>'replyFamily'=family AND gridex_ediel_technical_ack.reply_route_current_v1(x,c.target_email)
     ELSE gridex_ediel_technical_ack.reply_family_v1('APERAK',x.application_reference)=family END)
  OR EXISTS(SELECT FROM public.ediel_route_profiles x WHERE x.communication_route_id=p.communication_route_id AND x.id<>p.id) THEN blockers:=blockers||'reply_route_exists'::text; END IF;

 PERFORM set_config('gridex.skip_ediel_snapshot_trigger','on',true);
 IF cardinality(blockers)>0 THEN
  SELECT array_agg(DISTINCT x ORDER BY x) INTO blockers FROM unnest(blockers) x;
  UPDATE public.ediel_route_profiles SET metadata=metadata||jsonb_build_object('replyRouteBlockers',to_jsonb(blockers),'replyRouteCheckedAt',clock_timestamp()),updated_at=clock_timestamp(),updated_by=p_actor_user_id WHERE id=p.id AND company_id=p_company_id;
  PERFORM set_config('gridex.skip_ediel_snapshot_trigger','off',true);
  RETURN jsonb_build_object('status','held','blockers',to_jsonb(blockers));
 END IF;
 -- En äldre rutt till samma mottagare, vars registeradress inte gäller längre, stängs.
 UPDATE public.ediel_route_profiles x SET is_enabled=false,is_production_ready=false,production_mode='disabled',updated_at=clock_timestamp(),updated_by=p_actor_user_id
  WHERE x.company_id=p_company_id AND x.id<>p.id AND x.environment='production' AND x.message_family='EDIEL_ACK' AND x.is_enabled AND x.receiver_ediel_id=p.receiver_ediel_id AND x.metadata->>'replyFamily'=family
   AND coalesce(x.receiver_subaddress,'')=coalesce(p.receiver_subaddress,'');
 UPDATE public.communication_routes SET is_active=true,updated_at=clock_timestamp(),updated_by=p_actor_user_id WHERE id=r.id AND company_id=p_company_id;
 PERFORM set_config('gridex.skip_ediel_snapshot_trigger','off',true);
 UPDATE public.ediel_route_profiles SET sender_ediel_id=own->>'sender',sender_subaddress=own->>'subaddress',sender_sub_address=own->>'subaddress',mailbox=p_smtp_from,smtp_host=p_smtp_host,smtp_port=p_smtp_port,
  is_enabled=true,is_production_ready=true,production_mode='live',security_policy_status='approved',metadata=(metadata-ARRAY['replyRouteBlockers','replyRouteCheckedAt'])||jsonb_build_object('replyRouteOpenedAt',clock_timestamp(),'replyRouteOpenedBy',p_actor_user_id),
  updated_at=clock_timestamp(),updated_by=p_actor_user_id WHERE id=p.id AND company_id=p_company_id;
 INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata)
  VALUES(p_company_id,p_actor_user_id,'ediel_route_profiles',p.id::text,'ediel.reply_route_opened',jsonb_build_object('receiver_ediel_id',p.receiver_ediel_id,'reply_family',family));
 RETURN jsonb_build_object('status','opened','blockers','[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.ediel_release_reply_route_v1(uuid,uuid,uuid,integer,text,text,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_release_reply_route_v1(uuid,uuid,uuid,integer,text,text,integer) TO service_role;

-- Läget per bolag för sidan med produktionsrutter. Ändrar inget.
CREATE FUNCTION public.ediel_reply_route_overview_v1(p_actor_user_id uuid, p_company_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
 IF NOT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id),false) THEN RAISE EXCEPTION 'ediel_reply_routes_forbidden' USING ERRCODE='42501'; END IF;
 RETURN (SELECT jsonb_build_object('open',count(*) FILTER (WHERE t.state='open'),'missing',count(*) FILTER (WHERE t.state IN ('missing','outdated')),'closed',count(*) FILTER (WHERE t.state='closed'),
   'unclear',coalesce(jsonb_agg(DISTINCT t.receiver) FILTER (WHERE t.state='unclear'),'[]'::jsonb),
   'problems',(SELECT coalesce(jsonb_agg(DISTINCT s.v->>'problem') FILTER (WHERE s.v ? 'problem'),'[]'::jsonb) FROM (SELECT gridex_ediel_technical_ack.reply_sender_v1(p_company_id,f.family) AS v
     FROM unnest(ARRAY['PRODAT','UTILTS']) f(family) WHERE EXISTS(SELECT FROM gridex_ediel_technical_ack.reply_route_targets_v1(p_company_id) x WHERE x.reply_family=f.family AND x.state IN ('missing','outdated'))) s),
   'blockers',coalesce((SELECT jsonb_object_agg(b.code,b.n) FROM (SELECT x.code,count(*) AS n FROM public.ediel_route_profiles p CROSS JOIN LATERAL jsonb_array_elements_text(p.metadata->'replyRouteBlockers') x(code)
     WHERE p.company_id=p_company_id AND p.environment='production' AND p.message_family='EDIEL_ACK' AND NOT p.is_enabled AND jsonb_typeof(p.metadata->'replyRouteBlockers')='array' GROUP BY x.code) b),'{}'::jsonb))
  FROM gridex_ediel_technical_ack.reply_route_targets_v1(p_company_id) t);
END $$;
REVOKE ALL ON FUNCTION public.ediel_reply_route_overview_v1(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_reply_route_overview_v1(uuid,uuid) TO service_role;

-- Ett ärende utan kund får också komma härifrån. Övriga villkor är oförändrade.
DO $migration$
BEGIN
 EXECUTE format($sql$ALTER TABLE public.customer_operation_tasks DROP CONSTRAINT customer_operation_tasks_customer_id_state_check,
  ADD CONSTRAINT customer_operation_tasks_customer_id_state_check %s$sql$,$check$CHECK (((customer_id IS NOT NULL) OR ((company_id IS NOT NULL) AND ((starts_with(task_type, 'route_'::text) AND (NOT ((metadata ->> 'source'::text) IS DISTINCT FROM 'routeDecisionEngine'::text))) OR ((task_type = 'ediel_response_risk'::text) AND ((metadata ->> 'edielMessageId'::text) IS NOT NULL) AND ((NOT ((metadata ->> 'source'::text) IS DISTINCT FROM 'ediel_ack_deadline'::text)) OR (NOT ((metadata ->> 'source'::text) IS DISTINCT FROM 'ediel_withdrawal_watch'::text)) OR (NOT ((metadata ->> 'source'::text) IS DISTINCT FROM 'ediel_reply_route'::text)))) OR ((task_type = 'last_resort_notice'::text) AND (NOT ((metadata ->> 'createdBy'::text) IS DISTINCT FROM 'last_resort_supply'::text)) AND ((metadata ->> 'lastResortMessageId'::text) IS NOT NULL) AND (NOT ((metadata ->> 'lastResortTaskKey'::text) IS DISTINCT FROM ('notice:'::text || (metadata ->> 'lastResortMessageId'::text))))))) OR ((company_id IS NOT NULL) AND (task_type = 'ediel_supply_reception'::text) AND (NOT ((metadata ->> 'createdBy'::text) IS DISTINCT FROM 'ediel_supply_reception'::text)) AND ((metadata ->> 'lastResortMessageId'::text) IS NOT NULL) AND (NOT ((metadata ->> 'lastResortTaskKey'::text) IS DISTINCT FROM ('notice:'::text || (metadata ->> 'lastResortMessageId'::text)))))))$check$);
END $migration$;

-- Ett bolag i drift har fått ett meddelande från en motpart som det inte kan svara. Handläggaren får ett ärende direkt.
-- Ett öppet ärende per motpart och adress räcker. Svarsfristen för varje meddelande bevakas redan för sig.
CREATE FUNCTION gridex_ediel_technical_ack.notify_missing_reply_route_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE unb jsonb; family text; party text; responsible uuid;
BEGIN
 IF NEW.company_id IS NULL OR NEW.direction IS DISTINCT FROM 'inbound' OR NEW.environment IS DISTINCT FROM 'production' OR NEW.message_family IS NOT DISTINCT FROM 'CONTRL' OR coalesce(NEW.message_standard,'edifact')<>'edifact'
  OR nullif(NEW.raw_payload,'') IS NULL OR (TG_OP='UPDATE' AND OLD.company_id IS NOT DISTINCT FROM NEW.company_id)
  OR NOT EXISTS(SELECT FROM public.ediel_production_state s WHERE s.company_id=NEW.company_id AND s.state='live') THEN RETURN NULL; END IF;
 -- Mottagningen får aldrig stoppas av ärendet.
 BEGIN
  unb:=gridex_ediel_technical_ack.envelope(NEW.raw_payload);
  IF unb IS NULL THEN RETURN NULL; END IF;
  party:=unb#>>'{sender,0}';family:=gridex_ediel_technical_ack.reply_family_v1(NEW.message_family,unb->>'applicationReference');
  IF EXISTS(SELECT FROM public.communication_routes r JOIN public.ediel_route_profiles p ON p.communication_route_id=r.id AND p.company_id=r.company_id
    WHERE r.company_id=NEW.company_id AND r.is_active AND r.route_scope='ediel_ack' AND r.environment_type::text='production' AND p.environment='production' AND p.is_enabled AND p.is_active IS NOT FALSE
     AND p.sender_ediel_id=unb#>>'{receiver,0}' AND p.receiver_ediel_id=party
     AND coalesce(p.sender_subaddress,p.sender_sub_address,'')=coalesce(unb#>>'{receiver,2}','') AND coalesce(p.receiver_subaddress,p.receiver_sub_address,'')=coalesce(unb#>>'{sender,2}','')
     AND gridex_ediel_technical_ack.reply_reference_matches_v1(p,r.target_email,unb->>'applicationReference',NEW.message_family))
   OR EXISTS(SELECT FROM public.customer_operation_tasks t WHERE t.company_id=NEW.company_id AND t.task_type='ediel_response_risk' AND t.status IN ('open','in_progress','blocked')
    AND t.metadata->>'source'='ediel_reply_route' AND t.metadata->>'counterparty'=party AND t.metadata->>'replyFamily' IS NOT DISTINCT FROM family) THEN RETURN NULL; END IF;
  responsible:=public.gridex_company_operations_contact_user_v1(NEW.company_id,'production');
  INSERT INTO public.customer_operation_tasks(company_id,task_type,status,priority,title,description,assigned_to,metadata)
   VALUES(NEW.company_id,'ediel_response_risk','open','critical','Kvittens kan inte sändas: rutt saknas till '||party,
    'Bolaget har tagit emot '||coalesce(NEW.message_family,'ett meddelande')||' från '||party||' men har ingen öppen kvittensrutt dit'||coalesce(' för '||family,'')||'. Skapa och öppna rutten under Ruttberedskap, eller rätta motpartens uppgifter i registret. Kontrollera sedan att svaret har skapats.'
     ||CASE WHEN responsible IS NULL THEN ' Bolaget har ingen driftkontakt som är aktiv användare, så uppgiften saknar ansvarig.' ELSE '' END,
    responsible,jsonb_build_object('source','ediel_reply_route','eventKey','reply_route:'||NEW.id,'cause','reply_route_missing','edielMessageId',NEW.id,'environment','production','counterparty',party,'replyFamily',family,
     'responsible',CASE WHEN responsible IS NULL THEN 'not_registered' ELSE 'operations_contact' END))
   ON CONFLICT (company_id, ((metadata ->> 'eventKey'::text))) WHERE (task_type = 'ediel_response_risk'::text) DO NOTHING;
 EXCEPTION WHEN OTHERS THEN RAISE WARNING 'ediel_reply_route_case_failed: %',SQLERRM;
 END;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_technical_ack.notify_missing_reply_route_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER ediel_missing_reply_route_case AFTER INSERT OR UPDATE OF company_id ON public.ediel_messages FOR EACH ROW EXECUTE FUNCTION gridex_ediel_technical_ack.notify_missing_reply_route_v1();
RESET lock_timeout;
