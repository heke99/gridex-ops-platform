-- ONB-06 till ONB-11 och GDX-01: startlistan räknas om på ett enda ställe, och ett energitjänsteföretag prövas
-- mot sin egen roll. Bara en elhandlare behöver en balansansvarig.
BEGIN;

DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.gridex_reconcile_company_onboarding_tasks_v1(uuid)'::regprocedure);
  old_role constant text := $a$lower(coalesce(a.actor_role, a.role, '')) in ('supplier', 'electricity_supplier')$a$;
  new_role constant text := $b$lower(coalesce(a.actor_role, a.role, '')) in ('supplier', 'electricity_supplier', 'esco', 'energy_service_company')$b$;
  old_brp constant text := $a$  ) into v_brp;$a$;
  new_brp constant text := $b$  ) or (
    exists (select 1 from public.ediel_actor_settings a where a.company_id = p_company_id and coalesce(a.is_active, false)
      and lower(coalesce(a.actor_role, a.role, '')) in ('esco', 'energy_service_company'))
    and not exists (select 1 from public.ediel_actor_settings a where a.company_id = p_company_id and coalesce(a.is_active, false)
      and lower(coalesce(a.actor_role, a.role, '')) in ('supplier', 'electricity_supplier'))
  ) into v_brp;$b$;
BEGIN
  IF cardinality(string_to_array(definition, old_role)) <> 7 OR cardinality(string_to_array(definition, old_brp)) <> 2 THEN
    RAISE EXCEPTION 'company_onboarding_tasks_prerequisite_changed';
  END IF;
  EXECUTE replace(replace(definition, old_role, new_role), old_brp, new_brp);
END
$migration$;

COMMIT;
