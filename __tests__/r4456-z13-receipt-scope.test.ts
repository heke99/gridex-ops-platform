// r4456: 12.1. Real permission writer and receipt lookup, synthetic journal rows.
import { afterEach, beforeAll, expect, it } from 'vitest'
import { functionDdl } from './helpers/canonicalPgliteSchema'
import { A, B, C, ACTOR, db, ends, openPermission, outbound, query, receive, seed, setupHistory, state, type Permission } from './helpers/vhHistory'

setupHistory(['20270120560001_z13_receipt_scope'])
beforeAll(async () => {
  // Restore the real journal function in place of the history fixture's provider port.
  await db.exec(functionDdl('gridex_ediel_transport.accepted_source_basis_v1').replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION'))
  // Exercise a plan that scans outgoing rows before joining them to permissions.
  await db.exec('set enable_indexscan=off; set enable_bitmapscan=off; set enable_nestloop=off; set enable_mergejoin=off')
})

afterEach(async () => {
  await seed("delete from gridex_ediel_transport.attempts where company_id=any($1::uuid[]) and binding->>'to'='test@example.invalid'", [[A,B,C]])
})

async function journal(message: string, company: string, count: number) {
  await seed(`insert into gridex_ediel_transport.attempts
    (id,message_id,company_id,environment,actor_user_id,owner,binding,entered_at,observed_at,classification,provider_result)
    select gen_random_uuid(),id,company_id,environment,$3,'{}',
      jsonb_build_object('originalHash',immutable_payload_hash,'to','test@example.invalid'),
      now(),now(),'accepted','{"accepted":["test@example.invalid"],"rejected":[]}'
    from ediel_messages cross join generate_series(1,$4::integer) where id=$1 and company_id=$2`,
    [message, company, ACTOR[company], count])
}

async function source(p: Permission) {
  return (await query<{id:string}>('select source_z13_message_id id from metering_permissions where company_id=$1 and id=$2',[p.company,p.id]))[0].id
}
const approve = (p: Permission) => receive('Z14',p,p.points.map(point => ({point, reason:p.mode, end:p.end, status:'A74'})))

it.each([[A,B,'Z14'],[B,C,'Z14'],[C,A,'Z14'],[A,B,'Z15'],[B,C,'Z15'],[C,A,'Z15']])(
  'company %s ignores receipts of %s and unrelated local receipts when applying %s', async (company,other,code) => {
    const p = await openPermission({ company, answered:false })
    await journal(await source(p),company,1)
    if (code==='Z15') expect((await approve(p)).result.applied).toBe(true)
    for (const [owner,unrelatedCode] of [[company,'Z18'],[other,'Z13'],[company,'Z13']]) {
      const unrelated = await outbound(unrelatedCode,{company:owner,li:p.li},[{point:p.points[0]}])
      await journal(unrelated,owner,2)
      await expect(query('select gridex_received_sources.sent_source_is_current_v1(z) from ediel_messages z where id=$1',[unrelated]))
        .rejects.toThrow('ediel_accepted_projection_ambiguous')
    }
    if (code==='Z14') expect((await approve(p)).result).toMatchObject({applied:true,permissionId:p.id,status:'active'})
    else expect((await ends(p,p.points,'202701200000','B77')).result).toMatchObject({applied:true,permissionId:p.id,status:'ended'})
  })

it('rejects a sealed original whose registered code is not Z13 even with matching payload and receipt', async () => {
  const p = await openPermission({answered:false})
  const message = await source(p)
  await journal(message,p.company,1)
  await seed("update ediel_messages set message_code='Z18' where id=$1",[message])
  expect((await approve(p)).result.applied).toBe(false)
  expect((await state(p)).status).toBe('z13_sent')
})

it('still stops on ambiguous evidence for the selected Z13', async () => {
  const p = await openPermission({answered:false})
  await journal(await source(p),p.company,2)
  await expect(approve(p)).rejects.toThrow('ediel_accepted_projection_ambiguous')
  expect((await state(p)).status).toBe('z13_sent')
})

it('does not use a different sent Z13 when the linked Z13 lacks a receipt', async () => {
  const p = await openPermission({answered:false})
  const other = await outbound('Z13',p,[{point:p.points[0]}])
  await journal(other,p.company,1)
  expect((await approve(p)).result.applied).toBe(false)
  expect((await state(p)).status).toBe('z13_sent')
})
