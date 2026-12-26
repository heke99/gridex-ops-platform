-- NY.59, NY.60, NY.64 och PB.04: tar bolaget emot kundens el enligt mottagningsplikten finns inget
-- produktionsavtal. Ersättningen följer då bolagets mottagningsvillkor. Spärren för mätvärden krävde
-- ändå ett kundavtal, så varje kvart stoppades och ersättningen blev aldrig beräknad.
-- Undantaget gäller bara produktion på en period som Z04D har skapat och som inte har något avtal.
-- Kravet på det kvalificerade Z04D-underlaget, mätvärdets underlag och rätt bolag är oförändrat.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $patch$
DECLARE def text; body text; patched text; item record;
BEGIN
  SELECT pg_get_functiondef(p.oid),p.prosrc INTO STRICT def,body FROM pg_proc p
    WHERE p.oid='public.gridex_set_metering_billing_gate(uuid,uuid,uuid,jsonb)'::regprocedure;
  IF encode(sha256(convert_to(body,'UTF8')),'hex')<>'653b4d7e390894eaba4e218aa0fdd63769138f958b25855c0b515b0d4c15f1f2' THEN
    RAISE EXCEPTION 'receipt_production_gate_predecessor_changed: %',encode(sha256(convert_to(body,'UTF8')),'hex');
  END IF;
  patched:=body;
  FOR item IN SELECT * FROM (VALUES
    (1,'planned_move_out boolean:=false;','planned_move_out boolean:=false;receipt_production boolean:=false;'),
    (2,'  IF sp.id IS NULL OR ct.id IS NULL OR NOT (planned_move_out',
$new$  receipt_production:=coalesce(n.direction='production' AND sp.source_process='production_receipt_obligation'
    AND sp.contract_id IS NULL AND sp.customer_contract_id IS NULL
    AND sp.customer_id=n.customer_id AND sp.metering_point_id=n.metering_point_id
    AND sp.market_start_at<=n.period_start
    AND CASE WHEN sp.status IN ('active','confirmed_by_grid_owner') THEN sp.market_end_at IS NULL OR sp.market_end_at>=n.period_end
      WHEN sp.status IN ('ending','ended') THEN sp.market_end_at>=n.period_end ELSE false END,false);
  IF NOT receipt_production AND (sp.id IS NULL OR ct.id IS NULL OR NOT (planned_move_out$new$),
    (3,'   THEN RAISE EXCEPTION ''billing_gate_supply_contract_scope_mismatch''','   ) THEN RAISE EXCEPTION ''billing_gate_supply_contract_scope_mismatch''')
  ) AS steps(position,anchor,replacement) ORDER BY position LOOP
    IF array_length(string_to_array(patched,item.anchor),1)<>2 THEN RAISE EXCEPTION 'receipt_production_gate_anchor_changed: %',item.position; END IF;
    patched:=replace(patched,item.anchor,item.replacement);
  END LOOP;
  EXECUTE replace(def,body,patched);
END
$patch$;
COMMIT;
