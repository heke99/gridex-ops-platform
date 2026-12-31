from pathlib import Path
import hashlib
src=Path('../sign927/frozen.sql').read_text().split('CREATE FUNCTION public.gridex_create_internal_customer_contract_v1(',1)[1].split('AS $$',1)[1].split('$$;',1)[0]
digest=lambda s:hashlib.sha256(s.encode()).hexdigest()
guards="""-- The server calculates the earliest ordinary switch day. A posted date must
  -- agree with the date used for the commercial selection, never replace it.
  if v_offer.energy_direction='consumption' then
    if (p_contract->>'start_date_source'='internal_offer_switch'
        and jsonb_typeof(p_contract->'requested_start_date')='string'
        and p_contract->>'starts_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        and p_contract->>'requested_start_date'=p_contract->>'starts_at'
        and (p_contract->>'requested_start_mode'='specific_date'
              and p_contract->'calculated_earliest_start_date'='null'::jsonb
          or p_contract->>'requested_start_mode'='earliest_possible'
              and p_contract->>'calculated_earliest_start_date'=p_contract->>'starts_at')) is not true then
      raise exception using errcode='23514',message='internal_offer_switch_choice_required';
    end if;
  elsif p_contract ?| array['requested_start_date','requested_start_mode','calculated_earliest_start_date','start_date_source'] then
    raise exception using errcode='23514',message='internal_offer_switch_direction_invalid';
  end if;
  """
check="""if v_offer.energy_direction='consumption' and (
      v_contract.company_id=p_company_id and v_contract.customer_id=p_customer_id and v_contract.contract_offer_id=p_contract_offer_id
      and v_contract.energy_direction='consumption' and v_contract.status='draft' and v_contract.signed_at is null
      and v_contract.requested_start_mode=p_contract->>'requested_start_mode'
      and v_contract.requested_start_date=(p_contract->>'starts_at')::date
      and v_contract.calculated_earliest_start_date is not distinct from (p_contract->>'calculated_earliest_start_date')::date
      and v_contract.starts_at=v_contract.requested_start_date and v_contract.expected_start_at=v_contract.starts_at
      and v_contract.start_date_source='internal_offer_switch') is not true then
    raise exception using errcode='23514',message='internal_offer_switch_choice_mismatch';
  end if;
  """
changes=[
("if not exists(select 1 from public.customers customer",guards),
("override_reason,metadata,created_by,updated_by","""requested_start_mode,requested_start_date,calculated_earliest_start_date,expected_start_at,start_date_source,
    """),
("nullif(p_contract->>'override_reason',''),","""
    coalesce(p_contract->>'requested_start_mode','earliest_possible'),(p_contract->>'requested_start_date')::date,
    (p_contract->>'calculated_earliest_start_date')::date,(p_contract->>'requested_start_date')::date,p_contract->>'start_date_source',
    """),
("return jsonb_build_object('ok',true,'contract',",check)]
out="""-- Apply only after the canonical internal offer writer at the reviewed revision.
-- No data backfill. Keep the existing function, signature, owner and service grants.
do $offer_start$
declare
  target regprocedure:='public.gridex_create_internal_customer_contract_v1(uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,uuid)'::regprocedure;
  definition text:=pg_get_functiondef(target);
  original text:=(select prosrc from pg_proc where oid=target);
begin
  if encode(sha256(convert_to(original,'UTF8')),'hex') <> '"""+digest(src)+"""' then
    raise exception 'internal_offer_start_unreviewed_writer';
  end if;
"""
for old,prefix in changes:
 assert src.count(old)==1
 new=prefix+old
 out+="  definition:=replace(definition,$anchor$"+old+"$anchor$,$patch$"+new+"$patch$);\n"
 src=src.replace(old,new)
out+="""  execute definition;
  if (select encode(sha256(convert_to(prosrc,'UTF8')),'hex') from pg_proc where oid=target)
     is distinct from '"""+digest(src)+"""' then
    raise exception 'internal_offer_start_writer_mismatch';
  end if;
end
$offer_start$;
"""
Path('offer_start.sql').write_text(out)
