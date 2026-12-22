-- Ägarbeslut 2026-12-22: den som får registrera kundavtal får också fylla i avtalets anläggningsuppgifter när länken skickas.
-- Bara behörighetsvillkoret ändras. Kontrollerna av bolag, kund och avtal är orörda. Kroppen är den i 20261222990200, och
-- migreringen stannar om den är en annan. Den ligger efter 990200 eftersom den migreringen skriver om hela funktionen.
begin;
do $patch$
declare
  target constant regprocedure := 'public.gridex_register_contract_facility_values_v1(uuid,uuid,uuid,uuid,jsonb,uuid)'::regprocedure;
  before constant text := 'if not coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, ''contracts.write''), false) then';
  definition text := pg_get_functiondef(target);
begin
  if (select md5(prosrc) from pg_proc where oid = target) is distinct from '300a281f7392b65dca5e70c63652b869'
    or length(definition) - length(replace(definition, before, '')) <> length(before) then
    raise exception 'contract_facility_definition_unrecognized';
  end if;
  execute replace(definition, before, 'if not coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, ''contracts.write''), false)
     and not coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, ''customer_contracts.register''), false) then');
end
$patch$;
commit;
