-- En superadministratör ändrar en nätägares uppgifter på ett ställe och anger från
-- vilket datum de gäller. Ändringen är gemensam: den gäller alla bolag, även nya.
-- Kontaktuppgifter börjar gälla när datumet börjar i svensk tid. Mejl som redan är
-- skickade ändras inte. Mejl i kö slår upp adressen när de skickas.
-- Mottagningsadressen för elhandelns meddelanden ägs av elregistret. En planerad sådan
-- ändring kontrolleras i förväg och larmar i god tid, men öppnar aldrig en egen väg
-- förbi registret, certifikatet eller godkännandet.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE SCHEMA gridex_grid_owner_address;
REVOKE ALL ON SCHEMA gridex_grid_owner_address FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA gridex_grid_owner_address TO service_role;

CREATE TABLE gridex_grid_owner_address.changes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 grid_owner_id uuid NOT NULL REFERENCES public.grid_owners(id) ON DELETE RESTRICT,
 kind text NOT NULL CHECK(kind IN ('contact','receiving')),
 valid_from date NOT NULL CHECK(isfinite(valid_from)),
 -- Bara för mejladressen. Tomt betyder alla ärenden.
 purpose text CHECK(purpose IN ('facility_information_request','supplier_switch_manual','power_of_attorney','ai_list','escalation')),
 new_values jsonb NOT NULL CHECK(jsonb_typeof(new_values)='object' AND new_values<>'{}'),
 old_values jsonb NOT NULL CHECK(jsonb_typeof(old_values)='object'),
 created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 applied_at timestamptz,
 undone_by uuid, undone_at timestamptz,
 -- En senare uppgift gäller i stället, från elregistret eller från en senare ändring.
 replaced_at timestamptz,
 failed_at timestamptz, failed_state text,
 certificate_result text CHECK(certificate_result IN ('usable','missing','unusable')),
 certificate_checked_at timestamptz, certificate_tried_at timestamptz,
 CHECK((undone_by IS NULL)=(undone_at IS NULL)),
 CHECK(num_nonnulls(applied_at,undone_at,replaced_at)<=1)
);
CREATE INDEX changes_owner ON gridex_grid_owner_address.changes(grid_owner_id,created_at DESC);
CREATE INDEX changes_open ON gridex_grid_owner_address.changes(valid_from) WHERE applied_at IS NULL AND undone_at IS NULL AND replaced_at IS NULL;
ALTER TABLE gridex_grid_owner_address.changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_grid_owner_address.changes FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_grid_owner_address.changes FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO public.platform_table_classification(table_name,kind,rationale,null_company_meaning,classified_by)
 VALUES('gridex_grid_owner_address.changes','platform_shared','Planerade och genomförda ändringar av nätägares gemensamma uppgifter. Enbart superadministratörer.',NULL,'migration:20270120680780');

-- Historiken är oföränderlig. Bara utfallet får fyllas i, en gång.
CREATE FUNCTION gridex_grid_owner_address.guard_v1() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE fixed constant text[]:=ARRAY['id','grid_owner_id','kind','valid_from','purpose','new_values','created_by','created_at'];
BEGIN
 IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'grid_owner_address_history_immutable'; END IF;
 IF num_nonnulls(OLD.applied_at,OLD.undone_at,OLD.replaced_at)>0
  OR (SELECT jsonb_object_agg(k,to_jsonb(OLD)->k) FROM unnest(fixed) k) IS DISTINCT FROM (SELECT jsonb_object_agg(k,to_jsonb(NEW)->k) FROM unnest(fixed) k)
 THEN RAISE EXCEPTION 'grid_owner_address_history_immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard BEFORE UPDATE OR DELETE ON gridex_grid_owner_address.changes FOR EACH ROW EXECUTE FUNCTION gridex_grid_owner_address.guard_v1();
CREATE FUNCTION gridex_grid_owner_address.no_truncate_v1() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'grid_owner_address_history_immutable'; END $$;
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON gridex_grid_owner_address.changes FOR EACH STATEMENT EXECUTE FUNCTION gridex_grid_owner_address.no_truncate_v1();

-- Datumet börjar vid midnatt i svensk tid, även när klockan ställs om.
CREATE FUNCTION gridex_grid_owner_address.starts_at_v1(p_day date) RETURNS timestamptz LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT p_day::timestamp AT TIME ZONE 'Europe/Stockholm'
$$;

-- Mejladresser vars datum har kommit men som jobbet ännu inte har sparat.
CREATE VIEW gridex_grid_owner_address.due_emails_v1 AS
 SELECT c.grid_owner_id,c.purpose,c.new_values->>'email' AS email,c.valid_from,c.created_at
 FROM gridex_grid_owner_address.changes c
 WHERE c.kind='contact' AND c.new_values ? 'email' AND c.applied_at IS NULL AND c.undone_at IS NULL AND c.replaced_at IS NULL
  AND gridex_grid_owner_address.starts_at_v1(c.valid_from)<=clock_timestamp();
REVOKE ALL ON gridex_grid_owner_address.due_emails_v1 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON gridex_grid_owner_address.due_emails_v1 TO service_role;
GRANT EXECUTE ON FUNCTION gridex_grid_owner_address.starts_at_v1(date) TO service_role;

-- Den gemensamma uppslagningen. Alla utskick läser adressen här när de skickas.
-- En bolagsegen rad följer med bara när den har samma adress som den gemensamma.
DO $$
BEGIN
 IF md5(pg_get_viewdef('public.grid_owner_manual_contact_candidates_v1'::regclass))<>'c7a2578ffca1749c8b64f7695a941fd1' THEN
  RAISE EXCEPTION 'grid_owner_contact_view_predecessor_required'; END IF;
 -- Larmen för schemalagda jobb (20270120680704 och 680705) ligger före i samma funktion.
 IF (SELECT position('gridex_scheduled_watch.recoveries' in prosrc)>0 AND position('gridex_answer_alarms.alarms_v1()' in prosrc)>0
   AND position('gridex_grid_owner_address' in prosrc)=0 FROM pg_proc WHERE oid='public.gridex_ops_alarm_mail_queue_v1()'::regprocedure) IS NOT TRUE THEN
  RAISE EXCEPTION 'alarm_mail_queue_predecessor_required'; END IF;
END $$;
CREATE OR REPLACE VIEW public.grid_owner_manual_contact_candidates_v1 WITH (security_invoker=true) AS
 SELECT c.id,c.grid_owner_id,c.company_id,c.channel_type,coalesce(d.email,c.email) AS email,c.source,c.is_enabled,c.is_verified,c.verified_at,
  EXISTS(SELECT FROM gridex_ediel_readiness.manual_contact_technical_addresses_v1 t
   WHERE t.address=lower(regexp_replace(coalesce(d.email,c.email),'^[[:space:]]+|[[:space:]]+$','','g'))) AS is_technical_address
 FROM public.grid_owner_contact_channels c
 LEFT JOIN LATERAL (SELECT x.email FROM gridex_grid_owner_address.due_emails_v1 x
  WHERE x.grid_owner_id=c.grid_owner_id AND (x.purpose IS NULL OR x.purpose=c.channel_type)
   AND (c.company_id IS NULL OR EXISTS(SELECT FROM public.grid_owner_contact_channels s
    WHERE s.grid_owner_id=c.grid_owner_id AND s.channel_type=c.channel_type AND s.company_id IS NULL AND lower(btrim(s.email))=lower(btrim(c.email))))
  ORDER BY x.valid_from DESC,x.created_at DESC LIMIT 1) d ON true
 WHERE c.is_verified AND c.is_enabled;

-- Registrets egen adress i den fil som gäller. NULL när den inte är entydig.
CREATE FUNCTION gridex_grid_owner_address.registry_address_v1(p_owner uuid) RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT CASE WHEN count(*)=1 THEN min(lower(btrim(r.communication_address))) END
 FROM gridex_registry_import.governing_registry_file_v1() f
 JOIN public.grid_owners g ON g.id=p_owner
 JOIN public.platform_actor_routes r ON r.actor_id=g.platform_market_actor_id AND r.environment='production' AND r.registry_market='EL'
  AND r.message_family='PRODAT' AND r.party_id=g.ediel_id AND r.status NOT IN ('blocked','inactive')
 JOIN gridex_registry_import.route_market_current c ON c.route_id=r.id AND c.source_sha256=f.source_sha256
$$;

-- Det som gäller nu, för visning och för historiken.
CREATE FUNCTION gridex_grid_owner_address.current_v1(p_owner uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('contactName',nullif(btrim(g.contact_name),''),'phone',nullif(btrim(g.phone),''),
  'addressLine1',nullif(btrim(g.address_line_1),''),'addressLine2',nullif(btrim(g.address_line_2),''),
  'postalCode',nullif(btrim(g.postal_code),''),'city',nullif(btrim(g.city),''),
  'receivingAddress',coalesce(gridex_grid_owner_address.registry_address_v1(g.id),lower(nullif(btrim(g.communication_email),''))),
  'emails',(SELECT coalesce(jsonb_agg(jsonb_build_object('email',e.email,'purposes',e.purposes) ORDER BY e.email),'[]') FROM (
   SELECT c.email,jsonb_agg(c.channel_type ORDER BY c.channel_type) purposes FROM public.grid_owner_contact_channels c
   WHERE c.grid_owner_id=g.id AND c.company_id IS NULL AND nullif(btrim(c.email),'') IS NOT NULL GROUP BY c.email) e))
 FROM public.grid_owners g WHERE g.id=p_owner
$$;

CREATE FUNCTION gridex_grid_owner_address.old_values_v1(p_owner uuid,p_kind text,p_purpose text,p_new jsonb) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_object_agg(k,CASE WHEN k<>'email' THEN n->k
   ELSE to_jsonb((SELECT string_agg(DISTINCT e->>'email',', ' ORDER BY e->>'email') FROM jsonb_array_elements(n->'emails') e
     WHERE p_purpose IS NULL OR e->'purposes' ? p_purpose)) END),'{}')
 FROM jsonb_object_keys(p_new) k CROSS JOIN gridex_grid_owner_address.current_v1(p_owner) n
$$;

CREATE FUNCTION gridex_grid_owner_address.apply_contact_v1(p_change uuid) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE c gridex_grid_owner_address.changes%ROWTYPE; stamp timestamptz:=clock_timestamp(); before jsonb; mail text; touched jsonb; own jsonb;
BEGIN
 SELECT * INTO STRICT c FROM gridex_grid_owner_address.changes WHERE id=p_change FOR UPDATE;
 IF c.kind<>'contact' OR num_nonnulls(c.applied_at,c.undone_at,c.replaced_at)>0 OR gridex_grid_owner_address.starts_at_v1(c.valid_from)>stamp THEN RETURN; END IF;
 PERFORM 1 FROM public.grid_owners WHERE id=c.grid_owner_id FOR UPDATE;
 before:=gridex_grid_owner_address.old_values_v1(c.grid_owner_id,c.kind,c.purpose,c.new_values); mail:=c.new_values->>'email';
 IF mail IS NOT NULL THEN
  -- Bolagets egen rad först, medan den gemensamma ännu har den gamla adressen att jämföra med.
  WITH moved AS (UPDATE public.grid_owner_contact_channels x SET email=mail,updated_by=c.created_by,updated_at=stamp
   FROM public.grid_owner_contact_channels s WHERE x.grid_owner_id=c.grid_owner_id AND x.company_id IS NOT NULL AND (c.purpose IS NULL OR x.channel_type=c.purpose)
    AND s.grid_owner_id=x.grid_owner_id AND s.company_id IS NULL AND s.channel_type=x.channel_type AND lower(btrim(s.email))=lower(btrim(x.email))
   RETURNING x.id,x.company_id)
  SELECT jsonb_agg(jsonb_build_object('id',m.id,'companyId',m.company_id)) INTO own FROM moved m;
  WITH moved AS (UPDATE public.grid_owner_contact_channels x SET email=mail,is_verified=true,updated_by=c.created_by,updated_at=stamp
   WHERE x.grid_owner_id=c.grid_owner_id AND x.company_id IS NULL AND (c.purpose IS NULL OR x.channel_type=c.purpose) RETURNING x.id)
  SELECT jsonb_agg(m.id) INTO touched FROM moved m;
  INSERT INTO public.grid_owner_contact_channels(grid_owner_id,company_id,channel_type,email,is_enabled,is_verified,source,created_by,updated_by)
  SELECT c.grid_owner_id,NULL,t,mail,true,true,'platform_default',c.created_by,c.created_by
  FROM unnest(CASE WHEN c.purpose IS NULL THEN ARRAY['facility_information_request','power_of_attorney'] ELSE ARRAY[c.purpose] END) t
  WHERE NOT EXISTS(SELECT FROM public.grid_owner_contact_channels x WHERE x.grid_owner_id=c.grid_owner_id AND x.company_id IS NULL AND x.channel_type=t);
 END IF;
 IF c.new_values ? 'phone' THEN
  UPDATE public.grid_owner_contact_channels x SET phone=c.new_values->>'phone',updated_by=c.created_by,updated_at=stamp
  WHERE x.grid_owner_id=c.grid_owner_id AND x.company_id IS NULL;
 END IF;
 IF c.new_values-'email'<>'{}' THEN
  UPDATE public.grid_owners g SET contact_name=coalesce(c.new_values->>'contactName',g.contact_name),phone=coalesce(c.new_values->>'phone',g.phone),
   address_line_1=coalesce(c.new_values->>'addressLine1',g.address_line_1),address_line_2=coalesce(c.new_values->>'addressLine2',g.address_line_2),
   postal_code=coalesce(c.new_values->>'postalCode',g.postal_code),city=coalesce(c.new_values->>'city',g.city),updated_by=c.created_by,updated_at=stamp
  WHERE g.id=c.grid_owner_id;
 END IF;
 UPDATE gridex_grid_owner_address.changes SET applied_at=stamp,failed_at=NULL,failed_state=NULL,old_values=before WHERE id=c.id;
 -- En tidigare ändring av samma mejladress som inte gick att spara är inte längre aktuell.
 IF mail IS NOT NULL THEN
  UPDATE gridex_grid_owner_address.changes x SET replaced_at=stamp WHERE x.grid_owner_id=c.grid_owner_id AND x.kind='contact' AND x.failed_at IS NOT NULL
   AND num_nonnulls(x.applied_at,x.undone_at,x.replaced_at)=0 AND x.new_values ? 'email' AND (x.valid_from,x.created_at)<(c.valid_from,c.created_at)
   AND (c.purpose IS NULL OR c.purpose=x.purpose);
 END IF;
 INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values,metadata)
  VALUES(NULL,c.created_by,'grid_owners',c.grid_owner_id::text,'grid_owner_address_changed',before,c.new_values,
   jsonb_build_object('changeId',c.id,'validFrom',c.valid_from,'purpose',c.purpose,'sharedChannels',touched,'companyChannels',own));
END $$;

-- Körs av det befintliga jobbet var femte minut. Gör inget när inget har hänt.
CREATE FUNCTION public.ediel_apply_grid_owner_addresses_v1() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='5s' AS $$
DECLARE c record; at_registry text; applied integer:=0; failed integer:=0; replaced integer:=0;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role' THEN
  RAISE EXCEPTION 'grid_owner_address_service_required' USING ERRCODE='42501'; END IF;
 -- Ordningen är datum och sedan när ändringen skrevs, så att den senaste vinner.
 FOR c IN SELECT x.id,x.kind,x.grid_owner_id,x.old_values,x.new_values FROM gridex_grid_owner_address.changes x
  WHERE num_nonnulls(x.applied_at,x.undone_at,x.replaced_at)=0 AND (x.kind='receiving' OR gridex_grid_owner_address.starts_at_v1(x.valid_from)<=clock_timestamp())
  ORDER BY x.valid_from,x.created_at LIMIT 200
 LOOP
  IF c.kind='contact' THEN
   BEGIN PERFORM gridex_grid_owner_address.apply_contact_v1(c.id); applied:=applied+1;
   EXCEPTION WHEN OTHERS THEN
    -- Avbrott och låskrockar prövas igen utan larm. Övriga fel sparas och larmar.
    IF left(SQLSTATE,2) IN ('08','40','53','57','58','XX') OR SQLSTATE='55P03' THEN RAISE; END IF;
    UPDATE gridex_grid_owner_address.changes SET failed_at=coalesce(failed_at,clock_timestamp()),failed_state=SQLSTATE WHERE id=c.id; failed:=failed+1;
   END;
   CONTINUE;
  END IF;
  at_registry:=gridex_grid_owner_address.registry_address_v1(c.grid_owner_id);
  IF at_registry IS NULL THEN CONTINUE; END IF;
  IF at_registry=c.new_values->>'receivingAddress' THEN
   -- Klar först när registrets väg är kontrollerad och öppen. Den vanliga kedjan flyttar alla bolag dit.
   UPDATE gridex_grid_owner_address.changes x SET applied_at=clock_timestamp() WHERE x.id=c.id AND EXISTS(SELECT FROM public.grid_owners g
    JOIN public.platform_actor_routes r ON r.actor_id=g.platform_market_actor_id AND r.party_id=g.ediel_id AND r.environment='production'
     AND r.message_family='PRODAT' AND r.registry_market='EL' AND r.status='active' AND r.is_verified
     AND lower(btrim(r.communication_address))=at_registry WHERE g.id=c.grid_owner_id);
   IF FOUND THEN applied:=applied+1;
    INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values,metadata)
     SELECT NULL,x.created_by,'grid_owners',x.grid_owner_id::text,'grid_owner_address_changed',x.old_values,x.new_values,
      jsonb_build_object('changeId',x.id,'validFrom',x.valid_from) FROM gridex_grid_owner_address.changes x WHERE x.id=c.id;
   END IF;
  ELSIF at_registry IS DISTINCT FROM c.old_values->>'receivingAddress' THEN
   -- En ny fil med en annan ny adress. Samma värde som förut i en ny fil ändrar inget.
   UPDATE gridex_grid_owner_address.changes SET replaced_at=clock_timestamp() WHERE id=c.id; replaced:=replaced+1;
  END IF;
 END LOOP;
 RETURN jsonb_build_object('applied',applied,'failed',failed,'replaced',replaced);
END $$;

CREATE FUNCTION gridex_grid_owner_address.require_super_admin_v1(p_actor uuid) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF gridex_ediel_readiness.actor_is_super_admin_v1(p_actor) IS NOT TRUE THEN
  RAISE EXCEPTION 'grid_owner_address_forbidden' USING ERRCODE='42501'; END IF;
END $$;

CREATE FUNCTION public.ediel_plan_grid_owner_address_v1(p_actor_user_id uuid,p_grid_owner_id uuid,p_valid_from date,p_purpose text,p_changes jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='5s' AS $$
DECLARE
 contact constant text[]:=ARRAY['email','contactName','phone','addressLine1','addressLine2','postalCode','city'];
 mail_form constant text:='^[^[:space:]@<>(),;:"]+@[^[:space:]@<>(),;:"]+\.[^[:space:]@<>(),;:"]+$';
 today date:=(clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date; clean jsonb; part jsonb; k text; mode text; who record; out_ids jsonb:='[]'; made uuid; prior record; basis text;
BEGIN
 PERFORM gridex_grid_owner_address.require_super_admin_v1(p_actor_user_id);
 IF p_valid_from IS NULL OR NOT isfinite(p_valid_from) OR p_valid_from<today THEN RAISE EXCEPTION 'grid_owner_address_past_date'; END IF;
 IF p_valid_from>today+730 THEN RAISE EXCEPTION 'grid_owner_address_far_date'; END IF;
 IF jsonb_typeof(p_changes) IS DISTINCT FROM 'object' OR EXISTS(SELECT FROM jsonb_each(p_changes) e WHERE e.key<>ALL(contact||'receivingAddress'::text) OR jsonb_typeof(e.value)<>'string')
 THEN RAISE EXCEPTION 'grid_owner_address_invalid'; END IF;
 SELECT coalesce(jsonb_object_agg(e.key,CASE WHEN e.key IN ('email','receivingAddress') THEN lower(btrim(e.value,E' \t\r\n')) ELSE btrim(e.value,E' \t\r\n') END),'{}') INTO clean
 FROM jsonb_each_text(p_changes) e WHERE btrim(e.value,E' \t\r\n')<>'';
 IF clean='{}' THEN RAISE EXCEPTION 'grid_owner_address_empty'; END IF;
 IF EXISTS(SELECT FROM jsonb_each_text(clean) e WHERE length(e.value)>200 OR e.value ~ '[[:cntrl:]]'
   OR (e.key IN ('email','receivingAddress') AND e.value !~ mail_form)) THEN RAISE EXCEPTION 'grid_owner_address_invalid'; END IF;
 IF clean ? 'phone' AND clean->>'phone' !~ '^[0-9+() -]{5,30}$' THEN RAISE EXCEPTION 'grid_owner_address_invalid'; END IF;
 -- Ett lås per nätägare: två personer kan inte planera samma uppgift samtidigt.
 SELECT g.* INTO who FROM public.grid_owners g WHERE g.id=p_grid_owner_id AND g.company_id IS NULL AND g.environment='production' AND g.lifecycle_status<>'deprecated' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'grid_owner_address_owner_missing'; END IF;
 IF clean ? 'email' AND (EXISTS(SELECT FROM gridex_ediel_readiness.manual_contact_technical_addresses_v1 t WHERE t.address=clean->>'email') OR clean->>'email'=clean->>'receivingAddress')
 THEN RAISE EXCEPTION 'grid_owner_address_technical'; END IF;
 IF clean ? 'receivingAddress' THEN
  basis:=gridex_grid_owner_address.registry_address_v1(p_grid_owner_id);
  IF basis IS NULL OR clean->>'receivingAddress' ~ '@ediel\.se$'
   OR EXISTS(SELECT FROM public.ediel_mailboxes m WHERE lower(btrim(m.email_address))=clean->>'receivingAddress')
  THEN RAISE EXCEPTION 'grid_owner_address_receiving_invalid'; END IF;
  IF basis=clean->>'receivingAddress' THEN RAISE EXCEPTION 'grid_owner_address_receiving_same'; END IF;
 END IF;
 FOREACH mode IN ARRAY ARRAY['contact','receiving'] LOOP
  part:=CASE mode WHEN 'contact' THEN clean-'receivingAddress' ELSE clean-contact END;
  IF part='{}' THEN CONTINUE; END IF;
  SELECT x.id,x.new_values,x.purpose,x.valid_from INTO prior FROM gridex_grid_owner_address.changes x
  WHERE x.grid_owner_id=p_grid_owner_id AND x.kind=mode AND num_nonnulls(x.applied_at,x.undone_at,x.replaced_at)=0
   AND (mode='receiving' OR x.valid_from=p_valid_from OR x.failed_at IS NOT NULL) AND x.new_values ?| ARRAY(SELECT jsonb_object_keys(part))
  ORDER BY x.created_at DESC LIMIT 1;
  IF FOUND THEN
   -- Ett dubbelklick ger samma svar. En annan uppgift för samma datum kräver att den första ångras.
   IF prior.new_values=part AND prior.valid_from=p_valid_from AND prior.purpose IS NOT DISTINCT FROM (CASE WHEN part ? 'email' THEN p_purpose END) THEN out_ids:=out_ids||to_jsonb(prior.id); CONTINUE; END IF;
   RAISE EXCEPTION 'grid_owner_address_already_planned';
  END IF;
  INSERT INTO gridex_grid_owner_address.changes(grid_owner_id,kind,valid_from,purpose,new_values,old_values,created_by)
  VALUES(p_grid_owner_id,mode,p_valid_from,CASE WHEN part ? 'email' THEN p_purpose END,part,
   gridex_grid_owner_address.old_values_v1(p_grid_owner_id,mode,CASE WHEN part ? 'email' THEN p_purpose END,part),p_actor_user_id) RETURNING id INTO made;
  INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values,metadata)
   SELECT NULL,p_actor_user_id,'grid_owners',p_grid_owner_id::text,'grid_owner_address_planned',x.old_values,x.new_values,
    jsonb_build_object('changeId',x.id,'validFrom',x.valid_from,'purpose',x.purpose) FROM gridex_grid_owner_address.changes x WHERE x.id=made;
  -- En tidigare ändring vars datum har kommit sparas före den nya, så att den senaste vinner.
  IF mode='contact' THEN
   FOR prior IN SELECT x.id FROM gridex_grid_owner_address.changes x WHERE x.grid_owner_id=p_grid_owner_id AND x.kind='contact' AND x.failed_at IS NULL
     AND num_nonnulls(x.applied_at,x.undone_at,x.replaced_at)=0 AND gridex_grid_owner_address.starts_at_v1(x.valid_from)<=clock_timestamp()
    ORDER BY x.valid_from,x.created_at LOOP PERFORM gridex_grid_owner_address.apply_contact_v1(prior.id); END LOOP;
  END IF;
  out_ids:=out_ids||to_jsonb(made);
 END LOOP;
 RETURN jsonb_build_object('changeIds',out_ids);
END $$;

CREATE FUNCTION public.ediel_undo_grid_owner_address_v1(p_actor_user_id uuid,p_change_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='5s' AS $$
DECLARE c gridex_grid_owner_address.changes%ROWTYPE;
BEGIN
 PERFORM gridex_grid_owner_address.require_super_admin_v1(p_actor_user_id);
 SELECT * INTO c FROM gridex_grid_owner_address.changes WHERE id=p_change_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'grid_owner_address_missing'; END IF;
 IF c.undone_at IS NOT NULL THEN RETURN true; END IF;
 -- En kontaktändring vars datum har kommit används redan. Då krävs en ny ändring.
 IF num_nonnulls(c.applied_at,c.replaced_at)>0 OR (c.kind='contact' AND c.failed_at IS NULL AND gridex_grid_owner_address.starts_at_v1(c.valid_from)<=clock_timestamp())
 THEN RAISE EXCEPTION 'grid_owner_address_in_force'; END IF;
 UPDATE gridex_grid_owner_address.changes SET undone_at=clock_timestamp(),undone_by=p_actor_user_id WHERE id=c.id;
 INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values,metadata)
  VALUES(NULL,p_actor_user_id,'grid_owners',c.grid_owner_id::text,'grid_owner_address_undone',c.old_values,c.new_values,
   jsonb_build_object('changeId',c.id,'validFrom',c.valid_from,'purpose',c.purpose));
 RETURN true;
END $$;

-- Nätägarna att välja bland, och för en vald nätägare det som gäller, det planerade och historiken.
CREATE FUNCTION public.ediel_grid_owner_address_view_v1(p_actor_user_id uuid,p_grid_owner_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM gridex_grid_owner_address.require_super_admin_v1(p_actor_user_id);
 RETURN jsonb_build_object(
  'owners',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',g.id,'name',g.name,'edielId',g.ediel_id) ORDER BY lower(g.name),g.id),'[]') FROM public.grid_owners g
   WHERE g.company_id IS NULL AND g.environment='production' AND g.lifecycle_status<>'deprecated' AND g.is_active AND NOT g.excluded_from_electricity_scope),
  'current',gridex_grid_owner_address.current_v1(p_grid_owner_id),
  'ownAddressCompanies',(SELECT count(DISTINCT c.company_id) FROM public.grid_owner_contact_channels c
   WHERE c.grid_owner_id=p_grid_owner_id AND c.company_id IS NOT NULL AND NOT EXISTS(SELECT FROM public.grid_owner_contact_channels s
    WHERE s.grid_owner_id=c.grid_owner_id AND s.channel_type=c.channel_type AND s.company_id IS NULL AND lower(btrim(s.email))=lower(btrim(c.email)))),
  'changes',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'gridOwnerId',c.grid_owner_id,'name',g.name,'kind',c.kind,'validFrom',c.valid_from,'purpose',c.purpose,
     'newValues',c.new_values,'oldValues',c.old_values,'by',coalesce(nullif(btrim(u.full_name),''),'Okänd person'),'at',c.created_at,
     'state',CASE WHEN c.undone_at IS NOT NULL THEN 'undone' WHEN c.applied_at IS NOT NULL THEN 'applied' WHEN c.replaced_at IS NOT NULL THEN 'replaced' WHEN c.failed_at IS NOT NULL THEN 'failed' ELSE 'planned' END,
     'endedAt',coalesce(c.undone_at,c.applied_at,c.replaced_at),'certificate',c.certificate_result,
     'undoable',num_nonnulls(c.applied_at,c.undone_at,c.replaced_at)=0 AND (c.kind='receiving' OR c.failed_at IS NOT NULL OR gridex_grid_owner_address.starts_at_v1(c.valid_from)>clock_timestamp()))
     ORDER BY c.created_at DESC,c.id),'[]')
   FROM (SELECT * FROM gridex_grid_owner_address.changes x WHERE num_nonnulls(x.applied_at,x.undone_at,x.replaced_at)=0 OR x.grid_owner_id=p_grid_owner_id ORDER BY x.created_at DESC LIMIT 200) c
   JOIN public.grid_owners g ON g.id=c.grid_owner_id LEFT JOIN public.user_profiles u ON u.id=c.created_by));
END $$;

-- Nya mottagningsadresser att slå upp i certifikatkatalogen, högst en gång per dygn, med utfärdarna som är godkända.
CREATE FUNCTION public.ediel_grid_owner_address_checks_v1() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('items',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'address',c.new_values->>'receivingAddress',
    'from',greatest(gridex_grid_owner_address.starts_at_v1(c.valid_from),clock_timestamp()))),'[]') FROM (
   SELECT * FROM gridex_grid_owner_address.changes x WHERE x.kind='receiving' AND num_nonnulls(x.applied_at,x.undone_at,x.replaced_at)=0
    AND (x.certificate_tried_at IS NULL OR x.certificate_tried_at<clock_timestamp()-interval '20 hours') ORDER BY x.certificate_tried_at NULLS FIRST,x.valid_from LIMIT 5) c),
  -- Registret har nu den planerade adressen. Certifikaten för den gamla byts mot katalogens svar för den nya.
  'moves',(SELECT coalesce(jsonb_agg(jsonb_build_object('actorUserId',m.created_by,'companyId',m.company,'receiverEdielId',m.ediel_id)),'[]') FROM (
   SELECT x.created_by,g.ediel_id,(SELECT k.id FROM public.companies k WHERE k.status='active' AND k.is_active AND NOT k.is_paused ORDER BY k.created_at,k.id LIMIT 1) company
   FROM gridex_grid_owner_address.changes x JOIN public.grid_owners g ON g.id=x.grid_owner_id
   WHERE x.kind='receiving' AND x.applied_at>clock_timestamp()-interval '3 days' AND gridex_ediel_readiness.actor_is_super_admin_v1(x.created_by)
   ORDER BY x.applied_at LIMIT 5) m WHERE m.company IS NOT NULL),
  'issuers',(SELECT coalesce(jsonb_agg(gridex_certificate_trust.root_pem_v1(d.root_der) ORDER BY d.version),'[]') FROM gridex_certificate_trust.current_issuers_v1() d))
$$;
CREATE FUNCTION public.ediel_grid_owner_address_checked_v1(p_change_id uuid,p_result text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='5s' AS $$
BEGIN
 IF (p_result IN ('usable','missing','unusable','unavailable')) IS NOT TRUE THEN RAISE EXCEPTION 'grid_owner_address_invalid'; END IF;
 UPDATE gridex_grid_owner_address.changes c SET certificate_tried_at=clock_timestamp(),
  certificate_checked_at=CASE WHEN p_result='unavailable' THEN c.certificate_checked_at ELSE clock_timestamp() END,
  certificate_result=CASE WHEN p_result='unavailable' THEN c.certificate_result ELSE p_result END
 WHERE c.id=p_change_id AND c.kind='receiving' AND num_nonnulls(c.applied_at,c.undone_at,c.replaced_at)=0;
 RETURN FOUND;
END $$;

-- Ägaren larmas från fjorton dagar före datumet tills det är löst. Ett nytt larm när hindret byter och när datumet har kommit.
CREATE FUNCTION gridex_grid_owner_address.alarms_v1() RETURNS TABLE(event_key text,kind text,occurred_at timestamptz,due_at timestamptz)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT concat_ws(':','grid-owner-address',c.id,s.state,CASE WHEN t.starts<=clock_timestamp() THEN 'late' ELSE 'soon' END),'grid_owner_address_'||s.state,clock_timestamp(),t.starts
 FROM gridex_grid_owner_address.changes c CROSS JOIN LATERAL (SELECT gridex_grid_owner_address.starts_at_v1(c.valid_from) starts) t
 CROSS JOIN LATERAL (SELECT CASE WHEN c.kind='contact' THEN CASE WHEN c.failed_at IS NOT NULL THEN 'failed' END
   WHEN t.starts>clock_timestamp()+interval '14 days' THEN NULL
   WHEN c.certificate_result IN ('missing','unusable') THEN 'certificate'
   WHEN c.certificate_result IS NULL THEN CASE WHEN c.created_at<clock_timestamp()-interval '24 hours' OR c.certificate_tried_at IS NOT NULL THEN 'unchecked' END
   ELSE 'registry' END state) s
 WHERE num_nonnulls(c.applied_at,c.undone_at,c.replaced_at)=0 AND s.state IS NOT NULL
$$;
DO $patch$
DECLARE body text; marker constant text:=E'\n$function$';
BEGIN
 body:=pg_get_functiondef('public.gridex_ops_alarm_mail_queue_v1()'::regprocedure);
 IF cardinality(string_to_array(body,marker))<>2 THEN RAISE EXCEPTION 'alarm_mail_queue_predecessor_required'; END IF;
 EXECUTE replace(body,marker,$add$
 UNION ALL
 -- En planerad adress för en nätägare kan inte användas. Gäller hela plattformen och nämner ingen adress.
 SELECT a.event_key,a.kind,NULL::uuid,NULL::text,'production'::text,a.occurred_at,a.due_at,'/admin/network-owners#natagarens-uppgifter'::text,s.sending_company_id,s.recipient_email,true
 FROM gridex_grid_owner_address.alarms_v1() a LEFT JOIN public.ops_alarm_mail_settings s ON s.id
 WHERE NOT EXISTS(SELECT FROM public.ops_alarm_mails m WHERE m.event_key=a.event_key)$add$||marker);
END $patch$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA gridex_grid_owner_address FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.ediel_apply_grid_owner_addresses_v1(),public.ediel_plan_grid_owner_address_v1(uuid,uuid,date,text,jsonb),
 public.ediel_undo_grid_owner_address_v1(uuid,uuid),public.ediel_grid_owner_address_view_v1(uuid,uuid),
 public.ediel_grid_owner_address_checks_v1(),public.ediel_grid_owner_address_checked_v1(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_apply_grid_owner_addresses_v1(),public.ediel_plan_grid_owner_address_v1(uuid,uuid,date,text,jsonb),
 public.ediel_undo_grid_owner_address_v1(uuid,uuid),public.ediel_grid_owner_address_view_v1(uuid,uuid),
 public.ediel_grid_owner_address_checks_v1(),public.ediel_grid_owner_address_checked_v1(uuid,text) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
