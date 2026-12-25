-- r4456: 13.7b, NY.63, PM.10
-- Läsningen är STABLE och körs därför i en skrivskyddad transaktion av PostgREST. En avslutad leverans
-- efter vår egen Z08LK prövar det sända originalet med FOR SHARE, vilket då ger 25006 och ingen slutfaktura.
-- Den publika funktionen blir ett VOLATILE hölje. Själva läsningen är oförändrad och fortsatt STABLE,
-- så att underlag, priser och källor läses ur samma ögonblicksbild.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

DO $split$
DECLARE
 target constant regprocedure:='public.gridex_read_interval_pricing_snapshot_v1(uuid,uuid,timestamptz,timestamptz,text,text,jsonb)';
 before_body text;
BEGIN
 SELECT prosrc INTO STRICT before_body FROM pg_proc WHERE oid=target;
 IF encode(sha256(convert_to(before_body,'UTF8')),'hex')<>'cdd9b9fda0a14653b3bd891220be18cd200070960cd1c553684cfbbec9e31cba' OR (SELECT provolatile FROM pg_proc WHERE oid=target)<>'s'
 THEN RAISE EXCEPTION 'interval_pricing_snapshot_predecessor_changed'; END IF;
 ALTER FUNCTION public.gridex_read_interval_pricing_snapshot_v1(uuid,uuid,timestamptz,timestamptz,text,text,jsonb)
  SET SCHEMA gridex_billing_source;
 ALTER FUNCTION gridex_billing_source.gridex_read_interval_pricing_snapshot_v1(uuid,uuid,timestamptz,timestamptz,text,text,jsonb)
  RENAME TO read_interval_pricing_snapshot_v1;
 IF NOT EXISTS (SELECT FROM pg_proc WHERE oid=target::oid AND prosrc=before_body AND provolatile='s') THEN
  RAISE EXCEPTION 'interval_pricing_snapshot_read_changed'; END IF;
END $split$;
REVOKE ALL ON FUNCTION gridex_billing_source.read_interval_pricing_snapshot_v1(uuid,uuid,timestamptz,timestamptz,text,text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION gridex_billing_source.read_interval_pricing_snapshot_v1(uuid,uuid,timestamptz,timestamptz,text,text,jsonb)
 IS 'Inner single-snapshot read. Called only by public.gridex_read_interval_pricing_snapshot_v1.';

CREATE FUNCTION public.gridex_read_interval_pricing_snapshot_v1(
 p_company_id uuid,p_billing_underlay_id uuid,p_period_start timestamptz,p_period_end timestamptz,
 p_price_area text,p_required_resolution text,p_expected_underlay jsonb
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 RETURN gridex_billing_source.read_interval_pricing_snapshot_v1(
  p_company_id,p_billing_underlay_id,p_period_start,p_period_end,p_price_area,p_required_resolution,p_expected_underlay);
END $$;
REVOKE ALL ON FUNCTION public.gridex_read_interval_pricing_snapshot_v1(uuid,uuid,timestamptz,timestamptz,text,text,jsonb)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_read_interval_pricing_snapshot_v1(uuid,uuid,timestamptz,timestamptz,text,text,jsonb) TO service_role;
COMMENT ON FUNCTION public.gridex_read_interval_pricing_snapshot_v1(uuid,uuid,timestamptz,timestamptz,text,text,jsonb)
 IS 'Internal service-only bounded interval pricing snapshot; company/underlay selectors and mutation fingerprint are derived and verified natively.';
COMMIT;
