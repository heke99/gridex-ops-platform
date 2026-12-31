exec(open('build.py').read())
seed="""
DO $secondpoint$
DECLARE
 co uuid:='10610000-0000-4000-8000-000000000001';u uuid:='10610000-0000-4000-8000-000000000002';
 s uuid:='10820000-0000-4000-8000-000000000004';p uuid:='10820000-0000-4000-8000-000000000005';
 ow uuid:='10670000-0000-4000-8000-000000000001';facility text:='000000000000001082';
BEGIN
 IF NOT EXISTS(select from public.companies where id=co and outbound_frozen and operating_environment='test' and not live_ediel_enabled and not ediel_production_enabled)
 OR EXISTS(select from gridex_first_z03.owner_bindings)
 THEN RAISE EXCEPTION 'fixture_not_isolated';END IF;
 INSERT INTO public.customer_sites(id,company_id,customer_id,site_name,facility_id,price_area_code,grid_area_code,grid_owner_ediel_id,is_test_data,protected_identity)
 VALUES(s,co,u,'Extra fiktiv provanläggning 1082',facility,'SE3','QXZ','99061',true,false);
 INSERT INTO public.metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,meter_point_id,
   ediel_metering_point_id,price_area,price_area_code,grid_area_code,grid_owner_ediel_id,status,is_test_data,grid_owner_id,grid_owner_name,product_direction)
 VALUES(p,co,u,s,s,facility,facility,facility,'SE3','SE3','QXZ','99061','active',false,ow,'Provnät 1067','consumption');
END $secondpoint$;
"""
b=f[f.rindex('DO $fixture$'):f.index("SELECT 'synthetic-only'")]
for n in '45':b=b.replace('10610000-0000-4000-8000-00000000000'+n,'10820000-0000-4000-8000-00000000000'+n)
b=b.replace('000000000000001061','000000000000001082')
b=b.replace(' receipt:=public.gridex_get_customer_contract_signature_receipt_v1(proof);',""" perform set_config('draft1081.prior',coalesce(encode(gridex_first_z03.version_basis_v1(co,'10610000-0000-4000-8000-000000000099',cu,ct),'hex'),''),true);
 receipt:=public.gridex_get_customer_contract_signature_receipt_v1(proof);""")
suffix="""
 if h is null or octet_length(h)<>32 then raise exception 'missing basis';end if;
 if encode(h,'hex') is distinct from current_setting('draft1081.prior') then raise exception 'changed basis';end if;
 if sig is null or octet_length(sig)<>32 then raise exception 'missing signature';end if;
 if gridex_first_z03.version_signature_v1(co,b,u,k,sha256('wrong')) is not null or
    gridex_first_z03.version_signature_v1(co,b,co,k,h) is not null or gridex_first_z03.version_signature_v1(u,b,u,k,h) is not null then
  raise exception 'unexpected wrong person';end if;
 raise notice 'PASS stable version before and after signing, signed proof, other customer and tenant denied, no owner binding or release';
end $check$;
"""
q=init+f[f.index('DO $enrich1067$'):f.rindex('DO $fixture$')]+seed+b+check.split(' if h is not null')[0]+suffix+final
P('positive.sql').write_text(q)
