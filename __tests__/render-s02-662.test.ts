import { it,expect,vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import Page from '@/app/admin/ediel/messages/[id]/page'
vi.mock('@/lib/admin/guards',()=>({requirePlatformAdminAccess:async()=>({userId:'abc'}),isPlatformAdminContext:()=>false}))
vi.mock('@/lib/tenant/scope',()=>({getOperationalCompanyScope:async()=>({companyId:'tenant'})}))
vi.mock('@/lib/tenant/liveAccess',()=>({getTenantLiveAccessForAdmin:async()=>({canUseLiveEdiel:true})}))
vi.mock('@/lib/ediel/inbound/businessAckReadModel',()=>({readBusinessAckStatusForDisplay:async()=>({messages:[],heldOriginalIds:[]}),businessAckStatusPresentation:()=>({state:'accepted',contrl:'positive',aperak:'positive',utiltsErr:'none'})}))
vi.mock('@/lib/ediel/config',()=>({resolveInboundAcceptedVersionsRuntime:async()=>null}))
vi.mock('@/lib/ediel/db',()=>({isAckEnqueueBlockedEvent:()=>false,getEdielMessageById:async()=>({id:'msg',company_id:'tenant',direction:'inbound',message_family:'UTILTS',message_code:'S02',environment:'test',created_at:'2026-11-02T13:00:00Z',ack_due_at:'2026-11-03T13:00:00Z',validation_report:{}}),listEdielMessageEvents:async()=>[{id:'e',ediel_message_id:'msg',company_id:'tenant',event_type:'validated',event_status:'warning',payload:{s02ConflictingSupplyIndices:[1,3]}}]}))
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
it('shows affected transactions after a positive acknowledgement in the issue list',async()=>{
 const html=renderToStaticMarkup(await Page({params:Promise.resolve({id:'msg'})}))
 expect(html.split('Avvikelser och dubbletter')[1]?.split('</section>')[0]).toContain('transaktion 2, 4. Ursprunglig tidsfrist gäller.')
})
