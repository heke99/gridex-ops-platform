import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import TaskGuide from '@/app/admin/operations/tasks/TaskGuide'
import { operationTypeLabel } from '@/lib/operations/actionableStatus'
import { readPortalWithdrawals } from '@/lib/operations/portalWithdrawalGuide'
import { taskTarget } from '@/lib/operations/taskGuide'
import type { CustomerOperationTaskRow } from '@/lib/operations/types'

vi.mock('server-only', () => ({}))

const id = (n: number) => '13800000-0000-4000-8000-' + String(n).padStart(12, '0')
const task: CustomerOperationTaskRow = {
  id: id(1), company_id: id(2), customer_id: id(3), task_type: 'portal_contract_withdrawal_review',
  site_id: null, metering_point_id: null, status: 'open', priority: 'high',
  title: 'Pröva kundens ånger', description: null, assigned_to: null, due_at: null, resolved_at: null,
  created_at: '2026-12-29T10:00:00Z', updated_at: '2026-12-29T10:00:00Z',
  created_by: null, updated_by: null,
  metadata: { customerCaseId: id(4), legalRecordId: id(5), receiptReference: 'ANGER-1234ABCD',
    receivedChannel: 'portal', scopeType: 'contract', scopeId: id(6), contractId: id(6) },
}
const row = {
  id: id(4), company_id: id(2), customer_id: id(3), customer_contract_id: id(6),
  source: 'customer_portal_withdrawal_v1', case_type: 'withdrawal',
  legal_record_id: id(5), receipt: 'ANGER-1234ABCD',
  withdrawal_requested_at: '2026-12-10T23:15:00Z', withdrawal_deadline_at: '2026-12-24T22:59:59.999Z',
}
const access = { companyId: id(2), isPlatformAdmin: false, permissions: ['customers.read', 'contracts.read'], userId: id(7) }

// Return even mismatched rows so the checks after the authenticated read are exercised.
function db(data: unknown[], error: unknown = null) {
  const query = {
    from: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(), then: (resolve: (result: unknown) => void) => resolve({ data, error }),
  }
  return query
}
async function render(client = db([row]), current = task, viewer = access) {
  const withdrawals = await readPortalWithdrawals(client as never, [current], viewer)
  return renderToStaticMarkup(React.createElement(TaskGuide, { task: current, access: viewer, withdrawals }))
}

it('guides manual review using the case receipt and existing customer deadline, independently of task dates', async () => {
  const client = db([row])
  const html = await render(client)
  expect(operationTypeLabel(task.task_type)).toBe('Ånger via Mina sidor')
  expect(client.from).toHaveBeenCalledWith('customer_cases')
  expect(client.eq).toHaveBeenCalledWith('company_id', id(2))
  expect(client.in).toHaveBeenCalledWith('customer_id', [id(3)])
  expect(client.in).toHaveBeenCalledWith('id', [id(4)])
  expect(html).toContain('Kunden har begärt')
  expect(html).toContain('leverantörsbytet')
  expect(html).toContain('häver inte spärren')
  expect(html).toContain('2026-12-11 00:15')
  expect(html).toContain('Kundens sista ångerdag')
  expect(html).toContain('2026-12-28')
  expect(html).not.toContain('2026-12-29')
  expect(html).toContain('/admin/customers/' + id(3) + '?tab=contracts#contract-' + id(6))
  expect(html).not.toMatch(/<form|<button|Handlägg senast/)
  expect(taskTarget(task)).toBeNull()
})

it('does not make the processing deadline or task creation date a withdrawal deadline', async () => {
  const html = await render(db([{ ...row, withdrawal_deadline_at: null }]), { ...task, due_at: '2027-01-03T22:59:59Z' })
  expect(html).toContain('Kontrollera ångerfristen manuellt')
  expect(html).toContain('Handlägg senast')
  expect(html).toContain('2027-01-03 23:59')
  expect(html).not.toContain('2026-12-29')
})

it.each([
  { company_id: id(20) }, { customer_id: id(30) }, { id: id(40) }, { legal_record_id: id(50) },
  { customer_contract_id: id(60) }, { receipt: 'ANGER-1234FFFF' }, { source: 'other' }, { case_type: 'other' },
])('withholds dates and destination for a mismatched case %o even for platform staff', async changed => {
  const html = await render(db([{ ...row, ...changed }]), task, { ...access, isPlatformAdmin: true })
  expect(html).not.toMatch(/href=|<time/)
  expect(html).toContain('kontrollera underlaget')
})

it('does not read other companies, unauthorized cases or unverified references', async () => {
  const client = db([row])
  await render(client, task, { ...access, companyId: id(20) })
  await render(client, task, { ...access, permissions: ['metering.read'] })
  await render(client, { ...task, metadata: { ...task.metadata, customerCaseId: [id(4)] } })
  expect(client.from).not.toHaveBeenCalled()
  const html = await render(client, task, { ...access, permissions: ['cases.read'] })
  expect(html).toContain('2026-12-11 00:15')
  expect(html).not.toContain('href=')
  const card = await render(client, task, { ...access, permissions: ['customers.read'] })
  expect(card).toContain('/admin/customers/' + id(3))
  expect(card).not.toContain('tab=contracts')
})

it('separates companies on the platform page and binds evidence to the exact visible task', async () => {
  const other = { ...task, id: id(10), company_id: id(20), customer_id: id(30),
    metadata: { ...task.metadata, customerCaseId: id(40), scopeId: id(60), contractId: id(60), legalRecordId: id(50),
      receiptReference: 'ANGER-1234FFFF' } }
  const client = db([row, { ...row, company_id: id(20), customer_id: id(30), id: id(40), customer_contract_id: id(60),
    legal_record_id: id(50), receipt: 'ANGER-1234FFFF', withdrawal_deadline_at: null }])
  const result = await readPortalWithdrawals(client as never, [task, other],
    { companyId: null, isPlatformAdmin: true, permissions: [] })
  expect(client.from).toHaveBeenCalledTimes(2)
  expect(client.eq).toHaveBeenCalledWith('company_id', id(20))
  expect(client.in).toHaveBeenCalledWith('id', [id(40)])
  expect(result.get(task)?.lastDay).toBe('2026-12-28')
  expect(result.get(other)?.lastDay).toBe('')
  expect(result.get(other)?.destination.href).toBe('/admin/customers/' + id(30) + '?tab=contracts#contract-' + id(60))
  expect(result.get({ ...task, company_id: id(20) })).toBeUndefined()
})

it('keeps the manual guidance when the case cannot be verified', async () => {
  for (const client of [db([]), db([row, row]), db([row], new Error('test failure'))]) {
    const html = await render(client)
    expect(html).toContain('kontrollera underlaget')
    expect(html).not.toMatch(/href=|<time|test failure/)
  }
})
