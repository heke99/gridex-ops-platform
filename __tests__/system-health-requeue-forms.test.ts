// Samlad åtgärdsplan 2026-12-19, avsnitt 13 (delspår 6): AVT-084 follow-up.
// The system health page must render the provider check, the explicit
// decision and the reason that the manual re-queue now requires, return the
// refusal to the operator, and the tenant branch must report a failing audit
// log instead of swallowing it.
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const CO = '11111111-1111-4111-8111-111111111111'
const MANUAL_ID = '33333333-3333-4333-8333-333333333333'
const TENANT_ID = '55555555-5555-4555-8555-555555555555'

const io = vi.hoisted(() => ({
  manualRows: [] as Array<Record<string, unknown>>,
  tenantRows: [] as Array<Record<string, unknown>>,
  manualCalls: [] as Array<Record<string, unknown>>,
  manualResult: { ok: true } as { ok: true } | { ok: false; error: string },
  tenantCalls: [] as Array<Record<string, unknown>>,
  logs: [] as Array<Record<string, unknown>>,
  logError: null as Error | null,
}))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/admin/guards', () => ({
  isPlatformAdminContext: () => true,
  requireAdminPageAccess: async () => ({ email: 'operator@example.invalid', userId: 'admin-7' }),
  requirePlatformAdminActionAccess: async () => undefined,
}))
vi.mock('@/lib/tenant/adminScope', () => ({
  resolveAdminTenantReadScope: async () => ({ companyId: null, companyName: 'Plattform' }),
}))
vi.mock('@/lib/launch/readiness', () => ({ safeCount: async () => 0, humanizeLaunchError: (key: string) => key }))
vi.mock('@/lib/ops/reconciliation', () => ({
  runProductionConsistencyChecks: async () => ({ checks: [], criticalCount: 0, warningCount: 0 }),
}))
vi.mock('@/lib/ops/health', () => ({ getOpsHealth: async () => null }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'admin-7' } } }) } }),
}))
vi.mock('@/lib/email/withdrawalAcceptanceForAdmin', () => ({ reconcileWithdrawalAcceptanceForAdmin: async () => 'review_changed' }))
vi.mock('@/lib/email/emailOutbox', () => ({
  requeueUncertainTenantEmail: async (input: Record<string, unknown>) => {
    io.tenantCalls.push(input)
    return { ok: true }
  },
}))
vi.mock('@/lib/email/manualEmailOutbox', () => ({
  MANUAL_REQUEUE_CHECK_RESULTS: ['provider_has_no_record', 'provider_reports_not_delivered'],
  requeueUncertainManualEmail: async (input: Record<string, unknown>) => {
    io.manualCalls.push(input)
    return io.manualResult
  },
}))
vi.mock('@/lib/audit/actionLogger', () => ({
  logAdminActionAndUsage: async (input: Record<string, unknown>) => {
    if (io.logError) throw io.logError
    io.logs.push(input)
  },
}))
vi.mock('@/lib/supabase/service', () => {
  const query = (rows: () => unknown[]) => {
    const chain: Record<string, unknown> = {}
    for (const method of ['select', 'eq', 'neq', 'gte', 'lt', 'order', 'limit']) chain[method] = () => chain
    chain.then = (resolve: (value: unknown) => unknown) => resolve({ data: rows(), error: null })
    return chain
  }
  return {
    supabaseService: {
      rpc: async () => ({ data: io.tenantRows, error: null }),
      from: (table: string) => query(() => (table === 'manual_email_outbox' ? io.manualRows : [])),
    },
  }
})

import SystemHealthPage from '@/app/admin/system-health/page'
import { requeueManualEmailFormAction, requeueUncertainEmailAction } from '@/app/admin/system-health/actions'
import { MANUAL_REQUEUE_CHECK_RESULTS } from '@/lib/email/manualEmailOutbox'

function rowMarkup(html: string, id: string) {
  const start = html.indexOf(`value="${id}"`)
  expect(start).toBeGreaterThan(-1)
  const formStart = html.lastIndexOf('<form', start)
  return html.slice(formStart, html.indexOf('</form>', start))
}

// Builds the FormData a browser would submit from the rendered form.
function formDataFrom(markup: string, chosen: Record<string, string>) {
  const data = new FormData()
  for (const match of markup.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"\/>/g)) data.set(match[1], match[2])
  for (const [key, value] of Object.entries(chosen)) data.set(key, value)
  return data
}

beforeEach(() => {
  io.manualRows = [{ id: MANUAL_ID, company_id: CO, to_email: 'natagare@example.invalid', subject: 'Fullmakt', delivery_uncertain_at: '2026-12-18T10:00:00Z' }]
  io.tenantRows = [{ id: TENANT_ID, company_id: CO, recipient_email: 'kund@example.invalid', subject: 'Kvitto', email_type: 'invoice', review_state: 'unknown' }]
  io.manualCalls = []
  io.manualResult = { ok: true }
  io.tenantCalls = []
  io.logs = []
  io.logError = null
})

describe('manual e-mail re-queue form on the system health page', () => {
  it('renders the provider check, the explicit decision and the reason for a manual row', async () => {
    const html = renderToStaticMarkup(await SystemHealthPage())
    const manual = rowMarkup(html, MANUAL_ID)
    expect(manual).toMatch(/<select[^>]*name="check_result"[^>]*required/)
    for (const value of MANUAL_REQUEUE_CHECK_RESULTS) expect(manual).toContain(`value="${value}"`)
    expect(manual).toContain('Leverantören har ingen uppgift om utskicket')
    expect(manual).toContain('Leverantören uppger att utskicket inte levererades')
    expect(manual).toContain('<input type="hidden" name="decision" value="requeue"/>')
    expect(manual).toMatch(/<textarea[^>]*name="reason"[^>]*minLength="10"[^>]*required/)
    expect(manual).toContain('<input type="hidden" name="outbox_kind" value="manual"/>')
  })

  it('keeps the tenant row form without the manual decision fields', async () => {
    const html = renderToStaticMarkup(await SystemHealthPage())
    const tenant = rowMarkup(html, TENANT_ID)
    expect(tenant).toContain('name="outbox_kind" value="tenant"')
    expect(tenant).not.toContain('check_result')
    expect(tenant).not.toContain('name="reason"')
  })

  it('round-trips the rendered fields to the manual re-queue with the signed-in actor', async () => {
    const html = renderToStaticMarkup(await SystemHealthPage())
    const data = formDataFrom(rowMarkup(html, MANUAL_ID), {
      check_result: 'provider_reports_not_delivered', reason: 'Leverantörens logg visar studs',
    })
    const state = await requeueManualEmailFormAction({ status: 'idle', message: '' }, data)
    expect(state.status).toBe('requeued')
    expect(io.manualCalls).toEqual([{
      outboxId: MANUAL_ID, companyId: CO, actorUserId: 'admin-7',
      checkResult: 'provider_reports_not_delivered', decision: 'requeue', reason: 'Leverantörens logg visar studs',
    }])
    expect(io.logs[0]).toMatchObject({ companyId: CO, entityId: MANUAL_ID, metadata: { decision: 'requeue' } })
  })

  it('returns the refusal message to the form instead of an opaque error', async () => {
    io.manualResult = { ok: false, error: 'Ange en motivering (minst 10 tecken) för återköningen.' }
    const html = renderToStaticMarkup(await SystemHealthPage())
    const data = formDataFrom(rowMarkup(html, MANUAL_ID), { check_result: 'provider_has_no_record', reason: 'kort' })
    const state = await requeueManualEmailFormAction({ status: 'idle', message: '' }, data)
    expect(state).toEqual({ status: 'refused', message: 'Ange en motivering (minst 10 tecken) för återköningen.' })
    expect(io.logs).toHaveLength(0)
  })

  it('never routes a tenant row through the manual form action', async () => {
    const data = new FormData()
    for (const [key, value] of Object.entries({ outbox_id: TENANT_ID, outbox_kind: 'tenant', company_id: CO, check_result: 'provider_has_no_record', decision: 'requeue', reason: 'tio tecken eller fler' })) data.set(key, value)
    const state = await requeueManualEmailFormAction({ status: 'idle', message: '' }, data)
    expect(state.status).toBe('requeued')
    expect(io.tenantCalls).toHaveLength(0)
    expect(io.manualCalls[0]).toMatchObject({ outboxId: TENANT_ID })
  })
})

describe('tenant e-mail re-queue audit log', () => {
  function tenantForm() {
    const data = new FormData()
    for (const [key, value] of Object.entries({ outbox_id: TENANT_ID, outbox_kind: 'tenant', company_id: CO })) data.set(key, value)
    return data
  }

  it('reports a failing admin audit log instead of swallowing it', async () => {
    io.logError = new Error('audit down')
    await expect(requeueUncertainEmailAction(tenantForm())).rejects.toThrow(/adminloggen kunde inte skrivas: audit down/)
    expect(io.tenantCalls).toHaveLength(1)
  })

  it('logs the re-queue against the row company', async () => {
    await requeueUncertainEmailAction(tenantForm())
    expect(io.logs[0]).toMatchObject({ companyId: CO, entityType: 'tenant_email_outbox', entityId: TENANT_ID })
  })
})

describe('check result labels', () => {
  it('cover exactly the check results the manual re-queue accepts', async () => {
    const actual = await vi.importActual<typeof import('@/lib/email/manualEmailOutbox')>('@/lib/email/manualEmailOutbox')
    const { MANUAL_REQUEUE_CHECK_LABELS } = await import('@/app/admin/system-health/ManualRequeueForm')
    expect(Object.keys(MANUAL_REQUEUE_CHECK_LABELS).sort()).toEqual([...actual.MANUAL_REQUEUE_CHECK_RESULTS].sort())
  })
})
