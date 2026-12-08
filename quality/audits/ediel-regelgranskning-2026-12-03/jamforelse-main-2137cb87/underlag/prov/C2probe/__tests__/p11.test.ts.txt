import {describe,it,vi} from 'vitest'
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc:vi.fn()}}))
import {renderProdat} from '@/lib/ediel/prodat/engine'
const address={lines:['TEST ROAD 1','',''] as const,city:'TEST',postalCode:'12345',country:'SE',representation:{convention:'SOURCE',reference:'SYNTHETIC',mode:1 as const}}
const identity={id:'199001019999',qualifier:'SE1' as const,agency:'260' as const}
function z08(variant:'H'|'LK',mode:'test'|'production',code='Z08'){
  const ctx:any={code,contractStartDate:'2026-11-01T00:00:00+01:00',bgmReference:'DOC1',transactionReference:'LI1',senderEdielId:'12345',receiverEdielId:'54321',legalSenderId:'12345',legalReceiverId:'54321',meterPointId:'735999123456789012',meterPointIdAgency:'9',gridAreaId:'TES',reasonForTransaction:variant==='H'?'Z25':'Z23',contractEndDate:'2026-10-01T12:00:00Z',balanceResponsibleId:'99999',customerId:'199001019999',customerIdCodeListQualifier:'SE1',customerIdAgency:'260',customerName:'SYNTHETIC CUSTOMER',customerNameLines:['SYNTHETIC CUSTOMER'],customerAddress:'TEST ROAD 1',customerAddressLines:['TEST ROAD 1'],customerPostalCode:'12345',customerCity:'TEST',customerCountry:'SE',bilateralCapabilityVerified:variant==='LK',
   dependentConditionFacts:{market:'electricity',invoiceeObjects:[{meteringPointId:'735999123456789012',identityAgency:'9',endUser:{identity,address},invoicee:{identity,nameLines:['SYNTHETIC CUSTOMER'],address,availability:'available'},event:{state:'none',reference:'S'},source:{kind:'caller_selection',companyId:'c',reference:'S'}}],
   endUserAddressObjects:[{meteringPointId:'735999123456789012',identityAgency:'9',endUser:identity,availability:'available',addressLines:['TEST ROAD 1'],source:{kind:'caller_selection',companyId:'c',reference:'S'}}]}}
  try{ const r=renderProdat({code:code as any,variant,mode,actor:{senderEdielId:'12345',receiverEdielId:'54321'},route:{applicationReference:'23-DDQ-PRODAT'},version:{selectedVersion:'26A',messageTypeToken:'PRODAT:D:97A:UN:E2SE6A'},context:ctx,generatedAt:new Date('2026-09-30T12:00Z')} as any)
   console.log('WIRE '+code+variant+' '+mode+' :: '+r.segments.join("'")+' ISSUES '+JSON.stringify(r.issues.map((i:any)=>i.code)))
  }catch(e:any){console.log('WIRE '+code+variant+' '+mode+' THROW '+e.message)}
}
describe('p',()=>{it('z08',()=>{z08('H','test','Z03')})})
