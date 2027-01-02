import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const COMPANY = '00000000-0000-4000-8000-000000000001', OTHER = '00000000-0000-4000-8000-000000000002'
const io = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], contact: null as unknown, mode: 'company_view', rpc: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: io.mode }) }) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: async () => ({ userId: 'admin' }), requirePlatformAdminActionAccess: vi.fn() }))
vi.mock('@/lib/ediel/actorTesting', () => ({ listActorTestingSummaries: async () => [] }))
vi.mock('@/lib/ediel/platformGoLive', () => ({ listPlatformGoLiveSetupSummaries: async () => [] }))
vi.mock('@/components/admin/ediel/ActorTestingViews', () => ({ ActorTestingCompanyTable: () => null, ActorTestingStats: () => null }))
vi.mock('@/components/admin/ediel/GoLiveSetupViews', () => ({ GoLiveSetupOverview: () => null }))
vi.mock('@/app/admin/platform/go-live/approval-actions', () => ({ attestCompanyProductionAction: vi.fn(), withdrawProductionAttestationAction: vi.fn() }))
vi.mock('@/app/admin/platform/go-live/first-mail-actions', () => ({ approveFirstMailAction: vi.fn() }))
vi.mock('@/components/admin/go-live/ProductionApprovalButton', () => ({ default: () => null }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc: async () => ({ data: { globallyFrozen: true, updatedAt: '2027-01-01T10:00:00Z', reason: 'Prov', frozenChannels: [] }, error: null }) }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: () => {
  const filters: Array<[string, unknown]> = []
  const query: Record<string, unknown> = { then: (resolve: (value: unknown) => unknown) =>
    Promise.resolve({ data: io.rows.filter(row => filters.every(([key, value]) => row[key] === value)), error: null }).then(resolve) }
  for (const name of ['select', 'in', 'not', 'order', 'limit']) query[name] = () => query
  query.eq = (key: string, value: unknown) => { filters.push([key, value]); return query }
  return query
} } }))

import GoLivePage from '@/app/admin/platform/go-live/page'
import { FirstMailConsent } from '@/components/admin/go-live/FirstMailConsent'
import { GridOwnerRoutes } from '@/components/admin/go-live/GridOwnerRoutes'
import { ProductionAttestationPanel } from '@/components/admin/go-live/ProductionAttestationPanel'
import { readOperationsContact } from '@/lib/ediel/operations/operationsContactStatus'
import { readGridOwnerRouteStatus } from '@/lib/ediel/gridOwnerRouteStatus'
import type { FirstMailView } from '@/lib/email/firstMailApproval'
import type { ProductionAttestationView } from '@/lib/ediel/productionAttestation'

const view: ProductionAttestationView = { companyId: COMPANY, mayAttest: true, digest: 'x', platform: [], attestations: [],
  items: [{ actorRole: 'supplier', messageFamily: 'PRODAT', identity: { legalEdielId: '91111' }, approved: false, basis: null }] }
const panel = (people: { approver?: string | null; contact?: string | null }) => renderToStaticMarkup(createElement(ProductionAttestationPanel,
  { companyId: COMPANY, view, options: null, gaps: [], live: false, ...people }))
const route = (family: string, open: boolean, extra = {}) => ({ company_id: COMPANY, environment: 'production', receiver_ediel_id: '16000', receiver_name: 'Nätbolaget',
  message_family: family, is_active: true, is_enabled: true, is_production_ready: open, production_mode: open ? 'live' : 'shadow', ...extra })
beforeEach(() => { io.rows = []; io.mode = 'company_view'; io.rpc.mockReset().mockResolvedValue({ data: null, error: null }) })

it('godkännandet säger vilka som redan är valda och ber bara om det som saknas', () => {
  const ready = panel({ approver: 'Provägaren', contact: 'drift@example.invalid' })
  expect(ready).toContain('Provägaren'); expect(ready).toContain('drift@example.invalid')
  expect(ready).not.toContain('innan du godkänner')
  const contactMissing = panel({ approver: 'Provägaren', contact: null })
  expect(contactMissing).toContain(`href="/admin/companies/${COMPANY}"`); expect(contactMissing).toContain('Välj driftkontakt')
  expect(contactMissing).not.toContain('Utse den som godkänner')
  // Ett val som inte kunde läsas får aldrig se klart ut.
  expect(panel({ contact: 'drift@example.invalid' })).toContain('Utse den som godkänner')
})

it('läser driftkontakten och skiljer på ingen vald och oläsbar', async () => {
  const contacts = [{ id: 'a', email: 'a@example.invalid' }]
  io.rpc.mockResolvedValue({ data: { selected: 'a', contacts }, error: null })
  expect(await readOperationsContact(COMPANY, 'admin')).toBe('a@example.invalid')
  io.rpc.mockResolvedValue({ data: { selected: null, contacts }, error: null })
  expect(await readOperationsContact(COMPANY, 'admin')).toBeNull()
  io.rpc.mockResolvedValue({ data: null, error: { message: 'operations_contact_super_admin_required' } })
  await expect(readOperationsContact(COMPANY, 'admin')).rejects.toThrow('operations_contact_unavailable')
})

it('visar en nätägare som öppen först när båda vägarna är öppna för just det bolaget', async () => {
  io.rows = [route('PRODAT', true), route('UTILTS', false), route('UTILTS', true, { company_id: OTHER })]
  const half = await readGridOwnerRouteStatus(COMPANY)
  expect(half).toEqual([{ edielId: '16000', name: 'Nätbolaget', agreements: true, metering: false }])
  const waiting = renderToStaticMarkup(createElement(GridOwnerRoutes, { owners: half, live: true }))
  expect(waiting).toContain('inte är helt öppna (1)'); expect(waiting).toContain('Mätvärden: stängd'); expect(waiting).not.toContain('Visa öppna nätägare')
  io.rows = [route('PRODAT', true), route('UTILTS', true)]
  const open = renderToStaticMarkup(createElement(GridOwnerRoutes, { owners: await readGridOwnerRouteStatus(COMPANY), live: true }))
  expect(open).toContain('Visa öppna nätägare (1)'); expect(open).toContain('Nätbolaget · Ediel-id 16000'); expect(open).not.toContain('stängd')
})

it('en avstängd väg räknas inte som öppen, och ett läsfel syns', async () => {
  io.rows = [route('PRODAT', true, { is_enabled: false }), route('UTILTS', true, { is_active: false })]
  expect(await readGridOwnerRouteStatus(COMPANY)).toMatchObject([{ agreements: false, metering: false }])
  io.rows = Array.from({ length: 1000 }, () => route('PRODAT', true))
  await expect(readGridOwnerRouteStatus(COMPANY)).rejects.toThrow('truncated')
  expect(renderToStaticMarkup(createElement(GridOwnerRoutes, { owners: null, live: true }))).toContain('kunde inte läsas')
})

it('listan följer registerfilen och visar kanalen, utan gamla poster', async () => {
  const channel = (edielId: string, agreements: string, metering: string, mailAddress: boolean | null) => ({ edielId, name: `Nät ${edielId}`, agreements, metering, mailAddress })
  io.rows = [route('PRODAT', true), route('UTILTS', true), route('PRODAT', true, { receiver_ediel_id: '40000', receiver_name: 'Gammal post' })]
  io.rpc.mockResolvedValue({ data: [channel('16000', 'electronic', 'electronic', null), channel('17000', 'mail', 'electronic', true), channel('18000', 'mail', 'mail', false)], error: null })
  const html = renderToStaticMarkup(createElement(GridOwnerRoutes, { owners: await readGridOwnerRouteStatus(COMPANY), live: true }))
  expect(io.rpc).toHaveBeenCalledWith('gridex_grid_owner_channels_v1', { p_company_id: COMPANY })
  expect(html).toContain('Alla 3 elnätägare'); expect(html).toContain('Nät 16000 · Ediel-id 16000 · Kanal: Elektroniskt'); expect(html).toContain('kanalen mejl (2)')
  expect(html).toContain('leverantörsbyten: mejl · Mätvärden: elektroniskt'); expect(html.match(/Mejladress saknas/g)).toHaveLength(1)
  expect(html).not.toContain('Gammal post'); expect(html).not.toContain('inte är helt öppna')
  io.rpc.mockResolvedValue({ data: null, error: { message: 'fel' } })
  await expect(readGridOwnerRouteStatus(COMPANY)).rejects.toMatchObject({ message: 'fel' })
})

it('bolagsvyn säger var mejlstoppet finns, plattformsvyn visar det', async () => {
  const company = renderToStaticMarkup(await GoLivePage())
  expect(company).toContain('Byt vy'); expect(company).not.toContain('Öppna för mejl')
  io.mode = 'platform_view'
  const platform = renderToStaticMarkup(await GoLivePage())
  expect(platform).toContain('Öppna för mejl'); expect(platform).not.toContain('Byt vy')
})

it('länken till mejlstoppet finns bara på plattformens sida', () => {
  const frozen = { globallyFrozen: true, waiting: 1, isOwner: true, ownerName: 'Provägaren', items: [], decisions: [] } as unknown as FirstMailView
  const render = (mailStopHref?: string) => renderToStaticMarkup(createElement(FirstMailConsent, { companyId: COMPANY, view: frozen, mailStopHref }))
  expect(render('/admin/platform/go-live#mejlstopp')).toContain('href="/admin/platform/go-live#mejlstopp"')
  expect(render()).toContain('Kontakta en superadmin'); expect(render()).not.toContain('#mejlstopp')
})
