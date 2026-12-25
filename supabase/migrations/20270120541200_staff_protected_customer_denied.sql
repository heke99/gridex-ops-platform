-- r4456: 11.2, R19, G2-SKYDDAD-ID
-- Personal-API:t nekar alltid skyddade kort och ärenden, även för en behörig handläggare i OPS.
CREATE FUNCTION public.gridex_staff_protected_customer_denied_v1(
  p_company_id uuid, p_actor_user_id uuid, p_customer_id uuid, p_subject text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id uuid;
BEGIN
  IF p_subject IS NULL OR p_subject NOT IN ('card', 'case') THEN
    RAISE EXCEPTION 'protected_identity_subject_unknown' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT FROM public.gridex_staff_active_membership_v1(p_company_id, p_actor_user_id)) THEN
    RAISE EXCEPTION 'protected_identity_access_denied' USING ERRCODE = '42501';
  END IF;

  -- Samma aktiva registrering som för kortet i OPS, även efter sammanslagning.
  SELECT p.id INTO v_id
  FROM public.customer_protected_identities p
  WHERE p.company_id = p_company_id AND p.revoked_at IS NULL
    AND p.customer_id IN (SELECT gridex_protected_customers.person_cards_v1(p_company_id, p_customer_id))
  ORDER BY (p.grid_owner_id IS NULL) DESC, (p.customer_id = p_customer_id) DESC, p.id
  LIMIT 1;
  IF v_id IS NULL THEN RETURN false; END IF;
  PERFORM public.gridex_protected_identity_audit_v1(p_company_id, p_actor_user_id, v_id, p_subject || '_denied');
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.gridex_staff_protected_customer_denied_v1(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_staff_protected_customer_denied_v1(uuid, uuid, uuid, text) TO service_role;
