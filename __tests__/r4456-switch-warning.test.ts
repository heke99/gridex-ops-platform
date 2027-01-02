// r4456: NY.12
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

vi.mock('@/app/admin/cis/actions', () => ({ queueSupplierSwitchOutboundAction: vi.fn() }))
vi.mock('@/app/admin/operations/actions', () => ({ finalizeSupplierSwitchExecutionAction: vi.fn(), retryOutboundFromSwitchDetailAction: vi.fn(), validateSupplierSwitchBeforeProcessingAction: vi.fn() }))
import CustomerDeliveryCaseLinks from '@/components/admin/customers/CustomerDeliveryCaseLinks'
import type { SupplierSwitchRequestRow } from '@/lib/operations/types'
import type { CustomerSiteRow } from '@/lib/masterdata/types'
import { switchWithdrawalWarnings } from '@/lib/customer-operations/switchWithdrawal'
import { switchWithdrawalBySite } from '@/lib/customer-operations/switchWithdrawalPreview'

vi.mock('@/app/admin/customers/[id]/switch-create-actions', () => ({createDynamicSupplierSwitchRequestAction: vi.fn()}))
import { SwitchStartPreview } from '@/components/admin/customers/CustomerSwitchCreatePanel'
import { WithdrawalPreview } from '@/components/admin/customers/SwitchWithdrawalWarning'

const contract = {
  customer_id: 'customer', site_id: 'site', company_id: 'own', status: 'signed',
  is_distance_agreement: true, signed_at: '2026-03-10T12:00:00Z',
  withdrawal_information_sent_at: '2026-03-15T23:15:00Z',
  requested_start_mode: 'specific_date', requested_start_date: '2026-03-30',
  actual_start_at: '2026-03-30T00:00:00Z',
}
const review = 'switch_withdrawal_review_required'
const missing = 'switch_early_start_request_missing'
it('warns separately through the final withdrawal day without inferring an express request', () => {
  const codes = (date: string | null) => switchWithdrawalWarnings(contract, date).map(w => w.code)
  expect(codes('2026-03-30')).toEqual([review, missing])
  expect(codes('2026-03-31')).toEqual([review])
  expect(codes('2026-04-03')).toEqual([])
  expect(codes(null)).toEqual([review])
  expect(switchWithdrawalWarnings(contract, '2026-03-30', 'business')).toEqual([])
})
it('previews the recalculated earliest date, preserves specific dates and leaves absent dates empty', () => {
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date('2026-03-20T12:00:00Z'))
    const preview = (requested_start_mode: string, requested_start_date: string | null) =>
      switchWithdrawalBySite([{ ...contract, requested_start_mode, requested_start_date }], 'own', 'customer').site
    expect(preview('earliest_possible', '2026-03-30')).toEqual({ start: '2026-04-03', lastWithdrawalDay: '2026-03-30' })
    expect(preview('specific_date', '2026-03-30').start).toBe('2026-03-30')
    expect(preview('specific_date', null).start).toBeNull()
    expect(preview('specific_date', '2026-03-29T22:00:00Z')).toEqual(preview('specific_date', '2026-03-30'))
    expect(preview('earliest_possible', '2026-03-29T22:00:00Z')).toEqual(preview('earliest_possible', '2026-03-30'))
    expect(preview('specific_date', '2026-03-29T22:00:00').start).toBeNull()
    expect(switchWithdrawalBySite([{ ...contract, requested_start_mode: 'earliest_possible',
      requested_start_date: '2026-03-30', calculated_earliest_start_date: '2026-04-31T09:30:00Z' }],
      'own', 'customer').site.start).toBeNull()
  } finally { vi.useRealTimers() }
})
const companies = ['own','agent-one','agent-two']
it.each(companies)('displays the scoped warning on the customer card for %s', companyId => {
  const sites = companies.map(company_id => ({ id: 'site', customer_id: 'customer', company_id } as CustomerSiteRow))
  const rows = companies.map((company_id, index) => ({ ...contract, company_id, requested_start_date: '2026-03-2' + index }))
  expect(switchWithdrawalBySite(rows, companyId, 'customer').site.start).toBe(rows[companies.indexOf(companyId)].requested_start_date)
  const requests = rows.map(row => ({ ...row, id: row.company_id, request_type: 'switch', contract_id: 'contract',
    readiness_snapshot: { company_id: row.company_id, customer_id: 'customer', site_id: 'site', switch_request_id: row.company_id,
      contract_id: 'contract', requested_start_date: row.requested_start_date, warnings: [{code:review, message:'unsafe'}, {code:missing}],
      switch_withdrawal: {lastWithdrawalDay:'2026-03-30',blocked:true} },
  } as unknown as SupplierSwitchRequestRow))
  const render = (cases = requests) => renderToStaticMarkup(React.createElement(CustomerDeliveryCaseLinks, { canReadSwitches:true, companyId, customerId:"customer", sites, requests:cases }))
  expect(render().match(/uttryckliga begäran/g)).toHaveLength(1)
  expect(render()).toContain('2026-03-30')
  expect(render()).not.toContain('unsafe')
  expect(render(requests.map(r => ({ ...r, readiness_snapshot:{ ...r.readiness_snapshot, company_id:'other' } })))).not.toContain('Ångerrätt')
  expect(render(requests.map(r => ({ ...r, prodat_variant:'LK' })))).not.toContain('Ångerrätt')
  expect(render(requests.map(r => ({ ...r, request_type:'move_in' })))).not.toContain('Ångerrätt')
  expect(render(requests.map(r => ({ ...r, requested_start_date:'2026-04-10' })))).not.toContain('Ångerrätt')
  expect(render(requests.map(r => ({ ...r, contract_id:'other' })))).not.toContain('Ångerrätt')
})

it('shows both warnings in the start form and action card, and updates them after recalculation', () => {
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date('2026-03-20T12:00:00Z'))
    const render = (requested_start_mode: string, requested_start_date: string | null = '2026-03-30') => {
      const preview = switchWithdrawalBySite([{ ...contract, requested_start_mode, requested_start_date }], 'own', 'customer').site
      const form = renderToStaticMarkup(React.createElement(SwitchStartPreview, {preview}))
      const card = renderToStaticMarkup(React.createElement(WithdrawalPreview, {preview}))
      return { form, card }
    }
    const early = render('specific_date')
    expect(early.form).toContain('value="2026-03-30"')
    for (const html of [early.form, early.card]) {
      expect(html).toContain('uttryckliga begäran')
      expect(html).toContain('Sista dag att återta bytet är 2026-03-26')
      expect(html).toContain('stoppar inte bytet')
    }
    const later = render('earliest_possible')
    expect(later.form).toContain('value="2026-04-03"')
    expect(later.form).not.toContain('Ångerrätt')
    expect(later.card).toBe('')
    expect(render('specific_date', null).form).toContain('value=""')
    expect(render('specific_date', null).form).not.toContain('uttryckliga begäran')
  } finally { vi.useRealTimers() }
})
