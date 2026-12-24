-- AV05: eget Z03 med orsak Z25 (Z03H). Avstängt för alla bolag, miljöer och nätföretag från början. Migreringen lägger
-- inga rader och slår inte på något. Så här slås det på, för ett bolag, en miljö och ett nätföretag i taget:
-- 1. avtalet registreras med nätföretag, första dag, eventuell sista dag och beteckning. Raden är avstängd.
-- 2. en superadmin granskar och godkänner. Godkännandet sparas och går inte att ändra. Raden slås på.
-- 3. H väljs på ett enskilt byte. Databasen binder då avtalet till nätområde, parter och gällande utgåva.
-- Varje prövning före sändning läser om allt. Utanför avtalets dagar, eller efter en återkallelse, stoppas nya Z03H
-- direkt. Avtalet ersätter ingen annan spärr. Svar på ett redan sänt Z03H prövas mot det godkännande som gällde då.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Marknadens dag avgör utgåvan. En ny utgåva används aldrig före sin första dag, och den gamla inte efter sin sista.
CREATE FUNCTION gridex_bilateral_prodat.guide_applies_v1(p_version text, p_revision text, p_day date) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT CASE WHEN p_day >= DATE '2027-04-01' THEN p_version = '27.A' AND p_revision = '1'
              WHEN p_day >= DATE '2026-04-01' THEN p_version = '26.A' AND p_revision IN ('3','4')
              ELSE false END IS TRUE
$$;

-- Superadministratörens beslut. Ett avtal kan godkännas en gång och återkallas en gång. Raderna ändras aldrig.
CREATE TABLE gridex_bilateral_prodat.start_h_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  environment text NOT NULL CHECK (environment IN ('test','production')),
  agreement_id uuid NOT NULL REFERENCES public.tenant_bilateral_agreements(id),
  decision text NOT NULL CHECK (decision IN ('approved','withdrawn')),
  -- Avtalsraden som den såg ut direkt efter beslutet.
  agreement jsonb NOT NULL,
  actor_user_id uuid NOT NULL REFERENCES auth.users(id),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (agreement_id, decision)
);
CREATE INDEX start_h_decisions_company_idx ON gridex_bilateral_prodat.start_h_decisions(company_id, environment);
ALTER TABLE gridex_bilateral_prodat.start_h_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_bilateral_prodat.start_h_decisions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_bilateral_prodat.start_h_decisions FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER start_h_decisions_immutable BEFORE DELETE OR UPDATE ON gridex_bilateral_prodat.start_h_decisions
  FOR EACH ROW EXECUTE FUNCTION gridex_received_sources.permission_transition_immutable_v1();
CREATE TRIGGER start_h_decisions_no_truncate BEFORE TRUNCATE ON gridex_bilateral_prodat.start_h_decisions
  FOR EACH STATEMENT EXECUTE FUNCTION gridex_received_sources.permission_transition_immutable_v1();

-- Underlaget som servern arkiverar när H väljs: beslutet, ordagrant och alltid lika för samma beslut.
CREATE FUNCTION gridex_bilateral_prodat.start_h_source_v1(p_decision gridex_bilateral_prodat.start_h_decisions) RETURNS bytea
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $$
  SELECT convert_to(jsonb_build_object('format','ediel_z03h_superadmin_approval_v1','decision',to_jsonb(p_decision))::text,'UTF8')
$$;

-- Sant när underlaget bygger på superadministratörens godkännande av just det avtalet. p_open kräver också att
-- avtalet inte är återkallat. Ett underlag med utfärdarintyg hör aldrig hit och prövas precis som tidigare.
CREATE FUNCTION gridex_bilateral_prodat.start_h_approved_v1(a gridex_bilateral_prodat.artifacts, r gridex_bilateral_prodat.reviews, p_open boolean) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $$
  SELECT a.issuer_receipt IS NULL AND a.scope->>'kind'='normal_start_h' AND r.artifact_id=a.id AND r.company_id=a.company_id AND r.decision='approved'
    AND a.source_hash=encode(sha256(a.source_bytes),'hex') AND a.scope_hash=encode(sha256(convert_to(a.scope::text,'UTF8')),'hex')
    AND EXISTS(SELECT FROM gridex_bilateral_prodat.start_h_decisions d WHERE d.agreement_id::text=a.scope->>'bilateralAgreementId'
      AND d.company_id=a.company_id AND d.environment=a.environment AND d.decision='approved' AND d.actor_user_id=r.reviewer_user_id
      AND d.agreement=a.scope->'agreementBinding' AND a.source_bytes=gridex_bilateral_prodat.start_h_source_v1(d))
    AND (p_open IS FALSE OR NOT EXISTS(SELECT FROM gridex_bilateral_prodat.start_h_decisions d
      WHERE d.agreement_id::text=a.scope->>'bilateralAgreementId' AND d.decision='withdrawn')) IS TRUE
$$;

-- Godkännandet som ett redan sänt Z03H byggde på. Det gäller som historik också efter att avtalet har gått ut eller
-- återkallats, så att svar, kvittenser och en påbörjad leverans kan prövas. Det ger aldrig rätt att sända något nytt.
CREATE FUNCTION gridex_bilateral_prodat.start_h_recorded_v1(p_profile uuid, p_company_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $$
  SELECT EXISTS(SELECT FROM gridex_bilateral_prodat.origins o
    JOIN gridex_bilateral_prodat.artifacts a ON a.id=o.artifact_id AND a.company_id=o.company_id
    JOIN gridex_bilateral_prodat.reviews r ON r.id=o.review_id AND r.artifact_id=a.id AND r.company_id=o.company_id
    JOIN gridex_bilateral_prodat.profile_versions g ON g.id=o.ground_id AND g.company_id=o.company_id
    WHERE o.ground_id=p_profile AND o.company_id=p_company_id AND g.process='normal_start_h' AND g.revoked_at IS NULL
      AND o.ground_binding=to_jsonb(g)-'revoked_at' AND gridex_bilateral_prodat.start_h_approved_v1(a,r,false))
$$;

-- Vårt eget sända Z03H för samma anläggning, referens och parter som ett mottaget Z04H.
CREATE FUNCTION gridex_bilateral_prodat.sent_start_h_v1(m public.ediel_messages, wire jsonb, own jsonb) RETURNS uuid[]
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT array_agg(DISTINCT o.ground_id)
  FROM gridex_bilateral_prodat.outbound_operations sent
  JOIN public.ediel_messages z ON z.id=sent.message_id AND z.company_id=sent.company_id AND z.environment=sent.environment
    AND z.direction='outbound' AND z.message_family='PRODAT' AND z.message_code='Z03' AND z.immutable_payload_hash=sent.payload_hash
  CROSS JOIN LATERAL jsonb_array_elements(sent.capability->'objects') object
  JOIN gridex_bilateral_prodat.origins o ON o.ground_id=(object->>'profileVersionId')::uuid AND o.company_id=sent.company_id
  JOIN gridex_bilateral_prodat.artifacts a ON a.id=o.artifact_id AND a.company_id=o.company_id
  WHERE sent.company_id=m.company_id AND sent.environment=m.environment AND object->>'process'='normal_start_h'
    AND object->>'objectId'=own->>'point' AND object->>'lineItemReference'=own->>'li'
    AND a.scope->>'legalSenderId'=wire->>'receiver' AND a.scope->>'legalReceiverId'=wire->>'sender' AND a.scope->>'gridArea'=own->>'gridArea'
    AND gridex_bilateral_prodat.start_h_recorded_v1(o.ground_id,m.company_id)
    AND gridex_received_sources.sent_source_is_current_v1(z)
$$;

-- Fem befintliga funktioner får ett tillägg var. Texten måste vara exakt den väntade, annars stoppas hela migreringen.
DO $patch$
DECLARE
  v_signature text; v_old text; v_new text; v_body text; v_props jsonb;
BEGIN
  FOR v_signature, v_old, v_new IN VALUES
    -- Utgåvan följer dagen för H på start. Övriga förfaranden behåller sin nuvarande kontroll.
    ('gridex_bilateral_prodat.scope_v1(uuid,jsonb)',
     $old$ IF pack.id IS NULL OR pack.guide_version IS DISTINCT FROM '26.A' OR pack.guide_revision IS DISTINCT FROM '3' THEN RETURN NULL;END IF;
$old$, $new$ IF pack.id IS NULL OR (CASE WHEN kind='normal_start_h' THEN gridex_bilateral_prodat.guide_applies_v1(pack.guide_version,pack.guide_revision,(now() AT TIME ZONE 'Europe/Stockholm')::date) ELSE pack.guide_version='26.A' AND pack.guide_revision='3' END) IS NOT TRUE THEN RETURN NULL;END IF;
$new$),
    ('gridex_bilateral_prodat.ground_current_v1(uuid,uuid,timestamptz)',
     $old$ OR r.reviewer_user_id=a.submitted_by OR g.revoked_at$old$,
     $new$ OR (r.reviewer_user_id=a.submitted_by AND gridex_bilateral_prodat.start_h_approved_v1(a,r,true) IS NOT TRUE) OR g.revoked_at$new$),
    ('gridex_bilateral_prodat.ground_current_v1(uuid,uuid,timestamptz)',
     $old$ OR gridex_bilateral_prodat.actor_v1(company,r.reviewer_user_id,'review') IS NOT TRUE OR gridex_bilateral_prodat.receipt_current_v1(a) IS NOT TRUE THEN RETURN false;$old$,
     $new$ OR (gridex_bilateral_prodat.start_h_approved_v1(a,r,true) IS NOT TRUE AND (gridex_bilateral_prodat.actor_v1(company,r.reviewer_user_id,'review') IS NOT TRUE OR gridex_bilateral_prodat.receipt_current_v1(a) IS NOT TRUE)) THEN RETURN false;$new$),
    ('gridex_bilateral_prodat.recorded_profile_authority_v1(uuid,uuid)',
     $old$ PERFORM gridex_bilateral_prodat.lock_graph_v1();
 SELECT * INTO o FROM$old$,
     $new$ PERFORM gridex_bilateral_prodat.lock_graph_v1();
 IF gridex_bilateral_prodat.start_h_recorded_v1(profile,company) THEN RETURN true;END IF;
 SELECT * INTO o FROM$new$),
    ('gridex_bilateral_prodat.own_source_capability_v1(public.ediel_messages,jsonb,jsonb)',
     $old$ IF coalesce(cardinality(ids),0)<>1 THEN RETURN NULL;END IF;
 SELECT * INTO g FROM gridex_bilateral_prodat.profile_versions$old$,
     $new$ IF kind='normal_start_h' THEN ids:=coalesce(gridex_bilateral_prodat.sent_start_h_v1(m,wire,own),ids);END IF;
 IF coalesce(cardinality(ids),0)<>1 THEN RETURN NULL;END IF;
 SELECT * INTO g FROM gridex_bilateral_prodat.profile_versions$new$),
    ('gridex_bilateral_prodat.source_capability_v1(public.ediel_messages)',
     $old$  IF coalesce(cardinality(ids),0)<>1 THEN RETURN NULL;END IF;
  SELECT * INTO g FROM gridex_bilateral_prodat.profile_versions$old$,
     $new$  IF kind='normal_start_h' THEN ids:=coalesce(gridex_bilateral_prodat.sent_start_h_v1(m,wire,own),ids);END IF;
  IF coalesce(cardinality(ids),0)<>1 THEN RETURN NULL;END IF;
  SELECT * INTO g FROM gridex_bilateral_prodat.profile_versions$new$)
  LOOP
    SELECT pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc' INTO STRICT v_body,v_props FROM pg_proc p WHERE p.oid=v_signature::regprocedure;
    IF (length(v_body)-length(replace(v_body,v_old,''))) IS DISTINCT FROM length(v_old) THEN RAISE EXCEPTION 'bilateral_h_basis_changed:%',v_signature; END IF;
    EXECUTE replace(v_body,v_old,v_new);
    IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=v_signature::regprocedure) IS DISTINCT FROM v_props
    THEN RAISE EXCEPTION 'bilateral_h_properties_changed:%',v_signature; END IF;
  END LOOP;
END
$patch$;

-- Får förbereda: samma behörighet i bolaget som för andra överenskommelser, eller en superadmin.
CREATE FUNCTION gridex_bilateral_prodat.start_h_editor_v1(p_company_id uuid, p_actor_user_id uuid) RETURNS boolean
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT EXISTS(SELECT FROM public.companies WHERE id=p_company_id AND status='active')
    AND (public.canonical_actor_is_platform_admin(p_actor_user_id) IS TRUE OR gridex_bilateral_prodat.actor_v1(p_company_id,p_actor_user_id,'archive') IS TRUE)
$$;

-- Registrerar avtalet. Raden är avstängd tills en superadmin har godkänt den. Dagarna är svenska och båda räknas med.
CREATE FUNCTION public.gridex_register_bilateral_prodat_agreement_v1(p_company_id uuid, p_environment text, p_actor_user_id uuid,
  p_grid_owner_id uuid, p_first_day date, p_last_day date, p_source_reference text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  owner public.grid_owners%rowtype; counterparty uuid; first_at timestamptz; last_at timestamptz; saved uuid;
BEGIN
  -- Samma lås i samma ordning som sändningen tar. Två samtidiga ändringar väntar därför på varandra.
  PERFORM gridex_bilateral_prodat.lock_source_receipts_v1();
  IF gridex_bilateral_prodat.start_h_editor_v1(p_company_id,p_actor_user_id) IS NOT TRUE
  THEN RAISE EXCEPTION 'bilateral_agreement_actor_forbidden' USING ERRCODE='42501'; END IF;
  IF (p_environment IN ('test','production')) IS NOT TRUE
    OR p_first_day IS NULL OR NOT isfinite(p_first_day) OR (p_last_day IS NOT NULL AND (NOT isfinite(p_last_day) OR p_last_day<p_first_day))
    OR p_source_reference IS NULL OR p_source_reference<>btrim(p_source_reference)
    OR length(p_source_reference) NOT BETWEEN 1 AND 200 OR p_source_reference ~ '[[:cntrl:]]'
  THEN RAISE EXCEPTION 'bilateral_agreement_invalid' USING ERRCODE='22023'; END IF;
  SELECT * INTO owner FROM public.grid_owners WHERE id=p_grid_owner_id AND company_id=p_company_id AND environment=p_environment AND is_active FOR SHARE;
  -- Den juridiska parten, aldrig ett transportombud: nätföretagets eget styrkta Ediel-id i aktörsregistret.
  counterparty:=gridex_e66_intake.av10_counterparty_v1(owner.ediel_id);
  IF owner.id IS NULL OR counterparty IS NULL OR counterparty IS DISTINCT FROM owner.platform_market_actor_id
  THEN RAISE EXCEPTION 'bilateral_agreement_grid_company_required' USING ERRCODE='23514'; END IF;
  first_at:=p_first_day::timestamp AT TIME ZONE 'Europe/Stockholm';
  last_at:=(p_last_day+1)::timestamp AT TIME ZONE 'Europe/Stockholm';
  IF EXISTS(SELECT FROM public.tenant_bilateral_agreements a WHERE a.company_id=p_company_id AND a.environment=p_environment
      AND a.counterparty_actor_id=counterparty AND a.capability_code='PRODAT:BILATERAL:normal_start_h' AND a.source_reference=p_source_reference
      AND tstzrange(a.valid_from,a.valid_to,'[)') && tstzrange(first_at,last_at,'[)')
      AND NOT EXISTS(SELECT FROM gridex_bilateral_prodat.start_h_decisions d WHERE d.agreement_id=a.id AND d.decision='withdrawn'))
  THEN RAISE EXCEPTION 'bilateral_agreement_already_registered' USING ERRCODE='23505'; END IF;
  -- Tabellen tillåter en rad per start. En rad som ersätter en återkallad rad börjar därför en mikrosekund tidigare.
  -- Den gamla raden återanvänds aldrig, så ett gammalt godkännande kan inte börja gälla igen.
  WHILE EXISTS(SELECT FROM public.tenant_bilateral_agreements a WHERE a.company_id=p_company_id AND a.environment=p_environment
      AND a.counterparty_actor_id=counterparty AND a.capability_code='PRODAT:BILATERAL:normal_start_h' AND a.valid_from=first_at) LOOP
    first_at:=first_at-interval '1 microsecond';
  END LOOP;
  INSERT INTO public.tenant_bilateral_agreements(company_id,environment,counterparty_actor_id,capability_code,terms,is_enabled,valid_from,valid_to,source_reference)
    VALUES(p_company_id,p_environment,counterparty,'PRODAT:BILATERAL:normal_start_h',jsonb_build_object('version',1,'firstDay',p_first_day,'lastDay',p_last_day),
      false,first_at,last_at,p_source_reference) RETURNING id INTO saved;
  INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,new_values,metadata)
    VALUES(p_company_id,p_actor_user_id,'tenant_bilateral_agreement',saved::text,'bilateral_prodat_agreement_registered',
      jsonb_build_object('environment',p_environment,'gridOwnerId',owner.id,'firstDay',p_first_day,'lastDay',p_last_day,
        'sourceReference',p_source_reference),jsonb_build_object('rule','AV05'));
  RETURN jsonb_build_object('agreementId',saved,'status','waiting');
END
$$;

-- En superadmin godkänner avtalet. Samma person får ha registrerat det. Högst ett godkänt avtal åt gången gäller mellan
-- samma bolag och nätföretag i en miljö.
CREATE FUNCTION public.gridex_approve_bilateral_prodat_agreement_v1(p_company_id uuid, p_actor_user_id uuid, p_agreement_id uuid, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $$
DECLARE agreement public.tenant_bilateral_agreements%rowtype;
BEGIN
  PERFORM gridex_bilateral_prodat.lock_source_receipts_v1();
  IF public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE
  THEN RAISE EXCEPTION 'bilateral_agreement_superadmin_required' USING ERRCODE='42501'; END IF;
  IF p_reason IS NULL OR p_reason<>btrim(p_reason) OR length(p_reason) NOT BETWEEN 1 AND 500 OR p_reason ~ '[[:cntrl:]]'
  THEN RAISE EXCEPTION 'bilateral_agreement_review_note_required' USING ERRCODE='22023'; END IF;
  SELECT * INTO agreement FROM public.tenant_bilateral_agreements WHERE id=p_agreement_id AND company_id=p_company_id
    AND capability_code='PRODAT:BILATERAL:normal_start_h' FOR UPDATE;
  IF agreement.id IS NULL OR NOT EXISTS(SELECT FROM public.companies WHERE id=p_company_id AND status='active')
    OR EXISTS(SELECT FROM gridex_bilateral_prodat.start_h_decisions WHERE agreement_id=agreement.id AND decision='withdrawn')
  THEN RAISE EXCEPTION 'bilateral_agreement_not_found' USING ERRCODE='P0002'; END IF;
  IF EXISTS(SELECT FROM gridex_bilateral_prodat.start_h_decisions WHERE agreement_id=agreement.id AND decision='approved')
  THEN RAISE EXCEPTION 'bilateral_agreement_already_approved' USING ERRCODE='55000'; END IF;
  IF agreement.valid_to<=clock_timestamp() THEN RAISE EXCEPTION 'bilateral_agreement_expired' USING ERRCODE='55000'; END IF;
  IF NOT EXISTS(SELECT FROM public.grid_owners o WHERE o.company_id=p_company_id AND o.environment=agreement.environment AND o.is_active
      AND o.platform_market_actor_id=agreement.counterparty_actor_id
      AND gridex_e66_intake.av10_counterparty_v1(o.ediel_id)=agreement.counterparty_actor_id)
  THEN RAISE EXCEPTION 'bilateral_agreement_grid_company_required' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT FROM public.tenant_bilateral_agreements a WHERE a.id<>agreement.id AND a.company_id=p_company_id AND a.environment=agreement.environment
      AND a.counterparty_actor_id=agreement.counterparty_actor_id AND a.capability_code=agreement.capability_code AND a.is_enabled
      AND tstzrange(a.valid_from,a.valid_to,'[)') && tstzrange(agreement.valid_from,agreement.valid_to,'[)'))
  THEN RAISE EXCEPTION 'bilateral_agreement_overlap' USING ERRCODE='23505'; END IF;
  UPDATE public.tenant_bilateral_agreements SET is_enabled=true WHERE id=agreement.id RETURNING * INTO agreement;
  INSERT INTO gridex_bilateral_prodat.start_h_decisions(company_id,environment,agreement_id,decision,agreement,actor_user_id,reason)
    VALUES(p_company_id,agreement.environment,agreement.id,'approved',to_jsonb(agreement),p_actor_user_id,p_reason);
  INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,new_values,metadata)
    VALUES(p_company_id,p_actor_user_id,'tenant_bilateral_agreement',agreement.id::text,'bilateral_prodat_agreement_approved',
      jsonb_build_object('environment',agreement.environment,'sourceReference',agreement.source_reference,'reason',p_reason),jsonb_build_object('rule','AV05'));
  RETURN jsonb_build_object('agreementId',agreement.id,'status','approved');
END
$$;

-- Återkallar avtalet i systemet, godkänt eller inte. Det slutar gälla direkt, också för ett köat Z03H.
CREATE FUNCTION public.gridex_withdraw_bilateral_prodat_agreement_v1(p_company_id uuid, p_actor_user_id uuid, p_agreement_id uuid, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $$
DECLARE agreement public.tenant_bilateral_agreements%rowtype;
BEGIN
  PERFORM gridex_bilateral_prodat.lock_source_receipts_v1();
  IF gridex_bilateral_prodat.start_h_editor_v1(p_company_id,p_actor_user_id) IS NOT TRUE
  THEN RAISE EXCEPTION 'bilateral_agreement_actor_forbidden' USING ERRCODE='42501'; END IF;
  IF p_reason IS NULL OR p_reason<>btrim(p_reason) OR length(p_reason) NOT BETWEEN 1 AND 500 OR p_reason ~ '[[:cntrl:]]'
  THEN RAISE EXCEPTION 'bilateral_agreement_reason_required' USING ERRCODE='22023'; END IF;
  UPDATE public.tenant_bilateral_agreements a SET is_enabled=false WHERE a.id=p_agreement_id AND a.company_id=p_company_id
    AND a.capability_code='PRODAT:BILATERAL:normal_start_h'
    AND NOT EXISTS(SELECT FROM gridex_bilateral_prodat.start_h_decisions d WHERE d.agreement_id=a.id AND d.decision='withdrawn') RETURNING * INTO agreement;
  IF agreement.id IS NULL THEN RAISE EXCEPTION 'bilateral_agreement_not_found' USING ERRCODE='P0002'; END IF;
  INSERT INTO gridex_bilateral_prodat.start_h_decisions(company_id,environment,agreement_id,decision,agreement,actor_user_id,reason)
    VALUES(p_company_id,agreement.environment,agreement.id,'withdrawn',to_jsonb(agreement),p_actor_user_id,p_reason);
  INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,new_values,metadata)
    VALUES(p_company_id,p_actor_user_id,'tenant_bilateral_agreement',agreement.id::text,'bilateral_prodat_agreement_withdrawn',
      jsonb_build_object('environment',agreement.environment,'reason',p_reason),jsonb_build_object('rule','AV05'));
  RETURN jsonb_build_object('agreementId',agreement.id,'status','withdrawn');
END
$$;

-- Bolagets avtal om Z03H och vad som gäller för vart och ett just nu.
CREATE FUNCTION public.gridex_list_bilateral_prodat_agreements_v1(p_company_id uuid, p_actor_user_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF (public.canonical_actor_is_platform_admin(p_actor_user_id) IS TRUE OR (public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'communication.read') IS TRUE
      AND public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'contracts.read') IS TRUE)) IS NOT TRUE
  THEN RAISE EXCEPTION 'bilateral_agreement_actor_forbidden' USING ERRCODE='42501'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.id,'environment',a.environment,'sourceReference',a.source_reference,
      'firstDay',a.terms->>'firstDay','lastDay',a.terms->>'lastDay',
      'gridCompany',(SELECT min(o.name) FROM public.grid_owners o WHERE o.company_id=a.company_id AND o.environment=a.environment AND o.platform_market_actor_id=a.counterparty_actor_id),
      'status',CASE WHEN ended.id IS NOT NULL THEN 'withdrawn' WHEN a.valid_to<=clock_timestamp() THEN 'expired' WHEN ok.id IS NULL OR NOT a.is_enabled THEN 'waiting'
        WHEN a.valid_from>clock_timestamp() THEN 'future' ELSE 'active' END) ORDER BY a.environment,a.valid_from DESC,a.id),'[]'::jsonb)
    FROM public.tenant_bilateral_agreements a
    LEFT JOIN gridex_bilateral_prodat.start_h_decisions ok ON ok.agreement_id=a.id AND ok.decision='approved'
    LEFT JOIN gridex_bilateral_prodat.start_h_decisions ended ON ended.agreement_id=a.id AND ended.decision='withdrawn'
    WHERE a.company_id=p_company_id AND a.capability_code='PRODAT:BILATERAL:normal_start_h');
END
$$;

-- Binder ett godkänt avtal som gäller nu till anläggningens nätområde, parterna och dagens utgåva. Gör inget när
-- det redan är gjort eller när inget sådant avtal finns. Prövningen efteråt avgör om H får användas.
CREATE FUNCTION gridex_bilateral_prodat.open_start_h_ground_v1(p_company_id uuid, p_point_id uuid, p_actor_user_id uuid, p_environment text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $$
DECLARE point public.metering_points%rowtype; approval gridex_bilateral_prodat.start_h_decisions%rowtype; pack uuid; selector jsonb; found_scope jsonb; bytes bytea;
  a gridex_bilateral_prodat.artifacts%rowtype; g gridex_bilateral_prodat.profile_versions%rowtype; review uuid;
BEGIN
  PERFORM gridex_bilateral_prodat.lock_source_receipts_v1();
  SELECT * INTO point FROM public.metering_points WHERE id=p_point_id AND company_id=p_company_id;
  SELECT d.* INTO approval FROM gridex_bilateral_prodat.start_h_decisions d JOIN public.tenant_bilateral_agreements t ON t.id=d.agreement_id AND t.company_id=d.company_id
    WHERE d.company_id=p_company_id AND d.environment=p_environment AND d.decision='approved' AND t.is_enabled AND t.valid_from<=now() AND (t.valid_to IS NULL OR now()<t.valid_to)
      AND t.counterparty_actor_id=gridex_e66_intake.av10_counterparty_v1(point.grid_owner_ediel_id)
      AND NOT EXISTS(SELECT FROM gridex_bilateral_prodat.start_h_decisions w WHERE w.agreement_id=d.agreement_id AND w.decision='withdrawn');
  IF approval.id IS NULL OR nullif(point.grid_area_code,'') IS NULL
    OR EXISTS(SELECT FROM gridex_bilateral_prodat.profile_versions v WHERE v.company_id=p_company_id AND v.environment=p_environment AND v.process='normal_start_h'
      AND v.bilateral_agreement_id=approval.agreement_id AND v.grid_area_code=point.grid_area_code AND gridex_bilateral_prodat.ground_current_v1(v.id,p_company_id,now()))
  THEN RETURN; END IF;
  FOR pack IN SELECT p.id FROM public.ediel_rule_packs p WHERE p.family='PRODAT' AND p.market='electricity' AND p.status IN ('active','transition','future')
      AND gridex_bilateral_prodat.guide_applies_v1(p.guide_version,p.guide_revision,(now() AT TIME ZONE 'Europe/Stockholm')::date) ORDER BY p.guide_revision,p.id LOOP
    selector:=jsonb_build_object('environment',p_environment,'kind','normal_start_h','rulePackId',pack,'bilateralAgreementId',approval.agreement_id,'gridAreaCode',point.grid_area_code,
      'validFrom',approval.agreement->>'valid_from','validTo',coalesce(approval.agreement->>'valid_to','9999-12-31T00:00:00Z'));
    found_scope:=gridex_bilateral_prodat.scope_v1(p_company_id,selector);
    EXIT WHEN found_scope IS NOT NULL;
  END LOOP;
  -- Avtalsraden måste vara exakt den som godkändes.
  IF found_scope IS NULL OR found_scope->'agreementBinding' IS DISTINCT FROM approval.agreement THEN RETURN; END IF;
  bytes:=gridex_bilateral_prodat.start_h_source_v1(approval);
  INSERT INTO gridex_bilateral_prodat.artifacts(company_id,environment,selector,scope,scope_hash,source_bytes,source_hash,mime_type,source_reference,source_version,issuer_receipt,receipt_hash,submitted_by)
    VALUES(p_company_id,p_environment,selector,found_scope,encode(sha256(convert_to(found_scope::text,'UTF8')),'hex'),bytes,encode(sha256(bytes),'hex'),'application/json',
      approval.agreement->>'source_reference','1',NULL,encode(sha256(convert_to('null','UTF8')),'hex'),p_actor_user_id)
    ON CONFLICT (company_id,environment,scope_hash,source_hash,receipt_hash) DO NOTHING RETURNING * INTO a;
  IF a.id IS NULL THEN RETURN; END IF;
  INSERT INTO gridex_bilateral_prodat.reviews(company_id,artifact_id,reviewer_user_id,decision,reason,missing,reviewed_at)
    VALUES(p_company_id,a.id,approval.actor_user_id,'approved',approval.reason,'[]',approval.decided_at) RETURNING id INTO review;
  INSERT INTO gridex_bilateral_prodat.profile_versions(company_id,environment,legal_actor_id,dso_actor_id,grid_area_code,process,bilateral_agreement_id,consumption_supply_period_id,
      source_reference,source_sha256,legal_decision_reference,registry_version,approved_by,approved_at,valid_from,valid_to)
    VALUES(p_company_id,p_environment,(a.scope->>'legalActorId')::uuid,(a.scope->>'dsoActorId')::uuid,a.scope->>'gridArea','normal_start_h',approval.agreement_id,NULL,
      a.source_reference,a.source_hash,'superadmin:'||approval.id::text,a.source_version||':'||a.scope_hash,approval.actor_user_id,approval.decided_at,
      (a.scope->>'validFrom')::timestamptz,(a.scope->>'validTo')::timestamptz) RETURNING * INTO g;
  INSERT INTO gridex_bilateral_prodat.origins(ground_id,company_id,artifact_id,review_id,ground_binding) VALUES(g.id,p_company_id,a.id,review,to_jsonb(g)-'revoked_at');
  INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,new_values,metadata)
    VALUES(p_company_id,p_actor_user_id,'tenant_bilateral_agreement',approval.agreement_id::text,'bilateral_prodat_agreement_bound',
      jsonb_build_object('environment',p_environment,'gridAreaCode',g.grid_area_code,'profileVersionId',g.id,'sourceVersion',a.scope->>'sourceVersion'),jsonb_build_object('rule','AV05'));
END
$$;

-- Väljer H på ett enskilt byte, eller tar tillbaka valet. H sparas bara när en gällande överenskommelse täcker ärendet;
-- annars rullas allt tillbaka. Efter att ett Z03 har skapats ändras valet inte.
CREATE FUNCTION public.gridex_choose_bilateral_switch_h_v1(p_company_id uuid, p_switch_id uuid, p_actor_user_id uuid, p_environment text, p_use boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE sw public.supplier_switch_requests%rowtype; before_variant text; qualified jsonb;
BEGIN
  PERFORM gridex_bilateral_prodat.lock_source_receipts_v1();
  IF gridex_bilateral_prodat.actor_v1(p_company_id,p_actor_user_id,'archive') IS NOT TRUE
  THEN RAISE EXCEPTION 'bilateral_switch_actor_forbidden' USING ERRCODE='42501'; END IF;
  IF p_use IS NULL OR (p_environment IN ('test','production')) IS NOT TRUE
  THEN RAISE EXCEPTION 'bilateral_switch_choice_invalid' USING ERRCODE='22023'; END IF;
  SELECT * INTO sw FROM public.supplier_switch_requests WHERE id=p_switch_id AND company_id=p_company_id FOR UPDATE;
  IF sw.id IS NULL THEN RAISE EXCEPTION 'bilateral_switch_not_found' USING ERRCODE='P0002'; END IF;
  IF sw.request_type IS DISTINCT FROM 'switch' THEN RAISE EXCEPTION 'bilateral_switch_type_required' USING ERRCODE='23514'; END IF;
  IF sw.outbound_z03_message_id IS NOT NULL OR sw.inbound_z04_message_id IS NOT NULL OR sw.lifecycle_blocked IS DISTINCT FROM false
    OR sw.paused_at IS NOT NULL OR (sw.status IN ('draft','prepared','queued')) IS NOT TRUE
  THEN RAISE EXCEPTION 'bilateral_switch_not_open' USING ERRCODE='55000'; END IF;
  before_variant:=sw.prodat_variant;
  -- request_type skrivs med samma värde så att ärendets övriga processuppgifter räknas om i samma ändring.
  UPDATE public.supplier_switch_requests SET request_type=request_type,prodat_variant=CASE WHEN p_use THEN 'H' END,
      prodat_reason=CASE WHEN p_use THEN 'Z25' END,updated_by=p_actor_user_id,updated_at=now()
    WHERE id=sw.id AND company_id=p_company_id RETURNING * INTO sw;
  IF p_use THEN
    PERFORM gridex_bilateral_prodat.open_start_h_ground_v1(p_company_id,sw.metering_point_id,p_actor_user_id,p_environment);
    qualified:=public.ediel_qualify_bilateral_prodat_switch_preparation_v1(p_company_id,sw.id,p_actor_user_id,p_environment);
    IF qualified IS NULL OR sw.prodat_variant IS DISTINCT FROM 'H' OR sw.prodat_reason IS DISTINCT FROM 'Z25'
    THEN RAISE EXCEPTION 'bilateral_switch_agreement_not_current' USING ERRCODE='23514'; END IF;
  END IF;
  IF before_variant IS DISTINCT FROM sw.prodat_variant THEN
    INSERT INTO public.supplier_switch_events(company_id,switch_request_id,event_type,event_status,message,payload,created_by)
      VALUES(p_company_id,sw.id,CASE WHEN p_use THEN 'bilateral_h_chosen' ELSE 'bilateral_h_removed' END,'success',
        CASE WHEN p_use THEN 'Z03 sänds som H (Z25) enligt överenskommelsen med nätföretaget.' ELSE 'Valet av H är borttaget. Z03 sänds som ett vanligt byte.' END,
        jsonb_build_object('environment',p_environment,'variant',sw.prodat_variant,'profileVersionId',qualified->>'profileVersionId'),p_actor_user_id);
  END IF;
  RETURN jsonb_build_object('switchId',sw.id,'variant',sw.prodat_variant,'reason',sw.prodat_reason);
END
$$;

DO $grants$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='gridex_bilateral_prodat'
    AND p.proname IN ('guide_applies_v1','start_h_source_v1','start_h_approved_v1','start_h_recorded_v1','sent_start_h_v1','start_h_editor_v1','open_start_h_ground_v1') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f);
  END LOOP;
END
$grants$;
REVOKE ALL ON FUNCTION public.gridex_register_bilateral_prodat_agreement_v1(uuid,text,uuid,uuid,date,date,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_approve_bilateral_prodat_agreement_v1(uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_withdraw_bilateral_prodat_agreement_v1(uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_list_bilateral_prodat_agreements_v1(uuid,uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_choose_bilateral_switch_h_v1(uuid,uuid,uuid,text,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_register_bilateral_prodat_agreement_v1(uuid,text,uuid,uuid,date,date,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_approve_bilateral_prodat_agreement_v1(uuid,uuid,uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_withdraw_bilateral_prodat_agreement_v1(uuid,uuid,uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_list_bilateral_prodat_agreements_v1(uuid,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_choose_bilateral_switch_h_v1(uuid,uuid,uuid,text,boolean) TO service_role;
COMMIT;
