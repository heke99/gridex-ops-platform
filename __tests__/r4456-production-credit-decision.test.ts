// r4456: PB.07, PF.17
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const TASK = '84000000-0000-4000-8000-000000000001', OWN = '84000000-0000-4000-8000-00000000000a', USER = '84000000-0000-4000-8000-000000000002'
const io = vi.hoisted(() => ({ permitted: true, companies: [] as string[], scope: null as string | null, type: 'production_credit_review', rpc: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { url }) } }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: async () => { if (!io.permitted) throw new Error('denied'); return { userId: USER } },
  requireCompanyScopedActionAccess: async (company: string) => { if (!io.companies.includes(company)) throw new Error('company denied') },
}))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminTenantReadScope: async () => ({ companyId: io.scope }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ from: () => {
  const filters: Record<string, unknown> = {}
  const query = { select: () => query, eq: (column: string, value: unknown) => { filters[column] = value; return query },
    maybeSingle: async () => ({ error: null, data: filters.id === TASK && filters.task_type === io.type && [undefined, OWN].includes(filters.company_id as string) ? { company_id: OWN } : null }) }
  return query
} }) }))

import ProductionCreditDecision from '@/app/admin/operations/tasks/ProductionCreditDecision'
import { decideProductionCreditAction } from '@/app/admin/operations/tasks/productionCreditActions'
import { BILLING_EXPORT_AMOUNTS, buildBillingExportFile } from '@/lib/billing/exportCenter'
import { decideUnderlayCorrection, releaseCorrectedUnderlay } from '@/lib/billing/underlayCorrectionDecision'
import { isClosedInvoice, portalInvoiceStatusLabel } from '@/lib/customer-portal/format'
import { needsProductionCreditDecision, PRODUCTION_CREDIT_MESSAGES } from '@/lib/billing/productionCreditDecision'
import type { CustomerOperationTaskRow } from '@/lib/operations/types'

const submit = async (values: Record<string, string> = {}) => {
  const data = new FormData()
  for (const [key, value] of Object.entries({ task_id: TASK, decision: 'whole', reason: 'Kontrollerat hos partnern', ...values })) data.set(key, value)
  const error = await decideProductionCreditAction(data).catch(e => e as Error & { url?: string })
  if (!error?.url) throw error
  return new URL(error.url, 'https://x').searchParams.get('decision')
}
beforeEach(() => { io.permitted = true; io.companies = [OWN]; io.scope = OWN; io.type = 'production_credit_review'; io.rpc.mockReset().mockResolvedValue({ data: {}, error: null }) })

it('skickar uppgiftens bolag och den inloggade personen, aldrig värden ur formuläret', async () => {
  expect(await submit({ company_id: 'annat', actor: 'annan' })).toBe('production_credit_whole'); expect(await submit({ decision: 'own' })).toBe('production_credit_own')
  expect(io.rpc.mock.calls).toEqual(['whole', 'own'].map(decision => ['ediel_decide_production_credit_v1', { p_company_id: OWN, p_task_id: TASK, p_actor_user_id: USER, p_decision: decision, p_reason: 'Kontrollerat hos partnern' }]))
})
it('nekar utan behörighet, annat bolag, annan uppgiftstyp och okänt val, utan att röra databasen', async () => {
  io.permitted = false; await expect(submit()).rejects.toThrow('denied')
  io.permitted = true; io.companies = []; await expect(submit()).rejects.toThrow('company denied')
  io.companies = [OWN]; io.scope = 'other'; expect(await submit()).toBe('production_credit_task_not_found')
  io.scope = OWN; io.type = 'annan'; expect(await submit()).toBe('production_credit_task_not_found')
  expect(await submit({ decision: 'kanske' })).toBe('production_credit_decision_invalid'); expect(io.rpc).not.toHaveBeenCalled()
})
it.each(['40P01', '55P03', '40001'])('säger att underlaget ändras just nu vid %s', async code => {
  const busy = 'Underlaget ändras just nu. Försök igen om en stund.'
  io.rpc.mockResolvedValue({ data: null, error: { code, message: 'deadlock detected' } })
  expect(PRODUCTION_CREDIT_MESSAGES[String(await submit())]).toBe(busy)
  await expect(decideUnderlayCorrection({ companyId: OWN, taskId: TASK, actorUserId: USER, decision: 'invoice_stands', reason: 'Klart nu', creditReference: null })).rejects.toThrow(busy)
  await expect(releaseCorrectedUnderlay({ companyId: OWN, taskId: TASK, underlayId: TASK, actorUserId: USER, action: 'void_draft', reason: 'Klart nu', partnerChecked: false })).rejects.toThrow(busy)
})
it('visar två val för en öppen uppgift och inget när den är avgjord', () => {
  const task = (status: string) => ({ id: TASK, task_type: 'production_credit_review', status }) as CustomerOperationTaskRow
  const html = (status: string, canDecide = true) => renderToStaticMarkup(createElement(ProductionCreditDecision, { task: task(status), canDecide }))
  expect(html('open')).toContain('Hela fakturan är krediterad'); expect(html('open')).toContain('Bara elen är krediterad')
  expect(html('open', false)).not.toContain('<form'); expect(html('done')).toBe(''); expect(needsProductionCreditDecision(task('blocked'))).toBe(true)
})
it('kallar fakturan krediterad bara när inget är kvar att betala', () => {
  const partly = { status: 'credited', credited_amount: 500, remaining_amount: 30 }, whole = { ...partly, remaining_amount: 0 }
  expect([portalInvoiceStatusLabel(partly), portalInvoiceStatusLabel(whole), portalInvoiceStatusLabel({ status: 'credited' })]).toEqual(['Delvis krediterad', 'Krediterad', 'Krediterad'])
  expect([isClosedInvoice(partly), isClosedInvoice(whole), isClosedInvoice({ status: 'cancelled' })]).toEqual([false, true, true])
})
it('skriver i exportfilen att beloppen inte är kundfordran, i en ny sista kolumn', () => {
  const run = { id: TASK, period_month: '2026-12', export_format: 'csv' } as never
  const items = ['consumption', 'production'].map(energy_direction => ({ id: energy_direction, energy_direction, settlement_type: energy_direction === 'production' ? 'self_billing' : 'invoice' })) as never
  const [head, ...rows] = String(buildBillingExportFile({ run, items, format: 'csv' }).body).replace(/^\uFEFF/, '').trim().split(/\r?\n/)
  expect(head).toMatch(/blocker_reasons"?[;,]"?amounts_refer_to"?$/)
  expect(rows[0]).toContain(BILLING_EXPORT_AMOUNTS.sales); expect(rows[1]).toContain(BILLING_EXPORT_AMOUNTS.production)
})
