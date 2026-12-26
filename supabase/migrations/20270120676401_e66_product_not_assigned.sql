-- 25.12f. An E66 to an energy service company for a point that it has an
-- assignment for, but with a product that no assignment for the point covers, is
-- answered with E29. E50 stays for the period, and E10 for a point without an
-- assignment. The order is point, product, period.
BEGIN;
SET LOCAL lock_timeout='5s';

-- The grid owner has approved energy sharing for the point, whatever the product.
CREATE FUNCTION gridex_ediel_services.shared_point_v1(p_company uuid,p_environment text,p_sender text,p_receiver text,p_point text) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT public.gridex_ediel_smode_effective_v1(public.gridex_ediel_smode_now_v1()) AND EXISTS(
    SELECT FROM public.ediel_energy_sharing_s_relations x
    JOIN public.ediel_energy_sharing_s_requests r ON (r.company_id,r.id,r.environment)=(x.company_id,x.request_id,x.environment)
    WHERE (x.company_id,x.environment,x.metering_point_id)=(p_company,p_environment,p_point)
      AND (r.status,r.counterpart,r.principal)=('approved',p_sender,p_receiver))
$$;
REVOKE ALL ON FUNCTION gridex_ediel_services.shared_point_v1(uuid,text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;

ALTER TABLE gridex_e66_intake.registration_rejections
  DROP CONSTRAINT e66_rejection_reason_supported,
  ADD CONSTRAINT e66_rejection_reason_supported CHECK (rejection_reason IN (
    'UTILTS_E66_REGISTRATION_DATE_INVALID','UTILTS_TIMEZONE_INVALID',
    'UTILTS_E66_DELIVERY_END_AFTER_REGISTRATION','UTILTS_E66_UNKNOWN_METERING_POINT',
    'UTILTS_ISSUER_MESSAGE_REFERENCE_DUPLICATE','UTILTS_ISSUER_TRANSACTION_REFERENCE_DUPLICATE',
    'UTILTS_DGI_OBJECT_NOT_ASSIGNED','UTILTS_DGI_PRODUCT_NOT_ASSIGNED','UTILTS_DGI_PERIOD_NOT_ASSIGNED'));

DO $patch$
DECLARE
  item record;
  def text;
  body text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('gridex_ediel_services.periodic_reason_series_v1(uuid,text,uuid)','405800ae9430c7f06391dee468e15153',
     '
    RAISE EXCEPTION ''ediel_periodic_reason_object_not_assigned'' USING ERRCODE=''42501'';
   END IF;
',
     '
    IF gridex_ediel_services.shared_point_v1(c,env,sender,receiver,point) THEN
     RAISE EXCEPTION ''ediel_periodic_reason_object_product_not_assigned'' USING ERRCODE=''42501'';
    END IF;
    RAISE EXCEPTION ''ediel_periodic_reason_object_not_assigned'' USING ERRCODE=''42501'';
   END IF;
   -- A product that belongs to the point in any assignment or sharing is known. Then only the period can be wrong.
   IF sharing->>''state'' IS DISTINCT FROM ''outside'' AND NOT EXISTS(SELECT FROM public.ediel_service_assignments x WHERE x.company_id=c AND x.environment=env
    AND x.provider_actor_id::text=ctx->>''legalActorId'' AND x.actor_profile_id::text=ctx#>>''{facts,profile,id}''
    AND point=ANY(x.object_ids) AND product=ANY(x.product_ids)) THEN
    RAISE EXCEPTION ''ediel_periodic_reason_object_product_not_assigned'' USING ERRCODE=''42501'';
   END IF;
'),
    ('gridex_ediel_services.periodic_reason_series_v1(uuid,text,uuid)',NULL,
     'tell an object without any assignment (E10) and an object whose
   -- assignment does not cover the product, period or validity (E50) apart from',
     'tell an object without any assignment (E10), a product that is not in the
   -- assignment (E29) and a period or validity outside it (E50) apart from'),
    ('gridex_e66_intake.require_unassigned_series_v1(uuid,text,uuid,jsonb)','2ea63563b305809fb8064a1bf83c8540',
     '      WHEN ''ediel_periodic_reason_object_period_not_assigned''',
     '      WHEN ''ediel_periodic_reason_object_product_not_assigned'' THEN ''["UTILTS_DGI_PRODUCT_NOT_ASSIGNED"]''::jsonb
      WHEN ''ediel_periodic_reason_object_period_not_assigned'''),
    ('public.gridex_finish_e66_unassigned_rejection_v1(uuid,text,uuid,uuid,uuid,uuid)','7e4ace8cdfb5d784e6f4a2f281dfd21d',
     '''UTILTS_DGI_OBJECT_NOT_ASSIGNED'',''UTILTS_DGI_PERIOD_NOT_ASSIGNED''',
     '''UTILTS_DGI_OBJECT_NOT_ASSIGNED'',''UTILTS_DGI_PRODUCT_NOT_ASSIGNED'',''UTILTS_DGI_PERIOD_NOT_ASSIGNED'''),
    ('public.gridex_hold_e66_service_decision_v1(uuid,text,uuid,uuid,uuid,uuid)','23ccdd4aa97f9494f0a41c934a58681b',
     '''ediel_periodic_reason_object_not_assigned'',''ediel_periodic_reason_object_period_not_assigned''',
     '''ediel_periodic_reason_object_not_assigned'',''ediel_periodic_reason_object_product_not_assigned'',''ediel_periodic_reason_object_period_not_assigned'''),
    ('gridex_e66_intake.require_point_rejection_v1(uuid,uuid,jsonb,jsonb)','7f5befa2727ac0498e94710a52c9de0d',
     '''UTILTS_DGI_OBJECT_NOT_ASSIGNED'',''UTILTS_DGI_PERIOD_NOT_ASSIGNED''',
     '''UTILTS_DGI_OBJECT_NOT_ASSIGNED'',''UTILTS_DGI_PRODUCT_NOT_ASSIGNED'',''UTILTS_DGI_PERIOD_NOT_ASSIGNED''')
  ) AS patches(target,predecessor,anchor,replacement) LOOP
    SELECT pg_get_functiondef(p.oid),p.prosrc INTO STRICT def,body FROM pg_proc p WHERE p.oid=item.target::regprocedure;
    IF item.predecessor<>md5(body) THEN RAISE EXCEPTION 'e66_product_predecessor_changed: % %',item.target,md5(body); END IF;
    IF array_length(string_to_array(body,item.anchor),1)<>2 THEN RAISE EXCEPTION 'e66_product_anchor_changed: %',item.target; END IF;
    EXECUTE replace(def,body,replace(body,item.anchor,item.replacement));
  END LOOP;
END
$patch$;

SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
