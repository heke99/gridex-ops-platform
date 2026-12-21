-- G03 (R44.3 rad 256, P3/M09): förnya Z14-rätten vid varje läsning.
-- beneficiary_series_page_filtered_v2 är gemensam spärr för direktläsning, kö,
-- körning och hämtning av mottagarexport. Den prövade bara att begärt dataintervall
-- låg inom Z14-platsens start_at/end_at och att platsen hade status approved/active.
-- Efter Z15 (327) står platsen kvar som approved tills det dagliga jobbet
-- gridex_close_permissions_at_day_boundary_v1 (eller deadline-svepet) har körts, och
-- end_at kan ligga efter läsfönstret. Under den tiden kunde mottagaren läsa och
-- hämta redan levererade exporter trots att rätten upphört.
-- Nu krävs dessutom att rättens slut, dygnsskiftet i svensk tid efter
-- permission_end_at (ägarbeslut 2026-12-10, 20261211000500), inte har passerats.
-- Platser utan Z15 (permission_end_at NULL) påverkas inte. Inga andra villkor,
-- grants, ägare eller rättigheter ändras; CREATE OR REPLACE behåller ACL.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE OR REPLACE FUNCTION gridex_ediel_ack_replay.beneficiary_series_page_filtered_v2(p_beneficiary_company_id uuid, p_actor_user_id uuid, p_grant_id uuid, p_expected_grant_version bigint, p_purpose text, p_series_id uuid, p_fields text[], p_start timestamp with time zone, p_end timestamp with time zone, p_limit integer DEFAULT 100, p_after_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_after_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare g public.ediel_data_access_grants%rowtype; a public.ediel_service_assignments%rowtype; l public.ediel_assignment_permission_links%rowtype; p public.metering_permissions%rowtype; s public.meter_reading_series%rowtype; payload jsonb; next_cursor jsonb; source_id uuid; source_context jsonb; source_row public.ediel_messages%rowtype; bound_contract jsonb; selected_contract jsonb; source_transaction text; source_sender text; dso_id text;
begin
 PERFORM u.id FROM public.user_profiles u WHERE u.id=p_actor_user_id FOR SHARE;
 PERFORM m.user_id FROM public.company_memberships m WHERE m.company_id=p_beneficiary_company_id AND m.user_id=p_actor_user_id FOR SHARE;
 if not exists(select 1 from public.company_memberships m where m.company_id=p_beneficiary_company_id and m.user_id=p_actor_user_id and m.status='active' and m.is_active and m.accepted_at is not null) or not exists(select 1 from public.user_profiles u where u.id=p_actor_user_id and u.user_status='active') or not coalesce(public.gridex_actor_has_company_permission(p_actor_user_id,p_beneficiary_company_id,'metering.read'),false) then raise exception 'ediel_beneficiary_forbidden' using errcode='42501'; end if;
 if p_start is null or p_end is null or p_end<=p_start or p_limit is null or p_limit<1 or p_limit>500 or (p_after_at is null)<>(p_after_id is null) or p_fields is null or cardinality(p_fields)=0 or array_position(p_fields,null) is not null then raise exception 'ediel_projection_request_invalid'; end if;
 -- Match the command's assignment-before-grant lock order. Identity is immutable.
 select * into strict g from public.ediel_data_access_grants where id=p_grant_id and beneficiary_company_id=p_beneficiary_company_id;
 -- Discover the owned immutable source first, then lock it before assignment/grant:
 -- the shared legal-context authority takes the same source FOR UPDATE lock.
 SELECT source_ediel_message_id INTO STRICT source_id FROM public.meter_reading_series WHERE company_id=g.company_id AND id=p_series_id;
 source_context:=gridex_ediel_inbound_context.require_v1(g.company_id,source_id);
 SELECT * INTO STRICT source_row FROM public.ediel_messages WHERE company_id=g.company_id AND id=source_id;
 source_context:=gridex_ediel_ack_replay.require_current_source_role_v2(g.company_id,source_row.environment,source_id);
 select * into strict a from public.ediel_service_assignments where company_id=g.company_id and id=g.assignment_id for share;
 select * into strict g from public.ediel_data_access_grants where id=p_grant_id and beneficiary_company_id=p_beneficiary_company_id for share;
 if p_expected_grant_version is null or p_expected_grant_version<1 or g.version is distinct from p_expected_grant_version or g.status<>'active' or g.revoked_at is not null or g.valid_from>now() or (g.valid_to is not null and g.valid_to<=now()) then raise exception 'ediel_grant_not_current'; end if;
 if g.beneficiary_company_id is distinct from a.beneficiary_company_id or g.purpose is distinct from a.purpose or not(g.object_ids <@ a.object_ids and g.product_ids <@ a.product_ids and g.fields <@ a.field_sets) or g.data_start<a.data_start or (a.data_end is not null and (g.data_end is null or g.data_end>a.data_end)) or g.valid_from<a.valid_from or (a.valid_to is not null and (g.valid_to is null or g.valid_to>a.valid_to)) then raise exception 'ediel_grant_basis_changed'; end if;
 if public.ediel_service_assignment_assessment_v1(a.company_id,a.id)->>'status' is distinct from 'authorized' then raise exception 'ediel_assignment_not_authorized'; end if;
 if p_purpose is null or p_purpose<>g.purpose or not(p_fields <@ g.fields) or p_start<g.data_start or (g.data_end is not null and p_end>g.data_end) then raise exception 'ediel_projection_outside_grant'; end if;
 select * into strict l from public.ediel_assignment_permission_links where company_id=g.company_id and id=g.permission_link_id and assignment_id=g.assignment_id for share;
 select * into strict p from public.metering_permissions where company_id=g.company_id and id=l.permission_id for share;
 if (p.status in ('active','approved','partially_approved')) is not true or p.customer_id is distinct from a.customer_id or p.source_z14_message_id is null and p.inbound_z14_message_id is null then raise exception 'ediel_market_permission_not_approved'; end if;
 PERFORM x.id FROM public.metering_permission_sites x WHERE x.company_id=g.company_id AND x.metering_permission_id=p.id ORDER BY x.id FOR SHARE;
 if public.ediel_permission_source_is_current_v1(g.company_id,p.id,coalesce(p.inbound_z14_message_id,p.source_z14_message_id)) is not true then raise exception 'ediel_permission_source_not_current'; end if;
 if gridex_service_administration.permission_matches_assignment_v1(a,p) is not true then raise exception 'ediel_permission_legal_actor_mismatch';end if;
 select * into strict s from public.meter_reading_series where company_id=g.company_id and id=p_series_id for share;
 if s.message_code is distinct from 'E66' or s.series_kind is distinct from 'actual' or (s.external_metering_point_id=any(g.object_ids)) is not true or (s.product_id=any(g.product_ids)) is not true or s.period_start is null or s.period_end is null or p_start<s.period_start or p_end>s.period_end then raise exception 'ediel_series_outside_grant'; end if;
 if s.source_ediel_message_id IS DISTINCT FROM source_id OR source_row.environment IS DISTINCT FROM a.environment OR source_row.direction IS DISTINCT FROM 'inbound' OR source_row.message_family IS DISTINCT FROM 'UTILTS' OR source_row.message_code IS DISTINCT FROM 'E66' OR source_context->>'legalActorId' IS DISTINCT FROM a.provider_actor_id::text OR source_context->>'actorRole' IS DISTINCT FROM 'energy_service_company' OR source_context->>'environment' IS DISTINCT FROM a.environment OR source_context->>'direction' IS DISTINCT FROM 'inbound' OR source_context->>'family' IS DISTINCT FROM 'UTILTS' OR source_context->>'code' IS DISTINCT FROM 'E66' THEN RAISE EXCEPTION 'ediel_series_source_actor_not_qualified'; END IF;
 -- Bind the series to its private accepted transaction, never parsed metadata.
 SELECT c.transaction_id,c.contract INTO STRICT source_transaction,selected_contract FROM gridex_utilts_binding.contracts c WHERE c.company_id=g.company_id AND c.series_id=s.id AND c.source_message_id=source_id;
 bound_contract:=gridex_utilts_binding.stored_contract_v1(g.company_id,source_id,source_transaction);
 IF bound_contract IS DISTINCT FROM selected_contract OR bound_contract->>'seriesKind' IS DISTINCT FROM 'actual' OR bound_contract->>'messageCode' IS DISTINCT FROM 'E66' OR EXISTS(SELECT FROM jsonb_array_elements(bound_contract->'observations') o WHERE o->>'externalPoint' IS DISTINCT FROM s.external_metering_point_id OR o->>'productCode' IS DISTINCT FROM s.product_id) THEN RAISE EXCEPTION 'ediel_series_source_contract_mismatch';END IF;
 SELECT min(t#>>'{elements,2,0}') INTO source_sender FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(source_row.raw_payload)) t WHERE t->>'tag'='NAD' AND t#>>'{elements,1,0}'='MS';
 SELECT min(i.identifier_value) INTO dso_id FROM public.platform_actor_identifiers i WHERE i.actor_id=a.dso_actor_id AND lower(i.identifier_type) IN ('edielid','ediel_id') AND i.is_verified AND (i.valid_from IS NULL OR i.valid_from<=current_date) AND (i.valid_to IS NULL OR i.valid_to>=current_date);
 IF source_sender IS NULL OR source_sender IS DISTINCT FROM dso_id OR (SELECT count(*) FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(source_row.raw_payload)) t WHERE t->>'tag'='NAD' AND t#>>'{elements,1,0}'='MS')<>1 THEN RAISE EXCEPTION 'ediel_series_source_dso_not_qualified';END IF;
 if not exists(select 1 from public.ediel_messages z14 where z14.id=coalesce(p.inbound_z14_message_id,p.source_z14_message_id) and z14.company_id=g.company_id and z14.environment=a.environment and z14.direction='inbound' and z14.message_family='PRODAT' and z14.message_code='Z14') then raise exception 'ediel_permission_source_not_qualified'; end if;
 if not exists(select 1 from public.metering_permission_sites x where x.company_id=g.company_id and x.metering_permission_id=p.id and x.customer_id=a.customer_id and x.facility_id=s.external_metering_point_id and x.status in ('approved','active') and x.metadata->>'source'='inbound_prodat_z14' and x.metadata->>'edielMessageId'=coalesce(p.inbound_z14_message_id,p.source_z14_message_id)::text and x.metadata->>'mode'=case a.mode when 'V' then 'S17' else 'S18' end and x.metadata->>'product'=s.product_id and x.start_at is not null and p_start>=x.start_at and (x.end_at is null or p_end<=x.end_at) and (x.permission_end_at is null or public.gridex_stockholm_next_day_boundary_v1(x.permission_end_at)>now())) then raise exception 'ediel_permission_object_not_approved'; end if;
 -- Field whitelist is the full projection: raw_transaction/metadata/raw EML are never returned.
 with page as (
  select v.id,v.reading_at,(select jsonb_object_agg(k,value) from jsonb_each(jsonb_build_object('reading_at',v.reading_at,'quantity',v.quantity::text,'unit',v.unit,'quality',v.quality,'qualifier',v.qualifier,'registration_date',s.registration_date,'resolution',s.resolution,'product_id',s.product_id)) as allowed(k,value) where k=any(p_fields)) as projected
  from public.meter_reading_values v where v.company_id=g.company_id and v.series_id=s.id and v.reading_at>=p_start and v.reading_at<p_end and (p_after_at is null or (v.reading_at,v.id)>(p_after_at,p_after_id)) order by v.reading_at,v.id limit p_limit
 ) select coalesce(jsonb_agg(projected order by reading_at,id),'[]'::jsonb),(select jsonb_build_object('readingAt',reading_at,'valueId',id) from page order by reading_at desc,id desc limit 1) into payload,next_cursor from page;
 return jsonb_build_object('grantId',g.id,'grantVersion',g.version,'seriesId',s.id,'rows',payload,'next',case when jsonb_array_length(payload)=p_limit then next_cursor else null end);
end;
$$;
