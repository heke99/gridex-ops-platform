// masterplan: G2-ANGERFUNKTION, F005
// Avtalsgranskning 2026-12-17, AVT-047 and AVT-051: the forward migration
// 20261231100000_portal_withdrawal_case.sql runs in PGlite on the real current
// DDL (supabase/schema.sql). One open withdrawal per company and contract, also
// across Swedish midnight; the portal registration stores the request and an
// open withdrawal case plus the follow-up task that holds switches and starts.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import {
  applyPortalWithdrawalMigration, createPortalWithdrawalDb, fixtureId as id, seedCompany, seedContract, seedCustomer, seedSite,
} from './portal-withdrawal-fixture'

type Row = Record<string, unknown>
const A = id(1), B = id(2), owner = id(10), otherCustomer = id(11), foreignCustomer = id(12), actor = id(40), staff = id(41)
let referenceCounter = 0
const nextReference = () => `ANGER-${(0xA0000000 + referenceCounter++).toString(16).toUpperCase()}`

function portalDetails(receivedAt: string, extra: Row = {}): Row {
  return {
    receiptReference: nextReference(), channel: 'portal', receivedAt, receivedOn: stockholmDateForInstant(receivedAt),
    lastWithdrawalDay: '2026-12-21', deadlineBasis: 'stored_deadline', withinDeadline: true, earlyStartRequested: false, actualSupplyStarted: false,
    ...extra,
  }
}

async function register(db: PGlite, input: { company?: string; customer?: string; contract: string; receivedAt: string; details?: Row }) {
  const details = input.details ?? portalDetails(input.receivedAt)
  const result = await db.query<{ result: Row }>(
    `SELECT public.gridex_register_portal_withdrawal_v1($1, $2, $3, $4, $5, $6, 'Lag (2005:59) 2 kap. 10 a §') result`,
    [input.company ?? A, input.customer ?? owner, input.contract, actor, input.receivedAt, JSON.stringify(details)])
  return { details, result: result.rows[0].result }
}

async function recordWithdrawal(db: PGlite, input: { company?: string; customer?: string; contract: string | null; occurredOn: string; reference?: string }) {
  const record = {
    customerId: input.customer ?? owner, contractId: input.contract, occurredOn: input.occurredOn,
    details: { channel: 'phone', ...(input.reference ? { receiptReference: input.reference } : {}) }, legalBasis: 'Lag (2005:59) 2 kap. 10 a §',
  }
  return (await db.query<{ id: string }>(`SELECT public.gridex_record_customer_legal_event_v1($1, 'withdrawal_request', $2, $3) id`,
    [input.company ?? A, JSON.stringify(record), staff])).rows[0].id
}

async function seedTenants(db: PGlite) {
  await seedCompany(db, A)
  await seedCompany(db, B, 'Annat elbolag')
  await seedCustomer(db, { id: owner, companyId: A })
  await seedCustomer(db, { id: otherCustomer, companyId: A, name: 'Bertil Berg' })
  await seedCustomer(db, { id: foreignCustomer, companyId: B, name: 'Cecilia Carlsson' })
}

describe('AVT-051: one open withdrawal per company and contract', () => {
  let db: PGlite
  let contractNumber = 100
  const newContract = async (customer = owner, company = A) => {
    const contract = id(contractNumber++)
    await seedContract(db, { id: contract, companyId: company, customerId: customer, signedAt: '2026-12-05T10:00:00Z', deadlineAt: '2026-12-19T22:59:59Z' })
    return contract
  }

  beforeAll(async () => {
    db = await createPortalWithdrawalDb()
    await seedTenants(db)
  }, 60_000)
  afterAll(async () => { await db.close() })

  it('two requests on either side of Swedish midnight cannot both be open', async () => {
    const contract = await newContract()
    await recordWithdrawal(db, { contract, occurredOn: '2026-12-20' })
    await expect(recordWithdrawal(db, { contract, occurredOn: '2026-12-21' })).rejects.toThrow(/customer_legal_records_open_withdrawal_uidx/)
    expect((await db.query(`SELECT 1 FROM customer_legal_records WHERE contract_id = $1`, [contract])).rows).toHaveLength(1)
  })

  it('after the open request is closed a new one is allowed, also on the same day', async () => {
    const contract = await newContract()
    const first = await recordWithdrawal(db, { contract, occurredOn: '2026-12-20' })
    await db.query(`SELECT public.gridex_close_customer_legal_record_v1($1, $2, $3)`, [A, first, staff])
    await recordWithdrawal(db, { contract, occurredOn: '2026-12-20' })
    const rows = (await db.query<{ open: boolean }>(`SELECT closed_at IS NULL AS open FROM customer_legal_records WHERE contract_id = $1 ORDER BY created_at, id`, [contract])).rows
    expect(rows.map(row => row.open).sort()).toEqual([false, true])
  })

  it('another company and another contract are not affected', async () => {
    const contract = await newContract()
    const sibling = await newContract()
    const foreign = await newContract(foreignCustomer, B)
    await recordWithdrawal(db, { contract, occurredOn: '2026-12-20' })
    await recordWithdrawal(db, { contract: sibling, occurredOn: '2026-12-20' })
    await recordWithdrawal(db, { company: B, customer: foreignCustomer, contract: foreign, occurredOn: '2026-12-20' })
  })

  it('every other kind, and a withdrawal without a contract, keeps the day key', async () => {
    const contract = await newContract()
    const notice = (occurredOn: string) => db.query(`SELECT public.gridex_record_customer_legal_event_v1($1, 'contract_end_notice', $2, $3)`, [A, JSON.stringify({
      customerId: owner, contractId: contract, occurredOn, details: { contractEndsOn: '2027-03-31', channel: 'email', noticeReference: 'N-1' },
      legalBasis: 'Ellagen 11 kap. 8 a §',
    }), staff])
    await notice('2026-12-20')
    await expect(notice('2026-12-20')).rejects.toThrow(/customer_legal_records_identity_v2_uidx/)
    await notice('2026-12-21')
    await recordWithdrawal(db, { customer: otherCustomer, contract: null, occurredOn: '2026-12-20' })
    await expect(recordWithdrawal(db, { customer: otherCustomer, contract: null, occurredOn: '2026-12-20' })).rejects.toThrow(/customer_legal_records_identity_v2_uidx/)
    await recordWithdrawal(db, { customer: otherCustomer, contract: null, occurredOn: '2026-12-21' })
  })

  it('replaces the day-keyed identity index and keeps the new keys allowed for withdrawals only', async () => {
    const indexes = (await db.query<{ indexname: string }>(`SELECT indexname FROM pg_indexes WHERE tablename = 'customer_legal_records' ORDER BY indexname`)).rows
      .map(row => row.indexname)
    expect(indexes).toContain('customer_legal_records_open_withdrawal_uidx')
    expect(indexes).toContain('customer_legal_records_identity_v2_uidx')
    expect(indexes).not.toContain('customer_legal_records_identity_uidx')
    const keys = (await db.query<{ keys: string[] }>(`SELECT public.gridex_customer_legal_allowed_keys_v1('withdrawal_request') keys`)).rows[0].keys
    expect(keys).toEqual(expect.arrayContaining(['receivedAt', 'receivedOn', 'lastWithdrawalDay', 'deadlineBasis', 'actualSupplyStarted', 'customerCaseId']))
    const notice = (await db.query<{ keys: string[] }>(`SELECT public.gridex_customer_legal_allowed_keys_v1('contract_end_notice') keys`)).rows[0].keys
    expect(notice).toEqual(['contractEndsOn', 'channel', 'noticeReference'])
  })
})

describe('AVT-051: the migration stops on existing duplicates', () => {
  it('fails with a clear error, changes nothing, and runs once the later request is closed', async () => {
    const db = await createPortalWithdrawalDb({ migrate: false })
    try {
      await seedTenants(db)
      const contract = id(200)
      await seedContract(db, { id: contract, companyId: A, customerId: owner, signedAt: '2026-12-05T10:00:00Z', deadlineAt: '2026-12-19T22:59:59Z' })
      const first = await recordWithdrawal(db, { contract, occurredOn: '2026-12-20' })
      const second = await recordWithdrawal(db, { contract, occurredOn: '2026-12-21' })
      await expect(applyPortalWithdrawalMigration(db)).rejects.toThrow('customer_legal_open_withdrawal_duplicates')
      const open = (await db.query<{ id: string }>(`SELECT id FROM customer_legal_records WHERE contract_id = $1 AND closed_at IS NULL ORDER BY id`, [contract])).rows
      expect(open.map(row => row.id).sort()).toEqual([first, second].sort())
      const indexes = (await db.query<{ indexname: string }>(`SELECT indexname FROM pg_indexes WHERE tablename = 'customer_legal_records'`)).rows.map(row => row.indexname)
      expect(indexes).toContain('customer_legal_records_identity_uidx')
      expect(indexes).not.toContain('customer_legal_records_open_withdrawal_uidx')
      await db.query(`SELECT public.gridex_close_customer_legal_record_v1($1, $2, $3)`, [A, second, staff])
      await applyPortalWithdrawalMigration(db)
      await expect(recordWithdrawal(db, { contract, occurredOn: '2026-12-22' })).rejects.toThrow(/customer_legal_records_open_withdrawal_uidx/)
    } finally {
      await db.close()
    }
  }, 60_000)
})

describe('AVT-047: the portal registration stores the request with an open withdrawal case', () => {
  let db: PGlite
  let contractNumber = 300
  const site = id(20), point = id(21)
  const newContract = async (input: { customer?: string; company?: string; meter?: string | null; actualStartAt?: string | null } = {}) => {
    const contract = id(contractNumber++)
    await seedContract(db, {
      id: contract, companyId: input.company ?? A, customerId: input.customer ?? owner, signedAt: '2026-12-05T10:00:00Z', deadlineAt: '2026-12-19T22:59:59Z',
      siteId: input.company === B ? null : site, meteringPointId: input.meter === undefined ? point : input.meter, actualStartAt: input.actualStartAt ?? null,
    })
    return contract
  }

  beforeAll(async () => {
    db = await createPortalWithdrawalDb()
    await seedTenants(db)
    await seedSite(db, { id: site, companyId: A, customerId: owner })
  }, 60_000)
  afterAll(async () => { await db.close() })

  it('creates the record, a withdrawal case, the follow-up task and a case event in one call', async () => {
    const contract = await newContract()
    const { details, result } = await register(db, { contract, receivedAt: '2026-12-21T08:30:00Z' })
    expect(result).toMatchObject({ existing: false, caseAttached: false, occurredOn: '2026-12-21' })
    const record = (await db.query<Row>(`SELECT id, company_id, customer_id, occurred_on::text, details, created_by, legal_basis FROM customer_legal_records WHERE contract_id = $1`, [contract])).rows
    expect(record).toEqual([{
      id: result.recordId, company_id: A, customer_id: owner, occurred_on: '2026-12-21', created_by: actor, legal_basis: 'Lag (2005:59) 2 kap. 10 a §',
      details: { ...details, customerCaseId: result.caseId },
    }])
    const cases = (await db.query<Row>(`SELECT id, company_id, customer_id, site_id, metering_point_id, case_type, status, priority, withdrawal_scenario,
        withdrawal_requested_at, (withdrawal_deadline_at AT TIME ZONE 'Europe/Stockholm')::text AS deadline_local, withdrawal_possible, switch_can_be_stopped,
        cancellation_status, billing_blocked, billing_manual_review, source, metadata, created_by
      FROM customer_cases WHERE customer_contract_id = $1`, [contract])).rows
    expect(cases).toEqual([expect.objectContaining({
      id: result.caseId, company_id: A, customer_id: owner, site_id: site, metering_point_id: point, case_type: 'withdrawal', status: 'action_required',
      priority: 'high', withdrawal_scenario: 'before_prodat_sent', withdrawal_possible: true, switch_can_be_stopped: true, cancellation_status: 'not_required',
      billing_blocked: false, billing_manual_review: true, source: 'customer_portal_withdrawal_v1', created_by: actor,
      deadline_local: '2026-12-21 23:59:59.999999',
      metadata: expect.objectContaining({ scopeType: 'contract', scopeId: contract, receiptReference: details.receiptReference, pendingStaffDecision: true }),
    })])
    expect(new Date(String(cases[0].withdrawal_requested_at)).toISOString()).toBe('2026-12-21T08:30:00.000Z')
    const tasks = (await db.query<Row>(`SELECT id, company_id, customer_id, site_id, metering_point_id, task_type, status, metadata FROM customer_operation_tasks WHERE metadata->>'contractId' = $1`, [contract])).rows
    expect(tasks).toEqual([{
      id: result.taskId, company_id: A, customer_id: owner, site_id: null, metering_point_id: point, task_type: 'customer_withdrawal_followup', status: 'open',
      metadata: expect.objectContaining({ contractId: contract, customerCaseId: result.caseId, receiptReference: details.receiptReference }),
    }])
    const events = (await db.query<Row>(`SELECT event_type, customer_id, payload FROM customer_case_events WHERE customer_case_id = $1`, [result.caseId])).rows
    expect(events).toEqual([{ event_type: 'portal_withdrawal_received', customer_id: owner, payload: expect.objectContaining({
      receiptReference: details.receiptReference, legalRecordId: result.recordId, receivedAt: '2026-12-21T08:30:00Z', followUpTaskId: result.taskId,
    }) }])
  })

  it('a second press, also after Swedish midnight, answers with the first receipt and writes nothing', async () => {
    const contract = await newContract()
    const first = await register(db, { contract, receivedAt: '2026-12-20T22:59:59Z' })
    expect(first.result.occurredOn).toBe('2026-12-20')
    const second = await register(db, { contract, receivedAt: '2026-12-20T23:00:00Z' })
    expect(second.result).toMatchObject({ existing: true, recordId: first.result.recordId, occurredOn: '2026-12-20',
      details: expect.objectContaining({ receiptReference: first.details.receiptReference }) })
    for (const table of ['customer_legal_records', 'customer_operation_tasks']) {
      const column = table === 'customer_legal_records' ? 'contract_id::text' : `metadata->>'contractId'`
      expect((await db.query(`SELECT 1 FROM ${table} WHERE ${column} = $1`, [contract])).rows).toHaveLength(1)
    }
    expect((await db.query(`SELECT 1 FROM customer_cases WHERE customer_contract_id = $1`, [contract])).rows).toHaveLength(1)
  })

  it('a withdrawal staff already registered answers too, without a portal receipt', async () => {
    const contract = await newContract()
    await recordWithdrawal(db, { contract, occurredOn: '2026-12-20' })
    const { result } = await register(db, { contract, receivedAt: '2026-12-21T08:30:00Z' })
    expect(result).toMatchObject({ existing: true, details: { channel: 'phone' } })
    expect((await db.query(`SELECT 1 FROM customer_cases WHERE customer_contract_id = $1`, [contract])).rows).toHaveLength(0)
  })

  it('attaches to the open withdrawal case of the contract, and opens a new one after a resolved case', async () => {
    const contract = await newContract()
    const open = (await db.query<{ id: string }>(`INSERT INTO customer_cases (company_id, customer_id, customer_contract_id, case_type, status, title)
      VALUES ($1, $2, $3, 'withdrawal', 'open', 'Ånger per telefon') RETURNING id`, [A, owner, contract])).rows[0].id
    const { result } = await register(db, { contract, receivedAt: '2026-12-21T08:30:00Z' })
    expect(result).toMatchObject({ existing: false, caseAttached: true, caseId: open })
    expect((await db.query(`SELECT 1 FROM customer_cases WHERE customer_contract_id = $1`, [contract])).rows).toHaveLength(1)

    const later = await newContract()
    await db.query(`INSERT INTO customer_cases (company_id, customer_id, customer_contract_id, case_type, status, title)
      VALUES ($1, $2, $3, 'withdrawal', 'resolved', 'Tidigare ånger') `, [A, owner, later])
    const fresh = await register(db, { contract: later, receivedAt: '2026-12-21T08:30:00Z' })
    expect(fresh.result.caseAttached).toBe(false)
    expect((await db.query(`SELECT status FROM customer_cases WHERE customer_contract_id = $1 ORDER BY status`, [later])).rows)
      .toEqual([{ status: 'action_required' }, { status: 'resolved' }])
  })

  it('a late request is not possible, an unassessed one stays possible for staff to decide', async () => {
    const late = await newContract()
    await register(db, { contract: late, receivedAt: '2026-12-22T08:30:00Z', details: portalDetails('2026-12-22T08:30:00Z', { withinDeadline: false }) })
    const unknown = await newContract()
    await register(db, { contract: unknown, receivedAt: '2026-12-22T08:30:00Z', details: portalDetails('2026-12-22T08:30:00Z', { withinDeadline: null, deadlineBasis: 'signing_time' }) })
    const rows = (await db.query<Row>(`SELECT customer_contract_id, withdrawal_possible FROM customer_cases WHERE customer_contract_id = ANY($1)`, [[late, unknown]])).rows
    expect(rows).toEqual(expect.arrayContaining([{ customer_contract_id: late, withdrawal_possible: false }, { customer_contract_id: unknown, withdrawal_possible: true }]))
  })

  it('reuses an open follow-up task for the contract instead of adding another', async () => {
    const contract = await newContract()
    const existing = (await db.query<{ id: string }>(`INSERT INTO customer_operation_tasks (company_id, customer_id, metering_point_id, task_type, status, title, metadata)
      VALUES ($1, $2, $3, 'customer_withdrawal_followup', 'in_progress', 'Följ upp ånger', jsonb_build_object('contractId', $4::text)) RETURNING id`, [A, owner, point, contract])).rows[0].id
    const { result } = await register(db, { contract, receivedAt: '2026-12-21T08:30:00Z' })
    expect(result.taskId).toBe(existing)
    expect((await db.query(`SELECT 1 FROM customer_operation_tasks WHERE metadata->>'contractId' = $1`, [contract])).rows).toHaveLength(1)
  })

  it('records the stage of the switch: started supply, sent switch or neither', async () => {
    const started = await newContract({ actualStartAt: '2026-12-15T23:00:00Z' })
    expect((await register(db, { contract: started, receivedAt: '2026-12-21T08:30:00Z' })).result.caseId).toBeTruthy()
    const sent = await newContract({ meter: null })
    await db.query(`INSERT INTO supplier_switch_requests (company_id, customer_id, site_id, metering_point_id, incoming_supplier_name, customer_contract_id, request_type, status, submitted_at)
      VALUES ($1, $2, $3, $5, 'Bolag A', $4, 'switch', 'submitted', '2026-12-10T10:00:00Z')`, [A, owner, site, sent, point])
    expect((await register(db, { contract: sent, receivedAt: '2026-12-21T08:30:00Z' })).result.caseId).toBeTruthy()
    const rows = (await db.query<Row>(`SELECT customer_contract_id, withdrawal_scenario, switch_can_be_stopped, cancellation_status FROM customer_cases
      WHERE customer_contract_id = ANY($1) ORDER BY withdrawal_scenario`, [[started, sent]])).rows
    expect(rows).toEqual([
      { customer_contract_id: sent, withdrawal_scenario: 'after_prodat_before_start', switch_can_be_stopped: true, cancellation_status: 'manual_review' },
      { customer_contract_id: started, withdrawal_scenario: 'cannot_stop_switch', switch_can_be_stopped: false, cancellation_status: 'manual_review' },
    ])
    // Without a metering point the follow-up holds the contract's site.
    expect((await db.query<Row>(`SELECT site_id, metering_point_id FROM customer_operation_tasks WHERE metadata->>'contractId' = $1`, [sent])).rows)
      .toEqual([{ site_id: site, metering_point_id: null }])
  })

  it('refuses a contract of another company or another customer and writes nothing', async () => {
    const contract = await newContract()
    const foreign = await newContract({ company: B, customer: foreignCustomer, meter: null })
    await expect(register(db, { company: B, customer: owner, contract, receivedAt: '2026-12-21T08:30:00Z' })).rejects.toThrow('portal_withdrawal_contract_not_found')
    await expect(register(db, { company: A, customer: foreignCustomer, contract: foreign, receivedAt: '2026-12-21T08:30:00Z' })).rejects.toThrow('portal_withdrawal_contract_not_found')
    await expect(register(db, { customer: otherCustomer, contract, receivedAt: '2026-12-21T08:30:00Z' })).rejects.toThrow('portal_withdrawal_contract_not_found')
    for (const target of [contract, foreign]) {
      expect((await db.query(`SELECT 1 FROM customer_legal_records WHERE contract_id = $1`, [target])).rows).toHaveLength(0)
      expect((await db.query(`SELECT 1 FROM customer_cases WHERE customer_contract_id = $1`, [target])).rows).toHaveLength(0)
    }
  })

  it('refuses a receipt whose day is not the Swedish day of the receipt time, and malformed input', async () => {
    const contract = await newContract()
    const details = portalDetails('2026-12-20T23:30:00Z', { receivedOn: '2026-12-20' })
    await expect(register(db, { contract, receivedAt: '2026-12-20T23:30:00Z', details })).rejects.toThrow('portal_withdrawal_receipt_day_mismatch')
    const crafted = portalDetails('2026-12-21T08:30:00Z', { receiptReference: 'ANGER-xyz' })
    await expect(register(db, { contract, receivedAt: '2026-12-21T08:30:00Z', details: crafted })).rejects.toThrow('portal_withdrawal_invalid_input')
    const extra = portalDetails('2026-12-21T08:30:00Z', { personalNumber: '191212121212' })
    await expect(register(db, { contract, receivedAt: '2026-12-21T08:30:00Z', details: extra })).rejects.toThrow('customer_legal_details_not_minimal')
    expect((await db.query(`SELECT 1 FROM customer_cases WHERE customer_contract_id = $1`, [contract])).rows).toHaveLength(0)
  })

  it('only the service role may call the registration', async () => {
    const grants = (await db.query<Row>(`SELECT has_function_privilege('anon', p.oid, 'EXECUTE') anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') auth,
        has_function_privilege('service_role', p.oid, 'EXECUTE') service, p.prosecdef definer
      FROM pg_proc p WHERE p.proname = 'gridex_register_portal_withdrawal_v1'`)).rows
    expect(grants).toEqual([{ anon: false, auth: false, service: true, definer: true }])
  })
})
