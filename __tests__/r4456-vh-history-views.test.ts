// r4456: NY.42, R5.15
import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { A, B, C, ACTOR, CUSTOMER, PRODUCT, consent, db, ends, openPermission, query, revoke, seed, setupHistory } from './helpers/vhHistory'

setupHistory()

async function delivered(company:string, reason:string) {
  const p = await openPermission({ company, mode:'S18', end:'202601030000', facilities:['735999000000000001'] })
  const g = await consent(p)
  const [site] = await query<{id:string}>(`select id from metering_permission_sites where company_id=$1 and metering_permission_id=$2`,[company,p.id])
  const m=randomUUID(), series=randomUUID(), value=randomUUID(), normalized=randomUUID(), point=randomUUID()
  const start='2026-01-01T10:00Z', end='2026-01-01T10:15Z'
  await seed(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,application_reference,status)
    values($1,$2,'test','inbound','UTILTS','E66','23-DGI-E66-T','received')`,[m,company])
  await seed(`insert into meter_reading_series(id,company_id,source_ediel_message_id,external_metering_point_id,dedupe_key,source_transaction_reference,product_id,period_start,period_end)
    values($1,$2,$3,$4,$5,'T',$6,$7,$8)`,[series,company,m,p.points[0],series,PRODUCT,start,end])
  await seed('insert into meter_reading_values(company_id,series_id,quantity) values($1,$2,3.456)',[company,series])
  await seed(`insert into metering_values(id,company_id,customer_id,metering_point_id,source_message_id,read_at,period_start,period_end,quantity_kwh)
    values($1,$2,$3,$4,$5,$6,$7,$6,3.456)`,[value,company,CUSTOMER[company],point,m,end,start])
  await seed(`insert into normalized_metering_values(id,company_id,customer_id,metering_point_id,period_start,period_end,quantity_kwh,source_type,source_message_id,source_metering_value_id,facility_id)
    values($1,$2,$3,$4,$5,$6,3.456,'ediel_utilts',$7,$8,$9)`,[normalized,company,CUSTOMER[company],point,start,end,m,value,p.points[0]])
  await seed(`insert into metering_value_sources(company_id,metering_value_id,normalized_metering_value_id,source_ediel_message_id,source_transaction_reference)
    values($1,$2,$3,$4,'T')`,[company,value,normalized,m])
  const scope={permission:{id:p.id},site:{id:site.id,facility_id:p.points[0]},grant:{id:g.grant},assignment:{id:g.assignment}}
  await seed(`insert into gridex_ediel_ack_replay.positive_service_scope_receipts(company_id,environment,source_message_id,actor_user_id,ack_raw_hash,projection)
    values($1,'test',$2,$3,repeat('b',64),$4)`,[company,m,ACTOR[company],{version:2,transactions:[{transactionId:'T',seriesId:series,scopes:[scope]}]}])
  await query('select gridex_ediel_ack_replay.capture_series_permissions_v1($1,$2)',[company,m])
  await query('select gridex_ediel_ack_replay.capture_value_permissions_v1($1,null,$2)',[company,m])
  await query('select public.gridex_refresh_metering_permission_locks_v1($1)',[company])
  expect(await visible(company)).toEqual([1,1,1])
  expect((await ends(p,p.points,p.end!,reason)).result.applied).toBe(true)
  return () => revoke(p,g)
}

async function visible(company:string) {
  const [{counts}] = await query<{counts:number[]}>(`select jsonb_build_array(
    (select count(*) from metering_values_readable_v1 where company_id=$1),
    (select count(*) from normalized_metering_values_readable_v1 where company_id=$1),
    (select count(*) from meter_reading_values_readable_v1 where company_id=$1)) counts`,[company])
  return counts
}

it('keeps three read paths aligned for the same point after delivery, termination and revocation',async()=>{
  const withdraw=await delivered(A,'B77')
  await delivered(B,'B79')
  await delivered(C,'B77')
  await db.exec('begin read only')
  try {
    expect(await visible(A)).toEqual([1,1,1])
    expect(await visible(B)).toEqual([0,0,0])
    expect(await visible(C)).toEqual([1,1,1])
  } finally { await db.exec('rollback') }
  await withdraw()
  expect(await visible(A)).toEqual([0,0,0])
  expect(await visible(C)).toEqual([1,1,1])
  expect(await query('select count(*)::int n from normalized_metering_values where company_id=$1',[A])).toEqual([{n:1}])
},120_000)
