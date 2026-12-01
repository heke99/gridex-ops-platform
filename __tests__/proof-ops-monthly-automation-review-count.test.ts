// finding: OPS-1811B-10
// Underlays that need review but were never stored must count as blockers in the
// monthly run status and counters, not leave the run "completed".
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ underlayResults: [] as Array<Record<string, unknown>>, finish: vi.fn() }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: vi.fn(async () => undefined) }))
vi.mock('@/lib/billing/providers/registry', () => ({ requireTenantInvoiceProvider: () => ({ environment: 'test', provider: 'file_export' }) }))
vi.mock('@/lib/automation/locks', () => ({ withAutomationLock: async ({ run }: { run: (l: unknown) => unknown }) => run({ lockKey: 'k', lockToken: 't' }) }))
vi.mock('@/lib/billing/invoiceReadiness', () => ({ getBillingPeriodLock: vi.fn(async () => null) }))
vi.mock('@/lib/metering/monthlyAutopilot', () => ({ runMeteringMarketDataAutopilot: vi.fn(async () => ({ review: 0, stopped: 0, requested: 0 })) }))
vi.mock('@/lib/billing/underlayEngine', () => ({ generateBillingUnderlaysForMonth: vi.fn(async () => ({ results: io.underlayResults, priceTimelineReviewContractIds: [] })) }))
vi.mock('@/lib/billing/invoiceReviewPrepare', () => ({ prepareInvoiceDraftsForReview: vi.fn(async () => ({ underlays: 1, created: 1, blocked: 0, failed: 0 })) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: () => { const q: Record<string, unknown> = {}; Object.assign(q, { insert: () => q, select: () => q, single: async () => ({ data: { id: 'run-1' }, error: null }) }); return q },
  rpc: async (_name: string, args: Record<string, unknown>) => { io.finish(args); return { data: 'run-1', error: null } },
} }))

import { runMonthlyBillingAutomationForCompany } from '@/lib/billing/monthlyAutomation'

const company = { id: 'c1', status: 'active', is_active: true, billing_automation_enabled: true, invoice_export_enabled: true }
beforeEach(() => { io.finish.mockReset() })

it('reports unsaved review underlays as blockers in status and counter', async () => {
  io.underlayResults = [
    { underlayId: 'u1', status: 'ready_for_pricing' },
    { underlayId: null, status: 'needs_review', sourceTable: 'normalized_metering_values' },
    { underlayId: null, status: 'needs_review', sourceTable: 'normalized_metering_values' },
  ]
  const result = await runMonthlyBillingAutomationForCompany({ companyId: 'c1', billingMonth: '2026-11', actorUserId: 'actor', companyConfig: company })
  expect(result).toMatchObject({ status: 'completed_with_blockers', blocked: 2 })
  expect(io.finish).toHaveBeenCalledWith(expect.objectContaining({ p_status: 'completed_with_blockers', p_total_blocked: 2 }))
})

it('stays completed when every underlay was stored and ready', async () => {
  io.underlayResults = [{ underlayId: 'u1', status: 'ready_for_pricing' }]
  const result = await runMonthlyBillingAutomationForCompany({ companyId: 'c1', billingMonth: '2026-11', actorUserId: 'actor', companyConfig: company })
  expect(result).toMatchObject({ status: 'completed', blocked: 0 })
})
