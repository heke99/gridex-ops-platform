from pathlib import Path as P
s=P('signedv2.sql').read_text()
cases=[
('terms',"update public.customer_contracts set terms_version='terms-8' where id=k"),
('contract',"update public.customer_contracts set contract_version='v2' where id=k"),
('owner',"update public.customer_sites set grid_owner_ediel_id='99062' where id=r.customer_site_id"),
('area',"update public.customer_sites set grid_area_code='QXY' where id=r.customer_site_id"),
('request',"update public.customer_contract_signature_requests set metadata=metadata-'accepted_switch_basis' where customer_contract_id=k"),
('protection',"update public.customer_sites set protected_identity=true where id=r.customer_site_id"),
('expiry',"update public.customer_contracts set ends_at=starts_at+31 where id=k"),
('price',"update public.customer_contracts set price_plan_version_id=null where id=k"),
('revoke',"update public.customer_contract_signature_requests set revoked_at=now() where customer_contract_id=k"),
('test',"update public.metering_points set is_test_data=true where id=r.metering_point_id"),
('direction',"update public.metering_points set product_direction='production' where id=r.metering_point_id"),
('network',"update public.grid_owners set is_active=false where ediel_id='99061'"),
]
tests=''
for name,stmt in cases:
 tests+=f"""
 begin
  {stmt};
  if not found then raise notice 'NO TARGET {name}';else
   if gridex_first_z03.version_signature_v1(co,b,u,k,h) is not null then
    raise notice 'FAILED {name}';
   else raise notice 'STOP {name}';end if;
  end if;
  raise sqlstate 'GX101';
 exception when sqlstate 'GX101' then null;
 when others then raise notice 'CHECK {name} % %',sqlstate,left(sqlerrm,80);
 end;
 if gridex_first_z03.version_signature_v1(co,b,u,k,h) is distinct from sig then raise exception 'unexpected change in {name}';end if;
"""
P('change.sql').write_text(s.replace(" raise notice 'PASS stable",tests+" raise notice 'PASS stable"))
