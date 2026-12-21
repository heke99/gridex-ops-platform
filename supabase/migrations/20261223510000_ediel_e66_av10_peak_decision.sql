-- R04 / AV10. E66 with a separate maximum demand is sent only by bilateral
-- agreement (UTILTS-APERAK 25.A-5 §3.2.4, s. 24, figur 14). Owner decision E35:
-- the peak product is checked against the agreement with that counterparty and
-- data without an agreement stays outside operational use. No negative answer
-- follows from a missing agreement.
--
-- 20261219000300/000400 already store the source, the energy value and the
-- hold. This migration adds the terms per company, party, point and period, the
-- comparison with the held source (DGI also needs a current permission for the
-- peak product) and the operator's decision. It creates no message, no billing
-- underlay and no request completion.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE gridex_e66_intake.separate_peak_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  environment text NOT NULL CHECK (environment IN ('test','production')),
  source_id uuid NOT NULL REFERENCES public.ediel_messages(id),
  previous_id uuid UNIQUE REFERENCES gridex_e66_intake.separate_peak_decisions(id),
  decision text NOT NULL CHECK (decision IN ('approved','rejected')),
  reason text NOT NULL CHECK (reason=btrim(reason) AND length(reason) BETWEEN 1 AND 500 AND reason !~ '[[:cntrl:]]'),
  agreement_id uuid REFERENCES public.tenant_bilateral_agreements(id),
  permission_basis text,
  basis jsonb NOT NULL,
  basis_sha256 text NOT NULL CHECK (basis_sha256 ~ '^[a-f0-9]{64}$'),
  decided_by uuid NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Only a matched agreement can release the peak; DGI also needs its permission.
  CHECK (decision='rejected' OR (agreement_id IS NOT NULL
    AND (basis#>>'{series,role}'='DDQ' OR (basis#>>'{series,role}'='DGI' AND permission_basis IS NOT NULL))))
);
CREATE UNIQUE INDEX separate_peak_decisions_first_uidx
  ON gridex_e66_intake.separate_peak_decisions (source_id) WHERE previous_id IS NULL;
CREATE INDEX separate_peak_decisions_company_idx
  ON gridex_e66_intake.separate_peak_decisions (company_id,environment,source_id);
ALTER TABLE gridex_e66_intake.separate_peak_decisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_e66_intake.separate_peak_decisions FROM PUBLIC,anon,authenticated,service_role;
-- A changed decision is a new row. The earlier one is never rewritten.
CREATE TRIGGER separate_peak_decisions_immutable BEFORE UPDATE OR DELETE ON gridex_e66_intake.separate_peak_decisions
  FOR EACH ROW EXECUTE FUNCTION gridex_received_sources.permission_transition_immutable_v1();
CREATE TRIGGER separate_peak_decisions_no_truncate BEFORE TRUNCATE ON gridex_e66_intake.separate_peak_decisions
  FOR EACH STATEMENT EXECUTE FUNCTION gridex_received_sources.permission_transition_immutable_v1();

-- The ordinary intake marks the hold in the message report. Only those few rows are indexed.
CREATE INDEX ediel_messages_e66_av10_review_idx ON public.ediel_messages (company_id,environment,id)
  WHERE direction='inbound' AND message_family='UTILTS' AND message_code='E66'
    AND validation_report#>>'{utiltsRuntime,manualReviewReason}'='AV10';

-- The peak series as sent: legal parties, point, period and kilowatt values.
-- NULL means that the pair is not the one complete pair the hold admits.
CREATE FUNCTION gridex_e66_intake.separate_peak_facts_v1(p_raw text, p_application text) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path TO pg_catalog SET "TimeZone" TO 'UTC' AS $facts$
DECLARE
  tokens jsonb := gridex_utilts_binding.wire_tokens_v1(p_raw);
  t jsonb;
  ids text[];
  peak text;
  energy text;
  first_ide integer;
  own_start integer;
  own_end integer;
  offset_value text;
  period text;
  start_at timestamptz;
  end_at timestamptz;
  at timestamptz;
  observations jsonb := '[]';
  timed integer := 0;
BEGIN
  SELECT array_agg(x#>>'{elements,2,0}' ORDER BY (x->>'index')::int),min((x->>'index')::int) INTO ids,first_ide
    FROM jsonb_array_elements(tokens) x WHERE x->>'tag'='IDE';
  IF cardinality(ids) IS DISTINCT FROM 2 THEN RETURN NULL; END IF;
  IF gridex_e66_intake.is_separate_peak_v1(p_raw,p_application,ids[1],ids[2]) THEN peak:=ids[1];energy:=ids[2];
  ELSIF gridex_e66_intake.is_separate_peak_v1(p_raw,p_application,ids[2],ids[1]) THEN peak:=ids[2];energy:=ids[1];
  ELSE RETURN NULL; END IF;
  SELECT (x->>'index')::int INTO STRICT own_start FROM jsonb_array_elements(tokens) x
    WHERE x->>'tag'='IDE' AND x#>>'{elements,2,0}'=peak;
  SELECT min((x->>'index')::int) INTO own_end FROM jsonb_array_elements(tokens) x
    WHERE (x->>'index')::int>own_start AND x->>'tag' IN ('IDE','UNT');
  SELECT x#>>'{elements,1,1}' INTO STRICT offset_value FROM jsonb_array_elements(tokens) x
    WHERE x->>'tag'='DTM' AND (x->>'index')::int<first_ide AND x#>>'{elements,1,0}'='735' AND x#>>'{elements,1,2}'='406';
  SELECT x#>>'{elements,1,1}' INTO STRICT period FROM jsonb_array_elements(tokens) x
    WHERE x->>'tag'='DTM' AND (x->>'index')::int>own_start AND (x->>'index')::int<own_end AND x#>>'{elements,1,0}'='324';
  start_at:=gridex_utilts_binding.esco_local_time_v1(left(period,12),offset_value);
  end_at:=gridex_utilts_binding.esco_local_time_v1(right(period,12),offset_value);
  IF start_at IS NULL OR end_at IS NULL OR start_at>=end_at
    OR gridex_utilts_binding.supported_point_v1(tokens,peak) IS NULL THEN RETURN NULL; END IF;
  FOR t IN SELECT x FROM jsonb_array_elements(tokens) x
    WHERE (x->>'index')::int>own_start AND (x->>'index')::int<own_end ORDER BY (x->>'index')::int LOOP
    IF t->>'tag'='QTY' THEN
      observations:=observations||jsonb_build_array(jsonb_build_object('kw',replace(t#>>'{elements,1,1}',',','.'),'at',NULL));
    ELSIF t->>'tag'='DTM' AND jsonb_array_length(observations)>0 THEN
      -- Field 530b belongs to the preceding QTY+42 and uses format 203.
      at:=gridex_utilts_binding.esco_local_time_v1(t#>>'{elements,1,1}',offset_value);
      IF t#>>'{elements,1,0}' IS DISTINCT FROM '597' OR t#>>'{elements,1,2}' IS DISTINCT FROM '203' OR at IS NULL
        OR observations#>>'{-1,at}' IS NOT NULL OR at<start_at OR at>end_at THEN RETURN NULL; END IF;
      observations:=jsonb_set(observations,'{-1,at}',to_jsonb(to_char(at,'YYYY-MM-DD"T"HH24:MI:SS"Z"')));
      timed:=timed+1;
    END IF;
  END LOOP;
  -- One series is either timed or for the whole period, never both.
  IF jsonb_array_length(observations)=0 OR timed NOT IN (0,jsonb_array_length(observations)) THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'transactionId',peak,'energyTransactionId',energy,'role',split_part(p_application,'-',2),
    'actor',(SELECT x#>>'{elements,2,0}' FROM jsonb_array_elements(tokens) x WHERE x->>'tag'='NAD' AND x#>>'{elements,1,0}'='MS'),
    'legalPartyId',(SELECT x#>>'{elements,2,0}' FROM jsonb_array_elements(tokens) x WHERE x->>'tag'='NAD' AND x#>>'{elements,1,0}'='MR'),
    'objectId',gridex_utilts_binding.supported_point_v1(tokens,peak),
    'product',CASE WHEN timed>0 THEN 'E66-timed-peak' ELSE 'E66-peak' END,
    'start',to_char(start_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),'end',to_char(end_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'observations',observations);
EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN NULL;
END
$facts$;
REVOKE ALL ON FUNCTION gridex_e66_intake.separate_peak_facts_v1(text,text) FROM PUBLIC,anon,authenticated,service_role;

-- The Ediel number identifies the counterparty only while it is verified and current.
CREATE FUNCTION gridex_e66_intake.av10_counterparty_v1(p_ediel_id text) RETURNS uuid
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $party$
  SELECT CASE WHEN count(DISTINCT i.actor_id)=1 THEN (array_agg(i.actor_id))[1] END
  FROM public.platform_actor_identifiers i
  WHERE i.identifier_value=p_ediel_id AND lower(i.identifier_type) IN ('edielid','ediel_id') AND i.is_verified
    AND (i.valid_from IS NULL OR i.valid_from<=(clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date)
    AND (i.valid_to IS NULL OR i.valid_to>=(clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date)
$party$;
REVOKE ALL ON FUNCTION gridex_e66_intake.av10_counterparty_v1(text) FROM PUBLIC,anon,authenticated,service_role;

-- One held source compared with the company's own terms. Every candidate row is
-- returned: an unreadable or duplicate row holds the series and is never dropped.
CREATE FUNCTION gridex_e66_intake.separate_peak_review_v1(p_company uuid, p_environment text, p_source uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog SET "TimeZone" TO 'UTC' AS $review$
DECLARE
  src public.ediel_messages%rowtype;
  mp public.metering_points%rowtype;
  facts jsonb;
  series jsonb;
  ctx jsonb;
  terms jsonb;
  hits jsonb;
  granted jsonb;
  permission text;
  missing text[] := ARRAY[]::text[];
  own_decision jsonb;
BEGIN
  SELECT * INTO src FROM public.ediel_messages WHERE (id,company_id,environment)=(p_source,p_company,p_environment)
    AND message_standard='edifact' AND direction='inbound' AND message_family='UTILTS' AND message_code='E66';
  IF src.id IS NULL OR NOT (EXISTS(SELECT FROM gridex_e66_intake.separate_peak_holds h
        WHERE (h.source_id,h.company_id,h.environment)=(p_source,p_company,p_environment))
      OR src.validation_report#>>'{utiltsRuntime,manualReviewReason}' IS NOT DISTINCT FROM 'AV10') THEN RETURN NULL; END IF;
  SELECT jsonb_build_object('id',d.id,'decision',d.decision,'reason',d.reason,'agreementId',d.agreement_id,
      'decidedBy',d.decided_by,'decidedAt',d.decided_at) INTO own_decision
    FROM gridex_e66_intake.separate_peak_decisions d WHERE (d.source_id,d.company_id)=(p_source,p_company)
      AND NOT EXISTS(SELECT FROM gridex_e66_intake.separate_peak_decisions n WHERE n.previous_id=d.id);
  facts:=gridex_e66_intake.separate_peak_facts_v1(src.raw_payload,src.application_reference);
  IF facts IS NULL THEN
    RETURN jsonb_build_object('sourceId',src.id,'receivedAt',src.message_received_at,'status','held',
      'missing',ARRAY['series'],'series',NULL,'terms','[]'::jsonb,'permission',NULL,'decision',own_decision);
  END IF;

  -- The role and legal party come from the received source, never from the caller.
  BEGIN
    ctx:=gridex_ediel_ack_replay.require_current_source_role_v2(p_company,p_environment,p_source);
  EXCEPTION WHEN raise_exception OR insufficient_privilege OR object_not_in_prerequisite_state OR no_data_found OR too_many_rows THEN ctx:=NULL;
  END;
  IF ctx IS NULL OR ctx->>'legalEdielId' IS DISTINCT FROM facts->>'legalPartyId'
    OR coalesce(CASE facts->>'role' WHEN 'DDQ' THEN ctx->>'actorRole' IN ('electricity_supplier','supplier')
        WHEN 'DGI' THEN ctx->>'actorRole' IN ('energy_service_company','esco') END,false) IS NOT TRUE
  THEN missing:=array_append(missing,'receiver'); END IF;
  BEGIN
    SELECT x.* INTO STRICT mp FROM public.metering_points x JOIN public.grid_owners g
        ON g.id=x.grid_owner_id AND g.company_id=x.company_id AND g.environment=p_environment AND g.is_active
          AND g.ediel_id=facts->>'actor'
      WHERE x.company_id=p_company AND x.normalized_metering_point_id=facts->>'objectId';
  EXCEPTION WHEN no_data_found OR too_many_rows THEN mp:=NULL;missing:=array_append(missing,'point');
  END;
  series:=(facts-'observations'-'transactionId'-'energyTransactionId')||jsonb_build_object(
    'companyId',p_company,'environment',p_environment,'caseId',p_source,'purpose','metering');

  -- A term covers the series only when its own period contains the whole series.
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'agreementId',a.id,'reference',a.source_reference,'verified',a.terms->'verified','agreement',a.terms->>'agreement',
      'companyId',a.company_id,'environment',a.environment,'caseId',p_source,'legalPartyId',a.terms->>'legalPartyId',
      'objectId',a.terms->>'objectId','role',a.terms->>'role','purpose',a.terms->>'purpose','actor',a.terms->>'actor',
      'product',a.terms->>'product','permission',NULL,
      'start',CASE WHEN covered THEN facts->>'start' ELSE to_char(a.valid_from,'YYYY-MM-DD"T"HH24:MI:SS"Z"') END,
      'end',CASE WHEN covered THEN facts->>'end' ELSE coalesce(to_char(a.valid_to,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),'open') END)
      ORDER BY a.valid_from,a.id),'[]') INTO terms
    FROM public.tenant_bilateral_agreements a
      CROSS JOIN LATERAL (SELECT a.valid_from<=(facts->>'start')::timestamptz
        AND (a.valid_to IS NULL OR (facts->>'end')::timestamptz<=a.valid_to) AS covered) c
    WHERE a.company_id=p_company AND a.environment=p_environment AND a.is_enabled AND a.terms->>'agreement'='AV10'
      AND a.counterparty_actor_id=gridex_e66_intake.av10_counterparty_v1(facts->>'actor')
      AND a.terms->>'objectId'=facts->>'objectId';
  SELECT coalesce(jsonb_agg(x),'[]') INTO hits FROM jsonb_array_elements(terms) x
    WHERE x @> series AND x->'verified'='true'::jsonb AND nullif(btrim(x->>'reference'),'') IS NOT NULL;
  IF jsonb_array_length(hits)=0 THEN missing:=array_append(missing,'agreement');
  ELSIF jsonb_array_length(hits)>1 THEN missing:=array_append(missing,'agreement_ambiguous'); END IF;

  -- DGI: the same current grant and market permission that the positive answer
  -- needs, here for the peak product, this point, its customer and the period.
  IF facts->>'role'='DGI' THEN
    IF ctx IS NOT NULL AND mp.id IS NOT NULL THEN
      BEGIN
        granted:=gridex_ediel_ack_replay.current_service_grant_set_v2(p_company,p_environment,ctx,facts->>'actor',
          facts->>'objectId','8716867000016',(facts->>'start')::timestamptz,(facts->>'end')::timestamptz,
          jsonb_build_object('metering',jsonb_build_object('capability','write','customerId',mp.customer_id,
            'meteringPointId',mp.id,'siteId',coalesce(mp.customer_site_id,mp.site_id))),NULL);
        SELECT string_agg(x#>>'{grant,id}',',' ORDER BY x#>>'{grant,id}') INTO permission FROM jsonb_array_elements(granted) x;
      EXCEPTION WHEN raise_exception OR insufficient_privilege OR object_not_in_prerequisite_state OR no_data_found OR too_many_rows THEN permission:=NULL;
      END;
    END IF;
    IF permission IS NULL THEN missing:=array_append(missing,'permission'); END IF;
  END IF;
  RETURN jsonb_build_object('sourceId',src.id,'receivedAt',src.message_received_at,
    'status',CASE WHEN cardinality(missing)=0 THEN 'matched' ELSE 'held' END,'missing',to_jsonb(missing),
    'series',series,'transactionId',facts->>'transactionId','energyTransactionId',facts->>'energyTransactionId',
    'observations',facts->'observations','meteringPointId',mp.id,'customerId',mp.customer_id,
    'terms',terms,'agreementId',CASE WHEN jsonb_array_length(hits)=1 THEN hits#>>'{0,agreementId}' END,
    'permission',permission,'decision',own_decision);
END
$review$;
REVOKE ALL ON FUNCTION gridex_e66_intake.separate_peak_review_v1(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_e66_intake.require_peak_operator_v1(p_company uuid, p_environment text, p_actor uuid, p_permission text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $actor$BEGIN
  IF p_company IS NULL OR p_actor IS NULL OR (p_environment IN ('test','production')) IS NOT TRUE
    OR public.gridex_actor_has_company_permission(p_actor,p_company,p_permission) IS NOT TRUE
  THEN RAISE EXCEPTION 'e66_peak_operator_required' USING ERRCODE='42501'; END IF;
END$actor$;
REVOKE ALL ON FUNCTION gridex_e66_intake.require_peak_operator_v1(uuid,text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.gridex_read_e66_peak_reviews_v1(
  p_company_id uuid, p_environment text, p_actor_user_id uuid, p_source_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $read$
DECLARE result jsonb;
BEGIN
  PERFORM gridex_e66_intake.require_peak_operator_v1(p_company_id,p_environment,p_actor_user_id,'metering.read');
  SELECT coalesce(jsonb_agg(r ORDER BY (r->'decision'<>'null'::jsonb),r->>'receivedAt' DESC,r->>'sourceId'),'[]') INTO result
  FROM (
    SELECT gridex_e66_intake.separate_peak_review_v1(p_company_id,p_environment,m.id) r
    FROM public.ediel_messages m
    WHERE m.company_id=p_company_id AND m.environment=p_environment AND m.id IN (
      SELECT h.source_id FROM gridex_e66_intake.separate_peak_holds h
        WHERE h.company_id=p_company_id AND h.environment=p_environment AND (p_source_id IS NULL OR h.source_id=p_source_id)
      UNION ALL
      SELECT v.id FROM public.ediel_messages v
        WHERE v.company_id=p_company_id AND v.environment=p_environment AND v.direction='inbound'
          AND v.message_family='UTILTS' AND v.message_code='E66' AND v.validation_report#>>'{utiltsRuntime,manualReviewReason}'='AV10'
          AND (p_source_id IS NULL OR v.id=p_source_id))
    ORDER BY m.message_received_at DESC NULLS LAST,m.id LIMIT 100
  ) x WHERE r IS NOT NULL;
  RETURN result;
END
$read$;
REVOKE ALL ON FUNCTION public.gridex_read_e66_peak_reviews_v1(uuid,text,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_read_e66_peak_reviews_v1(uuid,text,uuid,uuid) TO service_role;

-- Terms for one own point and one peak product. Parties and identities are read
-- from the registers; the caller supplies only the signed period and reference.
CREATE FUNCTION public.gridex_register_e66_av10_terms_v1(
  p_company_id uuid, p_environment text, p_actor_user_id uuid, p_metering_point_id uuid, p_role text, p_product text,
  p_valid_from timestamptz, p_valid_to timestamptz, p_source_reference text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $terms$
DECLARE
  mp public.metering_points%rowtype;
  owner public.grid_owners%rowtype;
  legal text[];
  counterparty uuid;
  saved uuid;
BEGIN
  PERFORM gridex_e66_intake.require_peak_operator_v1(p_company_id,p_environment,p_actor_user_id,'metering.write');
  IF (p_role IN ('DDQ','DGI')) IS NOT TRUE OR (p_product IN ('E66-peak','E66-timed-peak')) IS NOT TRUE
    OR p_valid_from IS NULL OR NOT isfinite(p_valid_from) OR (p_valid_to IS NOT NULL AND (NOT isfinite(p_valid_to) OR p_valid_to<=p_valid_from))
    OR p_source_reference IS NULL OR p_source_reference<>btrim(p_source_reference)
    OR length(p_source_reference) NOT BETWEEN 1 AND 200 OR p_source_reference ~ '[[:cntrl:]]'
  THEN RAISE EXCEPTION 'e66_av10_terms_invalid' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('e66-av10:'||p_company_id::text||':'||p_environment,0));
  SELECT * INTO mp FROM public.metering_points WHERE id=p_metering_point_id AND company_id=p_company_id FOR SHARE;
  SELECT * INTO owner FROM public.grid_owners WHERE id=mp.grid_owner_id AND company_id=p_company_id
    AND environment=p_environment AND is_active FOR SHARE;
  IF mp.id IS NULL OR owner.id IS NULL OR (mp.normalized_metering_point_id ~ '^[0-9]{18}$') IS NOT TRUE
  THEN RAISE EXCEPTION 'e66_av10_point_required' USING ERRCODE='23514'; END IF;
  counterparty:=gridex_e66_intake.av10_counterparty_v1(owner.ediel_id);
  IF counterparty IS NULL OR counterparty IS DISTINCT FROM owner.platform_market_actor_id
  THEN RAISE EXCEPTION 'e66_av10_counterparty_required' USING ERRCODE='23514'; END IF;
  SELECT array_agg(DISTINCT i.identifier_value) INTO legal FROM public.tenant_actor_identifiers i
    JOIN public.tenant_actor_roles r ON r.company_id=i.company_id AND r.environment=i.environment AND r.actor_id=i.actor_id
      AND r.valid_from<=clock_timestamp() AND (r.valid_to IS NULL OR clock_timestamp()<r.valid_to)
      AND r.role_code=ANY(CASE p_role WHEN 'DDQ' THEN ARRAY['electricity_supplier','supplier'] ELSE ARRAY['energy_service_company','esco'] END)
    WHERE i.company_id=p_company_id AND i.environment=p_environment AND i.identifier_type='EdielId'
      AND i.valid_from<=clock_timestamp() AND (i.valid_to IS NULL OR clock_timestamp()<i.valid_to);
  IF cardinality(legal) IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'e66_av10_legal_party_required' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT FROM public.tenant_bilateral_agreements a WHERE a.company_id=p_company_id AND a.environment=p_environment
      AND a.counterparty_actor_id=counterparty AND a.is_enabled AND a.terms->>'agreement'='AV10'
      AND a.terms->>'objectId'=mp.normalized_metering_point_id AND a.terms->>'role'=p_role AND a.terms->>'product'=p_product
      AND tstzrange(a.valid_from,a.valid_to,'[)') && tstzrange(p_valid_from,p_valid_to,'[)'))
  THEN RAISE EXCEPTION 'e66_av10_terms_overlap' USING ERRCODE='23505'; END IF;
  INSERT INTO public.tenant_bilateral_agreements(company_id,environment,counterparty_actor_id,capability_code,terms,is_enabled,valid_from,valid_to,source_reference)
    -- The table allows one row per code and start. The random part keeps a corrected row apart from the one it replaces.
    VALUES(p_company_id,p_environment,counterparty,'utilts_e66_av10:'||gen_random_uuid()::text,
      jsonb_build_object('version',1,'verified',true,'agreement','AV10','legalPartyId',legal[1],'actor',owner.ediel_id,'role',p_role,
        'purpose','metering','objectId',mp.normalized_metering_point_id,'product',p_product,'meteringPointId',mp.id),
      true,p_valid_from,p_valid_to,p_source_reference) RETURNING id INTO saved;
  INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,new_values,metadata)
    VALUES(p_company_id,p_actor_user_id,'tenant_bilateral_agreement',saved::text,'e66_av10_terms_registered',
      jsonb_build_object('environment',p_environment,'meteringPointId',mp.id,'role',p_role,'product',p_product,
        'validFrom',p_valid_from,'validTo',p_valid_to,'sourceReference',p_source_reference),jsonb_build_object('rule','AV10'));
  RETURN jsonb_build_object('agreementId',saved);
END
$terms$;
REVOKE ALL ON FUNCTION public.gridex_register_e66_av10_terms_v1(uuid,text,uuid,uuid,text,text,timestamptz,timestamptz,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_register_e66_av10_terms_v1(uuid,text,uuid,uuid,text,text,timestamptz,timestamptz,text) TO service_role;

-- A wrongly registered term is switched off, never deleted. Earlier decisions keep their own basis.
CREATE FUNCTION public.gridex_revoke_e66_av10_terms_v1(
  p_company_id uuid, p_environment text, p_actor_user_id uuid, p_agreement_id uuid, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $revoke$
BEGIN
  PERFORM gridex_e66_intake.require_peak_operator_v1(p_company_id,p_environment,p_actor_user_id,'metering.write');
  IF p_reason IS NULL OR p_reason<>btrim(p_reason) OR length(p_reason) NOT BETWEEN 1 AND 500 OR p_reason ~ '[[:cntrl:]]'
  THEN RAISE EXCEPTION 'e66_av10_reason_required' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('e66-av10:'||p_company_id::text||':'||p_environment,0));
  UPDATE public.tenant_bilateral_agreements SET is_enabled=false WHERE id=p_agreement_id AND company_id=p_company_id
    AND environment=p_environment AND is_enabled AND terms->>'agreement'='AV10';
  IF NOT FOUND THEN RAISE EXCEPTION 'e66_av10_terms_not_found' USING ERRCODE='P0002'; END IF;
  INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,new_values,metadata)
    VALUES(p_company_id,p_actor_user_id,'tenant_bilateral_agreement',p_agreement_id::text,'e66_av10_terms_revoked',
      jsonb_build_object('environment',p_environment,'reason',p_reason),jsonb_build_object('rule','AV10'));
  RETURN jsonb_build_object('agreementId',p_agreement_id);
END
$revoke$;
REVOKE ALL ON FUNCTION public.gridex_revoke_e66_av10_terms_v1(uuid,text,uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_revoke_e66_av10_terms_v1(uuid,text,uuid,uuid,text) TO service_role;

CREATE FUNCTION public.gridex_decide_e66_peak_v1(
  p_company_id uuid, p_environment text, p_actor_user_id uuid, p_source_id uuid, p_decision text, p_reason text,
  p_previous_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $decide$
DECLARE
  review jsonb;
  current_id uuid;
  saved uuid;
  own_basis jsonb;
  receipt jsonb;
BEGIN
  PERFORM gridex_e66_intake.require_peak_operator_v1(p_company_id,p_environment,p_actor_user_id,'metering.write');
  IF (p_decision IN ('approved','rejected')) IS NOT TRUE OR p_reason IS NULL OR p_reason<>btrim(p_reason)
    OR length(p_reason) NOT BETWEEN 1 AND 500 OR p_reason ~ '[[:cntrl:]]'
  THEN RAISE EXCEPTION 'e66_peak_decision_invalid' USING ERRCODE='22023'; END IF;
  -- Terms cannot be registered or revoked while they are being decided on.
  PERFORM pg_advisory_xact_lock(hashtextextended('e66-av10:'||p_company_id::text||':'||p_environment,0));
  review:=gridex_e66_intake.separate_peak_review_v1(p_company_id,p_environment,p_source_id);
  IF review IS NULL THEN RAISE EXCEPTION 'e66_peak_review_not_found' USING ERRCODE='P0002'; END IF;
  current_id:=(review#>>'{decision,id}')::uuid;
  -- The same form sent twice returns the stored decision.
  IF current_id IS NOT NULL AND current_id IS DISTINCT FROM p_previous_id
    AND EXISTS(SELECT FROM gridex_e66_intake.separate_peak_decisions d WHERE d.id=current_id
      AND (d.decision,d.reason,d.decided_by)=(p_decision,p_reason,p_actor_user_id) AND d.previous_id IS NOT DISTINCT FROM p_previous_id)
  THEN RETURN jsonb_build_object('decisionId',current_id,'decision',p_decision,'replayed',true); END IF;
  IF current_id IS DISTINCT FROM p_previous_id THEN RAISE EXCEPTION 'e66_peak_decision_changed' USING ERRCODE='40001'; END IF;
  IF p_decision='approved' AND review->>'status'<>'matched' THEN
    RAISE EXCEPTION 'e66_peak_not_agreed:%',(SELECT string_agg(x,',') FROM jsonb_array_elements_text(review->'missing') x) USING ERRCODE='55000';
  END IF;
  own_basis:=review-'decision';
  INSERT INTO gridex_e66_intake.separate_peak_decisions(company_id,environment,source_id,previous_id,decision,reason,agreement_id,permission_basis,basis,basis_sha256,decided_by)
    VALUES(p_company_id,p_environment,p_source_id,current_id,p_decision,p_reason,
      CASE WHEN p_decision='approved' THEN (review->>'agreementId')::uuid END,CASE WHEN p_decision='approved' THEN review->>'permission' END,
      own_basis,encode(sha256(convert_to(own_basis::text,'UTF8')),'hex'),p_actor_user_id) RETURNING id INTO saved;
  receipt:=jsonb_build_object('kind','separate_peak_decision','decisionId',saved,'decision',p_decision,'previousId',current_id,'sourceId',p_source_id);
  INSERT INTO public.ediel_message_events(company_id,ediel_message_id,message_id,event_type,event_status,message,payload,event_payload,created_by)
    VALUES(p_company_id,p_source_id,p_source_id,'manual_note',CASE p_decision WHEN 'approved' THEN 'success' ELSE 'warning' END,
      CASE p_decision WHEN 'approved' THEN 'Maxeffekten är godkänd enligt tilläggsavtalet (AV10).'
        ELSE 'Maxeffekten är avslagen och hålls utanför användning. Energin och kvittensen ändras inte.' END,receipt,receipt,p_actor_user_id);
  INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,new_values,metadata)
    VALUES(p_company_id,p_actor_user_id,'e66_peak_decision',saved::text,'e66_peak_'||p_decision,
      receipt||jsonb_build_object('reason',p_reason,'agreementId',review->>'agreementId'),jsonb_build_object('rule','AV10'));
  -- The AV10 question is answered. The hold on this row must not return on a later run.
  UPDATE public.ediel_inbound_business_decisions SET updated_at=now(),
      metadata=metadata||jsonb_build_object('e66PeakDecision',receipt-'kind'),
      decision_status=CASE WHEN decision_status='pending_review' AND matched_metering_point_id IS NOT NULL THEN 'ready_to_answer' ELSE decision_status END,
      recommended_action=CASE p_decision WHEN 'approved' THEN 'Maxeffekten är godkänd enligt tilläggsavtalet.' ELSE 'Maxeffekten är avslagen. Använd bara energin.' END
    WHERE company_id=p_company_id AND ediel_message_id=p_source_id AND message_family='UTILTS' AND message_code='E66';
  RETURN jsonb_build_object('decisionId',saved,'decision',p_decision,'replayed',false);
END
$decide$;
REVOKE ALL ON FUNCTION public.gridex_decide_e66_peak_v1(uuid,text,uuid,uuid,text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_decide_e66_peak_v1(uuid,text,uuid,uuid,text,text,uuid) TO service_role;
COMMIT;
