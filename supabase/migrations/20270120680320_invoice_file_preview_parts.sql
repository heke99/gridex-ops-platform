-- Only the two previews read the full month. Signed intents and creation keep their per-file limit.
begin;
set local lock_timeout = '5s';
do $patch$
declare
  target regprocedure;
  body text;
  guard text;
  variable text;
begin
  for target, variable in values
    ('public.gridex_preview_invoice_file_selection_v2(uuid,text,text,text)'::regprocedure, 'v_selection'),
    ('public.gridex_preview_mixed_invoice_group_selection_v1(uuid,text,text,uuid)'::regprocedure, 'selected')
  loop
    body := pg_get_functiondef(target);
    guard := format($old$IF jsonb_array_length(%s)>1000 THEN RAISE EXCEPTION 'invoice_file_selection_too_large' USING ERRCODE='22023'; END IF;$old$, variable);
    if cardinality(string_to_array(body, guard)) is distinct from 2 or
       cardinality(string_to_array(body, ' LIMIT 1001')) is distinct from 2 then
      raise exception 'invoice_preview_predecessor_changed';
    end if;
    execute replace(replace(body, guard, ''), ' LIMIT 1001', '');
  end loop;
end $patch$;
commit;
