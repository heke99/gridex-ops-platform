-- r4456: SV.05, SV.06. Match the received original before scheduling M11–M13.
DO $patch$
DECLARE
  target regprocedure := 'public.gridex_metering_series_candidates_v1(timestamptz,integer,uuid,uuid)';
  previous text := $old$s.message_code IN ('S03', 'E31') AND gridex_utilts_binding.area_series_may_be_share_v1$old$;
  replacement text := $new$s.message_code IN ('S03', 'E31')
       AND m.direction = 'inbound' AND m.message_family = 'UTILTS' AND m.message_code = s.message_code
       AND gridex_utilts_binding.area_series_may_be_share_v1$new$;
  definition text := pg_get_functiondef(target);
BEGIN
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid = target)
      IS DISTINCT FROM 'c5df86eebfa4bf3f0afe3200dd2b8c6012eb4a5fe8514664b7ddac9b13f816d6'
      OR position(previous IN definition) = 0 THEN
    RAISE EXCEPTION 'Unexpected metering series candidate definition';
  END IF;
  EXECUTE replace(definition, previous, replacement);
END
$patch$;
