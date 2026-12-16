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
vi.mock('@/lib/operations/batch2cAutomation', () => ({
  createCasesForBatch2CQueues: async () => ({}),
  runBatch2CPeriodMotor: async () => ({}),
  resolveBatch2CQueueItem: async (input: { companyId: string }) => {
    io.reached.push(`resolveBatch2CQueueItem:${input.companyId}`)
    throw new Error(POST_GUARD)
  },
}))
vi.mock('@/lib/supabase/service', () => {
  // Rows the actions read before their guard; every other call is a post-guard write.
  const preGuardRows: Record<string, unknown> = {
    website_customer_applications: { id: 'app-1', company_id: COMPANY_A, status: 'needs_information', payload: {}, timeline: [], audit_log: [] },
    customers: { id: 'customer-1', company_id: COMPANY_A, customer_number: '1', full_name: 'Synthetic', company_name: null, email: null, status: 'active' },
  }
  const stop = (what: string) => {
    io.reached.push(what)
    throw new Error(POST_GUARD)
  }
  const query = (table: string): unknown => new Proxy({}, {
    get: (_, key) => {
      if (key === 'then') {
        return (resolve: (value: unknown) => void, reject: (error: unknown) => void) => {
          if (table in preGuardRows) return resolve({ data: preGuardRows[table], error: null })
          try { stop(`from:${table}`) } catch (error) { reject(error) }
        }
      }
      return () => query(table)
    },
  })
  return {
    supabaseService: {
      from: (table: string) => query(table),
      rpc: async (name: string) => stop(`rpc:${name}`),
    },
  }
})

const controlTower = await import('@/app/admin/controltower/actions')
const websiteApplications = await import('@/app/admin/website-applications/actions')
const duplicates = await import('@/app/admin/customers/duplicates/actions')
const consolidatedInvoice = await import('@/lib/billing/consolidatedInvoiceAdmin')

type Actor = { role?: string; platform?: boolean; selected?: string; memberships: Membership[] }

const member = (membershipRole: string, companyStatus = 'active'): Membership[] => [{ companyId: COMPANY_A, membershipRole, companyStatus }]

/** Each actor acts on a record of company A. */
const ACTORS: Record<string, Actor> = {
  'operations_agent (handläggare)': { role: 'operations_agent', memberships: member('operations') },
  'customer_service_agent (kundtjänst)': { role: 'customer_service_agent', memberships: member('support') },
  'customer_service_manager (kundtjänstchef)': { role: 'customer_service_manager', memberships: member('support') },
  'pricing_approver (lacks the permission)': { role: 'pricing_approver', memberships: member('member') },
  'company_admin (admin membership)': { role: 'company_admin', memberships: member('company_admin') },
  'operations_agent with a viewer membership': { role: 'operations_agent', memberships: member('viewer') },
  'operations_agent whose membership is suspended': { role: 'operations_agent', memberships: [] },
  'operations_agent in a paused company': { role: 'operations_agent', memberships: member('operations', 'paused') },
  'operations_agent of another company': { role: 'operations_agent', selected: COMPANY_B, memberships: [{ companyId: COMPANY_B, membershipRole: 'operations', companyStatus: 'active' }] },
  'operations_agent of A, working in B': { role: 'operations_agent', selected: COMPANY_B, memberships: [...member('operations'), { companyId: COMPANY_B, membershipRole: 'operations', companyStatus: 'active' }] },
  'platform admin': { platform: true, memberships: [] },
}

function signIn(actor: Actor) {
  io.platform = actor.platform === true
  io.roles = actor.role ? [actor.role] : ['super_admin']
  io.permissions = actor.role ? getRoleProfilePermissions(actor.role) : []
  io.selected = actor.selected ?? (actor.platform ? '' : COMPANY_A)
  io.memberships = actor.memberships
  io.reached = []
}

async function attempt(run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run()
  } catch {
    // Denied by a guard, redirected, or stopped at the first post-guard write.
  }
  return io.reached.length > 0
}

function form(values: Record<string, string>): FormData {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}

beforeEach(() => signIn(ACTORS['platform admin']))

/** x = the action gets past its guards, . = denied. Same actor order as ACTORS. */
function expected(cells: string): Record<string, boolean> {
  const parts = cells.trim().split(/\s+/)
  const names = Object.keys(ACTORS)
  if (parts.length !== names.length) throw new Error(`expected ${names.length} cells`)
  return Object.fromEntries(names.map((name, index) => [name, parts[index] === 'x']))
}

const ACTIONS: Array<{ name: string; run: () => Promise<unknown>; expected: Record<string, boolean> }> = [
  {
    // CONTROL_TOWER_ROW_ACCESS: cases.write, metering.write, billing_underlay.export or partner_exports.write.
    name: 'Control Tower: resolve a queue row',
    run: () => controlTower.resolveControlTowerQueueItemAction(form({ company_id: COMPANY_A, queue_type: 'missing_meter_values', source_id: 'row-1' })),
    //               DH KT KC PG BA viewer suspended paused other A-in-B platform
    expected: expected('x  x  x  .  x  .      .         .      .     .      x'),
  },
  {
    // customers.write, switching.write, metering.write or poa.write.
    name: 'Website application: save the review',
    run: () => websiteApplications.updateWebsiteApplicationReviewAction(form({ application_id: 'app-1' })),
    expected: expected('x  .  x  .  x  .      .         .      .     .      x'),
  },
  {
    name: 'Consolidated invoice: approve the draft',
    run: () => consolidatedInvoice.approveConsolidatedInvoiceDraftForAdmin({ invoiceId: INVOICE, reviewHash: REVIEW_HASH }),
    // billing_underlay.export: customer service does not hold it.
    expected: expected('x  .  .  .  x  .      .         .      .     .      x'),
  },
  {
    name: 'Duplicates: merge customers',
    run: () => duplicates.mergeCustomersAction(form({ primaryCustomerId: 'customer-1', sourceCustomerIds: 'customer-2', reason: 'Dubblett' })),
    expected: expected('x  .  x  .  x  .      .         .      .     .      x'),
  },
]

for (const action of ACTIONS) {
  describe(action.name, () => {
    for (const [actorName, actor] of Object.entries(ACTORS)) {
      it(`${actorName}: ${action.expected[actorName] ? 'allowed' : 'denied'}`, async () => {
        signIn(actor)
        expect(await attempt(action.run)).toBe(action.expected[actorName])
      })
    }
  })
}
