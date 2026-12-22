// QB7 (owner decision 2026-12-19, 3): the platform-admin sender form on the company card
// (app/admin/companies/[id]/email-actions.ts) cannot set an arbitrary sender any more. It runs the
// same validated logic as /admin/company-settings/avsandare-och-f-skatt, scoped to the posted
// company and only for platform admins. Two companies, one in-memory service client.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const A = 'a0000000-0000-4000-8000-00000000000a'
const B = 'b0000000-0000-4000-8000-00000000000b'

const io = vi.hoisted(() => {
  process.env.PLATFORM_FALLBACK_FROM_EMAIL = 'noreply@plattform.example'
  return {
    tables: {} as Record<string, Row[]>,
    guardError: null as Error | null,
    redirects: [] as string[],
    providerCalls: [] as string[],
  }
})

function query(table: string) {
  const filters: ((row: Row) => boolean)[] = []
  let upsert: Row | null = null
  let insert: Row | null = null
  let update: Row | null = null
  const rows = () => (io.tables[table] ?? []).filter((row) => filters.every((filter) => filter(row)))
  const result = () => {
    if (insert) { (io.tables[table] ??= []).push(insert); return { data: insert, error: null } }
    if (upsert) {
      const existing = (io.tables[table] ?? []).find((row) => row.company_id === upsert!.company_id)
      if (existing) Object.assign(existing, upsert)
      else (io.tables[table] ??= []).push({ id: `id-${upsert.company_id}`, ...upsert })
      return { data: { ...(existing ?? io.tables[table].at(-1)) }, error: null }
    }
    if (update) for (const row of rows()) Object.assign(row, update)
    return { data: rows().map((row) => ({ ...row })), error: null }
  }
  const q: Record<string, unknown> = {
    select: () => q, order: () => q, limit: () => q,
    insert: (value: Row) => { insert = value; return q },
    upsert: (value: Row) => { upsert = value; return q },
    update: (value: Row) => { update = value; return q },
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
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { io.redirects.push(url); throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;${url}` }) },
}))
vi.mock('@/lib/admin/guards', () => ({
  requirePlatformAdminActionAccess: async () => {
    if (io.guardError) throw io.guardError
    return { userId: 'platform-admin', isPlatformAdmin: true }
  },
}))
vi.mock('@/lib/email/bootstrap', () => ({ seedDefaultCompanyEmailConfiguration: async () => ({}) }))
vi.mock('@/lib/email/communicationLogs', () => ({ createCommunicationLog: async () => ({}), markCommunicationFailed: async () => null }))
vi.mock('@/lib/email/emailEvents', () => ({ updateEmailEventRule: async () => null }))
vi.mock('@/lib/email/emailTemplates', () => ({ DEFAULT_EMAIL_TEMPLATES: [], resetEmailTemplateToDefault: async () => null, upsertCompanyEmailTemplate: async () => null }))
vi.mock('@/lib/email/emailOutbox', () => ({ enqueueTenantEmail: async () => ({}), sendTenantEmailNow: async () => ({ ok: true }) }))
vi.mock('@/lib/email/providers', () => ({
  getEmailProvider: () => ({
    findDomainByName: async (domain: string) => { io.providerCalls.push(`find:${domain}`); return null },
    createDomain: async (domain: string) => { io.providerCalls.push(`create:${domain}`); return { providerDomainId: 'new', status: 'pending_dns', records: [], sendReady: false } },
    verifyDomain: async (id: string) => { io.providerCalls.push(`verify:${id}`); return { providerDomainId: id, status: 'pending_dns', records: [], sendReady: false } },
  }),
}))

function form(values: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}

async function run(action: (formData: FormData) => Promise<void>, values: Record<string, string>) {
  await expect(action(form(values))).rejects.toMatchObject({ message: 'NEXT_REDIRECT' })
  return decodeURIComponent(io.redirects.at(-1) ?? '')
}

const settingsOf = (companyId: string) => io.tables.company_email_settings.find((row) => row.company_id === companyId)

beforeEach(() => {
  io.tables = {
    companies: [
      { id: A, name: 'Elbolaget A', legal_company_id: null },
      { id: B, name: 'Elbolaget B', legal_company_id: null },
    ],
    company_email_settings: [
      { id: 's-a', company_id: A, sender_name: 'Kundtjänst A', sender_email: 'kundtjanst@bolaget-a.se', domain: 'bolaget-a.se', verification_status: 'pending_dns',
        sender_mode: 'fallback_platform_sender', is_active: true, fallback_allowed: true, provider_domain_id: 'resend-a' },
      { id: 's-b', company_id: B, sender_name: 'Kundtjänst B', sender_email: 'kundtjanst@bolaget-b.se', domain: 'bolaget-b.se', verification_status: 'verified',
        verified_at: '2026-12-01T00:00:00Z', sender_mode: 'verified_domain', is_active: true, fallback_allowed: true, provider_domain_id: 'resend-b' },
    ],
    company_email_dns_records: [],
    audit_logs: [],
  }
  io.guardError = null
  io.redirects = []
  io.providerCalls = []
})

async function actions() {
  return import('@/app/admin/companies/[id]/email-actions')
}

describe('plattformsadministratörens avsändarformulär på bolagskortet', () => {
  it('kan inte ta ett annat bolags verifierade domän eller adress', async () => {
    const { saveCompanyEmailSettingsAction } = await actions()
    const url = await run(saveCompanyEmailSettingsAction, { company_id: A, sender_name: 'Kundtjänst A',
      sender_email: 'kundtjanst@bolaget-b.se', domain: 'bolaget-b.se' })
    expect(url).toMatch(new RegExp(`^/admin/companies/${A}\\?error=.*annat bolag`))
    expect(settingsOf(A)).toMatchObject({ domain: 'bolaget-a.se', sender_email: 'kundtjanst@bolaget-a.se' })
    expect(settingsOf(B)).toMatchObject({ verification_status: 'verified', domain: 'bolaget-b.se' })
    expect(io.tables.audit_logs).toEqual([])
  })

  it('kan inte sätta en avsändaradress utanför domänen eller utan domän', async () => {
    const { saveCompanyEmailSettingsAction } = await actions()
    expect(await run(saveCompanyEmailSettingsAction, { company_id: A, sender_name: 'A', sender_email: 'vd@annan.se', domain: 'bolaget-a.se' }))
      .toMatch(/error=Avsändaradressen måste ligga på domänen/)
    expect(await run(saveCompanyEmailSettingsAction, { company_id: A, sender_name: 'A', sender_email: 'vd@annan.se', domain: '' }))
      .toMatch(/error=Ange domänen/)
    expect(settingsOf(A)).toMatchObject({ sender_email: 'kundtjanst@bolaget-a.se' })
  })

  it('kan inte markera något som verifierat: ny domän startar om verifieringen och plattformens avsändare används', async () => {
    const { saveCompanyEmailSettingsAction } = await actions()
    const url = await run(saveCompanyEmailSettingsAction, { company_id: A, sender_name: 'Kundtjänst A', sender_email: 'info@nya-a.se', domain: 'nya-a.se',
      reply_to_email: 'svar@nya-a.se', verification_status: 'verified', sender_mode: 'verified_domain' })
    expect(url).toMatch(/success=/)
    expect(settingsOf(A)).toMatchObject({ domain: 'nya-a.se', sender_email: 'info@nya-a.se', verification_status: 'not_started',
      sender_mode: 'fallback_platform_sender', provider_domain_id: null, verified_at: null })
    expect(io.tables.audit_logs).toEqual([expect.objectContaining({ company_id: A, actor_user_id: 'platform-admin',
      action: 'SUPERADMIN_COMPANY_EMAIL_SETTINGS_SAVED', entity_id: A })])
    expect(settingsOf(B)).toMatchObject({ verification_status: 'verified' })
  })

  it('behåller verifieringen när domänen är densamma', async () => {
    const { saveCompanyEmailSettingsAction } = await actions()
    await run(saveCompanyEmailSettingsAction, { company_id: B, sender_name: 'Kundservice B', sender_email: 'info@bolaget-b.se', domain: 'bolaget-b.se' })
    expect(settingsOf(B)).toMatchObject({ verification_status: 'verified', sender_email: 'info@bolaget-b.se', sender_name: 'Kundservice B' })
  })

  it('kräver plattformsadministratör och ändrar inget annars', async () => {
    io.guardError = new Error('Forbidden')
    const { saveCompanyEmailSettingsAction, startCompanyDomainVerificationAction } = await actions()
    await expect(saveCompanyEmailSettingsAction(form({ company_id: A, sender_name: 'X', sender_email: 'x@bolaget-b.se', domain: 'bolaget-b.se' }))).rejects.toThrow('Forbidden')
    await expect(startCompanyDomainVerificationAction(form({ company_id: A }))).rejects.toThrow('Forbidden')
    expect(settingsOf(A)).toMatchObject({ domain: 'bolaget-a.se' })
    expect(io.providerCalls).toEqual([])
  })

  it('domänverifieringen från bolagskortet vägrar ett annat bolags domän innan leverantören anropas', async () => {
    Object.assign(settingsOf(A)!, { domain: 'bolaget-b.se', sender_email: 'kundtjanst@bolaget-b.se', verification_status: 'not_started', provider_domain_id: null })
    const { startCompanyDomainVerificationAction } = await actions()
    expect(await run(startCompanyDomainVerificationAction, { company_id: A })).toMatch(/error=.*annat bolag/)
    expect(io.providerCalls).toEqual([])
  })
})
