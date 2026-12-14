-- Kvarvarande filrader i gallringskön per bolag (granskning av #1431).
--
-- gridex_customer_data_purge_file_queue_v1 (20261205100000) returnerar bara rader
-- som filjobbet får ta nu. Den döljer rader med attempts >= p_max_attempts och
-- rader i 'deleting' med en lease som inte gått ut (eller saknar lease). Den
-- schemalagda gallringen kan därför inte avgöra fullständighet ur kön: efter fyra
-- misslyckade försök ligger filen kvar medan kön är tom.
--
-- Denna funktion räknar (endast antal, inga id eller sökvägar) bolagets rader som
-- ännu inte är raderade eller blockerade: status pending, failed eller deleting.
--  - exhausted: attempts >= greatest(p_max_attempts, 1) (samma tak som kön)
--  - leased:    deleting med lease som inte gått ut, under taket
--  - stalled:   deleting utan lease, under taket (kön tar aldrig sådana rader)
-- Övriga kvarvarande rader returneras av kön med samma p_max_attempts.
-- Bolagsavgränsad: p_company_id är obligatoriskt och enda filtret. Läser bara.
-- Samma konventioner som kön: SECURITY DEFINER, tom search_path, endast service_role.
-- Den tillämpade köfunktionen ändras inte.
BEGIN;

CREATE FUNCTION public.gridex_customer_data_purge_file_outstanding_v1(p_company_id uuid, p_max_attempts integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE cap integer; result jsonb;
BEGIN
  IF p_company_id IS NULL OR p_max_attempts IS NULL THEN
    RAISE EXCEPTION 'customer_data_purge_invalid_arguments' USING ERRCODE = '22023';
  END IF;
  cap := greatest(p_max_attempts, 1);
  SELECT jsonb_build_object(
    'outstanding', count(*),
    'exhausted', count(*) FILTER (WHERE q.attempts >= cap),
    'leased', count(*) FILTER (WHERE q.attempts < cap AND q.status = 'deleting' AND q.lease_expires_at > now()),
    'stalled', count(*) FILTER (WHERE q.attempts < cap AND q.status = 'deleting' AND q.lease_expires_at IS NULL))
  INTO result
  FROM public.customer_data_purge_storage_queue q
  WHERE q.company_id = p_company_id
    AND q.status IN ('pending', 'failed', 'deleting');
  RETURN result;
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_customer_data_purge_file_outstanding_v1(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_customer_data_purge_file_outstanding_v1(uuid, integer) TO service_role;

COMMIT;
