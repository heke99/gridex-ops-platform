-- Anläggningens radlås skyddar både omtag och historik. Ingen rå kundnyckel sparas.
create unique index portal_address_command_once on public.customer_site_address_history
  (company_id, customer_id, customer_site_id, (snapshot->>'portal_request_hash'))
  where source='customer_portal' and snapshot ? 'portal_request_hash';

do $migration$
declare
  body text := pg_get_functiondef('public.gridex_commit_customer_site_address(uuid,uuid,uuid,text,text,text,text,text,text,text,text,text,text,jsonb,uuid)'::regprocedure);
  anchor text := $part$if nullif(btrim(p_address_hash), '') is null$part$;
  history text := $part$'derived_context_invalidated',v_address_changed));$part$;
begin
  if position(anchor in body)=0 or position(history in body)=0 or position('v_previous_hash text;' in body)=0 then
    raise exception 'portal_address_writer_changed';
  end if;
  body := replace(body,'v_previous_hash text;', 'v_previous_hash text; request_stamp text; previous_recipient text;');
  body := replace(body,anchor,$guard$
  if p_source='customer_portal' and p_metadata ? 'portal_request_hash' then
    request_stamp := p_metadata->>'portal_request_hash';
    p_metadata := p_metadata - 'portal_request_hash';
    if request_stamp is null or request_stamp !~ '^[a-f0-9]{64}$' then raise exception 'invalid_portal_address_key'; end if;
    if exists(select from public.customer_site_address_history h
              where h.company_id=p_company_id and h.customer_id=p_customer_id and h.customer_site_id=p_site_id
                and h.source='customer_portal' and h.snapshot ? 'portal_request_hash'
                and h.snapshot->>'portal_request_hash'=request_stamp) then
      return;
    end if;
    -- Oförändrad fysisk adress får bara uppdatera mottagarrad och mottagningstid.
    if v_previous_hash = p_address_hash and nullif(btrim(p_address_hash),'') is not null then
      select care_of into previous_recipient from public.customer_sites where id=p_site_id and company_id=p_company_id and customer_id=p_customer_id;
      update public.customer_sites set care_of=coalesce(nullif(btrim(p_care_of),''),care_of),
        updated_at=v_now, address_received_at=v_now
        where id=p_site_id and company_id=p_company_id and customer_id=p_customer_id;
      insert into public.customer_site_address_history(company_id,customer_id,customer_site_id,address_hash,source,source_reference,actor_user_id,snapshot)
      values(p_company_id,p_customer_id,p_site_id,p_address_hash,p_source,p_source_reference,p_actor_user_id,
        jsonb_build_object('portal_request_hash',request_stamp,'care_of',coalesce(nullif(btrim(p_care_of),''),previous_recipient),'previous_care_of',previous_recipient,'derived_context_invalidated',false));
      return;
    end if;
  end if;
  $guard$ || anchor);
  body := replace(body,history,$part$'derived_context_invalidated',v_address_changed) ||
    case when request_stamp is null then '{}'::jsonb else jsonb_build_object('portal_request_hash',request_stamp) end);$part$);
  execute body;
end
$migration$;
