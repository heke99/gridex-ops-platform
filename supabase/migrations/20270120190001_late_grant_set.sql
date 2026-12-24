-- r4456: NY.46, NY.42. Same proof shape for storage and ACK replay.
-- The local deadline can precede the end reported by the network.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

DO $grant_set$
DECLARE
 target regprocedure := 'gridex_ediel_ack_replay.current_service_grant_set_v2(uuid,text,jsonb,text,text,text,timestamptz,timestamptz,jsonb,uuid[])'::regprocedure;
 original text;
 definition text;
 properties jsonb;
 revised text;
 grant_filter constant text := $old$x.status='active' AND x.revoked_at IS NULL AND x.valid_from<=now() AND (x.valid_to IS NULL OR now()<x.valid_to)$old$;
 assessment_filter constant text := $old$OR public.ediel_service_assignment_assessment_v1(c,a.id)->>'status' IS DISTINCT FROM 'authorized'$old$;
 permission_filter constant text := $old$p.status IN('active','approved','partially_approved')$old$;
 site_filter constant text := $old$x.status IN('approved','active')$old$;
 append_candidate constant text := 'candidates:=array_append(candidates,candidate);';
 evidence_start constant text := 'SELECT coalesce(jsonb_agg(gridex_ediel_services.evidence_receipt_row_v1(e)';
BEGIN
 SELECT p.prosrc, pg_get_functiondef(p.oid), to_jsonb(p)-'prosrc'
 INTO STRICT original, definition, properties FROM pg_proc p WHERE p.oid=target;
 -- 20261001015846 plus evidence_receipt_row_v1 from 20261001043917.
 IF encode(sha256(convert_to(original,'UTF8')),'hex') <> '09e3274bcb4a7ddb992676171f1328adca5b6902684aa39b017a8df7283a3065'
    OR cardinality(string_to_array(original,grant_filter)) <> 2
    OR cardinality(string_to_array(original,assessment_filter)) <> 2
    OR cardinality(string_to_array(original,permission_filter)) <> 2
    OR cardinality(string_to_array(original,site_filter)) <> 3
    OR cardinality(string_to_array(original,append_candidate)) <> 2
    OR cardinality(string_to_array(original,evidence_start)) <> 2 THEN
   RAISE EXCEPTION 'late_grant_set_definition_changed';
 END IF;
 -- Defer current status checks until the exact linked site is known. The
 -- provider, profile, product, customer, DSO and captured IDs still bind.
 revised := replace(original,'DECLARE candidate uuid;', $new$DECLARE candidate uuid;
 local_stop timestamptz;
 dgi boolean := (ctx->>'applicationReference' IN ('23-DGI-E66-T','23-DGI-E66-S')) IS TRUE;
$new$);
 revised := replace(revised,grant_filter,$new$(
     (x.status='active' AND x.revoked_at IS NULL AND x.valid_from<=now() AND (x.valid_to IS NULL OR now()<x.valid_to))
     OR (dgi AND x.status IN ('active','revoked','expired') AND x.valid_from<=now())
   )$new$);
 revised := replace(revised,assessment_filter,'');
 revised := replace(revised,permission_filter,$new$p.status IN('active','approved','partially_approved','ended')$new$);
 revised := replace(revised,site_filter,$new$x.status IN('approved','active','ended')$new$);
 revised := replace(revised,append_candidate,'');
 revised := replace(revised,evidence_start,$new$IF dgi THEN local_stop:=gridex_ediel_services.local_stop_v1(a,g); END IF;
   IF g.status='active' AND g.revoked_at IS NULL AND g.valid_from<=now() AND (g.valid_to IS NULL OR now()<g.valid_to)
      AND p.status IN('active','approved','partially_approved') AND site.status IN('active','approved')
      AND (local_stop IS NULL OR (local_stop>now() AND v_period_end<=local_stop)) THEN
     IF public.ediel_service_assignment_assessment_v1(c,a.id)->>'status' IS DISTINCT FROM 'authorized' THEN CONTINUE; END IF;
   ELSIF NOT dgi OR gridex_ediel_services.late_value_scope_v1(c,p.id,site.id,v_period_start,v_period_end,g.id) IS NOT TRUE THEN
     CONTINUE;
   END IF;
   candidates:=array_append(candidates,candidate);
   $new$ || evidence_start);
 EXECUTE replace(definition,original,revised);
 IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=target AND p.prosrc=revised AND to_jsonb(p)-'prosrc'=properties) THEN
   RAISE EXCEPTION 'late_grant_set_properties_changed';
 END IF;
END $grant_set$;
COMMIT;
