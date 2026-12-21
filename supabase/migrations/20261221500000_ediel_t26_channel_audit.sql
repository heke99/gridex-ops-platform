-- T26 / J03, ägarbeslut 2026-12-21: varje godkännande och återkallelse av en annan
-- anmälningskanal än Ediel för en systemansvarig (nätägare) skrivs till audit_logs med
-- vem (actor_user_id), när (created_at), vilken nätägare och vilken kanal (metadata,
-- old_values/new_values) och beslutet (action approved/revoked). Kanalerna är
-- plattformsdata utan bolag, så raden saknar company_id och läses bara av
-- plattformsadministratörer (audit_logs_company_less_platform_admin_read), som för
-- gridex_purge_unattributed_anomalies_v1. Ett idempotent omförsök som returnerar
-- 'existing' ändrar ingenting och skriver ingen rad.
-- Framåtmigrering: 20261221200000 ändras inte. Funktionskropparna är identiska med
-- supabase/schema.sql utöver audit-insättningen; behörighetskontrollen (plattforms-
-- administratör), search_path och grants är oförändrade. CREATE OR REPLACE behåller ACL;
-- grants upprepas ändå exakt som i 20261221200000.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE OR REPLACE FUNCTION public.gridex_approve_grid_owner_termination_notice_channel_v1(p_grid_owner_id uuid, p_channel_type text, p_address text, p_evidence_reference text, p_actor_user_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE
  v_address text := btrim(coalesce(p_address, ''));
  v_evidence text := btrim(coalesce(p_evidence_reference, ''));
  approved public.grid_owner_termination_notice_channels%ROWTYPE;
  internal_queue constant text :=
    '(^|[^[:alnum:]])(intern[[:alpha:]]*[[:space:]_-]*(kö|queue)[[:alpha:]]*|internal[[:space:]_-]*queue[[:alpha:]]*|köbesked|köad|köat|queued|outbox|utkorg[[:alpha:]]*)([^[:alnum:]]|$)';
BEGIN
  IF p_actor_user_id IS NULL OR public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'termination_notice_channel_approval_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_grid_owner_id IS NULL OR p_channel_type IS NULL OR p_channel_type NOT IN ('email','portal','other')
     OR v_address = '' OR length(v_address) > 320 OR v_evidence = '' OR length(v_evidence) > 500
     OR (p_channel_type = 'email' AND v_address !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
     OR lower(v_address) ~ internal_queue THEN
    RAISE EXCEPTION 'termination_notice_channel_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.grid_owners g WHERE g.id = p_grid_owner_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'termination_notice_channel_grid_owner_unknown' USING ERRCODE = '23503';
  END IF;
  SELECT * INTO approved FROM public.grid_owner_termination_notice_channels c
    WHERE c.grid_owner_id = p_grid_owner_id AND c.channel_type = p_channel_type AND lower(c.address) = lower(v_address)
      AND c.revoked_at IS NULL;
  IF FOUND THEN
    RETURN jsonb_build_object('result', 'existing', 'channel', to_jsonb(approved));
  END IF;
  INSERT INTO public.grid_owner_termination_notice_channels (
    grid_owner_id, channel_type, address, evidence_reference, approved_by, approved_at
  ) VALUES (p_grid_owner_id, p_channel_type, v_address, v_evidence, p_actor_user_id, now())
  RETURNING * INTO approved;
  INSERT INTO public.audit_logs (company_id, actor_user_id, actor_type, entity_type, entity_id, action, new_values, metadata)
  VALUES (NULL, p_actor_user_id, 'user', 'grid_owner_termination_notice_channel', approved.id::text,
          'grid_owner_termination_notice_channel.approved', to_jsonb(approved),
          jsonb_build_object('decision', 'approve', 'grid_owner_id', approved.grid_owner_id,
            'channel_id', approved.id, 'channel_type', approved.channel_type, 'address', approved.address,
            'evidence_reference', approved.evidence_reference, 'decided_at', approved.approved_at,
            'decision_basis', 'agarbeslut-2026-12-21'));
  RETURN jsonb_build_object('result', 'created', 'channel', to_jsonb(approved));
END;
$_$;

CREATE OR REPLACE FUNCTION public.gridex_revoke_grid_owner_termination_notice_channel_v1(p_grid_owner_id uuid, p_channel_id uuid, p_actor_user_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  revoked public.grid_owner_termination_notice_channels%ROWTYPE;
BEGIN
  IF p_actor_user_id IS NULL OR public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'termination_notice_channel_approval_forbidden' USING ERRCODE = '42501';
  END IF;
  UPDATE public.grid_owner_termination_notice_channels c
    SET revoked_at = greatest(now(), c.approved_at), revoked_by = p_actor_user_id
    WHERE c.id = p_channel_id AND c.grid_owner_id = p_grid_owner_id AND c.revoked_at IS NULL
    RETURNING * INTO revoked;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'termination_notice_channel_not_found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.audit_logs (company_id, actor_user_id, actor_type, entity_type, entity_id, action, old_values, new_values, metadata)
  VALUES (NULL, p_actor_user_id, 'user', 'grid_owner_termination_notice_channel', revoked.id::text,
          'grid_owner_termination_notice_channel.revoked',
          to_jsonb(revoked) || jsonb_build_object('revoked_at', NULL, 'revoked_by', NULL), to_jsonb(revoked),
          jsonb_build_object('decision', 'revoke', 'grid_owner_id', revoked.grid_owner_id,
            'channel_id', revoked.id, 'channel_type', revoked.channel_type, 'address', revoked.address,
            'evidence_reference', revoked.evidence_reference, 'decided_at', revoked.revoked_at,
            'decision_basis', 'agarbeslut-2026-12-21'));
  RETURN to_jsonb(revoked);
END;
$$;

REVOKE ALL ON FUNCTION public.gridex_approve_grid_owner_termination_notice_channel_v1(uuid,text,text,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_approve_grid_owner_termination_notice_channel_v1(uuid,text,text,text,uuid) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_revoke_grid_owner_termination_notice_channel_v1(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_revoke_grid_owner_termination_notice_channel_v1(uuid,uuid,uuid) TO service_role;
