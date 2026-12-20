// Owner decision B (2026-12-19): customer e-mail is sent from the company's own verified
// customer-service sender; never from an unverified address and never as another company's
// address. Owner decision 2026-12-20 ("Alla kundmejl") replaces the platform-sender fallback for
// customer mail: without a verified sender a customer mail is held, never sent from the platform
// sender; only internal mail may still use it. Two companies, one in-memory service client.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const A = 'a0000000-0000-4000-8000-00000000000a'
const B = 'b0000000-0000-4000-8000-00000000000b'
const A_WORKSPACE = 'a0000000-0000-4000-8000-0000000000a2'

const io = vi.hoisted(() => {
  process.env.PLATFORM_FALLBACK_FROM_EMAIL = 'noreply@plattform.example'
  process.env.PLATFORM_FALLBACK_FROM_NAME = 'Plattformen'
  return {
    tables: {} as Record<string, Row[]>,
    enqueued: [] as Row[],
    held: [] as Row[],
    logs: [] as Row[],
    providerCalls: [] as string[],
  }
})

function query(table: string) {
  const filters: ((row: Row) => boolean)[] = []
  let patch: Row | null = null
  let upsert: Row | null = null
  const rows = () => (io.tables[table] ?? []).filter((row) => filters.every((filter) => filter(row)))
  const result = () => {
    if (upsert) {
      const existing = (io.tables[table] ?? []).find((row) => row.company_id === upsert!.company_id)
      if (existing) Object.assign(existing, upsert)
      else (io.tables[table] ??= []).push({ id: `id-${upsert.company_id}`, ...upsert })
      return { data: { ...(existing ?? io.tables[table].at(-1)) }, error: null }
    }
    if (patch) { rows().forEach((row) => Object.assign(row, patch)); return { data: rows().map((row) => ({ ...row })), error: null } }
    return { data: rows().map((row) => ({ ...row })), error: null }
  }
  const q: Record<string, unknown> = {
    select: () => q, order: () => q, limit: () => q,
    update: (value: Row) => { patch = value; return q },
    upsert: (value: Row) => { upsert = value; return q },
    eq: (key: string, value: unknown) => { filters.push((row) => row[key] === value); return q },
    neq: (key: string, value: unknown) => { filters.push((row) => row[key] !== value); return q },
    in: (key: string, values: unknown[]) => { filters.push((row) => values.includes(row[key])); return q },
    maybeSingle: async () => { const { data, error } = result(); return { data: Array.isArray(data) ? data[0] ?? null : data, error } },
    single: async () => { const { data, error } = result(); return { data: Array.isArray(data) ? data[0] ?? null : data, error } },
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve),
  }
  return q
}

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => query(table) } }))
vi.mock('@/lib/email/communicationLogs', () => ({
  findCommunicationLogByIdempotencyKey: async () => null,
  createCommunicationLog: async (payload: Row) => { io.logs.push(payload); return { id: `log-${io.logs.length}`, ...payload } },
  replaceCommunicationLog: async (_id: string, payload: Row) => ({ id: 'log', ...payload }),
  markCommunicationFailed: async () => null,
}))
vi.mock('@/lib/email/emailTemplates', () => ({
  getCompanyEmailTemplate: async (companyId: string, key: string) => ({ id: `t-${companyId}`, template_key: key, name: key, subject: 'Ångermeddelande',
    body_html: '<p>Hej</p>', body_text: 'Hej', language: 'sv', updated_at: '2026-12-19T00:00:00Z' }),
}))
vi.mock('@/lib/email/templateRenderer', () => ({ renderEmailTemplate: () => ({ subject: 'Ångermeddelande', html: '<p>Hej</p>', text: 'Hej' }) }))
vi.mock('@/lib/email/emailOutbox', () => ({
  enqueueTenantEmail: async (input: Row) => { io.enqueued.push(input); return { id: 'outbox-1' } },
  holdTenantEmail: async (input: Row) => { io.held.push(input); return { id: 'held-1' } },
}))
vi.mock('@/lib/email/verifiedSenderHold', () => ({
  ensureVerifiedSenderOperatorTasks: async () => undefined,
  releaseHeldOutboxRow: async () => false,
  cancelHeldOutboxRow: async () => false,
}))
vi.mock('@/lib/email/providers', () => ({
  getEmailProvider: () => ({
    findDomainByName: async (domain: string) => { io.providerCalls.push(`find:${domain}`); return { providerDomainId: 'resend-b', status: 'verified', records: [], sendReady: true } },
    createDomain: async (domain: string) => { io.providerCalls.push(`create:${domain}`); return { providerDomainId: 'new', status: 'pending_dns', records: [], sendReady: false } },
    verifyDomain: async (id: string) => { io.providerCalls.push(`verify:${id}`); return { providerDomainId: id, status: 'verified', records: [], sendReady: true } },
  }),
}))

function settings(companyId: string, extra: Row = {}): Row {
  return { id: `s-${companyId}`, company_id: companyId, is_active: true, sender_mode: 'verified_domain', fallback_allowed: true,
    verification_status: 'verified', verified_at: '2026-12-01T00:00:00Z', provider_domain_id: `resend-${companyId}`, ...extra }
}

beforeEach(() => {
  io.tables = {
    companies: [
      { id: A, name: 'Elbolaget A', legal_company_id: null, support_email: 'kund@bolaget-a.se', primary_contact_email: null, billing_contact_email: null },
      { id: B, name: 'Elbolaget B', legal_company_id: null, support_email: 'kund@bolaget-b.se', primary_contact_email: null, billing_contact_email: null },
      { id: A_WORKSPACE, name: 'Varumärke A2', legal_company_id: A, support_email: null, primary_contact_email: null, billing_contact_email: null },
    ],
    company_email_settings: [
      settings(A, { sender_name: 'Kundtjänst A', sender_email: 'kundtjanst@bolaget-a.se', reply_to_email: 'svar@bolaget-a.se', domain: 'bolaget-a.se' }),
      settings(B, { sender_name: 'Kundtjänst B', sender_email: 'kundtjanst@bolaget-b.se', reply_to_email: null, support_email: 'hjalp@bolaget-b.se', domain: 'bolaget-b.se' }),
    ],
    email_event_rules: [],
    tenant_email_outbox: [],
  }
  io.enqueued = []
  io.held = []
  io.logs = []
  io.providerCalls = []
})

const settingsOf = (companyId: string) => io.tables.company_email_settings.find((row) => row.company_id === companyId)!

async function lib() {
  return import('@/lib/email/companyEmailSettings')
}

describe('bolagets egen kundtjänstavsändare', () => {
  it('ångermeddelandet efter ångerfristen skickas från bolagets verifierade avsändare med bolagets svarsadress', async () => {
    const { sendCompanyEmail } = await import('@/lib/email/sendCompanyEmail')
    const sent = await sendCompanyEmail({ companyId: A, customerId: 'c-a', eventKey: 'withdrawal.portal_late_notice',
      templateKey: 'withdrawal.portal_late_notice', to: 'kund@example.test' })
    expect(sent).toMatchObject({ ok: true, senderMode: 'verified_domain' })
    expect(io.enqueued[0]).toMatchObject({ companyId: A, from: 'Kundtjänst A <kundtjanst@bolaget-a.se>', replyTo: 'svar@bolaget-a.se' })
  })

  it('varje bolag får sin egen avsändare, aldrig det andra bolagets', async () => {
    const { getEffectiveSender } = await lib()
    const [a, b] = await Promise.all([getEffectiveSender(A), getEffectiveSender(B)])
    expect(a.from).toBe('Kundtjänst A <kundtjanst@bolaget-a.se>')
    expect(b).toMatchObject({ from: 'Kundtjänst B <kundtjanst@bolaget-b.se>', replyTo: 'hjalp@bolaget-b.se' })
    expect(JSON.stringify(a)).not.toContain('bolaget-b')
  })

  it('utan verifierad domän beskrivs plattformens avsändare bara för visning: kundmejl kan inte skickas med den', async () => {
    Object.assign(settingsOf(A), { verification_status: 'pending_dns', sender_mode: 'fallback_platform_sender' })
    const { getEffectiveSender, isVerifiedSenderRequiredError } = await lib()
    expect(await getEffectiveSender(A)).toMatchObject({
      mode: 'fallback', from: 'Elbolaget A via Plattformen <noreply@plattform.example>', replyTo: 'svar@bolaget-a.se',
      sendReady: false, verifiedSenderRequired: true,
    })
    const error = await getEffectiveSender(A, { requireSendReady: true }).catch((caught: unknown) => caught)
    expect(isVerifiedSenderRequiredError(error)).toBe(true)
    // Internal mail (for example the test mail to staff) may still use the platform sender.
    expect(await getEffectiveSender(A, { audience: 'internal', requireSendReady: true })).toMatchObject({
      mode: 'fallback', sendReady: true, from: 'Elbolaget A via Plattformen <noreply@plattform.example>',
    })
  })

  it('en adress utanför den verifierade domänen används aldrig, även om raden säger verifierad', async () => {
    Object.assign(settingsOf(A), { sender_email: 'kundtjanst@bolaget-b.se' })
    const { getEffectiveSender } = await lib()
    const sender = await getEffectiveSender(A)
    expect(sender.mode).toBe('fallback')
    expect(sender.senderEmail).toBe('noreply@plattform.example')
  })

  it('juridiskt utskick utan verifierad domän hålls: aldrig plattformens avsändare, aldrig en overifierad adress', async () => {
    Object.assign(settingsOf(A), { verification_status: 'not_started', sender_mode: 'fallback_platform_sender' })
    const { sendCompanyEmail } = await import('@/lib/email/sendCompanyEmail')
    const sent = await sendCompanyEmail({ companyId: A, customerId: 'c-a', eventKey: 'withdrawal.portal_late_notice',
      templateKey: 'withdrawal.portal_late_notice', to: 'kund@example.test' })
    expect(sent).toMatchObject({ ok: false, held: true, error: 'verified_sender_required', senderMode: 'verified_sender_required' })
    expect(io.enqueued).toEqual([])
    expect(io.held).toHaveLength(1)
    expect(io.held[0]).toMatchObject({ companyId: A, to: 'kund@example.test' })
    expect(JSON.stringify(io.held[0])).not.toMatch(/noreply@plattform\.example|kundtjanst@bolaget-a\.se|bolaget-b/)
    expect(io.logs[0]).toMatchObject({ status: 'blocked', senderEmail: null, metadata: expect.objectContaining({ blocked_reason: 'verified_sender_required' }) })
  })

  it('två bolag: det overifierade får ingen avsändare för kundmejl, det verifierade sin egen, ingen får den andras', async () => {
    Object.assign(settingsOf(A), { verification_status: 'pending_dns', sender_mode: 'fallback_platform_sender' })
    const { getEffectiveSender, isVerifiedSenderRequiredError } = await lib()
    const [a, b] = await Promise.all([
      getEffectiveSender(A, { legalOrCritical: true, requireSendReady: true }).catch((caught: unknown) => caught),
      getEffectiveSender(B, { legalOrCritical: true, requireSendReady: true }),
    ])
    expect(isVerifiedSenderRequiredError(a)).toBe(true)
    expect((a as { companyId: string }).companyId).toBe(A)
    expect(b).toMatchObject({ mode: 'verified_domain', from: 'Kundtjänst B <kundtjanst@bolaget-b.se>', replyTo: 'hjalp@bolaget-b.se' })
    expect(JSON.stringify(b)).not.toContain('bolaget-a')
    const internal = await getEffectiveSender(A, { audience: 'internal', requireSendReady: true })
    expect(internal).toMatchObject({ mode: 'fallback', senderEmail: 'noreply@plattform.example', replyTo: 'svar@bolaget-a.se', fromName: 'Elbolaget A via Plattformen' })
    expect(JSON.stringify(internal)).not.toMatch(/bolaget-b|kundtjanst@bolaget-a/)
  })

  it('ett annat bolags verifierade adress på det overifierade bolagets rad används inte ens för juridiska mejl', async () => {
    Object.assign(settingsOf(A), { verification_status: 'pending_dns', sender_mode: 'fallback_platform_sender',
      sender_email: 'kundtjanst@bolaget-b.se', domain: 'bolaget-b.se' })
    const { getEffectiveSender, isVerifiedSenderRequiredError } = await lib()
    const error = await getEffectiveSender(A, { legalOrCritical: true, requireSendReady: true }).catch((caught: unknown) => caught)
    expect(isVerifiedSenderRequiredError(error)).toBe(true)
    const internal = await getEffectiveSender(A, { audience: 'internal', requireSendReady: true })
    expect(internal).toMatchObject({ mode: 'fallback', senderEmail: 'noreply@plattform.example' })
    expect(internal.from).not.toContain('bolaget-b')
  })

  it.each([
    ['avstängd avsändare', { sender_mode: 'disabled' }],
    ['inaktiva inställningar', { is_active: false }],
  ])('juridiskt utskick stoppas fortsatt vid %s', async (_label, extra) => {
    Object.assign(settingsOf(A), { verification_status: 'not_started', ...extra })
    const { sendCompanyEmail } = await import('@/lib/email/sendCompanyEmail')
    const sent = await sendCompanyEmail({ companyId: A, eventKey: 'withdrawal.portal_late_notice', templateKey: 'withdrawal.portal_late_notice', to: 'kund@example.test' })
    expect(sent).toMatchObject({ ok: false, senderMode: 'missing_sender' })
    expect(io.enqueued).toEqual([])
    expect(io.held).toEqual([])
  })

  it('inställningen för plattformens avsändare påverkar inte kundmejl: utan verifierad domän hålls mejlet ändå', async () => {
    Object.assign(settingsOf(A), { verification_status: 'not_started', sender_mode: 'fallback_platform_sender', fallback_allowed: false })
    const { sendCompanyEmail } = await import('@/lib/email/sendCompanyEmail')
    const sent = await sendCompanyEmail({ companyId: A, eventKey: 'withdrawal.portal_late_notice', templateKey: 'withdrawal.portal_late_notice', to: 'kund@example.test' })
    expect(sent).toMatchObject({ ok: false, held: true, senderMode: 'verified_sender_required' })
    expect(io.enqueued).toEqual([])
    expect(io.held).toHaveLength(1)
  })

  it('obligatoriska mejl kan köas bara med bolagets egen verifierade avsändare', async () => {
    const { canQueueLegalCompanyEmail } = await lib()
    const base = { is_active: true, sender_mode: 'fallback_platform_sender' as const, fallback_allowed: true, verification_status: 'pending_dns' as const,
      sender_email: 'kundtjanst@bolaget-a.se', sender_name: 'Kundtjänst A', domain: 'bolaget-a.se' }
    const verified = { ...base, sender_mode: 'verified_domain' as const, verification_status: 'verified' as const }
    expect(canQueueLegalCompanyEmail(base)).toBe(false)
    expect(canQueueLegalCompanyEmail(null)).toBe(false)
    expect(canQueueLegalCompanyEmail(verified)).toBe(true)
    expect(canQueueLegalCompanyEmail({ ...verified, fallback_allowed: false })).toBe(true)
    expect(canQueueLegalCompanyEmail({ ...verified, sender_mode: 'disabled' })).toBe(false)
    expect(canQueueLegalCompanyEmail({ ...verified, sender_email: 'kundtjanst@bolaget-b.se' })).toBe(false)
  })

  it('utan plattformsavsändare i miljön stoppas juridiska mejl för bolag utan verifierad domän', async () => {
    vi.resetModules()
    vi.stubEnv('PLATFORM_FALLBACK_FROM_EMAIL', '')
    vi.stubEnv('DEFAULT_FROM_EMAIL', '')
    vi.stubEnv('RESEND_FROM_EMAIL', '')
    try {
      Object.assign(settingsOf(A), { verification_status: 'not_started', sender_mode: 'fallback_platform_sender' })
      const { getEffectiveSender, canQueueLegalCompanyEmail } = await lib()
      await expect(getEffectiveSender(A, { legalOrCritical: true, requireSendReady: true })).rejects.toMatchObject({ code: 'verified_sender_required' })
      await expect(getEffectiveSender(A, { audience: 'internal', requireSendReady: true })).rejects.toThrow(/Fallback-avsändare saknas/)
      await expect(getEffectiveSender(B, { legalOrCritical: true, requireSendReady: true })).resolves.toMatchObject({ mode: 'verified_domain' })
      expect(canQueueLegalCompanyEmail(null)).toBe(false)
    } finally {
      vi.unstubAllEnvs()
      vi.resetModules()
    }
  })
})

describe('kontroll vid utskick från kön', () => {
  it('släpper bolagets egen verifierade avsändare och plattformsavsändaren bara för internt mejl', async () => {
    const { assertOutboxSenderAllowed } = await lib()
    await expect(assertOutboxSenderAllowed(A, 'Kundtjänst A <KUNDTJANST@bolaget-a.se>')).resolves.toBeUndefined()
    await expect(assertOutboxSenderAllowed(A, 'Elbolaget A via Plattformen <noreply@plattform.example>', { audience: 'internal' })).resolves.toBeUndefined()
    await expect(assertOutboxSenderAllowed(A, 'Elbolaget A via Plattformen <noreply@plattform.example>')).rejects.toMatchObject({ code: 'verified_sender_required' })
  })

  it('stoppar en köad rad som bär ett annat bolags adress', async () => {
    const { assertOutboxSenderAllowed } = await lib()
    await expect(assertOutboxSenderAllowed(A, 'Kundtjänst B <kundtjanst@bolaget-b.se>')).rejects.toMatchObject({ code: 'sender_not_verified_for_company' })
  })

  it('stoppar bolagets adress när verifieringen upphört efter att mejlet köades', async () => {
    Object.assign(settingsOf(A), { verification_status: 'failed' })
    const { assertOutboxSenderAllowed } = await lib()
    // Held by the worker until the domain is verified again, never sent.
    await expect(assertOutboxSenderAllowed(A, 'Kundtjänst A <kundtjanst@bolaget-a.se>')).rejects.toMatchObject({ code: 'verified_sender_required' })
  })
})

describe('domänen tillhör ett bolag', () => {
  it('ett bolag kan inte ta ett annat bolags verifierade domän och leverantören anropas inte', async () => {
    Object.assign(settingsOf(A), { domain: 'bolaget-b.se', sender_email: 'kundtjanst@bolaget-b.se', verification_status: 'not_started', provider_domain_id: null })
    const { startDomainVerification } = await import('@/lib/email/domainVerification')
    await expect(startDomainVerification(A)).rejects.toMatchObject({ code: 'sender_domain_claimed' })
    expect(io.providerCalls).toEqual([])
    expect(settingsOf(A).verification_status).toBe('not_started')
  })

  it('arbetsytor inom samma juridiska bolag får dela domän', async () => {
    const { assertCompanyEmailDomainAvailable } = await lib()
    await expect(assertCompanyEmailDomainAvailable(A_WORKSPACE, 'bolaget-a.se')).resolves.toBeUndefined()
    await expect(assertCompanyEmailDomainAvailable(A_WORKSPACE, 'bolaget-b.se')).rejects.toMatchObject({ code: 'sender_domain_claimed' })
  })

  it('att byta domän startar om verifieringen; samma domän behåller den', async () => {
    const { saveCompanySenderSettings } = await lib()
    const same = await saveCompanySenderSettings(A, { senderName: 'Kundservice A', senderEmail: 'info@bolaget-a.se', replyToEmail: null, supportEmail: null, domain: 'bolaget-a.se' })
    expect(same.verificationReset).toBe(false)
    expect(settingsOf(A)).toMatchObject({ verification_status: 'verified', sender_email: 'info@bolaget-a.se' })

    await expect(saveCompanySenderSettings(A, { senderName: 'A', senderEmail: 'kundtjanst@bolaget-b.se', replyToEmail: null, supportEmail: null, domain: 'bolaget-b.se' }))
      .rejects.toMatchObject({ code: 'sender_domain_claimed' })
    expect(settingsOf(A).domain).toBe('bolaget-a.se')

    const moved = await saveCompanySenderSettings(A, { senderName: 'A', senderEmail: 'kundtjanst@nya-a.se', replyToEmail: null, supportEmail: null, domain: 'nya-a.se' })
    expect(moved.verificationReset).toBe(true)
    expect(settingsOf(A)).toMatchObject({ verification_status: 'not_started', verified_at: null, provider_domain_id: null, sender_mode: 'fallback_platform_sender' })
    expect(settingsOf(B)).toMatchObject({ verification_status: 'verified', domain: 'bolaget-b.se' })
  })

  it.each([
    [{ sender_name: '', sender_email: 'a@bolaget-a.se', domain: 'bolaget-a.se' }, 'sender_name_missing'],
    [{ sender_name: 'A', sender_email: 'a@annan.se', domain: 'bolaget-a.se' }, 'sender_email_outside_domain'],
    [{ sender_name: 'A', sender_email: 'a@bolaget-a.se', domain: '' }, 'sender_domain_missing'],
    [{ sender_name: 'A', reply_to_email: 'inte en adress', domain: '' }, 'sender_email_invalid'],
  ])('formuläret %j stoppas med %s', async (values, code) => {
    const { parseCompanySenderForm } = await lib()
    const form = new FormData()
    for (const [key, value] of Object.entries(values)) form.set(key, value)
    expect(() => parseCompanySenderForm(form)).toThrow(expect.objectContaining({ code }))
  })
})
