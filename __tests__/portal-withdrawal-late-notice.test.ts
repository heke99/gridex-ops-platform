// masterplan: G2-ANGERFUNKTION
// Owner decision 2026-12-19 (samlad åtgärdsplan 8.1 "Svar 2v"): a withdrawal
// attempt in the portal after the 14 days is refused, and the customer gets an
// e-mail that the period has passed and to contact the company's customer
// service. The e-mail is the company's own template (withdrawal.portal_late_notice)
// with the company's own contact details, queued once per contract and attempt
// day through sendCompanyEmail and logged on the customer's communication log.
// submitPortalWithdrawal is called end to end over PGlite with the real DDL.
import fs from 'node:fs'
import path from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const port = vi.hoisted(() => ({ db: null as unknown }))
const sender = vi.hoisted(() => ({ fail: null as string | null }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { createPostgrestStandIn } = await import('./portal-withdrawal-postgrest')
  return { supabaseService: createPostgrestStandIn(() => port.db as PGlite) }
})
vi.mock('@/lib/email/companyEmailSettings', () => ({
  getEffectiveSender: vi.fn(async (companyId: string, options: Row) => {
    if (!options?.legalOrCritical || !options?.requireSendReady) throw new Error('legal sender required')
    if (sender.fail) throw new Error(sender.fail)
    const domain = companyId.endsWith('1') ? 'elbolaget.test' : companyId.endsWith('2') ? 'annat.test' : 'tredje.test'
    return { from: `Bolag <kund@${domain}>`, replyTo: null, mode: 'verified_domain', senderEmail: `kund@${domain}`, fromName: 'Bolag', domainVerifiedAt: '2026-01-01T00:00:00Z' }
  }),
}))
vi.mock('@/lib/tenant/emailBranding', async (original) => ({
  ...await original<typeof import('@/lib/tenant/emailBranding')>(),
  getTenantEmailBranding: async (companyId: string) => ({
    companyId, companyName: 'Elbolaget', displayName: 'Elbolaget', supportEmail: 'kundservice@elbolaget.test', billingEmail: null,
    senderEmail: 'kund@elbolaget.test', customerPortalName: 'Mina sidor', customerPortalUrl: 'https://portal.elbolaget.test', primaryColor: '#0f766e', logoUrl: null,
  }),
}))

import {
  PortalWithdrawalPeriodPassedError, portalWithdrawalPeriodPassed, submitPortalWithdrawal,
} from '@/lib/customer-legal/portalWithdrawal'
import { WITHDRAWAL_LATE_NOTICE_TEMPLATE_KEY, readWithdrawalLateNotice } from '@/lib/email/withdrawalLateNotice'
import { createPortalWithdrawalDb, fixtureId as id, seedCompany, seedContract, seedCustomer, type SeedContract } from './portal-withdrawal-fixture'

const db = () => port.db as PGlite
const A = id(1), B = id(2), C = id(3)
const consumer = id(10), business = id(11), consumerB = id(12), consumerC = id(13), noMail = id(14), soleTrader = id(15), actor = id(40)
let contractNumber = 700

async function contract(input: Partial<SeedContract> = {}) {
  const contractId = id(contractNumber++)
  await seedContract(db(), { id: contractId, companyId: A, customerId: consumer, ...input })
  return contractId
}

// Signed Saturday 5 December 2026: day 14 is Saturday 19 December, the last day Monday 21 December.
const SIGNED = '2026-12-05T10:00:00Z'
const DEADLINE = '2026-12-19T22:59:59.999Z'

const submit = (contractId: string, now: string, customerIds = [consumer], companyId: string = A) =>
  submitPortalWithdrawal({ companyId, customerIds, contractId, actorUserId: actor, now: new Date(now) })

async function lateError(promise: Promise<unknown>): Promise<PortalWithdrawalPeriodPassedError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(PortalWithdrawalPeriodPassedError)
    return error as PortalWithdrawalPeriodPassedError
  }
  throw new Error('expected the late attempt to be refused')
}

const outbox = async (contractId: string) => (await db().query<Row>(`SELECT o.company_id, o.customer_id, o.to_email, o.from_email, o.subject, o.html_body, o.text_body,
    o.email_type, o.status, o.communication_log_id FROM tenant_email_outbox o JOIN communication_logs l ON l.id = o.communication_log_id
    WHERE l.contract_id = $1 AND l.template_key = $2 ORDER BY o.created_at`, [contractId, WITHDRAWAL_LATE_NOTICE_TEMPLATE_KEY])).rows
const logs = async (contractId: string) => (await db().query<Row>(`SELECT company_id, customer_id, contract_id, event_key, template_key, status,
    recipient_email, error_message, metadata FROM communication_logs WHERE contract_id = $1 ORDER BY created_at`, [contractId])).rows
const withdrawals = async (contractId: string) => (await db().query<Row>(
  `SELECT id FROM customer_legal_records WHERE kind = 'withdrawal_request' AND contract_id = $1`, [contractId])).rows

function realDdl(table: string) {
  const schema = fs.readFileSync(path.join(process.cwd(), 'supabase', 'schema.sql'), 'utf8')
  const found = schema.match(new RegExp(String.raw`CREATE TABLE public\.${table} \(.*?\n\);`, 's'))
  if (!found) throw new Error(`Missing real table DDL ${table}`)
  return found[0]
}

async function companyTemplate(companyId: string, subject: string, body: string) {
  await db().query(`INSERT INTO company_email_templates (company_id, template_key, name, subject, body_html, body_text, language, is_active)
    VALUES ($1, $2, 'Egen mall', $3, $4, $5, 'sv', true)`, [companyId, WITHDRAWAL_LATE_NOTICE_TEMPLATE_KEY, subject, `<p>${body}</p>`, body])
}

beforeAll(async () => {
  port.db = await createPortalWithdrawalDb()
  for (const table of ['company_email_settings', 'tenant_legal_profiles', 'email_event_rules']) await db().exec(realDdl(table))
  await seedCompany(db(), A)
  await seedCompany(db(), B, 'Annat elbolag')
  await seedCompany(db(), C, 'Tredje elbolaget')
  // A: customer service in the legal profile; B: its own details on the company row.
  await db().query(`UPDATE companies SET support_email = 'allmant@elbolaget.test', phone = '08-111 11 11', website = 'https://elbolaget.test' WHERE id = $1`, [A])
  await db().query(`INSERT INTO tenant_legal_profiles (company_id, legal_name, organization_number, customer_service_email, phone, website)
    VALUES ($1, 'Elbolaget AB', '556000-0001', 'kundservice@elbolaget.test', '08-123 45 67', 'https://elbolaget.test/kundservice')`, [A])
  await db().query(`UPDATE companies SET support_email = 'hjalp@annat.test', phone = '031-222 22 22' WHERE id = $1`, [B])
  await seedCustomer(db(), { id: consumer, companyId: A })
  await seedCustomer(db(), { id: business, companyId: A, type: 'business', name: 'Företaget AB', orgNumber: '556677-8899', email: 'ab@example.test' })
  await seedCustomer(db(), { id: soleTrader, companyId: A, type: 'business', name: 'Annas Firma', orgNumber: '19800101-1234', email: 'firma@example.test' })
  await seedCustomer(db(), { id: noMail, companyId: A, email: null, name: 'Utan E-post' })
  await seedCustomer(db(), { id: consumerB, companyId: B, name: 'Bertil Berg', email: 'bertil@example.test' })
  await seedCustomer(db(), { id: consumerC, companyId: C, name: 'Cecilia Carlsson', email: 'cecilia@example.test' })
  // Each company's own wording; the other company's must never be used.
  await companyTemplate(A, 'A-MALL: ångerfristen har gått ut för {{contract_name}}',
    'A-TEXT Hej {{customer_name}}. Tecknat {{signed_at}}, sista dag {{cancellation_deadline}}. Kontakta {{company_name}}: {{customer_service_contact}}.')
  await companyTemplate(B, 'B-MALL: för sent att ångra', 'B-TEXT Hej {{customer_name}}. Ring {{support_phone}} eller mejla {{support_email}}.')
}, 60_000)
afterAll(async () => { await db().close() })
beforeEach(() => { sender.fail = null })

describe('a late withdrawal attempt is refused and the company e-mails its customer service contact', () => {
  it('refuses the attempt, registers nothing and queues exactly one e-mail in the company template with its own contact', async () => {
    const late = await contract({ signedAt: SIGNED, deadlineAt: DEADLINE })
    const error = await lateError(submit(late, '2026-12-22T08:30:00Z'))
    expect(error).toMatchObject({ message: 'portal_withdrawal_period_passed', lastWithdrawalDay: '2026-12-21', attemptDay: '2026-12-22', notice: 'sent' })
    expect(await withdrawals(late)).toEqual([])

    const mails = await outbox(late)
    expect(mails).toHaveLength(1)
    expect(mails[0]).toMatchObject({ company_id: A, customer_id: consumer, to_email: 'anna@example.test', from_email: 'Bolag <kund@elbolaget.test>',
      email_type: WITHDRAWAL_LATE_NOTICE_TEMPLATE_KEY, status: 'queued', subject: 'A-MALL: ångerfristen har gått ut för Rörligt elpris' })
    const text = String(mails[0].text_body)
    for (const part of ['A-TEXT Hej Anna Andersson', 'sista dag 2026-12-21', 'Kontakta Elbolaget',
      'e-post kundservice@elbolaget.test', 'telefon 08-123 45 67', 'webbplats https://elbolaget.test/kundservice', '5 december 2026']) {
      expect(text).toContain(part)
    }
    expect(text).not.toContain('2026-12-05T')
    expect(text).not.toMatch(/B-TEXT|annat\.test|031-222/)

    expect(await logs(late)).toEqual([expect.objectContaining({ company_id: A, customer_id: consumer, contract_id: late, status: 'queued',
      event_key: WITHDRAWAL_LATE_NOTICE_TEMPLATE_KEY, template_key: WITHDRAWAL_LATE_NOTICE_TEMPLATE_KEY, recipient_email: 'anna@example.test',
      metadata: expect.objectContaining({ attempt_day: '2026-12-22', last_withdrawal_day: '2026-12-21', contract_id: late }) })])
  })

  it('repeated late presses the same day send one e-mail; the next day is a new attempt', async () => {
    const late = await contract({ signedAt: SIGNED, deadlineAt: DEADLINE })
    for (const at of ['2026-12-22T08:30:00Z', '2026-12-22T08:31:00Z', '2026-12-22T20:00:00Z']) {
      expect((await lateError(submit(late, at))).notice).toBe('sent')
    }
    expect(await outbox(late)).toHaveLength(1)
    expect(await logs(late)).toHaveLength(1)
    await lateError(submit(late, '2026-12-23T08:30:00Z'))
    expect(await outbox(late)).toHaveLength(2)
  })

  it('uses the company\'s current customer service, not the contact locked on the contract at signing', async () => {
    const late = await contract({ signedAt: SIGNED, deadlineAt: DEADLINE })
    await db().query(`UPDATE customer_contracts SET tenant_communication_snapshot = $2 WHERE id = $1`,
      [late, JSON.stringify({ support_email: 'gammal@elbolaget.test', phone: '08-000 00 00' })])
    await lateError(submit(late, '2026-12-22T08:30:00Z'))
    const text = String((await outbox(late))[0].text_body)
    expect(text).toContain('e-post kundservice@elbolaget.test, telefon 08-123 45 67')
    expect(text).not.toMatch(/gammal@|08-000/)
  })

  it('another company uses its own template and its own contact, never company A\'s', async () => {
    const lateB = await contract({ companyId: B, customerId: consumerB, signedAt: SIGNED, deadlineAt: DEADLINE })
    expect((await lateError(submit(lateB, '2026-12-22T08:30:00Z', [consumerB], B))).notice).toBe('sent')
    const [mail] = await outbox(lateB)
    expect(mail).toMatchObject({ company_id: B, customer_id: consumerB, to_email: 'bertil@example.test', subject: 'B-MALL: för sent att ångra' })
    expect(String(mail.text_body)).toBe('B-TEXT Hej Bertil Berg. Ring 031-222 22 22 eller mejla hjalp@annat.test.')
    expect(String(mail.html_body)).not.toMatch(/A-TEXT|elbolaget\.test|08-123/)
  })

  it('a company without its own template gets the default text with its general contact', async () => {
    await db().query(`UPDATE companies SET primary_contact_email = 'info@tredje.test' WHERE id = $1`, [C])
    const lateC = await contract({ companyId: C, customerId: consumerC, signedAt: SIGNED, deadlineAt: DEADLINE })
    expect((await lateError(submit(lateC, '2026-12-22T08:30:00Z', [consumerC], C))).notice).toBe('sent')
    const [mail] = await outbox(lateC)
    expect(mail).toMatchObject({ company_id: C, to_email: 'cecilia@example.test', subject: 'Ångerfristen för ditt avtal hos Tredje elbolaget har gått ut' })
    const text = String(mail.text_body)
    expect(text).toContain('gick ut 2026-12-21')
    expect(text).toContain('kontakta vår kundtjänst: e-post info@tredje.test.')
    expect(text).not.toMatch(/elbolaget\.test|annat\.test/)
  })

  it('without any contact to give, nothing is sent and the log tells staff why', async () => {
    await db().query(`UPDATE companies SET primary_contact_email = NULL, support_email = NULL, phone = NULL, website = NULL WHERE id = $1`, [C])
    const lateC = await contract({ companyId: C, customerId: consumerC, signedAt: SIGNED, deadlineAt: DEADLINE })
    expect((await lateError(submit(lateC, '2026-12-22T08:30:00Z', [consumerC], C))).notice).toBe('blocked')
    expect((await lateError(submit(lateC, '2026-12-22T09:30:00Z', [consumerC], C))).notice).toBe('blocked')
    expect(await outbox(lateC)).toEqual([])
    const stored = await logs(lateC)
    expect(stored).toEqual([expect.objectContaining({ company_id: C, customer_id: consumerC, status: 'failed',
      error_message: expect.stringContaining('saknar kontaktuppgifter till kundtjänst'),
      metadata: expect.objectContaining({ blocked_reason: 'company_customer_service_contact_missing' }) })])
    expect(await readWithdrawalLateNotice({ companyId: C, customerIds: [consumerC], contractId: lateC, attemptDay: '2026-12-22' }))
      .toEqual({ state: 'blocked', lastWithdrawalDay: '2026-12-21' })
    // Once the company has a contact, the next press sends the notice on the same log.
    await db().query(`UPDATE companies SET phone = '090-333 33 33' WHERE id = $1`, [C])
    expect((await lateError(submit(lateC, '2026-12-22T10:30:00Z', [consumerC], C))).notice).toBe('sent')
    expect(await outbox(lateC)).toHaveLength(1)
    expect(await logs(lateC)).toHaveLength(1)
  })

  it('a failed queue is recorded on the log and the portal does not claim an e-mail was sent', async () => {
    const late = await contract({ signedAt: SIGNED, deadlineAt: DEADLINE })
    sender.fail = 'company_email_sender_not_ready'
    expect((await lateError(submit(late, '2026-12-22T08:30:00Z'))).notice).toBe('failed')
    expect(await outbox(late)).toEqual([])
    expect(await readWithdrawalLateNotice({ companyId: A, customerIds: [consumer], contractId: late, attemptDay: '2026-12-22' }))
      .toEqual({ state: 'failed', lastWithdrawalDay: '2026-12-21' })
  })

  it('a customer without an e-mail address is refused without a mail', async () => {
    const late = await contract({ customerId: noMail, signedAt: SIGNED, deadlineAt: DEADLINE })
    expect((await lateError(submit(late, '2026-12-22T08:30:00Z', [noMail]))).notice).toBe('no_email')
    expect(await logs(late)).toEqual([])
  })

  it('a sole trader is late like a consumer; an AB has no right at all and gets no mail', async () => {
    const firm = await contract({ customerId: soleTrader, signedAt: SIGNED, deadlineAt: DEADLINE })
    expect((await lateError(submit(firm, '2026-12-22T08:30:00Z', [soleTrader]))).notice).toBe('sent')
    const ab = await contract({ customerId: business, signedAt: SIGNED, deadlineAt: DEADLINE })
    await expect(submit(ab, '2026-12-22T08:30:00Z', [business])).rejects.toThrow('portal_withdrawal_no_withdrawal_right')
    await expect(submit(ab, '2026-12-08T08:30:00Z', [business])).rejects.toThrow('portal_withdrawal_no_withdrawal_right')
    expect(await logs(ab)).toEqual([])
    expect(portalWithdrawalPeriodPassed({ signed_at: SIGNED }, { customer_type: 'business', org_number: '556677-8899' }, '2026-12-22')).toBeNull()
    expect(portalWithdrawalPeriodPassed({ signed_at: null, withdrawal_deadline_at: null }, { customer_type: 'private' }, '2026-12-22')).toBeNull()
    expect(portalWithdrawalPeriodPassed({ signed_at: SIGNED }, { customer_type: 'private' }, '2026-12-21')).toBeNull()
    expect(portalWithdrawalPeriodPassed({ signed_at: SIGNED }, { customer_type: 'private' }, '2026-12-22')).toBe('2026-12-21')
  })

  it('a consumer in time keeps the receipt flow and gets no late notice', async () => {
    const inTime = await contract({ signedAt: SIGNED, deadlineAt: DEADLINE })
    expect(await submit(inTime, '2026-12-21T08:30:00Z')).toMatchObject({ withinDeadline: true, lastWithdrawalDay: '2026-12-21', receiptEmail: 'queued' })
    expect(await withdrawals(inTime)).toHaveLength(1)
    expect((await logs(inTime)).map(log => log.template_key)).toEqual(['withdrawal.portal_receipt'])
  })

  it('only the contract\'s own customer in the same company: another customer or company is refused before any mail', async () => {
    const late = await contract({ signedAt: SIGNED, deadlineAt: DEADLINE })
    await expect(submit(late, '2026-12-22T08:30:00Z', [consumerB], A)).rejects.toThrow('portal_withdrawal_contract_not_found')
    await expect(submit(late, '2026-12-22T08:30:00Z', [consumer], B)).rejects.toThrow('portal_withdrawal_contract_not_found')
    expect(await logs(late)).toEqual([])
  })

  it('the portal reads the notice only for the customer\'s own customers, this contract and day', async () => {
    const late = await contract({ signedAt: SIGNED, deadlineAt: DEADLINE })
    await lateError(submit(late, '2026-12-22T08:30:00Z'))
    expect(await readWithdrawalLateNotice({ companyId: A, customerIds: [consumer], contractId: late, attemptDay: '2026-12-22' }))
      .toEqual({ state: 'sent', lastWithdrawalDay: '2026-12-21' })
    expect(await readWithdrawalLateNotice({ companyId: A, customerIds: [consumer], contractId: late, attemptDay: '2026-12-23' })).toBeNull()
    expect(await readWithdrawalLateNotice({ companyId: A, customerIds: [soleTrader], contractId: late, attemptDay: '2026-12-22' })).toBeNull()
    expect(await readWithdrawalLateNotice({ companyId: B, customerIds: [consumer], contractId: late, attemptDay: '2026-12-22' })).toBeNull()
    expect(await readWithdrawalLateNotice({ companyId: A, customerIds: [], contractId: late, attemptDay: '2026-12-22' })).toBeNull()
  })
})
