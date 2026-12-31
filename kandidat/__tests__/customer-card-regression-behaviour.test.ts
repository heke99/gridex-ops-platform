// Behaviour counterpart to scripts/gridex-customer-card-tenant-ux-regression.cjs
// and scripts/gridex-customer-card-real-tenant-simplification-regression.cjs
// (PR #1374). The scripts stay as CI-pinned source guards; these tests call
// the guarded code paths directly.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { logAdminActionAndUsage, logUsageEvent } from '@/lib/audit/actionLogger'
import type { CustomerCardWorkflow } from '@/lib/customer-operations/customerCardWorkflow'
import type { CustomerCardSnapshot } from '@/lib/customers/customerCardSnapshot'

const io = vi.hoisted(() => ({
  rpc: [] as { name: string; args: Record<string, unknown> }[],
  rpcError: null as { message: string } | null,
  rpcData: null as unknown,
  calls: [] as string[],
  companyId: 'company-a' as string | null,
  redirectTo: null as string | null,
  platformGuard: 'allow' as 'allow' | 'reject' | 'throw',
  tenantGuardRejects: false,
}))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({
  redirect: (to: string) => { io.redirectTo = to; throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;replace;${to};307;` }) },
}))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: async () => { io.calls.push('requireAdminActionAccess') },
  requirePlatformAdminActionAccess: async () => {
    io.calls.push('requirePlatformAdminActionAccess')
    if (io.platformGuard === 'reject') return Promise.reject(new Error('Forbidden'))
    if (io.platformGuard === 'throw') throw Object.assign(new Error('NEXT_REDIRECT'), { digest: 'NEXT_REDIRECT;replace;/admin;307;' })
    return { userId: 'platform-actor' }
  },
  isPlatformAdminContext: () => false,
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'actor-a' } } }) } }),
}))
vi.mock('@/lib/tenant/scope', () => ({
  assertUserCanOperateCompany: async (_actor: string, companyId: string | null) => {
    io.calls.push(`assertUserCanOperateCompany:${companyId}`)
    if (io.tenantGuardRejects) throw new Error('Du saknar behörighet för bolaget.')
    return companyId
  },
}))
vi.mock('@/lib/audit/actionLogger', () => ({ logUsageEvent: vi.fn(async () => undefined), logAdminActionAndUsage: vi.fn(async () => undefined) }))
vi.mock('@/lib/supabase/service', () => {
  const query = (table: string) => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      single: async () => ({ data: { company_id: io.companyId }, error: null }),
      then: (resolve: (value: unknown) => unknown) => resolve({ data: table === 'customer_authorization_documents' ? [] : null, error: null }),
    }
    return chain
  }
  return {
    supabaseService: {
      from: (table: string) => query(table),
      rpc: async (name: string, args: Record<string, unknown>) => {
        // NY.68: spärren för nya affärer är av i de här proven.
        if (name === 'gridex_new_business_wait_v1') return { data: { hold: null, waiting: null }, error: null }
        io.calls.push(`rpc:${name}`)
        io.rpc.push({ name, args })
        return { data: io.rpcData, error: io.rpcError }
      },
      storage: { from: () => ({ remove: async (paths: string[]) => ({ data: paths, error: null }) }) },
    },
  }
})

type ActionsModule = typeof import('@/app/admin/customers/[id]/profile-actions.part-2')
type PageModule = typeof import('@/app/admin/customers/[id]/page.part-1')
type TenantViewModule = typeof import('@/lib/customer-operations/customerCardTenantView')
type BusinessActionsModule = typeof import('@/lib/customer-operations/customerBusinessActions')
let actions: ActionsModule
let page: PageModule
let tenantView: TenantViewModule
let businessActions: BusinessActionsModule
// Cold module graphs can exceed the per-test timeout under parallel load;
// load them once outside the tests (see customer-case-status-transaction).
beforeAll(async () => {
  actions = await import('@/app/admin/customers/[id]/profile-actions.part-2')
  page = await import('@/app/admin/customers/[id]/page.part-1')
  tenantView = await import('@/lib/customer-operations/customerCardTenantView')
  businessActions = await import('@/lib/customer-operations/customerBusinessActions')
}, 120_000)

beforeEach(() => {
  vi.mocked(logUsageEvent).mockClear()
  vi.mocked(logAdminActionAndUsage).mockClear()
  io.rpc = []; io.rpcError = null; io.rpcData = null; io.calls = []; io.companyId = 'company-a'; io.redirectTo = null
  io.platformGuard = 'allow'; io.tenantGuardRejects = false
})

const form = (fields: Record<string, string>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries(fields)) data.set(key, value)
  return data
}
const idle = { status: 'idle' } as never

function snapshot(overrides: Partial<CustomerCardSnapshot> = {}): CustomerCardSnapshot {
  return {
    hasAuthorization: true, hasContract: true, hasFacilityId: false, hasMeteringPoint: false, hasGridOwner: false,
    ...overrides,
  } as unknown as CustomerCardSnapshot
}
function workflow(primaryAction: CustomerCardWorkflow['primaryAction'], overrides: Partial<CustomerCardWorkflow> = {}): CustomerCardWorkflow {
  return {
    primaryAction, adminMessage: 'Ingen åtgärd', nextRequiredAction: null, blockerAdminMessage: null,
    ...overrides,
  } as unknown as CustomerCardWorkflow
}

describe('customer card workspace tabs', () => {
  it('falls back to overview for unknown or missing tab deep links', () => {
    expect(page.normalizeWorkspaceTab('sites')).toBe('sites')
    expect(page.normalizeWorkspaceTab('technical-details')).toBe('technical-details')
    for (const value of ['nope', '', null, undefined, '#avtal']) expect(page.normalizeWorkspaceTab(value)).toBe('overview')
  })

  it('tab links carry the matching encoded anchor', () => {
    expect(page.customerTabHref('cust-1', 'billing-metering')).toBe('/admin/customers/cust-1?tab=billing-metering#billing-metering')
  })

  it('limits tenants to the tenant tab set and keeps technical tabs platform-only', () => {
    for (const tab of page.CUSTOMER_WORKSPACE_TABS.map((entry) => entry.id)) {
      const tenantVisible = page.canShowCustomerWorkspaceTab(tab, false, false)
      expect(tenantVisible).toBe(page.TENANT_CUSTOMER_WORKSPACE_TAB_IDS.has(tab))
      expect(page.canShowCustomerWorkspaceTab(tab, true, false)).toBe(true)
    }
    expect(page.canShowCustomerWorkspaceTab('technical-details', false, true)).toBe(false)
    expect(page.canShowCustomerWorkspaceTab('ediel-operations', false, true)).toBe(false)
    expect(page.canShowCustomerWorkspaceTab('contracts', false, true)).toBe(true)
  })
})

describe('tenant customer card view model', () => {
  const technicalTokens = ['provider_message_id', 'route_profile_id', 'UNB', 'UNH', 'smtp', 'imap']

  it.each([
    'request_data', 'continue_data_request', 'approve_and_send', 'dispatch_in_progress',
    'wait_for_grid_owner', 'create_supplier_switch', 'review_blocker', 'no_action_required',
  ] as const)('builds at most one primary action, process steps and no technical tokens (%s)', (action) => {
    const { buildTenantCustomerCardView } = tenantView
    const view = buildTenantCustomerCardView({ snapshot: snapshot(), workflow: workflow(action) })
    expect(view.processSteps.map((step) => step.id)).toEqual(['customer', 'legal', 'facility', 'switch', 'delivery', 'billing'])
    if (['review_blocker', 'no_action_required'].includes(action)) expect(view.primaryAction).toBeNull()
    else expect(view.primaryAction).toMatchObject({ id: expect.any(String), label: expect.any(String) })
    const rendered = JSON.stringify(view)
    for (const token of technicalTokens) expect(rendered).not.toContain(token)
  })

  it('maps the registry primary actions to tenant action ids and target tabs instead of hash links', () => {
    const { buildCustomerBusinessActionPlan } = businessActions
    for (const [action, id] of [['request_data', 'request_grid_owner_information'], ['create_supplier_switch', 'start_supplier_switch']] as const) {
      const plan = buildCustomerBusinessActionPlan({ workflow: workflow(action), snapshot: snapshot(), visibility: 'tenant' })
      expect(plan.filter((item) => item.primary).map((item) => item.id)).toEqual([id])
      const ids = plan.map((item) => item.id)
      expect(ids).not.toContain('metering_values_ingestion')
      expect(ids).not.toContain('billing_partner_export')
      for (const item of plan) expect(JSON.stringify(item)).not.toMatch(/"href":"#/)
      expect(plan.filter((item) => item.targetTab).every((item) => item.targetTab && !item.targetTab.startsWith('#'))).toBe(true)
    }
  })
})

describe('customer delete and archive actions', () => {
  it('counts only a newly archived customer and keeps cancelled switch usage separate', async () => {
    const data = form({ customer_id: 'cust-1', confirm_archive: 'ARKIVERA', archive_reason: 'private example' })
    io.rpcData = { already_archived: false, failed_switch_request_ids: ['switch-1', 'switch-2'] }
    await expect(actions.archiveCustomerAction(idle, data)).resolves.toMatchObject({ status: 'success' })
    io.rpcData = { already_archived: true, failed_switch_request_ids: [] }
    await expect(actions.archiveCustomerAction(idle, data)).resolves.toMatchObject({ status: 'success' })
    expect(logUsageEvent).toHaveBeenCalledTimes(2)
    expect(logUsageEvent).toHaveBeenCalledWith({
      companyId: 'company-a', actorUserId: 'actor-a', entityType: 'customer',
      eventKey: 'customer.archived', actionLabel: 'Kund arkiverad', source: 'customer_card',
      billable: false, billingUnit: 'audit_only',
    })
    expect(logUsageEvent).toHaveBeenCalledWith(expect.objectContaining({
      eventKey: 'switch.cancelled', companyId: 'company-a', customerId: 'cust-1', billableQuantity: 2,
    }))
    expect(logAdminActionAndUsage).not.toHaveBeenCalled()
  })

  it('counts a confirmed test deletion once without retaining customer details or retrying on a statistics failure', async () => {
    io.rpcData = { deleted: true }
    vi.mocked(logUsageEvent).mockResolvedValueOnce({ ok: false, errorCode: null, errorMessage: 'unavailable' })
    await expect(actions.deleteCustomerForRecreateAction(idle, form({
      customer_id: 'cust-1', confirm_delete: 'RADERA', company_id: 'other', actor_user_id: 'other',
    }))).rejects.toThrow('NEXT_REDIRECT')
    expect(io.rpc).toHaveLength(1)
    expect(logUsageEvent).toHaveBeenCalledExactlyOnceWith({
      companyId: 'company-a', actorUserId: 'platform-actor', entityType: 'customer',
      eventKey: 'customer.deleted_test', actionLabel: 'Testkund raderad', source: 'customer_card',
      billable: false, billingUnit: 'audit_only',
    })
    expect(logAdminActionAndUsage).not.toHaveBeenCalled()
  })

  it('does not count missing or ambiguous receipts, even when the RPC reports no error', async () => {
    for (const receipt of [null, {}, { already_archived: 'false', deleted: 'true' }, { deleted: false }]) {
      io.rpcData = receipt
      await actions.archiveCustomerAction(idle, form({ customer_id: 'cust-1', confirm_archive: 'ARKIVERA' }))
      await expect(actions.deleteCustomerForRecreateAction(idle, form({ customer_id: 'cust-1', confirm_delete: 'RADERA' }))).rejects.toThrow('NEXT_REDIRECT')
    }
    expect(logUsageEvent).not.toHaveBeenCalled()
  })

  it('never counts denied or unconfirmed lifecycle changes', async () => {
    io.rpcData = { already_archived: false, deleted: true }
    expect(await actions.archiveCustomerAction(idle, form({ customer_id: 'cust-1', confirm_archive: 'arkivera' }))).toMatchObject({ code: 'confirm_mismatch' })
    expect(await actions.deleteCustomerForRecreateAction(idle, form({ customer_id: 'cust-1', confirm_delete: 'radera' }))).toMatchObject({ code: 'confirm_mismatch' })
    expect(io.rpc).toEqual([])
    io.rpcError = { message: 'customer_delete_protected_history' }
    expect(await actions.archiveCustomerAction(idle, form({ customer_id: 'cust-1', confirm_archive: 'ARKIVERA' }))).toMatchObject({ status: 'error' })
    expect(await actions.deleteCustomerForRecreateAction(idle, form({ customer_id: 'cust-1', confirm_delete: 'RADERA' }))).toMatchObject({ code: 'protected_history' })
    expect(logUsageEvent).not.toHaveBeenCalled()
  })

  it('requires platform admin before delegating the delete graph to gridex_delete_test_customer_v1', async () => {
    io.rpcError = { message: 'customer_delete_protected_history' }
    const state = await actions.deleteCustomerForRecreateAction(idle, form({ customer_id: 'cust-1', confirm_delete: 'RADERA' }))
    expect(state).toEqual({ status: 'error', code: 'protected_history', message: 'Kunden kunde inte raderas. Kunden har historik och ska arkiveras i stället.' })
    expect(io.calls.indexOf('requirePlatformAdminActionAccess')).toBe(0)
    expect(io.calls).toContain('rpc:gridex_delete_test_customer_v1')
    expect(io.rpc).toEqual([{ name: 'gridex_delete_test_customer_v1', args: { p_company_id: 'company-a', p_customer_id: 'cust-1', p_actor_user_id: 'platform-actor' } }])
  })

  it('refuses delete without confirmation or company and performs no RPC', async () => {
    expect(await actions.deleteCustomerForRecreateAction(idle, form({ customer_id: 'cust-1', confirm_delete: 'radera' }))).toMatchObject({ code: 'confirm_mismatch' })
    io.companyId = null
    expect(await actions.deleteCustomerForRecreateAction(idle, form({ customer_id: 'cust-1', confirm_delete: 'RADERA' }))).toMatchObject({ code: 'missing_company' })
    expect(io.rpc).toEqual([])
  })

  it('maps non-test-data refusal and redirects only to admin paths after a committed delete', async () => {
    io.rpcError = { message: 'customer_delete_requires_test_data' }
    expect(await actions.deleteCustomerForRecreateAction(idle, form({ customer_id: 'cust-1', confirm_delete: 'RADERA' }))).toMatchObject({ code: 'not_test_data' })
    io.rpcError = null
    await expect(actions.deleteCustomerForRecreateAction(idle, form({ customer_id: 'cust-1', confirm_delete: 'RADERA', return_to: 'https://evil.example/' }))).rejects.toThrow('NEXT_REDIRECT')
    expect(io.redirectTo).toBe('/admin/customers')
  })

  it('checks tenant access before archiving the whole graph in gridex_archive_customer_v1 and fails on RPC error', async () => {
    io.rpcData = { already_archived: false, failed_switch_request_ids: [] }
    const ok = await actions.archiveCustomerAction(idle, form({ customer_id: 'cust-1', confirm_archive: 'ARKIVERA' }))
    expect(ok).toMatchObject({ status: 'success' })
    expect(io.calls.indexOf('assertUserCanOperateCompany:company-a')).toBeLessThan(io.calls.indexOf('rpc:gridex_archive_customer_v1'))
    expect(io.rpc).toEqual([{ name: 'gridex_archive_customer_v1', args: { p_company_id: 'company-a', p_customer_id: 'cust-1', p_actor_user_id: 'actor-a', p_reason: 'Arkiverad via kundkort.' } }])

    io.rpc = []; io.rpcError = { message: 'boom' }
    const failed = await actions.archiveCustomerAction(idle, form({ customer_id: 'cust-1', confirm_archive: 'ARKIVERA' }))
    expect(failed).toMatchObject({ status: 'error', code: 'unexpected' })
    expect(io.rpc).toHaveLength(1)
  })

  it.each(['reject', 'throw'] as const)('never calls gridex_delete_test_customer_v1 when the platform-admin guard %ss', async (mode) => {
    io.platformGuard = mode
    const pending = actions.deleteCustomerForRecreateAction(idle, form({ customer_id: 'cust-1', confirm_delete: 'RADERA' }))
    // A plain denial becomes an error state; a guard redirect propagates.
    if (mode === 'reject') await expect(pending).resolves.toMatchObject({ status: 'error' })
    else await expect(pending).rejects.toThrow('NEXT_REDIRECT')
    expect(io.calls).toEqual(['requirePlatformAdminActionAccess'])
    expect(io.rpc).toEqual([])
  })

  it('never calls gridex_archive_customer_v1 when the tenant access check rejects', async () => {
    io.tenantGuardRejects = true
    const result = await actions.archiveCustomerAction(idle, form({ customer_id: 'cust-1', confirm_archive: 'ARKIVERA' }))
    expect(result).toMatchObject({ status: 'error' })
    expect(io.calls).toContain('assertUserCanOperateCompany:company-a')
    expect(io.calls).not.toContain('rpc:gridex_archive_customer_v1')
    expect(io.rpc).toEqual([])
  })
})
