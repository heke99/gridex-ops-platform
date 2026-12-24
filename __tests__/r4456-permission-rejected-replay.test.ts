// r4456: 12.5, NY.42, KQ7
import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { A, B, C, apply, answerBasis, inbound, openPermission, seed, setupHistory, state, type Permission } from './helpers/vhHistory'

setupHistory(['20270120564001_permission_sent_rejection'])

function receive(p: Permission, code: 'Z14' | 'Z15') {
  return inbound(code,p,p.points.map(point => ({ point, reason:p.mode, end:p.end,
    ...(code === 'Z14' ? {status:'A74'} : {status:'A75',permissionEnd:'202701200000',endReason:'B77'}) })))
}

async function reply(source:string, company:string, options:{line?:number; positive?:boolean; queued?:boolean; legacy?:boolean; status?:string; syntax?:boolean; environment?:string}={}) {
  const ack = randomUUID(), status = options.queued ? 'queued':options.status ?? 'sent', family = options.syntax ? 'CONTRL' : 'APERAK'
  const outcome = options.positive ? 'positive':'negative', env = options.environment ?? 'test'
  await seed(`insert into public.ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,
    status,message_sent_at,related_message_id,ack_outcome,transaction_reference)
    values ($1,$2,$3,'outbound',$4,$4,'synthetic',$5,case when $5<>'queued' then now() end,$6,$7,$1::uuid::text)`,
  [ack,company,env,family,status,source,outcome])
  if (!options.syntax && !options.legacy) await seed(`insert into gridex_ediel_ack_guide.outbound_prodat_scopes
    (company_id,environment,source_message_id,source_payload_sha256,scope_kind,scope_reference,physical_source_reference,outcome,ack_message_id,ack_payload_sha256)
    select $1,$2,m.id,encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex'),$3,coalesce(
      gridex_received_sources.permission_partition_wire_v1(m.raw_payload)#>>array['objects',$4::text,'firstLineIndex'],'DOC'),
      '{}',$5,$6,encode(sha256(convert_to('synthetic','UTF8')),'hex') from public.ediel_messages m where m.id=$7`,
  [company,env,options.line===undefined?'message':'object',options.line??null,outcome,ack,source])
}

for (const code of ['Z14','Z15'] as const) {
  it.each([A,B,C])('keeps the sent refusal on '+code+' for company %s on a new assessment and replay', async company => {
    const p = await openPermission({company,answered:code==='Z14'?false:undefined})
    const before = await state(p), source = await receive(p,code)
    await reply(source, company)
    const result = await apply(source,company)
    expect(result).toMatchObject({applied:false,manifest:[{status:'rejected'}]})
    expect(await apply(source,company)).toMatchObject({applied:false,idempotent:true})
    expect(await state(p)).toEqual(before)
    expect(await answerBasis(source,company)).toEqual([])
  })
  it('respects a negative CONTRL on '+code,async()=>{
    const p = await openPermission({answered:code==='Z14'?false:undefined})
    const before = await state(p), source = await receive(p,code)
    await reply(source,A,{syntax:true})
    expect((await apply(source)).applied).toBe(false)
    expect(await state(p)).toEqual(before)
  })
}
it('keeps a refusal on its own physical line only', async()=>{
  const p = await openPermission({points:2,answered:false})
  const source = await receive(p,'Z14')
  await reply(source,A,{line:1})
  expect(await apply(source)).toMatchObject({applied:true,manifest:[{status:'applied'},{status:'rejected'}]})
  expect((await state(p)).sites.map(s=>s.facility_id)).toEqual([p.points[0]])
})
it.each([{positive:true},{queued:true},{syntax:true,positive:true},{syntax:true,queued:true},{environment:'production'},{other:true}])(
  'does not treat %j as our sent refusal', async options=>{
    const p = await openPermission({answered:false}), source = await receive(p,'Z14')
    await reply(source,'other' in options ? B : A, options)
    expect(await apply(source)).toMatchObject({applied:true,status:'active'})
  })

it.each([{legacy:true},{status:'provider_accepted'},{status:'acknowledged'},{status:'delivered'}])(
  'keeps a sent refusal through later transport states or without a historical scope %j', async options=>{
    const p = await openPermission({answered:false}), source = await receive(p,'Z14')
    await reply(source,A,options)
    expect(await apply(source)).toMatchObject({applied:false,manifest:[{status:'rejected'}]})
    expect(await answerBasis(source)).toEqual([])
  })

it('does not transfer the refusal to another original with the same permission reference',async()=>{
  const p = await openPermission({answered:false})
  await reply(await receive(p,'Z14'),A,{line:0})
  const correction = await receive(p,'Z14')
  expect(await apply(correction)).toMatchObject({applied:true,status:'active'})
})
