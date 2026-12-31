-- Private extension of the isolated model. These functions are not exposed as RPCs.
begin;
create function proof912.before_signature(c uuid,b uuid,u uuid,k uuid)
 returns jsonb language plpgsql security invoker set search_path=pg_catalog set timezone='UTC' set datestyle='ISO, YMD' as $$
declare original text; display jsonb; token text; previous_choices uuid;
begin
 original:=proof912.review(c,b,u,k);
 if original is null then raise exception 'review_unavailable';end if;
 -- Use short internal references. Keep contact details, identity fields and the full meter id private.
 select jsonb_build_object('company',t.name,'customer',right(a.customer_reference,8),
   'contract',right(r.customer_contract_reference,8),'facility',right(p.normalized_metering_point_id,4),
   'network',g.name,'edielId',g.ediel_id,'requestedStart',r.requested_start_date,
   'mode',r.requested_start_mode,'automatic',pr.enabled,
   'paused',not ((not t.outbound_frozen and not o.globally_frozen and
      not ('ediel'=any(t.outbound_frozen_channels)) and not ('ediel'=any(o.frozen_channels))) is true)),
   pr.version
 into strict display,previous_choices
 from gridex_first_z03.preference_v1(c) pr
 join public.companies t on t.id=c
 join public.customers a on a.company_id=t.id and a.id=u
 join public.customer_contracts r on r.company_id=t.id and r.customer_id=a.id and r.id=k
 join public.metering_points p on p.company_id=t.id and p.customer_id=u and p.id=r.metering_point_id
 join public.grid_owners g on g.id=p.grid_owner_id and (g.company_id is null or g.company_id=t.id)
 join public.platform_outbound_state o on o.id is true
 where pr.binding_id=b and pr.actor_id=auth.uid() and not pr.approved
   and a.customer_reference ~ '^customer_[0-9a-f]{32}$'
   and r.customer_contract_reference ~ '^contract_[0-9a-f]{32}$'
   and not exists(select from public.customers other where other.company_id=c and other.id<>u
     and right(other.customer_reference,8)=right(a.customer_reference,8))
   and not exists(select from public.customer_contracts other where other.company_id=c and other.id<>k
     and right(other.customer_contract_reference,8)=right(r.customer_contract_reference,8))
   and not exists(select from public.ediel_messages m where m.company_id=c
     and m.environment='production' and m.direction='outbound' and m.message_family='PRODAT' and m.message_code='Z03')
   and not exists(select from gridex_first_z03.first_messages f where f.binding_id=b)
   and not exists(select from gridex_first_z03.receipts f where f.binding_id=b)
 for share of t,a,r,p,g,o nowait;
 if previous_choices is null or display is null then raise exception 'review_unavailable';end if;
 token:=encode(sha256(convert_to(jsonb_build_array('gridex/first-z03/display/1',original,display,previous_choices)::text,'UTF8')),'hex');
 return jsonb_build_object('summary',display,'proof',token);
exception when no_data_found or too_many_rows then raise exception 'review_unavailable';
end $$;

create function proof912.accept_display(c uuid,b uuid,u uuid,k uuid,seen text,yes boolean)
 returns boolean language plpgsql security invoker set search_path=pg_catalog set timezone='UTC' set datestyle='ISO, YMD' as $$
declare packet jsonb;
begin
 if yes is not true or seen is null or seen !~ '^[0-9a-f]{64}$' then raise exception 'review_required';end if;
 packet:=proof912.before_signature(c,b,u,k);
 if packet->>'proof' is distinct from seen or (packet->'summary'->>'paused')::boolean is not false
   then raise exception 'review_changed_or_paused';end if;
 return proof912.choose(c,b,u,k,proof912.review(c,b,u,k),true);
end $$;
revoke all on function proof912.before_signature(uuid,uuid,uuid,uuid),proof912.accept_display(uuid,uuid,uuid,uuid,text,boolean)
 from public,anon,authenticated,service_role;
commit;
