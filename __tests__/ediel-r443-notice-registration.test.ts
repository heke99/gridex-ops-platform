import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  access: vi.fn(), write: vi.fn(), customer: vi.fn(), client: vi.fn(),
  from: vi.fn(), select: vi.fn(), eq: vi.fn(), in: vi.fn(), order: vi.fn(), limit: vi.fn(),
  rpc: vi.fn(), send: vi.fn(), action: vi.fn(), task: vi.fn(), writable: vi.fn(), audit: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageKeyAccess: io.access, requireAdminActionAccess: io.action }))
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentAdminAction: io.write }))
vi.mock('@/lib/admin/accessModel', () => ({ canOpenCustomerDetail: io.customer }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: io.client }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: () => ({ insert: io.audit }) } }))
vi.mock('@/lib/customer-notifications/assignedSupplyInformation', () => ({
  ASSIGNED_SUPPLY_INFO_TASK_TYPE: 'assigned_supply_quarterly_info', sendAssignedSupplyQuarterlyInformation: io.send,
}))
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
const access = { companyId, permissions: [], isPlatformAdmin: false }
async function page() {
  return renderToStaticMarkup(await LagkravPage({ searchParams: Promise.resolve({}) }))
}
function notice() {
  // 00.05 söndag. Det verkliga beslutet kan t.ex. ha fattats 23.50 lördag.
  // Varken faktisk beslutstid eller verifierad leverans finns i denna uppgift.
  const registeredAt = '2027-01-03T00:05:00+01:00'
  const plan = planGridTerminationNotice(registeredAt)!
  return {
    id: 'notice-1', task_type: 'grid_termination_notice', status: 'open', priority: 'high',
    title: 'Anmäl uppsägningen till nätföretaget i dag', customer_id: 'customer-1',
    due_at: plan.dueAt, metadata: { ...plan, registeredAt, anchor: 'UPPSAGNING_REGISTRERAD',
      anchorAt: registeredAt, createdBy: 'termination_grid_notice', sourceEvent: 'terminated',
      customerId: 'customer-1', contractId: 'contract-1' },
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
  const chain = { select: io.select, eq: io.eq, in: io.in, order: io.order, limit: io.limit, maybeSingle: io.task }
  for (const stub of [io.from, io.select, io.eq, io.in, io.order]) stub.mockReturnValue(chain)
  io.limit.mockResolvedValue({ data: [notice()], error: null })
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
  expect(io.in).toHaveBeenCalledWith('task_type', expect.arrayContaining(['grid_termination_notice']))
  expect(io.write).toHaveBeenCalledWith(['masterdata.write'])
  expect(html).not.toContain(notice().title)
  expect(html).not.toContain('<form')
  expect(html).not.toContain('/admin/customers/')
})

it('visar manuella kvittofält med skrivrätt och prövar kundkort separat', async () => {
  io.write.mockResolvedValue(true)
  const html = await page()
  for (const field of ['task_id', 'notified_at', 'channel', 'receipt_reference']) {
    expect(html).toContain('name="' + field + '"')
  }
  expect(html).not.toContain('/admin/customers/')
  io.write.mockResolvedValue(false)
  io.customer.mockReturnValue(true)
  const read = await page()
  expect(read).toContain('/admin/customers/customer-1')
  expect(read).not.toContain('name="notified_at"')
  expect(io.rpc).not.toHaveBeenCalled()
  expect(io.send).not.toHaveBeenCalled()
})

it('skiljer faktisk uppsägning från intern bevakning efter svensk midnatt', async () => {
  const row = notice()
  expect(row.due_at).toBe('2027-01-03T22:59:59.999Z')
  const html = await page()
  expect(html).toContain('Registrerad i systemet ' + formatAdminDateTime(row.metadata.registeredAt))
  expect(html).toContain('Intern frist ' + formatAdminDateTime(row.due_at))
  expect(html).toContain('samma dag som leverantören säger upp avtalet')
  expect(html).toContain('Eskalera genast')
  expect(html).toContain('leveransbevis')
  expect(html).not.toContain('e-post till nätföretaget')
})

it('visar osäker tid, prioritet och möjliga tidsval, utan att förväxla prioritet med en överträdelse', async () => {
  io.write.mockResolvedValue(true)
  io.limit.mockResolvedValueOnce({ data: [{ ...notice(), metadata: null, due_at: null, priority: 'urgent' }] })
  const html = await page()
  expect(html).toContain('brådskande')
  expect(html).toContain('Intern frist uppgift saknas')
  expect(html).not.toContain('fristen har passerat')
  expect(html).toContain('name="offset"')
  expect(html).toContain('value="60"')
  expect(html).toContain('value="120"')
})

it('presenterar inte tomma köer som resultat av ett läsfel', async () => {
  io.limit.mockResolvedValueOnce({ data: null, error: { message: 'private' } })
  const html = await page()
  expect(html).toContain('role="alert"')
  expect(html).not.toMatch(/Inga öppna|Ingen kvartalsinformation|private/)
})

function receipt(offset = '') {
  const data = new FormData()
  for (const [key, value] of Object.entries({
    task_id: taskId, channel: 'prov', receipt_reference: 'ref', notified_at: '2027-10-31T02:30', offset,
  })) data.set(key, value)
  return registerGridTerminationNoticeReceiptAction(data)
}

it.each([
  ['120', '00:30', true, 'notice-within'],
  ['60', '01:30', false, 'notice-after'],
] as const)('sparar korrekt UTC för offset %s och återger bara den interna jämförelsen', async (offset, time, onTime, code) => {
  io.rpc.mockResolvedValue({ data: { taskId, contractId: 'contract', onTime }, error: null })
  await expect(receipt(offset)).rejects.toThrow('status=ok&message=' + code)
  expect(io.eq).toHaveBeenCalledWith('company_id', companyId)
  expect(io.rpc).toHaveBeenCalledWith('gridex_complete_termination_grid_notice_v1', expect.objectContaining({
    p_company_id: companyId, p_task_id: taskId, p_actor_user_id: 'operator', p_notified_at: '2027-10-31T' + time + ':00.000Z',
  }))
  const html = renderToStaticMarkup(await LagkravPage({ searchParams: Promise.resolve({ status: 'ok', message: code }) }))
  expect(html).toContain(onTime ? 'inom den interna fristen' : 'efter den interna fristen')
  expect(io.send).not.toHaveBeenCalled()
})

it('nekar fel bolagsbehörighet och ospecificerad dubbel timme före skrivning', async () => {
  io.writable.mockResolvedValueOnce(false)
  await expect(receipt('60')).rejects.toThrow('kan inte ändras i det här bolaget')
  await expect(receipt()).rejects.toThrow('Välj sommartid eller vintertid')
  expect(io.rpc).not.toHaveBeenCalled()
  expect(io.audit).not.toHaveBeenCalled()
})

it('återger inte gamla påståenden om rätt tid från en länk', async () => {
  const message = 'Anmälan är registrerad i tid.'
  const html = renderToStaticMarkup(await LagkravPage({ searchParams: Promise.resolve({ status: 'ok', message }) }))
  expect(html).not.toContain(message)
})

it.each([
  ['yes', 'quarterly-next', 'nästa kvartal är schemalagt'],
  ['no', 'quarterly-end', 'Ingen ny påminnelse schemalades'],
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
