-- Isolated model for FIRST Z03 only. Not a migration. No application role.
begin;
create schema proof912;
revoke all on schema proof912 from public,anon,authenticated,service_role;
create table proof912.chosen (
 binding uuid primary key references gridex_first_z03.decisions(binding_id),
 digest bytea not null check(octet_length(digest)=32));
create table proof912.signed (
 binding uuid primary key references proof912.chosen(binding),
 digest bytea not null check(octet_length(digest)=32));
create table proof912.rendered (
 binding uuid primary key references proof912.signed(binding),
 mid uuid unique not null,digest bytea not null check(octet_length(digest)=32));

-- Approval, signature and release use the same domain-separated digest.
-- Only fields stable across signature go in the first digest.
create function proof912.basis(r public.customer_contracts,b uuid) returns bytea
 language plpgsql set search_path=pg_catalog set timezone='UTC' set datestyle='ISO, YMD' as $$
declare fingerprint bytea; intake jsonb; h bytea;
begin
 perform 1 from gridex_first_z03.owner_bindings o
 join public.company_memberships m on m.id=o.membership_id and m.company_id=o.company_id and m.user_id=o.owner_user_id
 join public.ediel_production_state t on t.company_id=o.company_id
 join public.companies c on c.id=t.company_id
 where o.company_id=r.company_id and o.id=b and o.revoked_at is null and o.require_platform_owner
 for share of m,t,c nowait;
 if not found then return null;end if;
 perform 1 from gridex_first_z03.owner_bindings o where o.id=b and o.company_id=r.company_id and o.require_platform_owner
  and o.revoked_at is null for share nowait;
 if not found or not exists(select from gridex_first_z03.current_owner_v1(r.company_id) where binding_id=b)
    or r.withdrawal_requested_at is not null or r.ended_at is not null
    or (r.contract_version is null or btrim(r.contract_version)='')
    or r.starts_at is null or (r.requested_start_mode='specific_date' and r.requested_start_date=r.starts_at
       or r.requested_start_mode='earliest_possible' and r.requested_start_date is null) is not true then return null;end if;
 intake:=gridex_contract_source_intake.bound_v1(r,'Z03');
 fingerprint:=gridex_first_z03.source_v1(r,b);
 if fingerprint is null or intake is null or intake ? 'gap'
   or not (intake ?& array['point','network','name','identity','address','date']) then return null;end if;
 select sha256(convert_to(jsonb_build_array('gridex/first-z03/owner/1',b,r.company_id,r.customer_id,r.id,r.contract_version,
   encode(fingerprint,'hex'),intake,s.id,s.normalized_facility_id,p.id,p.normalized_metering_point_id,p.product_direction,
   g.id,g.ediel_id,g.company_id,p.grid_area_code,r.requested_start_mode,r.requested_start_date,r.starts_at,r.ends_at)::text,'UTF8'))
 into strict h from public.customer_sites s
 join public.metering_points p on p.company_id=s.company_id and p.customer_id=s.customer_id and p.site_id=s.id
 join public.grid_owners g on g.id=p.grid_owner_id and (g.company_id is null or g.company_id=r.company_id)
 where s.company_id=r.company_id and s.customer_id=r.customer_id and s.id=coalesce(r.customer_site_id,r.site_id)
  and p.id=r.metering_point_id and not p.is_test_data and p.product_direction='consumption'
  and s.protected_identity is false and s.normalized_facility_id=p.normalized_metering_point_id
  and p.normalized_metering_point_id=coalesce(nullif(p.ediel_metering_point_id,''),nullif(p.meter_point_id,''))
  and g.is_active and g.ediel_id=p.grid_owner_ediel_id and g.ediel_id ~ '^[0-9]{5}$'
  and (s.grid_owner_id is null or s.grid_owner_id=g.id)
  and (s.selected_grid_owner_id is null or s.selected_grid_owner_id=g.id)
  and (s.grid_owner_ediel_id is null or s.grid_owner_ediel_id=g.ediel_id)
  and (s.grid_area_code is null or s.grid_area_code=p.grid_area_code)
 for share of s,p,g nowait;
 return h;
exception when no_data_found or too_many_rows then return null;
end $$;

create function proof912.review(c uuid,b uuid,u uuid,k uuid) returns text
 language plpgsql set search_path=pg_catalog as $$
declare h bytea; previous text;
begin
 previous:=gridex_first_z03.review_subject_v1(c,b,u,k);
 select proof912.basis(r,b) into strict h from public.customer_contracts r where
   r.company_id=c and r.customer_id=u and r.id=k for share nowait;
 if h is null or previous is null then raise exception 'proof_basis_missing';end if;
 return encode(sha256(convert_to(jsonb_build_array('gridex/first-z03/review/1',previous,encode(h,'hex'))::text,'UTF8')),'hex');
end $$;
create function proof912.choose(c uuid,b uuid,u uuid,k uuid,seen text,yes boolean) returns boolean
 language plpgsql set search_path=pg_catalog as $$
declare h bytea; previous text;
begin
 if yes is not true or seen is null or proof912.review(c,b,u,k) is distinct from seen then
    raise exception 'proof_changed';end if;
 previous:=gridex_first_z03.review_subject_v1(c,b,u,k);
 if gridex_first_z03.confirm_reviewed_v1(c,b,u,k,previous,yes) is not true then
    raise exception 'proof_not_confirmed';end if;
 select proof912.basis(r,b) into strict h from public.customer_contracts r where
  r.id=k and r.company_id=c and r.customer_id=u for share nowait;
 if h is null or seen is distinct from encode(sha256(convert_to(jsonb_build_array('gridex/first-z03/review/1',previous,encode(h,'hex'))::text,'UTF8')),'hex') then raise exception 'proof_changed';end if;
 insert into proof912.chosen values(b,h);
 return true;
end $$;

create function proof912.signature(r public.customer_contracts,b uuid) returns bytea
 language plpgsql set search_path=pg_catalog set timezone='UTC' set datestyle='ISO, YMD' as $$
declare h bytea:=proof912.basis(r,b);sig jsonb:=r.signature_snapshot;
begin
 if h is null or not exists(select from proof912.chosen x join gridex_first_z03.decisions d on d.binding_id=x.binding
  where x.binding=b and x.digest=h and d.contract_id=r.id and d.company_id=r.company_id and d.customer_id=r.customer_id
    and d.decided_at<=r.signed_at) then return null;end if;
 if (r.status in ('signed','active') and r.signed_at<=clock_timestamp() and r.signed_version=r.contract_version
   and sig->>'company_id'=r.company_id::text and sig->>'customer_id'=r.customer_id::text and sig->>'contract_id'=r.id::text
   and sig->'switch_basis'=gridex_contract_source_intake.bound_v1(r,'Z03')
   and r.signature_snapshot_sha256=encode(sha256(convert_to(sig::text,'UTF8')),'hex')) is not true then return null;end if;
 return sha256(convert_to(jsonb_build_array('gridex/first-z03/signature/1',encode(h,'hex'),r.signed_at,
      r.signed_version,r.signature_snapshot_sha256)::text,'UTF8'));
end $$;

-- Only installed inside the isolated transaction to model initial acceptance.
create function proof912.first_signature() returns trigger language plpgsql set search_path=pg_catalog as $$
declare b uuid;h bytea;
begin
 select binding_id into b from gridex_first_z03.current_owner_v1(new.company_id) where approved;
 if b is null then raise exception 'proof_owner_missing';end if;
 h:=proof912.signature(new,b);
 if h is null then raise exception 'proof_signature_changed'; end if;
 insert into proof912.signed values(b,h);
 return new;
end $$;
create trigger fixture_first_signature after update on public.customer_contracts for each row
 when (old.signed_at is null and new.signed_at is not null) execute function proof912.first_signature();

create function proof912.envelope(c uuid,mid uuid,b uuid) returns bytea
 language plpgsql set search_path=pg_catalog set timezone='UTC' set datestyle='ISO, YMD' as $$
declare r public.customer_contracts; h bytea; result bytea;
begin
 if public.gridex_first_z03_allowed_v1(c,null,mid) is not true then return null;end if;
 select ct.* into strict r from public.customer_contracts ct join gridex_first_z03.decisions d
   on d.company_id=c and d.customer_id=ct.customer_id and d.contract_id=ct.id
   where ct.company_id=c and d.binding_id=b for share of ct,d nowait;
 h:=proof912.signature(r,b);
 if h is null or not exists(select from proof912.signed s where s.binding=b and s.digest=h) then return null;end if;
 select sha256(convert_to(jsonb_build_array('gridex/first-z03/envelope/1',encode(h,'hex'),m.id,
      m.intent_id,m.switch_request_id,m.receiver_ediel_id,m.immutable_payload_hash,m.immutable_rendered_at)::text,'UTF8'))
 into strict result from public.ediel_messages m join public.supplier_switch_requests w
   on w.id=m.switch_request_id and w.company_id=c and w.customer_id=r.customer_id
 join public.metering_points p on p.company_id=c and p.id=r.metering_point_id and p.customer_id=r.customer_id
 join gridex_first_z03.origins o on o.company_id=c and o.switch_id=w.id and o.intent_id=m.intent_id
   and o.binding_id=b and o.contract_id=r.id and o.message_id=m.id
 join public.ediel_message_intents i on i.id=m.intent_id and i.company_id=c and i.supplier_switch_request_id=w.id
 where m.id=mid and m.company_id=c and m.environment='production' and m.direction='outbound'
   and m.message_family='PRODAT' and m.message_code='Z03' and m.customer_id=r.customer_id
   and m.metering_point_id=p.id and w.metering_point_id=p.id and m.site_id=p.site_id and w.site_id=p.site_id
   and w.requested_start_date=r.starts_at and w.grid_owner_id=p.grid_owner_id and w.grid_owner_ediel_id=p.grid_owner_ediel_id
   and (w.customer_site_id is null or w.customer_site_id=p.site_id) and m.grid_owner_id=w.grid_owner_id
   and m.receiver_ediel_id=w.grid_owner_ediel_id and m.immutable_rendered_at>=r.signed_at
   and nullif(btrim(m.raw_payload),'') is not null
   and m.immutable_payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')
   and not exists(select from gridex_first_z03.receipts where binding_id=b)
   and exists(select from gridex_first_z03.first_messages f where f.binding_id=b and f.message_id=mid)
 for share of m,w,p,o,i nowait;
 return result;
exception when no_data_found or too_many_rows then return null;
end $$;

-- Modeled checks after the normal queue claim and before each attempt.
-- This fixture only handles the single synthetic production Z03.
create function proof912.verify_envelope() returns trigger
 language plpgsql set search_path=pg_catalog as $$
declare b uuid;v_mid uuid;h bytea;
begin
 select binding_id into b from gridex_first_z03.current_owner_v1(new.company_id) where approved;
 if b is null then raise exception 'proof_owner_missing';end if;
 if tg_table_name='ediel_outbox' then v_mid:=new.ediel_message_id; else v_mid:=new.message_id;end if;
 h:=proof912.envelope(new.company_id,v_mid,b);
 if h is null then raise exception 'proof_envelope_changed';end if;
 if tg_table_name='ediel_outbox' then
   insert into proof912.rendered values(b,v_mid,h);
 elsif not exists(select from proof912.rendered r where r.binding=b and r.mid=v_mid and r.digest=h)
   then raise exception 'proof_render_changed'; end if;
 return new;
end $$;
create trigger fixture_review_queue after insert on public.ediel_outbox for each row execute function proof912.verify_envelope();
create trigger fixture_review_transport before insert or update of entered_at on gridex_ediel_transport.attempts
 for each row execute function proof912.verify_envelope();
create trigger fixture_review_dispatch before insert on gridex_outbound_dispatch.attempts
 for each row execute function proof912.verify_envelope();
revoke all on all functions in schema proof912 from public,anon,authenticated,service_role;
revoke all on all tables in schema proof912 from public,anon,authenticated,service_role;
commit;
