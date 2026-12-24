-- 1.16e. Flera bolag sänder genom samma ombud. Varje meddelande ska ändå bara använda det egna bolagets uppgifter,
-- och det prövas mot dagens register omedelbart före sändningen, även för meddelanden som redan ligger i kön.
--
-- Affärsmeddelanden prövades redan mot bolagets ombudsrelation, fullmakt, avtal och Ediel-id. Här tillkommer:
-- * Den juridiska avsändaren i filen (NAD+FR eller NAD+MS) ska vara det egna bolaget. Ombudets id i UNB skiljer inte bolagen åt.
-- * Ruttens certifikat och brevlåda får inte tillhöra ett annat bolag.
-- * En kvittens som bär ombudets id får bara sändas när bolagets ombudsrelation gäller i dag. Bolagets eget id påverkas inte.
-- Inget krav tas bort.
SET lock_timeout = '5s';

DO $migration$
BEGIN
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p WHERE p.oid = to_regprocedure('public.ediel_require_scoped_capability_for_message_v1(uuid,uuid)')) IS DISTINCT FROM '072857ac2c56ae1e912c42a3369233ee' THEN
    RAISE EXCEPTION 'message_own_sender_predecessor_required' USING ERRCODE = '55000';
  END IF;
END $migration$;

CREATE FUNCTION gridex_ediel_readiness.require_own_sender_v1(m public.ediel_messages) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
 response boolean := m.message_family IN ('CONTRL','APERAK','UTILTS_ERR') OR (m.message_family='UTILTS' AND m.message_code='ERR');
 tokens jsonb; legal text[]; wire_sender text; application text; today date := (now() AT TIME ZONE 'Europe/Stockholm')::date;
BEGIN
 IF m.environment<>'production' OR m.direction<>'outbound' OR NOT (response OR m.message_family IN ('PRODAT','UTILTS')) THEN RETURN; END IF;
 IF EXISTS(SELECT FROM public.ediel_route_profiles r WHERE r.id=m.route_profile_id AND (r.company_id IS DISTINCT FROM m.company_id
    OR EXISTS(SELECT FROM public.ediel_certificates c WHERE c.id IN (r.certificate_id,r.receiver_certificate_id) AND c.company_id<>m.company_id)
    OR EXISTS(SELECT FROM public.ediel_mailboxes b WHERE b.id=r.mailbox_id AND b.company_id<>m.company_id))) THEN
  RAISE EXCEPTION 'ediel_message_uses_other_company' USING DETAIL='route';
 END IF;
 -- Utan registrerat Ediel-id finns inget att jämföra med. Affärsmeddelanden stoppas då av kontrollen efter den här.
 IF NOT EXISTS(SELECT FROM public.tenant_actor_identifiers i WHERE i.company_id=m.company_id AND i.environment='production' AND i.identifier_type='EdielId') THEN RETURN; END IF;
 SELECT array_agg(DISTINCT btrim(i.identifier_value)) INTO legal FROM public.tenant_actor_identifiers i
  WHERE i.company_id=m.company_id AND i.environment='production' AND i.identifier_type='EdielId' AND i.valid_from<=now() AND (i.valid_to IS NULL OR i.valid_to>now());
 tokens := coalesce(gridex_utilts_binding.wire_tokens_v1(m.raw_payload),'[]');

 IF NOT response THEN
  IF EXISTS(SELECT FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='NAD' AND t#>>'{elements,1,0}' IN ('FR','MS') AND (t#>>'{elements,2,0}'=ANY(legal)) IS NOT TRUE) THEN
   RAISE EXCEPTION 'ediel_message_uses_other_company' USING DETAIL='legal_sender';
  END IF;
  RETURN;
 END IF;

 SELECT t#>>'{elements,2,0}',split_part(coalesce(t#>>'{elements,7,0}',''),'-',2) INTO wire_sender,application FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='UNB' LIMIT 1;
 wire_sender := coalesce(nullif(btrim(wire_sender),''),nullif(btrim(m.sender_ediel_id),''));
 IF wire_sender=ANY(legal) THEN RETURN; END IF;
 IF NOT EXISTS(SELECT FROM public.tenant_counterparty_relations r
   JOIN public.platform_actor_identifiers i ON i.actor_id=r.counterparty_actor_id AND i.identifier_type='EdielId' AND btrim(i.identifier_value)=wire_sender
    AND (i.valid_from IS NULL OR i.valid_from<=today) AND (i.valid_to IS NULL OR i.valid_to>=today)
   WHERE r.company_id=m.company_id AND r.environment='production' AND r.relation_type='ediel_transport_agent' AND r.is_enabled
    AND r.valid_from<=now() AND (r.valid_to IS NULL OR r.valid_to>now())
    AND nullif(btrim(r.edi_agreement_reference),'') IS NOT NULL AND r.edi_agreement_signed_on<=today AND r.svk_approved_on<=today
    -- Filens referens visar rollen när den bär en rollkod. Annars räcker en roll som bolaget har.
    AND EXISTS(SELECT FROM unnest(r.mandate_roles) v(role) JOIN public.tenant_actor_roles held ON held.role_code=lower(btrim(v.role))
      WHERE held.company_id=m.company_id AND held.environment='production' AND held.valid_from<=now() AND (held.valid_to IS NULL OR held.valid_to>now())
       AND CASE application WHEN 'DDQ' THEN held.role_code='electricity_supplier' WHEN 'DGI' THEN held.role_code='energy_service_company' ELSE true END)) THEN
  RAISE EXCEPTION 'ediel_transport_agent_not_current';
 END IF;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.require_own_sender_v1(public.ediel_messages) FROM PUBLIC, anon, authenticated, service_role;

DO $migration$
DECLARE
  definition text := pg_catalog.pg_get_functiondef('public.ediel_require_scoped_capability_for_message_v1(uuid,uuid)'::regprocedure);
  found CONSTANT text := $q$ IF NOT FOUND OR m.direction<>'outbound' THEN RAISE EXCEPTION 'ediel_scoped_capability_evidence_required'; END IF;
$q$;
BEGIN
  IF (length(definition) - length(replace(definition, found, ''))) / length(found) <> 1 THEN
    RAISE EXCEPTION 'message_own_sender_predecessor_required' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(definition, found, found || E' PERFORM gridex_ediel_readiness.require_own_sender_v1(m);\n');
END $migration$;

SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
