import {describe,it,vi} from 'vitest'
import {writeFileSync} from 'node:fs'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
import { renderProdat } from '@/lib/ediel/prodat/engine'
import { prodatMessageTypeToken } from '@/lib/ediel/prodat/registry'
const V='E2SE6A'
const base={mode:'test' as any,generatedAt:new Date('2026-12-07T10:00:00Z'),actor:{senderEdielId:'21660',receiverEdielId:'54321'},route:{applicationReference:'23-DDQ-PRODAT'},version:{selectedVersion:V,messageTypeToken:prodatMessageTypeToken(V)}}
const common={senderEdielId:'21660',receiverEdielId:'54321',legalSenderId:'21660',legalReceiverId:'54321',meterPointId:'735999999999999999',meterPointIdAgency:'9',gridAreaId:'TES',customerName:''}
const z08={code:'Z08',bgmReference:'DOC1',transactionReference:'PROV-Z08-CASE-1',reasonForTransaction:'Z25',balanceResponsibleId:'14444',customerId:'PROVKUND1',customerIdAgency:'89',customerName:'PROVKUND',customerNameLines:['PROVKUND'],customerAddress:'PROVVAG 1',customerAddressLines:['PROVVAG 1'],customerPostalCode:'29037',customerCity:'PROVORT',customerCountry:'SE',dependentConditionFacts:{market:'electricity'}}
const z09b={code:'Z09',bgmReference:'DOC1',transactionReference:'PROV-Z09B-LI-1',reasonForTransaction:'Z27',balanceResponsibleId:'14444',validityStartDate:'2027-02-01T00:00:00+01:00',dependentConditionFacts:{market:'electricity'}}
const cases:any[]=[
 ['V21-Z08-BYGG-H-211-SAKNAS',{code:'Z08',variant:'H',context:{...common,...z08,contractEndDate:null,startDate:'2026-12-07T00:00:00+01:00',contractStartDate:'2026-12-07T00:00:00+01:00'}}],
 ['V21-Z08-BYGG-H-211-ALIAS',{code:'Z08',variant:'H',context:{...common,...z08,contractEndDate:'2026-12-08T00:00:00+01:00',startDate:'2026-12-01T00:00:00+01:00'}}],
 ['V26-Z09B-BYGG-GEN-262-EXTRA-LANGD',{code:'Z09',variant:'B',context:{...common,...z09b,balanceResponsibleId:'111111111111111111111111111111111111'}}],
 ['V26-Z09B-BYGG-GEN-216-210-ERSATTER',{code:'Z09',variant:'B',context:{...common,...z09b,validityStartDate:null,contractStartDate:'2027-02-01T00:00:00+01:00'}}],
 ['V26-Z09B-BYGG-GEN-216-211-ERSATTER',{code:'Z09',variant:'B',context:{...common,...z09b,validityStartDate:null,contractEndDate:'2027-02-01T00:00:00+01:00'}}],
 ['V26-Z09B-BYGG-GEN-223-ANNAN-KONTEXT',{code:'Z09',variant:'B',context:{...common,...z09b,reasonForTransaction:'E64'}}],
 ['V26-Z09B-BYGG-GEN-217-OBRUKAD',{code:'Z09',variant:'B',context:{...common,...z09b,meteringMethod:'Z04'}}],
 ['V27-Z06E-BYGG-GEN-021',{code:'Z09',variant:'E',context:{...common,code:'Z09',bgmReference:'DOC1',transactionReference:'PROV-Z09E-LI-1',reasonForTransaction:'E34',balanceResponsibleId:'14444',startDate:'2026-12-10T00:00:00+01:00',contractStartDate:'2026-12-15T00:00:00+01:00',customerId:'PROVKUND1',customerIdAgency:'89',customerName:'PROVKUND',customerAddressLines:['PROVVAG 1'],customerCity:'PROVORT',customerPostalCode:'29037',customerCountry:'SE',businessContext:'death',dependentConditionFacts:{market:'electricity'}}}],
]
describe('bygg',()=>{it('run',()=>{
 const out:any[]=[]
 for(const [id,inp] of cases){try{const r:any=renderProdat({...base,...inp});out.push({id,ok:true,segs:r.segments,issues:(r.issues??[]).map((i:any)=>i.code)})}catch(e:any){out.push({id,ok:false,err:String(e.message).slice(0,400)})}}
 writeFileSync('granskning2/C2/prov/bygg_out.json',JSON.stringify(out,null,1))
})})
