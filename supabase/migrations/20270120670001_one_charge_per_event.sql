-- r4456, 25.30.
-- 1. Två rader i samma beräkning med samma nyckel för en avgift som tas ut en gång gav databasens råa fel. Nu nekas låsningen med en egen kod.
-- 2. En händelseavgift (till exempel brytavgift) tas ut en gång per händelse och avtal. Samma spärr som för engångsavgiften i 20270120668001.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

DO $change$
DECLARE
  p record; v_body text;
BEGIN
  FOR p IN SELECT * FROM (VALUES
    ('public.gridex_lock_pricing_run(uuid,uuid,uuid)', $a$  insert into public.contract_charge_ledger($a$, $a$  if exists (
    select 1 from public.pricing_preview_lines l
    where l.pricing_run_id=v_run.id and l.metadata->>'lifecycle' in ('once_per_contract','one_time','event_only')
    group by coalesce(nullif(l.metadata->>'component_key',''),l.line_type||':'||encode(digest(lower(l.description),'sha256'),'hex')),
      case when l.metadata->>'lifecycle'='event_only' then coalesce(nullif(l.metadata->>'billing_event_id',''),nullif(l.metadata->>'event',''),'event') else 'contract' end
    having count(*)>1
  ) then
    raise exception 'once_fee_duplicate_key' using errcode='23514',
      detail='Två avgifter i beräkningen har samma kod och får bara tas ut en gång var.',hint='Ge avgifterna olika koder i avtalets pris och räkna om.';
  end if;

  insert into public.contract_charge_ledger($a$),
    ('public.gridex_lock_pricing_run(uuid,uuid,uuid)', $a$charged.customer_contract_id=v_underlay.contract_id and charged.event_key='contract'$a$,
     $a$charged.customer_contract_id=v_underlay.contract_id
      and charged.event_key=case when l.metadata->>'lifecycle'='event_only' then coalesce(nullif(l.metadata->>'billing_event_id',''),nullif(l.metadata->>'event',''),'event') else 'contract' end$a$),
    ('public.gridex_lock_pricing_run(uuid,uuid,uuid)', $a$l.metadata->>'lifecycle' in ('once_per_contract','one_time')
$a$, $a$l.metadata->>'lifecycle' in ('once_per_contract','one_time','event_only')
$a$),
    ('public.gridex_lock_pricing_run(uuid,uuid,uuid)', 'Engångsavgiften är redan låst', 'Avgiften är redan låst')
  ) v(signature, old_text, new_text) LOOP
    v_body := pg_get_functiondef(p.signature::regprocedure);
    IF cardinality(string_to_array(v_body,p.old_text)) IS DISTINCT FROM 2 THEN
      RAISE EXCEPTION 'one_charge_per_event_predecessor_changed: %', left(p.old_text,60) USING ERRCODE='55000';
    END IF;
    EXECUTE replace(v_body,p.old_text,p.new_text);
  END LOOP;
END $change$;
COMMIT;
