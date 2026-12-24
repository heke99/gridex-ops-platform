-- r4456: 5.1, NY.48, NY.49, NY.52. Ska svaret på ett mottaget Z04A vänta på ett områdesbesked?
-- Bara när bolaget har slagit på rollen för någon del av perioden och originalet är obesvarat.
-- Ett bolag utan påslagen roll påverkas inte. Funktionen läser bara.
BEGIN;
CREATE FUNCTION public.gridex_last_resort_area_hold_v1(p_company_id uuid,p_message_id uuid,p_environment text,p_from date,p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF p_from>p_to OR NOT EXISTS (SELECT FROM public.ediel_messages m WHERE m.id=p_message_id AND m.company_id=p_company_id
    AND m.environment=p_environment AND m.direction='inbound' AND m.message_family='PRODAT' AND m.message_code='Z04') THEN
    RAISE EXCEPTION 'last_resort_message_not_in_company' USING ERRCODE='42501';
  END IF;
  RETURN jsonb_build_object('companyId',p_company_id,'messageId',p_message_id,'environment',p_environment,
    'hold',EXISTS (SELECT FROM public.last_resort_roles r WHERE r.company_id=p_company_id AND r.environment=p_environment
        AND r.mode='enabled' AND daterange(r.valid_from,r.valid_until) && daterange(p_from,p_to,'[]'))
      AND NOT EXISTS (SELECT FROM public.ediel_messages a WHERE a.company_id=p_company_id AND a.environment=p_environment
        AND a.related_message_id=p_message_id AND a.direction='outbound' AND a.message_family='APERAK'));
END
$$;
REVOKE ALL ON FUNCTION public.gridex_last_resort_area_hold_v1(uuid,uuid,text,date,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_last_resort_area_hold_v1(uuid,uuid,text,date,date) TO service_role;
COMMIT;
