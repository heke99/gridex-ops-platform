-- R44.5.6 19.0, NY.54. The live point can already belong to the next
-- customer. Billing and review follow the same historical supply period.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies = on;
DO $period$
DECLARE
  spec record;
  before_body text;
  after_body text;
  attributes jsonb;
BEGIN
  FOR spec IN SELECT * FROM (VALUES
    ('public.gridex_enforce_customer_contract_chain_v1()'::regprocedure,
     $a$v_metering_point_id uuid:=nullif(v_row->>'metering_point_id','')::uuid;$a$,
     $b$v_metering_point_id uuid:=nullif(v_row->>'metering_point_id','')::uuid;
  v_supply_id uuid;$b$),
    ('public.gridex_enforce_customer_contract_chain_v1()'::regprocedure,
     $a$if v_metering_point_id is not null and not exists(
    select 1 from public.metering_points mp$a$,
     $b$if tg_relid='public.billing_underlays'::regclass then
    v_supply_id:=nullif(v_row->>'supply_period_id','')::uuid;
  elsif tg_relid='public.invoice_export_items'::regclass and v_underlay_id is not null then
    select u.supply_period_id into v_supply_id from public.billing_underlays u
    where u.company_id=v_company_id and u.id=v_underlay_id and u.customer_id=v_customer_id
      and v_metering_point_id is not null;
  end if;
  if v_supply_id is not null then
    if not exists(
      select 1 from public.customer_supply_periods s
      join public.metering_points mp on (mp.company_id,mp.id)=(s.company_id,s.metering_point_id)
      where (s.company_id,s.id,s.customer_id,s.metering_point_id)
        =(v_company_id,v_supply_id,v_customer_id,v_metering_point_id)
        and s.contract_id is not distinct from v_contract_id
        and (v_row->>'contract_id' is null or (v_row->>'contract_id')::uuid=s.contract_id)
    ) then
      raise exception using errcode='23514',message='customer_chain_metering_point_mismatch';
    end if;
  elsif v_metering_point_id is not null and not exists(
    select 1 from public.metering_points mp$b$),
    -- The signed contract, not the current point owner, identifies the site for the review task.
    ('public.gridex_review_consumption_days_v1(uuid,uuid,timestamptz,timestamptz)'::regprocedure,
     's.metering_point_id AS point,m.site_id,m.metering_point_id AS point_label',
     's.metering_point_id AS point,coalesce(c.site_id,c.customer_site_id,case when m.customer_id=s.customer_id then m.site_id end) AS site_id,m.metering_point_id AS point_label'),
    ('public.gridex_review_consumption_days_v1(uuid,uuid,timestamptz,timestamptz)'::regprocedure,
     'JOIN public.metering_points m ON (m.company_id,m.customer_id,m.id)=(s.company_id,s.customer_id,s.metering_point_id)',
     'JOIN public.metering_points m ON (m.company_id,m.id)=(s.company_id,s.metering_point_id)'),
    -- Keep the lock and the version check when the handler resolves an extreme reading.
    ('public.gridex_release_consumption_day_v1(uuid,uuid,text,text)'::regprocedure,
     $a$AND m.customer_id=r.customer_id FOR UPDATE;$a$,
     $b$AND EXISTS (SELECT FROM public.customer_supply_periods s
      JOIN public.customer_contracts c ON (c.company_id,c.customer_id,c.metering_point_id,c.id)=
        (s.company_id,s.customer_id,s.metering_point_id,s.contract_id)
      WHERE (s.company_id,s.id,s.customer_id,s.metering_point_id)=(p_company,r.period_id,r.customer_id,m.id))
    FOR UPDATE;$b$)
  ) AS changes(target,needle,replacement)
  LOOP
    SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT before_body,attributes FROM pg_proc p WHERE oid=spec.target;
    IF cardinality(string_to_array(before_body,spec.needle))<>2 THEN
      RAISE EXCEPTION 'former_customer_predecessor_changed %',spec.target;
    END IF;
    after_body:=replace(before_body,spec.needle,spec.replacement);
    EXECUTE replace(pg_get_functiondef(spec.target),before_body,after_body);
    IF NOT EXISTS (SELECT FROM pg_proc p WHERE oid=spec.target AND p.prosrc=after_body AND to_jsonb(p)-'prosrc'=attributes)
    THEN RAISE EXCEPTION 'former_customer_attributes_changed %',spec.target; END IF;
  END LOOP;
END $period$;

CREATE OR REPLACE TRIGGER billing_underlays_customer_chain_v1
BEFORE INSERT OR UPDATE OF company_id,customer_id,contract_id,customer_contract_id,metering_point_id,supply_period_id
ON public.billing_underlays FOR EACH ROW EXECUTE FUNCTION public.gridex_enforce_customer_contract_chain_v1();
COMMIT;
