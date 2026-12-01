// ops-finding: OPS-1711-46
// Requested and sent cancellations and manual follow-up get their own business status and next step in
// the shared lifecycle model. The acknowledged original Z03 stays history and is not shown as a Z04 wait.
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
import { explainWhySwitchIsStuck, getSwitchLifecycle } from '@/lib/operations/controlTower'
import { buildCustomerOperationsSummary } from '@/app/admin/customers/page.part-1'
import type { OutboundRequestRow } from '@/lib/cis/types'
import type { SupplierSwitchRequestRow } from '@/lib/operations/types'

const request = (status: string) => ({
  id: 'req-1', company_id: 'co-1', customer_id: 'cust-1', site_id: 'site-1', status, failure_reason: null,
  inbound_z04_message_id: null, confirmed_start_date: null, requested_start_date: '2026-12-01', lifecycle_blocked: false,
  created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-02T00:00:00Z',
}) as unknown as SupplierSwitchRequestRow
const acknowledged = {
  id: 'out-1', company_id: 'co-1', customer_id: 'cust-1', site_id: 'site-1', source_type: 'supplier_switch_request', source_id: 'req-1',
  request_type: 'supplier_switch', status: 'acknowledged', channel_type: 'ediel', attempts_count: 1, queued_at: '2026-11-01T00:00:00Z',
  acknowledged_at: '2026-11-01T01:00:00Z', created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T01:00:00Z',
} as unknown as OutboundRequestRow

describe('OPS-1711-46 cancellation and follow-up lifecycle', () => {
  it.each([
    ['cancellation_requested', 'cancellation_requested', 'Annullering begärd'],
    ['cancellation_sent', 'cancellation_sent', 'Annullering skickad'],
    ['manual_followup_required', 'manual_followup', 'Manuell uppföljning krävs'],
  ])('%s has its own stage and is not a Z04 wait', (status, stage, label) => {
    const lifecycle = getSwitchLifecycle({ request: request(status), outboundRequest: acknowledged })
    expect(lifecycle.stage).toBe(stage)
    expect(lifecycle.label).toContain(label)
    expect(lifecycle.label).not.toMatch(/Z04/)
    expect(lifecycle.reason).toMatch(/Nästa steg/)
    expect(explainWhySwitchIsStuck({ request: request(status), outboundRequest: acknowledged })).not.toMatch(/Z04/)
  })

  it('an ordinary acknowledged switch still waits for Z04', () => {
    expect(getSwitchLifecycle({ request: request('submitted'), outboundRequest: acknowledged }).stage).toBe('awaiting_market_confirmation')
  })

  it('the customer list summary does not count a pending cancellation as waiting for market confirmation', () => {
    const summary = (status: string) => buildCustomerOperationsSummary({
      customerId: 'cust-1', companyId: 'co-1', readKind: 'ready',
      sites: [{ id: 'site-1', customer_id: 'cust-1', company_id: 'co-1' }] as never,
      switchRequests: [request(status)], outboundRequests: [acknowledged],
    })
    for (const status of ['cancellation_requested', 'cancellation_sent', 'manual_followup_required']) {
      const result = summary(status)
      expect(result.awaitingMarketConfirmation).toBe(0)
      expect(result.activeOpen).toBe(1)
    }
    expect(summary('cancellation_requested').failed).toBe(1)
    expect(summary('manual_followup_required').failed).toBe(1)
    expect(summary('cancellation_sent').awaitingResponse).toBe(1)
  })
})
