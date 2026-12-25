-- r4456: NY.12. En begäran om tidig start gäller avtalet även när kundkorten har slagits ihop.
-- Ett osignerat avtal flyttas till det kvarvarande kortet. Begäran är ett bevis och ändras aldrig: raden anger
-- fortfarande vem som begärde. Läsningen följer i stället sammanslagningens kedja, bara inom samma bolag.
BEGIN;
SET LOCAL check_function_bodies = on;
DO $pin$ BEGIN
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
      WHERE oid='public.gridex_early_start_contracts_v1(uuid,uuid[])'::regprocedure)
    IS DISTINCT FROM '0aece8f1e03689c1314aeafdc5246b1f15d5934de82708d68d9c40187b2e74b2'
  THEN RAISE EXCEPTION 'early_start_contracts_predecessor_changed' USING ERRCODE='55000'; END IF;
END $pin$;

CREATE OR REPLACE FUNCTION public.gridex_early_start_contracts_v1(p_company uuid,p_contracts uuid[]) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT ARRAY(SELECT r.contract_id FROM gridex_contract_notice_receipts.early_start_requests r
 JOIN public.customer_contracts c ON (c.company_id,c.id)=(r.company_id,r.contract_id)
 WHERE r.company_id=p_company AND r.contract_id=ANY(p_contracts)
   AND c.customer_id IN (
     WITH RECURSIVE card(id) AS (
       SELECT r.customer_id
       UNION
       SELECT m.merged_into_customer_id FROM card JOIN public.customers m
         ON m.company_id=r.company_id AND m.id=card.id
        WHERE m.merged_into_customer_id IS NOT NULL
     ) SELECT id FROM card))
$$;
COMMIT;
