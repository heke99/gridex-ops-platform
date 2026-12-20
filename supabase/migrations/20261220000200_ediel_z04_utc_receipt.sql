-- Z04 confirmation serializes the period in UTC. Compare the same instants
-- consistently during direct activation, canonical replay and both finalizers.
-- Market calendar expressions still use explicit Europe/Stockholm dates.
ALTER FUNCTION public.activate_customer_supply_v1(uuid,uuid,uuid,date,uuid,text) SET TimeZone TO 'UTC';
ALTER FUNCTION gridex_received_sources.supply_period_source_basis_v1(uuid,uuid,timestamptz,timestamptz) SET TimeZone TO 'UTC';
ALTER FUNCTION public.gridex_finalize_supplier_switch_activation(uuid,uuid,uuid) SET TimeZone TO 'UTC';
ALTER FUNCTION public.gridex_finalize_supplier_switch_v1(uuid,uuid,uuid,jsonb) SET TimeZone TO 'UTC';
