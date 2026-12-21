-- C01/C05 (R44.3 rad 97 och 101), ägarbeslut 2026-12-21.
-- Källa: C01 EL 9 kap. 23 c §, C05 L 12 kap. 25 §. Utlösare: samma omständighet är
-- föremål för relevant obesvarat klagomål eller tvistlösning utanför domstol.
-- Undantaget (otillbörligt syfte) prövas separat för klagomålet och för tvisten.
-- Tabellen sparar en daterad, källbelagd prövning per bolag, kund, avtal, mätpunkt och
-- ärende. Z08H-kön läser den enda öppna prövningen. Ingen automatisk frigivning: en ny
-- prövning ersätter den tidigare (superseded_at) och gamla rader ändras aldrig i övrigt.
-- Minsta data: inga fritexter om kunden, bara status, datum och källreferens.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE TABLE public.customer_disconnection_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies (id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  contract_id uuid NOT NULL,
  metering_point_id uuid NOT NULL,
  matter text NOT NULL CHECK (length(btrim(matter)) BETWEEN 1 AND 64 AND matter = btrim(matter)),
  municipality_code text NOT NULL CHECK (municipality_code ~ '^[0-9]{4}$'),
  action_on date NOT NULL CHECK (action_on >= DATE '2026-01-01'),
  assessed_on date NOT NULL CHECK (assessed_on >= DATE '2026-01-01'),
  source text NOT NULL CHECK (length(btrim(source)) BETWEEN 3 AND 300 AND source = btrim(source)),
  applicable_law_reviewed boolean NOT NULL,
  complaint text NOT NULL CHECK (complaint IN ('none', 'answered', 'unanswered')),
  resolution text NOT NULL CHECK (resolution IN ('none', 'closed', 'pending')),
  complaint_abuse_established boolean NOT NULL DEFAULT false,
  resolution_abuse_established boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  superseded_at timestamptz,
  superseded_by uuid REFERENCES public.customer_disconnection_reviews (id) DEFERRABLE INITIALLY DEFERRED,
  -- Ett undantag gäller bara ett aktivt hinder av samma slag.
  CONSTRAINT customer_disconnection_reviews_complaint_exception CHECK (complaint = 'unanswered' OR NOT complaint_abuse_established),
  CONSTRAINT customer_disconnection_reviews_resolution_exception CHECK (resolution = 'pending' OR NOT resolution_abuse_established),
  CONSTRAINT customer_disconnection_reviews_supersession CHECK ((superseded_at IS NULL) = (superseded_by IS NULL))
);
CREATE UNIQUE INDEX customer_disconnection_reviews_one_open_uidx
  ON public.customer_disconnection_reviews (company_id, customer_id, contract_id, metering_point_id)
  WHERE superseded_at IS NULL;
CREATE INDEX customer_disconnection_reviews_matter_idx
  ON public.customer_disconnection_reviews (company_id, customer_id, matter, assessed_on DESC);

ALTER TABLE public.customer_disconnection_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_disconnection_reviews FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.customer_disconnection_reviews FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.customer_disconnection_reviews TO authenticated;
-- Skrivningar sker bara genom registreringsfunktionen nedan.
GRANT SELECT ON TABLE public.customer_disconnection_reviews TO service_role;
CREATE POLICY customer_disconnection_reviews_company_read ON public.customer_disconnection_reviews
  AS PERMISSIVE FOR SELECT TO authenticated USING ((SELECT public.gridex_can_read_company(company_id)));
CREATE POLICY customer_disconnection_reviews_company_guard ON public.customer_disconnection_reviews
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.gridex_can_read_company(company_id))) WITH CHECK ((SELECT public.gridex_can_read_company(company_id)));
CREATE POLICY customer_disconnection_reviews_service ON public.customer_disconnection_reviews
  AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('customer_disconnection_reviews', 'tenant',
  'C01/C05: daterad prövning av klagomål och tvistlösning för samma ärende före avbrott per bolag, kund, avtal och mätpunkt; company_id NOT NULL, RLS per bolag, skrivs bara genom gridex_record_customer_disconnection_review_v1.',
  NULL, 'migration:20261222200000')
ON CONFLICT (table_name) DO NOTHING;

-- Registrerar en ny prövning och ersätter den öppna för samma omfattning i samma
-- transaktion. Kunden måste höra till bolaget. Revisionsraden bär inga detaljer om kunden.
CREATE OR REPLACE FUNCTION public.gridex_record_customer_disconnection_review_v1(
  p_company_id uuid, p_review jsonb, p_actor_user_id uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $body$
DECLARE
  v_allowed constant text[] := ARRAY['customerId','contractId','meteringPointId','matter','municipalityCode','actionOn','assessedOn',
    'source','applicableLawReviewed','complaint','resolution','complaintAbuseEstablished','resolutionAbuseEstablished'];
  v_customer uuid; v_contract uuid; v_point uuid; v_previous uuid; v_id uuid;
BEGIN
  IF p_company_id IS NULL OR p_review IS NULL OR jsonb_typeof(p_review) <> 'object' THEN
    RAISE EXCEPTION 'disconnection_review_invalid_input' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_review) k WHERE NOT (k = ANY (v_allowed))) THEN
    RAISE EXCEPTION 'disconnection_review_not_minimal' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_review->'applicableLawReviewed') IS DISTINCT FROM 'boolean'
     OR coalesce(jsonb_typeof(p_review->'complaintAbuseEstablished'), 'boolean') <> 'boolean'
     OR coalesce(jsonb_typeof(p_review->'resolutionAbuseEstablished'), 'boolean') <> 'boolean' THEN
    RAISE EXCEPTION 'disconnection_review_invalid_input' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_customer := (p_review->>'customerId')::uuid;
    v_contract := (p_review->>'contractId')::uuid;
    v_point := (p_review->>'meteringPointId')::uuid;
  EXCEPTION WHEN others THEN RAISE EXCEPTION 'disconnection_review_invalid_input' USING ERRCODE = '22023';
  END;
  PERFORM 1 FROM public.customers c WHERE c.id = v_customer AND c.company_id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'disconnection_review_customer_not_in_company' USING ERRCODE = '23503'; END IF;

  SELECT r.id INTO v_previous FROM public.customer_disconnection_reviews r
    WHERE r.company_id = p_company_id AND r.customer_id = v_customer AND r.contract_id = v_contract
      AND r.metering_point_id = v_point AND r.superseded_at IS NULL
    FOR UPDATE;
  v_id := gen_random_uuid();
  -- Den partiella unika indexen tillåter bara en öppen rad. Den gamla stängs och pekar
  -- på den nya; referensen kontrolleras vid transaktionens slut.
  IF v_previous IS NOT NULL THEN
    UPDATE public.customer_disconnection_reviews SET superseded_at = now(), superseded_by = v_id
      WHERE company_id = p_company_id AND id = v_previous;
  END IF;
  INSERT INTO public.customer_disconnection_reviews (id, company_id, customer_id, contract_id, metering_point_id, matter,
    municipality_code, action_on, assessed_on, source, applicable_law_reviewed, complaint, resolution,
    complaint_abuse_established, resolution_abuse_established, created_by)
  VALUES (v_id, p_company_id, v_customer, v_contract, v_point, p_review->>'matter', p_review->>'municipalityCode',
    (p_review->>'actionOn')::date, (p_review->>'assessedOn')::date, p_review->>'source',
    (p_review->>'applicableLawReviewed')::boolean, p_review->>'complaint', p_review->>'resolution',
    coalesce((p_review->>'complaintAbuseEstablished')::boolean, false),
    coalesce((p_review->>'resolutionAbuseEstablished')::boolean, false), p_actor_user_id);
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  VALUES (p_company_id, p_actor_user_id, 'customer_disconnection_review', v_id::text, 'customer_disconnection_review.recorded',
    jsonb_build_object('customerId', v_customer, 'actionOn', p_review->>'actionOn', 'assessedOn', p_review->>'assessedOn',
      'complaint', p_review->>'complaint', 'resolution', p_review->>'resolution', 'supersedes', v_previous),
    jsonb_build_object('rules', 'C01/C05', 'decision_basis', 'agarbeslut-2026-12-21'));
  RETURN v_id;
END;
$body$;

REVOKE ALL ON FUNCTION public.gridex_record_customer_disconnection_review_v1(uuid, jsonb, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_customer_disconnection_review_v1(uuid, jsonb, uuid) TO service_role;
