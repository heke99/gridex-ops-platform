import { beforeEach, expect, it, vi } from 'vitest'
import { currentActorProfiles, processActorRole, operationalProfileRole } from '@/lib/ediel/core/marketRole'
import { resolveApplicationReferenceForProcess } from '@/lib/ediel/intent/applicationReferencePolicy'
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
const site = {id:'site',company_id:company,customer_id:'customer',grid_owner_id:owner,
  grid_owner_ediel_id:'77777',grid_area_code:'ABC',resolution_status:'manual_verified'}
const mapped = {id:platform,ops_grid_owner_id:owner,is_active:true,ediel_id:'77777'}
const area = {grid_area_code:'ABC',grid_owner_id:platform,is_active:true,platform_grid_owners:mapped}
const fullInput = {...input,customerId:'customer',customerSiteId:'site',priceArea:'SE2'}
const manual = {...request,channel:'manual_email',status:'draft',dispatch_status:'not_started',
  grid_area_code:null,updated_at:'2026-01-02T00:00:00Z'}
const io = vi.hoisted(()=>({
  onRequestInsert:vi.fn(), onRequestPatch:vi.fn(), original:vi.fn(), event:vi.fn(), approved:vi.fn(), rpc:vi.fn(), readiness:vi.fn(), resolve:vi.fn(), outbound:vi.fn(), intent:vi.fn(), queue:vi.fn(),
  stored:[] as Row[], competing:[] as Row[], current:{} as Row, sites:[] as Row[],areas:[] as Row[],manual:[] as Row[],updates:[] as Row[],
  rows:[] as Row[], inserted:[] as Row[], patches:[] as string[], past:null as Row|null,
  seen:[] as URL[], count:null as number|null, previous:null as Row|null,
}))

// Real PostgREST client with an in-memory fetch port only. Return unrelated rows
// too, so both the database filters and the in-process scope checks are exercised.
vi.mock('@/lib/supabase/service',async()=>{
  const {createClient} = await import('@supabase/supabase-js')
  const client = createClient('https://unit.invalid','synthetic',{
    auth:{persistSession:false,autoRefreshToken:false},
    global:{fetch:async(url,init)=>{
      const u = new URL(String(url))
      io.seen.push(u)
      const table = u.pathname.split('/').at(-1)!
      if (init?.method === 'PATCH') {
        io.patches.push(table)
        io.updates.push(JSON.parse(String(init.body)))
        if (table === 'grid_owner_information_requests') {
          const response=io.onRequestPatch(io.updates.at(-1),u.searchParams)
          if (response) return response
        }
        return new Response(null,{status:204})
      }
      if (table === 'grid_owner_information_requests') {
        if (init?.method === 'POST') {
          const value = JSON.parse(String(init.body))
          io.inserted.push(value)
          const response=io.onRequestInsert(value)
          if (response) return response
          return Response.json({id:'created',...value})
        }
        if (u.searchParams.get('id')) return Response.json([io.current])
        if (u.searchParams.has('channel')) return Response.json(io.manual,{headers:{'Content-Range':'*/'+io.manual.length}})
        return Response.json(io.previous ? [io.previous] : [])
      }
      if (table === 'customer_sites') return Response.json(io.sites)
      if (table === 'platform_grid_areas') return Response.json(io.areas,{headers:{'Content-Range':'*/'+io.areas.length}})
      if (table === 'grid_owner_contact_routes') {
        return Response.json(io.rows,{headers:{'Content-Range':'*/'+(io.count ?? io.rows.length)}})
      }
      if (table === 'platform_actor_identifiers') return Response.json([])
      if (table === 'outbound_requests') return Response.json(io.past ? [io.past,...io.competing] : [])
      if (table === 'ediel_message_intents') return Response.json(io.stored)
      if (table === 'platform_grid_owners') {
        if (u.searchParams.get('select')?.includes('platform_market_actor_id')) {
          return Response.json({code:'42703',message:'column does not exist'},{status:400})
        }
        return Response.json(u.searchParams.has('ops_grid_owner_id') ?
          [{id:platform,ops_grid_owner_id:owner,name:'Sjö Elnät',ediel_id:'77777',is_active:true}] : [])
      }
      throw Error('Unexpected database call '+table)
    }},
  })
  // tenantDb är den riktiga, så bolagsfiltret når databasanropet.
  return {supabaseService:Object.assign(client,{rpc:io.rpc})}
})
vi.mock('@/lib/energy/resolver',()=>({normaliseGridAreaCode:(v?:string)=>v?.trim().toUpperCase() ?? null}))
vi.mock('@/lib/ediel/gridOwnerBusinessApproval',()=>({evaluateGridOwnerBusinessApproval:io.approved}))
vi.mock('@/lib/ediel/prodat/z01OriginalReplay',()=>({readZ01OriginalForRequest:io.original}))
vi.mock('@/lib/ediel/prodat/z01WireReferences',()=>({allocateZ01WireReferences:()=>({})}))
vi.mock('@/lib/cis/db',()=>({createOutboundRequest:io.outbound}))
vi.mock('@/lib/customer-operations/customerProcessRouteReadiness',()=>({evaluateCustomerProcessRouteReadiness:io.readiness}))
vi.mock('@/lib/customers/customerOperationEvents',()=>({emitCustomerOperationEvent:io.event}))
vi.mock('@/lib/ediel/core/kernel',()=>({resolveCanonicalOutboundContext:io.resolve}))
vi.mock('@/lib/ediel/flows/shared',()=>({resolveOutboundRuntimeEnvironment:vi.fn()}))
vi.mock('@/lib/ediel/intent/intentEngine',()=>({createEdielMessageIntent:io.intent}))
vi.mock('@/lib/ediel/intent/renderGateway',()=>({renderAndQueueFacilityLookupZ01:io.queue}))
vi.mock('@/lib/ediel/intent/tenantStatusTranslator',()=>({translateBlockingReasonsForTenant:()=>''}))
vi.mock('@/lib/ediel/intent/renderers/facilityLookupZ01',async()=>{
  const policy = await import('@/lib/ediel/intent/applicationReferencePolicy')
  return {FACILITY_LOOKUP_APPLICATION_REFERENCE:policy.resolveApplicationReferenceForProcess('facility_lookup')}
})
vi.mock('@/lib/ediel/outbox/legacyOutboundBridge',()=>({markLegacyOutboundSupersededByIntent:vi.fn()}))

const context = () => ({
  companyId:company,environment:'production',senderEdielId:'sender',receiverEdielId:'77777',
  route:{id:'route',company_id:company,grid_owner_id:owner},
  routeRuntime:{company_id:company,communication_route_id:'route',route_profile_id:'profile',receiver_ediel_id:'77777'},
})
const dispatch = (environment:'test'|'production'='production') => dispatchFacilityLookupEdifact({
  companyId:company, requestId:request.id,actorUserId:'admin',environment,
})
beforeEach(()=>{
  vi.resetAllMocks()
  io.original.mockResolvedValue(null)
  io.stored=[]; io.competing=[]; io.current=request; io.sites=[site]; io.areas=[area]; io.manual=[]; io.updates=[]
  io.rows=[]; io.patches=[]; io.inserted=[]; io.seen=[]; io.previous=null; io.count=null; io.past=null
  io.rpc.mockResolvedValue({data:[{id:owner,edielId:'77777',name:'Sjö Elnät'}],error:null})
  io.approved.mockResolvedValue({businessProductionApproved:false,blockers:[]})
  io.readiness.mockResolvedValue({ready:true,communicationRouteId:'route',routeProfileId:'profile',blockers:[]})
  io.resolve.mockResolvedValue(context())
  io.outbound.mockImplementation(async ({operationId})=>({...legacy,operation_id:operationId}))
  io.intent.mockImplementation(async value=>({...value,id:'intent',outboxStatus:'not_queued'}))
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

function approveLookup() {
  io.approved.mockResolvedValue({
    businessProductionApproved:true,blockers:[],communicationRouteId:'route',edielRouteProfileId:'profile',
    routeReadiness:{company_id:company,grid_owner_id:owner,grid_owner_ediel_id:'77777'},
  })
}

it('only supplements missing fields on an unsent manual request for the same verified owner',async()=>{
  io.manual=[manual]
  expect(await ensureGridOwnerInformationRequest(fullInput)).toMatchObject({warnings:['manual_request_in_progress']})
  expect(io.inserted).toEqual([])
  expect(io.updates).toEqual([{price_area:'SE2',grid_area_code:'ABC',updated_at:expect.any(String)}])
  const filter = io.seen.at(-1)!.searchParams
  for (const [k,v] of Object.entries({company_id:company,customer_site_id:'site',grid_owner_id:owner,
    updated_at:manual.updated_at,status:'draft',channel:'manual_email'})) {
    expect(filter.get(k)).toBe('eq.'+v)
  }
  expect(filter.get('sent_at')).toBe('is.null')
})

it.each(['unknown','conflict','unverified','unavailable','area','mapping','sent','sent-time','queued','multiple','missing-input'])(
  'keeps a manual request untouched and prevents parallel requests for %s',async kind=>{
    io.manual=[manual]
    if (kind==='unknown') io.manual=[{...manual,grid_owner_id:null}]
    if (kind==='conflict') io.manual=[{...manual,grid_owner_id:other}]
    if (kind==='unverified') io.rpc.mockResolvedValue({data:[],error:null})
    if (kind==='unavailable') io.rpc.mockRejectedValue(Error('verification unavailable'))
    if (kind==='area') io.manual=[{...manual,grid_area_code:'XYZ'}]
    if (kind==='mapping') io.areas=[{...area,platform_grid_owners:{...mapped,ops_grid_owner_id:other}}]
    if (kind==='sent') io.manual=[{...manual,status:'manual_email_sent'}]
    if (kind==='sent-time') io.manual=[{...manual,sent_at:manual.updated_at}]
    if (kind==='queued') io.manual=[{...manual,dispatch_status:'queued'}]
    if (kind==='multiple') io.manual.push({...manual,id:'duplicate'})
    const lookup = kind==='missing-input' ? {...fullInput,gridOwnerId:null,gridAreaCode:null} : fullInput
    expect(await ensureGridOwnerInformationRequest(lookup)).toMatchObject({status:'skipped',warnings:['manual_request_in_progress']})
    expect(io.patches).toEqual([])
    expect(io.inserted).toEqual([])
    expect(io.approved).not.toHaveBeenCalled()
  })

it('holds a previously ready Ediel request if approval has lapsed',async()=>{
  io.previous=request
  expect(await ensureGridOwnerInformationRequest(fullInput)).toMatchObject({
    status:'needs_review',requestId:null,warnings:['grid_owner_route_not_ready'],
  })
  expect(io.patches).toEqual([])
  expect(io.inserted).toEqual([])
})

it.each(['other-owner','area-identity','other-actor','two-areas','inactive','expired','another-company','another-site','another-customer','site-area'])(
  'does not use a valid route if the current site or area fails verification for %s',async kind=>{
    approveLookup()
    if (kind==='other-owner') io.areas=[{...area,platform_grid_owners:{...mapped,ops_grid_owner_id:other}}]
    if (kind==='area-identity') io.areas=[{...area,grid_owner_id:other}]
    if (kind==='other-actor') io.areas=[{...area,platform_grid_owners:{...mapped,ediel_id:'77778'}}]
    if (kind==='two-areas') io.areas.push(area)
    if (kind==='inactive') io.areas=[{...area,platform_grid_owners:{...mapped,is_active:false}}]
    if (kind==='expired') io.areas=[{...area,valid_to:'2020-01-01'}]
    if (kind==='another-company') io.sites=[{...site,company_id:other}]
    if (kind==='another-site') io.sites=[{...site,id:'different'}]
    if (kind==='another-customer') io.sites=[{...site,customer_id:'different'}]
    if (kind==='site-area') io.sites=[{...site,grid_area_code:'XYZ'}]
    expect(await ensureGridOwnerInformationRequest(fullInput)).toMatchObject({
      status:'needs_review',warnings:['grid_owner_facility_mismatch'],
    })
    expect(io.inserted).toEqual([])
    expect(io.patches).toEqual([])
  })

it.each(['site','area','repair'])('rechecks the %s before the production queue',async kind=>{
  approveLookup()
  expect(await ensureGridOwnerInformationRequest(fullInput)).toMatchObject({status:'ready_to_send',channel:'ediel'})
  expect(io.inserted).toMatchObject([{grid_owner_id:owner,customer_site_id:'site',communication_route_id:'route'}])
  if (kind==='repair') io.past={id:'legacy',communication_route_id:'route'}
  if (kind==='area') io.areas=[{...area,platform_grid_owners:{...mapped,ops_grid_owner_id:other}}]
  else io.sites=[{...site,grid_owner_id:other}]
  expect(await dispatch()).toMatchObject({status:'blocked',blockerCode:'facility_lookup_owner_route_mismatch'})
  expect(io.outbound).not.toHaveBeenCalled()
  expect(io.intent).not.toHaveBeenCalled()
  expect(io.queue).not.toHaveBeenCalled()
  expect(io.patches).toEqual(['grid_owner_information_requests'])
})

it('selects only the supplier profile when both production roles are active',async()=>{
  const profiles=currentActorProfiles(['energy_service_company','electricity_supplier'].map(actor_role=>({
    company_id:company,actor_role,is_active:true,
  })),2,company)
  expect(profiles).toHaveLength(2)
  io.resolve.mockImplementation(({applicationReference})=>{
    const role=processActorRole(applicationReference)
    const matching=profiles.filter(profile=>!role || operationalProfileRole(profile)===role)
    if (matching.length!==1) throw Error('ambiguous_active_tenant_ediel_actor_setting')
    expect(matching[0].actor_role).toBe('electricity_supplier')
    return {...context(),applicationReference}
  })
  expect(await dispatch()).toMatchObject({status:'queued'})
  const applicationReference=resolveApplicationReferenceForProcess('facility_lookup')
  expect(io.resolve).toHaveBeenCalledWith(expect.objectContaining({applicationReference}))
  expect(io.intent).toHaveBeenCalledWith(expect.objectContaining({applicationReference}))
  expect(io.queue).toHaveBeenCalledOnce()
})

it.each(['retained-area','cleared-site','cleared-request','repair','repair-no-area'])(
  'blocks an old production request after the site loses its owner (%s)',async kind=>{
    approveLookup()
    expect(await ensureGridOwnerInformationRequest(fullInput)).toMatchObject({status:'ready_to_send'})
    io.sites=[{...site,grid_owner_id:null,grid_owner_ediel_id:null,facility_data_verified_at:null,
      grid_area_code:kind==='retained-area' ? 'ABC' : null,resolution_status:'facility_data_requested'}]
    if (kind==='cleared-request' || kind==='repair-no-area') io.current={...request,grid_area_code:null}
    if (kind.startsWith('repair')) io.past={id:'legacy',communication_route_id:'route'}
    expect(await dispatch()).toMatchObject({status:'blocked',blockerCode:'facility_lookup_owner_route_mismatch'})
    expect(io.outbound).not.toHaveBeenCalled()
    expect(io.intent).not.toHaveBeenCalled()
    expect(io.queue).not.toHaveBeenCalled()
    expect(io.patches).toEqual(['grid_owner_information_requests'])
  })

it('checks the current site area when the older request has no area',async()=>{
  io.current={...request,grid_area_code:null}
  io.areas=[{...area,platform_grid_owners:{...mapped,ops_grid_owner_id:other}}]
  expect(await dispatch()).toMatchObject({status:'blocked',blockerCode:'facility_lookup_owner_route_mismatch'})
  expect(io.outbound).not.toHaveBeenCalled()
  expect(io.intent).not.toHaveBeenCalled()
  expect(io.queue).not.toHaveBeenCalled()
})

const legacy = {
  id:'outbound',company_id:company,customer_id:'customer',site_id:'site',customer_site_id:null,
  grid_owner_id:owner,receiver_ediel_id:'77777',communication_route_id:'route',ediel_route_profile_id:'profile',
  source_id:request.id,source_type:'manual',request_type:'customer_masterdata',operation_id:'operation',
  payload:{environment:'production'},status:'queued',
}
function repair() {
  io.current={...request,status:'waiting_response',outbound_request_id:'outbound',operation_id:'operation'}
  io.past=legacy
}

it('repairs one matching request after checking the actual persisted intent, before any outbound patch',async()=>{
  repair()
  expect(await dispatch()).toMatchObject({status:'queued',operationId:'operation'})
  expect(io.outbound).not.toHaveBeenCalled()
  const original=io.intent.mock.calls[0][0]
  io.stored=[{...original,id:'intent',outboxStatus:'not_queued'}]
  io.patches=[]; io.queue.mockClear()
  expect(await dispatch()).toMatchObject({status:'queued',operationId:'operation'})
  expect(io.queue).toHaveBeenCalledOnce()
  const filter=io.seen.find(url=>url.pathname.endsWith('/ediel_message_intents'))!.searchParams
  expect(filter.get('company_id')).toBe('eq.'+company)
  expect(filter.get('environment')).toBe('eq.production')
  expect(filter.get('idempotency_key')).toBe('eq.'+original.idempotencyKey)
})

it.each(['customer_id','site_id','customer_site_id','grid_owner_id','receiver_ediel_id','receiver_sub_address',
  'operation_id','source_id','grid_owner_information_request_id','ediel_route_profile_id','company_id',
  'sent_at','different-outbound','no-outbound','two-candidates','environment','payload-operation','response-request'])(
  'rejects a conflicting old outbound with the same route (%s)',async kind=>{
    repair()
    if (kind==='different-outbound') io.current={...io.current,outbound_request_id:'different'}
    else if (kind==='no-outbound') io.past=null
    else if (kind==='two-candidates') io.competing=[{...legacy,id:'duplicate'}]
    else if (kind==='environment') io.past={...legacy,payload:{environment:'test'}}
    else if (kind==='payload-operation') io.past={...legacy,payload:{...legacy.payload,operation_id:'other'}}
    else if (kind==='response-request') io.past={...legacy,response_payload:{gridOwnerInformationRequestId:'other'}}
    else io.past={...legacy,[kind]:'different'}
    expect(await dispatch()).toMatchObject({status:'blocked'})
    expect(io.patches).toEqual(['grid_owner_information_requests'])
    expect(io.outbound).not.toHaveBeenCalled()
    expect(io.intent).not.toHaveBeenCalled()
    expect(io.queue).not.toHaveBeenCalled()
  })

it.each(['customerId','customerSiteId','gridOwnerInformationRequestId','operationId','communicationRouteId',
  'routeProfileId','receiverEdielId','receiverSubaddress','outboundRequestId','companyId','environment',
  'applicationReference','outboxStatus','gridOwnerId','duplicate'])(
  'rejects the old intent before lifecycle changes with the same idempotency key (%s)',async kind=>{
    repair()
    expect(await dispatch()).toMatchObject({status:'queued'})
    const saved={...io.intent.mock.calls[0][0],id:'intent',outboxStatus:'not_queued'}
    io.stored=kind==='duplicate' ? [saved,saved] : kind==='gridOwnerId'
      ? [{...saved,payload:{...saved.payload,gridOwnerId:'different'}}] : [{...saved,[kind]:'different'}]
    io.patches=[]; io.queue.mockClear(); io.intent.mockClear()
    expect(await dispatch()).toMatchObject({status:'blocked'})
    expect(io.patches).toEqual(['grid_owner_information_requests'])
    expect(io.intent).not.toHaveBeenCalled()
    expect(io.queue).not.toHaveBeenCalled()
  })

it.each(['returned-outbound','returned-intent','returned-intent-repair'])(
  'rechecks the winning row before queueing (%s)',async kind=>{
    if (kind==='returned-intent-repair') repair()
    if (kind==='returned-outbound') io.outbound.mockImplementation(async ({operationId})=>({
      ...legacy,customer_id:'different',operation_id:operationId,
    }))
    else io.intent.mockImplementation(async value=>({...value,id:'intent',receiverEdielId:'different',outboxStatus:'not_queued'}))
    expect(await dispatch()).toMatchObject({status:'blocked'})
    expect(io.queue).not.toHaveBeenCalled()
    expect(io.patches).toEqual(['grid_owner_information_requests'])
  })

it.each(['winner','missing','ambiguous','changed-owner','other-profile','repair','outbound','already-rendered','locked-operation'])(
  'never overwrites a concurrent Z01 winner and only returns a proven original (%s)',async kind=>{
    if(kind==='repair') repair()
    const winner={...request,status:'waiting_response',dispatch_status:'queued',ediel_message_id:'message',
      operation_id:'operation',communication_route_id:'route',ediel_route_profile_id:'profile',outbound_request_id:'outbound',
      grid_owner_id:kind==='changed-owner' ? platform : owner,metadata:{ediel_message_id:'message',preserve:true}}
    const publishWinner=()=>{
      io.current=winner
      if(kind==='ambiguous') io.original.mockRejectedValue(new Error('z01_original_source_ambiguous'))
      else if(kind!=='missing') io.original.mockResolvedValue({outbound:legacy,message:{
        id:'message',communication_route_id:'route',route_profile_id:kind==='other-profile'?'other':'profile',
        source_operation_id:'operation',receiver_ediel_id:'77777',
      }})
    }
    if(kind==='outbound')io.outbound.mockImplementation(async()=>{publishWinner();return legacy})
    else io.intent.mockImplementation(async value=>{
      publishWinner()
      if(kind==='already-rendered') return {...value,id:'intent',edielMessageId:'message',outboxStatus:'queued'}
      throw new Error('facility_lookup_intent_source_conflict')
    })
    const result=kind==='locked-operation' ? await dispatchFacilityLookupEdifact({
      companyId:company,requestId:request.id,actorUserId:'admin',environment:'production',operationId:'explicit',
    }) : await dispatch()
    if(['winner','repair','outbound','already-rendered'].includes(kind)) {
      expect(result).toMatchObject({status:'already_waiting',edielMessageId:'message',operationId:'operation'})
      expect(io.original).toHaveBeenLastCalledWith(expect.objectContaining({
        actorUserId:'admin',companyId:company,customerId:'customer',siteId:'site',requestId:'request',operationId:'operation',
        environment:'production',routeId:'route',messageIds:['message','message'],outboundIds:['outbound'],
      }))
    } else expect(result).toMatchObject({status:'blocked',blockerCode:'facility_lookup_concurrent_dispatch',edielMessageId:null})
    expect(io.seen.filter(u=>u.pathname.endsWith('/grid_owner_information_requests'))).toHaveLength(2)
    expect(io.patches).toEqual([])
    expect(io.event).not.toHaveBeenCalled()
    expect(io.queue).not.toHaveBeenCalled()
  })

it('keeps waiting_response when two live dispatcher calls race with distinct automatic operation ids',async()=>{
  let notify!:()=>void
  const winnerPublished=new Promise<void>(resolve=>{notify=resolve})
  let first=true
  io.intent.mockImplementation(async value=>{
    if (first) {
      first=false
      return {...value,id:'intent',outboxStatus:'not_queued'}
    }
    await winnerPublished
    throw new Error('facility_lookup_intent_source_conflict')
  })
  io.onRequestPatch.mockImplementation((patch:Row)=>{
    io.current={...request,...patch}
    const operationId=patch.operation_id
    io.original.mockResolvedValue({
      outbound:{...legacy,operation_id:operationId},
      message:{id:'message',source_operation_id:operationId,communication_route_id:'route',route_profile_id:'profile',receiver_ediel_id:'77777'},
    })
    notify()
  })
  const results=await Promise.all([dispatch(),dispatch()])
  expect(results.map(r=>r.status).sort()).toEqual(['already_waiting','queued'])
  expect(new Set(io.intent.mock.calls.map(([r])=>r.operationId)).size).toBe(2)
  expect(io.current).toMatchObject({status:'waiting_response',dispatch_status:'queued',ediel_message_id:'message'})
  expect(results.every(r=>r.operationId===io.current.operation_id)).toBe(true)
  expect(io.onRequestPatch).toHaveBeenCalledTimes(1)
  expect(io.queue).toHaveBeenCalledTimes(1)
  expect(io.event).toHaveBeenCalledTimes(1)
})

it.each(['source_conflict','winner_invalid','winner_missing'])('holds an unresolved intent race without any write (%s)',async fault=>{
  io.intent.mockRejectedValue(new Error('facility_lookup_intent_'+fault))
  expect(await dispatch()).toMatchObject({status:'blocked',blockerCode:'facility_lookup_concurrent_dispatch'})
  expect(io.patches).toEqual([])
  expect(io.event).not.toHaveBeenCalled()
  expect(io.queue).not.toHaveBeenCalled()
})

it('only writes an ordinary failure against the exact unqueued version read earlier',async()=>{
  const updated='2027-01-02T03:04:05.001Z'
  io.current={...request,updated_at:updated}
  io.intent.mockRejectedValue(new Error('unexpected_error'))
  expect(await dispatch()).toMatchObject({status:'blocked',blockerCode:'facility_lookup_dispatch_unexpected_error'})
  const guarded=io.seen.filter(u=>u.pathname.endsWith('/grid_owner_information_requests')).at(-1)!.searchParams
  expect(guarded.get('company_id')).toBe('eq.'+company)
  expect(guarded.get('id')).toBe('eq.'+request.id)
  expect(guarded.get('status')).toBe('eq.ready_to_send')
  expect(guarded.get('updated_at')).toBe('eq.'+updated)
  expect(guarded.get('ediel_message_id')).toBe('is.null')
})

const draft={...request,status:'draft',channel:'manual',dispatch_status:'not_started',price_area:null,
  updated_at:'2027-01-02T03:04:05.001Z',customer_application_id:null,metadata:{preserve:'unchanged'}}
function emulateRequestChange(row:Row,change:Row,collision=false) {
  if(collision) io.onRequestInsert.mockImplementation(()=>{
    io.previous=row
    return Response.json({code:'23505',message:'already exists'},{status:409})
  })
  else io.previous=row
  io.onRequestPatch.mockImplementation((patch:Row,filter:URLSearchParams)=>{
    io.current={...row,...change}
    for(const [key,expected] of filter) {
      if(key==='select')continue
      const value=io.current[key]
      const matches=expected==='is.null' ? value==null : expected==='eq.'+value
      if(!matches)return Response.json([])
    }
    io.current={...io.current,...patch}
    return Response.json([io.current])
  })
}

it.each([false,true])('upgrades a matching unsent request in one conditional write, collision %s',async collision=>{
  approveLookup()
  emulateRequestChange(draft,{},collision)
  expect(await ensureGridOwnerInformationRequest(fullInput)).toMatchObject({
    requestId:'request',channel:'ediel',status:'ready_to_send',dispatchStatus:'ready',
  })
  expect(io.inserted.length).toBe(Number(collision))
  expect(io.current).toMatchObject({metadata:{preserve:'unchanged'},price_area:'SE2',communication_route_id:'route'})
  expect(io.patches).toEqual(['grid_owner_information_requests'])
  const filter=io.seen.at(-1)!.searchParams
  for(const key of ['company_id','id','customer_id','customer_site_id','grid_owner_id','status','updated_at','channel','dispatch_status','request_type'] as const) {
    expect(filter.get(key)).toBe('eq.'+draft[key])
  }
  for(const key of ['customer_application_id','sent_at','outbound_request_id','ediel_message_id','operation_id','dispatch_attempted_at']) {
    expect(filter.get(key)).toBe('is.null')
  }
})

it.each(['winner','winner-after-23505','owner','status','version','customer','site','operation','message','outbound',
  'sent','attempt','dispatch','channel','manual-change','assigned-owner'])(
  'returns no stale request when its owner or lifecycle changed between read and upgrade (%s)',async kind=>{
    if(kind!=='manual-change') approveLookup()
    const changes:Record<string,Row>={
      winner:{status:'waiting_response',dispatch_status:'queued',ediel_message_id:'message',operation_id:'winner',metadata:{winner:true}},
      owner:{grid_owner_id:other},status:{status:'sent'},version:{updated_at:'2027-01-02T03:04:06Z'},
      customer:{customer_id:'another'},site:{customer_site_id:'another'},operation:{operation_id:'winner'},
      message:{ediel_message_id:'message'},outbound:{outbound_request_id:'winner'},sent:{sent_at:draft.updated_at},
      attempt:{dispatch_attempted_at:draft.updated_at},dispatch:{dispatch_status:'queued'},channel:{channel:'manual_email'},
      'manual-change':{grid_owner_id:other},'assigned-owner':{grid_owner_id:other},
    }
    const row=kind==='assigned-owner'?{...draft,grid_owner_id:null}:draft
    const change=changes[kind] ?? changes.winner
    emulateRequestChange(row,change,kind==='winner-after-23505')
    expect(await ensureGridOwnerInformationRequest(fullInput)).toMatchObject({
      status:'needs_review',requestId:null,warnings:['grid_owner_request_changed'],
    })
    expect(io.current).toEqual({...row,...change})
    expect(io.patches).toEqual(['grid_owner_information_requests'])
    expect(io.queue).not.toHaveBeenCalled()
  })

it.each(['blocked','failed','queued','sent','waiting_response'])('never upgrades a request with dispatch_status %s',async state=>{
  approveLookup()
  io.previous={...draft,dispatch_status:state}
  expect(await ensureGridOwnerInformationRequest(fullInput)).toMatchObject({status:'needs_review',requestId:null})
  expect(io.patches).toEqual([])
})

it.each(['sent','waiting_response'])('preserves a previous %s request with no attempt to upgrade its route',async status=>{
  approveLookup()
  io.previous={...draft,status,dispatch_status:'queued',ediel_message_id:'message',operation_id:'winner'}
  const result=await ensureGridOwnerInformationRequest(fullInput)
  expect(result).toMatchObject({status,requestId:'request',operationId:'winner',edielMessageId:'message'})
  expect(result.nextStep).toContain('Invänta svar')
  expect(io.patches).toEqual([])
})
