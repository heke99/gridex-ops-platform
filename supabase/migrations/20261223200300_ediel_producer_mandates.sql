-- R44.3 rad 286 (R09, B.Q20), ägarbeslut 2026-12-21: Gridex agerar även ombud för elproducenter.
--
-- Ett producentmandat är uppdraget från en elproducent att få ansöka om start eller avslut
-- för en inmatningspunkt. Källan (B.Q20) säger att mandatet inte gör bolaget till DGI och att
-- nätföretagets process inte är definierad. Därför ger mandatet bara ett ärende under
-- manuell handläggning. Z13 och Z18 är fortsatt spärrade utan styrkt DGI-roll
-- (lib/ediel/flows/prodatServicePermission.ts) och inget skickas härifrån.
--
-- Varför inte powers_of_attorney: den tabellen är kundens fullmakt för leverantörsbyte och
-- anläggningsuppgifter, kräver godkänd fullmaktstext, och varje ny rad skickar en händelse
-- till partner (powers_of_attorney_partner_api_events_v2). Dokumentet kan däremot vara ett
-- befintligt customer_authorization_documents. Producenten är en befintlig kundpost, så
-- namn och organisationsnummer sparas inte en gång till.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE TABLE public.ediel_producer_mandates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies (id) ON DELETE CASCADE,
  environment text NOT NULL CHECK (environment IN ('test', 'production')),
  producer_customer_id uuid NOT NULL,
  metering_point_id uuid NOT NULL,
  operations text[] NOT NULL CHECK (cardinality(operations) > 0 AND operations <@ ARRAY['start', 'end']),
  scope_description text NOT NULL CHECK (length(btrim(scope_description)) BETWEEN 3 AND 500),
  document_reference text NOT NULL CHECK (length(btrim(document_reference)) BETWEEN 1 AND 300),
  document_id uuid REFERENCES public.customer_authorization_documents (id) ON DELETE RESTRICT,
  valid_from date NOT NULL,
  valid_to date CHECK (valid_to >= valid_from),
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_by uuid,
  revocation_reference text CHECK (length(btrim(revocation_reference)) BETWEEN 1 AND 300),
  CONSTRAINT ediel_producer_mandates_company_id_key UNIQUE (company_id, id),
  CONSTRAINT ediel_producer_mandates_revoked CHECK ((revoked_at IS NULL) = (revoked_by IS NULL)
    AND (revoked_at IS NULL) = (revocation_reference IS NULL)),
  CONSTRAINT ediel_producer_mandates_customer_fkey FOREIGN KEY (producer_customer_id, company_id)
    REFERENCES public.customers (id, company_id) ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT ediel_producer_mandates_point_fkey FOREIGN KEY (company_id, metering_point_id)
    REFERENCES public.metering_points (company_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX ediel_producer_mandates_document_uidx ON public.ediel_producer_mandates
  (company_id, environment, metering_point_id, document_reference) WHERE revoked_at IS NULL;
CREATE INDEX ediel_producer_mandates_customer_idx ON public.ediel_producer_mandates (company_id, producer_customer_id);
CREATE INDEX ediel_producer_mandates_document_idx ON public.ediel_producer_mandates (document_id) WHERE document_id IS NOT NULL;

ALTER TABLE public.ediel_producer_mandates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_producer_mandates FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ediel_producer_mandates FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.ediel_producer_mandates TO authenticated, service_role;
CREATE POLICY ediel_producer_mandates_company_read ON public.ediel_producer_mandates
  AS PERMISSIVE FOR SELECT TO authenticated USING (public.gridex_can_read_company(company_id));
CREATE POLICY ediel_producer_mandates_company_guard ON public.ediel_producer_mandates
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.gridex_can_read_company(company_id)) WITH CHECK (public.gridex_can_read_company(company_id));

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('ediel_producer_mandates', 'tenant', 'Uppdrag från elproducent per bolag, kundpost och inmatningspunkt (B.Q20); company_id NOT NULL, RLS per bolag, skrivs bara av gridex_producer_mandate_*.', NULL, 'migration:20261223200300')
ON CONFLICT (table_name) DO NOTHING;

-- Mandatets läge vid en dag, med de uppgifter prövningen behöver. Läget räknas alltid om
-- ur databasen: återkallat, utgånget och fel part stoppar ärendet.
CREATE FUNCTION public.gridex_producer_mandate_basis_v1(p_company_id uuid, p_mandate_id uuid, p_on date) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT jsonb_build_object(
    'mandateId', m.id, 'environment', m.environment, 'producerCustomerId', m.producer_customer_id,
    'meteringPointId', m.metering_point_id, 'operations', to_jsonb(m.operations), 'documentReference', m.document_reference,
    'validFrom', m.valid_from, 'validTo', m.valid_to,
    'pointReference', coalesce(p.metering_point_id, p.meter_point_id, p.ediel_reference),
    'gridOwnerEdielId', coalesce(p.grid_owner_ediel_id, g.ediel_id),
    'state', CASE
      WHEN m.revoked_at IS NOT NULL THEN 'revoked'
      WHEN p_on < m.valid_from THEN 'not_yet_valid'
      WHEN m.valid_to IS NOT NULL AND p_on > m.valid_to THEN 'expired'
      WHEN p.customer_id IS DISTINCT FROM m.producer_customer_id THEN 'wrong_party'
      WHEN coalesce(p.product_direction, p.measurement_type) IS DISTINCT FROM 'production' THEN 'not_production_point'
      WHEN c.normalized_org_number IS NULL THEN 'legal_party_missing'
      ELSE 'valid' END)
    FROM public.ediel_producer_mandates m
    JOIN public.metering_points p ON p.company_id = m.company_id AND p.id = m.metering_point_id
    JOIN public.customers c ON c.company_id = m.company_id AND c.id = m.producer_customer_id
    LEFT JOIN public.grid_owners g ON g.id = p.grid_owner_id
   WHERE m.company_id = p_company_id AND m.id = p_mandate_id
$$;

CREATE FUNCTION public.gridex_producer_mandate_register_v1(p_company_id uuid, p_actor_user_id uuid, p_input jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  v_row public.ediel_producer_mandates%ROWTYPE;
  v_state text;
BEGIN
  IF p_company_id IS NULL OR p_actor_user_id IS NULL
     OR NOT coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'metering.write'), false) THEN
    RAISE EXCEPTION 'producer_mandate_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_input IS NULL OR jsonb_typeof(p_input) <> 'object' OR jsonb_typeof(p_input -> 'operations') IS DISTINCT FROM 'array'
     OR EXISTS (SELECT FROM jsonb_object_keys(p_input) k WHERE k NOT IN ('environment', 'producerCustomerId', 'meteringPointId',
       'operations', 'scopeDescription', 'documentReference', 'documentId', 'validFrom', 'validTo')) THEN
    RAISE EXCEPTION 'producer_mandate_invalid' USING ERRCODE = '22023';
  END IF;
  BEGIN
    INSERT INTO public.ediel_producer_mandates (company_id, environment, producer_customer_id, metering_point_id, operations,
      scope_description, document_reference, document_id, valid_from, valid_to, recorded_by)
    VALUES (p_company_id, p_input ->> 'environment', (p_input ->> 'producerCustomerId')::uuid, (p_input ->> 'meteringPointId')::uuid,
      ARRAY(SELECT DISTINCT jsonb_array_elements_text(p_input -> 'operations') ORDER BY 1), btrim(p_input ->> 'scopeDescription'),
      btrim(p_input ->> 'documentReference'), (p_input ->> 'documentId')::uuid, (p_input ->> 'validFrom')::date,
      (p_input ->> 'validTo')::date, p_actor_user_id)
    RETURNING * INTO v_row;
  EXCEPTION
    WHEN unique_violation THEN RAISE EXCEPTION 'producer_mandate_exists' USING ERRCODE = '23505';
    WHEN foreign_key_violation THEN RAISE EXCEPTION 'producer_mandate_not_in_company' USING ERRCODE = '23503';
    WHEN not_null_violation OR check_violation OR invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN
      RAISE EXCEPTION 'producer_mandate_invalid' USING ERRCODE = '22023';
  END;
  IF v_row.document_id IS NOT NULL AND NOT EXISTS (SELECT FROM public.customer_authorization_documents d
      WHERE d.id = v_row.document_id AND d.company_id = p_company_id AND d.customer_id = v_row.producer_customer_id) THEN
    RAISE EXCEPTION 'producer_mandate_document_not_owned' USING ERRCODE = '23503';
  END IF;
  -- Fel part eller fel punkt avvisas direkt. Giltighetstiden prövas när ansökan görs.
  v_state := public.gridex_producer_mandate_basis_v1(p_company_id, v_row.id, v_row.valid_from) ->> 'state';
  IF v_state <> 'valid' THEN RAISE EXCEPTION 'producer_mandate_%', v_state USING ERRCODE = '23514'; END IF;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  VALUES (p_company_id, p_actor_user_id, 'ediel_producer_mandate', v_row.id::text, 'ediel_producer_mandate.registered',
    jsonb_build_object('meteringPointId', v_row.metering_point_id, 'operations', v_row.operations, 'validFrom', v_row.valid_from,
      'validTo', v_row.valid_to), jsonb_build_object('rule', 'B.Q20', 'decision_basis', 'agarbeslut-2026-12-21'));
  RETURN jsonb_build_object('id', v_row.id);
END;
$$;

CREATE FUNCTION public.gridex_producer_mandate_revoke_v1(p_company_id uuid, p_actor_user_id uuid, p_mandate_id uuid, p_reference text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  v_row public.ediel_producer_mandates%ROWTYPE;
BEGIN
  IF p_company_id IS NULL OR p_actor_user_id IS NULL
     OR NOT coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'metering.write'), false) THEN
    RAISE EXCEPTION 'producer_mandate_forbidden' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(coalesce(p_reference, ''))) NOT BETWEEN 1 AND 300 THEN
    RAISE EXCEPTION 'producer_mandate_reference_required' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_row FROM public.ediel_producer_mandates m WHERE m.company_id = p_company_id AND m.id = p_mandate_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'producer_mandate_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_row.revoked_at IS NOT NULL THEN RETURN jsonb_build_object('id', v_row.id, 'result', 'unchanged'); END IF;
  UPDATE public.ediel_producer_mandates m SET revoked_at = now(), revoked_by = p_actor_user_id, revocation_reference = btrim(p_reference)
    WHERE m.company_id = p_company_id AND m.id = p_mandate_id;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  VALUES (p_company_id, p_actor_user_id, 'ediel_producer_mandate', v_row.id::text, 'ediel_producer_mandate.revoked',
    jsonb_build_object('meteringPointId', v_row.metering_point_id), jsonb_build_object('rule', 'B.Q20'));
  RETURN jsonb_build_object('id', v_row.id, 'result', 'revoked');
END;
$$;

REVOKE ALL ON FUNCTION public.gridex_producer_mandate_basis_v1(uuid, uuid, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_producer_mandate_register_v1(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_producer_mandate_revoke_v1(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_producer_mandate_basis_v1(uuid, uuid, date) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_producer_mandate_register_v1(uuid, uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_producer_mandate_revoke_v1(uuid, uuid, uuid, text) TO service_role;
