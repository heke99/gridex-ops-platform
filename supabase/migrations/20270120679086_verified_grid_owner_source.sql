-- En tidigare verifierad väg kan sakna original och marknad. Endast när en
-- behörig användare tillämpar XML-importen får samma väg få en källa.
-- Migreringen ändrar inga registerrader, sändtillstånd eller bolag.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE FUNCTION gridex_registry_import.link_verified_grid_owner_sources_v1(p_plan jsonb, p_source bytea)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path TO pg_catalog AS $$
BEGIN
 -- Importen håller redan aktörs- och registerlåsen. Kontrollera det globala
 -- nätägarregistret i samma transaktion, innan importen kan ändra en roll.
 LOCK TABLE public.grid_owners IN SHARE MODE;

 WITH records AS (
  SELECT i, (i->>'_actorId')::uuid AS actor, count(*) OVER (PARTITION BY i->>'edielId') AS occurrences
  FROM jsonb_array_elements(p_plan) i
 ), owners AS MATERIALIZED (
  SELECT a.id, k.identifier_value AS ediel_id, s.i AS rec
  FROM records s
  JOIN public.platform_market_actors a ON a.id=s.actor
  JOIN public.platform_actor_identifiers k ON k.actor_id=a.id AND k.identifier_type='EdielId'
   AND k.identifier_value=s.i->>'edielId' AND k.is_verified
   AND (k.valid_from IS NULL OR k.valid_from<=current_date) AND (k.valid_to IS NULL OR k.valid_to>=current_date)
  JOIN public.platform_actor_roles t ON t.actor_id=a.id AND t.actor_role='grid_owner' AND t.is_active
  JOIN public.grid_owners g ON g.platform_market_actor_id=a.id AND g.ediel_id=k.identifier_value
   AND g.company_id IS NULL AND g.environment='production' AND g.is_active AND g.lifecycle_status='active'
  WHERE s.occurrences=1 AND NOT s.i ? '_held' AND s.i->>'market'='EL' AND s.i->'roles' ? 'grid_owner'
   AND k.identifier_value ~ '^[0-9]{5}$' AND a.status='active' AND a.match_status='verified'
   AND a.country_code=s.i->>'countryCode' AND a.org_number=nullif(s.i->>'orgNumber','')
   -- Importören har redan jämfört aktörens organisationsnummer ordagrant.
   -- Ett annat nummer hos nätägaren är en konflikt även när Ediel-id stämmer.
   AND NOT EXISTS (SELECT FROM unnest(ARRAY[g.org_number,g.organization_number]) n
     WHERE nullif(btrim(n),'') IS NOT NULL AND translate(n,' -','')<>translate(a.org_number,' -',''))
   AND NOT EXISTS (SELECT FROM public.grid_owners other
     WHERE other.company_id IS NULL AND other.environment='production' AND other.id<>g.id
      AND (other.platform_market_actor_id=a.id OR other.ediel_id=k.identifier_value))
   AND NOT g.excluded_from_electricity_scope AND NOT g.manual_review_required
   AND s.i#>>'{raw,originalMarket}'='EL' AND s.i#>>'{raw,originalCountry}'=a.country_code
   AND s.i#>'{raw,registryDiagnostics}'='[]'::jsonb
   AND position(convert_to(nullif(s.i#>>'{raw,sourceFragment}',''),'UTF8') IN p_source)>0
 ), declared AS (
  SELECT o.id, o.ediel_id, o.rec, d, count(*) OVER
   (PARTITION BY o.id,upper(d->>'messageFamily'),d->>'environment') AS alternatives
  FROM owners o CROSS JOIN LATERAL jsonb_array_elements(o.rec->'routes') d
 )
 UPDATE public.platform_actor_routes r SET registry_market='EL', updated_at=now()
 FROM declared x
 WHERE x.alternatives=1 AND x.d->>'market'='EL' AND x.d->>'status'='active'
  AND x.d->'isVerified'='true'::jsonb AND x.d#>>'{metadata,source}'='xml_import'
  AND x.d#>'{metadata,representation_requires_mandate}'='false'::jsonb
  AND strpos(x.rec#>>'{raw,sourceFragment}',nullif(x.d#>>'{metadata,sourceFragment}',''))>0
  AND r.actor_id=x.id AND r.party_id=x.ediel_id AND r.interchange_party_id=x.ediel_id
  AND r.registry_market IS NULL AND r.environment='production' AND r.message_family IN ('PRODAT','UTILTS')
  AND r.is_verified AND r.status='active' AND (r.valid_from IS NULL OR r.valid_from<=current_date)
  AND (r.valid_to IS NULL OR r.valid_to>=current_date) AND (r.metadata->>'market' IS NULL OR r.metadata->>'market'='EL')
  AND r.communication_type='SMTP' AND r.communication_address ~ '^[^[:space:]@<>;,]+@[^[:space:]@<>;,]+\.[^[:space:]@<>;,]+$'
  AND NOT EXISTS (SELECT FROM public.platform_actor_routes other
    WHERE other.actor_id=r.actor_id AND upper(other.message_family)=r.message_family AND other.environment=r.environment AND other.id<>r.id)
  AND NOT EXISTS (SELECT FROM gridex_registry_import.route_market_current z WHERE z.route_id=r.id)
  AND NOT EXISTS (SELECT FROM gridex_registry_import.route_market_sources z WHERE z.route_id=r.id)
  AND NOT EXISTS (SELECT FROM gridex_registry_import.route_versions z WHERE z.route_id=r.id AND z.snapshot->>'registry_market' IS NOT NULL)
  -- Jämför alla fält som skyddas av route_tuple_v1. Den
  -- ordinarie importen sparar sedan originalet via capture_route_market_v1.
  AND (r.message_family,r.environment,r.subaddress,r.application_reference,r.communication_address,r.communication_type,
       r.party_id,r.interchange_party_id,r.party_id_qualifier,r.party_id_responsible,r.interchange_id_qualifier,r.edi_charset,r.edi_syntax)
      IS NOT DISTINCT FROM
      (x.d->>'messageFamily',x.d->>'environment',x.d->>'subaddress',x.d->>'applicationReference',x.d->>'communicationAddress',x.d->>'communicationType',
       x.d->>'partyId',x.d->>'interchangePartyId',x.d->>'partyIdQualifier',x.d->>'partyIdResponsible',x.d->>'interchangeIdQualifier',x.d->>'ediCharset',x.d->>'ediSyntax');
END $$;

REVOKE ALL ON FUNCTION gridex_registry_import.link_verified_grid_owner_sources_v1(jsonb,bytea) FROM PUBLIC, anon, authenticated, service_role;

-- Bevara den atomära ägarens signatur, låsordning, behörigheter, kontroller
-- och återspelning. Avbryt om förutsättningarna för infogningen har ändrats.
DO $migration$
DECLARE
 target constant regprocedure:='public.ediel_apply_actor_registry_v1(uuid,text,text,text,text,jsonb)'::regprocedure;
 definition text:=pg_get_functiondef(target);
 anchor constant text:=' INSERT INTO public.actor_registry_import_runs(source,source_filename,source_hash,status,uploaded_by,total_records,metadata)';
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
   IS DISTINCT FROM '0efcb1eb3209487359390908626d49d6c47acaacbd3ea825d9036f8b36f4ec2e'
   OR length(definition)-length(replace(definition,anchor,''))<>length(anchor) THEN
  RAISE EXCEPTION 'ediel_registry_apply_prerequisite_changed' USING ERRCODE='55000';
 END IF;
 EXECUTE replace(definition,anchor,$link$ IF p_source_kind='companies_xml' THEN
  PERFORM gridex_registry_import.link_verified_grid_owner_sources_v1(plan,v_source_bytes);
 END IF;
$link$||anchor);
END $migration$;
COMMIT;
