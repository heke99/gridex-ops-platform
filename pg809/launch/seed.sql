INSERT INTO auth.users(id) VALUES('@ACTOR@');
INSERT INTO public.user_profiles(id) VALUES('@ACTOR@');
INSERT INTO public.admin_users(user_id,role) VALUES('@ACTOR@','super_admin');

-- 176 owners, 47 non-owners. 70101, 70102, 70103, 70104 match pass.cjs.
CREATE TABLE public.offline_seed AS
SELECT n,gen_random_uuid() actor_id,
 CASE n WHEN 1 THEN '70101' WHEN 2 THEN '70103' WHEN 3 THEN '70104'
        WHEN 177 THEN '70102' ELSE (72000+n)::text END eid
 FROM generate_series(1,223) n;
INSERT INTO public.platform_market_actors(id,name,legal_name,match_status,status,source,visible_to_tenants)
 SELECT actor_id,'Sjö Elnät '||eid,'Sjö Elnät '||eid,'verified','active','xml_import',true
 FROM public.offline_seed;
INSERT INTO public.platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified)
 SELECT actor_id,'EdielId',eid,true FROM public.offline_seed;
INSERT INTO public.platform_actor_roles(actor_id,actor_role)
 SELECT actor_id,'grid_owner' FROM public.offline_seed WHERE n<=176
 UNION ALL SELECT actor_id,'electricity_supplier' FROM public.offline_seed WHERE n IN(3,6,9,174,176) OR n BETWEEN 177 AND 221
 UNION ALL SELECT actor_id,'balance_responsible' FROM public.offline_seed WHERE n>=222;
INSERT INTO public.platform_actor_routes(actor_id,message_family,environment,communication_type,communication_address,
 party_id,interchange_party_id,is_verified,status,auto_send_allowed,registry_market)
 SELECT actor_id,f,'production','SMTP','old'||eid||'@example.invalid',eid,eid,true,'active',
    f='UTILTS' OR n<=172 OR n>=177,NULL
 FROM public.offline_seed CROSS JOIN (VALUES('PRODAT'),('UTILTS')) v(f)
 WHERE (f='PRODAT' AND n<>176) OR (f='UTILTS' AND (n BETWEEN 2 AND 174 OR n=176));
CREATE TABLE public.offline_routes AS SELECT x.*,s.n FROM public.platform_actor_routes x JOIN public.offline_seed s USING(actor_id);
CREATE TABLE public.offline_args(actor uuid,preview uuid,plan jsonb,records jsonb,shown jsonb,approved jsonb,result jsonb);
GRANT INSERT,SELECT,UPDATE ON public.offline_args TO service_role;
DO $$ DECLARE holds jsonb; BEGIN
 holds:=gridex_registry_import.legacy_auto_holds_v1();
 IF jsonb_array_length(holds)<>349
   OR (SELECT count(*) FROM public.offline_routes WHERE auto_send_allowed)<>393
   OR (SELECT count(*) FROM public.offline_routes WHERE n>=177)<>47
   OR (SELECT count(*) FROM public.offline_routes WHERE n<=176 AND message_family='PRODAT' AND auto_send_allowed)<>172
   OR (SELECT count(*) FROM public.offline_routes WHERE n<=176 AND message_family='PRODAT' AND NOT auto_send_allowed)<>3
   OR (SELECT count(*) FROM public.offline_routes WHERE n<=176 AND message_family='UTILTS' AND auto_send_allowed)<>174
 THEN RAISE EXCEPTION 'fixture_shape_mismatch'; END IF;
 RAISE NOTICE 'PASS synthetic old routes 172 PRODAT auto, 3 PRODAT active only, 174 UTILTS auto, 47 non-owner rows';
END $$;
