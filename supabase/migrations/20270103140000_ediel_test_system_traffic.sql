-- 2.6. NY.68, NY.34, IN.02: testsystemet 91100. Ett bolag gör sitt aktörstest i produktion. Testsystemets meddelanden kommer då
-- till den vanliga brevlådan utan testflagga. De ska besvaras som alla andra, men de får aldrig bli en affär.
--
-- * Svaren (CONTRL, APERAK, UTILTS-ERR) får en egen kvittensrutt till testsystemet. Rutten finns bara för svar.
-- * Rutten kräver inget godkänt aktörstest, för den används under testet.
-- * Saknas rutten får handläggaren ett ärende, också innan bolaget är i drift.
-- * Ett mätvärde med ett original från testsystemet i produktion sparas aldrig.
-- * Ett testmeddelande kan inte sändas till en adress som registret har för motpartens riktiga trafik.
-- Migreringen skapar, öppnar och ändrar ingen rutt och inget meddelande.
SET lock_timeout='5s';
CREATE FUNCTION pg_temp.replace_in_function(target regprocedure, old text, new text, expected integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE definition text:=pg_get_functiondef(target);
BEGIN
 IF (length(definition)-length(replace(definition,old,'')))/length(old)<>expected THEN RAISE EXCEPTION 'function_text_not_found: % %',target,left(old,80); END IF;
 EXECUTE replace(definition,old,new);
END $$;

-- En rutt för svar till testsystemet: rätt mottagare, rätt adress, och subadressen som hör till familjen.
CREATE FUNCTION gridex_ediel_technical_ack.test_system_reply_route_v1(p public.ediel_route_profiles, p_address text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
 SELECT coalesce(p.environment='production' AND p.message_family='EDIEL_ACK' AND p.receiver_ediel_id='91100' AND p_address='91100@ediel.se' AND p.metadata->'testSystemReply'='true'::jsonb
  AND p.metadata->>'replyFamily' IN ('PRODAT','UTILTS') AND coalesce(nullif(btrim(p.receiver_subaddress),''),'')=CASE p.metadata->>'replyFamily' WHEN 'PRODAT' THEN 'PRODAT' ELSE '' END,false)
$$;
SELECT pg_temp.replace_in_function('gridex_ediel_technical_ack.reply_route_current_v1(public.ediel_route_profiles,text)',
 'SELECT EXISTS(SELECT FROM public.platform_actor_routes x','SELECT gridex_ediel_technical_ack.test_system_reply_route_v1(p,p_address) OR EXISTS(SELECT FROM public.platform_actor_routes x',1);

-- Bolagets id i UNB, eget eller ombudets, som reply_sender_v1 men utan krav på ett godkänt test. En ny avsändare i ett bolag
-- i drift är som där en egen ändring som inte görs här.
CREATE FUNCTION gridex_ediel_technical_ack.test_system_sender_v1(p_company_id uuid, p_family text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_role text; identity jsonb; ids text[]:=ARRAY[]::text[];
BEGIN
 IF NOT EXISTS(SELECT FROM public.companies c WHERE c.id=p_company_id AND c.is_active) THEN RETURN '{"problem":"company_not_active"}'; END IF;
 FOREACH v_role IN ARRAY ARRAY['supplier','esco'] LOOP
  -- Bara roller som bolaget har.
  IF NOT EXISTS(SELECT FROM public.tenant_actor_roles r WHERE r.company_id=p_company_id AND r.environment='production' AND r.valid_from<=now() AND (r.valid_to IS NULL OR r.valid_to>now())
    AND gridex_ediel_readiness.new_business_role_v1(r.role_code)=v_role) THEN CONTINUE; END IF;
  identity:=gridex_ediel_readiness.current_portal_identity_v1(p_company_id,v_role,p_family);
  IF identity->>'legalEdielId' IS NULL OR NOT identity ? 'transportAgentEdielId' OR jsonb_typeof(identity->'unbEdielIds') IS DISTINCT FROM 'array' THEN RETURN '{"problem":"sender_identity_unresolved"}'; END IF;
  ids:=ids||ARRAY(SELECT jsonb_array_elements_text(identity->'unbEdielIds'));
 END LOOP;
 IF p_family='UTILTS' THEN SELECT array_agg(split_part(x,':',1)) INTO ids FROM unnest(ids) x; END IF;
 IF (SELECT count(DISTINCT x) FROM unnest(ids) x)<>1 THEN RETURN '{"problem":"sender_identity_unresolved"}'; END IF;
 IF EXISTS(SELECT FROM public.ediel_production_state s WHERE s.company_id=p_company_id AND s.state='live')
  AND NOT EXISTS(SELECT FROM public.ediel_actor_settings a WHERE a.company_id=p_company_id AND a.environment='production' AND a.is_active AND a.ediel_id=split_part(ids[1],':',1))
  AND NOT EXISTS(SELECT FROM public.ediel_route_profiles p WHERE p.company_id=p_company_id AND p.environment='production' AND p.is_enabled AND p.is_active IS NOT FALSE AND p.sender_ediel_id=split_part(ids[1],':',1))
 THEN RETURN '{"problem":"sender_change_requires_new_approval"}'; END IF;
 RETURN jsonb_build_object('sender',split_part(ids[1],':',1),'subaddress',nullif(split_part(ids[1],':',2),''));
END $$;

-- Hur det är med bolagets två svarsrutter till testsystemet. Ändrar inget.
CREATE FUNCTION gridex_ediel_technical_ack.test_system_routes_v1(p_company_id uuid) RETURNS TABLE(reply_family text, profile_id uuid, is_open boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT f.family,x.id,coalesce(x.open,false) FROM unnest(ARRAY['PRODAT','UTILTS']) f(family) LEFT JOIN LATERAL (
  SELECT p.id,p.is_enabled AND p.is_active IS NOT FALSE AND r.is_active AND gridex_ediel_technical_ack.reply_reference_matches_v1(p,r.target_email,NULL,f.family) AS open
  FROM public.ediel_route_profiles p JOIN public.communication_routes r ON r.id=p.communication_route_id AND r.company_id=p.company_id
  WHERE p.company_id=p_company_id AND p.environment='production' AND p.message_family='EDIEL_ACK' AND p.metadata->'testSystemReply'='true'::jsonb AND p.metadata->>'replyFamily'=f.family
  ORDER BY 2 DESC,p.created_at,p.id LIMIT 1) x ON true
$$;

-- Knappen för bolagets produktionsrutter öppnar också svarsrutterna till testsystemet. Körs den om ändras inget.
CREATE FUNCTION public.ediel_open_test_system_reply_routes_v1(p_actor_user_id uuid, p_company_id uuid, p_smtp_from text, p_smtp_host text, p_smtp_port integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE t record; own jsonb; sub text; route uuid; profile uuid; opened uuid[]:=ARRAY[]::uuid[]; problems text[]:=ARRAY[]::text[];
BEGIN
 IF NOT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id),false) THEN RAISE EXCEPTION 'ediel_reply_routes_forbidden' USING ERRCODE='42501'; END IF;
 IF p_smtp_from IS NULL OR p_smtp_from!~'^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' OR nullif(p_smtp_host,'') IS NULL OR (p_smtp_port BETWEEN 1 AND 65535) IS NOT TRUE THEN RAISE EXCEPTION 'ediel_technical_ack_smtp_account_unqualified' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ediel_reply_routes:'||p_company_id::text,0));
 FOR t IN SELECT x.* FROM gridex_ediel_technical_ack.test_system_routes_v1(p_company_id) x WHERE NOT x.is_open LOOP
  own:=gridex_ediel_technical_ack.test_system_sender_v1(p_company_id,t.reply_family);
  IF own ? 'problem' THEN problems:=problems||(own->>'problem'); CONTINUE; END IF;
  sub:=CASE t.reply_family WHEN 'PRODAT' THEN 'PRODAT' END;
  -- Två rutter för samma svar stoppar svaret. Då öppnas ingen till.
  IF EXISTS(SELECT FROM public.ediel_route_profiles x JOIN public.communication_routes c ON c.id=x.communication_route_id AND c.company_id=x.company_id
    WHERE x.company_id=p_company_id AND x.id IS DISTINCT FROM t.profile_id AND x.environment='production' AND x.is_enabled AND x.is_active IS NOT FALSE AND c.is_active AND c.route_scope='ediel_ack'
     AND x.receiver_ediel_id='91100' AND coalesce(x.receiver_subaddress,x.receiver_sub_address,'')=coalesce(sub,'')) THEN problems:=problems||'reply_route_exists'::text; CONTINUE; END IF;
  PERFORM set_config('gridex.skip_ediel_snapshot_trigger','on',true);
  profile:=t.profile_id;
  IF profile IS NULL THEN
   INSERT INTO public.communication_routes(company_id,route_name,is_active,route_scope,route_type,target_system,target_email,environment_type,counterparty_ediel_id,auth_config,created_by,updated_by)
    VALUES(p_company_id,'Svar till testsystemet '||t.reply_family,false,'ediel_ack','ediel_partner','production_ediel','91100@ediel.se','production','91100',jsonb_build_object('testSystemReply',true,'replyFamily',t.reply_family),p_actor_user_id,p_actor_user_id) RETURNING id INTO route;
   INSERT INTO public.ediel_route_profiles(company_id,communication_route_id,route_name,environment,environment_type,is_production_route,is_test_route,is_active,is_enabled,is_production_ready,production_mode,direction,message_standard,payload_format,
     message_family,application_reference,sender_ediel_id,sender_subaddress,sender_sub_address,receiver_ediel_id,receiver_subaddress,receiver_sub_address,receiver_name,receiver_email,
     mailbox,smtp_host,smtp_port,transport_type,encryption_mode,transport_security_mode,tls_required,default_test_flag,ack_mode,metadata,created_by,updated_by)
    VALUES(p_company_id,route,'Svar till testsystemet '||t.reply_family,'production','production',true,false,true,false,false,'disabled','outbound','edifact','edifact',
     'EDIEL_ACK',NULL,own->>'sender',own->>'subaddress',own->>'subaddress','91100',sub,sub,'Testsystemet','91100@ediel.se',
     p_smtp_from,p_smtp_host,p_smtp_port,'smtp','none','unencrypted',true,0,'none',jsonb_build_object('testSystemReply',true,'replyFamily',t.reply_family,'materialized_from','ediel_test_system_reply'),p_actor_user_id,p_actor_user_id) RETURNING id INTO profile;
   PERFORM set_config('gridex.skip_ediel_snapshot_trigger','off',true);
   PERFORM public.canonical_capture_ediel_configuration_snapshot_v1_unchecked(p_company_id,p_actor_user_id,'ediel_route_profiles_changed');
  ELSE
   SELECT p.communication_route_id INTO route FROM public.ediel_route_profiles p WHERE p.id=profile AND p.company_id=p_company_id FOR UPDATE;
   -- I ett bolag i drift är en ny avsändare eller brevlåda bolagets egen ändring. Den godkänns för sig.
   IF EXISTS(SELECT FROM public.ediel_production_state s WHERE s.company_id=p_company_id AND s.state='live') AND EXISTS(SELECT FROM public.ediel_route_profiles p WHERE p.id=profile
     AND (p.sender_ediel_id IS DISTINCT FROM own->>'sender' OR coalesce(p.sender_subaddress,'')<>coalesce(own->>'subaddress','') OR p.mailbox IS DISTINCT FROM p_smtp_from OR p.smtp_host IS DISTINCT FROM p_smtp_host OR p.smtp_port IS DISTINCT FROM p_smtp_port))
   THEN PERFORM set_config('gridex.skip_ediel_snapshot_trigger','off',true); problems:=problems||'sender_change_requires_new_approval'::text; CONTINUE; END IF;
  END IF;
  PERFORM set_config('gridex.skip_ediel_snapshot_trigger','on',true);
  UPDATE public.communication_routes SET is_active=true,target_email='91100@ediel.se',updated_at=clock_timestamp(),updated_by=p_actor_user_id WHERE id=route AND company_id=p_company_id;
  PERFORM set_config('gridex.skip_ediel_snapshot_trigger','off',true);
  UPDATE public.ediel_route_profiles SET sender_ediel_id=own->>'sender',sender_subaddress=own->>'subaddress',sender_sub_address=own->>'subaddress',receiver_subaddress=sub,receiver_sub_address=sub,receiver_email='91100@ediel.se',
   application_reference=NULL,business_code=NULL,tls_required=true,encryption_mode='none',transport_security_mode='unencrypted',mailbox=p_smtp_from,smtp_host=p_smtp_host,smtp_port=p_smtp_port,
   is_active=true,is_enabled=true,is_production_ready=true,production_mode='live',security_policy_status='approved',updated_at=clock_timestamp(),updated_by=p_actor_user_id WHERE id=profile AND company_id=p_company_id;
  INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata)
   VALUES(p_company_id,p_actor_user_id,'ediel_route_profiles',profile::text,'ediel.reply_route_opened',jsonb_build_object('receiver_ediel_id','91100','reply_family',t.reply_family,'test_system',true));
  opened:=opened||profile;
 END LOOP;
 RETURN jsonb_build_object('opened',to_jsonb(opened),'problems',(SELECT coalesce(jsonb_agg(DISTINCT x),'[]'::jsonb) FROM unnest(problems) x));
END $$;

CREATE FUNCTION public.ediel_test_system_reply_routes_v1(p_actor_user_id uuid, p_company_id uuid) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF NOT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id),false) THEN RAISE EXCEPTION 'ediel_reply_routes_forbidden' USING ERRCODE='42501'; END IF;
 RETURN (SELECT count(*) FROM gridex_ediel_technical_ack.test_system_routes_v1(p_company_id) x WHERE x.is_open);
END $$;

-- Kom originalet från testsystemet? Avsändaren i kuvertet eller den juridiska avsändaren räcker, för svaret tar bara bort effekter.
CREATE FUNCTION gridex_ediel_technical_ack.from_test_system_v1(p_raw text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 -- Bara som eget tal. Tidsstämpeln 202612091100 finns i en vanlig månadsfil, och spärren för mätvärden körs för varje sparat värde.
 IF p_raw IS NULL OR p_raw!~'(^|[^0-9])911(00|09)([^0-9]|$)' THEN RETURN false; END IF;
 RETURN EXISTS(SELECT FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(p_raw)) t WHERE btrim(t#>>'{elements,2,0}') IN ('91100','91109')
  AND (t->>'tag'='UNB' OR t->>'tag'='NAD' AND btrim(t#>>'{elements,1,0}') IN ('FR','MS')));
-- Ett original som inte går att läsa kan varken ge ett värde eller stoppa mottagningen.
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;

-- Ärendet om en saknad svarsrutt gällde bara bolag i drift. Aktörstestet görs ofta före det, med samma svarsfrister.
SELECT pg_temp.replace_in_function('gridex_ediel_technical_ack.notify_missing_reply_route_v1()',
 'OR NOT EXISTS(SELECT FROM public.ediel_production_state s WHERE s.company_id=NEW.company_id AND s.state=''live'') THEN',
 'OR (NOT EXISTS(SELECT FROM public.ediel_production_state s WHERE s.company_id=NEW.company_id AND s.state=''live'') AND NOT gridex_ediel_technical_ack.from_test_system_v1(NEW.raw_payload)) THEN',1);

-- Sista spärren för mätvärden, oavsett vilken väg som skriver.
CREATE FUNCTION gridex_ediel_technical_ack.refuse_test_system_metering_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF EXISTS(SELECT FROM (SELECT DISTINCT s.id FROM inserted_rows r CROSS JOIN LATERAL (VALUES (r.source_ediel_message_id),(r.source_message_id),(r.utilts_message_id)) s(id) WHERE s.id IS NOT NULL) x
   JOIN public.ediel_messages m ON m.id=x.id AND m.environment='production' AND m.direction='inbound' WHERE gridex_ediel_technical_ack.from_test_system_v1(m.raw_payload))
 THEN RAISE EXCEPTION 'ediel_test_system_metering_value_forbidden' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER ediel_refuse_test_system_metering AFTER INSERT ON public.metering_values REFERENCING NEW TABLE AS inserted_rows
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_ediel_technical_ack.refuse_test_system_metering_v1();

-- Testtrafik når aldrig en riktig motpart. Prövas när ett sändningsförsök registreras, i båda sändningsvägarna, innan något går ut.
-- Ett prov mellan två bolag har en egen testadress. Ett svar på ett mottaget testmeddelande går tillbaka till den som sände det.
CREATE FUNCTION gridex_ediel_technical_ack.refuse_test_to_real_party_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF NEW.environment IS DISTINCT FROM 'test' OR lower(btrim(NEW.binding->>'to'))='91100@ediel.se' THEN RETURN NEW; END IF;
 IF EXISTS(SELECT FROM public.ediel_messages m JOIN public.ediel_messages o ON o.id=m.related_message_id AND o.direction='inbound' AND o.environment='test' AND o.company_id IS NOT DISTINCT FROM m.company_id
   WHERE m.id=NEW.message_id AND m.message_family IN ('CONTRL','APERAK','UTILTS_ERR')) THEN RETURN NEW; END IF;
 IF EXISTS(SELECT FROM public.platform_actor_routes r WHERE r.environment='production' AND r.status='active' AND r.is_verified AND nullif(btrim(r.communication_address),'') IS NOT NULL
   AND position(lower(btrim(r.communication_address)) IN lower(coalesce(NEW.binding->>'to','')))>0) THEN
  RAISE EXCEPTION 'ediel_production_recipient_in_test' USING ERRCODE='23514',HINT='Ett testmeddelande är adresserat till en motparts riktiga adress. Utskicket stoppas.'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER ediel_refuse_test_to_real_party BEFORE INSERT ON gridex_ediel_transport.attempts FOR EACH ROW EXECUTE FUNCTION gridex_ediel_technical_ack.refuse_test_to_real_party_v1();
CREATE TRIGGER ediel_refuse_test_to_real_party BEFORE INSERT ON gridex_outbound_dispatch.attempts FOR EACH ROW EXECUTE FUNCTION gridex_ediel_technical_ack.refuse_test_to_real_party_v1();

REVOKE ALL ON FUNCTION gridex_ediel_technical_ack.refuse_test_to_real_party_v1(), gridex_ediel_technical_ack.test_system_reply_route_v1(public.ediel_route_profiles,text), gridex_ediel_technical_ack.test_system_sender_v1(uuid,text), gridex_ediel_technical_ack.test_system_routes_v1(uuid),
 gridex_ediel_technical_ack.from_test_system_v1(text), gridex_ediel_technical_ack.refuse_test_system_metering_v1() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.ediel_open_test_system_reply_routes_v1(uuid,uuid,text,text,integer), public.ediel_test_system_reply_routes_v1(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_open_test_system_reply_routes_v1(uuid,uuid,text,text,integer), public.ediel_test_system_reply_routes_v1(uuid,uuid) TO service_role;
DROP FUNCTION pg_temp.replace_in_function(regprocedure,text,text,integer);
-- Nycklarna är oförändrade. Liggaren läses om efter de bytta funktionerna.
SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
RESET lock_timeout;
