// r4456: NY.42, NY.45
// Handläggarens sida: formuläret för att stänga ett historiktillstånd hos oss, och åtgärden bakom det.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const COMPANY = 'c2200000-0000-4000-8000-000000000001', ACTOR = 'c2200000-0000-4000-8000-000000000002', PERMISSION = 'c2200000-0000-4000-8000-000000000003', MESSAGE = 'c2200000-0000-4000-8000-000000000004'
const io = vi.hoisted(() => ({ permissions: [] as string[], row: {} as Record<string, unknown>, state: {} as Record<string, unknown>, readFails: false, platform: false, rpc: vi.fn(), access: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))
vi.mock('next/navigation', () => ({ redirect: (path: string) => { throw new Error(`REDIRECT ${decodeURIComponent(path)}`) } }))
vi.mock('@/lib/tenant/scope', () => ({
  listOperationalCompaniesForUser: async () => [{ companyId: COMPANY, status: 'active', companyStatus: 'active' }],
  getOperationalCompanyScope: async () => ({ companyId: COMPANY, memberships: [{ companyId: COMPANY, status: 'active', companyStatus: 'active' }] }),
  requireOperationalCompanyId: async () => COMPANY,
}))
vi.mock('@/lib/admin/guards', async original => ({ ...await original<typeof import('@/lib/admin/guards')>(), requireAdminActionAccess: io.access }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: ACTOR } } }) },
  rpc: async () => ({ data: { authorized: true, user_id: ACTOR, selected_company_id: COMPANY, roles: [], permissions: io.permissions, is_platform_admin: io.platform }, error: null }),
}) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/ediel/services/manualPermissionOptions', () => ({ readManualServicePermissionOptions: async () => [] }))
vi.mock('@/lib/ediel/operations/processNextAction', () => ({ readEdielProcessNextActions: async () => new Map() }))
vi.mock('@/lib/onboarding/infoRequests', () => ({
  listCustomersForInfoRequestSelector: async () => [{ id: 'customer', label: 'Testkund', sublabel: null }],
  listCustomerInfoRequests: async () => [], listAuthorizationScopes: async () => [], listMeteringPermissions: async () => [io.row],
  listCustomerInfoRequestResourceOptions: async () => ({ sites: [], meteringPoints: [], gridOwners: [] }),
}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => React.createElement('header') }))
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children) }))
import Page from '@/app/admin/customer-info-requests/page'
import { closeHistoryPermissionAction } from '@/app/admin/customer-info-requests/actions'

const BUTTON = 'Stäng tillståndet hos er'
const page = async () => renderToStaticMarkup(await Page())
beforeEach(() => {
  vi.stubGlobal('React', React)
  vi.clearAllMocks()
  io.permissions = ['customers.read', 'customers.write', 'metering.write']
  io.row = { id: PERMISSION, customer_id: 'customer', status: 'active', permission_scope: 'VH', rff_li_reference: 'ARENDE-1' }
  io.state = { permissionId: PERMISSION, closure: null, approved: true, rejected: false, answer: null, ended: false, partlyEnded: false, unhandledEnds: [] }
  io.readFails = false
  io.platform = false
  io.access.mockResolvedValue({ userId: ACTOR, companyId: COMPANY })
  io.rpc.mockImplementation(async () => io.readFails ? { data: null, error: new Error('läsfel') } : { data: [io.state], error: null })
})

describe('sidan', () => {
  it('visar formuläret med krav på orsak och säger att det bara gäller hos oss', async () => {
    const html = await page()
    expect(html).toContain(BUTTON)
    expect(html).toMatch(/<textarea[^>]*name="reason"[^>]*required/)
    expect(html).toContain('Tillståndet stängs bara hos er. Inget meddelande skickas och nätföretagets tillstånd avslutas inte.')
    expect(html).toContain('Stängningen går inte att ångra.')
    expect(html).toContain('Skriv inga personuppgifter.')
    expect(html).toContain('måste ni registrera ett nytt uppdrag. Har nätföretaget inte svarat på den förra begäran kan den nya skickas tidigast dag 22.')
    expect(html).not.toContain('stängs hela tillståndet')
    expect(io.rpc).toHaveBeenCalledWith('ediel_history_permission_states_v1', { p_company_id: COMPANY, p_permission_ids: [PERMISSION] })
  })
  it.each([
    ['tillståndet gäller löpande värden', () => { io.row.permission_scope = 'V' }],
    ['tillståndet är avslutat', () => { io.row.status = 'ended' }],
    ['handläggaren saknar behörighet', () => { io.permissions = ['customers.read', 'customers.write'] }],
    ['läget inte går att läsa', () => { io.readFails = true }],
  ])('visar inget formulär när %s', async (_name, change) => {
    change()
    expect(await page()).not.toContain(BUTTON)
  })
  it('några anläggningar har fått slutbesked: säger att hela tillståndet stängs', async () => {
    io.state.partlyEnded = true
    const html = await page()
    expect(html).toContain('Nätföretaget har lämnat slutbesked för några av anläggningarna. Stänger ni nu stängs hela tillståndet hos er, för alla anläggningar.')
    expect(html).toContain(BUTTON)
  })
  const LINK = `href="/admin/ediel/messages/${MESSAGE}"`
  it.each([
    ['en plattformsadministratör får länken', true, ['customers.read', 'metering.write']],
    ['en handläggare som får stänga ser vem som hanterar det', false, ['customers.read', 'metering.write']],
    ['en handläggare som inte får stänga ser vem som hanterar det', false, ['customers.read']],
  ] as const)('ett mottaget slutbesked som inte är infört visas i stället för formuläret: %s', async (_name, platform, permissions) => {
    io.platform = platform
    io.permissions = [...permissions]
    io.state.unhandledEnds = [{ messageId: MESSAGE, receivedAt: '2026-12-21T09:00:00Z', readable: true }]
    const html = await page()
    expect(html).toMatch(/Ett slutbesked från nätföretaget kom .*2026.* men är inte infört\./)
    expect(html).toContain('Tillståndet kan inte stängas innan dess. Ärendereferens ARENDE-1.')
    expect(html.includes(LINK)).toBe(platform)
    expect(html.includes('Hantera det mottagna meddelandet.')).toBe(platform)
    expect(html.includes('En plattformsadministratör hanterar meddelandet. Kontakta plattformsadministratören')).toBe(!platform)
    expect(html).not.toContain(BUTTON)
  })
  it('ett meddelande som inte går att läsa visas i stället för formuläret', async () => {
    io.state.unhandledEnds = [{ messageId: MESSAGE, receivedAt: '2026-12-21T09:00:00Z', readable: false }]
    const html = await page()
    expect(html).toMatch(/Ett meddelande från nätföretaget med ärendets referens kom .*2026.* men går inte att läsa\. Det kan vara slutbeskedet\./)
    expect(html).toContain('En plattformsadministratör hanterar meddelandet.')
    expect(html).not.toContain('Ett slutbesked från nätföretaget kom')
    expect(html).not.toContain(BUTTON)
  })
  const OPEN = 'Nätföretagets tillstånd är inte avslutat.'
  it.each<[string, Record<string, unknown>, string, boolean]>([
    ['inget mer har hänt', {}, OPEN, true],
    ['begäran var obesvarad och är det fortfarande', { awaitingAnswer: true, approved: false, answer: 'none' }, 'Nätföretaget har inte svarat på begäran.', false],
    ['ett svar har kommit men är inte infört', { awaitingAnswer: true, approved: false, answer: 'received' }, 'Ett svar från nätföretaget har kommit och väntar på granskning.', false],
    ['nätföretaget har avvisat begäran', { awaitingAnswer: true, approved: false, answer: 'request_refused' }, 'Nätföretaget har avvisat begäran.', false],
    ['vi har avvisat nätföretagets svar', { awaitingAnswer: true, approved: false, answer: 'answer_refused' }, 'Nätföretaget har svarat, men vi har avvisat svaret. Inget nytt svar har kommit.', false],
    ['nätföretaget har nekat efter stängningen', { awaitingAnswer: true, approved: false, rejected: true }, 'Nätföretaget har nekat begäran efter stängningen.', false],
    ['nätföretaget har godkänt efter stängningen', { awaitingAnswer: true }, `Nätföretaget har godkänt begäran efter stängningen. ${OPEN}`, true],
    ['slutbeskedet har kommit efteråt', { ended: true, approved: false }, 'Nätföretaget har avslutat tillståndet.', false],
    ['slutbeskedet gäller några av anläggningarna', { partlyEnded: true }, 'Nätföretaget har avslutat tillståndet för några av anläggningarna.', false],
  ])('ett stängt tillstånd visar när och varför, utan formulär: %s', async (_name, { awaitingAnswer = false, ...own }, text, open) => {
    Object.assign(io.state, own, { closure: { reason: 'Inget svar.', closedAt: '2026-12-22T09:00:00Z', awaitingAnswer } })
    const html = await page()
    expect(html).toMatch(/Stängt hos er .*2026.*: Inget svar\. /)
    expect(html).toContain(`Inget svar. ${text}`)
    expect(html.includes(OPEN)).toBe(open)
    expect(html).not.toContain(BUTTON)
  })
})

describe('åtgärden', () => {
  const submit = (reason: string, permission = PERMISSION) => { const form = new FormData(); form.set('permission_id', permission); form.set('reason', reason); return closeHistoryPermissionAction(form) }
  it('stänger i det egna bolaget och säger att inget har skickats', async () => {
    io.rpc.mockResolvedValue({ data: { status: 'closed_locally', permissionId: PERMISSION, alreadyClosed: false }, error: null })
    await expect(submit(' Inget svar. ')).rejects.toThrow(/REDIRECT .*success=.*bara hos er.*Inget meddelande har skickats/)
    expect(io.access).toHaveBeenCalledWith({ anyOf: ['metering.write'] })
    expect(io.rpc).toHaveBeenCalledWith('ediel_close_history_permission_locally_v1', { p_company_id: COMPANY, p_actor_user_id: ACTOR, p_permission_id: PERMISSION, p_reason: 'Inget svar.' })
  })
  it.each([
    ['ett tillstånd som finns', {}, /success=Tillståndet är stängt, men bara hos er\..*Nätföretagets tillstånd är inte avslutat\. Sparad historik finns kvar\./],
    ['en obesvarad begäran', { approved: false, answer: 'none' }, /success=Begäran är stängd, men bara hos er\. Inget meddelande har skickats\. Nätföretaget har inte svarat på begäran\.$/],
    ['ett läge som inte går att läsa', null, /success=Stängningen är sparad, men bara hos er\. Inget meddelande har skickats\.$/],
  ])('bekräftelsen stämmer för %s', async (_name, own, text) => {
    const state = { ...io.state, ...own, closure: { reason: 'Inget svar.', closedAt: '2026-12-22T09:00:00Z', awaitingAnswer: own !== null && 'answer' in own } }
    io.rpc.mockImplementation(async (name: string) => name === 'ediel_close_history_permission_locally_v1' ? { data: { status: 'closed_locally', permissionId: PERMISSION, alreadyClosed: false }, error: null }
      : own ? { data: [state], error: null } : { data: null, error: new Error('läsfel') })
    await expect(submit('Inget svar.')).rejects.toThrow(text)
  })
  it('utan orsak anropas inte databasen', async () => {
    await expect(submit('  ')).rejects.toThrow(/error=Skriv varför/)
    expect(io.rpc).not.toHaveBeenCalled()
  })
  it('ett nej från databasen visas som ett fel med skälet', async () => {
    io.rpc.mockResolvedValue({ data: { status: 'held', missing: ['history_delivery_end_received'] }, error: null })
    await expect(submit('Inget svar.')).rejects.toThrow(/error=Nätföretagets slutbesked har redan kommit/)
    io.rpc.mockResolvedValue({ data: { status: 'held', missing: ['history_delivery_end_unhandled'] }, error: null })
    await expect(submit('Inget svar.')).rejects.toThrow(/error=.*har kommit men är inte infört\. En plattformsadministratör behöver hantera det mottagna meddelandet/)
    io.rpc.mockResolvedValue({ data: { status: 'held', missing: ['history_delivery_end_unreadable'] }, error: null })
    await expect(submit('Inget svar.')).rejects.toThrow(/error=.*med ärendets referens har kommit men går inte att läsa/)
    io.rpc.mockResolvedValue({ data: null, error: new Error('ediel_service_manual_permission_not_owned') })
    await expect(submit('Inget svar.')).rejects.toThrow(/error=Tillståndet kunde inte stängas/)
  })
  it('ett annat valt bolag stoppas före databasen', async () => {
    io.access.mockResolvedValue({ userId: ACTOR, companyId: 'ett-annat' })
    await expect(submit('Inget svar.')).rejects.toThrow('Välj rätt bolag')
    expect(io.rpc).not.toHaveBeenCalled()
  })
})
