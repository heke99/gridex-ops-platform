-- r4456: 11.8, SV.15, C04
-- Två jobb kan ha läst samma lastFailureAt. Avgör därför även vid skrivning om
-- källan redan har larmat under den senaste timmen sedan senast sparade lista.
DO $pin$ BEGIN
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
      WHERE oid='gridex_certificate_trust.crl_fetch_failure_record_v1(uuid,text,timestamptz)'::regprocedure)
      IS DISTINCT FROM '82ef1b36e0099546353e6a230ab36396e753f0f2db26c4a86a3a5ddc4444984b'
  THEN RAISE EXCEPTION 'ediel_crl_failure_prerequisite_changed' USING ERRCODE='55000'; END IF;
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
      WHERE oid='gridex_certificate_trust.crl_sources_v1()'::regprocedure)
      IS DISTINCT FROM '5f08c23b51038b7173eebbddc4140f81234b9f6a7ccdf2633561cf3072b39c59'
  THEN RAISE EXCEPTION 'ediel_crl_sources_prerequisite_changed' USING ERRCODE='55000'; END IF;
END $pin$;

CREATE OR REPLACE FUNCTION gridex_certificate_trust.crl_fetch_failure_record_v1(
  p_source_id uuid, p_code text, p_failed_at timestamptz
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s gridex_certificate_trust.crl_sources%ROWTYPE;
  prev gridex_certificate_trust.crl_snapshots%ROWTYPE;
  result uuid;
BEGIN
  -- En källa i taget. Läs om larmen i en egen sats efter eventuell väntan.
  SELECT * INTO STRICT s FROM gridex_certificate_trust.crl_sources
  WHERE id = p_source_id FOR NO KEY UPDATE;

  SELECT * INTO prev FROM gridex_certificate_trust.crl_snapshots
  WHERE source_id = s.id AND company_id = s.company_id
  ORDER BY this_update DESC, recorded_at DESC LIMIT 1;

  -- Ogiltiga indata ska fortfarande stoppas av tabellens villkor.
  IF p_code ~ '^crl_[a-z_]{1,60}$' AND p_failed_at IS NOT NULL THEN
    SELECT f.id INTO result FROM gridex_certificate_trust.crl_fetch_alarms f
    WHERE f.source_id = s.id AND f.company_id = s.company_id
      AND f.previous_snapshot_id IS NOT DISTINCT FROM prev.id
      AND f.failed_at > p_failed_at - interval '1 hour'
    ORDER BY f.failed_at DESC LIMIT 1;
    IF FOUND THEN RETURN result; END IF;
  END IF;

  INSERT INTO gridex_certificate_trust.crl_fetch_alarms(
    source_id, company_id, code, failed_at, previous_snapshot_id, previous_next_update, recorded_at
  ) VALUES (s.id, s.company_id, p_code, p_failed_at, prev.id, prev.next_update, clock_timestamp())
  RETURNING id INTO result;
  RETURN result;
END $$;

REVOKE ALL ON FUNCTION gridex_certificate_trust.crl_fetch_failure_record_v1(uuid,text,timestamptz)
  FROM PUBLIC, anon, authenticated, gridex_ediel_certificate_authority_owner;

-- Tidsstämplarna kan sammanfalla. Även listningen ska jämföra listans id.
CREATE OR REPLACE FUNCTION gridex_certificate_trust.crl_sources_v1() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('sourceId',s.id,'url',s.url,'caPems',v.anchors||v.intermediates,
  'nextUpdate',latest.next_update,'lastFailureAt',failure.failed_at) ORDER BY s.id),'[]'::jsonb)
 FROM gridex_certificate_trust.crl_sources s JOIN gridex_certificate_trust.authority_versions v ON v.id=s.authority_version_id
 LEFT JOIN LATERAL (SELECT x.id,x.next_update FROM gridex_certificate_trust.crl_snapshots x
  WHERE x.source_id=s.id ORDER BY x.this_update DESC,x.recorded_at DESC LIMIT 1) latest ON true
 LEFT JOIN LATERAL (SELECT f.failed_at FROM gridex_certificate_trust.crl_fetch_alarms f
  WHERE f.source_id=s.id AND f.previous_snapshot_id IS NOT DISTINCT FROM latest.id ORDER BY f.failed_at DESC LIMIT 1) failure ON true
 WHERE v.valid_to>now()
$$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.crl_sources_v1() FROM PUBLIC,anon,authenticated;
