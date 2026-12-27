-- r4456, 25.30b: en avgift på 0 kr stoppade ett pris som annars gick att låsa. Den kan inte tas ut två gånger, så den räknas inte
-- som dubblett, skrivs inte i kvittensen och nekas inte av en tidigare kvittens. Bygger på 20270120670001.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

DO $change$
DECLARE
  p record; v_body text := pg_get_functiondef('public.gridex_lock_pricing_run(uuid,uuid,uuid)'::regprocedure);
BEGIN
  FOR p IN SELECT * FROM (VALUES
    ($a$l.metadata->>'lifecycle' in ('once_per_contract','one_time','event_only')
    group by$a$, $a$l.metadata->>'lifecycle' in ('once_per_contract','one_time','event_only') and l.amount_ex_vat<>0
    group by$a$),
    ($a$coalesce(l.metadata->>'lifecycle','') in ('once_per_contract','one_time','event_only')
  on conflict$a$, $a$coalesce(l.metadata->>'lifecycle','') in ('once_per_contract','one_time','event_only') and l.amount_ex_vat<>0
  on conflict$a$),
    ($a$l.metadata->>'lifecycle' in ('once_per_contract','one_time','event_only')
      and (charged$a$, $a$l.metadata->>'lifecycle' in ('once_per_contract','one_time','event_only') and l.amount_ex_vat<>0
      and (charged$a$)
  ) v(old_text, new_text) LOOP
    IF cardinality(string_to_array(v_body,p.old_text)) IS DISTINCT FROM 2 THEN
      RAISE EXCEPTION 'zero_fee_predecessor_changed: %', left(p.old_text,60) USING ERRCODE='55000';
    END IF;
    v_body := replace(v_body,p.old_text,p.new_text);
  END LOOP;
  EXECUTE v_body;
END $change$;
COMMIT;
