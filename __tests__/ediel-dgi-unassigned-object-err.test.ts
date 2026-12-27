// r4456: NY.42, NY.46, D43, M07
// ediel-defect: G2-DGI-HOLD (steg 9)
// AGT UTILTS UE1/UE2 och matris v55 E14: E66 till energitjänsteföretaget för en
// anläggning utan uppdrag ger positivt CONTRL och negativ UTILTS-ERR (E10), en
// produkt utanför uppdraget E29 och en period utanför uppdraget E50, i stället för en intern hållning.
import {beforeEach,describe,expect,it,vi} from 'vitest'
import {createHash} from 'node:crypto'
const io=vi.hoisted(()=>({rpc:vi.fn()}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc:io.rpc}}))
import {readPeriodicReasonAuthority} from '@/lib/ediel/utilts/periodicReasonAuthority'
import {runUtiltsRuntimeForMessage} from '@/lib/ediel/utiltsEngine'
import {resolveCanonicalMessagePolicy} from '@/lib/ediel/core/messagePolicy'
import {parseCanonicalMessageRow} from '@/lib/ediel/core/canonicalMessage'
import {energyHandoffMessage} from './helpers/utiltsObservationHandoff'
import {retainDeclaredUtiltsReceipt} from './helpers/utiltsCanonicalOwnerIo'
const company='11111111-1111-4111-8111-111111111111',id='22222222-2222-4222-8222-222222222222',review1='33333333-3333-4333-8333-333333333333',review2='44444444-4444-4444-8444-444444444444'
const hash=(s:string)=>createHash('sha256').update(s).digest('hex')
function source(reason='E23'){
 const row=energyHandoffMessage('2026-10-01',company);return retainDeclaredUtiltsReceipt({...row,id,application_reference:'23-DGI-E66-T',raw_payload:row.raw_payload!.replaceAll('23-DDQ-E66-T','23-DGI-E66-T').replace('NAD+DDQ','NAD+DGI').replace('STS+7++E88::260',`STS+7++${reason}::260`)})
}
function policy(row:ReturnType<typeof source>){const selected=resolveCanonicalMessagePolicy(row,parseCanonicalMessageRow(row));if(!selected)throw Error('fixture selected policy missing');return selected}
function native(row:ReturnType<typeof source>,reason='E23',changes:Record<string,unknown>={}){
 return {version:1,companyId:company,environment:'test',sourceMessageId:id,sourcePayloadHash:hash(row.raw_payload!),status:'qualified',expectedReasons:[{transactionIndex:0,transactionId:'GRIDEX2607E66001',reasonCode:reason,receivedReasonCode:row.raw_payload!.includes('STS+7++E23::260')?'E23':'E88',scopeHash:'a'.repeat(64),agreementReviewIds:[review1,review2]}],holdReason:null,...changes}
}
beforeEach(()=>io.rpc.mockReset())
describe('G2-DGI-HOLD: E66 för anläggning utan uppdrag',()=>{
 it.each([['ediel_periodic_reason_object_not_assigned','E10'],['ediel_periodic_reason_object_product_not_assigned','E29'],['ediel_periodic_reason_object_period_not_assigned','E50']])('%s ger UTILTS-ERR %s',async(holdReason,err)=>{
  const row=source(),selected=policy(row);io.rpc.mockResolvedValue({data:native(row,'E23',{status:'held',expectedReasons:[],holdReason}),error:null})
  const authority=await readPeriodicReasonAuthority({message:row,policy:selected}),runtime=runUtiltsRuntimeForMessage(row,{canonicalPolicy:selected,periodicReasonAuthority:authority})
  expect(runtime.transactionDispositions.some(x=>x.disposition==='accepted')).toBe(false)
  expect(runtime.transactionDispositions[0].disposition).not.toBe('internal_review')
  expect(runtime.ackPlan.shouldSendUtiltsErr).toBe(true)
  expect(runtime.validation.issues.find(x=>x.utiltsErrCode===err)).toMatchObject({kind:'functional',referenceNumber:'GRIDEX2607E66001'})
 })
 // motsägelse: M-06 (ägarbeslut 2026-12-11): ett uppdrag som väntar på godkännande hålls internt, ingen E50.
 it('väntande uppdrag (M-06) hålls internt med orsak, utan UTILTS-ERR och utan affärseffekt',async()=>{
  const row=source(),selected=policy(row);io.rpc.mockResolvedValue({data:native(row,'E23',{status:'held',expectedReasons:[],holdReason:'ediel_periodic_reason_assignment_pending_approval'}),error:null})
  const authority=await readPeriodicReasonAuthority({message:row,policy:selected}),runtime=runUtiltsRuntimeForMessage(row,{canonicalPolicy:selected,periodicReasonAuthority:authority})
  expect(runtime.transactionDispositions[0]).toMatchObject({disposition:'internal_review',responseType:'none'})
  expect(runtime.transactionDispositions.some(x=>x.disposition==='accepted'||x.disposition==='processability_rejected')).toBe(false)
  expect(runtime.ackPlan.shouldSendUtiltsErr).toBe(false)
  expect(runtime.validation.issues.some(x=>x.utiltsErrCode)).toBe(false)
  expect(runtime.validation.issues.find(x=>x.code==='UTILTS_DGI_ASSIGNMENT_PENDING_APPROVAL')).toMatchObject({severity:'warning',kind:'application'})
 })
 it('mellanperioden går till handläggare utan ny svarskod',async()=>{
  const row=source(),selected=policy(row);io.rpc.mockResolvedValue({data:native(row,'E23',{status:'held',expectedReasons:[],holdReason:'ediel_periodic_reason_permission_review'}),error:null})
  const authority=await readPeriodicReasonAuthority({message:row,policy:selected}),runtime=runUtiltsRuntimeForMessage(row,{canonicalPolicy:selected,periodicReasonAuthority:authority})
  expect(runtime.transactionDispositions[0]).toMatchObject({disposition:'internal_review',responseType:'none'})
  expect(runtime.ackPlan.shouldSendUtiltsErr).toBe(false)
 })
 it('annan hållning (avtalsunderlag saknas) förblir intern utan nationell felkod',async()=>{
  const row=source(),selected=policy(row);io.rpc.mockResolvedValue({data:native(row,'E23',{status:'held',expectedReasons:[],holdReason:'ediel_periodic_reason_current_contract_source_fact_required'}),error:null})
  const authority=await readPeriodicReasonAuthority({message:row,policy:selected}),runtime=runUtiltsRuntimeForMessage(row,{canonicalPolicy:selected,periodicReasonAuthority:authority})
  expect(runtime.transactionDispositions[0]).toMatchObject({disposition:'internal_review',responseType:'none'})
  expect(runtime.ackPlan.shouldSendUtiltsErr).toBe(false)
 })
 it('energidelning (S19) kvalificerar E23 på nätägarens godkännande, utan avtal, och väntar när svaret saknas',async()=>{
  const row=source(),selected=policy(row),good=native(row).expectedReasons[0]
  const run=async(changes:Record<string,unknown>)=>{io.rpc.mockResolvedValue({data:native(row,'E23',changes),error:null})
   const authority=await readPeriodicReasonAuthority({message:row,policy:selected});return runUtiltsRuntimeForMessage(row,{canonicalPolicy:selected,periodicReasonAuthority:authority})}
  expect((await run({expectedReasons:[{...good,agreementReviewIds:[],basis:'energy_sharing_s19'}]})).transactionDispositions[0].disposition).toBe('accepted')
  for(const own of [{...good,agreementReviewIds:[]},{...good,basis:'energy_sharing_s19'},{...good,agreementReviewIds:[],basis:'annat'},{...good,agreementReviewIds:[],basis:'energy_sharing_s19',reasonCode:'E88'}])
   await expect(run({expectedReasons:[own]})).rejects.toThrow('ediel_periodic_reason_read_scope_invalid')
  const waiting=await run({status:'held',expectedReasons:[],holdReason:'ediel_periodic_reason_sharing_permission_pending'})
  expect(waiting.transactionDispositions[0]).toMatchObject({disposition:'internal_review',responseType:'none'})
  expect(waiting.ackPlan).toMatchObject({shouldSendUtiltsErr:false,shouldSendAperak:false})
  expect(waiting.validation.issues.map(x=>x.code)).toContain('UTILTS_DGI_SHARING_PERMISSION_PENDING')
 })
})
