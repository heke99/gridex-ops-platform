-- G2-D-TENANT-ACK-OMBUD: read the owner of one exact wire reference reservation.
--
-- CONTRL, APERAK and UTILTS-ERR received through the ombud 21660 must be bound
-- to the company of the sent original they acknowledge, never to the UNB
-- receiver (21660 is also Gridex EL AB's legal id). gridex_ediel_wire_namespace
-- .reservations (20260930171116) holds company_id and source_message_id per
-- reserved reference, unique per environment, sender namespace, application
-- namespace, kind and reference across all companies. The schema is revoked
-- from service_role, so the resolver reads it only through this function.
--
-- Company-safe interface:
--   * only an exact, complete key is accepted; no prefix, pattern or listing;
--   * at most one row is returned, and only the owner's ids (no payload);
--   * the owner is returned only while its outbound ediel_messages row still
--     carries the same company and environment;
--   * the caller (lib/ediel/core/tenantResolver.ts) still qualifies the actual
--     sent original physically before any tenant is chosen.
BEGIN;

CREATE FUNCTION public.ediel_lookup_wire_reference_owner_v1(
  p_environment text,
  p_sender_namespace text,
  p_application_namespace text,
  p_reference_kind text,
  p_wire_reference text
) RETURNS TABLE(source_message_id uuid, company_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  IF p_environment IS NULL OR p_environment NOT IN ('test', 'production')
    OR nullif(p_sender_namespace, '') IS NULL
    OR p_application_namespace IS NULL
    OR p_reference_kind IS NULL OR p_reference_kind NOT IN ('UNB', 'BGM', 'IDE')
    OR nullif(p_wire_reference, '') IS NULL THEN
    RAISE EXCEPTION 'ediel_wire_reference_owner_lookup_invalid' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT r.source_message_id, r.company_id
  FROM gridex_ediel_wire_namespace.reservations r
  JOIN public.ediel_messages m
    ON m.id = r.source_message_id
   AND m.company_id = r.company_id
   AND m.environment = r.environment
   AND m.direction = 'outbound'
  WHERE r.environment = p_environment
    AND r.sender_namespace = p_sender_namespace
    AND r.application_namespace = p_application_namespace
    AND r.reference_kind = p_reference_kind
    AND r.wire_reference = p_wire_reference;
END
$$;

COMMENT ON FUNCTION public.ediel_lookup_wire_reference_owner_v1(text, text, text, text, text) IS
  'G2-D-TENANT-ACK-OMBUD: owner (source_message_id, company_id) of one exact wire reference reservation. Candidate only; the ACK resolver qualifies the sent original.';

REVOKE ALL ON FUNCTION public.ediel_lookup_wire_reference_owner_v1(text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_lookup_wire_reference_owner_v1(text, text, text, text, text) TO service_role;

COMMIT;
