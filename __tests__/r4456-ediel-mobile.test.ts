// r4456 15.6 – NY.42, TR.05, C08, PRODAT och anslutning
import { renderToStaticMarkup as render } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import Status from '@/app/admin/ediel/anslutningsstatus/page'
import Bi from '@/app/admin/ediel/bi-list/page'
import Contact from '@/app/admin/ediel/kontaktprofil/page'
import Archive from '@/app/admin/ediel/metering-archive/page'
import Access from '@/app/admin/ediel/metering-archive/access/page'
import Prodat from '@/app/admin/ediel/prodat-varden/page'
import Transport from '@/app/admin/ediel/transportkontroller/page'

const io = vi.hoisted(() => ({
  guard: vi.fn(), from: vi.fn(), rpc: vi.fn(), members: vi.fn(), archive: vi.fn(),
  permissions: vi.fn(), prodat: vi.fn(), transport: vi.fn(),
}))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageAccess: io.guard, requirePlatformAdminAccess: io.guard }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from, rpc: io.rpc } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc: io.members }) }))
vi.mock('@/lib/ediel/reviews/ruleReviewStore', () => ({ reviewRpc: io.transport }))
vi.mock('@/lib/ediel/prodat/valueReviewTasks', () => ({ readProdatValueTasks: io.prodat }))
vi.mock('@/app/admin/ediel/metering-archive/accessContext', () => ({ archiveContext: io.permissions }))
vi.mock('@/app/admin/ediel/metering-archive/archiveReads', () => ({ archiveList: io.archive }))
vi.mock('@/app/admin/ediel/metering-archive/actions', () => ({ listArchiveAction: vi.fn(), readArchiveAction: vi.fn() }))
vi.mock('@/app/admin/ediel/metering-archive/access/actions', () => ({ changeArchiveAccess: vi.fn() }))
vi.mock('@/app/admin/ediel/transportkontroller/actions', () => ({ registerReview: vi.fn() }))
vi.mock('@/app/admin/ediel/kontaktprofil/actions', () => ({ saveContact: vi.fn() }))
vi.mock('@/app/admin/ediel/bi-list/actions', () => ({ inspectBi: vi.fn() }))

const id = (n: number) => '15600000-0000-4000-8000-00000000000' + n
const companyId = id(1), userId = id(2)
const params = (values: Record<string, string> = {}) => ({ searchParams: Promise.resolve(values) })
const company = { id: companyId, name: 'Syntetiska testbolaget' }
function tables(rows: unknown[], error = false) {
  return {
    data: rows, count: rows.length, error,
    select() { return this }, order() { return this }, range() { return this }, in() { return this },
    eq() { return this }, neq() { return this }, single: () => ({ data: rows[0], error }),
    maybeSingle: () => ({ data: rows[0], error }),
  }
}
async function pages() {
  io.guard.mockResolvedValue({ roles: ['super_admin'], companyId, userId, isPlatformAdmin: true,
    permissions: ['communication.read', 'customers.read'] })
  io.from.mockImplementation(table => tables(table === 'companies' ? [company] : []))
  io.rpc.mockImplementation(() => tables([{ actor_id: id(3), ediel_id: '12345' }]))
  io.permissions.mockResolvedValue({ companyId, userId, owner: true, canRead: true })
  io.archive.mockResolvedValue({ ok: true, data: { items: [{ siteId: id(4), permissionId: id(5),
    facilityId: '123456789012345678', lockedFrom: '2027-01-02T00:00Z', reason: 'time_limit_reached' }] } })
  io.members.mockResolvedValue({ data: { companyId, members: ['Anna', 'Bo', 'Cia'].map((name, i) => ({
    userId: id(6+i), name, email: null, eligible: true, enabled: i === 1,
  })) } })
  io.transport.mockResolvedValue({ data: [{ id: id(4), actor: userId, reference: 'x'.repeat(200), company_id: companyId,
    rule: 'TR.05', open: true, environment: 'test', recorded_at: '2027-01-01T10:00Z', facts: { spfPassed: false } }] })
  io.prodat.mockResolvedValue({ checked: 1, tasks: [{ messageCode:'Z04', line: 1, messageId: id(9),
    description: 'Kontrollera värdet.' }], hasNext: true })
  const filled = {
    status: render(await Status(params())), bi: render(await Bi()),
    contact: render(await Contact(params({ company: companyId, error: '1' }))),
    archive: render(await Archive()), access: render(await Access(params())),
    prodat: render(await Prodat(params({ page: '2' }))), transport: render(await Transport(params())),
  }
  io.from.mockReturnValue(tables([]))
  io.members.mockResolvedValue({ data: { companyId, members: [] } })
  io.archive.mockResolvedValue({ ok: true, data: { items: [] } })
  io.prodat.mockResolvedValue({ checked: 0, tasks: [] })
  io.transport.mockResolvedValue({ data: [] })
  const empty = {
    status: render(await Status(params())), contact: render(await Contact(params())),
    archive: render(await Archive()), access: render(await Access(params())),
    prodat: render(await Prodat(params())), transport: render(await Transport(params())),
  }
  io.from.mockReturnValue(tables([], true))
  io.archive.mockResolvedValue({ ok: false, error: 'Arkivet kunde inte läsas. Försök igen.' })
  io.members.mockRejectedValue(new Error('intern detalj'))
  io.transport.mockResolvedValue({ error: 'intern detalj' })
  io.prodat.mockRejectedValue(new Error('intern detalj'))
  const errors = {
    status: render(await Status(params())), contact: render(await Contact(params({ company: companyId }))),
    archive: render(await Archive()), access: render(await Access(params())),
    prodat: render(await Prodat(params())), transport: render(await Transport(params())),
  }
  return { filled, empty, errors }
}

it('behåller sidans rubrik även vid fel och tomma listor', async () => {
  const states = await pages()
  for (const [state, pages] of Object.entries(states)) for (const [name, html] of Object.entries(pages)) {
    expect.soft(html, state + ' ' + name).not.toContain('<main')
    expect.soft(html.match(/<h1\b/g), state + ' ' + name).toHaveLength(1)
    if (state === 'errors') {
      expect(html).toContain('role="alert"')
      expect(html).not.toContain('intern detalj')
    }
  }
})
it('beskriver tomma resultat och skiljer mottagare med samma åtgärd åt', async () => {
  const { filled, empty } = await pages()
  expect.soft(filled.transport).toContain('SPF-kontrollen godkänd')
  expect.soft(filled.transport).not.toContain('>spfPassed<')
  expect.soft(empty.transport).toContain('Inga kontroller')
  expect.soft(empty.prodat).toContain('Inga meddelanden')
  expect.soft(filled.access).toContain('Ge åtkomst till Anna')
  expect.soft(filled.access).toContain('Ge åtkomst till Cia')
})

// GRIDEX_LOCAL_CHROMIUM=/usr/bin/chromium node_modules/.bin/vitest run --maxWorkers=1 __tests__/r4456-ediel-mobile.test.ts
if (process.env.GRIDEX_LOCAL_CHROMIUM) it('mobilbredd och tangentbord med syntetiska data', async () => {
  const { checkAdminPages } = await import('./helpers/adminKeyboard')
  const states = await pages()
  await checkAdminPages(process.env.GRIDEX_LOCAL_CHROMIUM!, Object.entries(states).flatMap(([state, pages]) =>
    Object.entries(pages).map(([name, html]) => ({ name: state + ' ' + name, html }))))
}, 120_000)
