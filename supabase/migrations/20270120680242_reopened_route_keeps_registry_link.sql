-- En stängd nätägarväg kunde förlora sin märkning i profilen och sedan öppnas igen utan att det räknades som en ändring.
-- Kopplingen till registret läses därför också ur kommunikationsvägen och bolagets koppling till nätägaren.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $patch$
DECLARE target regprocedure:='gridex_ediel_readiness.pending_own_changes_v1(uuid)'::regprocedure; body text:=pg_get_functiondef(target);
 old_text constant text:='JOIN public.platform_actor_routes p ON p.id::text=r.metadata->>''platform_actor_route_id''';
BEGIN
 IF cardinality(string_to_array(body,old_text))<>2 THEN RAISE EXCEPTION 'pending_own_changes_predecessor_required'; END IF;
 EXECUTE replace(body,old_text,$new$JOIN public.platform_actor_routes p ON p.id::text=r.metadata->>'platform_actor_route_id'
     OR EXISTS(SELECT FROM public.communication_routes cr WHERE cr.company_id=p_company_id AND cr.id=r.communication_route_id AND cr.auth_config->>'platform_actor_route_id'=p.id::text)
     OR EXISTS(SELECT FROM public.company_market_party_routes m WHERE m.company_id=p_company_id AND m.route_profile_id=r.id AND m.platform_actor_route_id=p.id)$new$);
END $patch$;
COMMIT;
