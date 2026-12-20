import { it,expect,vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import Page from '@/app/admin/ediel/messages/[id]/page'
vi.mock('@/lib/admin/guards',()=>({requirePlatformAdminAccess:async()=>({userId:'abc'}),isPlatformAdminContext:()=>true}))
vi.mock('@/lib/tenant/scope',()=>({getOperationalCompanyScope:async()=>({companyId:'tenant'})}))
vi.mock('@/lib/tenant/liveAccess',()=>({getTenantLiveAccessForAdmin:async()=>({canUseLiveEdiel:true})}))
vi.mock('@/lib/ediel/inbound/businessAckReadModel',()=>({readBusinessAckStatusForDisplay:async()=>({messages:[],heldOriginalIds:[]}),businessAckStatusPresentation:()=>({state:'accepted',contrl:'positive',aperak:'positive',utiltsErr:'none'})}))
vi.mock('@/lib/ediel/config',()=>({resolveInboundAcceptedVersionsRuntime:async()=>null}))
const io=vi.hoisted(()=>({events:vi.fn(),report:vi.fn()}))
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
async function render(event:unknown){
 io.events.mockResolvedValueOnce(event ? [event] : [])
 const html=renderToStaticMarkup(await Page({params:Promise.resolve({id:'msg'})}))
 const issues=html.split('Avvikelser och dubbletter')[1]?.split('Alla events')[0]
 expect(issues).toBeTruthy()
 return issues
}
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
