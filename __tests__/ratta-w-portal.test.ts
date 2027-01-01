// PROD-24, PROD-96, PROD-108, PROD-122, PROD-169, PROD-268, PROD-293 och OPS-116.
// Den verkliga koden mot en databas i minnet. Bara påhittade uppgifter.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RestMemory, Row } from './fixtures/rest-memory-write'

const uuid = (group: number, n: number) => `${String(group).padStart(8, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`
const io = vi.hoisted(() => ({ db: null as unknown as RestMemory, user: '', tasks: [] as Array<Record<string, unknown>>, access: 'allowed', companies: [] as string[] }))
const A = uuid(1, 1), B = uuid(1, 2), USER = uuid(2, 1), OTHER_USER = uuid(2, 2), CUSTOMER = uuid(3, 1)

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { restMemory, restMemoryClient } = await import('./fixtures/rest-memory-write')
  io.db = restMemory()
  return { supabaseService: restMemoryClient(io.db) }
})
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: io.user ? { id: io.user } : null }, error: null }) } }) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), unstable_cache: (run: unknown) => run }))
vi.mock('next/navigation', async original => ({ ...await original<object>(), redirect: (to: string) => { throw new Error(`redirect:${to}`) } }))
vi.mock('@/lib/customers/dataTasks', () => ({ createCustomerDataTask: async (input: Record<string, unknown>) => { io.tasks.push(input); return { id: 'task' } } }))
vi.mock('@/lib/tenant/scope', async original => ({ ...await original<object>(), assertUserCanOperateCompany: async (_user: string, company: string) => {
  if (!io.companies.includes(company)) throw new Error('fel bolag')
  return company
} }))
vi.mock('@/lib/customers/protectedIdentity', async original => ({ ...await original<object>(), protectedCustomerAccess: async () => io.access }))
vi.mock('@/app/admin/customers/[id]/profile-actions.part-1', () => {
  class CustomerActionError extends Error { constructor(readonly code: string, message: string) { super(message) } }
  return {
    CustomerActionError, getActorUserId: async () => io.user,
    runCustomerCardAction: async (run: () => Promise<unknown>) => run().catch(error => {
      if (error instanceof CustomerActionError) return { status: 'error', code: error.code, message: error.message }
      throw error
    }),
  }
})

// Den första inläsningen kan ta längre tid än ett enskilt prov får.
beforeAll(async () => { await import('@/lib/tenant/emailBranding') }, 60_000)
beforeEach(async () => {
  await import('@/lib/supabase/service')
  io.db.tables = {}
  io.db.errors = {}
  io.db.rpc = {}
  io.db.unique = {}
  io.db.requests = []
  io.db.maxRows = 1000
  io.user = USER
  io.tasks = []
  io.access = 'allowed'
  io.companies = [A]
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://ops.example.test')
})

describe('PROD-268: adressen till Mina sidor i kundmejl', () => {
  const portalUrl = async (company: Row) => {
    io.db.tables.companies = [{ id: A, name: 'Bolag A', branding: {}, ...company }]
    return (await (await import('@/lib/tenant/emailBranding')).getTenantEmailBranding(A)).customerPortalUrl
  }
  it('är bolagets egen adress', async () => { expect(await portalUrl({ customer_portal_url: 'https://mina.bolag-a.example/' })).toBe('https://mina.bolag-a.example/') })
  it('hämtas även ur varumärkesinställningen', async () => { expect(await portalUrl({ branding: { customer_portal_url: 'https://mina.bolag-a.example/' } })).toBe('https://mina.bolag-a.example/') })
  it.each([null, 'http://osaker.example/', 'javascript:alert(1)', 'https://a:b@bolag.example/'])('motprov: %s ger plattformens inloggning', async value => {
    expect(await portalUrl({ customer_portal_url: value })).toMatch(/\/login$/)
  })
})

describe('PROD-24: debiterad ansökan', () => {
  const event = { companyId: A, entityType: 'website_application', eventKey: 'website.application.submitted', billable: true }
  it('räknar en redan debiterad ansökan som sparad', async () => {
    io.db.errors.platform_usage_events = { code: '23505', message: 'duplicate key value violates unique constraint "platform_usage_events_billable_application_uidx"' }
    expect((await (await import('@/lib/audit/actionLogger')).logUsageEvent(event)).ok).toBe(true)
    expect(io.db.tables.platform_usage_event_failures ?? []).toHaveLength(0)
  })
  it('motprov: ett annat databasfel sparas fortfarande för uppföljning', async () => {
    io.db.errors.platform_usage_events = { code: '23505', message: 'duplicate key value violates unique constraint "another_uidx"' }
    expect((await (await import('@/lib/audit/actionLogger')).logUsageEvent(event)).ok).toBe(false)
    expect(io.db.tables.platform_usage_event_failures).toHaveLength(1)
  })
})

describe('PROD-293: händelselistan', () => {
  it('visar ett läsfel som fel, aldrig som en tom lista', async () => {
    io.db.errors.domain_events = { code: '42P01', message: 'relation "domain_events" does not exist' }
    await expect((await import('@/lib/events/domainEvents')).listDomainEventsForCompany({ companyId: A })).rejects.toMatchObject({ code: '42P01' })
  })
  it('motprov: utan händelser är listan tom', async () => {
    expect(await (await import('@/lib/events/domainEvents')).listDomainEventsForCompany({ companyId: A })).toEqual([])
  })
})

describe('PROD-169: byta elhandlare i portalen', () => {
  const account = (n: number, company: string, activated: string, user = USER): Row => ({
    id: uuid(4, n), user_id: user, company_id: company, customer_id: uuid(3, n), is_active: true, status: 'active', role: 'customer_portal', activated_at: activated,
  })
  const form = (company: string) => { const data = new FormData(); data.set('company_id', company); return data }
  beforeEach(() => {
    io.db.tables.customer_portal_accounts = [account(1, A, '2026-11-02T00:00:00Z'), account(2, B, '2026-11-01T00:00:00Z'), account(3, B, '2026-10-01T00:00:00Z', OTHER_USER)]
    io.db.tables.companies = [{ id: A, name: 'Bolag A', branding: {} }, { id: B, name: 'Bolag B', branding: {} }]
  })
  it('gör den valda kopplingen till den som gäller', async () => {
    const { choosePortalCompanyAction } = await import('@/app/portal/actions')
    await expect(choosePortalCompanyAction(form(B))).rejects.toThrow('redirect:/portal')
    const own = io.db.tables.customer_portal_accounts.filter(row => row.user_id === USER).sort((a, b) => String(b.activated_at).localeCompare(String(a.activated_at)))
    expect(own[0].company_id).toBe(B)
    // Motprov: en annan persons koppling till samma bolag är orörd.
    expect(io.db.tables.customer_portal_accounts[2].activated_at).toBe('2026-10-01T00:00:00Z')
  })
  it('motprov: ett bolag utan egen koppling kan inte väljas', async () => {
    const { choosePortalCompanyAction } = await import('@/app/portal/actions')
    const before = structuredClone(io.db.tables.customer_portal_accounts)
    await expect(choosePortalCompanyAction(form(uuid(1, 9)))).rejects.toThrow('redirect:/portal?bolag=ej-bytt')
    expect(io.db.tables.customer_portal_accounts).toEqual(before)
  })
  it('visar valet bara när det finns fler än ett bolag', async () => {
    const { listPortalCompanyChoices } = await import('@/lib/customer-portal/db')
    expect((await listPortalCompanyChoices({ companyId: A } as never)).map(choice => choice.name)).toEqual(['Bolag A', 'Bolag B'])
    io.user = OTHER_USER
    expect(await listPortalCompanyChoices({ companyId: B } as never)).toEqual([])
  })
})

describe('stängning av portalen efter avslutat kundförhållande', () => {
  const run = async (options: { failed?: Row[]; stages?: Row[]; send?: { ok: boolean }; dryRun?: boolean }) => {
    const { runPortalRetentionForCompanies } = await import('@/lib/gdpr/portalRetentionCron')
    const calls: Array<[string, Row]> = []
    const sendNotice = vi.fn(async (_input: { idempotencyKey: string }) => options.send?.ok === false ? { ok: false as const, errorCode: 'x' } : { ok: true as const, communicationLogId: 'log-ny' })
    const rpc = async (name: string, args: Row, range?: { from: number; to: number }) => {
      calls.push([name, args])
      if (name === 'gridex_portal_access_closure_status_v1') {
        const rows = options.stages ?? []
        return { data: rows.slice(range?.from ?? 0, Math.min((range?.to ?? Infinity) + 1, (range?.from ?? 0) + 1000)), error: null }
      }
      if (name === 'gridex_failed_portal_access_closure_notices_v1') return { data: options.failed ?? [], error: null }
      return { data: { mode: 'execute', summary: [], accounts_closed: 0, identities_disabled: 0 }, error: null }
    }
    const [outcome] = await runPortalRetentionForCompanies({ companyIds: [A], actorUserId: USER, dryRun: options.dryRun ?? false, rpc: rpc as never, sendNotice: sendNotice as never })
    return { outcome, calls, sendNotice }
  }
  const pending = { customer_id: CUSTOMER, stage: 'notice_pending_delivery', grace_anchor_at: '2026-01-01T00:00:00Z' }
  const failed = { customer_id: CUSTOMER, communication_log_id: 'log-1', grace_anchor_at: '2026-01-01T00:00:00Z', retry_due: false, attempts: 1 }

  it('OPS-116: kund 1 001 får också sin avisering', async () => {
    const stages = [...Array.from({ length: 1000 }, (_, i) => ({ customer_id: uuid(5, i + 1), stage: 'active', grace_anchor_at: null })), { ...pending, stage: 'notice_due' }]
    const { outcome, sendNotice } = await run({ stages })
    expect(outcome.notices).toEqual({ due: 1, recorded: 1, failed: 0 })
    expect(sendNotice).toHaveBeenCalledTimes(1)
  })
  it('PROD-96: ett mejl som inte kom fram ger handläggaren en uppgift', async () => {
    const { outcome, sendNotice } = await run({ stages: [pending], failed: [failed] })
    expect(outcome.notices).toMatchObject({ undelivered: 1, resent: 0 })
    expect(sendNotice).not.toHaveBeenCalled()
    expect(io.tasks).toEqual([expect.objectContaining({ companyId: A, customerId: CUSTOMER, taskType: 'contact_customer', matchDescription: true, includeClosed: true, requirePersisted: true, description: expect.stringContaining('(försök 1)') })])
  })
  it('PROD-96: ett nytt försök ersätter det misslyckade mejlet', async () => {
    const { outcome, sendNotice, calls } = await run({ stages: [pending], failed: [{ ...failed, retry_due: true }] })
    expect(outcome.notices).toMatchObject({ undelivered: 1, resent: 1 })
    expect(sendNotice.mock.calls[0][0].idempotencyKey).toMatch(/:after:log-1$/)
    expect(sendNotice.mock.calls[0][0]).toMatchObject({ replacesCommunicationLogId: 'log-1' })
    expect(calls.find(([name]) => name === 'gridex_replace_failed_portal_access_closure_notice_v1')?.[1]).toMatchObject({ p_failed_communication_log_id: 'log-1', p_communication_log_id: 'log-ny' })
    expect(io.tasks).toEqual([])
  })
  it('PROD-96: ett redan köat nytt mejl kopplas utan att skickas igen', async () => {
    const { outcome, sendNotice, calls } = await run({ stages: [pending], failed: [{ ...failed, attempts: 3, pending_communication_log_id: 'log-köad' }] })
    expect(outcome).toMatchObject({ ok: true, notices: { undelivered: 1, resent: 1 } })
    expect(sendNotice).not.toHaveBeenCalled()
    expect(calls.find(([name]) => name === 'gridex_replace_failed_portal_access_closure_notice_v1')?.[1]).toMatchObject({ p_failed_communication_log_id: 'log-1', p_communication_log_id: 'log-köad' })
    expect(io.tasks).toEqual([])
  })
  it('PROD-96 motprov: en provkörning skickar inget och skapar ingen uppgift', async () => {
    const { sendNotice } = await run({ stages: [pending], failed: [{ ...failed, retry_due: true }], dryRun: true })
    expect(sendNotice).not.toHaveBeenCalled()
    expect(io.tasks).toEqual([])
  })
  it('PROD-108: mejlet lovar bara det tidigaste datumet', async () => {
    const { DEFAULT_EMAIL_TEMPLATES } = await import('@/lib/email/emailTemplates')
    const notice = DEFAULT_EMAIL_TEMPLATES.find(template => template.template_key === 'portal.access_closure_notice')
    for (const text of [notice?.body_html, notice?.body_text]) expect(text).toContain('stängs' + (text === notice?.body_html ? ' därför' : '') + ' tidigast den {{access_closure_date}}')
  })

  describe('PROD-122: öppna portalen igen', () => {
    const CLOSURE = uuid(6, 1)
    const form = (reason = 'Kunden kom tillbaka', company = A) => {
      const data = new FormData()
      for (const [key, value] of Object.entries({ customer_id: CUSTOMER, closure_id: CLOSURE, expected_company_id: company, reason })) data.set(key, value)
      return data
    }
    const reopen = async (data: FormData) => (await import('@/app/admin/customers/[id]/portal-access-actions')).reopenPortalAccessAction({ status: 'idle' } as never, data)
    let opened: Row[] = []
    beforeEach(() => {
      opened = []
      io.db.tables.customer_portal_access_closures = [{ id: CLOSURE, company_id: A, customer_id: CUSTOMER }]
      io.db.rpc.gridex_reopen_portal_access_v1 = args => { opened.push(args); return { ok: true } }
    })
    it('handläggaren öppnar portalen med en orsak', async () => {
      expect(await reopen(form())).toMatchObject({ status: 'success' })
      expect(opened).toEqual([{ p_company_id: A, p_actor_user_id: USER, p_closure_id: CLOSURE, p_reason: 'Kunden kom tillbaka' }])
    })
    it('motprov: utan orsak, utan behörighet till kunden eller i fel bolag händer inget', async () => {
      expect(await reopen(form(''))).toMatchObject({ status: 'error', code: 'reason_required' })
      io.access = 'denied'
      expect(await reopen(form())).toMatchObject({ status: 'error', code: 'customer_restricted' })
      io.access = 'allowed'
      await expect(reopen(form('Kunden kom tillbaka', B))).rejects.toThrow('fel bolag')
      io.companies = [A, B]
      expect(await reopen(form('Kunden kom tillbaka', B))).toMatchObject({ status: 'error', code: 'closure_not_found' })
      expect(opened).toEqual([])
    })
    it('visar knappen bara när portalen är stängd', async () => {
      const { default: ClosedPortalAccessNotice } = await import('@/components/admin/customers/ClosedPortalAccessNotice')
      Object.assign(io.db.tables.customer_portal_access_closures[0], { source_table: 'customer_portal_accounts', closed_at: '2026-11-01T10:00:00Z', reopened_at: null })
      const open = await ClosedPortalAccessNotice({ companyId: A, customerId: CUSTOMER })
      expect(renderToStaticMarkup(createElement('div', null, open))).toContain('Öppna portalen igen')
      io.db.tables.customer_portal_access_closures[0].reopened_at = '2026-11-02T10:00:00Z'
      expect(await ClosedPortalAccessNotice({ companyId: A, customerId: CUSTOMER })).toBeNull()
    })
  })
})

describe('PROD-74 och PROD-256: nytt försök med samma nyckel efter ett fel', () => {
  const claim = async (operation: string, payload: unknown = { a: 1 }) => (await import('@/lib/api/strictRequest')).claimPortalWriteIdempotency({
    companyId: A, clientId: uuid(7, 1), customerId: null, operation, idempotencyKey: 'nyckel-000001', payload,
  })
  const failedFirst = async (operation: string) => {
    const { recordId } = await claim(operation)
    await (await import('@/lib/api/strictRequest')).failPortalWriteIdempotency({ recordId, companyId: A, errorCode: 'temporary' })
    // Databasens unika nyckel gör att nästa INSERT nekas.
    io.db.unique = { customer_portal_write_idempotency: ['company_id', 'api_client_id', 'route', 'idempotency_key'] }
    return recordId
  }
  it.each(['/api/v1/customer-portal/sync', '/api/v1/customer/support/cases/[reference]/messages'])('%s får köras igen', async operation => {
    const recordId = await failedFirst(operation)
    expect(await claim(operation)).toEqual({ replay: false, recordId })
  })
  it('motprov: annat innehåll och andra åtgärder nekas fortfarande', async () => {
    await failedFirst('/api/v1/customer-portal/sync')
    await expect(claim('/api/v1/customer-portal/sync', { a: 2 })).rejects.toMatchObject({ code: 'idempotency_conflict' })
    io.db.unique = {}
    await failedFirst('/api/v1/other')
    await expect(claim('/api/v1/other')).rejects.toMatchObject({ code: 'idempotency_previous_attempt_failed' })
  })
})
