-- r4456 SV.15, C04: hämtningen av spärrlistor styrs av listans nextUpdate. Källan lämnar därför
-- även nextUpdate för sin senaste sparade lista (null när ingen lista är sparad) och tiden för det
-- senaste hämtfelet som sparats efter den listan, så att felrader skrivs högst en gång i timmen.
-- Omslaget public.gridex_ediel_crl_sources_v1, rättigheterna och sparade rader är oförändrade.
DO $pin$ BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_certificate_trust.crl_sources_v1()'::regprocedure)
  IS DISTINCT FROM 'dac3f362d05dea095b53738e89491a8ef63ceadfbf33df772e05c441fd9d2b5f'
 THEN RAISE EXCEPTION 'ediel_crl_sources_prerequisite_changed' USING ERRCODE='55000'; END IF;
END $pin$;

CREATE INDEX crl_fetch_alarms_source_time ON gridex_certificate_trust.crl_fetch_alarms(source_id,failed_at DESC);

CREATE OR REPLACE FUNCTION gridex_certificate_trust.crl_sources_v1() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('sourceId',s.id,'url',s.url,'caPems',v.anchors||v.intermediates,
  'nextUpdate',latest.next_update,'lastFailureAt',failure.failed_at) ORDER BY s.id),'[]'::jsonb)
 FROM gridex_certificate_trust.crl_sources s JOIN gridex_certificate_trust.authority_versions v ON v.id=s.authority_version_id
 LEFT JOIN LATERAL (SELECT x.recorded_at,x.next_update FROM gridex_certificate_trust.crl_snapshots x
  WHERE x.source_id=s.id ORDER BY x.this_update DESC,x.recorded_at DESC LIMIT 1) latest ON true
 LEFT JOIN LATERAL (SELECT f.failed_at FROM gridex_certificate_trust.crl_fetch_alarms f
  WHERE f.source_id=s.id AND (latest.recorded_at IS NULL OR f.recorded_at>=latest.recorded_at) ORDER BY f.failed_at DESC LIMIT 1) failure ON true
 WHERE v.valid_to>now()
$$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.crl_sources_v1() FROM PUBLIC,anon,authenticated;
