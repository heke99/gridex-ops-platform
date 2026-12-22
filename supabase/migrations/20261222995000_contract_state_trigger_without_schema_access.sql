-- Avtalets statusregler fungerar åter för serverns egen roll (rättar 20261222981000).
--
-- 981000 lade en prövning ur schemat gridex_billing_source i utlösaren gridex_enforce_customer_contract_state_v1.
-- Utlösaren körs med anroparens rätt, och service_role saknar avsiktligt åtkomst till schemat. Uttrycket slogs upp vid
-- varje statusbyte, så alla direkta byten (signera, avsluta, makulera) nekades.
-- Nu görs prövningen bara när ett avslutat avtal ska bli aktivt igen, genom en smal funktion med låst sökväg.
-- Schemat förblir stängt och övriga regler i utlösaren är oförändrade.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

CREATE FUNCTION public.gridex_contract_restorable_after_withdrawal_v1(p_company_id uuid, p_contract_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
  SELECT coalesce(gridex_billing_source.contract_restorable_after_withdrawal_v1(p_company_id, p_contract_id), false)
$f$;
REVOKE ALL ON FUNCTION public.gridex_contract_restorable_after_withdrawal_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_contract_restorable_after_withdrawal_v1(uuid, uuid) TO service_role;
COMMENT ON FUNCTION public.gridex_contract_restorable_after_withdrawal_v1(uuid, uuid) IS
  'Får ett avslutat avtal bli aktivt igen efter ånger av avtalsbytet? Läses av gridex_enforce_customer_contract_state_v1.';

DO $patch$
DECLARE
  definition text := pg_get_functiondef('public.gridex_enforce_customer_contract_state_v1()'::regprocedure);
  edit text[];
BEGIN
  FOREACH edit SLICE 1 IN ARRAY ARRAY[
    [$a$    when 'terminated' then new.status = 'active' and gridex_billing_source.contract_restorable_after_withdrawal_v1(new.company_id, new.id)
$a$, ''],
    [$a$    else false
  end;
  if not v_allowed then
$a$, $b$    else false
  end;
  -- Egen sats: funktionsrätten prövas bara för det här bytet.
  if old.status = 'terminated' and new.status = 'active' then
    v_allowed := public.gridex_contract_restorable_after_withdrawal_v1(new.company_id, new.id);
  end if;
  if not v_allowed then
$b$]] LOOP
    IF length(definition) - length(replace(definition, edit[1], '')) <> length(edit[1]) THEN
      RAISE EXCEPTION 'contract_state_trigger_anchor_missing' USING ERRCODE = '55000';
    END IF;
    definition := replace(definition, edit[1], edit[2]);
  END LOOP;
  EXECUTE definition;
END
$patch$;

-- Samma fel i mindre skala (20261222420000, 20261222510000): utlösarna för fullmaktens giltighet körs med
-- personalens rätt, men de tre räknefunktionerna fick bara köras av servern. De läser inga tabeller.
GRANT EXECUTE ON FUNCTION public.gridex_poa_validity_choice_v1(jsonb, date), public.gridex_poa_validity_resolve_v1(jsonb, date),
  public.gridex_poa_validity_ended_v1(date, timestamptz) TO authenticated;

COMMIT;
