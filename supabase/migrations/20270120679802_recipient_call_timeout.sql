BEGIN;
-- Fyra anrop i kontrollen av mottagare och nätägare tar flera sekunder mot fullt
-- register. API-rollens gräns är 8 sekunder. Verifieringen av importerade nätägare
-- är uppmätt till 25-50 sekunder. Inställningen gäller bara funktionerna nedan.
-- Behörighet, lås, kontroller och övriga inställningar är oförändrade.
ALTER FUNCTION public.ediel_registry_recipient_preview_v1(uuid,uuid,uuid,integer) SET statement_timeout TO '60s';
ALTER FUNCTION public.ediel_registry_recipient_lookup_projection_v1(uuid,uuid,uuid,text,text,jsonb,jsonb)
  SET statement_timeout TO '60s';
ALTER FUNCTION public.ediel_register_recipient_lookup_v1(uuid,uuid,uuid,text,text,jsonb) SET statement_timeout TO '60s';
ALTER FUNCTION public.ediel_verify_imported_grid_owners_v1(uuid,uuid,boolean,text) SET statement_timeout TO '60s';
NOTIFY pgrst, 'reload schema';
COMMIT;
