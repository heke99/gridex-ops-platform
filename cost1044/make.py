from pathlib import Path
import hashlib,re
if not __debug__: raise RuntimeError('use checks')
dest=Path(__file__).resolve().parent
src=dest.parent/'batch1041'
digest=lambda s:hashlib.sha256(s.encode('utf8')).hexdigest()
def pinned(path,want):
    data=path.read_bytes().decode('utf8')
    assert digest(data)==want,path
    return data
def write(name,data):
    p=dest/name
    assert not p.is_symlink() and (not p.exists() or p.stat().st_nlink==1 and p.read_bytes()==data.encode()),name
    if not p.exists(): p.write_bytes(data.encode('utf8'))
def patch(data,before,after,times=1):
    assert data.count(before)==times,(before,data.count(before))
    return data.replace(before,after)
orig=pinned(src/'supabase/migrations/20270120679276_registry_review_owner_history.sql','bb7fe65ab351d7edb372a7b52a483d7293224b10132f64210a1d82ff06035865')
defs=pinned(src/'defs.tsv','9b5043d3caebd472ec21e8eb696142613ae2c4f05f660079e48aa82222c8614c')
sqltest=pinned(src/'scripts/sql/ediel-registry-owner-baseline.sql','42c7e1ed4aa664f47ae9c66e30b244686776fdf2daf59b02dc4225b94936972c')
tstest=pinned(src/'scripts/ediel-registry-owner-baseline-native.test.ts','56f4231c043f9e553ad6319a3ce3cea56157ff7006f8ede71630371cf6284022')
schema=pinned(Path('/tmp/gridex-maintenance870/supabase/schema.sql'),'e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88')
def body(src,name):
    matches=re.findall(r'(?mi)^CREATE (?:OR REPLACE )?FUNCTION gridex_registry_import\.'+name+r'\([^;]{1,1500}?\bAS (\$[a-z_0-9]*\$)([\s\S]*?)\1;',src)
    assert len(matches)==1,(name,len(matches))
    return matches[0][1]
# Each parenthesised scalar subquery depends solely on an immutable value of
# this statement. The PL/pgSQL inputs never refer to any outer SQL relation.
def once(text,pairs):
    old=text
    for expr,tail,n in pairs:
        assert 'SELECT '+expr not in old
        text=patch(text,expr+tail,'(SELECT '+expr+')'+tail,n)
    for expr,tail,n in reversed(pairs):
        text=text.replace('(SELECT '+expr+')'+tail,expr+tail)
    assert text==old
    for expr,tail,n in pairs:text=patch(text,expr+tail,'(SELECT '+expr+')'+tail,n)
    assert text.count('RAISE EXCEPTION')==old.count('RAISE EXCEPTION')
    return text
cname='commit_registry_write_v1'
c0=body(orig,cname)
c1=once(c0,[
    ("before_owners->'owners'",'->o.key',1),
    ("starting_state->'actors'","->(e->>'id')",1),
    ("changes->'owners'",'->r.party_id',2),
    ("changes->'owners'",' ? i.identifier_value',1)])
small=patch(patch(orig,c0,c1),digest(c0),digest(c1))
smalldefs=patch(defs,digest(c0),digest(c1))
def save(name,sql,tab,total):
    expected=dict(x.split('\t') for x in tab.splitlines())
    assert len(expected)==total
    for n,h in expected.items():assert digest(body(sql,n))==h,n
    write(name+'.sql',sql)
    write(name+'.tsv',tab)
    write(name+'.args','cost1044/'+name+'.sql@'+digest(sql)+' identity1006/declared.sql@10f47ad273c4386a4ea7fca87ee8a42504e74e70f2a421120a61cca1905d74fe\n')
    print(name,digest(sql),total,'prosrc matched')
save('small',small,smalldefs,17)
# Second variant also changes two immutable, private helpers. Do it AFTER the
# existing guards on legacy helper digests in the exact same transaction.
deps=[
('electricity_effects_v1','jsonb,jsonb','8284df36d3e5246f0c778d95d6d078c8d75cbc060d9831498449cc2ad2f50640',
 [("p_after->'actors'",' ? k',1)]),
('owner_effects_v1','jsonb,jsonb,jsonb','d0891610508adc8c6b5eb123933e297a902cdb9aa9ed86b5eae1e7cc2d0fd49d',
 [(f"p_{side}->'owners'","->(i->>'edielId')",1) for side in ['before','after']]+
 [(f"p_{side}->'rowHashes'",'->e.key',1) for side in ['before','after']])]
add=''
newdefs=smalldefs
for name,args,oldhash,pairs in deps:
    qualified='gridex_registry_import.'+name
    old=body(schema,name)
    assert digest(old)==oldhash and oldhash in orig
    new=once(old,pairs)
    pos=schema.index('CREATE FUNCTION '+qualified+'(')
    proto=schema[pos:schema.index('$_$;',pos)+4]
    assert '\r' not in proto
    replacement=patch(patch(proto,'CREATE FUNCTION ','CREATE OR REPLACE FUNCTION '),old,new)
    # SECURITY INVOKER, IMMUTABLE and search_path are from the canonical PG dump.
    add+=f"""
DO $maps$
DECLARE
 target constant regprocedure:='{qualified}({args})'::regprocedure;
 pre pg_proc%ROWTYPE; post pg_proc%ROWTYPE;
BEGIN
 SELECT * INTO STRICT pre FROM pg_proc WHERE oid=target;
 IF (encode(sha256(convert_to(pre.prosrc,'UTF8')),'hex')='{oldhash}'
     AND pre.provolatile='i' AND NOT pre.prosecdef AND NOT pre.proisstrict AND NOT pre.proretset
     AND pre.prorettype='jsonb'::regtype AND pre.prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql')
     AND pre.proconfig=ARRAY['search_path=pg_catalog']::text[]
     AND NOT has_function_privilege('anon',target,'execute')
     AND NOT has_function_privilege('authenticated',target,'execute')
     AND NOT has_function_privilege('service_role',target,'execute')
     AND NOT EXISTS(SELECT FROM aclexplode(coalesce(pre.proacl,acldefault('f',pre.proowner))) a
        WHERE a.grantee<>pre.proowner))
 IS NOT TRUE THEN RAISE EXCEPTION 'registry_effects_version_required {name}'; END IF;
 EXECUTE $replacement$
{replacement}
$replacement$;
 SELECT * INTO STRICT post FROM pg_proc WHERE oid=target;
 IF (encode(sha256(convert_to(post.prosrc,'UTF8')),'hex')='{digest(new)}'
     AND (to_jsonb(post)-'prosrc') IS NOT DISTINCT FROM (to_jsonb(pre)-'prosrc'))
 IS NOT TRUE THEN RAISE EXCEPTION 'registry_effects_patch_changed {name}'; END IF;
END $maps$;
"""
    newdefs+=name+'\t'+digest(new)+'\n'
    print(name,oldhash,'=>',digest(new))
newdefs=''.join(sorted(newdefs.splitlines(keepends=True)))
full=patch(small,'END $guard$;\n\nDO $only$', 'END $guard$;\n'+add+'\nDO $only$')
full=patch(full,"'commit_registry_write_v1','require_write_binding_v1')","'commit_registry_write_v1','require_write_binding_v1',\n     'electricity_effects_v1','owner_effects_v1')")
save('full',full,newdefs,19)
test=patch(sqltest,"    'commit_registry_write_v1(uuid,uuid,jsonb,jsonb,text)'","    'commit_registry_write_v1(uuid,uuid,jsonb,jsonb,text)',\n    'electricity_effects_v1(jsonb,jsonb)',\n    'owner_effects_v1(jsonb,jsonb,jsonb)'")
test=patch(patch(test,'<>17','<>19',2),"'privateFunctions',17","'privateFunctions',19")
write('ediel-registry-owner-baseline.sql',test)
write('ediel-registry-owner-baseline-native.test.ts',patch(tstest,'privateFunctions: 17','privateFunctions: 19'))
