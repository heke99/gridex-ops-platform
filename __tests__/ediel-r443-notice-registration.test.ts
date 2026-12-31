import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  access: vi.fn(), write: vi.fn(), customer: vi.fn(), client: vi.fn(),
  from: vi.fn(), select: vi.fn(), eq: vi.fn(), in: vi.fn(), order: vi.fn(), limit: vi.fn(),
  rpc: vi.fn(), send: vi.fn(), action: vi.fn(), task: vi.fn(), writable: vi.fn(), audit: vi.fn(),
  channelTable: vi.fn(), channelOwners: vi.fn(), channels: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageKeyAccess: io.access, requireAdminActionAccess: io.action }))
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentAdminAction: io.write }))
vi.mock('@/lib/admin/accessModel', () => ({ canOpenCustomerDetail: io.customer }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: io.client }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: (table: string) => {
  if (table === 'audit_logs') return { insert: io.audit }
  // Godkända kanaler per nätägare (T26, ägarbeslut 2026-12-21).
  io.channelTable(table)
  const chain = {
    select: () => chain,
    in: (column: string, ids: string[]) => { io.channelOwners(column, ids); return chain },
    is: () => chain, order: () => chain, limit: io.channels,
  }
  return chain
} } }))
vi.mock('@/lib/customer-notifications/assignedSupplyInformation', () => ({
  ASSIGNED_SUPPLY_INFO_TASK_TYPE: 'assigned_supply_quarterly_info', sendAssignedSupplyQuarterlyInformation: io.send,
}))
// Rutan om fakturaavgift och fakturans hänvisningar har egna prov (r4456-fakturaavgift-och-hanvisningar).
vi.mock('@/app/admin/operations/lagkrav/invoiceLawPanel', () => ({ invoiceLawPanel: async () => null }))
vi.mock('@/app/admin/operations/lagkrav/companySignerPanel', () => ({ companySignerPanel: async () => null }))
vi.mock('@/app/admin/operations/lagkrav/confirmationPanel', () => ({ confirmationPanel: async () => null }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminTenantReadScope: (scope: unknown) => scope }))
vi.mock('@/lib/operations/db', () => ({ canWriteOperationTaskCompany: io.writable }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(decodeURIComponent(url)) } }))
import { registerGridTerminationNoticeReceiptAction, sendAssignedSupplyQuarterlyInformationAction } from '@/app/admin/operations/lagkrav/actions'
import LagkravPage from '@/app/admin/operations/lagkrav/page'
import { planGridTerminationNotice } from '@/lib/customer-contracts/terminationGridNotice'
import { formatAdminDateTime } from '@/lib/ui/format'

const companyId = '20000000-0000-4000-8000-000000000001'
const taskId = 'fc9457ca-c105-4bfc-a643-ae2d79c52566'
const access = { companyId, userId: 'operator', permissions: [], isPlatformAdmin: false }
// SV.07, NY.47: annan uppsägning anmäls skriftligt på en kontaktväg som är godkänd för nätföretaget.
const approvedForOwner = { id: '6f1d1c55-6a3b-4f0e-9a51-1b0c7d1e2f30', grid_owner_id: 'owner-1', channel_type: 'email',
  address: 'anmalan@natagare.example.test', evidence_reference: 'Avtal 17', approved_by: 'admin', approved_at: '2026-12-20T10:00:00Z',
  revoked_by: null, revoked_at: null }
const approvedForOther = { ...approvedForOwner, id: '7a2e2d66-7b4c-4f1f-8b62-2c1d8e2f3a41', grid_owner_id: 'owner-2', address: 'annan@natagare.example.test' }
async function page() {
  return renderToStaticMarkup(await LagkravPage({ searchParams: Promise.resolve({}) }))
}
function notice() {
  // R10: leverantören sade upp uttagsavtalet 23.50 lördag; registreringen skedde 00.10 söndag.
  // Fristen följer uppsägningsdagen. Ingen verifierad mottagningsväg finns i uppgiften.
  const terminatedAt = '2027-01-02T23:50:00+01:00'
  const registeredAt = '2027-01-03T00:10:00+01:00'
  const plan = planGridTerminationNotice(terminatedAt)!
  return {
    id: 'notice-1', task_type: 'grid_termination_notice', status: 'open', priority: 'urgent',
    title: 'Anmäl uppsägningen skriftligt till nätföretaget i dag', customer_id: 'customer-1',
    due_at: plan.dueAt, metadata: { ...plan, terminatedAt, registeredAt, anchor: 'UPPSAGNING_GJORD',
      anchorAt: terminatedAt, createdBy: 'supplier_termination_withdrawal', sourceEvent: 'supplier_termination_withdrawal',
      customerId: 'customer-1', contractId: 'contract-1', meteringPointId: 'point-1', meteringPointReference: '735999999999990001',
      gridOwnerId: 'owner-1', gridOwnerEdielId: '10001', gridOwnerName: 'Syntetisk nätägare',
      termination_kind: 'other', channelStatus: 'unverified', escalatedAt: registeredAt, escalationReasons: ['channel_unverified'], externalCode: null },
  }
}
beforeEach(() => {
  vi.resetAllMocks()
  io.action.mockResolvedValue({ companyId, userId: 'operator' })
  io.task.mockResolvedValue({ data: { company_id: companyId, id: taskId }, error: null })
  io.writable.mockResolvedValue(true)
  io.audit.mockResolvedValue({ error: null })
  io.access.mockResolvedValue(access)
  io.write.mockResolvedValue(false)
  io.customer.mockReturnValue(false)
  io.client.mockResolvedValue({ from: io.from })
  const chain = { select: io.select, eq: io.eq, in: io.in, order: io.order, range: io.limit, maybeSingle: io.task }
  for (const stub of [io.from, io.select, io.eq, io.in, io.order]) stub.mockReturnValue(chain)
  // Uppgifterna läses en typ i taget. Bara den första typen har en uppgift.
  io.limit.mockImplementation(async () => ({ data: [notice()], error: null }))
  io.eq.mockImplementation((column: string, value: string) => {
    const rows = column !== 'task_type' || value === notice().task_type
    return rows ? chain : { ...chain, in: () => ({ order: () => ({ order: () => ({ range: async () => ({ data: [], error: null }) }) }) }) }
  })
  io.channels.mockResolvedValue({ data: [], error: null })
})

it('nekar före läsning och läser inget när bolag saknas', async () => {
  io.access.mockRejectedValueOnce(Error('Forbidden'))
  await expect(page()).rejects.toThrow('Forbidden')
  expect(io.access).toHaveBeenCalledWith('operations.tasks')
  io.access.mockResolvedValueOnce({ ...access, companyId: null })
  expect(await page()).toContain('Välj ett bolag')
  expect(io.client).not.toHaveBeenCalled()
})

it('läser bara aktiva uppgifter i valt bolag utan rätt att registrera eller öppna kund', async () => {
  const html = await page()
  expect(io.from).toHaveBeenCalledWith('customer_operation_tasks')
  expect(io.eq).toHaveBeenCalledWith('company_id', companyId)
  expect(io.in).toHaveBeenCalledWith('status', ['open', 'in_progress', 'blocked'])
  expect(io.eq).toHaveBeenCalledWith('task_type', 'grid_termination_notice')
  expect(io.write).toHaveBeenCalledWith(['masterdata.write'])
  expect(html).not.toContain(notice().title)
  expect(html).not.toContain('<form')
  expect(html).not.toContain('/admin/customers/')
})

it('visar manuella kvittofält med skrivrätt och prövar kundkort separat', async () => {
  io.write.mockResolvedValue(true)
  io.channels.mockResolvedValue({ data: [approvedForOwner], error: null })
  const html = await page()
  for (const field of ['task_id', 'notified_at', 'channel_id', 'content', 'receipt_reference']) {
    expect(html).toContain('name="' + field + '"')
  }
  expect(html).not.toContain('/admin/customers/')
  io.write.mockResolvedValue(false)
  io.customer.mockReturnValue(true)
  const read = await page()
  expect(read).toContain('/admin/customers/customer-1')
  expect(read).not.toContain('name="notified_at"')
  // Sidan läser bara vem som är ansvarig; den skriver ingenting.
  expect(new Set(io.rpc.mock.calls.map(([name]) => name))).toEqual(new Set(['gridex_termination_notice_people_v1']))
  expect(io.send).not.toHaveBeenCalled()
})

it('R10/R20 visar slag, uppsägningstid, registreringstid, nätföretag och att kontaktväg saknas', async () => {
  const row = notice()
  expect(row.due_at).toBe('2027-01-02T22:59:59.999Z')
  const html = await page()
  expect(html).toContain('Uppsägning gjord</dt><dd>' + formatAdminDateTime(row.metadata.terminatedAt))
  expect(html).toContain('Registrerad i systemet</dt><dd>' + formatAdminDateTime(row.metadata.registeredAt))
  expect(html).toContain('Frist</dt><dd>' + formatAdminDateTime(row.due_at))
  expect(html).toContain('Syntetisk nätägare · Ediel-ID 10001')
  expect(html).toContain('735999999999990001')
  expect(html).toContain('Slag av uppsägning</dt><dd>Annan uppsägning')
  expect(html).toContain('Ingen kontaktväg är godkänd för nätföretaget')
  expect(html).toContain('brådskande')
  expect(html).toContain('samma dag som leverantören säger upp avtalet')
  expect(html).toContain('inte från registreringen')
  expect(html).toContain('Vänta inte till nästa dag')
  // SV.07: bara en hävning leder till sidan för Z08H.
  expect(html).not.toContain('/admin/ediel/supply-rescission-sources')
  io.limit.mockResolvedValueOnce({ data: [{ ...row, metadata: { ...row.metadata, termination_kind: 'rescission' } }] })
  const rescission = await page()
  expect(rescission).toContain('/admin/ediel/supply-rescission-sources')
  expect(rescission).toContain('Anmälan om hävning</dt><dd>Inte sänd')
})

it('visar möjliga tidsval och mottagarfält, och erbjuder inget kvitto för en äldre uppgift utan uppsägningstid', async () => {
  io.write.mockResolvedValue(true)
  io.channels.mockResolvedValue({ data: [approvedForOwner], error: null })
  const html = await page()
  expect(html).toContain('name="recipient_ediel_id"')
  expect(html).toContain('name="offset"')
  expect(html).toContain('value="60"')
  expect(html).toContain('value="120"')
  io.limit.mockResolvedValueOnce({ data: [{ ...notice(), metadata: null, due_at: null, priority: 'high' }] })
  const legacy = await page()
  expect(legacy).toContain('Uppsägningstid saknas')
  expect(legacy).toContain('Frist</dt><dd>uppgift saknas')
  expect(legacy).toContain('Nätföretag saknas · Ediel-ID saknas')
  expect(legacy).not.toContain('<form')
  expect(legacy).not.toContain('fristen har passerat')
})

it('presenterar inte tomma köer som resultat av ett läsfel', async () => {
  io.limit.mockResolvedValueOnce({ data: null, error: { message: 'private' } })
  const html = await page()
  expect(html).toContain('role="alert"')
  expect(html).not.toMatch(/Inga öppna|Ingen kvartalsinformation|private/)
})

function receipt(offset = '', channel = approvedForOwner.id) {
  const data = new FormData()
  for (const [key, value] of Object.entries({
    task_id: taskId, channel_id: channel, content: 'Syntetisk anmälan', receipt_reference: 'ref', recipient_ediel_id: '10001', notified_at: '2027-10-31T02:30', offset,
  })) data.set(key, value)
  return registerGridTerminationNoticeReceiptAction(data)
}

it.each([
  ['120', '00:30', true, 'notice-within'],
  ['60', '01:30', false, 'notice-after'],
] as const)('sparar korrekt UTC och mottagare för offset %s och återger jämförelsen mot uppsägningsdagen', async (offset, time, onTime, code) => {
  io.rpc.mockResolvedValue({ data: { taskId, contractId: 'contract', onTime }, error: null })
  await expect(receipt(offset)).rejects.toThrow('status=ok&message=' + code)
  expect(io.eq).toHaveBeenCalledWith('company_id', companyId)
  expect(io.rpc).toHaveBeenCalledWith('gridex_complete_termination_grid_notice_v3', expect.objectContaining({
    p_content: 'Syntetisk anmälan', p_channel_id: approvedForOwner.id, p_company_id: companyId, p_task_id: taskId, p_actor_user_id: 'operator', p_notified_at: '2027-10-31T' + time + ':00.000Z',
    p_recipient_ediel_id: '10001',
  }))
  expect(io.audit).toHaveBeenCalledWith(expect.objectContaining({ metadata: expect.objectContaining({ recipientEdielId: '10001' }) }))
  const html = renderToStaticMarkup(await LagkravPage({ searchParams: Promise.resolve({ status: 'ok', message: code }) }))
  expect(html).toContain(onTime ? 'samma svenska kalenderdag som uppsägningen' : 'markerad som sen')
  expect(io.send).not.toHaveBeenCalled()
})

it('nekar fel bolagsbehörighet och ospecificerad dubbel timme före skrivning', async () => {
  io.writable.mockResolvedValueOnce(false)
  await expect(receipt('60')).rejects.toThrow('kan inte ändras i det här bolaget')
  await expect(receipt()).rejects.toThrow('Välj sommartid eller vintertid')
  expect(io.rpc).not.toHaveBeenCalled()
  expect(io.audit).not.toHaveBeenCalled()
})

it.each([
  ['termination_notice_wrong_recipient', 'Mottagaren är inte uppgiftens systemansvariga'],
  ['termination_notice_internal_queue', 'Ett internt köbesked är inget leveransbevis'],
  ['termination_notice_recipient_unknown', 'Systemansvarig saknar Ediel-ID'],
  ['termination_notice_before_termination', 'Anmälningstiden ligger före uppsägningstiden'],
  ['termination_notice_channel_not_approved', 'Kontaktvägen är inte godkänd för nätföretaget vid anmälningstiden'],
  ['termination_notice_rescission_requires_z08h', 'Uppsägningen är en hävning'],
  ['termination_notice_kind_missing', 'Uppsägningen saknar uppgift om den är en hävning'],
] as const)('R10/R20 visar databasens avslag %s och loggar inget kvitto', async (code, text) => {
  io.rpc.mockResolvedValue({ data: null, error: { message: code } })
  const redirected = await receipt('60').then(() => '', (error: Error) => error.message)
  expect(redirected).toContain('status=error&message=' + text)
  expect(io.audit).not.toHaveBeenCalled()
  const message = redirected.split('message=')[1]
  const html = renderToStaticMarkup(await LagkravPage({ searchParams: Promise.resolve({ status: 'error', message }) }))
  expect(html).toContain(text)
})

it('kräver mottagare före skrivning', async () => {
  const data = new FormData()
  for (const [key, value] of Object.entries({ task_id: taskId, channel: 'prov', receipt_reference: 'ref', notified_at: '2027-01-02T23:59' })) data.set(key, value)
  await expect(registerGridTerminationNoticeReceiptAction(data)).rejects.toThrow('Ange mottagare, kontaktväg, kvittoreferens och vad anmälan innehöll.')
  expect(io.rpc).not.toHaveBeenCalled()
})

it('återger inte gamla påståenden om rätt tid från en länk', async () => {
  const message = 'Anmälan är registrerad i tid.'
  const html = renderToStaticMarkup(await LagkravPage({ searchParams: Promise.resolve({ status: 'ok', message }) }))
  expect(html).not.toContain(message)
})

it.each([
  ['yes', 'quarterly-next', 'nästa kvartal schemaläggs'],
  ['no', 'quarterly-end', 'Ingen ny påminnelse schemaläggs'],
])('behåller separat återkoppling för kvartalsinformation (%s)', async (answer, code, result) => {
  io.task.mockResolvedValueOnce({ data: { id: taskId, company_id: companyId, customer_id: 'customer' }, error: null })
  io.send.mockResolvedValueOnce({ nextTaskId: answer === 'yes' ? 'next' : null, onTime: true })
  const data = new FormData()
  data.set('task_id', taskId)
  data.set('still_assigned', answer)
  await expect(sendAssignedSupplyQuarterlyInformationAction(data)).rejects.toThrow('status=ok&message=' + code)
  expect(io.send).toHaveBeenCalledWith(expect.objectContaining({ companyId, stillAssigned: answer === 'yes' }))
  expect(io.rpc).not.toHaveBeenCalled()
  const html = renderToStaticMarkup(await LagkravPage({ searchParams: Promise.resolve({ status: 'ok', message: code }) }))
  expect(html).toContain(result)
})

it('visar inte godtyckliga feltexter från länkar', async () => {
  const params = { status: 'error', message: 'Godkänd nätanmälan' }
  const html = renderToStaticMarkup(await LagkravPage({ searchParams: Promise.resolve(params) }))
  expect(html).not.toContain(params.message)
})

it('visar att kvittot redan registrerats när loggningen sedan misslyckas', async () => {
  io.rpc.mockResolvedValue({ data: { taskId, onTime: true }, error: null })
  io.audit.mockResolvedValueOnce({ error: Error('internal') })
  await expect(receipt('60')).rejects.toThrow('Kvittot har registrerats men loggningen kunde inte bekräftas')
  expect(io.rpc).toHaveBeenCalledTimes(1)
})

it('uppmanar inte till nytt utskick efter fel vid loggning av kvartalsinformation', async () => {
  io.task.mockResolvedValueOnce({ data: { id: taskId, company_id: companyId, customer_id: 'customer' }, error: null })
  io.send.mockResolvedValueOnce({ nextTaskId: null, onTime: true })
  io.audit.mockRejectedValueOnce(Error('internal'))
  const data = new FormData()
  data.set('task_id', taskId)
  data.set('still_assigned', 'no')
  await expect(sendAssignedSupplyQuarterlyInformationAction(data)).rejects.toThrow('Informationen är köad men loggningen kunde inte bekräftas')
  expect(io.send).toHaveBeenCalledTimes(1)
})

it('erbjuder bara kontaktvägar som godkänts för uppgiftens nätföretag, utan Ediel och utan fritext', async () => {
  io.write.mockResolvedValue(true)
  io.channels.mockResolvedValue({ data: [approvedForOwner, approvedForOther], error: null })
  const html = await page()
  expect(io.channelTable).toHaveBeenCalledWith('grid_owner_termination_notice_channels')
  expect(io.channelOwners).toHaveBeenCalledWith('grid_owner_id', ['owner-1'])
  expect(html).toMatch(/<select[^>]*name="channel_id"/)
  expect(html).not.toMatch(/<input[^>]*name="channel_id"/)
  // SV.07, NY.47: anmälan är skriftlig, så Ediel är ingen kontaktväg för annan uppsägning.
  expect(html).not.toContain('value="ediel"')
  expect(html).toContain(`value="${approvedForOwner.id}"`)
  expect(html).toContain('E-post: anmalan@natagare.example.test')
  expect(html).not.toContain(approvedForOther.id)
})

it('visar inget kvittoformulär när kontaktvägarna inte kan läsas och läser inga utan skrivrätt', async () => {
  io.write.mockResolvedValue(true)
  io.channels.mockResolvedValue({ data: null, error: { message: 'private' } })
  const html = await page()
  expect(html).toContain('Godkända kontaktvägar kunde inte läsas')
  expect(html).not.toContain('private')
  expect(html).not.toContain('name="channel_id"')
  io.write.mockResolvedValue(false)
  io.channelTable.mockClear()
  await page()
  expect(io.channelTable).not.toHaveBeenCalled()
})

it.each(['ediel', 'E-post', 'anmalan@natagare.example.test', 'prov'])('avvisar fri kanaltext %s före skrivning', async (channel) => {
  await expect(receipt('60', channel)).rejects.toThrow('Välj en godkänd kontaktväg för nätföretaget.')
  expect(io.rpc).not.toHaveBeenCalled()
  expect(io.audit).not.toHaveBeenCalled()
})

it('skickar vald godkänd kanal som id och låter databasen pröva godkännandet', async () => {
  io.rpc.mockResolvedValue({ data: { taskId, contractId: 'contract', onTime: true }, error: null })
  await expect(receipt('120', approvedForOwner.id)).rejects.toThrow('status=ok&message=notice-within')
  expect(io.rpc).toHaveBeenCalledWith('gridex_complete_termination_grid_notice_v3', expect.objectContaining({ p_channel_id: approvedForOwner.id }))
  expect(io.audit).toHaveBeenCalledWith(expect.objectContaining({ metadata: expect.objectContaining({ channelId: approvedForOwner.id }) }))
})
