-- r4456: 12.1. Limit journal verification to the referenced Z13.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

DO $patch$
DECLARE
 target regprocedure := 'gridex_received_sources.apply_permission_group_v1(uuid,uuid,uuid,uuid,jsonb,uuid,jsonb,boolean)';
 original text;
 revised text;
 properties jsonb;
 selection constant text := $old$ SELECT array_agg(mp.id ORDER BY mp.id) INTO ids FROM public.metering_permissions mp
 JOIN public.ediel_messages z ON z.id=coalesce(mp.source_z13_message_id,mp.outbound_z13_message_id) AND z.company_id=mp.company_id AND z.environment=m.environment
 WHERE mp.company_id=m.company_id AND (p_expected_permission_id IS NULL OR mp.id=p_expected_permission_id)
 AND z.direction='outbound' AND gridex_received_sources.sent_source_is_current_v1(z) IS TRUE
 AND EXISTS(SELECT FROM jsonb_array_elements(wire->'objects') o WHERE nullif(o->>'li','') IS NOT NULL AND o->>'li'=mp.rff_li_reference);
$old$;
 scoped constant text := $new$ -- Materialize before reading the journal. Ordinary WHERE predicates can be
 -- reordered, including onto a scan of unrelated outbound messages.
 WITH candidates AS MATERIALIZED (
  SELECT mp.id, z AS source_message
  FROM public.metering_permissions mp
  JOIN public.ediel_messages z ON z.id=coalesce(mp.source_z13_message_id,mp.outbound_z13_message_id)
   AND z.company_id=mp.company_id AND z.environment=m.environment
  WHERE mp.company_id=m.company_id AND (p_expected_permission_id IS NULL OR mp.id=p_expected_permission_id)
   AND z.direction='outbound' AND z.message_family='PRODAT' AND z.message_code='Z13'
   AND EXISTS(SELECT FROM jsonb_array_elements(wire->'objects') o WHERE nullif(o->>'li','') IS NOT NULL AND o->>'li'=mp.rff_li_reference)
 )
 SELECT array_agg(c.id ORDER BY c.id) INTO ids FROM candidates c
 WHERE gridex_received_sources.sent_source_is_current_v1(c.source_message) IS TRUE;
$new$;
 lock_original constant text := $old$SELECT * INTO origin FROM public.ediel_messages WHERE id=coalesce(p.source_z13_message_id,p.outbound_z13_message_id) AND company_id=m.company_id FOR SHARE;$old$;
 lock_scoped constant text := $new$SELECT * INTO origin FROM public.ediel_messages WHERE id=coalesce(p.source_z13_message_id,p.outbound_z13_message_id)
  AND company_id=m.company_id AND environment=m.environment AND direction='outbound'
  AND message_family='PRODAT' AND message_code='Z13' FOR SHARE;$new$;
BEGIN
 SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT original,properties FROM pg_proc p WHERE oid=target;
 IF encode(sha256(convert_to(original,'UTF8')),'hex') IS DISTINCT FROM '6335223a412659c9556e036d1c09761727c25ef225fb6666cdf51ad76ec5235d'
    OR cardinality(string_to_array(original,selection))<>2
    OR cardinality(string_to_array(original,lock_original))<>2
 THEN RAISE EXCEPTION 'permission_z13_scope_predecessor_changed'; END IF;
 revised:=replace(replace(original,selection,scoped),lock_original,lock_scoped);
 EXECUTE replace(pg_get_functiondef(target),original,revised);
 IF NOT EXISTS(SELECT FROM pg_proc p WHERE oid=target AND p.prosrc=revised
    AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='e1b5633c874c8f03b0ba592b3e42af612fb9f764c46ebf804e85dd51951ddc48'
    AND to_jsonb(p)-'prosrc'=properties)
 THEN RAISE EXCEPTION 'permission_z13_scope_postimage_changed'; END IF;
END $patch$;
COMMIT;
