import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'
import { seedTwoTenants } from './helpers/twoTenantNativeSql'

const io = vi.hoisted(() => ({
  client: null as unknown, event: vi.fn(), completed: vi.fn(), next: vi.fn(),
  supplier: vi.fn(), intake: vi.fn(), workflow: vi.fn(),
}))
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return io.client } }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/customer-operations/customerProcessEvents', () => ({
  emitCustomerProcessEvent: io.event, emitFacilityLookupCompletedEvent: io.completed,
}))
vi.mock('@/lib/customer-operations/customerProcessNextStepEngine', () => ({ evaluateAndRunNextCustomerStep: io.next }))
vi.mock('@/lib/customer-operations/ensureManualSupplierInformation', () => ({ ensureManualSupplierInformationForSite: io.supplier }))
vi.mock('@/lib/customer-operations/customerIntakeOrchestrator', () => ({ evaluateCustomerIntake: io.intake }))
vi.mock('@/lib/website/customerApplicationWorkflowBridge', () => ({ transitionCorrelatedCustomerApplicationWorkflow: io.workflow }))
vi.mock('@/lib/customer-operations/supplierSwitchOrchestration', () => ({ reconcileSupplierSwitchAfterCustomerDataChange: vi.fn() }))
import { continueManualCommercialReply, readAppliedManualReplyContext } from '@/lib/inbound-mail/manualReplyApplication'
import { completeFacilityLookup, FacilityLookupPostCommitError, markFacilityLookupSentManually } from '@/lib/facility/facilityLookupWorkflow'

let db: PGlite
const companyId = randomUUID(), actorUserId = randomUUID(), other = randomUUID(), owner = randomUUID()
const channel = 'manual_email'
const client = pgliteServiceClient(() => db)
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyForwardMigration(db, '20270120679081_facility_reply_address')
  await prepareServiceRole(db)
  await insertMigrationReferenceRows(db, ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog'])
  await insertMigrationReferenceRows(db, ['gridex_ediel_retention.record_class_catalog'], file => file.startsWith('20261001012305_'))
  await seedTwoTenants(db, { companyA: companyId, companyB: other, adminA: actorUserId, adminB: randomUUID() }, ['customers.write'])
  const actor = randomUUID()
  await db.exec(`
    set request.jwt.claims='{"role":"service_role"}';
    set session_replication_role=replica;
    update companies set is_active=true,lifecycle_status='active' where id='${companyId}';
    insert into platform_market_actors(id,name,match_status,verified_at) values ('${actor}','Test','verified',now());
    insert into platform_actor_roles(actor_id,actor_role) values ('${actor}','grid_owner');
    insert into grid_owners(id,company_id,name,owner_code,verified_for_customer_flow,verification_status,technical_owner_only,
      is_active,platform_market_actor_id) values ('${owner}','${companyId}','Test','SXA',true,'verified',false,true,'${actor}');
    insert into grid_owner_contact_channels(grid_owner_id,company_id,channel_type,email,is_enabled,is_verified,verified_at)
      values ('${owner}','${companyId}','facility_information_request','owner@example.invalid',true,true,now());
    set session_replication_role=origin;
    insert into platform_grid_owners(id,name,ops_grid_owner_id) values ('${owner}','Test','${owner}');
    insert into platform_grid_areas(grid_area_code,grid_area_name,grid_owner_id,price_area) values('ABC','Test','${owner}','SE3');
  `)
}, 120_000)
beforeEach(() => {
  vi.clearAllMocks()
  io.client = client
})
afterAll(async () => { await db.close() })

let sequence = 0
async function fixture(status = 'needs_review', source = channel) {
  const requestId = randomUUID(), customerId = randomUUID(), siteId = randomUUID()
  const base = '7359990000' + String(++sequence).padStart(7, '0')
  const id = base + String((10 - [...base].reduce((sum, digit, index) => sum + Number(digit) * (index % 2 ? 1 : 3), 0) % 10) % 10)
  const type = source === 'ediel' ? 'facility_lookup' : 'facility_identifier_lookup'
  await db.exec(`
    set session_replication_role=replica;
    insert into customers(id,company_id,status) values ('${customerId}','${companyId}','active');
    insert into customer_sites(id,company_id,customer_id,site_name,status,grid_owner_id,grid_area_code,resolution_status,address_hash)
      values ('${siteId}','${companyId}','${customerId}','Test','active','${owner}','ABC','grid_area_master_validated','hash:A');
    set session_replication_role=origin;
    insert into grid_owner_information_requests(id,company_id,customer_id,customer_site_id,grid_owner_id,
      request_type,status,channel,site_address_hash,case_reference)
      values ('${requestId}','${companyId}','${customerId}','${siteId}','${owner}',
        '${type}','${status}','${source}','hash:A','FIR-${sequence}');
  `)
  const mark = () => markFacilityLookupSentManually({ requestId, companyId, actorUserId, manualChannel: 'portal' })
  const complete = () => completeFacilityLookup({
    companyId, requestId, actorUserId, source: source === 'ediel' ? 'ediel_inbound' : 'manual',
    facilityId: id, meteringPointId: id, gridAreaCode: 'ABC', sourcePartyGridOwnerId: owner,
  })
  const rpc = (company = companyId) => client.rpc('gridex_complete_facility_response', {
    p_request_id: requestId, p_company_id: company, p_actor_user_id: actorUserId, p_source: 'manual',
    p_facility_id: id, p_metering_point_external_id: id, p_grid_area_code: 'ABC',
  })
  // Commit an actual address change, then simulate successful resolution to the same grid owner.
  const move = (version = 'hash:B') => db.exec(`
    select public.gridex_commit_customer_site_address('${companyId}','${customerId}','${siteId}','Test','12345','Test','SE',
      null,null,'Test','${version}','manual_intake',null);
    set session_replication_role=replica;
    update customer_sites set grid_owner_id='${owner}',grid_area_code='ABC',resolution_status='grid_area_master_validated'
      where company_id='${companyId}' and id='${siteId}';
    set session_replication_role=origin;`)
  const snapshot = async () => (await db.query(`
    select r.status,r.dispatch_status,r.metadata,r.last_error_code,r.site_address_hash,r.sent_at,s.address_hash,s.facility_id,
      s.resolution_status,s.resolution_id,s.facility_data_status,
      (select count(*) from customer_site_resolution where customer_site_id=s.id) as resolutions,
      (select jsonb_agg(to_jsonb(m) order by m.id) from metering_points m where m.site_id=s.id) as points
    from grid_owner_information_requests r join customer_sites s on s.id=r.customer_site_id and s.company_id=r.company_id
    where r.company_id=$1 and r.id=$2`, [companyId, requestId])).rows[0]
  return { requestId, siteId, customerId, id, type, mark, complete, move, rpc, snapshot }
}

function noContinuation() {
  expect(io.event).not.toHaveBeenCalled()
  expect(io.completed).not.toHaveBeenCalled()
  expect(io.next).not.toHaveBeenCalled()
  expect(io.supplier).not.toHaveBeenCalled()
  expect(io.intake).not.toHaveBeenCalled()
  expect(io.workflow).not.toHaveBeenCalled()
}

it.each(['mark', 'complete'] as const)('rejects a stale manual form (%s) and keeps a pending meter intact', async action => {
  const f = await fixture('waiting_manual_response')
  await f.move()
  await db.query(`insert into metering_points(company_id,customer_id,site_id,customer_site_id,grid_owner_id,grid_area_code,price_area_code,
    metering_point_id,measurement_type,site_facility_id,status) values($1,$2,$3,$3,$4,'ABC','SE3',$5,'consumption','735999000030000007','pending_validation')`,
  [companyId, f.customerId, f.siteId, owner, f.id])
  const before = await f.snapshot()
  expect(before).toMatchObject({ status: 'needs_review', last_error_code: 'site_address_changed', metadata: { stale: true } })
  await expect(f[action]()).rejects.toThrow(/Anläggningsadressen/)
  expect(await f.snapshot()).toEqual(before)
  noContinuation()
})

it.each([false, true])('rejects a direct completion without a stale flag (back at original address: %s)', async returned => {
  const f = await fixture()
  await f.move()
  if (returned) await f.move('hash:A')
  const before = await f.snapshot()
  expect(before).toMatchObject({ last_error_code: null, address_hash: returned ? 'hash:A' : 'hash:B' })
  expect((await f.rpc()).error).toMatchObject({ code: '23514', message: 'site_address_changed' })
  expect(await f.snapshot()).toEqual(before)
})

it('rejects a change between the server read and the actual completion command', async () => {
  const f = await fixture()
  const rpc = vi.fn(async (...args: Parameters<typeof client.rpc>) => {
    await f.move()
    return client.rpc(...args)
  })
  io.client = { ...client, rpc }
  await expect(f.complete()).rejects.toThrow(/Anläggningsadressen/)
  expect(rpc).toHaveBeenCalledOnce()
  expect(await f.snapshot()).toMatchObject({ status: 'needs_review', address_hash: 'hash:B', facility_id: null, points: null })
  noContinuation()
})

it('rejects an old manual mark for an unflagged request and preserves asynchronous delivery records', async () => {
  const f = await fixture()
  await f.move()
  const before = await f.snapshot()
  const result = await client.from('grid_owner_information_requests')
    .update({ status: 'waiting_response', metadata: { manual_sent_at: new Date().toISOString(), manual_sent_by: actorUserId } })
    .eq('company_id', companyId).eq('id', f.requestId)
  expect(result.error).toMatchObject({ code: '23514', message: 'site_address_changed' })
  expect(await f.snapshot()).toEqual(before)
  const receipt = await client.from('grid_owner_information_requests')
    .update({ status: 'waiting_manual_response', dispatch_status: 'waiting_response', metadata: { provider_message_id: 'accepted' } })
    .eq('company_id', companyId).eq('id', f.requestId).select('status,metadata').single()
  expect(receipt).toMatchObject({ error: null, data: { status: 'waiting_manual_response', metadata: { provider_message_id: 'accepted' } } })
})

it.each(['owner', 'hash', 'same', 'other request', 'other company'] as const)('checks the original version in a legacy attempt (%s)', async test => {
  const f = await fixture()
  const key = [
    'manual-facility-request', (test === 'other company' ? other : companyId).toUpperCase(), f.siteId.toUpperCase(),
    (test === 'owner' ? randomUUID() : owner).toUpperCase(), test === 'hash' ? 'hash:a' : 'hash:A',
    f.type, (test === 'other request' ? randomUUID() : f.requestId).toUpperCase(), 'attempt:2:0123456789abcdef',
  ].join(':')
  await db.query(`insert into manual_email_outbox(company_id,request_id,to_email,subject,idempotency_key,status,provider_message_id)
    values ($1,$2,'test@example.invalid','Test',$3,'sent',$4)`, [companyId, f.requestId, key, f.requestId])
  const before = await f.snapshot()
  const result = await f.rpc()
  if (test === 'owner' || test === 'hash') {
    expect(result.error).toMatchObject({ code: '23514', message: test === 'owner' ? 'grid_owner_verification_required' : 'site_address_changed' })
    expect(await f.snapshot()).toEqual(before)
  } else {
    expect(result).toMatchObject({ error: null, data: { ok: true, requestId: f.requestId } })
  }
  expect((await db.query('select status,provider_message_id from manual_email_outbox where company_id=$1 and request_id=$2',
    [companyId, f.requestId])).rows).toEqual([{ status: 'sent', provider_message_id: f.requestId }])
})

it.each(['manual_email', 'ediel'])('preserves the current confirmation and repeat completion for %s', async mode => {
  const f = await fixture('waiting_response', mode)
  expect((await f.rpc(other)).error).toMatchObject({ code: 'P0002', message: 'facility_request_not_found' })
  if (mode === 'manual_email') {
    await expect(f.mark()).resolves.toMatchObject({ ok: true })
    const marked = await f.snapshot()
    await expect(f.mark()).resolves.toMatchObject({ ok: true })
    expect(await f.snapshot()).toEqual(marked)
  }
  await expect(f.complete()).resolves.toMatchObject({ ok: true, facilityId: f.id, requestId: f.requestId })
  const completed = await f.snapshot()
  expect(completed).toMatchObject({ status: 'completed', resolution_status: 'facility_verified',
    facility_id: f.id, points: [{ site_facility_id: f.id, status: 'active' }] })
  await expect(f.complete()).resolves.toMatchObject({ ok: true, facilityId: f.id, requestId: f.requestId })
  expect(await f.snapshot()).toEqual(completed)
  expect(io.next).toHaveBeenCalledTimes(2)
  await f.move()
  vi.clearAllMocks()
  const moved = await f.snapshot()
  await expect(f.complete()).rejects.toThrow(/Anläggningsadressen/)
  expect(await f.snapshot()).toEqual(moved)
  noContinuation()
})

it('does not make the trigger a callable API', async () => {
  expect((await db.query(`select prosecdef,
    has_function_privilege('authenticated',oid,'execute') as staff,
    has_function_privilege('anon',oid,'execute') as anonymous,
    has_function_privilege('service_role',oid,'execute') as service
    from pg_proc where oid='public.gridex_check_facility_reply_address_v1()'::regprocedure`)).rows)
    .toEqual([{ prosecdef: false, staff: false, anonymous: false, service: false }])
})

it.each(['owner', 'address'] as const)('rejects a mark when the bound %s has been removed', async field => {
  const f = await fixture()
  await db.query(`update customer_sites set ${field === 'owner' ? 'grid_owner_id' : 'address_hash'}=null where id=$1 and company_id=$2`,
    [f.siteId, companyId])
  const before = await f.snapshot()
  await expect(f.mark()).rejects.toThrow(field === 'owner' ? /nätägaren/ : /Anläggningsadressen/)
  expect(await f.snapshot()).toEqual(before)
  noContinuation()
})

it('preserves the first canonicalization of a request with no previous address version', async () => {
  const f = await fixture()
  await db.query('update customer_sites set address_hash=null where company_id=$1 and id=$2', [companyId, f.siteId])
  await db.query('update grid_owner_information_requests set site_address_hash=null where company_id=$1 and id=$2', [companyId, f.requestId])
  await f.move()
  expect((await f.rpc()).data).toMatchObject({ ok: true, requestId: f.requestId })
})

it.each(['flag', 'code'] as const)('rejects explicit invalidation without a history entry (%s)', async marker => {
  const f = await fixture()
  await db.query('update grid_owner_information_requests set metadata=$3,last_error_code=$4 where company_id=$1 and id=$2',
    [companyId, f.requestId, marker === 'flag' ? { stale: true, stale_reason: 'site_address_changed' } : {},
      marker === 'code' ? 'site_address_changed' : null])
  const before = await f.snapshot()
  expect((await f.rpc()).error).toMatchObject({ code: '23514', message: 'site_address_changed' })
  expect(await f.snapshot()).toEqual(before)
})

it('does not repeat the manual sent event when only the site changed after the first mark', async () => {
  const f = await fixture()
  await f.mark()
  expect(io.event).toHaveBeenCalledOnce()
  await db.query("update customer_sites set address_hash='hash:B' where company_id=$1 and id=$2", [companyId, f.siteId])
  vi.clearAllMocks()
  const before = await f.snapshot()
  await expect(f.mark()).rejects.toThrow(/Anläggningsadressen/)
  noContinuation()
  expect(await f.snapshot()).toEqual(before)
})

// An interrupted automatic reply replays the saved application. Its original
// completion was a new write, so only the wrapper identifies this as a retry.
it.each(['unchanged', 'moved', 'returned', 'invalidated'] as const)('resumes an applied automatic reply only for its address (%s)', async mode => {
  const f = await fixture('waiting_manual_response')
  const poaId = randomUUID(), inboundId = randomUUID(), sourceHash = 'f'.repeat(64)
  const scope = { companyId, customerId: f.customerId, siteId: f.siteId, requestId: f.requestId, inboundId }
  await db.exec(`
    set session_replication_role=replica;
    insert into powers_of_attorney(id,company_id,customer_id,customer_site_id,site_id,scope,status,signed_at)
      values ('${poaId}','${companyId}','${f.customerId}','${f.siteId}','${f.siteId}','supplier_switch','signed',now());
    update grid_owner_information_requests set poa_id='${poaId}',created_by='${actorUserId}'
      where company_id='${companyId}' and id='${f.requestId}';
    insert into manual_inbound_messages(id,company_id,request_id,customer_id,customer_site_id,grid_owner_id,
      from_email,resolution_status,extracted_payload)
      values ('${inboundId}','${companyId}','${f.requestId}','${f.customerId}','${f.siteId}','${owner}',
        'owner@example.invalid','matched',
        '{"sender_credible":true,"sender_verification":{"status":"verified"},"manual_automation":{"sourceHash":"${sourceHash}"}}');
    set session_replication_role=origin;`)

  io.completed.mockRejectedValueOnce(new Error('interrupted after SQL'))
  await expect(completeFacilityLookup({
    companyId, requestId: f.requestId, source: 'system', facilityId: f.id, meteringPointId: f.id,
    gridAreaCode: 'ABC', priceAreaCode: 'SE3', automaticInbound: { inboundId, sourceHash },
  })).rejects.toBeInstanceOf(FacilityLookupPostCommitError)
  const original = await readAppliedManualReplyContext(scope)
  expect(original?.application).toMatchObject({ applied: true, sourceHash, result: { alreadyCompleted: false, facilityId: f.id } })
  expect(original?.automation.continuation).toBeUndefined()
  vi.clearAllMocks()

  if (mode === 'moved' || mode === 'returned') await f.move()
  if (mode === 'returned') await f.move('hash:A')
  if (mode === 'invalidated') await db.query(`update grid_owner_information_requests
    set metadata=metadata || '{"stale":true,"stale_reason":"site_address_changed"}'::jsonb where company_id=$1 and id=$2`,
  [companyId, f.requestId])

  const before = await f.snapshot()
  const rpc = vi.fn(client.rpc)
  io.client = { ...client, rpc }
  io.supplier.mockResolvedValue({ status: 'waiting_response' })
  io.intake.mockResolvedValue({ nextAction: 'start_supplier_switch', state: 'ready_for_supplier_switch' })
  io.next.mockResolvedValue({ decision: 'prepare_supplier_switch', supplierSwitchRequestId: randomUUID() })
  if (mode === 'unchanged') {
    await continueManualCommercialReply(scope)
    await continueManualCommercialReply(scope)
    expect(io.completed).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      requestId: f.requestId, payload: expect.objectContaining({ already_completed: false }),
    }))
    expect(io.supplier).toHaveBeenCalledOnce()
    expect(io.intake).toHaveBeenCalledOnce()
    expect(io.next).toHaveBeenCalledOnce()
    expect(io.workflow).toHaveBeenCalledOnce()
  } else {
    await expect(continueManualCommercialReply(scope)).rejects.toThrow(/Anläggningsadressen/)
    noContinuation()
  }
  expect(rpc).toHaveBeenCalledOnce()
  expect(await rpc.mock.results[0].value).toMatchObject({
    error: null, data: { ok: true, alreadyApplied: true, alreadyCompleted: false },
  })
  const resumed = await readAppliedManualReplyContext(scope)
  expect(resumed?.automation.continuation).toMatchObject({ status: mode === 'unchanged' ? 'completed' : 'failed' })
  expect(resumed?.application).toEqual(original?.application)
  expect(await f.snapshot()).toEqual(before)
})
