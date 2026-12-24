-- r4456: NY.42, R5.15
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

-- Extend the locked beneficiary projection in place. The outer check lets the
-- request proceed to the locked site, where the delivery proof is evaluated
-- for the exact point, including when a sibling site is still active.
DO $history$
DECLARE
  target regprocedure := 'gridex_ediel_ack_replay.beneficiary_series_page_filtered_v2(uuid,uuid,uuid,bigint,text,uuid,text[],timestamptz,timestamptz,integer,timestamptz,uuid)';
  body text := pg_get_functiondef(target);
  permission_guard text := $old$(p.status in ('active','approved','partially_approved'))$old$;
  site_guard text := $old$x.status in ('approved','active')$old$;
BEGIN
  IF cardinality(string_to_array(body,permission_guard)) <> 2
    OR cardinality(string_to_array(body,site_guard)) <> 2
    OR position('gridex_ediel_ack_replay.permission_site_locked_v1(x.company_id,x.id) IS FALSE' in body) = 0
  THEN
    RAISE EXCEPTION 'metering_beneficiary_locked_projection_changed';
  END IF;

  body := replace(body,permission_guard,$new$(
    p.status IN ('active','approved','partially_approved')
    OR (p.status='ended' AND a.mode='VH')
  )$new$);
  body := replace(body,site_guard,$new$(
    (p.status IN ('active','approved','partially_approved') AND x.status IN ('approved','active'))
    OR (a.mode='VH' AND x.status='ended' AND x.end_at IS NOT NULL AND x.metadata->>'mode'='S18'
        AND gridex_ediel_services.vh_history_usable_v1(g.company_id,p.id,x.id) IS TRUE)
  )$new$);
  EXECUTE body;
END $history$;
COMMIT;
