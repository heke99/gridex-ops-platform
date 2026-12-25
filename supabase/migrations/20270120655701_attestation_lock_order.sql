-- Samma låsordning överallt: bolaget först, intyget sedan. Annars kan två samtidiga anrop på samma bolag låsa varandra.
BEGIN;
CREATE OR REPLACE FUNCTION gridex_ediel_readiness.sync_attestations_v1(p_company_id uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE a gridex_ediel_readiness.production_attestations%rowtype; s jsonb; c jsonb; diff jsonb; bound jsonb; added jsonb; item text; who uuid; ended integer:=0;
BEGIN
 -- Bolagsraden låses före intyget, i samma ordning som tryck, återtagande och aktivering.
 PERFORM FROM public.companies k WHERE (p_company_id IS NULL OR k.id=p_company_id)
  AND EXISTS(SELECT FROM gridex_ediel_readiness.production_attestations x WHERE x.company_id=k.id AND x.ended_at IS NULL) ORDER BY k.id FOR NO KEY UPDATE;
 FOR a IN SELECT x.* FROM gridex_ediel_readiness.production_attestations x WHERE x.ended_at IS NULL AND (p_company_id IS NULL OR x.company_id=p_company_id) ORDER BY x.company_id,x.id FOR UPDATE LOOP
  s:=gridex_ediel_readiness.attestation_state_v1(a.company_id,a.actor_role,a.message_family);c:=s->'current';diff:=s->'different';bound:=a.identity;added:='[]';
  -- Innan bolaget är i drift läggs rutterna upp. En ny subadress till samma id hör då till det som ska fyllas i.
  IF a.settled_at IS NULL AND diff ? 'unbEdielIds' AND NOT diff ? 'unbId' THEN
   diff:=diff-'unbEdielIds';bound:=bound||jsonb_build_object('unbEdielIds',(SELECT jsonb_agg(DISTINCT v) FROM jsonb_array_elements((a.identity->'unbEdielIds')||(c->'unbEdielIds')) v));
   added:=added||jsonb_build_array(jsonb_build_object('key','unbEdielIds','value',bound->'unbEdielIds'));
  END IF;
  IF jsonb_array_length(diff)>0 THEN
   PERFORM gridex_ediel_readiness.end_attestation_v1(a.id,NULL,CASE WHEN diff ? 'actorRole' THEN 'Rollen finns inte längre i produktion.' WHEN diff ? 'edielAddresses' THEN 'Ediel-adressen har ändrats.'
     WHEN diff ? 'legalEdielId' THEN 'Bolagets Ediel-id har ändrats.' ELSE 'Ombudet eller id i UNB har ändrats.' END||' Nytt intyg krävs.');
   ended:=ended+1;CONTINUE;
  END IF;
  FOREACH item IN ARRAY ARRAY['transportAgentEdielId','unbId','unbEdielIds','edielAddresses','systemName'] LOOP
   IF bound ? item OR NOT c ? item THEN CONTINUE; END IF;
   bound:=bound||jsonb_build_object(item,c->item);
   IF item='systemName' THEN bound:=bound||jsonb_build_object('systemVersion',c->'systemVersion'); END IF;
   added:=added||jsonb_build_array(jsonb_build_object('key',item,'value',c->item));
  END LOOP;
  IF jsonb_array_length(added)>0 THEN
   SELECT jsonb_agg(v||jsonb_build_object('boundAt',clock_timestamp(),'registeredBy',CASE v->>'key'
      WHEN 'edielAddresses' THEN (SELECT coalesce(b.updated_by,b.created_by) FROM public.ediel_mailboxes b WHERE b.environment='production' AND b.is_active AND (b.company_id=a.company_id OR b.company_id IS NULL)
        AND v->'value' ? lower(btrim(b.email_address)) ORDER BY b.company_id NULLS LAST,b.updated_at DESC LIMIT 1)
      WHEN 'systemName' THEN (SELECT g.system_changed_by FROM public.ediel_new_business_gate_settings g)
      ELSE (SELECT coalesce(r.updated_by,r.created_by) FROM public.ediel_route_profiles r WHERE r.company_id=a.company_id AND r.environment='production' ORDER BY r.updated_at DESC,r.id LIMIT 1) END)) INTO added
    FROM jsonb_array_elements(added) v;
   UPDATE gridex_ediel_readiness.production_attestations x SET identity=bound,bindings=x.bindings||added WHERE x.id=a.id;
   SELECT (v->>'registeredBy')::uuid INTO who FROM jsonb_array_elements(added) v WHERE v->>'registeredBy' IS NOT NULL LIMIT 1;
   INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata) VALUES(a.company_id,who,'ediel_production_attestation',a.id::text,'ediel_production_attestation_value_bound',
    jsonb_build_object('actorRole',a.actor_role,'messageFamily',a.message_family,'added',added));
  END IF;
  -- Ett bolag som redan är i drift utan låst avsändarprofil väntar inte på något.
  IF a.settled_at IS NULL AND EXISTS(SELECT FROM public.ediel_production_state p WHERE p.company_id=a.company_id AND p.state='live' AND p.first_live_send_approved_at IS NOT NULL)
   AND NOT EXISTS(SELECT FROM public.ediel_actor_settings k WHERE k.company_id=a.company_id AND k.environment='production' AND k.is_active
     AND gridex_ediel_readiness.new_business_role_v1(k.actor_role)=a.actor_role AND k.production_send_lock_enabled AND NOT k.first_production_send_approved) THEN
   UPDATE gridex_ediel_readiness.production_attestations x SET settled_at=clock_timestamp() WHERE x.id=a.id;
  END IF;
 END LOOP;
 RETURN ended;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.sync_attestations_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
-- Samma sak när portalens uppgifter stäms av och när systemet byts: bolagen låses först, i id-ordning. Båda låser samma bolag,
-- så att två byten av system efter varandra i samma transaktion aldrig tar låsen i olika ordning.
DO $patch$
DECLARE p record; body text;
BEGIN
 FOR p IN SELECT * FROM (VALUES
  ('gridex_ediel_readiness.reconcile_portal_identity_v1(uuid,boolean)',E'BEGIN\n FOR r IN SELECT x.* FROM public.ediel_agt_readiness x','(p_company_id IS NULL OR k.id=p_company_id) AND '),
  ('gridex_ediel_readiness.end_system_attestations_v1(text,text,text,uuid)',E'BEGIN\n FOR item IN SELECT x.id FROM gridex_ediel_readiness.production_attestations x','')
 ) v(signature,old_text,scope) LOOP
  body:=pg_get_functiondef(p.signature::regprocedure);
  IF (length(body)-length(replace(body,p.old_text,'')))/length(p.old_text)<>1 THEN RAISE EXCEPTION 'r4456_655701_unexpected_predecessor:%',p.signature; END IF;
  EXECUTE replace(body,p.old_text,E'BEGIN\n PERFORM FROM public.companies k WHERE '||p.scope||'(EXISTS(SELECT FROM public.ediel_agt_readiness x WHERE x.company_id=k.id)
  OR EXISTS(SELECT FROM gridex_ediel_readiness.production_attestations x WHERE x.company_id=k.id AND x.ended_at IS NULL)) ORDER BY k.id FOR NO KEY UPDATE;'||substr(p.old_text,6));
 END LOOP;
END $patch$;
COMMIT;
