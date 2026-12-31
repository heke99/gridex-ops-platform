BEGIN;
-- Jämförelse, beslut och genomförande prövar hela aktörsregistret i varje anrop.
-- Mätt mot fullt register tar varje anrop drygt 15 sekunder. API-rollens gräns är 8.
-- Inställningen gäller bara de tre funktionerna. API:t läser den och sätter den för
-- anropets transaktion. Behörighet, lås, kontroller och övriga inställningar är oförändrade.
ALTER FUNCTION public.ediel_preview_registry_changes_v1(uuid,uuid,jsonb,jsonb) SET statement_timeout TO '60s';
ALTER FUNCTION public.ediel_confirm_registry_changes_v1(uuid,uuid,jsonb,jsonb,text) SET statement_timeout TO '60s';
ALTER FUNCTION public.ediel_commit_registry_changes_v1(uuid,uuid,jsonb,jsonb,text) SET statement_timeout TO '60s';
NOTIFY pgrst, 'reload schema';
COMMIT;
