import { beforeEach, expect, it, vi } from 'vitest'
import { ensureGridOwnerInformationRequest } from '@/lib/energy/gridOwnerRequests'
import { dispatchFacilityLookupEdifact } from '@/lib/customer-operations/facilityLookupEdifactDispatch'

type Row = Record<string, unknown>
const company = '00000000-0000-4000-8000-000000000001'
const other = '00000000-0000-4000-8000-000000000002'
const owner = '00000000-0000-4000-8000-000000000003'
const platform = '00000000-0000-4000-8000-000000000004'
const input = {companyId:company,gridOwnerId:owner,gridAreaCode:'ABC'}
const contact = {id:'local',grid_owner_id:owner,grid_area_code:'ABC',company_id:company,channel:'email'}
const request = {id:'request',company_id:company,grid_owner_id:owner,grid_area_code:'ABC',
  status:'ready_to_send',channel:'ediel',customer_id:'customer',customer_site_id:'site',request_type:'facility_lookup'}
const io = vi.hoisted(()=>({
  approved:vi.fn(), rpc:vi.fn(), readiness:vi.fn(), resolve:vi.fn(), outbound:vi.fn(), intent:vi.fn(), queue:vi.fn(),
  rows:[] as Row[], inserted:[] as Row[], patches:[] as string[], past:null as Row|null,
  seen:[] as URL[], count:null as number|null, previous:null as Row|null,
}))

// Real PostgREST client with an in-memory fetch port only. Return unrelated rows
// too, so both the database filters and the in-process scope checks are exercised.
vi.mock('@/lib/supabase/service',async()=>{
  const {createClient} = await import('@supabase/supabase-js')
  return {supabaseService:createClient('https://unit.invalid','synthetic',{
    auth:{persistSession:false,autoRefreshToken:false},
    global:{fetch:async(url,init)=>{
      const u = new URL(String(url))
      io.seen.push(u)
      const table = u.pathname.split('/').at(-1)!
      if (init?.method === 'PATCH') {
        io.patches.push(table)
        return new Response(null,{status:204})
      }
      if (table === 'grid_owner_information_requests') {
        if (init?.method === 'POST') {
          const value = JSON.parse(String(init.body))
          io.inserted.push(value)
          return Response.json({id:'created',...value})
        }
        if (u.searchParams.get('id')) return Response.json([request])
        return Response.json(io.previous && !u.searchParams.has('channel') ? [io.previous] : [])
      }
      if (table === 'grid_owner_contact_routes') {
        return Response.json(io.rows,{headers:{'Content-Range':'*/'+(io.count ?? io.rows.length)}})
      }
      if (table === 'platform_actor_identifiers') return Response.json([])
      if (table === 'outbound_requests') return Response.json(io.past ? [io.past] : [])
      if (table === 'platform_grid_owners') {
        if (u.searchParams.get('select')?.includes('platform_market_actor_id')) {
          return Response.json({code:'42703',message:'column does not exist'},{status:400})
        }
        return Response.json(u.searchParams.has('ops_grid_owner_id') ?
          [{id:platform,ops_grid_owner_id:owner,name:'Sjö Elnät',ediel_id:'77777',is_active:true}] : [])
      }
      throw Error('Unexpected database call '+table)
    }},
  })}
})
vi.mock('@/lib/supabase/tenantDb',()=>({tenantDb:(companyId:string)=>({companyId,unscoped:()=>({rpc:io.rpc})})}))
vi.mock('@/lib/ediel/core/applicationReferenceResolver',()=>({resolveApplicationReference:vi.fn()}))
vi.mock('@/lib/energy/resolver',()=>({normaliseGridAreaCode:(v?:string)=>v?.trim().toUpperCase() ?? null}))
vi.mock('@/lib/ediel/gridOwnerBusinessApproval',()=>({evaluateGridOwnerBusinessApproval:io.approved}))
vi.mock('@/lib/ediel/prodat/z01OriginalReplay',()=>({readZ01OriginalForRequest:async()=>null}))
vi.mock('@/lib/ediel/prodat/z01WireReferences',()=>({allocateZ01WireReferences:()=>({})}))
vi.mock('@/lib/cis/db',()=>({createOutboundRequest:io.outbound}))
vi.mock('@/lib/customer-operations/customerProcessRouteReadiness',()=>({evaluateCustomerProcessRouteReadiness:io.readiness}))
vi.mock('@/lib/customers/customerOperationEvents',()=>({emitCustomerOperationEvent:vi.fn()}))
vi.mock('@/lib/ediel/core/kernel',()=>({resolveCanonicalOutboundContext:io.resolve}))
vi.mock('@/lib/ediel/flows/shared',()=>({resolveOutboundRuntimeEnvironment:vi.fn()}))
vi.mock('@/lib/ediel/intent/intentEngine',()=>({createEdielMessageIntent:io.intent}))
vi.mock('@/lib/ediel/intent/renderGateway',()=>({renderAndQueueFacilityLookupZ01:io.queue}))
vi.mock('@/lib/ediel/intent/tenantStatusTranslator',()=>({translateBlockingReasonsForTenant:()=>''}))
vi.mock('@/lib/ediel/intent/renderers/facilityLookupZ01',()=>({FACILITY_LOOKUP_APPLICATION_REFERENCE:'synthetic'}))
vi.mock('@/lib/ediel/outbox/legacyOutboundBridge',()=>({markLegacyOutboundSupersededByIntent:vi.fn()}))

const context = () => ({
  companyId:company,environment:'production',receiverEdielId:'77777',
  route:{id:'route',company_id:company,grid_owner_id:owner},
  routeRuntime:{company_id:company,communication_route_id:'route',route_profile_id:'profile',receiver_ediel_id:'77777'},
})
const dispatch = (environment:'test'|'production'='production') => dispatchFacilityLookupEdifact({
  companyId:company, requestId:request.id,actorUserId:'admin',environment,
})
beforeEach(()=>{
  vi.resetAllMocks()
  io.rows=[]; io.patches=[]; io.inserted=[]; io.seen=[]; io.previous=null; io.count=null; io.past=null
  io.rpc.mockResolvedValue({data:[{id:owner,edielId:'77777',name:'Sjö Elnät'}],error:null})
  io.approved.mockResolvedValue({businessProductionApproved:false,blockers:[]})
  io.readiness.mockResolvedValue({ready:true,communicationRouteId:'route',routeProfileId:'profile',blockers:[]})
  io.resolve.mockResolvedValue(context())
  io.outbound.mockResolvedValue({id:'outbound',status:'queued'})
  io.intent.mockResolvedValue({id:'intent'})
  io.queue.mockResolvedValue({status:'queued',message:{id:'message',communication_route_id:'route'}})
})

it('binds the OPS owner before choosing one matching contact, regardless of order',async()=>{
  io.rows=[{...contact,company_id:other,id:'other'}, {...contact,grid_owner_id:platform,id:'platform'},contact]
  expect(await ensureGridOwnerInformationRequest(input)).toMatchObject({routeId:'local',channel:'email'})
  expect(io.inserted).toMatchObject([{company_id:company,grid_owner_id:owner,contact_route_id:'local'}])
  const filter = io.seen.find(url=>url.pathname.endsWith('/grid_owner_contact_routes'))!.searchParams
  expect(filter.get('grid_owner_id')).toBe('eq.'+owner)
  expect(filter.get('or')).toContain(company)
  expect(io.rpc).toHaveBeenCalledWith('ediel_verified_intake_grid_owners_v1',{p_company_id:company,p_grid_owner_id:owner})
})

it('allows an owner-specific shared contact without an area restriction',async()=>{
  io.rows=[{...contact,company_id:null,grid_area_code:null}]
  expect(await ensureGridOwnerInformationRequest(input)).toMatchObject({channel:'email',routeId:'local'})
})

it.each([{company_id:other},{grid_owner_id:platform},{grid_owner_id:null},{grid_area_code:'XYZ'}])(
  'never takes a non-matching first contact %o',async wrong=>{
    io.rows=[{...contact,...wrong}]
    expect(await ensureGridOwnerInformationRequest(input)).toMatchObject({status:'draft',channel:'manual',routeId:null})
    expect(io.inserted[0].contact_route_id).toBeNull()
  })

it.each(['partial','ambiguous'])('holds %s contact results without falling through to an actor',async kind=>{
  io.rows=[contact]
  if (kind==='partial') io.count=2
  else io.rows.push({...contact,id:'competing'})
  expect(await ensureGridOwnerInformationRequest(input)).toMatchObject({status:'needs_review',requestId:null})
  expect(io.inserted).toEqual([])
  expect(io.seen.some(u=>u.pathname.includes('platform_actor'))).toBe(false)
})

it('does not grant Ediel readiness from a contact alone',async()=>{
  io.rows=[{...contact,channel:'ediel',auto_send_allowed:true}]
  expect(await ensureGridOwnerInformationRequest(input)).toMatchObject({status:'needs_review',channel:'ediel'})
  expect(io.inserted[0].metadata).toMatchObject({auto_send_allowed:false})
})

it('does not upgrade another network’s existing request',async()=>{
  io.previous={...request,grid_owner_id:platform}
  expect(await ensureGridOwnerInformationRequest({...input,customerSiteId:'site'})).toMatchObject({status:'needs_review'})
  expect(io.patches).toEqual([])
})

it('does not re-use an old contact which is no longer the verified match',async()=>{
  io.rows=[contact]
  io.previous={...request,contact_route_id:'old-contact'}
  expect(await ensureGridOwnerInformationRequest({...input,customerSiteId:'site'})).toMatchObject({
    status:'needs_review',warnings:['grid_owner_contact_route_changed'],
  })
  expect(io.patches).toEqual([])
})

it('does not select a contact when an area has no verified owner',async()=>{
  io.rows=[contact]
  expect(await ensureGridOwnerInformationRequest({...input,gridOwnerId:null})).toMatchObject({status:'needs_review'})
  expect(io.inserted).toEqual([])
  expect(io.seen).toEqual([])
})

it('keeps test dispatch in the OPS namespace and reads only existing platform columns',async()=>{
  expect(await dispatch('test')).toMatchObject({status:'queued'})
  expect(io.resolve).toHaveBeenCalledWith(expect.objectContaining({gridOwner:expect.objectContaining({id:owner,ediel_id:'77777'})}))
  expect(io.rpc).not.toHaveBeenCalled()
})

it('requires the tenant decision for the same OPS owner and destination in production',async()=>{
  expect(await dispatch()).toMatchObject({status:'queued'})
  expect(io.rpc).toHaveBeenCalledWith('ediel_verified_intake_grid_owners_v1',{p_company_id:company,p_grid_owner_id:owner})
  expect(io.resolve).toHaveBeenCalledWith(expect.objectContaining({gridOwner:expect.objectContaining({id:owner})}))
  expect(io.intent).toHaveBeenCalledWith(expect.objectContaining({companyId:company,receiverEdielId:'77777'}))
  expect(io.queue).toHaveBeenCalledOnce()
})

it.each(['owner','company','route','receiver','profile','repair'])('blocks %s mismatch before creating a request or intent',async kind=>{
  const current=context()
  if (kind==='owner') io.rpc.mockResolvedValue({data:[{id:platform,edielId:'77777',name:'Other'}],error:null})
  if (kind==='company') current.route.company_id=other
  if (kind==='route') current.route.grid_owner_id=platform
  if (kind==='receiver') current.receiverEdielId='77778'
  if (kind==='profile') current.routeRuntime.receiver_ediel_id='77778'
  if (kind==='repair') io.past={id:'legacy',communication_route_id:'wrong'}
  io.resolve.mockResolvedValue(current)
  expect(await dispatch()).toMatchObject({status:'blocked',blockerCode:'facility_lookup_owner_route_mismatch'})
  expect(io.outbound).not.toHaveBeenCalled()
  expect(io.intent).not.toHaveBeenCalled()
  expect(io.queue).not.toHaveBeenCalled()
  expect(io.patches).toEqual(['grid_owner_information_requests'])
})
