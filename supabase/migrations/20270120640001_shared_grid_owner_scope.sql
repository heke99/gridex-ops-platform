-- r4456: 24.11
BEGIN;
SET LOCAL lock_timeout='5s';

-- Direct links retain their UUID. For a lookup by business key, ambiguity
-- at the preferred level stops selection even when both names are equal.
-- Preserve the identity, owner, security mode and ACL of every entry point.
-- Default values are compared as text: their stored form also holds the position in the
-- statement that created the function, which differs between databases.
DO $shared$
DECLARE
  target oid;
  entry text;
  copies integer;
  previous text;
  replacement text;
  body text;
  definition text;
  metadata jsonb;
BEGIN
  FOR entry,copies,previous,replacement IN VALUES
    ('gridex_bilateral_prodat.scope_v1',1,$old$grid.id=site.grid_owner_id AND grid.company_id=point.company_id$old$,$new$grid.id=site.grid_owner_id AND (grid.company_id=point.company_id OR grid.company_id IS NULL)$new$),
    ('gridex_bilateral_prodat.scope_v1',1,$old$AND grid.environment=env AND grid.is_active)$old$,$new$AND grid.environment=env AND grid.is_active
   AND (point.grid_owner_id IS NULL OR point.grid_owner_id=grid.id) FOR SHARE OF point,site,grid)$new$),
    ('gridex_e66_intake.separate_peak_review_v1',1,$old$g.id=x.grid_owner_id AND g.company_id=x.company_id$old$,$new$g.id=x.grid_owner_id AND (g.company_id=x.company_id OR g.company_id IS NULL)$new$),
    ('gridex_e66_intake.separate_peak_review_v1',1,$old$x.normalized_metering_point_id=facts->>'objectId';$old$,$new$x.normalized_metering_point_id=facts->>'objectId' FOR SHARE OF x,g;$new$),
    ('gridex_prodat_object_batch.require_wire_projection_v1',1,$old$ IF area IS NOT NULL THEN SELECT id INTO grid_id FROM public.grid_owners WHERE company_id=(command->>'company_id')::uuid AND owner_code=area FOR SHARE;
  IF (SELECT count(*) FROM public.grid_owners WHERE company_id=(command->>'company_id')::uuid AND owner_code=area)>1 THEN RAISE EXCEPTION 'prodat_object_batch_grid_namespace_ambiguous';END IF;END IF;$old$,$new$ IF area IS NOT NULL THEN
  BEGIN
   SELECT candidate.id INTO STRICT grid_id FROM (
    SELECT g.id, g.company_id IS NULL AS shared FROM public.grid_owners g
    WHERE (g.company_id=source_company OR g.company_id IS NULL)
     AND g.owner_code=area AND g.environment=source_row.environment AND g.is_active FOR SHARE
   ) candidate ORDER BY shared FETCH FIRST 1 ROW WITH TIES;
  EXCEPTION WHEN no_data_found THEN grid_id:=NULL;
   WHEN too_many_rows THEN RAISE EXCEPTION 'prodat_object_batch_grid_namespace_ambiguous';
  END;
 END IF;$new$),
    ('gridex_regulated_supply.receive_production_v1',1,$old$  OR coalesce(consumption.grid_owner_ediel_id,(SELECT o.ediel_id FROM public.grid_owners o WHERE o.id=consumption.grid_owner_id AND o.company_id=m.company_id)) IS DISTINCT FROM sender$old$,$new$  OR (consumption.grid_owner_id IS NOT NULL AND NOT EXISTS (
    SELECT FROM public.grid_owners o WHERE o.id=consumption.grid_owner_id
    AND (o.company_id=m.company_id OR o.company_id IS NULL) AND o.environment=m.environment
    AND o.ediel_id=sender AND o.is_active FOR SHARE))
  OR coalesce(consumption.grid_owner_ediel_id,
     CASE WHEN consumption.grid_owner_id IS NOT NULL THEN sender END) IS DISTINCT FROM sender$new$),
    ('gridex_regulated_supply.receive_production_v1',1,$old$ SELECT array_agg(o.id) INTO ids FROM public.grid_owners o WHERE o.company_id=m.company_id AND o.ediel_id=sender AND o.is_active;$old$,$new$ SELECT coalesce(array_agg(o.id) FILTER (WHERE o.company_id IS NOT NULL),array_agg(o.id)) INTO ids
 FROM (SELECT g.id,g.company_id FROM public.grid_owners g
   WHERE (g.company_id=m.company_id OR g.company_id IS NULL) AND g.environment=m.environment
    AND g.ediel_id=sender AND g.is_active
    AND (is_new_point OR point.grid_owner_id IS NULL OR g.id=point.grid_owner_id)
    AND (is_new_site OR site.grid_owner_id IS NULL OR g.id=site.grid_owner_id)
    FOR SHARE) o;
 IF cardinality(ids)>1 THEN RETURN jsonb_build_object('received',false,'reason','production_receipt_network_unverified'); END IF;
 IF (NOT is_new_point AND point.grid_owner_id IS NOT NULL AND point.grid_owner_id IS DISTINCT FROM ids[1])
    OR (NOT is_new_site AND site.grid_owner_id IS NOT NULL AND site.grid_owner_id IS DISTINCT FROM ids[1])
 THEN RETURN jsonb_build_object('received',false,'reason','production_receipt_network_mismatch'); END IF;$new$),
    ('gridex_regulated_supply.scope_v1',1,$old$id=site.grid_owner_id AND company_id=c AND ediel_id=point.grid_owner_ediel_id AND environment=env AND is_active$old$,$new$id=site.grid_owner_id AND (company_id=c OR company_id IS NULL) AND ediel_id=point.grid_owner_ediel_id AND environment=env AND is_active AND (point.grid_owner_id IS NULL OR point.grid_owner_id=site.grid_owner_id) FOR SHARE$new$),
    ('gridex_utilts_binding.area_owner_ids_v1',1,$old$ owners AS (
  SELECT o.ediel_id id FROM public.grid_owners o WHERE o.company_id=p_company AND o.environment=p_environment AND o.is_active
   AND p_identity->'areas' ? o.owner_code AND NOT EXISTS(SELECT FROM platform WHERE platform.code=o.owner_code)$old$,$new$ candidates AS (
  SELECT o.ediel_id id,o.owner_code, dense_rank() OVER (PARTITION BY o.owner_code ORDER BY o.company_id IS NULL) AS priority
  FROM public.grid_owners o WHERE (o.company_id=p_company OR o.company_id IS NULL)
   AND o.environment=p_environment AND o.is_active AND p_identity->'areas' ? o.owner_code
   AND NOT EXISTS (SELECT FROM platform WHERE platform.code=o.owner_code)
 ), preferred AS (SELECT * FROM candidates WHERE priority=1),
 owners AS (
  SELECT id FROM preferred$new$),
    ('gridex_utilts_binding.area_owner_ids_v1',1,$old$o.id=p.ops_grid_owner_id AND o.is_active$old$,$new$o.id=p.ops_grid_owner_id AND o.environment=p_environment AND o.is_active$new$),
    ('gridex_utilts_binding.area_owner_ids_v1',1,$old$ WHERE platform.whole)$old$,$new$ WHERE platform.whole AND (p.ops_grid_owner_id IS NULL OR o.id IS NOT NULL))$new$),
    ('gridex_utilts_binding.area_owner_ids_v1',1,$old$ SELECT coalesce(array_agg(DISTINCT btrim(id)) FILTER(WHERE nullif(btrim(id),'') IS NOT NULL),'{}') FROM owners$old$,$new$ SELECT CASE WHEN EXISTS (SELECT FROM preferred GROUP BY owner_code HAVING count(*)>1)
  THEN '{}'::text[] ELSE coalesce(array_agg(DISTINCT btrim(id)) FILTER(WHERE nullif(btrim(id),'') IS NOT NULL),'{}') END FROM owners$new$),
    ('gridex_utilts_binding.dgi_e73_binding_v1',1,$old$x.company_id=q.company_id AND x.id=q.grid_owner_id$old$,$new$(x.company_id=q.company_id OR x.company_id IS NULL) AND x.id=q.grid_owner_id$new$),
    ('gridex_utilts_binding.lock_attribution_v1',1,$old$g.id=(p_attribution->>'gridOwnerId')::uuid AND g.company_id=p_company$old$,$new$g.id=(p_attribution->>'gridOwnerId')::uuid AND (g.company_id=p_company OR g.company_id IS NULL)$new$),
    ('public.customer_protected_identities_company_check_v1',1,$old$g.id = NEW.grid_owner_id AND g.company_id = NEW.company_id$old$,$new$g.id = NEW.grid_owner_id AND (g.company_id = NEW.company_id OR g.company_id IS NULL) FOR SHARE OF g$new$),
    ('public.gridex_approve_bilateral_prodat_agreement_v1',1,$old$  IF NOT EXISTS(SELECT FROM public.grid_owners o WHERE o.company_id=p_company_id AND o.environment=agreement.environment AND o.is_active
      AND o.platform_market_actor_id=agreement.counterparty_actor_id
      AND gridex_e66_intake.av10_counterparty_v1(o.ediel_id)=agreement.counterparty_actor_id)$old$,$new$  IF (SELECT count(*) FILTER (WHERE candidate.company_id IS NOT NULL)=1
       OR (count(*) FILTER (WHERE candidate.company_id IS NOT NULL)=0 AND count(*)=1)
      FROM (SELECT o.company_id FROM public.grid_owners o WHERE (o.company_id=p_company_id OR o.company_id IS NULL)
        AND o.environment=agreement.environment AND o.is_active AND o.platform_market_actor_id=agreement.counterparty_actor_id
        AND gridex_e66_intake.av10_counterparty_v1(o.ediel_id)=agreement.counterparty_actor_id FOR SHARE) candidate) IS NOT TRUE$new$),
    ('public.gridex_bind_protected_identity_v1',1,$old$g.id = m.grid_owner_id AND g.company_id = m.company_id$old$,$new$g.id = m.grid_owner_id AND (g.company_id = m.company_id OR g.company_id IS NULL)$new$),
    ('public.gridex_bind_protected_identity_v1',1,$old$m.customer_id = ANY (v_cards) FOR SHARE OF m;$old$,$new$m.customer_id = ANY (v_cards) FOR SHARE OF m,g;$new$),
    ('public.gridex_register_bilateral_prodat_agreement_v1',1,$old$AND company_id=p_company_id AND environment=p_environment$old$,$new$AND (company_id=p_company_id OR company_id IS NULL) AND environment=p_environment$new$),
    ('public.gridex_register_e66_av10_terms_v1',1,$old$id=mp.grid_owner_id AND company_id=p_company_id$old$,$new$id=mp.grid_owner_id AND (company_id=p_company_id OR company_id IS NULL)$new$),
    ('public.gridex_read_protected_identities_v1',1,$old$g.id = m.grid_owner_id AND g.company_id = m.company_id$old$,$new$g.id = m.grid_owner_id AND (g.company_id = m.company_id OR g.company_id IS NULL)$new$),
    ('public.gridex_list_bilateral_prodat_agreements_v1',1,$old$      'gridCompany',(SELECT min(o.name) FROM public.grid_owners o WHERE o.company_id=a.company_id AND o.environment=a.environment AND o.platform_market_actor_id=a.counterparty_actor_id),$old$,$new$      'gridCompany',(SELECT CASE WHEN count(*)=1 THEN min(chosen.name) END FROM (
        SELECT o.name FROM public.grid_owners o WHERE (o.company_id=a.company_id OR o.company_id IS NULL)
        AND o.environment=a.environment AND o.platform_market_actor_id=a.counterparty_actor_id
        ORDER BY o.company_id IS NULL FETCH FIRST 1 ROW WITH TIES) chosen),$new$),
    ('public.gridex_rebuild_company_analytics_month',1,$old$  with owners as (select g.id from public.grid_owners g where g.company_id = p_company_id),$old$,$new$  with owners as (select g.id,g.company_id from public.grid_owners g where (g.company_id = p_company_id or g.company_id is null)),$new$),
    ('public.gridex_rebuild_company_analytics_month',1,$old$left join missing missing_counts on missing_counts.grid_owner_id = o.id$old$,$new$left join missing missing_counts on missing_counts.grid_owner_id = o.id
    where o.company_id is not null or coalesce(p.grid_owner_id,s.grid_owner_id,r.grid_owner_id,f.grid_owner_id,missing_counts.grid_owner_id) is not null$new$),
    ('public.gridex_assert_verified_site_owner_for_manual_outbox',1,$old$left join public.grid_owners g on g.id = r.grid_owner_id$old$,$new$left join public.grid_owners g on g.id = r.grid_owner_id AND (g.company_id = r.company_id OR g.company_id IS NULL)$new$),
    ('public.gridex_energy_sharing_own_points_v1',2,$old$LEFT JOIN public.grid_owners g ON g.id = m.grid_owner_id$old$,$new$LEFT JOIN public.grid_owners g ON g.id = m.grid_owner_id AND (g.company_id = m.company_id OR g.company_id IS NULL)$new$),
    ('public.gridex_metering_period_scope_v1',1,$old$LEFT JOIN public.grid_owners g ON g.id = p.grid_owner_id$old$,$new$LEFT JOIN public.grid_owners g ON g.id = p.grid_owner_id AND (g.company_id = p.company_id OR g.company_id IS NULL)$new$),
    ('public.gridex_producer_mandate_basis_v1',1,$old$LEFT JOIN public.grid_owners g ON g.id = p.grid_owner_id$old$,$new$LEFT JOIN public.grid_owners g ON g.id = p.grid_owner_id AND (g.company_id = p.company_id OR g.company_id IS NULL)$new$),
    ('public.gridex_sharing_start_basis_v1',1,$old$LEFT JOIN public.grid_owners g ON g.id = p.grid_owner_id$old$,$new$LEFT JOIN public.grid_owners g ON g.id = p.grid_owner_id AND (g.company_id = p.company_id OR g.company_id IS NULL)$new$),
    ('public.gridex_last_resort_source_json_v1',1,$old$SELECT g.name FROM public.grid_owners g WHERE g.id = p_source.grid_owner_id$old$,$new$SELECT g.name FROM public.grid_owners g WHERE g.id = p_source.grid_owner_id AND (g.company_id = p_source.company_id OR g.company_id IS NULL)$new$),
    ('public.gridex_list_customer_operation_events',1,$old$    on grid_owner.id = coalesce(meter.grid_owner_id, site.grid_owner_id)$old$,$new$    on grid_owner.id = coalesce(meter.grid_owner_id, site.grid_owner_id) and (grid_owner.company_id = event.company_id or grid_owner.company_id is null)$new$),
    ('gridex_received_sources.owner_rows_match',1,$old$ WHEN 'gridOwner' THEN relation_name:='grid_owners'; columns_text:='id,name,ediel_id,is_active,lifecycle_status,default_prodat_subaddress,default_utilts_subaddress,communication_email,email,environment'; predicate_text:='id=$4';$old$,$new$ WHEN 'gridOwner' THEN relation_name:='grid_owners'; columns_text:='id,name,ediel_id,is_active,lifecycle_status,default_prodat_subaddress,default_utilts_subaddress,communication_email,email,environment'; predicate_text:='id=$4 AND (company_id=$2 OR company_id IS NULL) AND environment=$3';$new$)
  LOOP
    SELECT p.oid,p.prosrc,pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc'-'proargdefaults'||jsonb_build_object('defaults',pg_get_expr(p.proargdefaults,0))
      INTO STRICT target,body,definition,metadata
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname||'.'||p.proname=entry AND p.prokind='f';
    IF cardinality(string_to_array(body,previous)) IS DISTINCT FROM copies+1 THEN
      RAISE EXCEPTION 'grid_owner_unexpected_predecessor: %',entry USING ERRCODE='55000';
    END IF;
    EXECUTE replace(definition,previous,replacement);
    IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=target AND p.prosrc=replace(body,previous,replacement)
      AND (to_jsonb(p)-'prosrc'-'proargdefaults'||jsonb_build_object('defaults',pg_get_expr(p.proargdefaults,0)))=metadata) THEN
      RAISE EXCEPTION 'grid_owner_unexpected_result: %',entry USING ERRCODE='55000';
    END IF;
  END LOOP;
END $shared$;
COMMIT;
