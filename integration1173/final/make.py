from pathlib import Path as P
import hashlib,sys,os,shutil
area=P(__file__).parent
j=area.parent.parent
def source(p,h):
 s=(j/p).read_bytes()
 assert hashlib.sha256(s).hexdigest().startswith(h),p
 return s.decode()
def save(f,s):
 with (d/f).open('x') as out:out.write(s)
 print(f,hashlib.sha256(s.encode()).hexdigest())
d=P('../'+sys.argv[1])
assert d.name.startswith('case117') and not d.exists()
p='lib/ediel/verifiedGridOwnerRoutes.ts'
def clone(a,b):
 if P(a)==P(p):
  assert hashlib.sha256(P(a).read_bytes()).hexdigest().startswith('5c1a7c7b')
  return
 os.link(a,b)
shutil.copytree('.',d,symlinks=True,copy_function=clone)
save(p,source('switch1172/v2/verifiedGridOwnerRoutes.ts','d3e322bab8d63764e021dec1ebd350014d7c71c228c9fe3f4339aa994ae2d145'))
for title,path,digest in [
 ('read','switch1171/v2.sql','3f12a91749592c0f5dcd55deb800634f5e24a15917d78a78b2956418bc57b36a'),
 ('write','writer1174/v4/writer.sql','b9100d59d2ac24afffb0aeba970f6a6a7d851a4a19d50e14aca5955c31c48592'),
 ('check',sys.argv[2],sys.argv[3])]:
 save('__tests__/'+title+'-1173.sql',source(path,digest))
t=source('integration1173/plus.ts','16f8455fb1d48102ea3f7a1d9588520fd9262306d2ea841e15c5b52978ccf5ce')
t=t.replace("['read','write']","['check','read','write']")
a=t.index("  console.log('DATA'")
b=t.index("  await steps('three'",a)
t=t[:a]+"""
  const ids = () => rows(`select p.id,p.route_version,cr.id channel,m.id mapping from public.ediel_route_profiles p
   join public.communication_routes cr on cr.id=p.communication_route_id and cr.company_id=p.company_id
   join public.company_market_party_routes m on m.route_profile_id=p.id and m.company_id=p.company_id and m.communication_route_id=cr.id
   where p.company_id=$1 and p.receiver_ediel_id=$2 and p.message_family='PRODAT' and p.environment='production' and p.message_code is distinct from 'Z03' order by p.id`,[A.company,x.id])
  const prior=await ids()
  expect(prior).toHaveLength(2)
  await assertSwitchRollback1175(x)
  console.log('ROLLBACK_OK')
"""+t[b:]
t=t.replace("    console.log('POST',label,", """    expect(step).toMatchObject({prepared:actor ? 1:0,opened:label==='three'?1:0,failed:0,held:0,remaining:0})
    console.log('POST',label,""")
t=t.replace("  expect(await routeState()).toEqual(states)","""  expect(await routeState()).toEqual(states)
  expect(await ids()).toEqual(prior)
  const open=await switchProof(A.company,x.owner)
  expect(open?.routeProfileId).toBeTruthy()
  for (const id of [...prior.map(r=>r.id),open?.routeProfileId]) {
    await db.exec('savepoint copied_profile')
    try {
      await expect(db.query(`insert into public.ediel_route_profiles
       select (jsonb_populate_record(p,jsonb_build_object('id',gen_random_uuid()))).*
       from public.ediel_route_profiles p where p.id=$1`,[id]))
       .rejects.toMatchObject({code:'23P01',constraint:'ediel_route_profiles_platform_actor_role_excl'})
    } finally {await db.exec('rollback to savepoint copied_profile; release savepoint copied_profile')}
    await underChange(()=>db.query('update public.ediel_route_profiles set is_enabled=false where id=$1',[id]),async()=>{
      expect(await rows('select id from public.ediel_route_profiles where id=$1 and is_enabled=false',[id])).toEqual([{id}])
    })
  }
  expect(await ids()).toEqual(prior)""")
save('__tests__/local-switch-bound.test.ts',source('integration1173/orig.ts','6b641565')+source('integration1173/append.ts','9b5016e8')+source('assert1175/rollback.ts','acdd9f3d')+t)
