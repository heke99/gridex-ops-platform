from pathlib import Path as P
import hashlib
s=P('../integration1173/final/frozen.ts').read_text()
assert hashlib.sha256(s.encode()).hexdigest()=='174fc18883e75f742a2a938e33779b9cde89e5d83907d85a7f7abbf0b3547582'
i=s.rindex("  const readBound = async")
k=s.rindex("  console.log('Z13_Z18_CHECKED')")
z=s[i:k]
a="  await assertSwitchRollback1175(x)"
s=s.replace(a,"""  const currentMaster=async()=>await rows(`select communication_route_id,ediel_route_profile_id,company_market_party_route_id,send_ready,operational_route_ready from public.gridex_company_route_readiness_v
   where company_id=$1 and grid_owner_id=$2 and platform_actor_route_id=$3 and environment='production' and message_code='Z01' and sender_settings_id=$4`,[A.company,x.owner,x.route,A.setting])
  const master=await currentMaster()
  console.log('MASTER',JSON.stringify(master))
  expect(master).toHaveLength(1)
  expect(master[0]).toMatchObject({send_ready:true,operational_route_ready:true})
  const assertMaster=async()=>{
    expect(await currentMaster()).toEqual(master)
    const pass=await rows(`select gridex_registry_import.dispatch_source_v1($1,$2,$3,'production','PRODAT','23-DDQ-PRODAT')->>'routeId' as id`,[A.company,master[0].communication_route_id,master[0].ediel_route_profile_id])
    expect(pass).toEqual([{id:x.route}])
  }
  await assertMaster()
"""+a)
s=s.replace("  console.log('Z13_Z18_CHECKED')","  await assertMaster()\n  console.log('Z13_Z18_CHECKED')")
q="      expect(await rows('select id from public.ediel_route_profiles where id=$1 and is_enabled=false',[id])).toEqual([{id}])"
assert s.count(q)==1
s=s.replace(q,q+"""
      if(id===open?.routeProfileId){
         expect(await switchProof(A.company,x.owner)).toBeNull()
         await assertMaster()
"""+z+"""
         expect(await candidates(A.company,null)).toEqual([])
         expect(await ids()).toEqual(prior)
         console.log('ASSERT Z01+Z13+Z18 still current and no Z03 or re-opening while disabled')
      }""")
P('closed.ts').write_text(s)
