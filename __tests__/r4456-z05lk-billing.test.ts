// r4456: PM.10, NY.63
import { expect, it } from 'vitest'
import { clipMeteringRowToSegment, segmentBounds } from '@/lib/billing/underlayIntervals'
import { apply, end, parties, query, setupMoveOut, start } from './helpers/z05lkMoveOut'

setupMoveOut()

it.each([
  ['202706302300','2027-06-30T22:00:00.000Z'],
  ['202702010000','2027-01-31T23:00:00.000Z'],
])('slutavräknar den sista kvarten och inget efter %s',async (wire,stop)=>{
  const p=parties[0]
  const point=await start(p,'735999900000'+wire.slice(2,8))
  const message=await end(p,[{...point,end:wire}])
  expect(await apply(p,message)).toMatchObject({applied:true})
  const [{period}]=await query<{period:Record<string,string>}>(`select to_jsonb(s) period
    from public.customer_supply_periods s where company_id=$1 and id=$2 and source_end_message_id=$3`,
    [p.company,point.period,message])
  const at=(quarters:number)=>new Date(Date.parse(stop)+quarters*900000).toISOString()
  const bounds=segmentBounds(period,at(-1),at(1),{start:at(-1),end:at(1)})
  expect(bounds.missingMarketEnd).toBe(false)
  expect(Date.parse(bounds.end)).toBe(Date.parse(stop))
  const clip=(i:number)=>clipMeteringRowToSegment({
    period_start:at(i),period_end:at(i+1),quantity_kwh:'1.25',unit:'kWh',
  },bounds.start,bounds.end)
  expect(clip(-1)).toMatchObject({quantity_kwh:'1.25',metadata:{partial_source_interval:false}})
  expect(clip(0)).toBeNull()
})
