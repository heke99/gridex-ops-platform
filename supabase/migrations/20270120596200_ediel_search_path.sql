-- r4456: 19.12
BEGIN;
SET LOCAL lock_timeout='5s';

ALTER FUNCTION public.claim_ediel_outbox_item(uuid, text, uuid)
  SET search_path TO public, pg_temp;
ALTER FUNCTION public.gridex_materialize_company_operational_routes(uuid, text, text, uuid, uuid, text, boolean)
  SET search_path TO public, pg_temp;
ALTER FUNCTION public.resolve_canonical_ediel_rule_pack(text, text, text, text, text, date)
  SET search_path TO public, pg_temp;
COMMIT;
