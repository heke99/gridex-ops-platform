-- Vid godkännandet skapas alla kvittensvägar på en gång, men bara en del hinner
-- öppnas innan bolaget är i drift. En väg som vi har skapat och som ingen har
-- rört räknades då som stängd, så nätägarens väg kunde aldrig öppnas.
-- En sådan väg prövas nu med samma kontroller som en ny. En väg som har varit
-- öppen, som en kontroll har nekat eller som någon har ändrat förblir stängd.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

-- Historiken skrivs av databasen vid varje ändring. Den enda sparade versionen
-- ska vara den som skapades stängd. Saknas den är svaret nej.
CREATE FUNCTION gridex_ediel_readiness.reply_route_untouched_v1(p_company_id uuid,p_profile_id uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM public.ediel_route_profiles p
  JOIN public.communication_routes r ON r.id=p.communication_route_id AND r.company_id=p.company_id
  JOIN public.ediel_route_history h ON h.route_profile_id=p.id AND h.company_id=p.company_id AND h.route_version=p.route_version
  WHERE p.id=p_profile_id AND p.company_id=p_company_id AND p.environment='production' AND p.message_family='EDIEL_ACK' AND p.is_active
   AND NOT p.is_enabled AND NOT p.is_production_ready AND p.production_mode='disabled'
   AND p.metadata->>'materialized_from'='ediel_reply_routes'
   AND NOT p.metadata ?| ARRAY['replyRouteBlockers','replyRouteCheckedAt','replyRouteOpenedAt','movedToPlatformActorRouteId','quarantineReason']
   AND NOT r.is_active AND r.route_scope='ediel_ack' AND r.updated_at=r.created_at
   AND p.route_version=1 AND h.change_reason='created'
   AND h.snapshot->'is_enabled'='false' AND h.snapshot->'is_production_ready'='false' AND h.snapshot->>'production_mode'='disabled'
   AND h.snapshot->'metadata'=p.metadata AND to_jsonb(p)@>(h.snapshot-ARRAY['updated_at','updated_by'])
   AND NOT EXISTS(SELECT FROM public.ediel_route_history x WHERE x.route_profile_id=p.id AND x.id<>h.id)
   AND NOT EXISTS(SELECT FROM public.audit_logs a WHERE a.company_id=p.company_id AND a.entity_id=p.id::text
    AND a.action='ediel.reply_route_opened'));
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.reply_route_untouched_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE
 fn oid:='gridex_ediel_readiness.open_verified_grid_owner_reply_v1(uuid,uuid,uuid,text,jsonb)'::regprocedure;
 definition text:=pg_get_functiondef(fn); change record;
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=fn) IS DISTINCT FROM 'df296a7c568f897af08885e67d78c18c' THEN
  RAISE EXCEPTION 'open_prepared_reply_routes_source_changed';
 END IF;
 FOR change IN SELECT * FROM (VALUES
  ($a$IF t.state<>'missing' OR EXISTS(SELECT FROM public.ediel_route_profiles x
  WHERE x.company_id=p_company_id$a$,
   $a$IF (t.state='missing' OR (t.state='closed' AND gridex_ediel_readiness.reply_route_untouched_v1(p_company_id,t.profile_id))) IS NOT TRUE
  OR EXISTS(SELECT FROM public.ediel_route_profiles x
  WHERE x.company_id=p_company_id AND x.id IS DISTINCT FROM t.profile_id$a$),
  ($a$
 v_route_name:=concat_ws(' ','Kvittens'$a$,
   $a$
 -- Vår orörda väg finns redan. Den låses och prövas av samma kontroll som en ny.
 IF t.state='closed' THEN
  RETURN public.ediel_release_reply_route_v1(p_approver,p_company_id,t.profile_id,1,v_smtp_from,smtp_host,smtp_port)->>'status'='opened';
 END IF;
 v_route_name:=concat_ws(' ','Kvittens'$a$)
 ) change(anchor,replacement) LOOP
  IF (length(definition)-length(replace(definition,change.anchor,'')))/length(change.anchor)<>1 THEN
   RAISE EXCEPTION 'open_prepared_reply_routes_source_unexpected';
  END IF;
  definition:=replace(definition,change.anchor,change.replacement);
 END LOOP;
 EXECUTE definition;
END $migration$;

COMMIT;
