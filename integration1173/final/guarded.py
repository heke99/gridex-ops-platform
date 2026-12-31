from pathlib import Path as P
import hashlib
area=P(__file__).parent
ns={'__file__':str(area/'augment.py')}
exec((area/'augment.py').read_text().split("exec(compile(base,")[0],ns)
base=ns['base']
base=base.replace("('write','writer1174/v4/writer.sql','b9100d59d2ac24afffb0aeba970f6a6a7d851a4a19d50e14aca5955c31c48592')","""('write','exclusion1175/witness/writer.sql','fd6eac8632c72e1f534c815d23ecc6d781e958ba9ea0ed807b219466e9ea8fbd'),
 ('guard','exclusion1175/witness/guard.sql','f162ac7eb27d02636ef8e06ea99558b3067bf206258f911275c7f7b8cfef1b3b')""")
base=base.replace("['check','read','write']","['check','guard','read','write']")
a="  expect(open?.routeProfileId).toBeTruthy()"
assert base.count(a)==1
base=base.replace(a,a+"""
  expect(await rows('select * from gridex_ediel_readiness.split_profile_write_v1')).toEqual([])
  for(const plan of ["metadata-'siblingZ01'","jsonb_set(metadata,'{siblingZ01,version}',to_jsonb(55))"]){
    await db.exec('savepoint guarded_update')
    try{
      const changed=db.query('update public.ediel_route_profiles set metadata='+plan+' where id=$1',[open?.routeProfileId])
      if(plan.includes('jsonb_set')) await expect(changed).rejects.toMatchObject({code:'23514',constraint:'split_profile_writer_required'})
      else await expect(changed).rejects.toMatchObject({code:'23P01',constraint:'ediel_route_profiles_platform_actor_role_excl'})
    }finally{await db.exec('rollback to savepoint guarded_update; release savepoint guarded_update')}
  }
  expect(await switchProof(A.company,x.owner)).toEqual(open)
  console.log('GUARD_OK')
""")
exec(compile(base,'assemble','exec'))
