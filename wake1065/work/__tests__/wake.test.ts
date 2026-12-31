// 24.2d. Real worker, preflight, readiness, scheduling and initial preparation.
// The SDK, worker identity, network registry, route, legal scope and wire producer
// are simulated. No transport is installed. SQL locking has a separate local test.
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'
import type { JobRow } from '@/lib/customer-operations/automation.part-1'

const io = vi.hoisted(() => ({
  send: vi.fn(), claim: vi.fn(), guard: vi.fn(), company: vi.fn(), authorize: vi.fn(), basis: vi.fn(),
  db: null as unknown as FakeDb, rpc: vi.fn(), event: vi.fn(), produce: vi.fn(), coverage: vi.fn(),
  owner: vi.fn(), locks: new Map<string, string>(),
}))
vi.mock('@/lib/ediel/outbox/claimOutboxItems', () => ({ claimEdielOutboxItem: io.claim }))
vi.mock('@/lib/ediel/outbox/sendOutboxItem', () => ({ sendOutboxItem: io.send }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: io.guard }))
vi.mock('@/lib/tenant/entityGuards', () => ({ assertCompanyAccessForGuard: io.company }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => io.db.client }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  auth: { getUser: async () => ({ data: { user: null }, error: null }) },
  from: (table: string) => io.db.client.from(table), rpc: io.rpc,
} }))
vi.mock('@/lib/ediel/services/authorization',()=>({assertEdielTenantActor:io.authorize}))
vi.mock('@/lib/customers/customerOperationEvents', () => ({ emitCustomerOperationEvent: io.event }))
vi.mock('@/lib/gdpr/restriction', () => ({ isCustomerProcessingRestricted: async () => false, CUSTOMER_PROCESSING_RESTRICTED: 'restricted' }))
vi.mock('@/lib/website/customerApplicationWorkflowBridge', () => ({ transitionCorrelatedCustomerApplicationWorkflow: vi.fn() }))
vi.mock('@/lib/grid-owners/verification', () => ({ getGridOwnerVerification: io.owner }))
vi.mock('@/lib/operations/switchLifecycleBlocks', async original => ({
  ...await original<typeof import('@/lib/operations/switchLifecycleBlocks')>(),
  findActiveSwitchLifecycleBlock: async () => null,
}))
vi.mock('@/lib/customer-operations/customerProcessRouteReadiness', () => ({
  evaluateCustomerProcessRouteReadiness: async () => ({ ready: true, blockers: [], warnings: [] }),
}))
vi.mock('@/lib/legal/authorizationChain', () => ({ verifyAuthorizationScopeCoverage: io.coverage, resolveAuthorizationDocumentIdForPowerOfAttorney: async (a:{companyId:string;powerOfAttorneyId:string})=>a.companyId===companyId&&a.powerOfAttorneyId===powerId?id(32):null }))
vi.mock('@/lib/masterdata/db', () => ({
  getCustomerSiteById: async () => io.db.tables.customer_sites[0],
  getMeteringPointById: async () => io.db.tables.metering_points.at(-1),
  getGridOwnerById: async () => null,
}))
vi.mock('@/lib/cis/db', () => ({ findOpenOutboundBySource: async () => io.db.tables.outbound_requests?.[0] ?? null }))
vi.mock('@/lib/ediel/production/switchBasisPreflight', () => ({ assertSwitchBasisAvailable: io.basis }))
vi.mock('@/lib/ediel/orchestrator', () => ({
  prepareAndQueueEdielZ03: io.produce, prepareAndQueueEdielZ05: vi.fn(), prepareAndQueueEdielZ09: vi.fn(),
}))

import { heldBasisMessage, registeredBasisText } from '@/lib/ediel/production/registeredBasisText'
import { prepareInitialSwitchEdielFromCustomerAction } from '@/app/admin/customers/[id]/switch-actions'
import { dispatchSignedSwitch } from '@/lib/customer-operations/signedSwitchDispatch'
import { processCustomerOperationJobs, processSupplierSwitch } from '@/lib/customer-operations/automation.part-3'
import { ensureInitialSwitchEdielAutomation } from '@/lib/operations/edielAutomation'
import { checkSupplierSwitchReadiness } from '@/lib/customer-operations/switchReadiness'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyId = id(1), customerId = id(2), siteId = id(3), pointId = id(4), contractId = id(5)
const switchRequestId = id(6), actorUserId = id(7), powerId = id(8)
const now = '2026-10-06T12:00:00Z'
const job: JobRow = {
  id: id(9), company_id: companyId, customer_id: customerId, customer_site_id: siteId,
  metering_point_id: pointId, job_type: 'start_supplier_switch', status: 'running', priority: 30,
  idempotency_key: `supplier-switch:${customerId}:${siteId}`,
  payload: { requestedFrom: 'customer_card_normal_switch', supplier_switch_request_id: switchRequestId, contract_id: contractId },
  attempts: 1, max_attempts: 5, run_after: now, locked_at: now, lock_token: id(10),
  locked_by: 'local-worker', last_error: null, operation_id: id(11), created_by: actorUserId, result: {},
}
const request = () => io.db.tables.supplier_switch_requests[0]
const contract = () => io.db.tables.customer_contracts[0]
const prepare = (actor = actorUserId) => ensureInitialSwitchEdielAutomation({ actorUserId: actor, switchRequestId })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(now))
  vi.resetAllMocks()
  io.owner.mockResolvedValue({ canStartSupplierSwitch: true })
  io.locks.clear()
  io.guard.mockResolvedValue({ userId: actorUserId, companyId })
  io.company.mockResolvedValue(companyId)
  io.authorize.mockResolvedValue({ actorUserId, companyId })
  const scope = { company_id: companyId, customer_id: customerId }
  const owner = { grid_owner_id: id(12), grid_area_code: 'STH', price_area_code: 'SE3' }
  const facility = '735999000000000001'
  io.db = createFakeDb({
    companies: [{ id: companyId, operating_environment: 'test' }],
    customers: [{ id: customerId, company_id: companyId, customer_type: 'private', status: 'active' }],
    customer_sites: [{ id: siteId, ...scope, ...owner, status: 'active', facility_id: facility,
      current_supplier_name: 'Provleverantör', move_in_date: null }],
    metering_points: [{ id: pointId, ...scope, ...owner, site_id: siteId, customer_site_id: siteId,
      status: 'active', meter_point_id: facility, ediel_metering_point_id: facility, created_at: '2026-09-01' }],
    powers_of_attorney: [{ id: powerId, ...scope, site_id: siteId, metering_point_id: pointId, contract_id: contractId,
      scope: 'supplier_switch', signed_scope_snapshot: ['supplier_switch'], status: 'signed',
      signed_at: '2026-09-01', valid_from: '2026-09-01', valid_to: null, created_at: '2026-09-01' }],
    supplier_switch_requests: [{ id: switchRequestId, ...scope, ...owner, site_id: siteId, customer_site_id: siteId,
      contract_id: contractId, customer_contract_id: contractId, metering_point_id: pointId, power_of_attorney_id: powerId,
      request_type: 'switch', status: 'queued', prodat_variant: 'L', requested_start_date: '2026-10-20',
      validation_snapshot: {}, lifecycle_blocked: false, outbound_z03_message_id: null }],
    customer_contracts: [{ id: contractId, ...scope, site_id: siteId, customer_site_id: siteId, metering_point_id: pointId,
      status: 'signed', signed_at: '2026-09-01', is_distance_agreement: false, requested_start_mode: 'earliest_possible',
      requested_start_date: '2026-10-20' }],
    customer_contract_lifecycle_readiness_v: [{ ...scope, customer_site_id: siteId, customer_contract_id: contractId,
      switch_ready: true, blockers: [], accepted_document_count: 5 }],
    outbound_requests: [{ id: id(13), ...scope, site_id: siteId, metering_point_id: pointId, attempts_count: 0,
      source_type: 'supplier_switch_request', source_id: switchRequestId, request_type: 'supplier_switch',
      operation_id: switchRequestId, status: 'queued', payload: { environment: 'test' } }],
  })
  io.db.unique.ediel_dedupe_keys = ['dedupe_key']
  io.coverage.mockResolvedValue({ covered: true, missing: [], schemaAvailable: true })
  io.produce.mockResolvedValue({ id: id(14), message_code: 'Z03', outbound_request_id: id(13) })
  io.rpc.mockImplementation(async (name: string, args: Record<string, string>) => {
    if(name==='gridex_manual_supplier_start_floor_v1')return {data:null,error:null}
    if(name==='gridex_create_supplier_switch_v1'){
      if(!createOK)return {data:null,error:new Error('isolated_create_boundary')}
      const req={...(args.p_request as unknown as Record<string,unknown>),id:switchRequestId,prodat_variant:'L',
        lifecycle_block_id:null,paused_at:null,outbound_z03_message_id:null}
      io.db.tables.supplier_switch_requests.push(req)
      return {data:{request:req,existing:false},error:null}
    }
    if (name === 'gridex_actor_has_company_permission') {
      return {data: args.p_actor_user_id===actorUserId && args.p_company_id===companyId && args.p_permission==='operations.write',error:null}
    }
    if (name === 'gridex_z03_automation_contract_v1') return { data: false, error: null }
    if (name === 'gridex_claim_signed_switch_job_v1') return claimPort(args)
    if (name === 'gridex_terminalize_exhausted_customer_operation_jobs') return { data: 0, error: null }
    if (name === 'gridex_claim_customer_operation_jobs') return { data: structuredClone(io.db.tables.customer_operation_jobs), error: null }
    if (name === 'gridex_ediel_accepted_transport_projection_v1') return { data: null, error: null }
    if (name === 'gridex_retry_switch_start_v1') {
      const revise = contract().requested_start_mode === 'earliest_possible' &&
        args.p_previous === request().requested_start_date && args.p_new === args.p_first
      if (revise) request().requested_start_date = args.p_new
      return { data: revise, error: null }
    }
    const key = args.p_lock_key
    if (name === 'gridex_acquire_automation_lock') {
      if (io.locks.has(key)) return { data: false, error: null }
      io.locks.set(key, args.p_lock_token)
      return { data: true, error: null }
    }
    if (name === 'gridex_release_automation_lock') {
      expect(io.locks.get(key)).toBe(args.p_lock_token)
      io.locks.delete(key)
      return { data: true, error: null }
    }
    throw new Error('Unexpected RPC ' + name)
  })
})
afterEach(() => vi.useRealTimers())

// Simulate the durable result of the producer, including all projections the
// real readSupplierSwitchDispatchReceipt independently verifies on a retry.
function committedOriginal() {
  const { tables } = io.db
  const outbound = tables.outbound_requests[0]
  const messageId = id(14), intentId = id(16)
  const raw = 'Synthetic original'
  const hash = createHash('sha256').update(raw).digest('hex')
  const delivery = { company_id: companyId, environment: 'test', customer_id: customerId,
    direction: 'outbound', message_family: 'PRODAT', message_code: 'Z03',
    outbound_request_id: outbound.id, route_profile_id: id(17), communication_route_id: id(18) }
  Object.assign(request(), { outbound_z03_message_id: messageId, status: 'prepared',
    lifecycle_block_id: null, paused_at: null })
  Object.assign(outbound, { status: 'prepared', communication_route_id: delivery.communication_route_id })
  tables.ediel_messages = [{ id: messageId, ...delivery, site_id: siteId, metering_point_id: pointId,
    switch_request_id: switchRequestId, source_operation_id: switchRequestId, intent_id: intentId,
    message_standard: 'edifact', status: 'queued', raw_payload: raw, immutable_payload_hash: hash, immutable_rendered_at: now }]
  tables.ediel_message_intents = [{ id: intentId, ...delivery, ediel_message_id: messageId,
    customer_site_id: siteId, supplier_switch_request_id: switchRequestId, operation_id: switchRequestId,
    validation_status: 'validated', render_status: 'rendered', requested_effective_date: request().requested_start_date,
    payload: { requestType: 'switch', transactionSubtype: 'L', reasonForTransaction: 'Z22', power_of_attorney_id: powerId } }]
  tables.ediel_outbox = [{ id: id(19), company_id: companyId, environment: 'test', status: 'queued',
    source_message_id: null, ediel_message_id: messageId, intent_id: intentId, route_profile_id: delivery.route_profile_id,
    lock_key: `outbound:${outbound.id}:${messageId}`, payload: { outboundRequestId: outbound.id },
    immutable_payload_hash: hash, attempts: 0, send_attempt_count: 0, current_send_attempt_id: null,
    locked_at: null, locked_by: null }]
}

import { processClaimedSignedSwitch } from '@/lib/customer-operations/automation.part-3'
if(typeof processClaimedSignedSwitch!=='function') throw Error('worker_missing')
const receipt = {company_id:companyId,customer_id:customerId,contract_id:contractId,request_id:id(23)}
const target=()=>io.db.tables.customer_operation_jobs[0]
const sale=()=>io.db.tables.companies[0]
let createOK=false
let noOwner=false
let signedDoc=true
// Synthetic claim transport. The actual SQL is separately exercised by the PG17 coordinator.
function claimPort(args: Record<string,string>) {
  const row=target()
  if (args.p_company_id!==companyId || args.p_contract_id!==contractId || args.p_customer_id!==customerId ||
      args.p_request_id!==receipt.request_id || args.p_application_id!==null || !/^signed-switch-[0-9a-f-]{36}$/.test(args.p_worker_id) ||
      row.status!=='queued' || row.attempts!==0 || row.locked_by!==null || row.lock_token!==null ||
      row.review_reason_code!==null || !signedDoc || (sale().operating_environment==='production' && noOwner)) {
    return {data:[],error:null}
  }
  Object.assign(row,{status:'running',attempts:1,locked_by:args.p_worker_id,locked_at:now,lock_token:id(10),heartbeat_at:now})
  return {data:[structuredClone(row)],error:null}
}
beforeEach(()=>{
  vi.stubEnv('GRIDEX_AUTOMATION_USER_ID',actorUserId)
  createOK=false
  signedDoc=true
  noOwner=false
  Object.assign(sale(),{status:'active',is_active:true})
  const site=io.db.tables.customer_sites[0]
  Object.assign(site,{address_hash:'local-address'})
  const snap={address_hash:site.address_hash,site_id:siteId,contract_id:contractId,operation_id:job.operation_id,
    grid_owner_id:site.grid_owner_id,grid_area_code:site.grid_area_code,facility_id:site.facility_id}
  io.db.tables.customer_operation_jobs=[{...job,status:'queued',attempts:0,lock_token:null,locked_by:null,locked_at:null,
    created_by:null,priority:25,review_reason_code:null,request_snapshot:snap,idempotency_key:'contract-signed:'+contractId,
    payload:{trigger:'contract_signed',contract_id:contractId,site_snapshot:snap,operation_id:job.operation_id,
      online_poa_id:powerId,signature_request_id:receipt.request_id,requested_start_date:'2026-10-20'}}]
  io.produce.mockImplementation(async()=>{
    committedOriginal()
    return io.db.tables.ediel_messages[0]
  })
  io.claim.mockResolvedValue(null)
  io.send.mockImplementation(()=>{throw Error('transport not installed')})
})
afterEach(()=>{
  vi.unstubAllEnvs()
  expect(io.send).not.toHaveBeenCalled()
  expect(io.db.tables.tenant_email_outbox??[]).toHaveLength(0)
  expect(io.db.tables.manual_email_outbox??[]).toHaveLength(0)
  expect(io.db.tables.customer_operation_jobs).toHaveLength(1)
})
async function runThree(){
  await Promise.all([dispatchSignedSwitch(receipt),dispatchSignedSwitch(receipt)])
  await dispatchSignedSwitch(receipt)
  const calls=io.rpc.mock.calls.filter(([name])=>name==='gridex_claim_signed_switch_job_v1')
  expect(calls).toHaveLength(3)
  expect(new Set(calls.map(([,a])=>a.p_worker_id))).toHaveLength(3)
  expect(io.rpc.mock.calls.some(([name])=>['gridex_claim_customer_operation_jobs','gridex_terminalize_exhausted_customer_operation_jobs'].includes(name))).toBe(false)
}
it('verified archived mandate, original queued switch. Duplicate and replay prepare once with no send',async()=>{
  await runThree()
  expect(target()).toMatchObject({attempts:1,status:'completed',lock_token:null})
  expect(io.produce).toHaveBeenCalledOnce()
  expect(io.claim).toHaveBeenCalledOnce()
  expect(io.db.tables.ediel_outbox).toHaveLength(1)
  expect(io.db.tables.ediel_outbox[0]).toMatchObject({status:'queued',send_attempt_count:0})
})
it.each(['missing','pending','missing-document','no-owner'])('refuses immediate claim on %s including duplicate attempts',async mode=>{
  if(mode==='missing'){
    Object.assign(target(),{status:'needs_review',review_reason_code:'poa_not_granted'})
    io.db.tables.powers_of_attorney=[]
  }
  if(mode==='pending')Object.assign(target(),{status:'blocked',review_reason_code:'poa_archive_pending'})
  if(mode==='missing-document')signedDoc=false
  if(mode==='no-owner'){
    noOwner=true
    Object.assign(sale(),{operating_environment:'production',ediel_production_status:'live',live_approved_at:now,
      ediel_production_enabled:true,live_ediel_enabled:true})
  }
  const original=structuredClone(target())
  await runThree()
  expect(target()).toEqual(original)
  expect(io.produce).not.toHaveBeenCalled()
  expect(io.authorize).not.toHaveBeenCalled()
  expect(io.claim).not.toHaveBeenCalled()
})
it('after claim, live owner answer no still prevents preparation and send',async()=>{
  Object.assign(sale(),{operating_environment:'production',ediel_production_status:'live',live_approved_at:now,
    ediel_production_enabled:true,live_ediel_enabled:true})
  await runThree()
  expect(io.rpc).toHaveBeenCalledWith('gridex_z03_automation_contract_v1',{p_company_id:companyId,p_contract_id:contractId})
  expect(target()).toMatchObject({attempts:1,status:'skipped',result:{reason_code:'z03_automation_paused'}})
  expect(io.produce).not.toHaveBeenCalled()
  expect(io.claim).not.toHaveBeenCalled()
})
it('a mandate removed after claim becomes a review issue without dispatch',async()=>{
  io.db.tables.powers_of_attorney=[]
  await runThree()
  expect(target()).toMatchObject({attempts:1,status:'needs_review'})
  expect(io.event).toHaveBeenCalledWith(expect.objectContaining({companyId,customerId,
    actionRequired:true,actionUrl:'/admin/customers/'+customerId+'?tab=authorization-documents'}))
  expect(io.produce).not.toHaveBeenCalled()
  expect(io.claim).not.toHaveBeenCalled()
})
it.each(['own','missing','other-tenant','owner-answer-no','mandate-removed'])('fresh signed job with no previous request, %s',async mode=>{
  io.db.tables.supplier_switch_requests=[]
  io.db.tables.outbound_requests=[]
  io.db.tables.electricity_suppliers=mode==='missing'?[]:[{id:id(30),company_id:mode==='other-tenant'?id(31):companyId,
    name:'Syntetisk el',is_active:true,is_own_supplier:true}]
  if(mode==='owner-answer-no')Object.assign(sale(),{operating_environment:'production',ediel_production_status:'live',
    live_approved_at:now,ediel_production_enabled:true,live_ediel_enabled:true})
  if(mode==='mandate-removed')io.db.tables.powers_of_attorney=[]
  await runThree()
  const calls=io.rpc.mock.calls.filter(([name])=>name==='gridex_create_supplier_switch_v1')
  if(mode==='own'){
    console.log('fresh',target().status,target().last_error,io.rpc.mock.calls.map(([n])=>n))
    expect(calls).toHaveLength(1)
    expect(calls[0][1].p_company_id).toBe(companyId)
    expect(calls[0][1].p_request).toMatchObject({company_id:companyId,customer_id:customerId,contract_id:contractId,
      customer_contract_id:contractId,site_id:siteId,customer_site_id:siteId,metering_point_id:pointId,power_of_attorney_id:powerId,
      authorization_document_id:id(32),incoming_supplier_name:'Syntetisk el',status:'queued',requested_start_date:'2026-10-20'})
    expect(target().status).toBe('queued')
    expect(target().last_error).toBe('isolated_create_boundary')
  }else{
    expect(calls).toHaveLength(0)
    if(mode==='owner-answer-no')expect(target()).toMatchObject({status:'skipped',result:{reason_code:'z03_automation_paused'}})
    else if(mode==='mandate-removed')expect(target().status).toBe('needs_review')
    else expect(target().last_error).toContain('registrerad egen elhandlare')
  }
  expect(target().attempts).toBe(1)
  expect(io.produce).not.toHaveBeenCalled()
  expect(io.claim).not.toHaveBeenCalled()
  expect(io.db.tables.ediel_outbox??[]).toHaveLength(0)
})
it('refuses incorrect contract, customer or signature claim before calling worker',async()=>{
  for(const field of ['company_id','contract_id','customer_id','request_id'])await dispatchSignedSwitch({...receipt,[field]:id(42)})
  expect(io.authorize).not.toHaveBeenCalled()
  expect(target().attempts).toBe(0)
  expect(io.produce).not.toHaveBeenCalled()
})
it.each(['exact','missing','other'])('new request, one preparation and no send, authorization document %s',async mode=>{
  createOK=true
  io.db.tables.supplier_switch_requests=[]
  io.db.tables.electricity_suppliers=[{id:id(30),company_id:companyId,name:'Syntetisk el',is_active:true,is_own_supplier:true}]
  const outbound=io.db.tables.outbound_requests.pop()!
  io.produce.mockImplementation(async()=>{
    io.db.tables.outbound_requests.push(outbound)
    committedOriginal()
    if(mode!=='missing')Object.assign(io.db.tables.ediel_message_intents[0].payload as object,{
      authorization_document_id:mode==='exact'?request().authorization_document_id:id(53),
    })
    return io.db.tables.ediel_messages[0]
  })
  await runThree()

  expect(io.db.tables.supplier_switch_requests).toHaveLength(1)
  expect(request()).toMatchObject({company_id:companyId,customer_id:customerId,contract_id:contractId,
    customer_contract_id:contractId,site_id:siteId,customer_site_id:siteId,metering_point_id:pointId,power_of_attorney_id:powerId,
    authorization_document_id:id(32),incoming_supplier_name:'Syntetisk el',requested_start_date:'2026-10-20'})
  expect(target()).toMatchObject({attempts:1,status:'completed',lock_token:null})
  expect(io.produce).toHaveBeenCalledOnce()
  expect(io.produce).toHaveBeenCalledWith({actorUserId,switchRequestId})
  expect(io.rpc.mock.calls.filter(([name])=>name==='gridex_create_supplier_switch_v1')).toHaveLength(1)
  expect(io.authorize).toHaveBeenCalledTimes(2)
  expect(io.claim).toHaveBeenCalledTimes(mode==='exact'?1:0)
  expect(io.db.tables.ediel_outbox).toHaveLength(1)
  expect(io.db.tables.ediel_outbox[0]).toMatchObject({status:'queued',send_attempt_count:0})
})
it('missing archived PDF and fallback receipt, then an exact recheck',async()=>{
  Object.assign(target(),{status:'blocked',review_reason_code:'poa_archive_pending'})
  signedDoc=false
  await Promise.all([dispatchSignedSwitch(receipt),dispatchSignedSwitch(receipt)])
  expect(target().attempts).toBe(0)
  Object.assign(target(),{status:'queued',review_reason_code:null})
  await dispatchSignedSwitch(receipt)
  expect(target().attempts).toBe(0)
  signedDoc=true
  await dispatchSignedSwitch(receipt)
  await dispatchSignedSwitch(receipt)
  expect(target().attempts).toBe(1)
  expect(io.produce).toHaveBeenCalledOnce()
  expect(io.claim).toHaveBeenCalledOnce()
})
it('after failure to get automation permission no authority is manufactured',async()=>{
  vi.stubEnv('GRIDEX_AUTOMATION_USER_ID','')
  await runThree()
  expect(target().attempts).toBe(1)
  expect(io.authorize).not.toHaveBeenCalled()
  expect(io.produce).not.toHaveBeenCalled()
  expect(io.claim).not.toHaveBeenCalled()
})
it('wrong current lock blocks the worker even with a valid returned shape',async()=>{
  io.rpc.mockImplementationOnce(async (_name,args)=>{
    const result=claimPort(args)
    Object.assign(target(),{lock_token:id(72)})
    return result
  })
  await runThree()
  expect(io.authorize).not.toHaveBeenCalled()
  expect(target()).toMatchObject({attempts:1,status:'running',lock_token:id(72)})
  expect(io.produce).not.toHaveBeenCalled()
  expect(io.claim).not.toHaveBeenCalled()
})
it('snapshot1062-style EL id without a registry link and without declared supplier gets its own issues', async()=>{
  io.db.tables.supplier_switch_requests=[]
  io.db.tables.outbound_requests=[]
  io.db.tables.electricity_suppliers=[]
  const site=io.db.tables.customer_sites[0]
  Object.assign(site,{grid_owner_id:null,grid_owner_ediel_id:'99061',grid_area_code:'QXZ',current_supplier_name:null,current_supplier_unknown:false})
  Object.assign(io.db.tables.metering_points[0],{grid_owner_id:null,grid_owner_ediel_id:'99061',grid_area_code:'QXZ'})
  io.owner.mockResolvedValue(null)
  await runThree()
  expect(target()).toMatchObject({attempts:1,status:'needs_review',result:{readiness:{isReady:false,
    issues:expect.arrayContaining([expect.objectContaining({code:'grid_owner_missing'}),expect.objectContaining({code:'current_supplier_missing'})])}}})
  expect(io.produce).not.toHaveBeenCalled()
  expect(io.claim).not.toHaveBeenCalled()
  expect(io.rpc.mock.calls.some(([name])=>name==='gridex_create_supplier_switch_v1')).toBe(false)
})
