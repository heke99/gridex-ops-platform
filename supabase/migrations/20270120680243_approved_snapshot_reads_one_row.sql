-- Varje ny väg sparar en bild av bolagets alla inställningar. Den bild som gällde söktes fram genom att varje sparad bild
-- packades upp, så varje ny väg tog längre tid än den förra. Svaren är desamma, men nu läses bilderna i ordning
-- och läsningen slutar vid den första som passar.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION gridex_ediel_readiness.nearest_snapshot_v1(p_company_id uuid,p_fields text[],p_newest boolean) RETURNS uuid
    LANGUAGE plpgsql STABLE SECURITY INVOKER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE v_id uuid;
BEGIN
 FOR v_id IN SELECT x.id FROM public.ediel_configuration_snapshots x WHERE x.company_id=p_company_id
  ORDER BY CASE WHEN p_newest THEN -x.snapshot_version ELSE x.snapshot_version END LOOP
  IF EXISTS(SELECT FROM public.ediel_configuration_snapshots x WHERE x.id=v_id AND x.payload ?& p_fields) THEN RETURN v_id; END IF;
 END LOOP;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.nearest_snapshot_v1(uuid,text[],boolean) FROM PUBLIC,anon,authenticated,service_role;

-- Stegen hålls isär så att databasen aldrig kan välja att packa upp alla bilder för att hitta en.
CREATE OR REPLACE FUNCTION gridex_ediel_readiness.approved_snapshot_v1(p_company_id uuid) RETURNS public.ediel_configuration_snapshots
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE v_id uuid; v_found public.ediel_configuration_snapshots%rowtype;
BEGIN
 SELECT r.configuration_snapshot_id INTO v_id FROM public.ediel_production_state s
  JOIN public.ediel_production_readiness_checks r ON r.id=s.readiness_check_id AND r.company_id=s.company_id WHERE s.company_id=p_company_id;
 SELECT x.* INTO v_found FROM public.ediel_configuration_snapshots x WHERE x.id=v_id;
 IF v_found.id IS NULL OR v_found.company_id IS DISTINCT FROM p_company_id OR (v_found.payload ? 'active_rule_packs') IS NOT TRUE THEN
  v_id:=gridex_ediel_readiness.nearest_snapshot_v1(p_company_id,ARRAY['active_rule_packs','own_fields_version'],false);
  SELECT x.* INTO v_found FROM public.ediel_configuration_snapshots x WHERE x.id=v_id;
 END IF;
 RETURN v_found;
END $$;

DO $patch$
DECLARE
 capture regprocedure:='public.canonical_capture_ediel_configuration_snapshot_v1_unchecked(uuid,uuid,text)'::regprocedure;
 pending regprocedure:='gridex_ediel_readiness.pending_own_changes_v1(uuid)'::regprocedure;
 change record; body text;
BEGIN
 FOR change IN SELECT * FROM (VALUES
  (1,capture,E'  where company_id = p_company_id and payload ? ''active_rule_packs''\n  order by snapshot_version desc\n  limit 1;',
   E'  where id = gridex_ediel_readiness.nearest_snapshot_v1(p_company_id, array[''active_rule_packs''], true);'),
  (2,pending,'WHERE x.company_id=p_company_id AND x.payload ? ''own_fields_version'' ORDER BY x.snapshot_version LIMIT 1',
   'WHERE x.id=gridex_ediel_readiness.nearest_snapshot_v1(p_company_id,ARRAY[''own_fields_version''],false)'),
  (3,pending,'WHERE x.company_id=p_company_id AND x.payload ? ''active_rule_packs'' ORDER BY x.snapshot_version DESC LIMIT 1',
   'WHERE x.id=gridex_ediel_readiness.nearest_snapshot_v1(p_company_id,ARRAY[''active_rule_packs''],true)')
 ) x(n,target,old_text,new_text) ORDER BY n LOOP
  body:=pg_get_functiondef(change.target);
  IF cardinality(string_to_array(body,change.old_text))<>2 THEN RAISE EXCEPTION 'approved_snapshot_predecessor_required:%',change.n; END IF;
  EXECUTE replace(body,change.old_text,change.new_text);
 END LOOP;
END $patch$;
COMMIT;
