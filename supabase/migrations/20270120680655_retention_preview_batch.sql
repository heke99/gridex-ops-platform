-- OPS-117. Endast torrkörning. Varje kontroll gäller ett och samma bolag.
begin;
set local lock_timeout='5s';
set local check_function_bodies=on;

create function public.gridex_portal_retention_preview_batch_v1(
 p_run_id uuid, p_company_ids uuid[], p_actor_user_id uuid
) returns jsonb language plpgsql security invoker set search_path=pg_catalog as $$
declare c uuid; portal jsonb; closed jsonb; energy jsonb; records jsonb; permissions jsonb; legal jsonb;
 stages jsonb; receipt jsonb; receipts jsonb:='[]';
begin
 if p_run_id is null or p_actor_user_id is null or p_company_ids is null
  or cardinality(p_company_ids) not between 1 and 25 or array_ndims(p_company_ids)<>1
  or (select count(distinct value) from unnest(p_company_ids) value)<>cardinality(p_company_ids)
 then raise exception 'retention_preview_invalid_batch' using errcode='22023'; end if;

 foreach c in array p_company_ids loop
  begin
   if not exists(
    select from public.companies t join public.company_memberships m on m.company_id=t.id
     where t.id=c and t.status<>'deleted_test_only' and m.user_id=p_actor_user_id
       and m.status='active' and m.is_active and m.accepted_at is not null and m.accepted_at<=now()
       and m.disabled_at is null and m.suspended_at is null and m.removed_at is null
   ) then raise exception 'retention_preview_denied' using errcode='42501'; end if;

   portal:=public.gridex_purge_portal_application_records_v1(c,p_actor_user_id,true);
   -- Torrkörningen av stängningen innehåller redan alla steg för detta bolag.
   closed:=public.gridex_close_ceased_portal_access_v1(c,p_actor_user_id,true);
   energy:=public.gridex_purge_energy_sharing_cases_v1(c,p_actor_user_id,true);
   records:=public.gridex_purge_data_attribution_records_v1(c,p_actor_user_id,true);
   permissions:=public.gridex_purge_permission_data_v1(c,p_actor_user_id,true);
   legal:=public.gridex_purge_customer_legal_records_v1(c,p_actor_user_id,true);

   if (portal @> jsonb_build_object('company_id',c,'mode','dry_run')
      and jsonb_typeof(portal->'summary')='array'
      and closed @> jsonb_build_object('company_id',c,'mode','dry_run')
      and jsonb_typeof(closed->'customers')='array'
      and energy @> '{"mode":"dry_run","deleted":0}' and jsonb_typeof(energy->'due')='number'
      and records @> jsonb_build_object('companyId',c,'mode','dry_run','deletedAnomalies',0,'deletedWatch',0)
      and permissions @> jsonb_build_object('companyId',c,'mode','dry_run','deletionActivated',false)
      and legal @> jsonb_build_object('companyId',c,'mode','dry_run','deletedRecords',0,
       'deletedOnboardingAudit',0,'deletedPaymentDemands',0,'deletedDisconnectionReviews',0)
   ) is not true then raise exception 'retention_preview_invalid_result'; end if;

   select coalesce(jsonb_object_agg(stage,n),'{}') into stages from (
    select item->>'stage' as stage,count(*) as n from jsonb_array_elements(closed->'customers') item group by 1
   ) totals;
   receipt:=jsonb_build_object('ok',true,'summary',portal->'summary','stages',stages,
     'energyDue',energy->'due','records',records,'permissionData',permissions,'customerLegal',legal);
  exception
   when insufficient_privilege then receipt:='{"ok":false,"errorCode":"retention_preview_denied"}';
   when others then receipt:='{"ok":false,"errorCode":"retention_preview_failed"}';
  end;
  receipts:=receipts || jsonb_build_array(receipt || jsonb_build_object('companyId',c,'runId',p_run_id,'mode','dry_run'));
 end loop;
 return receipts;
end $$;
revoke all on function public.gridex_portal_retention_preview_batch_v1(uuid,uuid[],uuid) from public,anon,authenticated;
grant execute on function public.gridex_portal_retention_preview_batch_v1(uuid,uuid[],uuid) to service_role;
commit;
