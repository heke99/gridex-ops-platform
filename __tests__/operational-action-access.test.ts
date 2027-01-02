// H33 (F006): staff actions for case handlers and customer service require the action's own
// permission plus an active membership in a writable company — not an admin membership.
// Calls the real actions and the real guards (lib/admin/guards.ts). Only the request ports are
// in-memory doubles: Supabase auth + canonical tenant context, the membership lookup, the
// service client and Next's redirect. A call that gets past the guard reaches the first
// service-client write, which records it and stops.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getRoleProfilePermissions } from '@/lib/admin/accessModel'

const USER = '00000000-0000-4000-8000-0000000000a1'
const COMPANY_A = '00000000-0000-4000-8000-0000000000c1'
const COMPANY_B = '00000000-0000-4000-8000-0000000000c2'
const INVOICE = '00000000-0000-4000-8000-0000000000e1'
const REVIEW_HASH = 'a'.repeat(64)

type Membership = { companyId: string; membershipRole: string; companyStatus: string }

const io = vi.hoisted(() => ({
  platform: false,
  roles: [] as string[],
  permissions: [] as string[],
  selected: '' as string,
  memberships: [] as Membership[],
  reached: [] as string[],
  // Open rows of gridex_batch_2c_drift_queue_v (pre-guard read of the stored queue type).
  queue: [] as Array<{ company_id: string; source_id: string; queue_type: string }>,
  // Results for post-guard service writes by table; a table without a result stops the action.
  writes: {} as Record<string, { data: unknown; error: unknown }>,
}))

class RedirectSignal extends Error {
  constructor(readonly url: string) {
    super(`redirect:${url}`)
  }
}

const POST_GUARD = 'post-guard write reached'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }))
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (io.selected ? { value: io.selected } : undefined), getAll: () => [] }),
  headers: async () => new Headers(),
}))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new RedirectSignal(url)
  },
  unstable_rethrow: (error: unknown) => {
    if (error instanceof RedirectSignal) throw error
  },
  notFound: () => {
    throw new Error('notFound')
  },
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: USER, email: 'staff@example.invalid' } }, error: null }) },
    rpc: async (name: string) => {
      if (name !== 'canonical_authenticated_tenant_context') throw new Error(`undeclared RPC ${name}`)
      return {
        data: {
          authorized: true,
          user_id: USER,
          user_email: 'staff@example.invalid',
          is_platform_admin: io.platform,
          selected_company_id: io.selected || null,
          roles: io.roles,
          permissions: io.permissions,
        },
        error: null,
      }
    },
  }),
}))
vi.mock('@/lib/tenant/scope', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listOperationalCompaniesForUser: async () => io.memberships.map((membership) => ({
    ...membership,
    companyName: 'Synthetic',
    companySlug: null,
    orgNumber: null,
    status: 'active',
  })),
  requireOperationalCompanyId: async () => COMPANY_A,
}))
vi.mock('@/lib/tenant/governance', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  // Called only after an action's guard: record that the guard let the actor through.
  requireCompanyOperationalForWrites: async (companyId: string) => {
    io.reached.push(`governance:${companyId}`)
    return { id: companyId, status: 'active' }
  },
}))
vi.mock('@/lib/cis/db-data', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  updatePartnerExportStatus: async (input: { exportId: string }) => {
    io.reached.push(`write:partner_exports:${input.exportId}`)
  },
}))
vi.mock('@/lib/supabase/service', () => {
  // Rows the actions read before their guard; every other call is a post-guard write.
  const preGuardRows: Record<string, unknown> = {
    website_customer_applications: { id: 'app-1', company_id: COMPANY_A, status: 'needs_information', payload: {}, timeline: [], audit_log: [] },
    customers: { id: 'customer-1', company_id: COMPANY_A, customer_number: '1', full_name: 'Synthetic', company_name: null, email: null, status: 'active' },
  }
  const query = (table: string, filters: Array<[string, unknown]> = [], mode = 'select'): unknown => new Proxy({}, {
    get: (_, key) => {
      if (key === 'then') {
        return (resolve: (value: unknown) => void, reject: (error: unknown) => void) => {
          if (table === 'gridex_batch_2c_drift_queue_v') {
            const rows = io.queue.filter((row) => filters.every(([column, value]) => row[column as keyof typeof row] === value))
            return resolve({ data: rows, error: null })
          }
          if (table in preGuardRows) return resolve({ data: preGuardRows[table], error: null })
          const id = filters.find(([column]) => column === 'id')?.[1]
          io.reached.push(`${mode === 'select' ? 'read' : 'write'}:${table}${id ? `:${id}` : ''}`)
          if (table in io.writes) return resolve(io.writes[table])
          reject(new Error(POST_GUARD))
        }
      }
      return (...args: unknown[]) => {
        if (key === 'eq') return query(table, [...filters, [String(args[0]), args[1]]], mode)
        if (key === 'update' || key === 'insert' || key === 'upsert' || key === 'delete') return query(table, filters, String(key))
        return query(table, filters, mode)
      }
    },
  })
  return {
    supabaseService: {
      from: (table: string) => query(table),
      rpc: async (name: string) => {
        io.reached.push(`rpc:${name}`)
        throw new Error(POST_GUARD)
      },
    },
  }
})

const controlTower = await import('@/app/admin/controltower/actions')
const websiteApplications = await import('@/app/admin/website-applications/actions')
const duplicates = await import('@/app/admin/customers/duplicates/actions')
const consolidatedInvoice = await import('@/lib/billing/consolidatedInvoiceAdmin')

type Actor = { role?: string; platform?: boolean; selected?: string; memberships: Membership[] }

const member = (membershipRole: string, companyStatus = 'active'): Membership[] => [{ companyId: COMPANY_A, membershipRole, companyStatus }]

function signIn(actor: Actor) {
  io.platform = actor.platform === true
  io.roles = actor.role ? [actor.role] : ['super_admin']
  io.permissions = actor.role ? getRoleProfilePermissions(actor.role) : []
  io.selected = actor.selected ?? (actor.platform ? '' : COMPANY_A)
  io.memberships = actor.memberships
  io.reached = []
}

let lastRedirect = ''
/** The redirect's query string as plain text (status and message). */
const redirectText = () => [...new URLSearchParams(lastRedirect.split('?')[1] ?? '').entries()].map(([key, value]) => `${key}=${value}`).join('&')
async function attempt(run: () => Promise<unknown>): Promise<void> {
  lastRedirect = ''
  try {
    await run()
  } catch (error) {
    // Denied by a guard, redirected, or stopped at the first post-guard write.
    if (error instanceof RedirectSignal) lastRedirect = error.url
  }
}

function form(values: Record<string, string>): FormData {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}

/** One open queue row per resolvable Control Tower queue type, all in company A. */
const QUEUE_ROWS = {
  metering_period_gap: { source: 'gap-1', table: 'metering_period_gaps' },
  partner_export: { source: 'export-1', table: 'partner_exports' },
  customer_case: { source: 'case-1', table: 'customer_cases' },
  external_contract_intake: { source: 'intake-1', table: 'external_contract_intakes' },
} as const
type QueueType = keyof typeof QUEUE_ROWS

beforeEach(() => {
  signIn({ platform: true, memberships: [] })
  io.queue = Object.entries(QUEUE_ROWS).map(([queueType, row]) => ({ company_id: COMPANY_A, source_id: row.source, queue_type: queueType }))
  io.writes = {
    metering_period_gaps: { data: { id: 'gap-1' }, error: null },
    partner_exports: { data: { customer_id: 'customer-1', status: 'failed' }, error: null },
    customer_cases: { data: { id: 'case-1' }, error: null },
    external_contract_intakes: { data: { id: 'intake-1' }, error: null },
    operations_automation_runs: { data: null, error: null },
  }
})

const resolveQueueRow = (queueType: QueueType, overrides: Record<string, string> = {}) =>
  controlTower.resolveControlTowerQueueItemAction(form({ company_id: COMPANY_A, queue_type: queueType, source_id: QUEUE_ROWS[queueType].source, ...overrides }))

/** The real resolveBatch2CQueueItem branch for the queue type ran its write. */
const queueBranchRan = (queueType: QueueType) => io.reached.some((step) => step.startsWith(`write:${QUEUE_ROWS[queueType].table}`) || step.startsWith(`read:${QUEUE_ROWS[queueType].table}`))

type Action = { name: string; run: () => Promise<unknown>; passed: () => boolean }

const ACTIONS: Action[] = [
  ...(Object.keys(QUEUE_ROWS) as QueueType[]).map((queueType) => ({
    name: `Control Tower ${queueType}`,
    run: () => resolveQueueRow(queueType),
    passed: () => queueBranchRan(queueType),
  })),
  {
    name: 'Website application review',
    run: () => websiteApplications.updateWebsiteApplicationReviewAction(form({ application_id: 'app-1' })),
    passed: () => io.reached.length > 0,
  },
  {
    name: 'Website application create customer',
    run: () => websiteApplications.createCustomerFromWebsiteApplicationAction(form({ application_id: 'app-1' })),
    passed: () => io.reached.length > 0,
  },
  {
    name: 'Consolidated invoice approve',
    run: () => consolidatedInvoice.approveConsolidatedInvoiceDraftForAdmin({ invoiceId: INVOICE, reviewHash: REVIEW_HASH }),
    passed: () => io.reached.length > 0,
  },
  {
    name: 'Duplicates merge',
    run: () => duplicates.mergeCustomersAction(form({ primaryCustomerId: 'customer-1', sourceCustomerIds: 'customer-2', reason: 'Dubblett' })),
    passed: () => io.reached.length > 0,
  },
]

/**
 * All 16 role profiles, each with its recommended company membership (COMPANY_USER_ROLE_OPTIONS),
 * acting on records of company A. x = allowed, . = denied, in ACTIONS order:
 *   gap  = Control Tower metering_period_gap (metering.write)
 *   exp  = Control Tower partner_export (partner_exports.write)
 *   case = Control Tower customer_case (cases.write)
 *   ext  = Control Tower external_contract_intake (customers.write)
 *   rev  = website review (customers/switching/metering/poa .write)
 *   new  = website create customer (customers.write or customers.register)
 *   inv  = consolidated invoice (billing_underlay.export)
 *   dup  = duplicates merge (customers.write + masterdata.read)
 */
const ROLE_MATRIX: Array<[role: string, membership: string, cells: string]> = [
  //                                           gap exp case ext rev new inv dup
  ['super_admin (platform admin)', '', '         x   x   x    x   x   x   x   x'],
  ['white_label_platform_admin', 'member', '     .   .   .    .   .   .   .   .'],
  ['company_admin', 'company_admin', '           x   x   x    x   x   x   x   x'],
  ['admin', 'admin', '                           x   x   x    x   x   x   x   x'],
  ['operations_manager', 'operations', '        x   x   .    x   x   x   x   x'],
  ['operations_agent', 'operations', '          x   x   .    x   x   x   x   x'],
  ['customer_service_manager', 'support', '   .   .   x    x   x   x   .   x'],
  ['customer_service_agent', 'support', '     .   .   x    .   .   x   .   .'],
  ['pricing_manager', 'member', '             .   .   .    .   .   .   .   .'],
  ['pricing_approver', 'viewer', '            .   .   .    .   .   .   .   .'],
  ['compliance_manager', 'viewer', '          .   .   .    .   .   .   .   .'],
  ['sales_manager', 'member', '               .   .   x    x   x   x   .   .'],
  ['partner_manager', 'member', '             .   x   .    .   .   .   .   .'],
  ['finance_readonly', 'viewer', '            .   .   .    .   .   .   .   .'],
  ['executive_readonly', 'viewer', '          .   .   .    .   .   .   .   .'],
  ['partner_api_user', 'member', '            .   .   .    .   .   .   .   .'],
]

describe('role matrix: 16 roles with their recommended membership', () => {
  for (const [label, membership, cells] of ROLE_MATRIX) {
    const parts = cells.trim().split(/\s+/)
    if (parts.length !== ACTIONS.length) throw new Error(`${label}: expected ${ACTIONS.length} cells`)
    const role = label.split(' ')[0]
    const actor: Actor = role === 'super_admin' ? { platform: true, memberships: [] } : { role, memberships: member(membership) }
    ACTIONS.forEach((action, index) => {
      const allowed = parts[index] === 'x'
      it(`${label} → ${action.name}: ${allowed ? 'allowed' : 'denied'}`, async () => {
        signIn(actor)
        await attempt(action.run)
        expect(action.passed()).toBe(allowed)
        if (!allowed) expect(io.reached).toEqual([])
      })
    })
  }
})

/** Membership and company edge cases, with the admin profile (holds every permission involved). */
const EDGE_ACTORS: Array<[label: string, actor: Actor, allowed: boolean]> = [
  ['admin profile, operations membership (positive control)', { role: 'admin', memberships: member('operations') }, true],
  ['admin profile, raw support membership (normalises to customer_service_agent)', { role: 'admin', memberships: member('support') }, true],
  ['admin profile, member membership', { role: 'admin', memberships: member('member') }, true],
  ['admin profile, viewer membership', { role: 'admin', memberships: member('viewer') }, false],
  ['admin profile, finance_readonly membership', { role: 'admin', memberships: member('finance_readonly') }, false],
  ['admin profile, finance membership (normalises to finance_readonly)', { role: 'admin', memberships: member('finance') }, false],
  ['admin profile, ekonomi membership (normalises to finance_readonly)', { role: 'admin', memberships: member('ekonomi') }, false],
  ['admin profile, membership suspended (not listed as active)', { role: 'admin', memberships: [] }, false],
  ['admin profile, company paused', { role: 'admin', memberships: member('operations', 'paused') }, false],
  ['admin profile, selected company paused while another company is active', {
    role: 'admin',
    memberships: [...member('operations', 'paused'), { companyId: COMPANY_B, membershipRole: 'operations', companyStatus: 'active' }],
  }, false],
  ['admin profile, member of another company only', { role: 'admin', selected: COMPANY_B, memberships: [{ companyId: COMPANY_B, membershipRole: 'operations', companyStatus: 'active' }] }, false],
  ['admin profile, member of A working in B', { role: 'admin', selected: COMPANY_B, memberships: [...member('operations'), { companyId: COMPANY_B, membershipRole: 'operations', companyStatus: 'active' }] }, false],
]

describe('membership and company edge cases', () => {
  for (const [label, actor, allowed] of EDGE_ACTORS) {
    for (const action of ACTIONS) {
      it(`${label} → ${action.name}: ${allowed ? 'allowed' : 'denied'}`, async () => {
        signIn(actor)
        await attempt(action.run)
        expect(action.passed()).toBe(allowed)
        if (!allowed) expect(io.reached).toEqual([])
      })
    }
  }
})

describe('Control Tower uses the stored queue type, never the form type', () => {
  it('customer_service_agent cannot resolve a metering gap', async () => {
    signIn({ role: 'customer_service_agent', memberships: member('support') })
    await attempt(() => resolveQueueRow('metering_period_gap'))
    expect(io.reached).toEqual([])
  })
  it('customer_service_agent cannot pass a metering gap off as a customer case', async () => {
    signIn({ role: 'customer_service_agent', memberships: member('support') })
    await attempt(() => resolveQueueRow('customer_case', { source_id: QUEUE_ROWS.metering_period_gap.source }))
    expect(io.reached).toEqual([])
    expect(redirectText()).toContain('status=error')
  })
  it('sales_manager cannot requeue a partner export or resolve a metering gap', async () => {
    signIn({ role: 'sales_manager', memberships: member('member') })
    await attempt(() => resolveQueueRow('partner_export'))
    await attempt(() => resolveQueueRow('metering_period_gap'))
    expect(io.reached).toEqual([])
  })
  it('partner_manager cannot close a customer case or a metering gap', async () => {
    signIn({ role: 'partner_manager', memberships: member('member') })
    await attempt(() => resolveQueueRow('customer_case'))
    await attempt(() => resolveQueueRow('metering_period_gap'))
    expect(io.reached).toEqual([])
  })
  it('operations_agent cannot close a customer case, nor relabel it as a metering gap', async () => {
    signIn({ role: 'operations_agent', memberships: member('operations') })
    await attempt(() => resolveQueueRow('customer_case'))
    await attempt(() => resolveQueueRow('metering_period_gap', { source_id: QUEUE_ROWS.customer_case.source }))
    expect(io.reached).toEqual([])
  })
  it('refuses a row that is not in the company queue without writing', async () => {
    signIn({ role: 'admin', memberships: member('operations') })
    io.queue = []
    await attempt(() => resolveQueueRow('metering_period_gap'))
    expect(io.reached).toEqual([])
    expect(redirectText()).toContain('finns inte längre i driftkön')
  })
  it('refuses a queue row of another company', async () => {
    signIn({ role: 'admin', memberships: member('operations') })
    io.queue = [{ company_id: COMPANY_B, source_id: 'case-1', queue_type: 'customer_case' }]
    await attempt(() => resolveQueueRow('customer_case'))
    expect(io.reached).toEqual([])
  })
  it('refuses a queue type that cannot be resolved here, even when the row exists', async () => {
    signIn({ role: 'admin', memberships: member('operations') })
    io.queue = [{ company_id: COMPANY_A, source_id: 'item-1', queue_type: 'billing_export_item' }]
    await attempt(() => controlTower.resolveControlTowerQueueItemAction(form({ company_id: COMPANY_A, queue_type: 'billing_export_item', source_id: 'item-1' })))
    expect(io.reached).toEqual([])
    expect(redirectText()).toContain('status=error')
  })
})

describe('Control Tower reports a write that changed no row', () => {
  for (const queueType of ['customer_case', 'external_contract_intake'] as const) {
    it(`${queueType}: no matching row in the company is an error, not "handled"`, async () => {
      signIn({ role: 'admin', memberships: member('operations') })
      io.writes[QUEUE_ROWS[queueType].table] = { data: null, error: null }
      await attempt(() => resolveQueueRow(queueType))
      expect(io.reached).toContain(`write:${QUEUE_ROWS[queueType].table}:${QUEUE_ROWS[queueType].source}`)
      expect(io.reached).not.toContain('write:operations_automation_runs')
      expect(redirectText()).toContain('status=error')
      expect(redirectText()).toContain('inte längre tillgängligt')
    })
    it(`${queueType}: a database error is reported as an error`, async () => {
      signIn({ role: 'admin', memberships: member('operations') })
      io.writes[QUEUE_ROWS[queueType].table] = { data: null, error: { message: 'synthetic failure' } }
      await attempt(() => resolveQueueRow(queueType))
      expect(io.reached).not.toContain('write:operations_automation_runs')
      expect(redirectText()).toContain('status=error')
    })
    it(`${queueType}: an updated row is reported as handled and audited`, async () => {
      signIn({ role: 'admin', memberships: member('operations') })
      await attempt(() => resolveQueueRow(queueType))
      expect(io.reached).toContain('write:operations_automation_runs')
      expect(redirectText()).toContain('status=success')
    })
  }
})

// r4456: 24.3. Stop at input validation before any file processing or writes.
describe('24.3 Ediel sidhandlingar i det valda bolaget', () => {
  for (const [label, role, membership] of [
    ['personal', 'operations_agent', 'operations'],
    ['bolagsadministratör', 'company_admin', 'company_admin'],
    ['upphört medlemskap', 'company_admin', ''],
  ] as const) {
    const actor = { role, memberships: membership ? member(membership) : [] }
    it(label + ' – BI-lista', async () => {
      const { inspectBi } = await import('@/app/admin/ediel/bi-list/actions')
      signIn(actor)
      const result = inspectBi(COMPANY_A, null, new FormData())
      if (membership) await expect(result).resolves.toEqual({ error: 'Välj en BI-fil på högst 10 MiB.' })
      else await expect(result).rejects.toThrow('Bolaget är pausat eller inte operativt')
      expect(io.reached).toEqual([])
    })
    it(label + ' – transportkontroll', async () => {
      const { registerReview } = await import('@/app/admin/ediel/transportkontroller/actions')
      signIn(actor)
      // Administratörens roll har rätten, personalens har den inte. Utan rätten stoppas alltid kontrollen.
      expect(io.permissions.includes('communication.write')).toBe(role === 'company_admin')
      io.permissions = io.permissions.filter(key => key !== 'communication.write')
      await expect(registerReview(COMPANY_A, null, new FormData())).rejects.toThrow(membership ? 'Forbidden' : 'Bolaget är pausat eller inte operativt')
      io.permissions = [...io.permissions, 'communication.write']
      await expect(registerReview(COMPANY_A, null, new FormData())).rejects.toThrow(
        membership ? 'Ange miljö och referens' : 'Bolaget är pausat eller inte operativt',
      )
      expect(io.reached).toEqual([])
    })
  }
})
