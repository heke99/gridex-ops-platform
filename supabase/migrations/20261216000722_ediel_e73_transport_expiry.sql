-- Match E73 source_scope (721) at the Stockholm calendar boundary.
-- Keep the existing function owner, grants, assignment and delivery checks.
DO $expiry$
DECLARE
  definition text := pg_get_functiondef(
    'gridex_utilts_binding.dgi_e73_authorized_v1(public.ediel_messages,uuid)'::regprocedure);
  previous text := '(i.valid_to IS NULL OR i.valid_to>=today)) IS DISTINCT FROM ARRAY[m.sender_ediel_id]';
BEGIN
  IF length(definition)-length(replace(definition,previous,'')) <> length(previous)
     OR position($date$today:=(checked_at AT TIME ZONE 'Europe/Stockholm')::date$date$ IN definition)=0 THEN
    RAISE EXCEPTION 'Unexpected E73 transport identifier validity predicate';
  END IF;
  EXECUTE replace(definition,previous,replace(previous,'>=today','>today'));
END $expiry$;
