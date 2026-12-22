-- F13/F14 och granskningens P0-1 (vår del).
-- 1. grid_owners.technical_owner_only är true som standard och blev aldrig false: en verifierad nätägare
--    räknades därför aldrig som klar för kundflödet. När nätägaren blir verifierad är den inte längre
--    bara teknisk. Overifierade nätägare är fortfarande spärrade, liksom alla övriga sändspärrar.
-- 2. Beredskapskontrollen kan läsa om kundens undertecknade uppgifter räcker, utan att spara något.
SET check_function_bodies = on;

CREATE OR REPLACE FUNCTION gridex_private.grid_owner_verified_for_flow_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
BEGIN
  IF NEW.verified_for_customer_flow IS TRUE AND NEW.verification_status = 'verified'
     AND (TG_OP = 'INSERT' OR OLD.verified_for_customer_flow IS NOT TRUE OR OLD.verification_status IS DISTINCT FROM 'verified') THEN
    NEW.technical_owner_only := false;
  END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION gridex_private.grid_owner_verified_for_flow_v1() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS grid_owner_verified_for_flow ON public.grid_owners;
CREATE TRIGGER grid_owner_verified_for_flow BEFORE INSERT OR UPDATE ON public.grid_owners
  FOR EACH ROW EXECUTE FUNCTION gridex_private.grid_owner_verified_for_flow_v1();

UPDATE public.grid_owners SET technical_owner_only = false
 WHERE verified_for_customer_flow IS TRUE AND verification_status = 'verified' AND technical_owner_only IS DISTINCT FROM false;

-- Samma läsning som Z03-bygget gör, men bara svaret: 'authorized' eller 'held'. Inga uppgifter lämnas ut.
CREATE OR REPLACE FUNCTION public.gridex_customer_masterdata_state_v1(p_company_id uuid, p_customer_id uuid, p_actor_user_id uuid, p_as_of timestamptz, p_environment text)
RETURNS text LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
  SELECT coalesce(gridex_customer_masterdata.basis_v1(p_company_id, p_customer_id, p_actor_user_id, p_as_of, p_environment, 'prepare') ->> 'status', 'held')
$function$;
REVOKE ALL ON FUNCTION public.gridex_customer_masterdata_state_v1(uuid, uuid, uuid, timestamptz, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_customer_masterdata_state_v1(uuid, uuid, uuid, timestamptz, text) TO service_role;
