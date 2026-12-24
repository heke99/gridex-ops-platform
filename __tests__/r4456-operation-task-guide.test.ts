// r4456: NY.68, TR.09, PM.14, NY.46
import { expect, it, vi } from 'vitest'
import { operationTypeLabel } from '@/lib/operations/actionableStatus'
import { listAllOperationTasks } from '@/lib/operations/db'
import { createFakeSupabase } from './helpers/supabaseMock'

vi.mock('server-only', () => ({}))
const id = (n: number) => '13800000-0000-4000-8000-' + String(n).padStart(12, '0')
const types = [
  'waiting_new_business','ediel_actor_test_watch','ediel_response_risk','ediel_brp_loss_obstacle',
  'ediel_production_reference','ediel_supply_reception','ediel_prodat_edition_expired',
  'ediel_termination_not_sent','ediel_service_permission_source_held','cancelled_permission_request',
  'customer_data_review','inbound_ediel_mail_review','production_vat_status','production_vat_limit_near',
  'production_vat_limit_over','production_compensation_review','last_resort_notice',
  'billing_underlay_correction_review','grid_termination_notice',
]
it.each(types)('names %s in the shared queue', type => {
  expect(operationTypeLabel(type)).not.toBe('Åtgärd')
})
it.each([1,2,3])('opens the exact task from the queue within company %i, even beyond the first page', async n => {
  const rows = [1,2,3].flatMap(company => [1,2].map(position => ({
    id: id(company*10+position), company_id: id(company), created_at: '2026-03-0'+position,
    task_type: 'ediel_production_reference', title: 'Kontrollera Z04D',
  })))
  const db = createFakeSupabase({ tables: { customer_operation_tasks: rows } }).client
  const get = (taskId: string) => listAllOperationTasks(db as never, { companyId: id(n), taskId, limit: 1 })
  expect((await get(id(n*10+1))).map(t => t.id)).toEqual([id(n*10+1)])
  expect(await get(id((n%3+1)*10+1))).toEqual([])
})

import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import TaskGuide from '@/app/admin/operations/tasks/TaskGuide'
import type { CustomerOperationTaskRow } from '@/lib/operations/types'

function guide(type: string, metadata: Record<string,unknown>, permissions: string[], due: string | null = null) {
  const task = {task_type:type, metadata, due_at:due, assigned_to:id(8),customer_id:id(7)} as CustomerOperationTaskRow
  return renderToStaticMarkup(React.createElement(TaskGuide, { task, access:{permissions,userId:id(8),isPlatformAdmin:false} }))
}
it('shows a real deadline and the role and source to a permitted handler only', () => {
  const html = guide('ediel_production_reference',{edielMessageId:id(10)},['metering.read'],'2027-01-03T22:59:59.999Z')
  expect(html).toContain('/admin/messages/'+id(10))
  expect(html).toContain('2027-01-03 23:59')
  expect(html).toContain('får ändra grunddata')
  expect(html).toContain('tilldelad dig')
  expect(guide('ediel_production_reference',{edielMessageId:id(10)},[])).not.toContain('href=')
  expect(guide('ediel_production_reference',{edielMessageId:'../bad'},['metering.read'])).not.toContain('../bad')
})
it('uses the specific switch, production and evidence routes and avoids fabricated deadlines', () => {
  expect(guide('inbound_ediel_mail_review',{switchId:id(11)},['switching.read'])).toContain('/admin/operations/switches/'+id(11))
  expect(guide('customer_data_review',{supplier_switch_request_id:id(12)},['switching.read'])).toContain('/admin/operations/switches/'+id(12))
  expect(guide('ediel_brp_loss_obstacle',{},['communication.read'])).toContain('/admin/ediel/brp-bortfall')
  expect(guide('production_vat_limit_near',{},['customers.read'])).toContain('/admin/customers/'+id(7)+'?tab=profile')
  expect(guide('production_vat_limit_over',{},[])).toContain('Ingen fastställd frist')
  expect(guide('ediel_actor_test_watch',{},['communication.read'])).toContain('/admin/ediel/anslutningsstatus')
})
