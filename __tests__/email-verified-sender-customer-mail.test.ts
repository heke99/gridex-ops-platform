// Owner decision 2026-12-20 ("Alla kundmejl"): every e-mail to a customer goes only from the
// company's own verified domain and sender address, never from the platform sender. The real
// send pipeline (sendCompanyEmail, communication logs, templates, renderer), the real outbox
// worker and the real hold/release module run against an in-memory database; only the provider,
// the tenant operation policy and the GDPR restriction are stubbed. Two companies:
// "Gridex El AB" (A) with a verified domain and "gridex el 2" (B), an onboarding company whose
// domain is not verified and whose settings still allow the platform sender. Fixture data only.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const A = 'a0000000-0000-4000-8000-00000000000a'
const B = 'b0000000-0000-4000-8000-00000000000b'
const PLATFORM = 'noreply@plattform.example'

const io = vi.hoisted(() => {
  process.env.PLATFORM_FALLBACK_FROM_EMAIL = 'noreply@plattform.example'
  return { tables: {} as Record<string, Row[]>, sent: [] as Row[], seq: 0 }
})

// ---------------------------------------------------------------------------------------------
// In-memory database: enough of the PostgREST builder for the code under test.
// ---------------------------------------------------------------------------------------------
function columnValue(row: Row, column: string) {
  const json = /^(\w+)->>(\w+)$/.exec(column)
  if (json) {
    const parent = row[json[1]]
    return parent && typeof parent === 'object' ? (parent as Row)[json[2]] : undefined
  }
  return row[column]
}

function uniqueViolation(table: string, row: Row) {
  if (table !== 'customer_operation_tasks') return false
  const rows = io.tables[table] ?? []
  if (row.task_type === 'email_verified_sender_required') {
    return rows.some((other) => other.company_id === row.company_id && other.task_type === row.task_type &&
      ['open', 'in_progress', 'blocked'].includes(String(other.status)))
  }
  if (row.task_type === 'email_held_legal_post_required') {
    const key = (row.metadata as Row | undefined)?.heldMailKey
    return rows.some((other) => other.company_id === row.company_id && other.task_type === row.task_type &&
      (other.metadata as Row | undefined)?.heldMailKey === key)
  }
  return false
}

function query(table: string) {
  const filters: ((row: Row) => boolean)[] = []
  let mode: 'select' | 'update' | 'insert' = 'select'
  let patch: Row | null = null
  let inserts: Row[] = []
  let orderBy: { column: string; ascending: boolean } | null = null
  let max: number | null = null
  let countOnly = false

  const execute = () => {
    const store = (io.tables[table] ??= [])
    if (mode === 'insert') {
      const created: Row[] = []
      for (const value of inserts) {
        if (uniqueViolation(table, value)) return { data: null, error: { code: '23505', message: 'duplicate key value' }, count: null }
        const row = { id: value.id ?? `${table}-${++io.seq}`, created_at: new Date(Date.now() + io.seq).toISOString(), ...value }
        store.push(row)
        created.push(row)
      }
      return { data: created.map((row) => ({ ...row })), error: null, count: null }
    }
    let matched = store.filter((row) => filters.every((filter) => filter(row)))
    if (mode === 'update' && patch) {
      matched.forEach((row) => Object.assign(row, patch))
    }
    if (orderBy) {
      const { column, ascending } = orderBy
      matched = [...matched].sort((x, y) => (String(x[column]) < String(y[column]) ? -1 : String(x[column]) > String(y[column]) ? 1 : 0) * (ascending ? 1 : -1))
    }
    if (max !== null) matched = matched.slice(0, max)
    if (countOnly) return { data: null, error: null, count: matched.length }
    return { data: matched.map((row) => ({ ...row })), error: null, count: matched.length }
  }
  const single = async () => {
    const result = execute()
    return { data: result.data?.[0] ?? null, error: result.error }
  }
  const q: Record<string, unknown> = {
    select: (_columns?: string, options?: { count?: string; head?: boolean }) => { if (options?.head) countOnly = true; return q },
    insert: (value: Row | Row[]) => { mode = 'insert'; inserts = Array.isArray(value) ? value : [value]; return q },
    update: (value: Row) => { mode = 'update'; patch = value; return q },
    eq: (column: string, value: unknown) => { filters.push((row) => columnValue(row, column) === value); return q },
    neq: (column: string, value: unknown) => { filters.push((row) => columnValue(row, column) !== value); return q },
    in: (column: string, values: unknown[]) => { filters.push((row) => values.includes(columnValue(row, column))); return q },
    is: (column: string, value: unknown) => { filters.push((row) => (row[column] ?? null) === value); return q },
    gte: (column: string, value: string) => { filters.push((row) => String(row[column]) >= value); return q },
    lt: (column: string, value: string) => { filters.push((row) => String(row[column]) < value); return q },
    lte: (column: string, value: string) => { filters.push((row) => String(row[column]) <= value); return q },
    or: (expression: string) => {
      const due = /next_attempt_at\.lte\.(.+)$/.exec(expression)?.[1]
      if (due) filters.push((row) => row.next_attempt_at == null || String(row.next_attempt_at) <= due)
      return q
    },
    order: (column: string, options?: { ascending?: boolean }) => { orderBy = { column, ascending: options?.ascending !== false }; return q },
    limit: (count: number) => { max = count; return q },
    maybeSingle: single,
    single,
    then: (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) => Promise.resolve(execute()).then(resolve, reject),
  }
  return q
}

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: { from: (table: string) => query(table), rpc: async () => ({ data: null, error: null }) },
}))
vi.mock('@/lib/tenant/operationPolicy', () => ({
  getTenantOperationDecision: async () => ({ allowed: true, reason_code: 'allowed', company_status: 'active' }),
}))
vi.mock('@/lib/gdpr/restriction', () => ({ CUSTOMER_PROCESSING_RESTRICTED: 'customer_processing_restricted', isCustomerProcessingRestricted: async () => false }))
vi.mock('@/lib/email/emailDomainEvents', () => ({ emitCommunicationSentDomainEvents: async () => undefined }))
vi.mock('@/lib/email/resendWebhookEvents', () => ({ replayPendingResendEventsForMessage: async () => undefined }))
vi.mock('@/lib/email/providers', () => ({
  EmailProviderBeforeRequestError: class extends Error {},
  getEmailProvider: () => ({
    sendEmail: async (input: Row) => {
      io.sent.push(input)
      return { providerMessageId: `provider-${io.sent.length}`, status: 'sent' }
    },
  }),
}))

import { sendCompanyEmail } from '@/lib/email/sendCompanyEmail'
import { processTenantEmailOutbox, sendTenantEmailNow } from '@/lib/email/emailOutbox'
import {
  HELD_LEGAL_MAIL_POST_TASK_TYPE,
  VERIFIED_SENDER_TASK_TITLE,
  VERIFIED_SENDER_TASK_TYPE,
  readVerifiedSenderHoldSummary,
  releaseHeldCustomerEmails,
  releaseHeldCustomerEmailsForVerifiedCompanies,
  releaseHeldOutboxRow,
} from '@/lib/email/verifiedSenderHold'
import { getEffectiveSender } from '@/lib/email/companyEmailSettings'

const template = (companyId: string, key: string) => ({
  id: `tpl-${companyId}-${key}`, company_id: companyId, template_key: key, name: key, language: 'sv', is_active: true,
  subject: 'Hej {{customer_name}}', body_html: '<p>Hej {{customer_name}}</p>', body_text: 'Hej {{customer_name}}',
  created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z',
})

const settings = {
  [A]: { id: 'settings-a', company_id: A, is_active: true, sender_mode: 'verified_domain', verification_status: 'verified', fallback_allowed: true,
    sender_name: 'Kundtjänst Gridex El', sender_email: 'kundtjanst@gridex-el.example', domain: 'gridex-el.example',
    reply_to_email: 'svar@gridex-el.example', support_email: null, verified_at: '2026-12-01T00:00:00.000Z' },
  [B]: { id: 'settings-b', company_id: B, is_active: true, sender_mode: 'fallback_platform_sender', verification_status: 'pending_dns', fallback_allowed: true,
    sender_name: 'Kundtjänst gridex el 2', sender_email: 'kundtjanst@gridexel2.example', domain: 'gridexel2.example',
    reply_to_email: 'svar@gridexel2.example', support_email: null, verified_at: null },
}

function verify(companyId: string) {
  const row = io.tables.company_email_settings.find((candidate) => candidate.company_id === companyId)!
  Object.assign(row, { verification_status: 'verified', sender_mode: 'verified_domain', verified_at: new Date().toISOString() })
}

function unverify(companyId: string) {
  const row = io.tables.company_email_settings.find((candidate) => candidate.company_id === companyId)!
  Object.assign(row, { verification_status: 'pending_dns', sender_mode: 'fallback_platform_sender', verified_at: null })
}

const rows = (table: string, companyId?: string) => (io.tables[table] ?? []).filter((row) => !companyId || row.company_id === companyId)
const outbox = (companyId?: string) => rows('tenant_email_outbox', companyId)
const tasks = (companyId: string, type: string) => rows('customer_operation_tasks', companyId).filter((row) => row.task_type === type)

function mail(companyId: string, extra: Partial<Parameters<typeof sendCompanyEmail>[0]> = {}) {
  return sendCompanyEmail({
    companyId,
    customerId: `customer-${companyId.slice(0, 1)}`,
    eventKey: 'contract.application_received',
    templateKey: 'contract.application_received',
    to: `kund-${companyId.slice(0, 1)}@example.test`,
    variables: { customer_name: 'Testkund' },
    ...extra,
  })
}

beforeEach(() => {
  io.sent = []
  io.seq = 0
  io.tables = {
    companies: [
      { id: A, name: 'Gridex El AB', support_email: 'support@gridex-el.example', primary_contact_email: null, billing_contact_email: null },
      { id: B, name: 'gridex el 2', support_email: 'support@gridexel2.example', primary_contact_email: null, billing_contact_email: null },
    ],
    company_email_settings: [{ ...settings[A] }, { ...settings[B] }],
    company_email_templates: [A, B].flatMap((companyId) => ['contract.application_received', 'contract.confirmation_sent'].map((key) => template(companyId, key))),
    email_event_rules: [],
    customers: [
      { id: 'customer-a', company_id: A, full_name: 'Kund A', customer_number: 'A-100' },
      { id: 'customer-b', company_id: B, full_name: 'Kund B', customer_number: 'B-200' },
    ],
    communication_logs: [],
    tenant_email_outbox: [],
    customer_operation_tasks: [],
  }
})

describe('kundmejl från ett verifierat bolag', () => {
  it('köas och skickas från bolagets egen verifierade avsändare', async () => {
    const result = await mail(A)
    expect(result).toMatchObject({ ok: true, senderMode: 'verified_domain' })
    expect(outbox(A)).toHaveLength(1)
    expect(outbox(A)[0]).toMatchObject({ status: 'queued', from_email: 'Kundtjänst Gridex El <kundtjanst@gridex-el.example>' })
    expect((outbox(A)[0].branding_snapshot as Row).email_audience).toBe('customer')

    const run = await processTenantEmailOutbox({ companyId: A })
    expect(run).toMatchObject({ sent: 1, held: 0 })
    expect(io.sent.map((sent) => sent.from)).toEqual(['Kundtjänst Gridex El <kundtjanst@gridex-el.example>'])
    expect(rows('communication_logs', A)[0]).toMatchObject({ status: 'sent' })
    expect(tasks(A, VERIFIED_SENDER_TASK_TYPE)).toEqual([])
  })
})

describe('kundmejl från ett bolag utan verifierad avsändare', () => {
  it('hålls med exakt kontrakt, utan anrop till leverantören och utan plattformens avsändare', async () => {
    const result = await mail(B)
    expect(result).toEqual({
      ok: false,
      held: true,
      error: 'verified_sender_required',
      senderMode: 'verified_sender_required',
      log: expect.objectContaining({ status: 'blocked', company_id: B, sender_email: null, metadata: expect.objectContaining({ blocked_reason: 'verified_sender_required' }) }),
    })
    expect(outbox(B)).toHaveLength(1)
    expect(outbox(B)[0]).toMatchObject({ status: 'blocked_tenant_state', blocked_reason: 'verified_sender_required', from_email: null, subject: 'Hej Testkund' })

    const run = await processTenantEmailOutbox()
    expect(run.sent).toBe(0)
    expect(io.sent).toEqual([])
  })

  it('en glömd målgrupp räknas som kundmejl, och requireVerifiedDomain gäller även när internal anges', async () => {
    expect(await mail(B)).toMatchObject({ ok: false, held: true })
    expect(await mail(B, { idempotencyKey: 'second', audience: 'internal', requireVerifiedDomain: true })).toMatchObject({ ok: false, held: true })
    expect(outbox(B).every((row) => row.from_email === null)).toBe(true)
  })

  it('samma mejl igen ger samma hållna resultat utan ny rad, och bolaget får en enda öppen uppgift', async () => {
    const first = await mail(B)
    const again = await mail(B)
    await mail(B, { idempotencyKey: 'other-mail' })
    expect(again).toEqual(first)
    expect(outbox(B)).toHaveLength(2)
    expect(rows('communication_logs', B)).toHaveLength(2)
    const companyTasks = tasks(B, VERIFIED_SENDER_TASK_TYPE)
    expect(companyTasks).toHaveLength(1)
    expect(companyTasks[0]).toMatchObject({ title: VERIFIED_SENDER_TASK_TITLE, status: 'open', company_id: B })
    expect(tasks(A, VERIFIED_SENDER_TASK_TYPE)).toEqual([])
  })

  it('ett juridiskt eller kritiskt mejl ger en uppgift att skicka per post, med händelse och kund, en gång', async () => {
    await mail(B, { eventKey: 'contract.confirmation_sent', templateKey: 'contract.confirmation_sent', customerId: 'customer-b' })
    await mail(B, { eventKey: 'contract.confirmation_sent', templateKey: 'contract.confirmation_sent', customerId: 'customer-b' })
    await mail(B) // not legal: no post task
    const post = tasks(B, HELD_LEGAL_MAIL_POST_TASK_TYPE)
    expect(post).toHaveLength(1)
    expect(post[0]).toMatchObject({ customer_id: 'customer-b', status: 'open' })
    expect(String(post[0].title)).toContain('Avtalsbekräftelse')
    expect(String(post[0].description)).toContain('Avtalsbekräftelse')
    expect(String(post[0].description)).not.toContain('contract.')
    expect(post[0].metadata).toMatchObject({ eventKey: 'contract.confirmation_sent' })
    expect(String(post[0].description)).toContain('B-200')
  })
})

describe('internt mejl', () => {
  it('får gå från plattformens avsändare när domänen inte är verifierad', async () => {
    const result = await mail(B, { audience: 'internal', to: 'personal@gridexel2.example' })
    expect(result).toMatchObject({ ok: true, senderMode: 'fallback' })
    expect((outbox(B)[0].branding_snapshot as Row).email_audience).toBe('internal')
    const run = await processTenantEmailOutbox({ companyId: B })
    expect(run).toMatchObject({ sent: 1, held: 0 })
    expect(io.sent.map((sent) => sent.from)).toEqual([`gridex el 2 via Plattformen <${PLATFORM}>`])
    expect(tasks(B, VERIFIED_SENDER_TASK_TYPE)).toEqual([])
  })
})

describe('utskickskön', () => {
  function queued(companyId: string, from: string, branding: Row, logId: string | null = null): Row {
    const row = { id: `queued-${++io.seq}`, company_id: companyId, customer_id: 'customer-b', customer_case_id: null, communication_log_id: logId,
      email_type: 'contract.application_received', to_email: 'kund-b@example.test', from_email: from, reply_to_email: null, subject: 'Hej',
      html_body: '<p>Hej</p>', text_body: null, status: 'queued', attempts: 0, max_attempts: 5, next_attempt_at: null, dead_letter_at: null,
      branding_snapshot: branding, attachments: [], provider_idempotency_key: `tenant-email:${companyId}:q${io.seq}`, created_at: new Date().toISOString() }
    io.tables.tenant_email_outbox.push(row)
    return row
  }

  it('skickar aldrig ett kundmejl från plattformens avsändare: en äldre rad hålls i stället', async () => {
    io.tables.communication_logs.push({ id: 'legacy-log', company_id: B, status: 'queued', event_key: 'contract.application_received',
      template_key: 'contract.application_received', customer_id: 'customer-b', metadata: {} })
    const legacy = queued(B, `gridex el 2 via Plattformen <${PLATFORM}>`, {}, 'legacy-log')
    const internal = queued(B, `gridex el 2 via Plattformen <${PLATFORM}>`, { email_audience: 'internal' })
    const run = await processTenantEmailOutbox({ companyId: B })
    expect(run).toMatchObject({ sent: 1, held: 1 })
    expect(io.sent).toHaveLength(1)
    expect(io.sent[0].to).toBe('kund-b@example.test')
    expect(outbox(B).find((row) => row.id === internal.id)).toMatchObject({ status: 'sent' })
    expect(outbox(B).find((row) => row.id === legacy.id)).toMatchObject({ status: 'blocked_tenant_state', blocked_reason: 'verified_sender_required' })
    expect(rows('communication_logs', B).find((row) => row.id === 'legacy-log')).toMatchObject({ status: 'blocked' })
    expect(tasks(B, VERIFIED_SENDER_TASK_TYPE)).toHaveLength(1)
  })

  it('en adress vars verifiering upphört hålls, och ett direktutskick av en hållen rad når inte leverantören', async () => {
    const own = queued(A, 'Kundtjänst Gridex El <kundtjanst@gridex-el.example>', { email_audience: 'customer' })
    unverify(A)
    expect(await sendTenantEmailNow(String(own.id))).toMatchObject({ ok: false, held: true })
    expect(outbox(A)[0]).toMatchObject({ status: 'blocked_tenant_state', blocked_reason: 'verified_sender_required' })
    expect(await sendTenantEmailNow(String(own.id))).toMatchObject({ ok: false, held: true })
    expect(io.sent).toEqual([])
  })
})

describe('när domänen verifieras', () => {
  it('släpps hållna mejl en gång, äldst först och begränsat; mejl äldre än 14 dagar listas i stället', async () => {
    await mail(B, { idempotencyKey: 'old' })
    await mail(B, { idempotencyKey: 'm1' })
    await mail(B, { idempotencyKey: 'm2' })
    const old = outbox(B)[0]
    old.created_at = new Date(Date.now() - 20 * 24 * 60 * 60_000).toISOString()

    expect(await releaseHeldCustomerEmails(B)).toMatchObject({ released: 0, skipped: 'sender_not_verified' })
    verify(B)
    expect(await releaseHeldCustomerEmails(B, { limit: 2 })).toMatchObject({ released: 1, expired: 1, remaining: 1 })
    expect(old).toMatchObject({ status: 'blocked_tenant_state', blocked_reason: 'verified_sender_required_expired' })
    expect(await releaseHeldCustomerEmails(B, { limit: 2 })).toMatchObject({ released: 1, expired: 0, remaining: 0 })
    expect(await releaseHeldCustomerEmails(B, { limit: 2 })).toMatchObject({ released: 0, expired: 0, remaining: 0 })
    // One mail is past the cut-off and still needs staff, so the task stays and says so.
    expect(tasks(B, VERIFIED_SENDER_TASK_TYPE)[0]).toMatchObject({ status: 'open', title: 'Hantera äldre kundmejl som inte skickades' })
    expect(tasks(B, VERIFIED_SENDER_TASK_TYPE)[0].description).toContain('1 mejl är äldre än 14 dagar')

    const released = outbox(B).filter((row) => row.status === 'queued')
    expect(released).toHaveLength(2)
    expect(released.every((row) => row.from_email === 'Kundtjänst gridex el 2 <kundtjanst@gridexel2.example>')).toBe(true)

    await processTenantEmailOutbox({ companyId: B })
    await processTenantEmailOutbox({ companyId: B })
    expect(io.sent).toHaveLength(2)
    expect(new Set(io.sent.map((sent) => sent.idempotencyKey)).size).toBe(2)
    expect(io.sent.every((sent) => sent.from === 'Kundtjänst gridex el 2 <kundtjanst@gridexel2.example>')).toBe(true)
    expect(rows('communication_logs', B).filter((row) => row.status === 'sent')).toHaveLength(2)

    // The same mail requested again: a duplicate, never a second send.
    expect(await mail(B, { idempotencyKey: 'm1' })).toMatchObject({ ok: true, duplicate: true })
    await processTenantEmailOutbox({ companyId: B })
    expect(io.sent).toHaveLength(2)

    const summary = await readVerifiedSenderHoldSummary(B)
    expect(summary).toMatchObject({ verified: true, waiting: 0, notAutoSentCount: 1 })
    expect(summary.notAutoSent[0]).toMatchObject({ id: old.id, emailLabel: 'Ansökan mottagen', recipient: 'k•••@example.test' })
  })

  it('samma anrop efter verifieringen släpper det hållna mejlet i stället för att skapa ett nytt', async () => {
    await mail(B)
    verify(B)
    expect(await mail(B)).toMatchObject({ ok: true, released: true, senderMode: 'verified_domain' })
    expect(outbox(B)).toHaveLength(1)
    expect(await mail(B)).toMatchObject({ ok: true, duplicate: true })
    await processTenantEmailOutbox({ companyId: B })
    expect(io.sent).toHaveLength(1)
  })

  it('tenant-isolering: bara det verifierade bolagets mejl släpps, och A:s domän används aldrig för B', async () => {
    unverify(A)
    await mail(A)
    await mail(B)
    verify(A)
    const releases = await releaseHeldCustomerEmailsForVerifiedCompanies()
    expect(releases.map((release) => release.companyId)).toEqual([A])
    expect(outbox(A)[0]).toMatchObject({ status: 'queued', from_email: 'Kundtjänst Gridex El <kundtjanst@gridex-el.example>' })
    expect(outbox(B)[0]).toMatchObject({ status: 'blocked_tenant_state', from_email: null })

    // A held row of B cannot be released through A's scope or with A's sender.
    const senderA = await getEffectiveSender(A, { requireSendReady: true })
    expect(await releaseHeldOutboxRow(A, outbox(B)[0] as never, senderA)).toBe(false)
    expect(outbox(B)[0]).toMatchObject({ status: 'blocked_tenant_state', from_email: null })

    await processTenantEmailOutbox()
    expect(io.sent.map((sent) => [sent.to, sent.from])).toEqual([['kund-a@example.test', 'Kundtjänst Gridex El <kundtjanst@gridex-el.example>']])
    expect(io.sent.some((sent) => String(sent.from).includes('gridex-el.example') && sent.to === 'kund-b@example.test')).toBe(false)
    expect(tasks(B, VERIFIED_SENDER_TASK_TYPE)).toHaveLength(1)
  })
})

describe('legal/critical classification used by the held-mail post tasks', () => {
  it('lists the renewal information and confirmation and the end information, not the optional reminder', async () => {
    const { isLegalOrCritical } = await import('@/lib/email/legalCriticalEmail')
    for (const eventKey of ['contract.renewal_information', 'contract.renewal_confirmation', 'contract.end_information', 'contract.copy_sent']) {
      expect(isLegalOrCritical({ eventKey })).toBe(true)
    }
    expect(isLegalOrCritical({ eventKey: 'contract.term_end_reminder' })).toBe(false)
  })
})
