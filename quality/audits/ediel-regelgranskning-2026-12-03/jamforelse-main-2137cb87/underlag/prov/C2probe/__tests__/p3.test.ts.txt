import {describe,it,expect,vi} from 'vitest'
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc:vi.fn()}}))
import {supabaseService} from '@/lib/supabase/service'
import {readRequestedChangeSource,isRequestedChangeBasisQualified} from '@/lib/ediel/production/requestedChangeSource'
import {deathStatusSendIssue} from '@/lib/ediel/prodat/prodatDeathStatusAuthority'
import {validateRulebookMessage} from '@/lib/ediel/rulebook/validator'
import {EdifactEnvelopeCodec} from '@/lib/ediel/core/edifactEnvelopeCodec'
import {createProdatRegisterEvidence} from '@/lib/ediel/prodat/prodatRegisterEvidence'
import {requestedChangeRegisterFacts} from '@/lib/ediel/production/requestedChangeSource'
import {renderProdat} from '@/lib/ediel/prodat/engine'
import {requestedChangeRenderInput} from '@/lib/ediel/intent/renderers/lifeEvent'
import type {RequestedChangeBasis} from '@/lib/ediel/production/requestedChangeSource'
const address={lines:['TEST ROAD 1','',''] as const,city:'TEST',postalCode:'12345',country:'SE',representation:{convention:'SOURCE',reference:'SYNTHETIC',mode:1 as const}}
const identity={id:'199001019999',qualifier:'SE1' as const,agency:'260' as const}
const basis=(variant:'E'|'F'|'G'):RequestedChangeBasis=>({status:'authorized',companyId:'company',environment:'production',eventId:'event',variant,eventKind:variant==='E'?'death':variant==='F'?'quarter_contract':'method_contract',supplyPeriodId:'supply',supplySourceMessageId:'source',supplyStateVersion:1,customerId:'customer',meteringPointId:'point',legalActorId:'actor',legalSenderId:'12345',legalReceiverId:'54321',pointId:'735999123456789012',identityAgency:'9',gridArea:'TES',brpEdielId:'99999',effectiveAt:'2026-10-01T12:00:00Z',sourceReference:'SYNTHETIC-EVENT',sourceVersion:'1',sourceDigest:'a'.repeat(64),invoiceeProfile:{meteringPointId:'735999123456789012',identityAgency:'9',endUser:{identity,address},invoicee:{identity,nameLines:['SYNTHETIC CUSTOMER'],address,availability:'available'},event:{state:'none',reference:'SYNTHETIC'},source:{kind:'caller_selection',companyId:'company',reference:'SYNTHETIC'}},customerIdentity:{id:'199001019999',qualifier:'SE1',agency:'260',name:'SYNTHETIC CUSTOMER',addressLines:['TEST ROAD 1'],city:'TEST',postalCode:'12345',country:'SE'}})
const wire=(v:'E'|'F'|'G')=>renderProdat(requestedChangeRenderInput({basis:basis(v),senderEdielId:'12345',receiverEdielId:'54321',applicationReference:'23-DDQ-PRODAT',interchangeReference:'DOC',transactionReference:'LI',messageVersion:'26A',generatedAt:new Date('2026-09-30T12:00Z')})).segments.join("'")
describe('probe',()=>{ it('dump',()=>{ for(const v of ['E','F','G'] as const){ const r=renderProdat(requestedChangeRenderInput({basis:basis(v),senderEdielId:'12345',receiverEdielId:'54321',applicationReference:'23-DDQ-PRODAT',interchangeReference:'DOC',transactionReference:'LI',messageVersion:'26A',generatedAt:new Date('2026-09-30T12:00Z')})); console.log('WIRE Z09'+v+' :: '+r.segments.join("'")+' ISSUES '+JSON.stringify(r.issues.map(i=>i.code))) } }) })
