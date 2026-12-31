-- ID-03 (SIM-02): svaret på ett mottaget PRODAT och spärren för effekten läser samma kontroll av ombudet.
-- Bolaget måste äga meddelandet. Ut kommer bara om uppdraget gäller och om den juridiska avsändaren finns i registret.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION public.ediel_received_sender_transport_v1(p_company_id uuid, p_message_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE m public.ediel_messages%rowtype;legal text;
BEGIN
 SELECT * INTO m FROM public.ediel_messages WHERE id=p_message_id AND company_id=p_company_id AND direction='inbound' AND message_family='PRODAT';
 IF NOT FOUND THEN RAISE EXCEPTION 'received_sender_transport_message_required' USING ERRCODE='42501';END IF;
 legal:=nullif(btrim(gridex_ack_authority.wire_v1(m.raw_payload)->>'legalSender'),'');
 RETURN jsonb_build_object('relation',gridex_received_sources.prodat_sender_transport_v1(m.environment,m.raw_payload,coalesce(m.message_received_at,m.created_at)),
  'known',EXISTS(SELECT FROM public.platform_actor_identifiers i WHERE lower(i.identifier_type) IN('edielid','ediel_id') AND btrim(i.identifier_value)=legal));
END $$;
REVOKE ALL ON FUNCTION public.ediel_received_sender_transport_v1(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_received_sender_transport_v1(uuid,uuid) TO service_role;
COMMIT;
