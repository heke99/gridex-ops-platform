from pathlib import Path
import json,re,hashlib
assert __debug__
basedir=Path(__file__).parent.resolve()
repo=Path('/tmp/gridex-maintenance870/supabase')
digest=lambda val:hashlib.sha256(val.encode('utf8')).hexdigest()
original=next((repo/'migrations').glob('*79248*')).read_bytes().decode().split('$$')[1]
dump=(repo/'schema.sql').read_bytes().decode()
assert digest(dump)=='e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88'
assert original==dump.split('CREATE FUNCTION gridex_registry_import.require_write_binding_v1(')[1].split('$_$')[1]
assert digest(original)=='9c2bd2c8a07f8d19589d2faaca8af42aad76f35cb261223fd124fef9b315456e'
patch=(basedir.parent/'joint1035/record.sql').read_bytes().decode()
assert digest(patch)=='164b03d26836df2ceb0abf943f874d9507d1f743220c03f0332e91bb2cd40e4d'
target=patch.split('$_$')[1]
assert digest(target)=='e7d3fb14be522b004d2fbcdc93b1baf4662688d185ce7ca171b53c3e5dde09c6'
assert original==re.sub(r' -- Decode each route.*?p_source:=p_source \|\| \'\'::bytea;\n','',target,flags=re.S).replace(' fragment text; candidate_routes jsonb;', ' fragment text;').replace("jsonb_array_elements(candidate_routes->eid)", "jsonb_array_elements(p_plan->'routes')")
print("byte comparison: only the declaration, new grouping/materialisation and the single lookup changed")
doc=lambda val:json.dumps(val,ensure_ascii=False,separators=(',',':'))
plan={"version":1,"entries":[],"routes":[]}
records=[]
role='grid_owner'
for idx,eid in enumerate(('97031','97032','97033')):
    owner=idx!=2
    actorRole=role if owner else 'electricity_supplier'
    plan['entries'].append(dict(edielId=eid,role=actorRole,status='candidate',reasons=[]))
    routes=[]
    if owner:
        for family in ('PRODAT','UTILTS'):
            if idx==1 and family=='UTILTS':
                plan['routes'].append(dict(edielId=eid,family=family,status='held',reason='missing_route',routeSha256=None))
                continue
            sub='EX1' if family=='PRODAT' and idx==0 else None
            email='same@fiction.invalid'
            marker=f'<Route>{family}</Route>'
            route=dict(messageFamily=family,market='EL',environment='production',communicationType='SMTP',
                 communicationAddress=email,subaddress=sub,partyId=eid,interchangePartyId=eid,
                 status='active',isVerified=True,metadata=dict(source='xml_import',sourceFragment=marker))
            expected=digest(doc(['gridex/registry-route/v1',eid,'EL','production',family,'SMTP',email,sub,eid,None,None,eid,None,None,None,None]))
            plan['routes'].append(dict(edielId=eid,family=family,status='candidate',reason=None,routeSha256=expected))
            routes.append(route)
    fragment=f'<Company id="{eid}"><Name>Fiktiv Ö {idx}</Name>'+''.join(r['metadata']['sourceFragment'] for r in routes)+'</Company>'
    records.append(dict(edielId=eid,market='EL',countryCode='SE',name=f'Fiktiv Ö {idx}',roles=[actorRole],routes=routes,certificates=[],raw={'sourceFragment':fragment}))
source='<CompanyListMessage>'+''.join(r['raw']['sourceFragment'] for r in records)+'</CompanyListMessage>'
def setval(field,val,base='rr'):
    return "jsonb_set("+base+",'{"+field+"}','"+doc(val)+"'::jsonb)"
cases=[]
def case(label,reason='ok',r='rr',pl='pp',src='bb',kind='hash'):
    assert re.fullmatch('[a-z0-9_]+',label) and not any(t[0]==label for t in cases)
    # All record operations are rooted in rr. All plan operations are rooted in pp.
    for expr,root,expected,other in [(r,records,'rr','pp'),(pl,plan,'pp','rr')]:
        assert not re.search(r'\b'+other+r'\b',expr), (label,expr)
        assert expected in expr or expr in ("'[]'::jsonb","NULL::jsonb"), (label,expr)
        for path in re.findall(r"'\{([a-zA-Z0-9_,]+)\}'",expr):
            obj=root
            for i,key in enumerate(path.split(',')):
                if isinstance(obj,list):
                    assert key.isdigit() and int(key)<len(obj), (label,path,key)
                    obj=obj[int(key)]
                else:
                    assert isinstance(obj,dict) and not key.isdigit(),(label,path,key)
                    if key=='importRoleScope' and 'includedRoles' in expr: obj=scope
                    elif key in obj: obj=obj[key]
                    else: assert i==len(path.split(','))-1 and expr.startswith('jsonb_set('),(label,path,key)
    cases.append((label,reason,r,pl,src,kind))
case('exact')
case('reordered_routes',pl="jsonb_set(pp,'{routes}',jsonb_build_array(pp#>'{routes,3}',pp#>'{routes,1}',pp#>'{routes,2}',pp#>'{routes,0}'))")
case('reordered_records',r="jsonb_build_array(rr->2,rr->1,rr->0)")
case('empty_source','record_binding_required',src="''::bytea")
case('null_source','record_binding_required',src="NULL::bytea")
case('external_source',src="(SELECT payload FROM pg_temp.binding_source)")
case('wrong_source','record_invalid',src="convert_to('<Other/>','UTF8')")
case('absent_hash','record_binding_required',kind='null')
case('wrong_hash','record_binding_required',kind='wrong')
case('missing_records','record_binding_required',r='NULL::jsonb')
case('empty_set','record_scope_invalid',r="'[]'::jsonb")
case('duplicate_party','record_scope_invalid',r='rr||jsonb_build_array(rr->0)')
case('remove_supplier','record_scope_changed',r='rr-2')
case('missing_role','record_scope_changed',r=setval('2,roles',['grid_owner']))
case('duplicate_role','record_scope_changed',r=setval('0,roles',[role,role]))
case('remove_family','record_scope_changed',r="rr#-'{0,routes,1}'")
case('duplicate_family','record_scope_changed',r=setval('0,routes',records[0]['routes']+[records[0]['routes'][0]]))
case('held_route','record_route_changed',r=setval('1,routes,0,messageFamily','UTILTS'))
case('swapped_route_digests','record_route_changed',pl=setval('routes,0,routeSha256',plan['routes'][2]['routeSha256'],setval('routes,2,routeSha256',plan['routes'][0]['routeSha256'],'pp')))
case('duplicate_plan','publication_duplicate',pl="jsonb_set(pp,'{routes}',(pp->'routes')||jsonb_build_array(pp#>'{routes,0}'))")
case('missing_plan_family','publication_route_scope_invalid',pl="pp#-'{routes,3}'")
case('plan_unknown_party','publication_route_scope_invalid',pl=setval('routes,1,edielId','97039','pp'))
case('plan_numeric_id','publication_route_invalid',pl=setval('routes,1,edielId',97031,'pp'))
case('id_type','record_invalid',r=setval('0,edielId',97031))
case('cert_injection','record_invalid',r=setval('0,certificates',[{}]))
case('gas','record_invalid',r=setval('0,market','GAS'))
case('bad_raw','record_invalid',r=setval('0,raw,anotherKey',True))
case('disallowed_id','publication_entry_invalid',pl=setval('entries,0,edielId','91999','pp'))
scope={'includedRoles':['grid_owner','electricity_supplier','balance_responsible'],'skippedRoles':['edi_operator']}
scoped=setval('0,raw,importRoleScope',scope,setval('0,raw,originalRoles',['Netowner','ESP']))
case('scoped',r=scoped)
case('skipped_role','record_role_scope_invalid',r=setval('0,raw,importRoleScope,skippedRoles',['grid_owner'],scoped))
for field,val in [('status','held'),('isVerified',False),('partyId','97032'),('interchangePartyId','97032'),('communicationType','HTTP'),('environment','test'),('autoSendAllowed',True),('metadata,source','manual'),('metadata,representation_requires_mandate',True),('metadata,sourceFragment','<Route>Other</Route>')]:
    case(field.lower().replace(',','_'),'record_route_invalid',r=setval('0,routes,0,'+field,val))
for field,val in [('communicationAddress','other@fiction.invalid'),('ediCharset','changed'),('ediSyntax','4'),('applicationReference','OTHER'),('subaddress',None),('partyIdQualifier','1'),('partyIdResponsible','2'),('interchangeIdQualifier','3')]:
    case(field.lower(),'record_route_changed',r=setval('0,routes,0,'+field,val))
values=',\n '.join("('%s','%s',%s,%s,%s,'%s')"%(label,'ok' if reason=='ok' else 'ediel_registry_'+reason,r,pl,src,kind) for label,reason,r,pl,src,kind in cases)
s="""-- One isolated application of the new function must already be installed.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL statement_timeout='8000ms';
SET LOCAL check_function_bodies=on;
DO $guard$
DECLARE f pg_proc%rowtype;
BEGIN
 IF current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL
    OR current_setting('server_version_num')::integer/10000<>17
    OR current_setting('data_directory') !~ '^/dev/shm/c1007-[a-zA-Z0-9_-]+/data$'
    OR current_database() NOT IN ('postgres','case_positive','case_negative')
    OR current_setting('statement_timeout')<>'8s'
 THEN RAISE EXCEPTION 'isolated_registry_only'; END IF;
 SELECT * INTO STRICT f FROM pg_proc WHERE oid='gridex_registry_import.require_write_binding_v1(bytea,jsonb,jsonb,text)'::regprocedure;
 IF f.prosecdef OR f.proisstrict OR f.proretset OR f.provolatile<>'v' OR f.prorettype<>'void'::regtype
   OR f.prolang<>(SELECT oid FROM pg_language WHERE lanname='plpgsql')
   OR f.proargnames IS DISTINCT FROM ARRAY['p_source','p_plan','p_records','p_expected_sha256']::text[]
   OR f.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
   OR encode(sha256(convert_to(f.prosrc,'UTF8')),'hex')<>'@new@'
   OR EXISTS(SELECT FROM aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) e WHERE e.grantee<>f.proowner)
   OR has_function_privilege('anon',f.oid,'execute') OR has_function_privilege('authenticated',f.oid,'execute')
   OR has_function_privilege('service_role',f.oid,'execute')
 THEN RAISE EXCEPTION 'optimized_binding_contract_changed'; END IF;
END $guard$;
CREATE TEMP TABLE binding_source (payload bytea) ON COMMIT DROP;
ALTER TABLE pg_temp.binding_source ALTER COLUMN payload SET STORAGE EXTERNAL;
INSERT INTO pg_temp.binding_source VALUES (convert_to(repeat('x',131072)||$xml$@source@$xml$,'UTF8'));
CREATE FUNCTION pg_temp.original_79248(p_source bytea,p_plan jsonb,p_records jsonb,p_expected_sha256 text)
 RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $original$@body@$original$;
REVOKE ALL ON FUNCTION pg_temp.original_79248(bytea,jsonb,jsonb,text) FROM PUBLIC,anon,authenticated,service_role;
DO $test$
DECLARE
 pp jsonb:=$plan$@plan@$plan$;
 rr jsonb:=$records$@records@$records$;
 bb bytea:=convert_to($xml$@source@$xml$,'UTF8');
 item record; h text; prior text; actual text; accepted integer:=0; n integer:=0;
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
     WHERE oid='pg_temp.original_79248(bytea,jsonb,jsonb,text)'::regprocedure) IS DISTINCT FROM '@old@'
 THEN RAISE EXCEPTION 'original_binding_changed'; END IF;
 FOR item IN SELECT * FROM (VALUES
 @cases@
 ) AS fixture(label,want,payload,plan,bytes,hash_kind)
 LOOP
   h:=CASE item.hash_kind WHEN 'null' THEN NULL WHEN 'wrong' THEN repeat('0',64)
      ELSE encode(sha256(convert_to(item.payload::text,'UTF8')),'hex') END;
   prior:='ok'; actual:='ok';
   BEGIN
     PERFORM pg_temp.original_79248(item.bytes,item.plan,item.payload,h);
   EXCEPTION WHEN SQLSTATE 'P0001' THEN prior:=SQLERRM; END;
   BEGIN
     PERFORM gridex_registry_import.require_write_binding_v1(item.bytes,item.plan,item.payload,h);
   EXCEPTION WHEN SQLSTATE 'P0001' THEN actual:=SQLERRM; END;
   IF prior IS DISTINCT FROM item.want OR actual IS DISTINCT FROM item.want
   THEN RAISE EXCEPTION 'binding_case % expected % original % proposed %',item.label,item.want,prior,actual; END IF;
   IF actual='ok' THEN accepted:=accepted+1; END IF;
   n:=n+1;
 END LOOP;
 IF n<>@n@ OR accepted<>@a@ THEN RAISE EXCEPTION 'binding_cases_incomplete'; END IF;
END $test$;
SELECT '@n@|@a@|@r@';
ROLLBACK;
"""
ok=sum(t[1]=='ok' for t in cases)
for mark,value in [('new',digest(target)),('old',digest(original)),('source',source),('body',original),('plan',doc(plan)),('records',doc(records)),('cases',values),('n',str(len(cases))),('a',str(ok)),('r',str(len(cases)-ok))]:
    assert '@'+mark+'@' in s
    s=s.replace('@'+mark+'@',value)
assert s.split('$original$')[1]==original and not re.search('@[a-z]+@',s)
(basedir/'compare.sql').write_bytes(s.encode())
print('original prosrc',digest(original))
print('target prosrc',digest(target))
print('source',len(source),'cases',len(cases),ok,'positive',len(cases)-ok,'denied')
print('compare.sql',len(s.encode()),digest(s))
