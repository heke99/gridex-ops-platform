-- Ägarbeslut 2026-12-31: ett mixavtal vars rörliga del följer tim eller kvart kräver samma uttryckliga samtycke som ett timprisavtal.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION pg_temp.patch_function(target regprocedure,edits text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE definition text:=replace(pg_get_functiondef(target),E'\r',''); edit text[];
BEGIN
  FOREACH edit SLICE 1 IN ARRAY edits LOOP
    IF (length(definition)-length(replace(definition,edit[1],'')))/length(edit[1])<>1 THEN
      RAISE EXCEPTION 'predecessor_changed: %: %',target,left(edit[1],60);
    END IF;
    definition:=replace(definition,edit[1],edit[2]);
  END LOOP;
  EXECUTE definition;
END $$;

-- Samma läsning som lib/customer-legal/obligations.ts (dynamicPriceContractType). Avtalets prisbild, det låsta priset och det kommersiella underlaget prövas.
-- Saknas uppgiften om månad, timme eller kvart krävs samtycke, för mätningen hämtar då kvartsvärden.
SELECT pg_temp.patch_function('public.gridex_require_dynamic_price_consent_v1()',ARRAY[
  ARRAY[$a$  IF NEW.company_id IS NULL OR coalesce(NEW.contract_type, '') !~* '(hourly|quarter)' OR NEW.status NOT IN ('signed', 'active') THEN
    RETURN NEW;
  END IF;$a$,$b$  IF NEW.company_id IS NULL OR NEW.status NOT IN ('signed', 'active') THEN
    RETURN NEW;
  END IF;
  IF coalesce(NEW.contract_type, '') !~* '(hourly|quarter)' AND NOT (coalesce(NEW.contract_type, '') ~* '^mixed$' AND (
      SELECT coalesce(bool_or(resolution ~* '(hour|quarter)'), false) OR NOT coalesce(bool_or(resolution ~* '(month|day|daily)'), false)
        FROM (SELECT NEW.price_snapshot AS price
                     UNION ALL SELECT s.snapshot_json FROM public.contract_price_snapshots s
                                WHERE s.id = NEW.contract_price_snapshot_id AND s.company_id = NEW.company_id
                     UNION ALL SELECT NEW.commercial_snapshot) locked
       CROSS JOIN LATERAL concat_ws(' ', price->>'interval_resolution', price#>>'{pricing,interval_resolution}',
               price#>>'{pricing_snapshot,interval_resolution}') resolution)) THEN
    RETURN NEW;
  END IF;$b$]
]);

DROP FUNCTION pg_temp.patch_function(regprocedure,text[]);
COMMIT;
