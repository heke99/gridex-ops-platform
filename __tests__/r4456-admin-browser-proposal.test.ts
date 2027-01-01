// r4456: PM.02, PM.08, NY.63 (17.4)
import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { clientPage, clientScript, localChromium, offlineAdmin, origin } from './helpers/adminWorkflowBrowser'
import type { Facts } from '@/lib/production/proposals'
import { reviewProductionProposal, type Target, type State } from '@/components/admin/production/proposalActions'

const id = (n: number) => '17400000-0000-4000-8000-' + String(n).padStart(12, '0')
const target = { companyId: id(1), customerId: id(2), pointId: id(3) }
const operator = { ...target, userId: id(4), permissions: ['customers.read','communication.write','cases.write'] }
const io = vi.hoisted(() => ({ rpc: vi.fn(), signed: vi.fn(), brp: vi.fn(), read: vi.fn(), tasks: vi.fn(), send: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({
  requireCompanyOperationalActionAccess: async () => operator, requireAdminPageKeyAccess: async () => operator,
  requirePlatformAdminAccess: async () => operator, isPlatformAdminContext: () => true,
}))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: async () => target.companyId, getOperationalCompanyScope: async () => target }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminTenantReadScope: async () => target, resolveAdminSelectedCompanyReadScope: async () => target, tenantReadCompanyId: () => target.companyId }))
vi.mock('@/lib/tenant/liveAccess', () => ({ getTenantLiveAccessForAdmin: async () => ({ canUseLiveEdiel: true }) }))
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentAdminAction: async (rights: string[]) => rights.includes('masterdata.write') }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: async () => ({data: { user: { id: operator.userId } }}) }, rpc: io.rpc,
  from: () => ({ select() { return this }, eq() { return this }, order: () => ({data: []}) }),
}) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/ediel/flows/prodatProductionContract', () => ({ prepareAndQueueProductionContractZ09: io.signed }))
vi.mock('@/lib/ediel/flows/prodatBrpChange', () => ({ prepareAndQueueBrpChangeZ09: io.brp }))
vi.mock('@/lib/operations/db', () => ({ listAllOperationTasks: io.tasks, canWriteOperationTaskCompany: async () => true }))
vi.mock('@/lib/masterdata/db', () => ({ listMeteringPointsBySiteIds: async () => [] }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: io.read, listEdielMessageEvents: async () => [] }))
vi.mock('@/lib/ediel/ack/interchangeFile', async original => ({ ...await original<object>(), readFileAcknowledgement: async () => ({ status: 'missing' }) }))
vi.mock('@/lib/ediel/config', () => ({ resolveOutboundMessageVersionRuntime: async () => ({ acceptedVersions: [] }) }))
vi.mock('@/lib/ediel/inbound/businessAckReadModel', async original => ({ ...await original<object>(),
  readBusinessAckStatusForDisplay: async () => ({ messages: [], heldOriginalIds: [] }),
}))
vi.mock('@/lib/ediel/sendContextConsistency', () => ({ validateEdielSendContext: async () =>
  ({ ok: false, blockingIssues: [{ message: 'Sändningsväg saknas.' }] }) }))
vi.mock('@/app/admin/ediel/actions', () => ({ sendEdielMessageAction: io.send }))
vi.mock('@/app/admin/operations/actions', () => ({ runOperationsTaskAutoResolutionSweepAction: vi.fn(), updateOperationTaskStatusFromAdminAction: vi.fn() }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/components/admin/CustomerName', () => ({ default: () => 'Testkund' }))
vi.mock('@/components/admin/ediel/EdielTransportCopiesPanel', () => ({ default: () => null }))
vi.mock('@/components/admin/ediel/EdielDeliveryReportsPanel', () => ({ default: () => null }))

const start = '2027-02-28T23:00:00Z'
const now = '2027-01-02T09:00:00Z'
const message = id(80)
const request = '/admin/operations/tasks'
const customer = '/admin/customers/' + target.customerId
const detail = '/admin/ediel/messages/' + message
async function tasks() {
  io.tasks.mockResolvedValue({ page: 1, pages: 1, tasks: [{ id: id(9), company_id: target.companyId, customer_id: target.customerId,
    task_type: 'ediel_supply_reception', status: 'open', priority: 'high', title: 'Kontrollera mottagningsplikten',
    created_at: now, metadata: { lastResortMessageId: id(10), receptionPeriods: ['mandatory_purchase'] } }] })
  const Page = (await import('@/app/admin/operations/tasks/page')).default
  return render(await Page({ searchParams: Promise.resolve({}) }))
}

async function messagePage() {
  const Page = (await import('@/app/admin/ediel/messages/[id]/page')).default
  return render(await Page({ params: Promise.resolve({ id: message }) }))
}

it('links the operator to the correct customer and reports an unavailable message', async () => {
  expect(await tasks()).toContain(customer)
  expect(await messagePage()).toContain('Ingen rad hittades för detta meddelande.')
}, 60000)

it.skipIf(!localChromium).each(['signed','brp'] as const)('opens the %s proposal from a task, verifies the draft, double-click and Back', async kind => {
  vi.clearAllMocks()
  const script = await clientScript('proposal')
  const event = id(kind === 'signed' ? 71 : 72)
  const code = kind === 'signed' ? 'Z09D' : 'Z09B'
  const sourceDigest = 'b'.repeat(64)
  const basis = { ...target, pointId: 'P', siteId: id(6), meteringPointId: target.pointId, status: 'authorized',
    environment: 'production', brpEdielId: '12345', sourceReference: 'ref', gridArea: 'TES', sourceDigest, eventId: event,
    ...(kind === 'signed' ? { eventKind: kind, contractId: 'contract', boundaryAt: start }
      : { effectiveAt: start, brpActorId: 'actor', registryGroundId: 'ground', registrySha256: 'a'.repeat(64) }) }
  const facts: Facts = { ...target, point: 'P', siteId: id(6), now, fingerprint: 'a'.repeat(64), brp: '12345',
    events: [{ id: event, kind, day: '2027-03-01' }], messages: [], consumption: [], previous: null, basis }
  let saves = 0
  io.rpc.mockImplementation(async (name,args) => {
    expect(name).toBe('gridex_production_proposal_v1')
    expect(args).toMatchObject({ p_company: target.companyId, p_customer: target.customerId, p_point: target.pointId })
    if (args.p_digest) {
      saves++
      facts.previous = { selection: args.p_choice, fingerprint: args.p_expected, digest: args.p_digest }
    }
    return { data: facts }
  })
  const build = io[kind]
  build.mockImplementation(async () => {
    facts.reserved = { messageId: message }
    io.read.mockResolvedValue({ id: message, company_id: target.companyId, direction: 'outbound', message_standard: 'edifact',
      message_family: 'PRODAT', message_code: 'Z09', transaction_reference: code + '-TEST', status: 'draft', environment: 'test',
      created_at: now, validation_report: {}, parsed_payload: {} })
    return { status: 'draft', message: { id: message } }
  })
  await offlineAdmin(async url => {
    if (url.pathname === request) return tasks()
    if (url.pathname === '/admin/messages/' + id(10)) {
      io.read.mockResolvedValueOnce({ id: id(10), company_id: target.companyId, direction: 'inbound',
        message_family: 'PRODAT', message_code: 'Z04', status: 'received', created_at: now })
      const Page = (await import('@/app/admin/messages/[id]/page')).default
      return render(await Page({ params: Promise.resolve({id: id(10)}) }))
    }
    if (url.pathname === customer) return clientPage({ target }, script)
    if (url.pathname === detail) return messagePage()
    throw Error('unexpected_path')
  }, async page => {
    const actions: string[] = []
    await page.exposeFunction('proposal', async (t: Target, state: State, entries: [string,string][]) => {
      const form = new FormData()
      for (const [k,v] of entries) form.append(k,v)
      actions.push(String(form.get('action')))
      return reviewProductionProposal(t,state,form)
    })
    await page.goto(origin + request)
    const row = page.getByRole('row').filter({ hasText: 'Kontrollera mottagningsplikten' })
    expect(await row.count()).toBe(1)
    await row.getByText('Hantera uppgift').click()
    expect(await row.getByRole('link',{ name: 'Öppna meddelandet' }).getAttribute('href')).toBe('/admin/messages/' + id(10))
    await row.getByRole('link', { name: 'Öppna meddelandet' }).click()
    await page.getByText('Filen är inte kvitterad.').waitFor()
    expect(io.read).toHaveBeenCalledWith(id(10), { companyId: target.companyId })
    await page.goBack()
    await row.getByRole('link', { name: 'Öppna kundkort' }).click()
    const open = page.getByRole('button', { name: 'Visa underlag och sparat förslag' })
    await open.click()
    await page.locator('[name=kind]').selectOption(event)
    if (kind === 'signed') await page.locator('[name=origin]').selectOption('obligation')
    await page.getByRole('button', { name: 'Beräkna förslag' }).click()
    const label = kind === 'signed' ? 'Ändrade uppgifter om produktionen' : 'Byte av balansansvarig'
    await page.getByText(label + ' · 2027-03-01', { exact: true }).waitFor()
    expect(await page.getByText(code + ' · 2027-03-01').count()).toBe(0)
    const save = page.getByRole('button', { name: 'Spara granskat förslag' })
    await save.click()
    expect(saves).toBe(0)
    await page.getByRole('checkbox').check()
    await save.dblclick()
    const draft = page.getByRole('button', { name: 'Skapa utkast' })
    await draft.waitFor()
    expect(saves).toBe(1)
    facts.fingerprint = 'c'.repeat(64)
    await draft.click()
    await page.getByText('Underlaget har ändrats. Gör om förslaget.').waitFor()
    expect(build).not.toHaveBeenCalled()
    facts.fingerprint = 'a'.repeat(64)
    await page.getByRole('button', {name:'Läs om underlaget'}).click()
    await draft.dblclick()
    await page.getByText('Utkastet är skapat. Inget har skickats. Öppna det och granska.').waitFor()
    expect(actions.filter(a=>a==='draft')).toHaveLength(2)
    await page.getByRole('link', { name:'Öppna meddelandet' }).click()
    await page.getByRole('heading', { name:'PRODAT Z09' }).waitFor()
    expect(await page.locator('body').innerText()).toContain('Transaktion: ' + code + '-TEST')
    expect(await page.getByRole('button', {name:'Skick blockerat'}).isDisabled()).toBe(true)
    await page.goBack()
    await open.click()
    await page.getByText('Händelsen har redan ett påbörjat meddelande. Öppna det.').waitFor()
    expect(await draft.count()).toBe(0)
    expect(await page.getByRole('link', {name:'Öppna meddelandet'}).getAttribute('href')).toBe(detail)
    expect(build).toHaveBeenCalledExactlyOnceWith({ companyId: target.companyId, eventId: event,
      actorUserId: operator.userId, draftFor: { sourceDigest, brpEdielId: '12345', at: start } })
    expect(io[kind === 'signed' ? 'brp' : 'signed']).not.toHaveBeenCalled()
    expect(io.send).not.toHaveBeenCalled()
  })
}, 90000)
