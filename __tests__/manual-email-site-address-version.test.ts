import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'
import { createFakeDb } from './helpers/poaMailFakeDb'
import { prepareManualMailReview } from './helpers/manualMailReview'

const io = vi.hoisted(() => ({ client: null as unknown, send: vi.fn(), resolution: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return io.client } }))
vi.mock('@/lib/customers/customerOperationEvents', () => ({ emitCustomerOperationEvent: async () => undefined }))
vi.mock('@/lib/platform/outboundFreeze', () => ({ assertManualEmailQueueAllowed: async () => undefined }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: async () => ({ allowed: true }) }))
vi.mock('@/lib/gdpr/restriction', () => ({ isOutboundItemProcessingRestricted: async () => false }))
vi.mock('@/lib/email/providers', () => ({ getEmailProvider: () => ({ sendEmail: io.send }) }))
vi.mock('@/lib/email/manualOperationsMailbox', () => ({
  resolveManualMailboxEnvironment: () => 'production', isEdielReservedSender: async () => false,
  resolveManualOperationsMailbox: async () => ({ id: 'test', fromEmail: 'sender@example.invalid', replyToEmail: null }),
}))
vi.mock('@/lib/energy/opsPrecisionGridOwnerResolution', () => ({
  DEFAULT_OPS_PAPILITE_GRID_OWNER_MIN_CONFIDENCE: 0.95, resolveOpsPapiliteGridOwnerForSite: io.resolution,
}))
vi.mock('@/lib/energy/lantmaterietExactAddress', () => ({ lantmaterietExactAddressConfigured: () => false }))

import { ensureFacilityLookupAutomation } from '@/lib/customer-operations/facilityLookupAutomation'
import { resolveEnergyContext } from '@/lib/energy/resolver'
import { requeueUncertainManualEmail, processManualEmailOutbox } from '@/lib/email/manualEmailOutbox'
import { processPendingExactAddressResolutions } from '@/lib/energy/pendingExactAddressResolution'

let db: PGlite
beforeAll(async () => {
  vi.stubEnv('MANUAL_GRID_OWNER_SAFE_RECIPIENT', '')
  vi.stubEnv('PAPILITE_API_KEY', '')
  db = await createFullCanonicalDatabase()
  // The canonical export excludes private functions. Exercise the original
  // resolution guard from its migration for both site bindings.
  const source = readFileSync('supabase/migrations/20260825112000_ops_precision_resolution_authority.sql', 'utf8')
  const start = source.indexOf('create or replace function private.gridex_guard_site_resolution_materialization_v1()')
  expect(start).toBeGreaterThan(0)
  await db.exec(source.slice(start, source.indexOf('$$;', start) + 3))
  await prepareServiceRole(db)
  await prepareManualMailReview(db)
  await insertMigrationReferenceRows(db, ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog'])
  await insertMigrationReferenceRows(db, ['gridex_ediel_retention.record_class_catalog'], file => file.startsWith('20261001012305_'))
}, 180_000)
afterAll(async () => { vi.unstubAllEnvs(); await db?.close() })

async function fixture(uppercaseSite = false) {
  const companyId = randomUUID(), customerId = randomUUID()
  const siteId = uppercaseSite ? randomUUID().replace(/^./, 'a') : randomUUID()
  const owner = randomUUID(), other = randomUUID(), poa = randomUUID()
  const args = { companyId, customerId, siteId: uppercaseSite ? siteId.toUpperCase() : siteId, source: 'customer_data_request_automation' }
  await db.exec(`set request.jwt.claims='{"role":"service_role"}';
    set session_replication_role=replica;
    insert into companies(id,name,status) values ('${companyId}','Test','active');
    insert into customers(id,company_id,status) values ('${customerId}','${companyId}','active');
    insert into grid_owners(id,company_id,name,owner_code,verified_for_customer_flow,verification_status,technical_owner_only)
      values ('${owner}','${companyId}','Test A','SXA',true,'verified',false),('${other}','${companyId}','Test B','SXB',true,'verified',false);
    insert into customer_sites(id,company_id,customer_id,site_name,status,grid_owner_id,grid_area_code,resolution_status,address_hash,street,postal_code,city,country)
      values ('${siteId}','${companyId}','${customerId}','Site','active','${owner}','ABC','grid_area_master_validated','A','Test 1','12345','Test','SE');
    insert into powers_of_attorney(id,company_id,customer_id,site_id,status,signer_name,signer_identity_number,source,scope,
      valid_from,valid_to,accepted_at,created_at,method,fullmakt_snapshot)
      values('${poa}','${companyId}','${customerId}','${siteId}','signed','Synthetic','199001011234','admin','supplier_switch',
      '2020-01-01','2099-01-01','2020-01-01T10:00:00Z','2020-01-01T10:00:00Z','bankid','{"legal_text":{"title":"Fullmakt","body":"Synthetic agreement"}}');
    set session_replication_role=origin;`)

  const bind = async (target: string) => {
    const saved = await db.query(`with chosen as (
      insert into customer_site_resolution(company_id,customer_id,customer_site_id,grid_owner_id,grid_area_code,resolution_status,confidence)
      values ($1,$2,$3,$4,'ABC','grid_area_master_validated',0.99) returning id
    ) update customer_sites set resolution_id=(select id from chosen),resolution_status='grid_area_master_validated'
      where company_id=$1 and customer_id=$2 and id=$3 returning grid_owner_id`, [companyId, customerId, siteId, target])
    expect(saved.rows).toEqual([{ grid_owner_id: target }])
  }
  await bind(owner)
  const contact = { id: randomUUID(), company_id: companyId, grid_owner_id: owner,
    channel_type: 'facility_information_request', email: 'owner@example.invalid', is_enabled: true, is_verified: true }
  const credentials = createFakeDb({
    companies: [{ id: companyId, legal_name: 'Synthetic', org_number: '559999-9984' }],
    customers: [{ id: customerId, company_id: companyId, customer_number: 'K1', full_name: 'Synthetic', personal_number: '199001011234' }],
    power_of_attorney_events: [],
    grid_owner_contact_channels: [contact, { ...contact, grid_owner_id: other, id: randomUUID(), email: 'other-owner@example.invalid' }],
    customer_operation_jobs: [{ id: randomUUID(), company_id: companyId, customer_id: customerId, customer_site_id: siteId,
      job_type: 'customer_application_continuation', status: 'queued', result: { dependency_code: 'grid_owner_resolution' },
      payload: {}, run_after: new Date().toISOString() }],
  })
  let interrupted = false
  const client = pgliteServiceClient(() => db, { fault: ({ target, kind }) => {
    if (interrupted && target === 'grid_owner_information_requests' && kind === 'update') throw new Error('test_interrupt')
  } })
  io.client = { storage: credentials.client.storage, rpc: (name: string, args: Record<string, unknown>) =>
    name === 'gridex_issue_grid_owner_link_v1' ? credentials.client.rpc(name, args) : client.rpc(name, args),
    from: (table: string) => table in credentials.tables ? credentials.client.from(table) : client.from(table) }
  io.send.mockReset().mockResolvedValue({ providerMessageId: randomUUID() })
  const auto = () => ensureFacilityLookupAutomation(args)
  const send = () => processManualEmailOutbox({ companyId })
  const first = await auto()
  expect(first).toMatchObject({ status: 'waiting_response', requestId: expect.any(String) })
  const request = first.requestId!
  const read = async () => (await db.query<{
    id: string; delivery_review_id: string | null; status: string; queue: string; metadata: Record<string, unknown>
  }>(`select r.status,r.grid_owner_id,r.site_address_hash,r.last_error_code,r.metadata,r.dispatch_status,r.dispatch_error_code,
      r.sent_at,o.id,o.delivery_review_id,o.idempotency_key,
      o.status as queue,o.actual_recipient_email,o.provider_message_id,o.last_error,o.reviewed_delivery_attempts,
      o.recipient_resolution#>>'{secure_link,poa_id}' as poa from grid_owner_information_requests r
      join manual_email_outbox o on o.company_id=r.company_id and o.request_id=r.id
      where r.company_id=$1 and r.customer_id=$2 and r.id=$3 order by o.created_at`, [companyId, customerId, request])).rows
  const [original] = await read()
  expect(original).toMatchObject({ queue: 'queued', site_address_hash: 'A', grid_owner_id: owner, poa })
  const uncertain = async (interrupt = false) => {
    await db.query(`update manual_email_outbox set status='sending',locked_at=now()-interval '16 minutes',locked_by=$1
      where company_id=$2 and id=$3`, [randomUUID(), companyId, original.id])
    interrupted = interrupt
    await send().catch(error => { if (!interrupt) throw error })
    interrupted = false
    const [review] = await read()
    expect(review.queue).toBe('delivery_uncertain')
    expect(review.delivery_review_id).toBeTruthy()
    return () => requeueUncertainManualEmail({ companyId, outboxId: original.id,
      actorUserId: randomUUID(), reviewedEmailAttemptId: review.delivery_review_id })
  }
  const move = async (hash: string) => {
    const street = hash === 'B' ? 'Test 2' : 'Test 1'
    await db.query(`select public.gridex_commit_customer_site_address($1,$2,$3,$4,'12345','Test','SE',
      null,null,$4,$5,'manual_intake',null)`, [companyId, customerId, siteId, street, hash])
  }
  const resolve = async (target: string) => {
    io.resolution.mockImplementationOnce(async () => {
      await bind(target)
      return { status: 'verified', gridOwnerId: target, gridAreaCode: 'ABC', priceArea: 'SE3', confidence: 0.99 }
    })
    expect(await processPendingExactAddressResolutions()).toMatchObject({ woken: 1, errors: 0 })
  }
  const shortPages = (target: string, repeated = false) => {
    const from = client.from
    client.from = table => {
      const query = from(table)
      if (table === target) {
        const limit = query.limit.bind(query)
        const gt = query.gt.bind(query)
        query.limit = () => limit(1)
        if (repeated) query.gt = (column, value) => column === 'id' ? query : gt(column, value)
      }
      return query
    }
  }
  return { companyId, customerId, siteId, request, owner, other, original, auto, send, read, move, resolve, bind, uncertain, client, shortPages,
    changeContact() { credentials.tables.grid_owner_contact_channels[0].email = 'updated@example.invalid' } }
}

it.each(['same owner', 'other owner', 'interrupted', 'return to A'])('preserves uncertain delivery on an invalidated site (%s)', async mode => {
  const f = await fixture()
  const approve = await f.uncertain(mode === 'interrupted')
  await f.move('B')
  if (mode === 'return to A') await f.move('A')
  const before = await f.read()
  await f.resolve(mode === 'interrupted' || mode === 'other owner' ? f.other : f.owner)
  const result = await approve()
  const dispatch = await f.send()
  expect(io.send.mock.calls).toHaveLength(0)
  expect(dispatch.sent).toBe(0)
  expect(result.ok).toBe(false)
  expect(await f.read()).toEqual(before)
})

it.each(['pending', 'accepted'])('does not reopen an old %s request when automation sees the same address again', async mode => {
  const f = await fixture()
  if (mode === 'accepted') {
    expect((await f.send()).sent).toBe(1)
    f.changeContact()
    io.send.mockClear()
  }
  await f.move('B')
  await f.move('A')
  await f.bind(f.owner)
  const before = await f.read()
  const retry = await f.auto()
  await f.send()
  expect(io.send.mock.calls).toHaveLength(0)
  expect(retry).toMatchObject({ status: 'needs_review', requestId: null, blockers: [{ code: 'site_address_changed' }] })
  expect(await f.read()).toEqual(before)
})

it('allows a current reviewed attempt and keeps the existing verified contact change', async () => {
  const f = await fixture()
  const approve = await f.uncertain()
  f.changeContact()
  expect((await approve()).ok).toBe(true)
  expect((await f.send()).sent).toBe(1)
  expect(io.send).toHaveBeenCalledWith(expect.objectContaining({ to: 'updated@example.invalid' }))
})

it.each(['original', 'reassigned'])('checks an uppercase site UUID from the actual queue writer (%s)', async mode => {
  const f = await fixture(true)
  expect(f.original).toMatchObject({ idempotency_key: expect.stringContaining(':' + f.siteId.toUpperCase() + ':') })
  const approve = await f.uncertain()
  if (mode === 'reassigned') {
    await f.bind(f.other)
    await db.query('update grid_owner_information_requests set grid_owner_id=$1 where id=$2 and company_id=$3',
      [f.other, f.request, f.companyId])
  }
  const result = await approve()
  const out = await f.send()
  if (mode === 'reassigned') {
    expect(io.send).not.toHaveBeenCalled()
    expect(result.ok).toBe(false)
    expect(out.sent).toBe(0)
    expect(await f.read()).toMatchObject([{ queue: 'delivery_uncertain', actual_recipient_email: 'owner@example.invalid' }])
  } else {
    expect(result.ok).toBe(true)
    expect(out.sent).toBe(1)
    expect(io.send).toHaveBeenCalledWith(expect.objectContaining({ to: 'owner@example.invalid' }))
  }
})

it.each(['owner', 'hash', 'foreign company', 'other site', 'other request', 'other type', 'other prefix'])(
  'matches only the UUID fields of an older attempt without regard to case (%s)', async mode => {
    const f = await fixture()
    const approve = await f.uncertain()
    const key = [
      mode === 'other prefix' ? 'MANUAL-FACILITY-REQUEST' : 'manual-facility-request',
      (mode === 'foreign company' ? randomUUID() : f.companyId).toUpperCase(),
      (mode === 'other site' ? randomUUID() : f.siteId).toUpperCase(),
      (mode === 'hash' ? f.owner : f.other).toUpperCase(),
      mode === 'hash' ? 'a' : 'A',
      mode === 'other type' ? 'FACILITY_IDENTIFIER_LOOKUP' : 'facility_identifier_lookup',
      (mode === 'other request' ? randomUUID() : f.request).toUpperCase(),
      'attempt:2:0123456789abcdef',
    ].join(':')
    await db.query(`insert into manual_email_outbox
      select (jsonb_populate_record(null::manual_email_outbox, to_jsonb(o) || jsonb_build_object(
        'id',$1::uuid,'idempotency_key',$2::text,'provider_idempotency_key',$1::text,'status','failed',
        'delivery_review_id',null,'delivery_uncertain_at',null))).*
      from manual_email_outbox o where o.id=$3 and o.company_id=$4`, [randomUUID(), key, f.original.id, f.companyId])
    const allowed = mode !== 'owner' && mode !== 'hash'
    expect((await approve()).ok).toBe(allowed)
    expect((await f.send()).sent).toBe(allowed ? 1 : 0)
  })

it('preserves an uncertain attempt across a lookup miss and a new resolution of the same owner', async () => {
  const f = await fixture()
  const approve = await f.uncertain()
  const [before] = await f.read()
  expect(before).toMatchObject({ status: 'needs_review', dispatch_status: 'failed', dispatch_error_code: 'delivery_uncertain' })
  const miss = await resolveEnergyContext({ companyId: f.companyId, customerId: f.customerId, customerSiteId: f.siteId,
    street: 'Test 1', postalCode: '12345', city: 'Test', country: 'SE' })
  expect(miss.resolutionStatus).toBe('needs_review')
  await f.resolve(f.owner)
  expect(await f.read()).toEqual([before])
  expect(await f.auto()).toMatchObject({
    status: 'needs_review', requestId: f.request, blockers: [{ code: 'manual_email_delivery_uncertain' }],
  })
  expect((await f.send()).scanned).toBe(0)
  expect((await approve()).ok).toBe(true)
  const receipt = randomUUID()
  io.send.mockResolvedValueOnce({ providerMessageId: receipt })
  const delivery = await f.send()
  expect(delivery).toMatchObject({ sent: 1, errors: [] })
  expect(await f.read()).toMatchObject([{
    queue: 'sent', provider_message_id: receipt, status: 'waiting_manual_response',
    sent_at: expect.any(Date), dispatch_status: 'waiting_response', dispatch_error_code: null,
    metadata: { manual_email_outbox_id: f.original.id, manual_email_provider_message_id: receipt },
    reviewed_delivery_attempts: [{ delivery_review_id: before.delivery_review_id }],
  }])
  expect((await f.auto()).status).toBe('waiting_response')
  expect((await f.send()).sent).toBe(0)
  expect(io.send).toHaveBeenCalledTimes(1)
})

it('compares serialized metadata as JSONB, still rejecting a concurrent change', async () => {
  const f = await fixture()
  const conditional = (metadata: unknown) => f.client.from('grid_owner_information_requests').update({ updated_at: new Date().toISOString() })
    .eq('company_id', f.companyId).eq('id', f.request).eq('metadata', JSON.stringify(metadata)).select('id')
  expect(await conditional({ ...f.original.metadata, stale: true })).toMatchObject({ data: [], error: null })
  expect(await conditional(f.original.metadata)).toMatchObject({ data: [{ id: f.request }], error: null })
})

it.each(['address', 'owner', 'owner with uppercase site', 'restored', 'marker', 'occupied'])(
  'checks a row already approved and queued by an older worker (%s)', async mode => {
    const f = await fixture(mode === 'owner with uppercase site')
    const approve = await f.uncertain()
    if (mode === 'address' || mode === 'restored') {
      await f.move('B')
      if (mode === 'restored') await f.move('A')
      await f.bind(f.owner)
    }
    if (mode === 'owner' || mode === 'owner with uppercase site') {
      await f.bind(f.other)
      await db.query('update grid_owner_information_requests set grid_owner_id=$1 where id=$2', [f.other, f.request])
      // This is the only outbox row. A query for earlier rows returns none.
      expect((await approve()).ok).toBe(false)
    }
    if (mode === 'marker' || mode === 'occupied') {
      await db.query(`update grid_owner_information_requests
        set status=$1,last_error_code=null,metadata=metadata||'{"stale":true,"stale_reason":"site_address_changed"}'::jsonb
        where id=$2`, [mode === 'marker' ? 'manual_email_queued' : 'needs_review', f.request])
    }
    // Simulate the already installed writer. Normal triggers and constraints
    // still apply to this requeue and to the subsequent worker claim.
    await db.query(`update manual_email_outbox set status='queued',delivery_status='queued',next_attempt_at=now(),
      delivery_uncertain_at=null,last_error=null,last_error_code=null where id=$1 and company_id=$2`, [f.original.id, f.companyId])
    const before = await f.read()
    const result = await f.send()
    expect(result.sent).toBe(0)
    expect(io.send.mock.calls).toHaveLength(0)
    const [held] = await f.read()
    expect(held).toMatchObject({ queue: 'failed', status: 'needs_review', metadata: before[0].metadata,
      actual_recipient_email: 'owner@example.invalid' })
    expect((await f.send()).scanned).toBe(0)
  })

it.each([
  ['earlier', '2025-01-01T12:00:00.123455Z', 'B', true, true],
  ['same instant', '2025-01-01T13:00:00.123456+01:00', 'B', true, true],
  ['later', '2025-01-01T12:00:00.123457Z', 'B', true, false],
  ['same version', '2025-01-01T12:00:00.123457Z', 'A', true, true],
  ['no change', '2025-01-01T12:00:00.123457Z', 'B', false, true],
  ['ambiguous', '2025-01-01T12:00:00.123457Z', 'B', 'true', true],
  ['unknown', '2025-01-01T12:00:00.123457Z', null, true, true],
] as const)('uses only a proven later invalidation at database precision (%s)', async (_, at, hash, changed, allowed) => {
  const f = await fixture()
  const approve = await f.uncertain()
  await db.query(`update grid_owner_information_requests set created_at='2025-01-01 12:00:00.123456+00' where id=$1`, [f.request])
  await db.query(`insert into customer_site_address_history(company_id,customer_id,customer_site_id,source,address_hash,created_at,snapshot)
    values($1,$2,$3,'manual_intake',$4,$5,$6::jsonb)`,
  [f.companyId, f.customerId, f.siteId, hash, at, JSON.stringify({ derived_context_invalidated: changed })])
  expect((await approve()).ok).toBe(allowed)
  expect((await f.send()).sent).toBe(allowed ? 1 : 0)
})

it('keeps a second customer and company independent of the first invalidation', async () => {
  const old = await fixture()
  await old.move('B')
  const fresh = await fixture()
  expect((await fresh.send()).sent).toBe(1)
  expect(await old.read()).toMatchObject([{ queue: 'failed', metadata: { stale: true, stale_reason: 'site_address_changed' } }])
})

it('does not reuse a failed message prepared for a different owner after a legacy request reassignment', async () => {
  const f = await fixture()
  await db.query("update manual_email_outbox set status='failed' where id=$1 and company_id=$2", [f.original.id, f.companyId])
  await f.bind(f.other)
  await db.query("update grid_owner_information_requests set status='draft',grid_owner_id=$1 where id=$2 and company_id=$3",
    [f.other, f.request, f.companyId])
  const before = await f.read()
  const next = await f.auto()
  await f.send()
  expect(io.send.mock.calls).toHaveLength(0)
  expect(next).toMatchObject({ status: 'needs_review', requestId: null, blockers: [{ code: 'grid_owner_verification_required' }] })
  expect(await f.read()).toEqual(before)
})

it('allows a new request to the new site owner without reopening the old one', async () => {
  const f = await fixture()
  await f.move('B')
  await f.bind(f.other)
  const before = await f.read()
  const next = await f.auto()
  expect(next).toMatchObject({ status: 'waiting_response', requestId: expect.any(String) })
  expect(next.requestId).not.toBe(f.request)
  expect((await f.send()).sent).toBe(1)
  expect(io.send).toHaveBeenCalledWith(expect.objectContaining({ to: 'other-owner@example.invalid' }))
  expect(await f.read()).toEqual(before)
})

it.each(['owner', 'other request', 'address', 'repeated page'])('reads past short evidence pages (%s)', async mode => {
  const f = await fixture()
  const approve = await f.uncertain()
  const ids = [randomUUID(), randomUUID()].sort()
  if (mode === 'owner' || mode === 'other request') {
    const id = mode === 'owner' ? f.request : randomUUID()
    const key = `manual-facility-request:${f.companyId}:${f.siteId}:${f.other}:A:facility_identifier_lookup:${id}`
    await db.query(`insert into manual_email_outbox
      select (jsonb_populate_record(null::manual_email_outbox, to_jsonb(o) || jsonb_build_object(
        'id',v.id,'idempotency_key',v.key,'provider_idempotency_key',v.id::text,'status','failed',
        'delivery_review_id',null,'delivery_uncertain_at',null))).*
      from manual_email_outbox o cross join (values ($5::uuid, $1::text), ($6::uuid, $2::text)) as v(id,key)
      where o.id=$3 and o.company_id=$4`, [randomUUID(), key, f.original.id, f.companyId, ...ids])
    f.shortPages('manual_email_outbox')
  } else {
    await db.query(`insert into customer_site_address_history(id,company_id,customer_id,customer_site_id,source,address_hash,snapshot)
      values($4,$1,$2,$3,'manual_intake','B','{"derived_context_invalidated":"true"}'),
            ($5,$1,$2,$3,'manual_intake','B','{"derived_context_invalidated":true}')`,
    [f.companyId, f.customerId, f.siteId, ...ids])
    f.shortPages('customer_site_address_history', mode === 'repeated page')
  }
  if (mode === 'repeated page') await expect(approve()).rejects.toThrow('manual_facility_evidence_page_invalid')
  else expect((await approve()).ok).toBe(mode === 'other request')
  expect((await f.send()).sent).toBe(mode === 'other request' ? 1 : 0)
})
