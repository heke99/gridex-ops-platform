import { it,expect,vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import Page from '@/app/admin/ediel/messages/[id]/page'
vi.mock('@/lib/admin/guards',()=>({requirePlatformAdminAccess:async()=>({userId:'abc'}),isPlatformAdminContext:()=>true}))
vi.mock('@/lib/tenant/scope',()=>({getOperationalCompanyScope:async()=>({companyId:'tenant'})}))
vi.mock('@/lib/tenant/liveAccess',()=>({getTenantLiveAccessForAdmin:async()=>({canUseLiveEdiel:true})}))
vi.mock('@/lib/ediel/inbound/businessAckReadModel',()=>({readBusinessAckStatusForDisplay:async()=>({messages:[],heldOriginalIds:[]}),businessAckStatusPresentation:()=>({state:'accepted',contrl:'positive',aperak:'positive',utiltsErr:'none'})}))
vi.mock('@/lib/ediel/config',()=>({resolveInboundAcceptedVersionsRuntime:async()=>null}))
const io=vi.hoisted(()=>({events:vi.fn(),report:vi.fn(),rpc:vi.fn()}))
// Keep the actual mail-check renderer. Its database read must not leave the unit test.
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc:io.rpc}}))
vi.mock('@/lib/ediel/db',()=>({isAckEnqueueBlockedEvent:()=>false,getEdielMessageById:async()=>({id:'msg',company_id:'tenant',direction:'inbound',message_family:'UTILTS',message_code:'S02',environment:'test',created_at:'2026-11-02T13:00:00Z',ack_due_at:'2026-11-03T13:00:00Z',validation_report:io.report() ?? {}}),listEdielMessageEvents:io.events}))
vi.mock('@/lib/ediel/prodatPortalReadiness',()=>({evaluateProdatPortalReadiness:()=>({checked:false})}))
vi.mock('@/lib/ediel/inboundCases',()=>({}))
vi.mock('@/lib/ediel/sendContextConsistency',()=>({}))
vi.mock('@/app/admin/ediel/actions',()=>({processEdielOperationalMessageAction:()=>null,cancelEdielMessageAction:()=>null, createAckDraftAction:()=>null,createNegativeUtiltsResponseAction:()=>null,deleteEdielMessageAction:()=>null,recalculateInboundAckAction:()=>null,sendEdielMessageAction:()=>null}))
vi.mock('@/components/admin/AdminHeader',()=>({default:()=>null}))
vi.mock('@/components/admin/ediel/ReceivedStructureReview',()=>({default:()=>null}))
vi.mock('@/components/admin/ediel/EdielTransportCopiesPanel',()=>({default:()=>null}))
vi.mock('@/components/admin/ediel/EdielDeliveryReportsPanel',()=>({default:()=>null}))
vi.mock('@/components/admin/ediel/EdielInboundCasesPanel',()=>({default:()=>null}))
vi.mock('@/components/admin/ediel/EdielSendButton',()=>({EdielSendButton:()=>null}))

const warning = {id:'e',ediel_message_id:'msg',company_id:'tenant',event_type:'validated',event_status:'warning',message:'Kontrollera strukturunderlag',payload:{s02ConflictingSupplyIndices:[3,1,1],s02UnavailableSupplyIndices:[0],s02UnmatchedAgreementIndices:[2]}}
async function render(event:unknown, unavailable=false){
 io.rpc.mockReset().mockResolvedValue(unavailable ? { data:null,error:{code:'08006'} }
   : { data:{mailChecks:{spf:'pass',dkim:'fail',dmarc:'pass',smime:'verified'}},error:null })
 io.events.mockResolvedValueOnce(event ? [event] : [])
 const html=renderToStaticMarkup(await Page({params:Promise.resolve({id:'msg'})}))
 expect(io.rpc).toHaveBeenCalledExactlyOnceWith('gridex_read_utilts_issuer_identity_authority_v1',{
  p_company_id:'tenant',p_message_id:'msg',
 })
 expect(html).toContain(unavailable ? 'Mejlkontrollerna kunde inte läsas.'
   : 'SPF godkänd · DKIM underkänd · DMARC godkänd · S/MIME verifierad')
 expect(html.split('Avvikelser och dubbletter')[1]).toContain('Alla händelser')
 const issues=html.split('Avvikelser och dubbletter')[1]?.split('Alla händelser')[0]
 expect(issues).toBeTruthy()
 return issues
}
it('behåller S02-varningen även när mejlkontrollerna inte kan läsas',async()=>{
 expect(await render(warning,true)).toContain('Kontrollera även avtalsträff för transaktion 3.')
})
it('visar i avvikelselistan även efter positiv ACK och samtidig strukturavvikelse',async()=>{
 const issues=await render(warning)
 expect(issues).toContain('Kontrollera strukturunderlag')
 expect(issues).toContain('Granska motstridiga bytesdatum omgående för transaktion 2, 4.')
 expect(issues).toContain('Bytesdatum kunde inte kontrolleras för transaktion 1.')
 expect(issues).toContain('Kontrollera även avtalsträff för transaktion 3.')
 expect(issues).toContain('Ursprunglig tidsfrist gäller.')
})
it.each([{company_id:'B'},{ediel_message_id:'wrong'},{payload:{s02ConflictingSupplyIndices:[-1]}}])('ignorerar annan källa eller orimligt index %j',async patch=>{
 expect(await render({...warning,...patch})).toContain('Inga avvikelser hittades')
})

it('visar endast hänvisade S02-transaktioner från sparad rapport när händelsen saknas', async()=>{
 io.report.mockReturnValueOnce({utiltsRuntime:{s02Review:{
  transactions:[{transactionIndex:1, internalReviewRequired:true, reason:'AV11', importAllowed:false}],
  s02ConflictingSupplyIndices:[1,999],s02UnavailableSupplyIndices:[0],
 }}})
 const issues=await render(null)
 expect(issues).toContain('Granska motstridiga bytesdatum omgående för transaktion 2.')
 expect(issues).not.toContain('1000')
 expect(issues).not.toContain('transaktion 1')
 expect(issues).not.toContain('Inga avvikelser hittades')
})
it('upprepar inte samma varning i rapport och händelse',async()=>{
 io.report.mockReturnValueOnce({utiltsRuntime:{s02Review:{
  transactions:[{transactionIndex:1,internalReviewRequired:true,reason:'AV11',importAllowed:false}],
  s02ConflictingSupplyIndices:[1],
 }}})
 const issues=await render(warning)
 expect(issues.match(/motstridiga bytesdatum/g)).toHaveLength(1)
})

const agreementReferral = { version: 1, sourceMessageId: 'msg', companyId: 'tenant', environment: 'test',
  transactionCount: 2, unmatched: [1] }
const agreementReview = { agreementReferral, matchedAgreementIndices: [0], transactions: [0, 1].map(transactionIndex =>
  ({ transactionIndex, internalReviewRequired: true, reason: 'AV11', importAllowed: false })) }

it('visar den sparade AV11-uppmaningen efter positiv ACK utan datumavvikelse eller event', async () => {
  io.report.mockReturnValueOnce({ utiltsRuntime: { s02Review: agreementReview } })
  const issues = await render(null)
  expect(issues).toContain('Kontrollera avtalsträff för transaktion 2.')
  expect(issues).not.toContain('bytesdatum')
  expect(issues).not.toContain('Ursprunglig tidsfrist gäller.')
})
it('visar enbart kvarvarande AV11-index vid delvis synlig händelse', async () => {
  io.report.mockReturnValueOnce({ utiltsRuntime: { s02Review: { ...agreementReview, matchedAgreementIndices: [],
    agreementReferral: { ...agreementReferral, unmatched: [0, 1] } } } })
  const issues = await render({ ...warning, payload: { s02UnmatchedAgreementIndices: [0] } })
  for (const number of [1, 2]) expect(issues.split('avtalsträff för transaktion ' + number + '.')).toHaveLength(2)
})
it.each([
  { agreementReferral: undefined }, { agreementReferral: { ...agreementReferral, version: 2 } },
  { agreementReferral: { ...agreementReferral, companyId: 'other' } },
  { agreementReferral: { ...agreementReferral, sourceMessageId: 'other' } },
  { agreementReferral: { ...agreementReferral, environment: 'production' } },
  { agreementReferral: { ...agreementReferral, transactionCount: 1 } },
  { agreementReferral: { ...agreementReferral, unmatched: [1, 1] } },
  { matchedAgreementIndices: [1] }, { matchedAgreementIndices: [] },
  { transactions: [], priorDateHoldIndices: [1] },
  { transactions: agreementReview.transactions.map(row => ({ ...row, importAllowed: true })) },
])('härleder ingen avtalsträff ur ofullständig eller motstridig rapport %j', async patch => {
  io.report.mockReturnValueOnce({ utiltsRuntime: { s02Review: { ...agreementReview, ...patch } } })
  expect(await render(null)).not.toContain('avtalsträff')
})

it.each([
  { company_id: null }, { company_id: ' ' }, { resolved_company_id: 'other' },
  { environment: undefined }, { direction: 'outbound' }, { message_code: 'S07' },
])('kräver rätt meddelandekontext för sparad AV11-varning %j', async patch => {
  const { missingS02DateWarning } = await import('@/lib/ediel/operations/s02SwitchWarning')
  expect(missingS02DateWarning({
    id: 'msg', company_id: 'tenant', direction: 'inbound', message_family: 'UTILTS', message_code: 'S02',
    environment: 'test', validation_report: { utiltsRuntime: { s02Review: agreementReview } }, ...patch,
  }, [])).toBeNull()
})
