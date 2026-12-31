-- Private PG fixture. The schemas and rows below are deliberately incomplete.
create schema gridex_certificate_trust;
create function public.sid(k int)returns uuid language sql immutable as $$select ('00000000-0000-4000-8000-'||lpad(k::text,12,'0'))::uuid$$;
alter table gridex_ediel_readiness.production_attestations add column held_digest text, add column attested_at timestamptz;
alter table public.ediel_route_profiles add column mailbox_id uuid, add column mailbox text, add column own_ediel_id text,
 add column sender_sub_address text,add column sender_subaddress text,add column receiver_sub_address text,
 add column valid_from timestamptz,add column valid_to timestamptz,add column receiver_message_subaddress text;
create table public.ediel_actor_settings(id uuid,company_id uuid,environment text,is_active boolean,actor_ediel_id text,ediel_id text,actor_role text);
create table public.ediel_mailboxes(id uuid,company_id uuid,environment text,is_active boolean,is_shared_platform_mailbox boolean,email_address text);
create table public.synthetic_candidates(role_key text, data jsonb);
-- Explicit doubles. Do not copy any of these functions to the app.
create function gridex_ediel_readiness.actor_is_super_admin_v1(p uuid)returns boolean language sql stable as $$select p=public.sid(78)$$;
create function gridex_certificate_trust.valid_recipient_certificates_v1(uuid,text,text)returns setof uuid language sql stable as $$
 select public.sid(81) where $1=public.sid(1) and $2='production' and $3='54321'$$;
create function gridex_certificate_trust.certificate_fingerprint_v1(public.ediel_certificates)returns text language sql stable as $$
 select repeat('c',64) where ($1).id=public.sid(81)$$;
create function gridex_ediel_readiness.certificate_is_fetched_v1(public.ediel_certificates)returns boolean language sql stable as $$
 select ($1).id=public.sid(81) $$;
create function gridex_ediel_readiness.verified_grid_owner_applications_v1(text,text)returns jsonb language sql stable as $$
 select case $1 when 'supplier' then '{"Z01":["23-DDQ-PRODAT"],"Z03":["23-DDQ-PRODAT"]}'::jsonb
                when 'esco' then '{"Z13":["23-DGI-PRODAT"],"Z18":["23-DGI-PRODAT"]}'::jsonb end where $2='PRODAT' $$;
create function gridex_ediel_readiness.verified_grid_owner_targets_v1(uuid,uuid,text,uuid,uuid)returns setof jsonb language sql stable as $$
 select data from public.synthetic_candidates where $1=public.sid(1) and $2=public.sid(78) and $3=repeat('f',64)
  and $4=public.sid(90) and $5::text=data->>'prepared' $$;
-- This wrapper runs just the unchanged route selection of gap1161/v2. Other parts are fixture values.
create function public.ediel_production_activation_options_v1(p_actor_user_id uuid,p_company_id uuid,p_capability_fingerprint text)
returns jsonb language plpgsql stable set search_path=pg_catalog as $local$
declare item record; decision jsonb; unb_id text:='88881'; legal_id text:='88881'; routes jsonb; caps jsonb:='[]'; auth boolean;
begin
 auth:=gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id);
 for item in select a.actor_role role,a.message_family family,a.id,a.attested_at from gridex_ediel_readiness.production_attestations a
     where a.company_id=p_company_id and a.ended_at is null and a.settled_at is null loop
 decision:=jsonb_build_object('basis','attested','evidenceReference','intyg:'||item.id::text);
 -- INSERT_UNCHANGED_ROUTE_QUERY
 caps:=caps||jsonb_build_array(decision||jsonb_build_object('actorRole',item.role,'messageFamily',item.family,'approvedAt',item.attested_at,
   'actorTestApproved',true,'ready',routes is not null,'missing',case when routes is null then '["production_route_missing"]'::jsonb else '[]'::jsonb end,
   'codes',case when item.role='supplier' then '["Z01","Z03"]'::jsonb else '["Z13","Z18"]'::jsonb end,
   'routes',coalesce(routes,'[]')));
 end loop;
 return jsonb_build_object('companyId',p_company_id,'mayActivate',auth,'capabilities',caps,'heldDigest',null);
end $local$;
