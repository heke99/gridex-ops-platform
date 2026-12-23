// r443: beslutet om en rättad mätuppgift, från formulär till databasanrop
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const TASK = '84000000-0000-4000-8000-000000000001', OWN = '84000000-0000-4000-8000-00000000000a', USER = '84000000-0000-4000-8000-000000000002'
const io = vi.hoisted(() => ({ permitted: [] as string[], companies: [] as string[], scope: null as string | null, tasks: [] as Record<string, unknown>[], rpc: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { url }) } }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: async (keys: string[]) => { if (!keys.every((key) => io.permitted.includes(key))) throw new Error('denied'); return { userId: USER } },
  requireCompanyScopedActionAccess: async (company: string, keys: string[]) => { if (!io.companies.includes(company) || !keys.every((key) => io.permitted.includes(key))) throw new Error('company denied') },
}))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminTenantReadScope: async () => ({ companyId: io.scope }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ from: () => {
  const filters: [string, unknown][] = []
  const query = { select: () => query, eq: (column: string, value: unknown) => { filters.push([column, value]); return query },
    maybeSingle: async () => ({ data: io.tasks.find((task) => filters.every(([column, value]) => task[column] === value)) ?? null, error: null }) }
  return query
} }) }))

import { decideUnderlayCorrectionAction } from '@/app/admin/operations/tasks/correctionActions'
import UnderlayCorrectionDecision from '@/app/admin/operations/tasks/UnderlayCorrectionDecision'
import { needsUnderlayCorrectionDecision } from '@/lib/billing/underlayCorrectionTask'

const submit = async (values: Record<string, string>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries({ task_id: TASK, decision: 'invoice_stands', reason: 'Kunden är informerad', ...values })) data.set(key, value)
  try { await decideUnderlayCorrectionAction(data) } catch (error) {
    const url = (error as { url?: string }).url
    if (!url) throw error
    return new URL(url, 'https://x').searchParams.get('decision')
  }
  throw new Error('no redirect')
}
beforeEach(() => {
  io.permitted = ['billing_underlay.write']; io.companies = [OWN]; io.scope = OWN
  io.tasks = [{ id: TASK, company_id: OWN, task_type: 'billing_underlay_correction_review' }]
  io.rpc.mockReset().mockResolvedValue({ data: {}, error: null })
})

it('skickar uppgiftens bolag, den inloggade personen och beslutet, aldrig bolag eller person ur formuläret', async () => {
  expect(await submit({ company_id: 'annat', actor: 'annan', credit_reference: 'K-1' })).toBe('invoice_stands')
  expect(await submit({ decision: 'credited', credit_reference: ' K-1 ' })).toBe('credited')
  expect(io.rpc.mock.calls).toEqual([null, 'K-1'].map((reference, i) => ['gridex_decide_billing_underlay_correction_v1', { p_company_id: OWN, p_task_id: TASK, p_actor_user_id: USER,
    p_decision: ['invoice_stands', 'credited'][i], p_reason: 'Kunden är informerad', p_credit_reference: reference }]))
})
it('nekar utan behörighet, i ett annat bolag och för en annan uppgiftstyp, utan databasanrop', async () => {
  io.permitted = []
  await expect(submit({})).rejects.toThrow('denied')
  io.permitted = ['billing_underlay.write']; io.companies = []
  await expect(submit({})).rejects.toThrow('company denied')
  io.companies = [OWN]; io.scope = 'other'
  expect(await submit({})).toBe('billing_correction_task_not_found')
  io.scope = OWN; io.tasks[0].task_type = 'final_invoice_pending'
  expect(await submit({})).toBe('billing_correction_task_not_found')
  expect(await submit({ decision: 'delete' })).toBe('billing_correction_decision_invalid')
  expect(io.rpc).not.toHaveBeenCalled()
})
it('visar databasens kända avslag och döljer inte ett okänt fel', async () => {
  io.rpc.mockResolvedValue({ data: null, error: { message: 'billing_correction_invoice_not_issued' } })
  expect(await submit({})).toBe('billing_correction_invoice_not_issued')
  io.rpc.mockResolvedValue({ data: null, error: { message: 'constructor' } })
  await expect(submit({})).rejects.toEqual({ message: 'constructor' })
})
it('formuläret visas bara för en öppen uppgift om en faktura, och bara för den som får besluta', () => {
  const task = (metadata: Record<string, unknown>, status = 'open') => ({ id: TASK, task_type: 'billing_underlay_correction_review', status, metadata }) as never
  const html = (value: never, canDecide = true) => renderToStaticMarkup(UnderlayCorrectionDecision({ task: value, canDecide }))
  expect(html(task({ reason: 'invoiced' }))).toMatch(/Fakturan står fast.*Fakturan är krediterad/)
  expect(html(task({ reason: 'invoiced' }), false)).toMatch(/^<p.*behörighet/)
  for (const value of [task({ reason: 'partial' }), task({ reason: 'invoiced' }, 'done')]) expect(needsUnderlayCorrectionDecision(value)).toBe(false)
  // Ett verkligt beslut stänger uppgiften. Ett beslut inskrivet direkt i en öppen uppgift döljer inte frågan.
  expect(needsUnderlayCorrectionDecision(task({ reason: 'exported', decision: { kind: 'credited' } }))).toBe(true)
})
it('säger rätt nästa steg för en omfakturering', async () => {
  // Krediterad: den faktureras om från fakturan, inte av månadens körning.
  io.rpc.mockResolvedValue({ data: { rebill: true }, error: null })
  expect(await submit({ decision: 'credited', credit_reference: 'K-1' })).toBe('credited_rebill')
  expect(await submit({})).toBe('invoice_stands')
  io.rpc.mockResolvedValue({ data: null, error: { message: 'billing_correction_full_credit_required' } })
  expect(await submit({ decision: 'credited', credit_reference: 'K-1' })).toBe('billing_correction_full_credit_required')
  // Inte fakturerad: inget fakturabeslut, utan en länk till underlaget som ska räknas om.
  const task = (status: string) => ({ id: TASK, task_type: 'billing_underlay_correction_review', status, metadata: { reason: 'rebill_recalculate', billingUnderlayId: OWN } }) as never
  const html = (status: string) => renderToStaticMarkup(UnderlayCorrectionDecision({ task: task(status), canDecide: true }))
  expect(html('open')).toMatch(new RegExp(`^<a[^>]*href="/admin/billing/underlays/${OWN}"[^>]*>Öppna underlaget och räkna om det</a>$`))
  expect(html('done')).toBe('')
})
