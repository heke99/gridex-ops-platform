// r4456: 19.0
import {expect,it,vi} from 'vitest'
const seen=vi.hoisted(()=>({or:[] as string[]}))
vi.mock('@/lib/platform/schemaReadiness',()=>({assertPlatformSchemaReady:async()=>{}}))
vi.mock('@/lib/supabase/service',()=>{
 const query={select:()=>query,eq:()=>query,limit:()=>query,or:(filter:string)=>{seen.or.push(filter);return Promise.resolve({data:null,error:new Error('stop_after_lookup')})}}
 return {supabaseService:{from:()=>query}}
})
import {normalizeAndStoreMeteringValue} from '@/lib/metering/normalizeMeteringValues'

it.each([
 ['735123456789012345','"735123456789012345"'],
 ['A"B','"A\\"B"'],
 ['A\\','"A\\\\"'],
 ['A\\",status.eq.active','"A\\\\\\",status.eq.active"'],
])('the installation ID %s stays one value in every lookup condition',async(facilityId,quoted)=>{
 seen.or.length=0
 await expect(normalizeAndStoreMeteringValue({companyId:'00000000-0000-4000-8000-000000000001',facilityId,periodStart:'2026-01-01T00:00:00Z',periodEnd:'2026-01-01T01:00:00Z',quantityKwh:1,sourceType:'manual'})).rejects.toThrow('stop_after_lookup')
 expect(seen.or).toEqual([['meter_point_id','metering_point_id','normalized_metering_point_id','site_facility_id'].map(column=>`${column}.eq.${quoted}`).join(',')])
})
