// r4456: NY.42, R5.15
import { expect, it } from 'vitest'
import { A, CUSTOMER_A, PRODUCT, asService, consent, db, ends, id, openPermission, query, revoke, seed, setupHistory } from './helpers/vhHistory'

setupHistory()
it('distinguishes delivered history from an ended permission in all three views', async () => {
  const end = '202601030000'
  const p = await openPermission({ mode: 'S18', end })
  const g = await consent(p)
  const [{ site }] = await query<{site:string}>('select id as site from metering_permission_sites where metering_permission_id=$1',[p.id])
  const message = id(901), series = id(902), value = id(903), normalized = id(904)
  await db.exec('grant select on public.metering_values to service_role')
  await seed(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,application_reference,status)
    values($1,$2,'test','inbound','UTILTS','E66','23-DGI-E66-T','received')`,[message,A])
  await seed(`insert into meter_reading_series(id,company_id,source_ediel_message_id,external_metering_point_id,dedupe_key,source_transaction_reference,product_id,period_start,period_end)
    values($1,$2,$3,$4,'history','T',$5,'2026-01-01Z','2026-01-01T00:15Z')`,[series,A,message,p.points[0],PRODUCT])
  await seed('insert into meter_reading_values(company_id,series_id,quantity) values($1,$2,7)',[A,series])
  await seed(`insert into metering_values(id,company_id,customer_id,metering_point_id,source_message_id,read_at,period_start,period_end,quantity_kwh)
    select $1,$2,$3,id,$4,'2026-01-01T00:15Z','2026-01-01Z','2026-01-01T00:15Z',7 from metering_points where company_id=$2 and metering_point_id=$5`,[value,A,CUSTOMER_A,message,p.points[0]])
  await seed(`insert into normalized_metering_values(id,company_id,customer_id,metering_point_id,period_start,period_end,quantity_kwh,source_type,source_message_id,source_metering_value_id,facility_id)
    select $1,company_id,customer_id,metering_point_id,period_start,period_end,quantity_kwh,'ediel_utilts',source_message_id,id,$2 from metering_values where id=$3`,[normalized,p.points[0],value])
  await seed(`insert into metering_value_sources(company_id,metering_value_id,normalized_metering_value_id,source_ediel_message_id,source_transaction_reference)
    values($1,$2,$3,$4,'T')`,[A,value,normalized,message])
  const projection = {version:2,transactions:[{transactionId:'T',seriesId:series,scopes:[{
    permission:{id:p.id},site:{id:site,facility_id:p.points[0]},grant:{id:g.grant},assignment:{id:g.assignment}
  }]}]}
  await seed(`insert into gridex_ediel_ack_replay.positive_service_scope_receipts(company_id,environment,source_message_id,actor_user_id,ack_raw_hash,projection)
    values($1,'test',$2,$3,repeat('a',64),$4)`,[A,message,id(905),projection])
  await query('select gridex_ediel_ack_replay.capture_series_permissions_v1($1,$2)',[A,message])
  await query('select gridex_ediel_ack_replay.capture_value_permissions_v1($1,null,$2)',[A,message])
  const visible = () => asService(`select jsonb_build_array(
    (select count(*) from metering_values_readable_v1 where id=$1),
    (select count(*) from normalized_metering_values_readable_v1 where id=$2),
    (select count(*) from meter_reading_values_readable_v1 where series_id=$3)) counts`,[value,normalized,series])
  expect((await ends(p,p.points,end,'B77')).result).toMatchObject({applied:true,status:'ended'})
  expect(await visible()).toEqual([{counts:[1,1,1]}])
  await revoke(p,g)
  expect(await visible()).toEqual([{counts:[0,0,0]}])
},60000)
