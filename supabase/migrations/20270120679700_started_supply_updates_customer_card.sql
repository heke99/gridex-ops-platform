-- PROD-90. En startad leverans uppdaterar anläggning och mätpunkt oavsett vilket jobb som startade den.
-- Kundkortet räknas om för kunder vars leverans nyss startade.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION gridex_received_sources.started_supply_updates_site_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE s public.supplier_switch_requests%ROWTYPE;
BEGIN
  SELECT r.* INTO s FROM public.supplier_switch_requests r
    WHERE r.company_id=NEW.company_id AND r.id=(NEW.result->>'supplier_switch_request_id')::uuid;
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE public.customer_sites SET current_supplier_name=s.incoming_supplier_name,
    current_supplier_org_number=s.incoming_supplier_org_number,status='active',
    grid_owner_id=coalesce(grid_owner_id,s.grid_owner_id),price_area_code=coalesce(price_area_code,s.price_area_code),
    updated_by=NEW.actor_user_id,updated_at=now()
    WHERE id=coalesce(s.site_id,s.customer_site_id) AND company_id=NEW.company_id AND customer_id=s.customer_id AND status<>'closed';
  UPDATE public.metering_points SET status='active',grid_owner_id=coalesce(grid_owner_id,s.grid_owner_id),
    price_area_code=coalesce(price_area_code,s.price_area_code),updated_by=NEW.actor_user_id,updated_at=now()
    WHERE id=s.metering_point_id AND company_id=NEW.company_id AND (customer_id IS NULL OR customer_id=s.customer_id) AND status<>'closed';
  RETURN NULL;
END
$fn$;
REVOKE ALL ON FUNCTION gridex_received_sources.started_supply_updates_site_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER started_supply_updates_site AFTER INSERT ON gridex_received_sources.normal_supply_activations
  FOR EACH ROW EXECUTE FUNCTION gridex_received_sources.started_supply_updates_site_v1();

DO $patch$
DECLARE
  target regprocedure:='public.gridex_process_ready_supplier_switch_activations(uuid,integer)'::regprocedure;
  definition text:=replace(pg_get_functiondef(target),E'\r','');
  anchor constant text:=E'  return jsonb_build_object(\n    ''marketDate'', v_market_date,';
BEGIN
  IF (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 THEN
    RAISE EXCEPTION 'activation_sweep_predecessor_changed';
  END IF;
  EXECUTE replace(definition,anchor,$code$  -- Leveranser som ett annat jobb startade den senaste timmen. Omräkningen kan göras flera gånger.
  select coalesce(jsonb_agg(distinct recent.customer_id), '[]'::jsonb) into v_activated_customers
  from (
    select jsonb_array_elements_text(v_activated_customers) as customer_id
    union
    select started.customer_id from (
      select a.resulting_period->>'customer_id' as customer_id
      from gridex_received_sources.normal_supply_activations a
      where a.activated_at > now() - interval '1 hour' and a.actor_user_id = p_actor_user_id
      order by a.activated_at desc limit 200
    ) started
  ) recent
  where recent.customer_id is not null;

$code$||anchor);
END
$patch$;
COMMIT;
