from pathlib import Path
from hashlib import sha256
assert __debug__
base=Path(__file__).parent.resolve()
q=Path('scripts/sql/ediel-registry-owner-baseline.sql')
v=Path('scripts/ediel-registry-owner-baseline-native.test.ts')
def original(name,expected):
    data=(base.parent/'receipt1033'/name).read_bytes()
    assert sha256(data).hexdigest()==expected
    return data.decode()
def replace(s,before,after):
    assert s.count(before)==1
    return s.replace(before,after)
src=original(q,'3c4c6c0e1fea4a87231eeabe05568ab243d0fee9fc475279b53dff388486d9b9')
ts=original(v,'592dd073f37fd087e7f4d0f450d3281dabe1223a14b1c228a6dac4141cd72506')
sql=replace(src,"    'batch_current_el_actor_source_v1(uuid,jsonb)',","""    'batch_current_el_actor_source_v1(uuid,jsonb)',
    'batch_plan_route_tuple_v1(public.platform_actor_routes)',
    'batch_plan_verified_grid_owner_group_v1(public.grid_owners)',
    'batch_plan_verified_grid_owner_family_v1(public.actor_readiness_status,uuid,text)',""")
sql=replace(sql,"  FOREACH sig IN ARRAY private_signatures LOOP","""  IF (SELECT count(DISTINCT value) FROM unnest(private_signatures) AS s(value))<>16
    OR cardinality(private_signatures)<>16
  THEN RAISE EXCEPTION 'registry_private_signatures_incomplete'; END IF;
  FOREACH sig IN ARRAY private_signatures LOOP""")
sql=replace(sql,"    THEN RAISE EXCEPTION 'registry_private_callable %',sig; END IF;","""    THEN RAISE EXCEPTION 'registry_private_callable %',sig; END IF;
    IF left(f.proname::text,11)='batch_plan_' AND (
         f.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
         OR f.proisstrict OR f.proretset
         OR f.provolatile::text IS DISTINCT FROM
             (CASE WHEN f.proname='batch_plan_route_tuple_v1' THEN 'i' ELSE 's' END)
         OR f.prorettype IS DISTINCT FROM
             (CASE WHEN f.proname='batch_plan_route_tuple_v1' THEN 'jsonb'::regtype::oid ELSE 'boolean'::regtype::oid END))
    THEN RAISE EXCEPTION 'registry_plan_contract_changed %',sig; END IF;""")
sql=replace(sql,"'privateFunctions',13","'privateFunctions',16")
ts=replace(ts,'privateFunctions: 13','privateFunctions: 16')
assert sql.split('DO $identity$')[1].split('END $identity$;')[0]==src.split('DO $identity$')[1].split('END $identity$;')[0]
assert len('batch_plan_')==11
for path,text in [(q,sql),(v,ts)]:
    (base/path).write_bytes(text.encode())
    print(path,sha256(text.encode()).hexdigest())
