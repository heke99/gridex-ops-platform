-- TR.05–07, TR.19, TR.23–24, TR.26, C08. Endast observationer, ingen koppling till sändbeslut.
BEGIN;
CREATE SCHEMA gridex_transport_reviews;
REVOKE ALL ON SCHEMA gridex_transport_reviews FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE gridex_transport_reviews.observations(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES public.companies(id),
 environment text NOT NULL CHECK(environment IN ('test','production')),
 rule text NOT NULL CHECK(rule IN ('TR.05','TR.06','TR.07','TR.19','TR.23','TR.24','TR.26','C08')),
 actor uuid NOT NULL REFERENCES auth.users(id),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 reference text NOT NULL CHECK(length(btrim(reference)) BETWEEN 3 AND 200),
 facts jsonb NOT NULL CHECK(jsonb_typeof(facts)='object' AND facts<>'{}' AND octet_length(facts::text)<=4096),
 warning text CHECK(length(btrim(warning)) BETWEEN 1 AND 500),
 prior uuid UNIQUE,
 UNIQUE(company_id,environment,rule,id),
 FOREIGN KEY(company_id,environment,rule,prior) REFERENCES gridex_transport_reviews.observations(company_id,environment,rule,id)
);
CREATE INDEX ON gridex_transport_reviews.observations(company_id,recorded_at DESC);
ALTER TABLE gridex_transport_reviews.observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_transport_reviews.observations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_transport_reviews.observations FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.gridex_transport_review_v1(p_company uuid,p_actor uuid,p_data jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 previous uuid:=(p_data->>'prior')::uuid;
 saved uuid;
BEGIN
 IF public.gridex_actor_has_company_permission(p_actor,p_company,'communication.write') IS NOT TRUE THEN
  RAISE EXCEPTION 'transport_review_denied'; END IF;
 IF previous IS NOT NULL THEN
  PERFORM FROM gridex_transport_reviews.observations o WHERE o.company_id=p_company AND o.id=previous
    AND o.environment=p_data->>'environment' AND o.rule=p_data->>'rule' AND o.warning IS NOT NULL FOR UPDATE;
  IF NOT FOUND OR EXISTS(SELECT FROM gridex_transport_reviews.observations o WHERE o.company_id=p_company AND o.prior=previous)
    THEN RAISE EXCEPTION 'transport_review_prior'; END IF;
 END IF;
 INSERT INTO gridex_transport_reviews.observations(company_id,environment,rule,actor,reference,facts,warning,prior)
 VALUES(p_company,p_data->>'environment',p_data->>'rule',p_actor,p_data->>'reference',p_data->'facts',p_data->>'warning',previous)
 RETURNING id INTO saved;
 RETURN saved;
END $$;

CREATE FUNCTION public.gridex_transport_reviews_v1(p_company uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF public.gridex_actor_has_company_permission(p_actor,p_company,'communication.write') IS NOT TRUE THEN
  RAISE EXCEPTION 'transport_review_denied'; END IF;
 RETURN (WITH observations AS (
   SELECT o.*,o.warning IS NOT NULL AND NOT EXISTS(SELECT FROM gridex_transport_reviews.observations n
      WHERE n.company_id=p_company AND n.prior=o.id) AS open
   FROM gridex_transport_reviews.observations o WHERE o.company_id=p_company
 ), visible AS (
   SELECT * FROM observations WHERE open UNION ALL
   (SELECT * FROM observations WHERE NOT open ORDER BY recorded_at DESC LIMIT 100)
 )
 SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.open DESC,v.recorded_at DESC),'[]') FROM visible v);
END $$;
REVOKE ALL ON FUNCTION public.gridex_transport_reviews_v1(uuid,uuid),public.gridex_transport_review_v1(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_transport_reviews_v1(uuid,uuid),public.gridex_transport_review_v1(uuid,uuid,jsonb) TO service_role;
COMMIT;
