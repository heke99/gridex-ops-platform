-- En fullmakt som bara gäller anläggningsuppgifter sparas med just den omfattningen (lib/customers/poaPurposes.ts,
-- poaStoredScope). 20261222050000 begränsar kolumnen till fyra värden och saknar det värdet, så registreringen stoppades.
-- Att i stället skriva supplier_switch eller meter_data vore osant: bytesregeln läser kolumnen. Inget värde tas bort.
BEGIN;
ALTER TABLE public.powers_of_attorney DROP CONSTRAINT powers_of_attorney_scope_check;
ALTER TABLE public.powers_of_attorney ADD CONSTRAINT powers_of_attorney_scope_check
  CHECK (scope = ANY (ARRAY['supplier_switch', 'meter_data', 'billing_handoff', 'move_out', 'facility_information_lookup']));
COMMIT;
