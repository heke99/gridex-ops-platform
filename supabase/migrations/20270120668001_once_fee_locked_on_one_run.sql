-- r4456, 25.23c: en engångsavgift kan bara vara låst på en gällande beräkning per avtal.
-- Två underlag för samma avtal som räknades före den första låsningen hade båda avgiften. Kvittensen skrevs bara en gång, men
-- den andra beräkningen låstes ändå med avgiften kvar. Nu nekas den låsningen, så att priset räknas om utan avgiften.
-- Låset per avtal gör att två samtidiga låsningar läser varandras kvittens. Händelseavgifter berörs inte.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

DO $change$
DECLARE
  v_name constant regprocedure := 'public.gridex_lock_pricing_run(uuid,uuid,uuid)'::regprocedure;
  v_body text := pg_get_functiondef(v_name);
  v_lock constant text := '  insert into public.price_period_locks(';
  v_locked constant text := '  update public.pricing_runs set status=''locked'',locked_at=now() where id=v_run.id;';
BEGIN
  -- 20270120661031 måste ha körts: där flyttas kvittensen när den gamla beräkningen inte längre står fast.
  IF cardinality(string_to_array(v_body,'replacedPricingRunId'))<>2 OR cardinality(string_to_array(v_body,v_lock))<>2
    OR cardinality(string_to_array(v_body,v_locked))<>2 THEN
    RAISE EXCEPTION 'lock_pricing_run_predecessor_changed' USING ERRCODE='55000';
  END IF;
  v_body := replace(v_body,v_lock,$new$  IF v_underlay.contract_id IS NOT NULL THEN
    IF v_ended_source_hash IS NULL THEN
      perform pg_advisory_xact_lock(hashtextextended('contract_charge:'||p_company_id::text||':'||v_underlay.contract_id::text,0));
    ELSIF NOT pg_try_advisory_xact_lock(hashtextextended('contract_charge:'||p_company_id::text||':'||v_underlay.contract_id::text,0)) THEN
      RAISE EXCEPTION 'ended_supply_pricing_finance_busy' USING ERRCODE='55P03';
    END IF;
  END IF;

$new$||v_lock);
  EXECUTE replace(v_body,v_locked,$new$  -- Kvittensen ovan flyttas bara när den gamla beräkningen inte längre står fast. Står den kvar är avgiften redan uttagen.
  if exists (
    select 1 from public.pricing_preview_lines l
    join public.contract_charge_ledger charged on charged.customer_contract_id=v_underlay.contract_id and charged.event_key='contract'
      and charged.component_key=coalesce(nullif(l.metadata->>'component_key',''),l.line_type||':'||encode(digest(lower(l.description),'sha256'),'hex'))
    where l.pricing_run_id=v_run.id and l.metadata->>'lifecycle' in ('once_per_contract','one_time')
      and (charged.company_id<>p_company_id or charged.pricing_run_id is distinct from v_run.id)
  ) then
    raise exception 'once_fee_already_charged' using errcode='23514',
      detail='Engångsavgiften är redan låst på en annan beräkning för samma avtal.',hint='Räkna om priset och lås det igen.';
  end if;

$new$||v_locked);
END $change$;
COMMIT;
