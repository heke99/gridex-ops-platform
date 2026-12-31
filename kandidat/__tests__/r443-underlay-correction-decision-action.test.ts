// r4456: E37, SYS-30
// r443: beslutet om en rättad mätuppgift eller en avvisad exportrad, från formulär till databasanrop
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const TASK = '84000000-0000-4000-8000-000000000001', OWN = '84000000-0000-4000-8000-00000000000a', USER = '84000000-0000-4000-8000-000000000002'
const io = vi.hoisted(() => ({ permitted: [] as string[], companies: [] as string[], scope: null as string | null, tasks: [] as Record<string, unknown>[], exports: [] as Record<string, unknown>[], rpc: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { url }) } }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: async (keys: string[]) => { if (!keys.every((key) => io.permitted.includes(key))) throw new Error('denied'); return { userId: USER } },
  requireCompanyScopedActionAccess: async (company: string, keys: string[]) => { if (!io.companies.includes(company) || !keys.every((key) => io.permitted.includes(key))) throw new Error('company denied') },
}))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminTenantReadScope: async () => ({ companyId: io.scope }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ from: (table: string) => {
  const filters: [string, unknown][] = []
  const query = { select: () => query, eq: (column: string, value: unknown) => { filters.push([column, value]); return query },
    maybeSingle: async () => ({ data: (table === 'partner_exports' ? io.exports : io.tasks).find((task) => filters.every(([column, value]) => task[column] === value)) ?? null, error: null }) }
  return query
} }) }))

import CorrectedInvoiceHolds from '@/app/admin/billing/CorrectedInvoiceHolds'
import { decideUnderlayCorrectionAction, releaseCorrectedUnderlayAction } from '@/app/admin/operations/tasks/correctionActions'
import { settleRejectedPartnerExportAction } from '@/app/admin/partner-exports/actions'
import UnderlayCorrectionDecision from '@/app/admin/operations/tasks/UnderlayCorrectionDecision'
import { listCorrectedInvoiceHolds, readCorrectedUnderlayExits } from '@/lib/billing/correctedInvoiceHolds'
import { assertItemStillReady } from '@/lib/billing/invoiceApprovedDispatch'
import { needsUnderlayCorrectionDecision } from '@/lib/billing/underlayCorrectionTask'

const submit = async (values: Record<string, string>, action = decideUnderlayCorrectionAction) => {
  const data = new FormData()
  for (const [key, value] of Object.entries({ task_id: TASK, decision: 'invoice_stands', reason: 'Kunden är informerad', ...values })) data.set(key, value)
  try { await action(data) } catch (error) {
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
  io.rpc.mockResolvedValue({ data: null, error: { message: 'billing_correction_full_credit_required' } })
  expect(await submit({ decision: 'credited', credit_reference: 'KR-000001' })).toBe('billing_correction_full_credit_required')
  io.rpc.mockResolvedValue({ data: null, error: { message: 'constructor' } })
  await expect(submit({})).rejects.toEqual({ message: 'constructor' })
})
it('formuläret visas bara för en öppen uppgift om en faktura, och bara för den som får besluta', () => {
  const task = (metadata: Record<string, unknown>, status = 'open') => ({ id: TASK, task_type: 'billing_underlay_correction_review', status, metadata }) as never
  const html = (value: never, canDecide = true) => renderToStaticMarkup(UnderlayCorrectionDecision({ task: value, canDecide }))
  expect(html(task({ reason: 'invoiced' }))).toMatch(/Fakturan står fast.*Fakturan är krediterad/)
  expect(html(task({ reason: 'invoiced' }), false)).toMatch(/^<p.*behörighet/)
  expect(html(task({ reason: 'locked' }))).toMatch(/^<p.*Öppna perioden/)
  for (const value of [task({ reason: 'partial' }), task({ reason: 'invoiced' }, 'done')]) expect(needsUnderlayCorrectionDecision(value)).toBe(false)
  // Ett verkligt beslut stänger uppgiften. Ett beslut inskrivet direkt i en öppen uppgift döljer inte frågan.
  expect(needsUnderlayCorrectionDecision(task({ reason: 'exported', decision: { kind: 'credited' } }))).toBe(true)
})

const UNDERLAY = '84000000-0000-4000-8000-000000000003', FOREIGN = '84000000-0000-4000-8000-00000000000b'
const release = (values: Record<string, string> = {}) => submit({ action: 'void_draft', underlay_id: UNDERLAY, ...values }, releaseCorrectedUnderlayAction)
it('makulering och avbrott skickar uppgiftens bolag och underlag, den inloggade personen och intyget', async () => {
  io.rpc.mockResolvedValue({ data: { remainingHold: null }, error: null })
  expect(await release({ company_id: FOREIGN, billing_underlay_id: 'annat', actor: 'annan' })).toBe('void_draft')
  expect(await release({ action: 'cancel_export', partner_checked: 'yes' })).toBe('cancel_export')
  expect(await release({ action: 'release_price' })).toBe('release_price')
  expect(io.rpc.mock.calls).toEqual([['void_draft', false], ['cancel_export', true], ['release_price', false]].map(([action, checked]) => ['gridex_release_corrected_underlay_v1',
    { p_company_id: OWN, p_task_id: TASK, p_underlay_id: UNDERLAY, p_actor_user_id: USER, p_action: action, p_reason: 'Kunden är informerad', p_partner_checked: checked }]))
  io.rpc.mockResolvedValue({ data: { remainingHold: 'invoiced' }, error: null })
  expect(await release()).toBe('released_still_held')
  io.rpc.mockResolvedValue({ data: null, error: { message: 'corrected_draft_already_sent' } })
  expect(await release()).toBe('corrected_draft_already_sent')
})
it('makulering och avbrott nekas utan behörighet, i ett annat bolag, för en annan uppgift och utan underlag', async () => {
  io.permitted = []
  await expect(release()).rejects.toThrow('denied')
  io.permitted = ['billing_underlay.write']; io.companies = []
  await expect(release()).rejects.toThrow('company denied')
  io.companies = [OWN]
  expect(await release({ underlay_id: 'annat' })).toBe('corrected_release_invalid')
  expect(await release({ action: 'delete' })).toBe('corrected_release_invalid')
  io.scope = FOREIGN
  expect(await release()).toBe('billing_correction_task_not_found')
  expect(io.rpc).not.toHaveBeenCalled()
})
const EXPORT = '84000000-0000-4000-8000-000000000004'
const settle = (values: Record<string, string> = {}) => submit({ action: 'release', export_id: EXPORT, ...values }, settleRejectedPartnerExportAction)
it('beslutet om en avvisad rad skickar exportens bolag, den inloggade personen, motiveringen och intyget', async () => {
  io.permitted = ['partner_exports.write']; io.exports = [{ id: EXPORT, company_id: OWN }]
  expect(await settle({ company_id: FOREIGN, actor: 'annan' })).toBe('release')
  expect(await settle({ action: 'cancel', partner_checked: 'yes' })).toBe('cancel')
  expect(io.rpc.mock.calls).toEqual([['release', false], ['cancel', true]].map(([action, checked]) => ['gridex_settle_rejected_partner_export_v1',
    { p_company_id: OWN, p_export_id: EXPORT, p_actor_user_id: USER, p_action: action, p_reason: 'Kunden är informerad', p_partner_checked: checked }]))
  io.rpc.mockResolvedValue({ data: null, error: { message: 'rejected_export_confirmation_required' } })
  expect(await settle({ action: 'cancel' })).toBe('rejected_export_confirmation_required')
  io.rpc.mockResolvedValue({ data: null, error: { message: 'constructor' } })
  await expect(settle()).rejects.toEqual({ message: 'constructor' })
})
it('beslutet om en avvisad rad nekas utan behörighet, i ett annat bolag och för en okänd åtgärd, utan databasanrop', async () => {
  io.exports = [{ id: EXPORT, company_id: OWN }]
  // Behörigheten för rättade mätvärden räcker inte.
  await expect(settle()).rejects.toThrow('denied')
  io.permitted = ['partner_exports.write']; io.companies = []
  await expect(settle()).rejects.toThrow('company denied')
  io.companies = [OWN]
  expect(await settle({ action: 'send' })).toBe('rejected_export_invalid')
  expect(await settle({ export_id: 'annat' })).toBe('rejected_export_invalid')
  io.scope = FOREIGN
  expect(await settle()).toBe('rejected_export_not_found')
  expect(io.rpc).not.toHaveBeenCalled()
})
it('uppgiften visar det som går att göra: makulera ett utkast, eller avbryta exporten med intyg bara när den kan ha nått partnern', () => {
  const html = (exit: Record<string, number>, reason = 'invoiced', status = 'open', canDecide = true) => renderToStaticMarkup(UnderlayCorrectionDecision({ canDecide, exit: { drafts: 0, exports: 0, uncertainExports: 0, lockedPrices: 0, ...exit },
    task: { id: TASK, task_type: 'billing_underlay_correction_review', status, metadata: { reason, billingUnderlayId: UNDERLAY } } as never }))
  expect(html({ drafts: 1 })).toContain('Makulera utkastet')
  expect(html({ drafts: 1 })).not.toMatch(/står fast|krediterad|Avbryt exporten/)
  expect(html({ exports: 1, uncertainExports: 1 }, 'exported')).toMatch(/partner_checked.*Avbryt exporten.*Fakturan står fast/)
  expect(html({ exports: 1 }, 'exported')).not.toContain('partner_checked')
  expect(html({ drafts: 1 })).toContain(`name="underlay_id" value="${UNDERLAY}"`)
  // Låst utan faktura eller export: inget kan stå fast eller krediteras.
  expect(html({ lockedPrices: 1 }, 'locked')).toContain('Släpp priset')
  expect(html({ lockedPrices: 1 }, 'locked')).not.toMatch(/står fast|krediterad/)
  expect(html({ drafts: 1 }, 'partial')).toContain('Makulera utkastet')
  expect(html({ drafts: 1 }, 'invoiced', 'done')).toBe('')
  expect(html({ drafts: 1 }, 'invoiced', 'open', false)).toMatch(/^<p.*behörighet/)
})
it('utkast och stoppade exporter läses per bolag', async () => {
  const exit = { drafts: 1, exports: 0, uncertainExports: 0, lockedPrices: 0 }
  io.rpc.mockImplementation(async (_name: string, args: { p_company_id: string }) => ({ data: args.p_company_id === OWN ? { [UNDERLAY]: exit } : {}, error: null }))
  const task = (id: string, company_id: string) => ({ id, company_id, metadata: { billingUnderlayId: UNDERLAY } })
  expect([...await readCorrectedUnderlayExits([task('a', OWN), task('b', FOREIGN), { id: 'c', company_id: OWN, metadata: null }])]).toEqual([['a', exit]])
  expect(io.rpc.mock.calls.map(([, args]) => args)).toEqual([{ p_company_id: OWN, p_underlay_ids: [UNDERLAY] }, { p_company_id: FOREIGN, p_underlay_ids: [UNDERLAY] }])
  io.rpc.mockResolvedValue({ data: null, error: { message: 'x' } })
  await expect(readCorrectedUnderlayExits([task('a', OWN)])).rejects.toEqual({ message: 'x' })
  await expect(listCorrectedInvoiceHolds({ companyId: OWN, billingMonth: '2026-11', provider: 'file_export', environment: 'test', actorUserId: USER })).rejects.toEqual({ message: 'x' })
})
it('faktureringssidan visar antal, skäl och nästa steg för rättade fakturor', () => {
  const html = (holds: Parameters<typeof CorrectedInvoiceHolds>[0]['holds']) => renderToStaticMarkup(CorrectedInvoiceHolds({ holds }))
  const single = { invoiceExportItemId: TASK, groupInvoiceId: null, invoiceReference: null, customerId: null, customerNumber: '1001' }, group = { invoiceExportItemId: null, groupInvoiceId: UNDERLAY, invoiceReference: 'S-1', customerId: null, customerNumber: '1002' }
  expect(html([])).toBe('')
  expect(html(null)).toContain('kunde inte läsas')
  expect(html([single])).toMatch(/Rättade mätvärden \(1\).*Makulera utkastet.*Fakturautkast · kund 1001.*\/admin\/operations\/tasks/)
  expect(html([single])).not.toContain('amlingsfaktura')
  expect(html([group])).toMatch(/hålls hel.*Samlingsfaktura S-1 · kund 1002/)
  expect(html([group])).not.toContain('Makulera')
})
it('en rättad import stoppas med ett tydligt besked, men inte när fakturan får stå fast', async () => {
  io.rpc.mockResolvedValue({ data: null, error: null })
  const check = (underlay: Record<string, unknown>) => assertItemStillReady({ item: { company_id: OWN }, invoice: {}, pricingRun: {}, underlay: { id: UNDERLAY, ...underlay } } as never)
  for (const [status, billing_block_reason] of [['validated', 'billing_underlay_correction_review_required'], ['failed', 'billing_underlay_replaced'], ['failed', 'billing_underlay_awaiting_month']]) {
    await expect(check({ status, readiness_status: 'blocked', billing_block_reason })).rejects.toMatchObject({ code: 'billing_source_correction_required', message: expect.stringContaining('Mätvärdena har rättats') })
  }
  await expect(check({ status: 'validated', readiness_status: 'blocked' })).rejects.toThrow('inte längre klart')
  await expect(check({ status: 'validated', readiness_status: 'ready', billing_block_reason: 'billing_underlay_correction_review_required' })).rejects.toThrow('Prisberäkningen är inte låst')
})
