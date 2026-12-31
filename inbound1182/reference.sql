CREATE FUNCTION gridex_ediel_technical_ack.reply_family_v1(p_message_family text, p_application text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $_$
 SELECT CASE WHEN p_message_family='PRODAT' THEN 'PRODAT' WHEN p_message_family IN ('UTILTS','UTILTS_ERR') THEN 'UTILTS'
  WHEN p_message_family IS DISTINCT FROM 'APERAK' THEN NULL
  WHEN p_application~'^23-[A-Z]{2,3}-PRODAT$' THEN 'PRODAT' WHEN p_application~'^23-[A-Z]{2,3}-(E30|E31|E66|S0[1-5]|S07|UTILTS)(-[ST])?$' THEN 'UTILTS' END
$_$;

--
-- Name: reply_reference_matches_v1(public.ediel_route_profiles, text, text, text); Type: FUNCTION; Schema: gridex_ediel_technical_ack; Owner: -
--

CREATE FUNCTION gridex_ediel_technical_ack.reply_reference_matches_v1(p public.ediel_route_profiles, p_address text, p_application text, p_source_family text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
 SELECT CASE WHEN p.message_family IS DISTINCT FROM 'EDIEL_ACK' THEN p.application_reference IS NOT DISTINCT FROM p_application
  ELSE coalesce(p.environment='production' AND p.application_reference IS NULL AND p.business_code IS NULL AND p.encryption_mode='none' AND p.transport_security_mode='unencrypted' AND p.tls_required
   AND p.metadata->>'replyFamily'=gridex_ediel_technical_ack.reply_family_v1(p_source_family,p_application)
   AND gridex_ediel_technical_ack.reply_route_current_v1(p,p_address),false) END
$$;
