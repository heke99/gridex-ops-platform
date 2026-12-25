// r4456: PM.10, NY.63
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { head } from './fixtures/prodat-identity'
import { characteristic, line, type Parts } from './fixtures/prodat-register'
import { guideOrderedFixtureRaw } from './helpers/prodatGuideOrderedFixture'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { companies, id } from './helpers/supplyReceptionStack'

let db:PGlite
const gate = (company:string,n:number,replay:boolean) => db.query(replay
  ? "select public.ediel_require_recorded_prodat_bilateral_ack_source_v1($1,$2,encode(sha256(convert_to(raw_payload,'UTF8')),'hex')) from public.ediel_messages where id=$2 and company_id=$1"
  : 'select public.ediel_require_prodat_bilateral_positive_source_v1($1,$2)',[company,id(n)])
const raw=(reason:string)=>{
  const parts:Parts[]=[...head(),line('1','735123456789012345',undefined,'9'),['DTM',['93','202706302300','203']],
    ...characteristic('Z13',reason),['RFF',['LI','MOVE']],['RFF',['Z05','NET']],['NAD','UD',['001','','89'],'','Synthetic','Street','City','','12345','SE']]
  return guideOrderedFixtureRaw(parts,'Z05').replace('+S+R+','+12345:14+54321:14+')
}
beforeAll(async()=>{
  db=await createFullCanonicalDatabase()
  await db.exec(addProductionConstraints(false))
  await applyForwardMigration(db,'20270120250000_z05lk_independent_end')
  await applyForwardMigration(db,'20270120250001_z05lk_ack_scope')
  await db.exec('set session_replication_role=replica')
  for(const [index,c] of companies.entries()){
    for(const [offset,reason] of ['Z23','Z22','Z25','Z26','Z70'].entries()){
      const n=10*index+offset+1
      const result=await db.query(`insert into public.ediel_messages(id,company_id,direction,message_family,message_code,status,raw_payload)
        values($1,$2,'inbound','PRODAT','Z05','received',$3)
        returning gridex_received_sources.normal_switch_wire_v1(raw_payload)#>>'{objects,0,reason}' reason`,[id(n),c.id,raw(reason)])
      expect(result.rows).toEqual([{reason}])
    }
  }
  // One source owns an LK receipt. No bilateral approval is supplied, so both gates must stop it.
  await db.query(`insert into gridex_bilateral_prodat.closure_end_receipts(source_message_id,operation_id,company_id,environment,
    source_payload_hash,original_message_id,original_payload_hash,period_id,profile_id,source_object,transition_hash)
    select id,gen_random_uuid(),company_id,environment,encode(sha256(convert_to(raw_payload,'UTF8')),'hex'),gen_random_uuid(),
      repeat('a',64),gen_random_uuid(),gen_random_uuid(),gridex_received_sources.normal_switch_wire_v1(raw_payload)#>'{objects,0}',repeat('b',64)
    from public.ediel_messages where id=$1`,[id(11)])
  await db.exec('set session_replication_role=origin')
},120000)
afterAll(async()=>{await db?.close()})

it.each([false,true])('avgränsar bara den bilaterala kontrollen, omkörning %s',async replay=>{
  for(const [index,c] of companies.entries()){
    const n=index*10+1
    await expect(gate(c.id,n+1,replay)).resolves.toBeDefined()
    for(const offset of [2,3,4,...index===1?[0]:[]]){
      await expect(gate(c.id,n+offset,replay)).rejects.toThrow(/prodat_bilateral_/)
    }
    if(index!==1)await expect(gate(c.id,n,replay)).resolves.toBeDefined()
  }
})
