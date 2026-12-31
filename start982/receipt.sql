-- Add one projection to the existing locked receipt, without new grants.
do $switch$
declare
  target regprocedure:='public.gridex_get_customer_contract_signature_receipt_v1(text)'::regprocedure;
begin
  if (select encode(sha256(convert_to(prosrc,'UTF8')),'hex') from pg_proc where oid=target)
   is distinct from 'fc21f0cac2ba4f51f1d9a14c454505b7350ba6e109e0d0fbda9ce5709803573c' then raise exception 'unreviewed_signature_receipt'; end if;
  execute replace(pg_get_functiondef(target),$old$  return jsonb_build_object($old$,$new$  return (case when v_contract.start_date_source='internal_offer_switch'
      and v_contract.signed_at is null then jsonb_build_object(
        'switch_start',jsonb_build_object('source',v_contract.start_date_source,'mode',v_contract.requested_start_mode,
        'direction',v_contract.energy_direction,'day',v_contract.requested_start_date,
        'expected',v_contract.expected_start_at,'calculated',v_contract.calculated_earliest_start_date))
        else '{}'::jsonb end) || jsonb_build_object($new$);
  if (select encode(sha256(convert_to(prosrc,'UTF8')),'hex') from pg_proc where oid=target)
   is distinct from 'caf036d6013e11f2f150085ea3fb49db45dee8a1023765d861c753ce3521e48a' then raise exception 'signature_receipt_patch_mismatch'; end if;
end
$switch$;
