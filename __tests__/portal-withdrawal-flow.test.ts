// masterplan: G2-ANGERFUNKTION, F005
// Avtalsgranskning 2026-12-17, AVT-031, AVT-045, AVT-046, AVT-047 and AVT-051:
// submitPortalWithdrawal is called end to end. The Supabase transport is
// replaced by a small PostgREST stand-in over PGlite with the real current DDL
// and the forward migration 20261219100000_portal_withdrawal_case.sql.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const port = vi.hoisted(() => ({
  db: null as unknown,
  rpcOverride: null as null | ((name: string, args: Row) => Promise<unknown> | undefined),
}))

// --- PostgREST stand-in ------------------------------------------------------
function column(name: string): string {
  const json = /^([a-z_]+)->>([A-Za-z_]+)$/.exec(name)
  if (json) return `${json[1]}->>'${json[2]}'`
  if (!/^[a-z_]+$/.test(name)) throw new Error(`unsupported column ${name}`)
  return name
}

function splitTopLevel(text: string): string[] {
  const parts: string[] = []
  let depth = 0
  let current = ''
  for (const char of text) {
    if (char === '(') depth += 1
    if (char === ')') depth -= 1
    if (char === ',' && depth === 0) { parts.push(current); current = ''; continue }
    current += char
  }
  if (current) parts.push(current)
  return parts
}

function orFilter(text: string, params: unknown[]): string {
  return splitTopLevel(text).map((item) => {
    const nested = /^and\((.*)\)$/.exec(item)
    if (nested) return `(${splitTopLevel(nested[1]).map(part => orFilter(part, params)).join(' AND ')})`
    const [name, op, ...rest] = item.split('.')
    const value = rest.join('.')
    if (op === 'is' && value === 'null') return `${column(name)} IS NULL`
    params.push(value)
    if (op === 'eq') return `${column(name)}::text = $${params.length}`
    if (op === 'lt') return `${column(name)}::text < $${params.length}`
    throw new Error(`unsupported or filter ${item}`)
  }).join(' OR ')
}

function encode(value: unknown) {
  return value !== null && typeof value === 'object' && !(value instanceof Date) ? JSON.stringify(value) : value
}

function from(table: string) {
  const filters: Array<(params: unknown[]) => string> = []
  const orders: string[] = []
  let mode: 'select' | 'insert' | 'update' = 'select'
  let payload: Row | Row[] = {}
  let returning = false
  let single: 'maybe' | 'one' | null = null
  let limit: number | null = null
  let columns = '*'
  const run = async () => {
    const db = port.db as PGlite
    const params: unknown[] = []
    try {
      let sql: string
      if (mode === 'insert') {
        const rows = Array.isArray(payload) ? payload : [payload]
        const keys = Object.keys(rows[0])
        const values = rows.map(row => `(${keys.map((key) => { params.push(encode(row[key])); return `$${params.length}` }).join(', ')})`)
        sql = `INSERT INTO public.${table} (${keys.join(', ')}) VALUES ${values.join(', ')}${returning ? ' RETURNING *' : ''}`
      } else if (mode === 'update') {
        const sets = Object.entries(payload as Row).map(([key, value]) => { params.push(encode(value)); return `${key} = $${params.length}` })
        const where = filters.map(filter => filter(params))
        sql = `UPDATE public.${table} SET ${sets.join(', ')}${where.length ? ` WHERE ${where.join(' AND ')}` : ''}${returning ? ' RETURNING *' : ''}`
      } else {
        const where = filters.map(filter => filter(params))
        sql = `SELECT ${columns.replaceAll(' ', '')} FROM public.${table}${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`
          + `${orders.length ? ` ORDER BY ${orders.join(', ')}` : ''}${limit ? ` LIMIT ${limit}` : ''}`
      }
      const rows = JSON.parse(JSON.stringify((await db.query<Row>(sql, params)).rows)) as Row[]
      if (single === 'one' && rows.length !== 1) return { data: null, error: { message: 'single row expected', code: 'PGRST116' } }
      return { data: single ? rows[0] ?? null : (mode === 'select' || returning ? rows : null), error: null }
    } catch (error) {
      const failure = error as { message?: string; code?: string }
      return { data: null, error: { message: failure.message ?? String(error), code: failure.code } }
    }
  }
  const query: Record<string, unknown> = {
    select: (value = '*') => { if (mode === 'select') columns = value; else returning = true; return query },
    insert: (value: Row | Row[]) => { mode = 'insert'; payload = value; return query },
    update: (value: Row) => { mode = 'update'; payload = value; return query },
    eq: (name: string, value: unknown) => { filters.push((params) => { params.push(value); return `${column(name)} = $${params.length}` }); return query },
    in: (name: string, value: unknown[]) => { filters.push((params) => { params.push(value); return `${column(name)} = ANY($${params.length})` }); return query },
    is: (name: string) => { filters.push(() => `${column(name)} IS NULL`); return query },
    or: (text: string) => { filters.push((params) => `(${orFilter(text, params)})`); return query },
    order: (name: string, options?: { ascending?: boolean }) => { orders.push(`${column(name)} ${options?.ascending === false ? 'DESC' : 'ASC'}`); return query },
    limit: (count: number) => { limit = count; return query },
    maybeSingle: () => { single = 'maybe'; return run() },
    single: () => { single = 'one'; return run() },
    then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => run().then(resolve, reject),
  }
  return query
}

async function realRpc(name: string, args: Row) {
  const db = port.db as PGlite
  const keys = Object.keys(args)
  try {
    const result = await db.query<{ result: unknown }>(`SELECT public.${name}(${keys.map((key, index) => `${key} => $${index + 1}`).join(', ')}) result`,
      keys.map(key => encode(args[key])))
    return { data: result.rows[0].result, error: null }
  } catch (error) {
    return { data: null, error: { message: error instanceof Error ? error.message : String(error) } }
  }
}

async function rpc(name: string, args: Row) {
  const override = port.rpcOverride ? await port.rpcOverride(name, args) : undefined
  return override ?? realRpc(name, args)
}

const sender = vi.hoisted(() => ({ fail: null as string | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from, rpc } }))
vi.mock('@/lib/email/companyEmailSettings', () => ({
  getEffectiveSender: vi.fn(async (_companyId: string, options: Row) => {
    if (!options?.legalOrCritical || !options?.requireSendReady) throw new Error('legal sender required')
    if (sender.fail) throw new Error(sender.fail)
    return { from: 'Elbolaget <kund@elbolaget.test>', replyTo: 'kundservice@elbolaget.test', mode: 'verified_domain', senderEmail: 'kund@elbolaget.test', fromName: 'Elbolaget', domainVerifiedAt: '2026-01-01T00:00:00Z' }
  }),
}))
vi.mock('@/lib/tenant/emailBranding', async (original) => ({
  ...await original<typeof import('@/lib/tenant/emailBranding')>(),
  getTenantEmailBranding: async (companyId: string) => ({
    companyId, companyName: 'Elbolaget', displayName: 'Elbolaget', supportEmail: 'kundservice@elbolaget.test', billingEmail: null,
    senderEmail: 'kund@elbolaget.test', customerPortalName: 'Mina sidor', customerPortalUrl: 'https://portal.elbolaget.test', primaryColor: '#0f766e', logoUrl: null,
  }),
}))

import { findActiveSwitchLifecycleBlock } from '@/lib/operations/switchLifecycleBlocks'
import {
  PORTAL_WITHDRAWAL_RECEIPT_EMAIL_TYPE, listPortalOpenWithdrawals, portalWithdrawalInTime, portalWithdrawalWindow, readPortalWithdrawalReceipt,
  resendPortalWithdrawalReceipt, submitPortalWithdrawal,
} from '@/lib/customer-legal/portalWithdrawal'
import { createPortalWithdrawalDb, fixtureId as id, seedCompany, seedContract, seedCustomer, seedSite, type SeedContract } from './portal-withdrawal-fixture'

const db = () => port.db as PGlite
const A = id(1), B = id(2), consumer = id(10), business = id(11), foreign = id(12), noMail = id(13), actor = id(40), site = id(20), point = id(21)
let contractNumber = 500

async function contract(input: Partial<SeedContract> = {}) {
  const contractId = id(contractNumber++)
  await seedContract(db(), { id: contractId, companyId: A, customerId: consumer, siteId: site, meteringPointId: point, ...input })
  return contractId
}

/** The deadline online signing stores: the end of the Swedish day 14 after signing, without the weekday shift. */
function storedDeadline(dayFourteen: string, utcOffsetHours: 1 | 2) {
  return new Date(Date.parse(`${dayFourteen}T23:59:59.999Z`) - utcOffsetHours * 3_600_000).toISOString()
}

const submit = (contractId: string, now: string, customerIds = [consumer], companyId: string | null = A) =>
  submitPortalWithdrawal({ companyId, customerIds, contractId, actorUserId: actor, now: new Date(now) })

const recordFor = async (contractId: string) => (await db().query<{ details: Row; occurred_on: string }>(
  `SELECT details, occurred_on::text FROM customer_legal_records WHERE kind = 'withdrawal_request' AND contract_id = $1`, [contractId])).rows

beforeAll(async () => {
  port.db = await createPortalWithdrawalDb()
  await seedCompany(db(), A)
  await seedCompany(db(), B, 'Annat elbolag')
  await seedCustomer(db(), { id: consumer, companyId: A })
  await seedCustomer(db(), { id: business, companyId: A, type: 'business', name: 'Företaget AB' })
  await seedCustomer(db(), { id: noMail, companyId: A, email: null, name: 'Utan E-post' })
  await seedCustomer(db(), { id: foreign, companyId: B, name: 'Annan kund' })
  await seedSite(db(), { id: site, companyId: A, customerId: consumer })
}, 60_000)
afterAll(async () => { await db().close() })
beforeEach(() => { port.rpcOverride = null; sender.fail = null })

describe('AVT-031: one withdrawal deadline, the shifted last day', () => {
  it('signed 5 December 2026: a request at 09:30 on Monday 21 December is in time', async () => {
    const signed = await contract({ signedAt: '2026-12-05T10:00:00Z', deadlineAt: storedDeadline('2026-12-19', 1) })
    const receipt = await submit(signed, '2026-12-21T08:30:00Z')
    expect(receipt).toMatchObject({ receivedOn: '2026-12-21', lastWithdrawalDay: '2026-12-21', withinDeadline: true, receivedAt: '2026-12-21T08:30:00.000Z' })
    expect((await recordFor(signed))[0].details).toMatchObject({ withinDeadline: true, lastWithdrawalDay: '2026-12-21', deadlineBasis: 'stored_deadline' })
  })

  it.each([
    // Day 14 is Christmas Eve; Christmas, Boxing Day and a Sunday follow.
    { signedAt: '2026-12-10T09:00:00Z', dayFourteen: '2026-12-24', offset: 1 as const, lastDay: '2026-12-28', inTime: '2026-12-28T22:59:59.999Z', late: '2026-12-28T23:00:00.000Z' },
    // Day 14 is New Year's Eve; New Year's Day and a weekend follow.
    { signedAt: '2026-12-17T09:00:00Z', dayFourteen: '2026-12-31', offset: 1 as const, lastDay: '2027-01-04', inTime: '2027-01-04T22:59:59.999Z', late: '2027-01-04T23:00:00.000Z' },
    // Signed in winter time, the period ends in summer time (28 March 2027).
    { signedAt: '2027-03-20T09:00:00Z', dayFourteen: '2027-04-03', offset: 2 as const, lastDay: '2027-04-05', inTime: '2027-04-05T21:59:59.999Z', late: '2027-04-05T22:00:00.000Z' },
  ])('day 14 on $dayFourteen: the last second of $lastDay is in time, the next is late', async ({ signedAt, dayFourteen, offset, lastDay, inTime, late }) => {
    const deadlineAt = storedDeadline(dayFourteen, offset)
    const first = await contract({ signedAt, deadlineAt })
    expect(await submit(first, inTime)).toMatchObject({ lastWithdrawalDay: lastDay, withinDeadline: true })
    const second = await contract({ signedAt, deadlineAt })
    expect(await submit(second, late)).toMatchObject({ lastWithdrawalDay: lastDay, withinDeadline: false })
  })

  it('an older stored deadline without the end-of-day time gives the same last day', async () => {
    const legacy = await contract({ signedAt: '2026-12-05T10:00:00Z', deadlineAt: '2026-12-19T12:00:00Z' })
    expect(await submit(legacy, '2026-12-21T22:59:59.999Z')).toMatchObject({ lastWithdrawalDay: '2026-12-21', withinDeadline: true })
  })

  it('a consumer contract without a stored deadline keeps the right and staff assess what is not clearly in time', async () => {
    const distance = await contract({ signedAt: '2026-12-05T10:00:00Z', channel: 'web', distance: true })
    expect(await submit(distance, '2026-12-21T08:30:00Z')).toMatchObject({ lastWithdrawalDay: '2026-12-21', withinDeadline: true })
    expect((await recordFor(distance))[0].details).toMatchObject({ deadlineBasis: 'signing_time' })
    // Missing withdrawal information can extend the period: never "late", staff decide.
    const after = await contract({ signedAt: '2026-12-05T10:00:00Z', channel: 'web', distance: true })
    expect(await submit(after, '2027-02-01T08:30:00Z')).toMatchObject({ lastWithdrawalDay: '2026-12-21', withinDeadline: null })
    const unknownChannel = await contract({ signedAt: '2026-12-05T10:00:00Z', channel: 'in_person', distance: false })
    expect(await submit(unknownChannel, '2026-12-08T08:30:00Z')).toMatchObject({ withinDeadline: null })
  })

  it('without a stored deadline a business customer, an unsigned contract or one past the longest extension has no portal withdrawal', async () => {
    const forBusiness = await contract({ customerId: business, signedAt: '2026-12-05T10:00:00Z', siteId: null, meteringPointId: null })
    await expect(submit(forBusiness, '2026-12-08T08:30:00Z', [business])).rejects.toThrow('portal_withdrawal_no_withdrawal_right')
    const unsigned = await contract({ signedAt: null })
    await expect(submit(unsigned, '2026-12-08T08:30:00Z')).rejects.toThrow('portal_withdrawal_no_withdrawal_right')
    const old = await contract({ signedAt: '2025-11-01T10:00:00Z' })
    await expect(submit(old, '2026-12-08T08:30:00Z')).rejects.toThrow('portal_withdrawal_no_withdrawal_right')
    expect(await recordFor(forBusiness)).toEqual([])
  })

  it('the window helpers match the receipt', () => {
    const window = portalWithdrawalWindow({ withdrawal_deadline_at: storedDeadline('2026-12-19', 1) }, { customer_type: 'business' }, '2026-12-21')
    expect(window).toEqual({ basis: 'stored_deadline', lastDay: '2026-12-21' })
    expect(portalWithdrawalInTime(window!, '2026-12-21')).toBe(true)
    expect(portalWithdrawalInTime(window!, '2026-12-22')).toBe(false)
  })
})

describe('AVT-045: early start is only an explicit request', () => {
  it('actual supply start is recorded on its own and is not a request for early start', async () => {
    const started = await contract({ signedAt: '2026-12-05T10:00:00Z', deadlineAt: storedDeadline('2026-12-19', 1), actualStartAt: '2026-12-15T23:00:00Z' })
    await submit(started, '2026-12-16T08:30:00Z')
    expect((await recordFor(started))[0].details).toMatchObject({ earlyStartRequested: false, actualSupplyStarted: true })
    const notStarted = await contract({ signedAt: '2026-12-05T10:00:00Z', deadlineAt: storedDeadline('2026-12-19', 1) })
    await submit(notStarted, '2026-12-16T08:30:00Z')
    expect((await recordFor(notStarted))[0].details).toMatchObject({ earlyStartRequested: false, actualSupplyStarted: false })
  })
})

describe('AVT-046: receipt with the exact time and a durable receipt e-mail', () => {
  const outbox = async (contractId: string) => (await db().query<Row>(`SELECT o.email_type, o.to_email, o.from_email, o.subject, o.text_body, o.html_body, o.customer_case_id,
      o.communication_log_id, o.status FROM tenant_email_outbox o JOIN communication_logs l ON l.id = o.communication_log_id WHERE l.contract_id = $1 ORDER BY o.created_at`, [contractId])).rows
  const logs = async (contractId: string) => (await db().query<Row>(`SELECT id, status, idempotency_key, error_message, recipient_email, sender_email, company_id, customer_id
      FROM communication_logs WHERE contract_id = $1`, [contractId])).rows

  it('stores the receipt instant and queues one e-mail with its content, time and reference', async () => {
    const signed = await contract({ signedAt: '2026-12-05T10:00:00Z', deadlineAt: storedDeadline('2026-12-19', 1) })
    const receipt = await submit(signed, '2026-12-21T08:30:00Z')
    expect(receipt.receiptEmail).toBe('queued')
    const [record] = await recordFor(signed)
    expect(record.details).toMatchObject({ receivedAt: '2026-12-21T08:30:00.000Z', receivedOn: '2026-12-21', receiptReference: receipt.reference })
    expect(record.occurred_on).toBe('2026-12-21')
    const [log] = await logs(signed)
    expect(log).toMatchObject({ status: 'queued', idempotency_key: `portal-withdrawal-receipt:${receipt.reference}`, recipient_email: 'anna@example.test',
      sender_email: 'kund@elbolaget.test', company_id: A, customer_id: consumer })
    const mails = await outbox(signed)
    expect(mails).toHaveLength(1)
    expect(mails[0]).toMatchObject({ email_type: PORTAL_WITHDRAWAL_RECEIPT_EMAIL_TYPE, to_email: 'anna@example.test', status: 'queued', communication_log_id: log.id,
      customer_case_id: record.details.customerCaseId })
    const text = String(mails[0].text_body)
    for (const part of ['Jag vill ångra avtalet.', '21 december 2026', '09:30', receipt.reference, 'Anna Andersson', 'Rörligt elpris', 'Storgatan 1, 111 22, Stockholm', '2026-12-05', '2026-12-21']) {
      expect(text).toContain(part)
    }
    expect(String(mails[0].subject)).toContain(receipt.reference)
    // A second press neither registers again nor sends twice.
    expect(await submit(signed, '2026-12-21T09:00:00Z')).toMatchObject({ reference: receipt.reference, receiptEmail: 'queued' })
    expect(await outbox(signed)).toHaveLength(1)
    expect(await recordFor(signed)).toHaveLength(1)
  })

  it('a failed queue is recorded, the customer still gets the receipt, and a new press retries without a second request', async () => {
    const signed = await contract({ signedAt: '2026-12-05T10:00:00Z', deadlineAt: storedDeadline('2026-12-19', 1) })
    sender.fail = 'company_email_sender_not_ready'
    const receipt = await submit(signed, '2026-12-21T08:30:00Z')
    expect(receipt).toMatchObject({ withinDeadline: true, receiptEmail: 'failed' })
    expect(await recordFor(signed)).toHaveLength(1)
    expect(await logs(signed)).toEqual([expect.objectContaining({ status: 'failed', error_message: 'company_email_sender_not_ready' })])
    expect(await outbox(signed)).toEqual([])
    const caseId = (await recordFor(signed))[0].details.customerCaseId
    const events = (await db().query<Row>(`SELECT event_type, event_status, payload FROM customer_case_events WHERE customer_case_id = $1 ORDER BY created_at`, [caseId])).rows
    expect(events.map(event => [event.event_type, event.event_status])).toEqual([['portal_withdrawal_received', 'warning'], ['portal_withdrawal_receipt_email', 'warning']])
    expect(await readPortalWithdrawalReceipt({ companyId: A, customerIds: [consumer], reference: receipt.reference })).toMatchObject({ receiptEmail: 'failed' })

    sender.fail = null
    expect(await resendPortalWithdrawalReceipt({ companyId: A, customerIds: [consumer], contractId: signed, actorUserId: actor }))
      .toMatchObject({ reference: receipt.reference, receiptEmail: 'queued' })
    expect(await logs(signed)).toEqual([expect.objectContaining({ status: 'queued', error_message: null })])
    expect(await outbox(signed)).toHaveLength(1)
    expect(await recordFor(signed)).toHaveLength(1)
  })

  it('a customer without an e-mail address gets the receipt on the page only', async () => {
    const signed = await contract({ customerId: noMail, siteId: null, signedAt: '2026-12-05T10:00:00Z', deadlineAt: storedDeadline('2026-12-19', 1) })
    expect(await submit(signed, '2026-12-21T08:30:00Z', [noMail])).toMatchObject({ withinDeadline: true, receiptEmail: 'no_email' })
    expect(await logs(signed)).toEqual([])
  })

  it('a resend never registers a withdrawal', async () => {
    const signed = await contract({ signedAt: '2026-12-05T10:00:00Z', deadlineAt: storedDeadline('2026-12-19', 1) })
    await expect(resendPortalWithdrawalReceipt({ companyId: A, customerIds: [consumer], contractId: signed, actorUserId: actor })).rejects.toThrow('portal_withdrawal_not_registered')
    await expect(resendPortalWithdrawalReceipt({ companyId: A, customerIds: [foreign], contractId: signed, actorUserId: actor })).rejects.toThrow('portal_withdrawal_contract_not_found')
    expect(await recordFor(signed)).toEqual([])
  })

  it('reads only its own receipts: crafted, unknown and foreign references show nothing', async () => {
    const signed = await contract({ signedAt: '2026-12-05T10:00:00Z', deadlineAt: storedDeadline('2026-12-19', 1) })
    const receipt = await submit(signed, '2026-12-21T08:30:00Z')
    expect(await readPortalWithdrawalReceipt({ companyId: A, customerIds: [consumer], reference: receipt.reference }))
      .toEqual({ reference: receipt.reference, withinDeadline: true, receivedAt: '2026-12-21T08:30:00.000Z', receiptEmail: 'queued' })
    expect(await readPortalWithdrawalReceipt({ companyId: A, customerIds: [business], reference: receipt.reference })).toBeNull()
    expect(await readPortalWithdrawalReceipt({ companyId: B, customerIds: [consumer], reference: receipt.reference })).toBeNull()
    expect(await readPortalWithdrawalReceipt({ companyId: A, customerIds: [consumer], reference: 'ANGER-00000000' })).toBeNull()
    expect(await readPortalWithdrawalReceipt({ companyId: A, customerIds: [consumer], reference: `${receipt.reference}' OR '1'='1` })).toBeNull()
    const open = await listPortalOpenWithdrawals({ companyId: A, customerIds: [consumer], contractIds: [signed] })
    expect(open.get(signed)).toEqual({ reference: receipt.reference, receivedAt: '2026-12-21T08:30:00.000Z', receivedOn: '2026-12-21', receiptEmail: 'queued' })
    expect((await listPortalOpenWithdrawals({ companyId: A, customerIds: [business], contractIds: [signed] })).size).toBe(0)
  })
})

describe('AVT-047: the request holds switches and starts until staff decide', () => {
  it('the follow-up stops a new switch for the contract metering point and site', async () => {
    const signed = await contract({ signedAt: '2026-12-05T10:00:00Z', deadlineAt: storedDeadline('2026-12-19', 1) })
    const client = { from } as unknown as Parameters<typeof findActiveSwitchLifecycleBlock>[0]
    expect(await findActiveSwitchLifecycleBlock(client, { companyId: A, customerId: consumer, contractId: signed, siteId: site, meteringPointId: id(99) })).toBeNull()
    await submit(signed, '2026-12-21T08:30:00Z')
    const block = await findActiveSwitchLifecycleBlock(client, { companyId: A, customerId: consumer, contractId: signed, siteId: site, meteringPointId: point })
    expect(block).toMatchObject({ source: 'customer_operation_task', decisionType: 'withdrawal', companyId: A, customerId: consumer, meteringPointId: point })
    // Another company's switch for the same customer id is not held.
    expect(await findActiveSwitchLifecycleBlock(client, { companyId: B, customerId: consumer, contractId: signed, siteId: site, meteringPointId: point })).toBeNull()
  })

  it('another customer or company cannot withdraw the contract', async () => {
    const signed = await contract({ signedAt: '2026-12-05T10:00:00Z', deadlineAt: storedDeadline('2026-12-19', 1) })
    await expect(submit(signed, '2026-12-21T08:30:00Z', [business])).rejects.toThrow('portal_withdrawal_contract_not_found')
    await expect(submit(signed, '2026-12-21T08:30:00Z', [consumer], B)).rejects.toThrow('portal_withdrawal_contract_not_found')
    await expect(submit(signed, '2026-12-21T08:30:00Z', [consumer], null)).rejects.toThrow('portal_withdrawal_company_required')
    expect(await recordFor(signed)).toEqual([])
    expect((await db().query(`SELECT 1 FROM customer_cases WHERE customer_contract_id = $1`, [signed])).rows).toEqual([])
  })
})

// Moved here from customer-legal-flow-wiring.test.ts, whose minimal schema has
// no case tables (F005, huvudplan H32).
describe('F005: the owner who withdrew is the actor, first press wins', () => {
  it('stores who withdrew, and a new press gives the same receipt instead of a new withdrawal', async () => {
    const signed = await contract({ customerId: business, siteId: null, signedAt: '2027-03-31T10:00:00Z', deadlineAt: '2027-04-14T21:59:59Z' })
    const first = await submit(signed, '2027-04-10T10:00:00Z', [business])
    const again = await submit(signed, '2027-04-11T10:00:00Z', [business])
    expect(again).toMatchObject({ reference: first.reference, withinDeadline: true })
    expect((await db().query(`SELECT created_by FROM customer_legal_records WHERE kind = 'withdrawal_request' AND contract_id = $1`, [signed])).rows)
      .toEqual([{ created_by: actor }])
  })

  it('registers nothing when staff already have an open withdrawal for the contract', async () => {
    const signed = await contract({ signedAt: '2027-04-30T10:00:00Z', deadlineAt: '2027-05-14T21:59:59Z' })
    await db().query(`SELECT public.gridex_record_customer_legal_event_v1($1, 'withdrawal_request', $2, $3)`, [A, JSON.stringify({
      customerId: consumer, contractId: signed, occurredOn: '2027-05-02', details: { channel: 'phone' }, legalBasis: 'Lag (2005:59) 2 kap. 10 a §',
    }), id(41)])
    await expect(submit(signed, '2027-05-03T10:00:00Z')).rejects.toThrow('portal_withdrawal_already_registered')
    expect(await recordFor(signed)).toHaveLength(1)
    expect((await db().query(`SELECT 1 FROM customer_cases WHERE customer_contract_id = $1`, [signed])).rows).toEqual([])
  })

  it('requires a signed-in user as the actor', async () => {
    const signed = await contract({ signedAt: '2027-03-31T10:00:00Z', deadlineAt: '2027-04-14T21:59:59Z' })
    await expect(submitPortalWithdrawal({ companyId: A, customerIds: [consumer], contractId: signed, actorUserId: '' })).rejects.toThrow('portal_withdrawal_actor_required')
  })
})

describe('AVT-051: two presses at the same moment', () => {
  it('the unique index stops the second request and the first press receipt is the answer', async () => {
    const signed = await contract({ signedAt: '2026-12-05T10:00:00Z', deadlineAt: storedDeadline('2026-12-19', 1) })
    let parallel = ''
    port.rpcOverride = async (name, args) => {
      if (name !== 'gridex_register_portal_withdrawal_v1') return undefined
      port.rpcOverride = null
      // The other press commits first, at 23:59:59 the evening before.
      const details = { ...(args.p_details as Row), receiptReference: 'ANGER-0000FFFF', receivedAt: '2026-12-20T22:59:59.000Z', receivedOn: '2026-12-20' }
      parallel = String(details.receiptReference)
      const first = await realRpc(name, { ...args, p_received_at: details.receivedAt, p_details: details })
      expect(first.error).toBeNull()
      return { data: null, error: { message: 'duplicate key value violates unique constraint "customer_legal_records_open_withdrawal_uidx"' } }
    }
    const receipt = await submit(signed, '2026-12-20T23:00:00Z')
    expect(receipt).toMatchObject({ reference: parallel, receivedOn: '2026-12-20' })
    expect(await recordFor(signed)).toHaveLength(1)
  })
})
