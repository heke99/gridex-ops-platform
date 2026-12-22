// Operator flow for customer match review cases: the real server action, page and
// list run with the real guards (lib/admin/guards.ts) against the real SQL in
// PGlite (decision migration 20261222120000 and the onboarding functions). Only the
// request ports are doubles: Supabase auth + canonical tenant context, the
// membership lookup, cookies, Next's redirect/revalidation, the link component
// and the page header. Review cases are opened by the real public intake.
// Synthetic ids, no personal data.
import type { PGlite } from '@electric-sql/pglite'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { getRoleProfilePermissions } from '@/lib/admin/accessModel'
import {
  createMatchReviewDatabase,
  createServiceClient,
  syntheticFacilityId,
  syntheticOfferView,
  type ServiceLog,
} from './helpers/customerMatchReviewDatabase'
import { installPortalTables } from './helpers/portalAccessDatabase'

type Row = Record<string, unknown>
type Membership = { companyId: string; membershipRole: string; companyStatus: string }

const COMPANY = '00000000-0000-4000-8000-0000000005a0'
const OTHER_COMPANY = '00000000-0000-4000-8000-0000000005b0'
const EXISTING = '00000000-0000-4000-8000-0000000005c1'
const SECOND_MATCH = '00000000-0000-4000-8000-0000000005c2'
const FOREIGN = '00000000-0000-4000-8000-0000000005c3'
const USER = '00000000-0000-4000-8000-0000000005d1'
const OFFER_ID = '00000000-0000-4000-8000-0000000005e1'
const PERSONAL_NUMBER = '19121212-1212'
const ORG_NUMBER = '556677-8899'

const io = vi.hoisted(() => ({
  client: null as null | { from: (table: string) => unknown; rpc: (name: string, args?: Record<string, unknown>) => Promise<unknown> },
  platform: false,
  selected: '' as string,
  permissions: [] as string[],
  roles: [] as string[],
  memberships: [] as Membership[],
}))

class RedirectSignal extends Error {
  constructor(readonly url: string) {
    super(`redirect:${url}`)
  }
}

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
  notFound: () => {
    throw new Error('notFound')
  },
}))
vi.mock('next/link', () => ({ default: ({ children }: { children: unknown }) => children }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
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
}))
vi.mock('@/lib/external-contracts/publicFormRateLimit', () => ({ assertExternalContractRateLimit: async () => undefined }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => io.client!.from(table),
    rpc: (name: string, args?: Record<string, unknown>) => io.client!.rpc(name, args),
  },
}))
// The preflight matcher only adds audit metadata; the onboarding SQL decides.
vi.mock('@/lib/customers/matchingService', () => ({
  matchCustomerIdentity: async () => ({ customer: null, auditMetadata: { matcher: 'test' } }),
}))

const { createExternalContractIntake } = await import('@/lib/external-contracts/intake')
const { decideCustomerMatchReviewAction } = await import('@/app/admin/customers/match-reviews/actions')
const { listOpenCustomerMatchReviewCases } = await import('@/lib/customers/matchReviewCases')
const { default: CustomerMatchReviewsPage } = await import('@/app/admin/customers/match-reviews/page')

let db: PGlite
let log: ServiceLog
let sequence = 0

function actAs(role: string, company = COMPANY, options: { platform?: boolean } = {}) {
  io.platform = options.platform === true
  io.selected = company
  io.roles = [role]
  io.permissions = getRoleProfilePermissions(role)
  io.memberships = options.platform ? [] : [{ companyId: company, membershipRole: role, companyStatus: 'active' }]
}

async function submit(overrides: Row = {}) {
  sequence += 1
  return createExternalContractIntake({
    companySlug: 'synthetic-a', offerReference: 'OFFER-1', customerType: 'private',
    firstName: 'Formulär', lastName: 'Person', companyName: null, email: `formular-${sequence}@example.invalid`, phone: null,
    personalNumber: PERSONAL_NUMBER, orgNumber: null, facilityId: syntheticFacilityId(500 + sequence), meterPointId: null,
    street: 'Formulärgatan 1', postalCode: '11111', city: 'Stad', moveInDate: null, priceAreaCode: 'SE3', startType: null, requestedStartDate: null,
    ...overrides,
  })
}

async function openCase(overrides: Row = {}) {
  const intake = await submit(overrides)
  expect(intake).toMatchObject({ status: 'needs_review', customerId: null })
  return { intakeId: intake.intakeId, caseId: String(intake.caseId) }
}

function form(values: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}

function linkForm(caseId: string, extra: Record<string, string> = {}) {
  return form({
    companyId: COMPANY, caseId, decision: 'link_customer', selectedCustomerId: EXISTING,
    identityVerified: 'yes', reason: 'Kunden bekräftade sina uppgifter i telefon.', ...extra,
  })
}

/** Runs the action and returns where it sent the browser. */
async function submitDecision(data: FormData): Promise<string> {
  try {
    await decideCustomerMatchReviewAction(data)
  } catch (error) {
    if (error instanceof RedirectSignal) return error.url
    throw error
  }
  throw new Error('the action did not redirect')
}

const one = async (sql: string, params: unknown[] = []) => (await db.query<Row>(sql, params)).rows[0]
const reviewCase = (id: string) => one('SELECT status, resolution_type, resolved_customer_id, resolved_by, resolution_note FROM public.customer_match_review_cases WHERE id = $1', [id])
const intakeRow = (id: string) => one('SELECT status, created_customer_id, created_case_id FROM public.external_contract_intakes WHERE id = $1', [id])
const decisionAudit = async (caseId: string) => (await db.query<Row>(`SELECT company_id, actor_user_id, action, new_values, metadata
  FROM public.audit_logs WHERE entity_type = 'customer_match_review_case' AND entity_id = $1 AND action = 'customer_match_review_case.decided'
  ORDER BY created_at, id`, [caseId])).rows
const counts = () => one(`SELECT
  (SELECT count(*) FROM public.customers)::int customers,
  (SELECT count(*) FROM public.customer_sites)::int sites,
  (SELECT count(*) FROM public.customer_onboarding_applications)::int applications,
  (SELECT count(*) FROM public.customer_operation_tasks)::int tasks,
  (SELECT count(*) FROM public.customer_info_requests)::int info_requests`)
const decisionRpcs = () => log.rpcs.filter((call) => call.name === 'gridex_decide_customer_match_review_case_v1')

beforeAll(async () => {
  db = await createMatchReviewDatabase()
  await installPortalTables(db)
  const service = createServiceClient(db, syntheticOfferView(OFFER_ID))
  io.client = service.client
  log = service.log
  await db.query(`INSERT INTO public.companies(id, name, slug, status, production_status, live_approved_at)
    VALUES ($1, 'Synthetic A', 'synthetic-a', 'active', 'live', now()), ($2, 'Synthetic B', 'synthetic-b', 'active', 'live', now())`, [COMPANY, OTHER_COMPANY])
  await db.query(`INSERT INTO public.customers(id, company_id, status, customer_type, full_name, email, personal_number, org_number, customer_number) VALUES
    ($1, $4, 'active', 'private', 'Befintlig Kund', 'befintlig@example.invalid', '191212121212', NULL, 'C-001'),
    ($2, $4, 'active', 'business', 'Andra Träffen AB', 'ab@example.invalid', NULL, '5566778899', 'C-002'),
    ($3, $5, 'active', 'private', 'Annat Bolag', 'annat@example.invalid', '191212121212', NULL, 'C-900')`, [EXISTING, SECOND_MATCH, FOREIGN, COMPANY, OTHER_COMPANY])
}, 60000)

afterAll(async () => { await db?.close() })

beforeEach(() => {
  log.rpcs.length = 0
  actAs('operations_agent')
})

describe('who may decide', () => {
  it.each(['customer_service_agent', 'finance_readonly', 'executive_readonly', 'sales_manager'])('%s is refused before anything is read or written', async (role) => {
    const { caseId, intakeId } = await openCase()
    actAs(role)
    log.rpcs.length = 0

    await expect(decideCustomerMatchReviewAction(linkForm(caseId))).rejects.toThrow('Forbidden')

    expect(decisionRpcs()).toEqual([])
    expect(await reviewCase(caseId)).toMatchObject({ status: 'open' })
    expect(await intakeRow(intakeId)).toMatchObject({ status: 'needs_review', created_customer_id: null })
    expect(await decisionAudit(caseId)).toEqual([])
  })

  it('an operator of another company cannot submit for this company', async () => {
    const { caseId } = await openCase()
    actAs('operations_agent', OTHER_COMPANY)
    log.rpcs.length = 0

    await expect(decideCustomerMatchReviewAction(linkForm(caseId))).rejects.toThrow('Du saknar aktiv ändringsbehörighet för valt bolag.')
    expect(decisionRpcs()).toEqual([])
    expect(await reviewCase(caseId)).toMatchObject({ status: 'open' })
  })

  it('a case of another company is not found when submitted under the operator\'s own company', async () => {
    const { caseId } = await openCase()
    actAs('operations_agent', OTHER_COMPANY)

    for (const decision of ['link_customer', 'create_separate', 'reject']) {
      const url = await submitDecision(form({
        companyId: OTHER_COMPANY, caseId, decision, selectedCustomerId: decision === 'link_customer' ? FOREIGN : '',
        identityVerified: 'yes', reason: 'Försök från fel bolag.',
      }))
      expect(url).toBe('/admin/customers/match-reviews?fel=customer_match_review_case_not_found')
    }
    expect(await reviewCase(caseId)).toMatchObject({ status: 'open', resolved_by: null })
    expect(await decisionAudit(caseId)).toEqual([])
  })

  it('a platform admin acts only in the company selected in the workspace', async () => {
    const { caseId } = await openCase()
    actAs('platform_admin', OTHER_COMPANY, { platform: true })
    log.rpcs.length = 0

    await expect(decideCustomerMatchReviewAction(linkForm(caseId))).rejects.toThrow('Du saknar aktiv ändringsbehörighet för valt bolag.')
    expect(decisionRpcs()).toEqual([])
    expect(await reviewCase(caseId)).toMatchObject({ status: 'open' })
  })
})

describe('link to an existing customer', () => {
  it('links the application, writes the operator audit entry and sends the operator back with a confirmation', async () => {
    const { caseId, intakeId } = await openCase()
    const before = await counts()

    const url = await submitDecision(linkForm(caseId))

    expect(url).toBe('/admin/customers/match-reviews?klart=link_customer')
    expect(await reviewCase(caseId)).toEqual({
      status: 'resolved', resolution_type: 'link_customer', resolved_customer_id: EXISTING, resolved_by: USER,
      resolution_note: 'Kunden bekräftade sina uppgifter i telefon.',
    })
    expect(await intakeRow(intakeId)).toMatchObject({ status: 'needs_review', created_customer_id: EXISTING })
    expect(await counts()).toMatchObject({ customers: before.customers, applications: Number(before.applications) + 1 })
    expect(await decisionAudit(caseId)).toEqual([{
      company_id: COMPANY, actor_user_id: USER, action: 'customer_match_review_case.decided',
      new_values: { decision: 'link_customer', case_status: 'resolved', customer_id: EXISTING, intake_status: 'needs_review' },
      metadata: expect.objectContaining({
        decision: 'link_customer', reason: 'Kunden bekräftade sina uppgifter i telefon.', identity_verified: true,
        selected_customer_id: EXISTING, intake_id: intakeId, created_new_customer: false, replayed: false,
      }),
    }])
  })

  it('a double submit or a second operator changes nothing: no second customer, application or task', async () => {
    const { caseId, intakeId } = await openCase()
    expect(await submitDecision(linkForm(caseId))).toBe('/admin/customers/match-reviews?klart=link_customer')
    const before = await counts()
    const intakeBefore = await intakeRow(intakeId)

    const [first, second] = await Promise.all([submitDecision(linkForm(caseId)), submitDecision(linkForm(caseId))])

    expect([first, second]).toEqual(['/admin/customers/match-reviews?klart=link_customer', '/admin/customers/match-reviews?klart=link_customer'])
    expect(await counts()).toEqual(before)
    expect(await intakeRow(intakeId)).toEqual(intakeBefore)
    const audit = await decisionAudit(caseId)
    expect(audit.map((row) => (row.metadata as Row).replayed)).toEqual([false, true, true])
  })

  it('a different decision after the case is decided is refused with a plain explanation', async () => {
    const { caseId } = await openCase()
    await submitDecision(linkForm(caseId))
    const before = await counts()

    const url = await submitDecision(form({ companyId: COMPANY, caseId, decision: 'reject', reason: 'Ångrar mig.' }))

    expect(url).toBe('/admin/customers/match-reviews?fel=customer_match_review_case_already_decided')
    expect(await counts()).toEqual(before)
    expect(await reviewCase(caseId)).toMatchObject({ status: 'resolved', resolution_type: 'link_customer' })
  })

  it('needs the identity confirmation, a chosen candidate and a reason', async () => {
    const { caseId } = await openCase()
    log.rpcs.length = 0

    expect(await submitDecision(linkForm(caseId, { identityVerified: '' }))).toBe('/admin/customers/match-reviews?fel=match_review_identity_verification_required')
    expect(await submitDecision(linkForm(caseId, { selectedCustomerId: '' }))).toBe('/admin/customers/match-reviews?fel=match_review_customer_required')
    expect(await submitDecision(linkForm(caseId, { reason: '   ' }))).toBe('/admin/customers/match-reviews?fel=match_review_reason_required')
    expect(decisionRpcs()).toEqual([])
    expect(await submitDecision(linkForm(caseId, { selectedCustomerId: FOREIGN }))).toBe('/admin/customers/match-reviews?fel=selected_customer_not_in_tenant_candidate_set')
    expect(await reviewCase(caseId)).toMatchObject({ status: 'open' })
  })
})

describe('create a separate customer and reject', () => {
  it('a new customer with the same personnummer is refused with a plain explanation and the case stays open', async () => {
    const { caseId } = await openCase()
    const before = await counts()

    const url = await submitDecision(form({ companyId: COMPANY, caseId, decision: 'create_separate', reason: 'Annan person enligt kunden.' }))

    expect(url).toBe('/admin/customers/match-reviews?fel=customer_legal_identity_already_registered')
    expect(await counts()).toEqual(before)
    expect(await reviewCase(caseId)).toMatchObject({ status: 'open' })
    expect(await decisionAudit(caseId)).toEqual([])
  })

  it('reject cancels the application, creates nothing and is audited with the reason', async () => {
    const { caseId, intakeId } = await openCase()
    const before = await counts()

    const url = await submitDecision(form({ companyId: COMPANY, caseId, decision: 'reject', reason: 'Uppgifterna kunde inte bekräftas.' }))

    expect(url).toBe('/admin/customers/match-reviews?klart=reject')
    expect(await counts()).toEqual(before)
    expect(await intakeRow(intakeId)).toMatchObject({ status: 'cancelled', created_customer_id: null })
    expect(await reviewCase(caseId)).toMatchObject({ status: 'rejected', resolved_by: USER, resolution_note: 'Uppgifterna kunde inte bekräftas.' })
    expect(await decisionAudit(caseId)).toEqual([{
      company_id: COMPANY, actor_user_id: USER, action: 'customer_match_review_case.decided',
      new_values: { decision: 'reject', case_status: 'rejected', customer_id: null, intake_status: 'cancelled' },
      metadata: expect.objectContaining({ decision: 'reject', reason: 'Uppgifterna kunde inte bekräftas.', identity_verified: false, replayed: false }),
    }])
  })
})

describe('the list of open cases', () => {
  it('shows only the company\'s own open cases, with masked personnummer and the candidates of the case', async () => {
    const own = await openCase()
    const business = await openCase({ customerType: 'business', companyName: 'Andra Träffen AB', personalNumber: null, orgNumber: ORG_NUMBER })
    const foreign = await openCase({ companySlug: 'synthetic-b' })
    const decided = await openCase()
    await submitDecision(linkForm(decided.caseId))

    const cases = await listOpenCustomerMatchReviewCases(COMPANY)
    const ids = cases.map((item) => item.id)

    expect(ids).toEqual(expect.arrayContaining([own.caseId, business.caseId]))
    expect(ids).not.toContain(foreign.caseId)
    expect(ids).not.toContain(decided.caseId)
    expect((await listOpenCustomerMatchReviewCases(OTHER_COMPANY)).map((item) => item.id)).toEqual([foreign.caseId])

    const ownCase = cases.find((item) => item.id === own.caseId)!
    expect(ownCase).toMatchObject({
      decidable: true,
      application: { id: own.intakeId, status: 'needs_review', maskedPersonalNumber: '••••••••-1212', orgNumber: null },
      candidates: [{ id: EXISTING, customerNumber: 'C-001', maskedPersonalNumber: '••••••••-1212', sameIdentityAsApplication: true, merged: false }],
    })
    expect(cases.find((item) => item.id === business.caseId)).toMatchObject({
      decidable: true,
      candidates: [{ id: SECOND_MATCH, orgNumber: '5566778899', maskedPersonalNumber: null, sameIdentityAsApplication: true }],
    })
    const serialized = JSON.stringify(cases)
    expect(serialized).not.toContain('191212121212')
    expect(serialized).not.toContain('19121212-1212')
    expect(serialized).not.toContain('121212-1212')
  })
})

describe('the page', () => {
  async function render(params: Record<string, string> = {}) {
    return renderToStaticMarkup(await CustomerMatchReviewsPage({ searchParams: Promise.resolve(params) }))
  }

  it('shows decision forms to an operator, without full personnummer', async () => {
    const { caseId } = await openCase()

    const html = await render()

    expect(html).toContain(`id="arende-${caseId}"`)
    expect(html).toContain('Koppla till befintlig kund')
    expect(html).toContain('Skapa ny kund')
    expect(html).toContain('Avvisa ansökan')
    expect(html).toContain('Jag har kontrollerat att ansökan gäller den här kunden.')
    expect(html).toContain(`name="companyId" value="${COMPANY}"`)
    expect(html).toContain('••••••••-1212')
    expect(html).not.toMatch(/19121212-?1212/)
  })

  it('shows the cases without forms to a role that may only read customers', async () => {
    const { caseId } = await openCase()
    actAs('customer_service_agent')

    const html = await render()

    expect(html).toContain(`id="arende-${caseId}"`)
    expect(html).toContain('Du kan se ansökan men inte fatta beslut om den.')
    expect(html).not.toContain('name="decision"')
  })

  it('turns the result code into plain Swedish and ignores unknown codes', async () => {
    expect(await render({ klart: 'link_customer' })).toContain('Ansökan är kopplad till den valda kunden.')
    expect(await render({ fel: 'customer_legal_identity_already_registered' })).toContain('Det finns redan en kund med samma personnummer eller organisationsnummer.')
    const unknown = await render({ fel: '<script>alert(1)</script>' })
    expect(unknown).toContain('Beslutet kunde inte sparas. Försök igen.')
    expect(unknown).not.toContain('alert(1)')
  })
})
