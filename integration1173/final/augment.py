from pathlib import Path as P
area=P(__file__).parent
base=(area/'make.py').read_text()
base=base.replace("save('__tests__/local-switch-bound.test.ts',source('integration1173/orig.ts','6b641565')+", """orig=source('integration1173/orig.ts','6b641565')
after="  await applyForwardMigration(db, '20270120679197_verified_permission_route_selection')"
assert orig.count(after)==1
orig=orig.replace(after,after+'''
  const install=await import('node:fs')
  await db.exec('begin')
  try {
    for(const sql of ['check','read','write'])await db.exec(install.readFileSync('__tests__/'+sql+'-1173.sql','utf8'))
    await db.exec('commit')
  }catch(e){await db.exec('rollback');throw e}
''')
t=t[:t.index("  console.log('OLD'")]+t[t.index('  const ids = '):]
start=orig.index('  const readBound = async')
snippet=orig[start:orig.index('    // Här prövas bara',start)]
t=t.replace('  const open=await switchProof(A.company,x.owner)',snippet+'''
    expect(prior.some(row=>row.id===proof.routeProfileId)).toBe(true)
    expect(await readBound({...basis,companyId:B.company})).toBeNull()
  }
  console.log('Z13_Z18_CHECKED')
  const open=await switchProof(A.company,x.owner)''')
t=t.replace('  await assertSwitchRollback1175(x)', '''
  expect(await candidates(A.company,null)).toHaveLength(1)
  for(const [key,val] of [['business_code','Z09'],['businessCode','Z09'],['message_type','Z09'],['messageType','Z09'],['message_family','UTILTS'],['messageFamily','UTILTS'],['ownerSubaddress','OTHER'],['owner_subaddress','OTHER']]){
    await underChange(()=>db.query("update public.ediel_certificates set metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object($2::text,$3::text) where id=$1",[x.certificate,key,val]),async()=>{
      expect(await candidates(A.company,null)).toEqual([])
      expect(await ids()).toEqual(prior)
      expect(await routeState()).toEqual(before)
    })
  }
  await assertSwitchRollback1175(x)''')
save('__tests__/local-switch-bound.test.ts',orig+""")
assert "Z13_Z18_CHECKED" in base
exec(compile(base,'assemble','exec'))
