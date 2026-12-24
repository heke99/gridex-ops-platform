-- 1.16e. Ägarens beslut 2026-12-24: ett bolag får full produktion för de roller som har godkända aktörstester i
-- Edielportalen, när en superadmin har godkänt beviset i systemet och de tekniska kontrollerna är gröna.
--
-- Provkörningen före godkännandet krävde ett sparat skarpt meddelande. Ett bolag som inte är i drift kan inte ha något.
-- Nu väljer administratören roll, meddelandetyp, kod och rutt, och funktionen här prövar valet mot sparade uppgifter.
--
-- * Funktionen läser bara. Den skapar inget meddelande, ingen kund och ingen kö.
-- * Beviset är samma aktörstest som NY.68 använder: portalens Godkänd, uppgifter som stämmer med driften, godkänt av en superadmin.
-- * Varje roll och meddelandetyp prövas för sig. En roll utan godkänt test får aldrig ready=true.
-- * Spärren för nya affärer (NY.68) ändras inte och slås inte på. Kontrollen av varje meddelande vid sändning är oförändrad.
SET lock_timeout = '5s';

-- Meddelandena som sändlåset har stoppat och som köas igen när det släpps (20260903161000). Fingeravtrycket gäller exakt
-- de raderna. Den som sätter bolaget i drift bekräftar det, och databasen jämför när låset släpps (20261231883000).
CREATE OR REPLACE FUNCTION gridex_ediel_readiness.held_digest_v1(p_ids uuid[]) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 SELECT encode(sha256(convert_to(string_agg(x.id::text,',' ORDER BY x.id),'UTF8')),'hex') FROM unnest(p_ids) x(id)
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.held_digest_v1(uuid[]) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.ediel_production_activation_options_v1(p_actor_user_id uuid, p_company_id uuid, p_capability_fingerprint text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
 general text[]:=ARRAY[]::text[]; legal_actor uuid; legal_id text; legal_count integer; release_fingerprint text; agents integer;
 held uuid[]; relation public.tenant_counterparty_relations%rowtype; item record; missing text[]; decision jsonb; codes text[]; routes jsonb; unb_id text; result jsonb:='[]'::jsonb;
BEGIN
 IF NOT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id),false) THEN RAISE EXCEPTION 'ediel_production_activation_forbidden' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT FROM public.companies c WHERE c.id=p_company_id) THEN RAISE EXCEPTION 'tenant_not_found' USING ERRCODE='22023'; END IF;

 -- Samma grund som kontrollen av varje meddelande kräver.
 SELECT r.capability_fingerprint INTO release_fingerprint FROM public.platform_release_receipts r WHERE r.environment='production' AND r.status='verified'
  AND r.verified_at IS NOT NULL AND nullif(r.ci_run_id,'') IS NOT NULL AND nullif(r.deployment_id,'') IS NOT NULL AND r.capability_fingerprint IS NOT NULL
  ORDER BY r.verified_at DESC,r.recorded_at DESC,r.id LIMIT 1;
 IF release_fingerprint IS NULL OR release_fingerprint IS DISTINCT FROM p_capability_fingerprint THEN general:=general||'release_not_verified'::text; END IF;
 IF NOT coalesce((SELECT x.is_ready FROM public.platform_runtime_readiness x WHERE x.id),false) THEN general:=general||'platform_not_ready'::text; END IF;
 IF NOT EXISTS(SELECT FROM public.tenant_ediel_profiles x WHERE x.company_id=p_company_id AND x.environment='production' AND x.market='electricity' AND x.is_enabled
   AND x.valid_from<=now() AND (x.valid_to IS NULL OR x.valid_to>now())) THEN general:=general||'production_profile_missing'::text; END IF;
 SELECT count(DISTINCT (i.actor_id,btrim(i.identifier_value))),(array_agg(i.actor_id ORDER BY i.id))[1],min(btrim(i.identifier_value)) INTO legal_count,legal_actor,legal_id
  FROM public.tenant_actor_identifiers i WHERE i.company_id=p_company_id AND i.environment='production' AND i.identifier_type='EdielId'
   AND i.valid_from<=now() AND (i.valid_to IS NULL OR i.valid_to>now());
 IF legal_count<>1 OR legal_actor IS NULL OR nullif(legal_id,'') IS NULL THEN general:=general||'legal_identity_ambiguous'::text;legal_actor:=NULL; END IF;
 SELECT count(*) INTO agents FROM public.tenant_counterparty_relations t WHERE t.company_id=p_company_id AND t.environment='production'
  AND t.relation_type='ediel_transport_agent' AND t.is_enabled AND t.valid_from<=now() AND (t.valid_to IS NULL OR t.valid_to>now());
 IF agents=1 THEN
  SELECT t.* INTO relation FROM public.tenant_counterparty_relations t WHERE t.company_id=p_company_id AND t.environment='production'
   AND t.relation_type='ediel_transport_agent' AND t.is_enabled AND t.valid_from<=now() AND (t.valid_to IS NULL OR t.valid_to>now());
 END IF;

 FOR item IN
  SELECT x.role,fam.family FROM (
   SELECT gridex_ediel_readiness.new_business_role_v1(t.role_code) AS role FROM public.tenant_actor_roles t WHERE t.company_id=p_company_id AND t.environment='production'
    AND t.valid_from<=now() AND (t.valid_to IS NULL OR t.valid_to>now())
   UNION SELECT gridex_ediel_readiness.new_business_role_v1(a.actor_role) FROM public.ediel_agt_readiness a WHERE a.company_id=p_company_id AND a.portal_status IS NOT NULL) x
  CROSS JOIN unnest(ARRAY['PRODAT','UTILTS']) fam(family) WHERE x.role IS NOT NULL ORDER BY x.role DESC,fam.family
 LOOP
  missing:=general;
  decision:=gridex_ediel_readiness.new_business_status_v1(p_company_id,item.role,item.family);
  IF decision->>'status' IS DISTINCT FROM 'approved' THEN missing:=missing||'actor_test_not_approved'::text; END IF;
  IF NOT EXISTS(SELECT FROM public.tenant_actor_roles t WHERE t.company_id=p_company_id AND t.environment='production' AND t.actor_id=legal_actor
    AND gridex_ediel_readiness.new_business_role_v1(t.role_code)=item.role AND t.valid_from<=now() AND (t.valid_to IS NULL OR t.valid_to>now())) THEN missing:=missing||'production_role_missing'::text; END IF;
  -- Med ombud krävs avtal, Svenska kraftnäts godkännande och fullmakt för just den här rollen.
  IF agents>1 OR (agents=1 AND (nullif(btrim(relation.edi_agreement_reference),'') IS NULL
    OR (relation.edi_agreement_signed_on<=(now() AT TIME ZONE 'Europe/Stockholm')::date) IS NOT TRUE OR (relation.svk_approved_on<=(now() AT TIME ZONE 'Europe/Stockholm')::date) IS NOT TRUE
    OR NOT isfinite(relation.edi_agreement_signed_on) OR NOT isfinite(relation.svk_approved_on)
    OR NOT EXISTS(SELECT FROM unnest(relation.mandate_roles) m(role) WHERE gridex_ediel_readiness.new_business_role_v1(m.role)=item.role))) THEN
   missing:=missing||'transport_agent_agreement_missing'::text;
  END IF;

  -- Koder som bolaget får sända, som rollen får sända enligt regelutgåvan och som har en gällande profil.
  SELECT array_agg(DISTINCT c.message_code ORDER BY c.message_code) INTO codes FROM public.tenant_message_capabilities c
  WHERE c.company_id=p_company_id AND c.environment='production' AND c.message_family=item.family AND c.message_code<>'ERR' AND c.direction IN ('outbound','both') AND c.is_enabled
   AND c.valid_from<=now() AND (c.valid_to IS NULL OR c.valid_to>now())
   AND EXISTS(SELECT FROM (SELECT e.catalog FROM gridex_ediel_readiness.source_editions e ORDER BY e.recorded_at DESC,e.source_version LIMIT 1) edition CROSS JOIN LATERAL jsonb_array_elements(edition.catalog) p
    WHERE p->>'family'=item.family AND p->>'code'=c.message_code AND p->>'direction' IN ('outbound','both') AND p->'senderRoles' ?| CASE item.role WHEN 'supplier' THEN ARRAY['supplier'] ELSE ARRAY['esco','energy_service_company'] END
     AND (c.transaction_subtype='*' OR c.transaction_subtype=coalesce(p->>'subtype',''))
     AND EXISTS(SELECT FROM public.ediel_message_profiles mp JOIN public.ediel_rule_packs rp ON rp.id=mp.rule_pack_id WHERE mp.message_code=c.message_code AND mp.is_enabled
      AND mp.direction IN ('outbound','both') AND mp.transaction_subtype=coalesce(p->>'subtype','') AND rp.family=item.family AND rp.market='electricity' AND rp.status='active'
      AND rp.valid_from<=current_date AND (rp.valid_to IS NULL OR rp.valid_to>=current_date)));
  IF codes IS NULL THEN missing:=missing||'message_code_missing'::text; END IF;

  -- Guidens rutt är en mall utan nätägare och har ingen miljö på kommunikationsrutten. Profilen är då uttryckligen produktion.
  unb_id:=split_part(gridex_ediel_readiness.current_portal_identity_v1(p_company_id,item.role,item.family)#>>'{unbEdielIds,0}',':',1);
  SELECT jsonb_agg(jsonb_build_object('id',r.id,'name',coalesce(nullif(btrim(r.route_name),''),r.id::text),'receiverEdielId',nullif(btrim(r.receiver_ediel_id),'')) ORDER BY r.route_name,r.id) INTO routes
  FROM public.ediel_route_profiles r JOIN public.communication_routes cr ON cr.id=r.communication_route_id AND cr.company_id=p_company_id
  LEFT JOIN public.platform_actor_routes registry ON registry.id::text=r.metadata->>'platform_actor_route_id'
  WHERE r.company_id=p_company_id AND r.environment='production' AND r.is_enabled AND r.is_active IS NOT FALSE AND r.is_test_route IS NOT TRUE
   AND cr.is_active AND coalesce(cr.environment_type::text,'production')='production' AND upper(btrim(r.message_family))=item.family
   AND (r.application_reference LIKE '23-DDQ-%' AND item.role='esco' OR r.application_reference LIKE '23-DGI-%' AND item.role='supplier') IS NOT TRUE
   AND (nullif(btrim(r.sender_ediel_id),'') IS NULL OR btrim(r.sender_ediel_id) IN (legal_id,unb_id))
   AND NOT EXISTS(SELECT FROM public.ediel_certificates c WHERE c.company_id=p_company_id AND c.id IN (r.certificate_id,r.receiver_certificate_id)
     AND (c.certificate_valid_from>now() OR c.certificate_valid_to<=now()))
   AND (nullif(r.metadata->>'platform_actor_route_id','') IS NULL OR (registry.environment='production' AND registry.is_verified AND registry.status='active' AND registry.auto_send_allowed
     AND upper(registry.message_family)=item.family AND lower(btrim(registry.communication_address))=lower(btrim(cr.target_email))
     AND coalesce(nullif(btrim(registry.party_id),''),nullif(btrim(registry.interchange_party_id),''))=btrim(r.receiver_ediel_id)));
  IF routes IS NULL THEN missing:=missing||'production_route_missing'::text; END IF;

  result:=result||jsonb_build_array(jsonb_build_object('actorRole',item.role,'messageFamily',item.family,'actorTestApproved',decision->>'status' IS NOT DISTINCT FROM 'approved',
   'actorTestMessage',decision->>'message','evidenceReference',decision->>'evidenceReference','approvedAt',decision->>'approvedAt',
   'codes',to_jsonb(coalesce(codes,ARRAY[]::text[])),'routes',coalesce(routes,'[]'::jsonb),'missing',to_jsonb(missing),'ready',cardinality(missing)=0));
 END LOOP;
 -- Antalet visas och måste bekräftas. Fingeravtrycket är NULL när inget är stoppat.
 SELECT array_agg(o.id) INTO held FROM public.ediel_outbox o WHERE o.company_id=p_company_id AND coalesce(o.environment,'production')='production'
  AND o.status='blocked' AND o.last_error='active_ediel_send_lock' AND o.sent_at IS NULL;
 RETURN jsonb_build_object('companyId',p_company_id,'capabilities',result,'heldMessages',coalesce(cardinality(held),0),'heldDigest',gridex_ediel_readiness.held_digest_v1(held),
  'ownChanges',to_jsonb(gridex_ediel_readiness.pending_own_changes_v1(p_company_id)),'mayActivate',coalesce(gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id),false));
END $$;
REVOKE ALL ON FUNCTION public.ediel_production_activation_options_v1(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_production_activation_options_v1(uuid,uuid,text) TO service_role;
