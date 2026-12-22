// N37: registering afterwards how a signed contract was sold, and the intake's steps once the
// customer exists. The real server action and the real customer graph run; the database, storage,
// permission and mail collaborators are recorded fakes. Synthetic ids only.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  steps: [] as Array<Record<string, unknown> & { step: string }>,
  registerError: null as Error | null,
  contract: null as Record<string, unknown> | null,
  companyOf: {} as Record<string, string>,
  staffDenied: false,
  tenantDenied: false,
  choice: null as Record<string, unknown> | null,
  facilityKnown: true,
  tables: {} as Record<string, Array<Record<string, unknown>>>,
}))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw Error(`REDIRECT:${url}`) },
  unstable_rethrow: (error: unknown) => { if (error instanceof Error && error.message.startsWith('REDIRECT:')) throw error },
}))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: async () => { if (io.staffDenied) throw Error('Unauthorized'); return { userId: 'staff-a' } },
  requireCompanyOperationalActionAccess: async () => ({ userId: 'staff-a' }), isPlatformAdminContext: () => false,
}))
vi.mock('@/lib/tenant/entityGuards', () => ({
  loadCustomerTenantContext: async (customerId: string) => ({ companyId: io.companyOf[customerId] }),
  assertContractTenant: async () => { if (io.tenantDenied) throw Error('Avtalet tillhör inte kunden.') },
}))
vi.mock('@/lib/tenant/governance', () => ({ canSendSignatureForCompany: async () => true, requireCompanyOperationalForWrites: async () => undefined }))
vi.mock('@/components/admin/customers/contracts/actions', () => ({ updateContractAction: async () => undefined }))
vi.mock('@/lib/customer-contracts/onlineSigning', () => ({ sendOnlineContractSignatureRequest: async () => ({}) }))
vi.mock('@/lib/customer-contracts/db', () => ({ getCustomerContractById: async () => io.contract, getContractOfferById: async () => (io as { offer?: unknown }).offer ?? null }))
vi.mock('@/lib/customer-contracts/salesChannelStore', async () => ({
  ...(await import('./helpers/salesChannelFixture')).salesChannelStoreMock(),
  FACILITY_ID_OR_POA_REQUIRED_MESSAGE: 'Anläggnings-ID saknas.',
  facilityIdKnownOrPoaCovers: async () => io.facilityKnown,
  readUploadedAgreementSalesChannel: async (form: { get(name: string): unknown }, input: Row) => {
    io.steps.push({ step: 'read', channel: form.get('sales_channel'), ...input })
    if (io.registerError) throw io.registerError
    return { sales_channel: form.get('sales_channel'), customer_signed_on: input.signedOn }
  },
  registerSalesChannelFromForm: async (form: { get(name: string): unknown }, input: Row) => {
    io.steps.push({ step: 'register', channel: form.get('sales_channel'), ...input })
    if (io.registerError) throw io.registerError
    return { sales_channel: 'company_premises', customer_kind: 'consumer', call_at: null }
  },
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => {
      const filters: Row = {}
      const query = {
        select: () => query, eq: (key: string, value: unknown) => { filters[key] = value; return query },
        single: async () => ({ data: (io.tables[table] ?? []).find((row) => Object.entries(filters).every(([key, value]) => row[key] === value)) ?? null, error: null }),
      }
      return query
    },
    storage: { from: () => ({ upload: async () => { io.steps.push({ step: 'upload' }); return { error: null } } }) },
  },
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({}) }))
vi.mock('@/lib/customer-contracts/signedAgreementDocument', () => ({ registerSignedAgreementDocument: async (row: Row) => { io.steps.push({ step: 'document', ...row }); return { id: 'document-1' } } }))
vi.mock('@/lib/customer-contracts/signedContractCopy', () => ({ sendSignedContractCopy: async () => ({ ok: true, status: 'queued', recipient: 'kund@example.test' }) }))
vi.mock('@/lib/customer-legal/dynamicPriceConsent', async (original) => ({
  ...await original<typeof import('@/lib/customer-legal/dynamicPriceConsent')>(), confirmStaffDynamicPriceConsentForImport: async () => 'not_required',
}))
vi.mock('@/lib/customers/matchingService', () => ({ matchCustomerIdentity: async () => ({ candidates: [] }) }))
vi.mock('@/lib/grid-owners/platformGridOwnerResolver', () => ({ normalizeGridOwnerIdToOps: async () => ({ opsGridOwnerId: null }) }))
vi.mock('@/lib/customers/canonicalOnboarding', async (original) => ({
  ...await original<typeof import('@/lib/customers/canonicalOnboarding')>(),
  onboardCustomerGraph: async () => ({ ok: true, code: 'customer_onboarding_committed', correlation_id: 'correlation-a', customer_id: 'customer-a', customer_number: 'K-1',
    created_new_customer: true, site_id: 'site-a', metering_point_id: null, contract_id: 'contract-a', power_of_attorney_id: null, authorization_document_id: null }),
}))
vi.mock('@/lib/customer-operations/customerIntakeOrchestrator', () => ({
  processManualCustomerIntake: async () => { io.steps.push({ step: 'orchestrate' }) }, processPdfCustomerIntake: async () => { io.steps.push({ step: 'orchestrate' }) },
}))
vi.mock('@/lib/customer-contracts/autoSendSigningLink', () => ({
  contractHasValidSigningSite: async () => true, SIGNING_LINK_SITE_REQUIRED_MESSAGE: '',
  autoSendSigningLinkAfterCreate: async (input: Row) => { io.steps.push({ step: 'send', ...input }); return { status: 'needs_review', email: null, message: 'Uppgift om hur det såldes saknas.' } },
}))
vi.mock('@/app/admin/customers/actions.part-1', async (original) => ({
  ...await original<typeof import('@/app/admin/customers/actions.part-1')>(),
  validateCreateCustomerParams: () => ({}), resolveIntakeSigningChoice: () => io.choice, insertAuditLog: async () => undefined,
}))

import { registerSalesChannelAfterwardsAction } from '@/app/admin/customers/[id]/contracts/[contractId]/signature/actions'
import { createCustomerGraph } from '@/app/admin/customers/actions.part-2'
import { SalesChannelError } from '@/lib/customer-contracts/salesChannel'

const CUSTOMER = '33333333-3333-4333-8333-333333333333', CONTRACT = '77777777-7777-4777-8777-777777777777'
const names = () => io.steps.map((row) => row.step)

beforeEach(() => {
  io.steps = []; io.registerError = null; io.staffDenied = false; io.tenantDenied = false; io.facilityKnown = true
  io.companyOf = { [CUSTOMER]: 'company-a' }
  io.contract = { id: CONTRACT, company_id: 'company-a', customer_id: CUSTOMER, signed_at: '2026-10-31T23:30:00Z' }
  io.tables = { customers: [{ id: 'customer-a', company_id: 'company-a', customer_number: 'K-1' }] }
})

describe('registering afterwards how a signed contract was sold', () => {
  const run = async (values: Record<string, string> = {}) => {
    const form = new FormData()
    for (const [name, value] of Object.entries({ customer_id: CUSTOMER, contract_id: CONTRACT, sales_channel: 'company_premises', ...values })) form.set(name, value)
    const error = await registerSalesChannelAfterwardsAction(form).then(() => null, (caught: unknown) => caught as Error)
    const [path, query] = (error?.message ?? '').replace('REDIRECT:', '').split('?')
    return { path, query: new URLSearchParams(query), message: error?.message }
  }

  it('is stored in the customer\'s company as recorded afterwards, with the contract\'s own Swedish signing day', async () => {
    const result = await run()
    expect(io.steps).toEqual([{ step: 'register', channel: 'company_premises', companyId: 'company-a', customerId: CUSTOMER, contractId: CONTRACT,
      actorUserId: 'staff-a', method: 'recorded_afterwards', signedOn: '2026-11-01' }])
    expect(result.path).toBe(`/admin/customers/${CUSTOMER}/contracts/${CONTRACT}/signature`)
    expect(result.query.get('notice')).toContain('är sparad')
  })

  it('refuses an unsigned contract and a contract of another customer or company', async () => {
    const signed = io.contract!
    io.contract = { ...signed, signed_at: null }
    expect((await run()).query.get('error')).toBe(new SalesChannelError('contract_not_signed').message)
    for (const other of [{ company_id: 'company-b' }, { customer_id: 'someone' }]) {
      io.contract = { ...signed, ...other }
      expect((await run()).query.get('error')).toBe(new SalesChannelError('contract_not_found').message)
    }
    io.tenantDenied = true
    expect((await run()).message).toBe('Avtalet tillhör inte kunden.')
    expect(io.steps).toEqual([])
  })

  it('needs the permission and valid ids', async () => {
    expect((await run({ contract_id: 'x' })).message).toContain('krävs')
    io.staffDenied = true
    expect((await run()).message).toBe('Unauthorized')
    expect(io.steps).toEqual([])
  })

  it('shows a refusal in plain text and never an internal error', async () => {
    io.registerError = new SalesChannelError('call_time_required')
    expect((await run()).query.get('error')).toBe(io.registerError.message)
    io.registerError = new Error('relation "x" does not exist')
    expect((await run()).query.get('error')).toBe(new SalesChannelError('failed').message)
  })
})

describe('the intake once the customer exists', () => {
  const uploaded = { ok: true, method: 'uploaded_signed', createStatus: 'pending_signature', importSignedAgreement: true, sendSigningLink: false, signedDate: '2026-12-18' }
  const link = { ok: true, method: 'send_for_signing', createStatus: 'pending_signature', importSignedAgreement: false, sendSigningLink: true, signedDate: null }
  const create = (file: File | null) => createCustomerGraph({
    companyId: 'company-a', actorUserId: 'staff-a', customerType: 'private', country: 'SE', optionalFeeLines: [], contractTypeOverride: 'variable_monthly', spotMarkupOrePerKwh: 0, monthlyFeeSek: 19,
    signedAgreementFile: file, dynamicPriceConsentConfirmed: true, salesChannelValues: { sales_channel: 'company_premises' },
  } as unknown as Parameters<typeof createCustomerGraph>[0], { onCoreCommitted: async () => { io.steps.push({ step: 'core' }) }, autoSendSigningLink: { actorCanWriteContracts: true } })
  const pdf = () => new File(['%PDF-1.4 fixture'], 'avtal.pdf', { type: 'application/pdf' })
  const registration = (method: string, signedOn: string | null) => ({ step: 'register', channel: 'company_premises', companyId: 'company-a', customerId: 'customer-a', contractId: 'contract-a', actorUserId: 'staff-a', method, signedOn })

  it('checks the channel after the customer is saved and sends it with the signed agreement; the import registers it', async () => {
    io.choice = uploaded
    await create(pdf())
    expect(names()).toEqual(['core', 'read', 'upload', 'upload', 'document', 'orchestrate'])
    expect(io.steps[1]).toEqual({ step: 'read', channel: 'company_premises', companyId: 'company-a', customerId: 'customer-a', signedOn: '2026-12-18' })
    // Dokumentraden följer efter två uppladdningar: underlaget och avtalets arkivkopia.
    expect(io.steps[4]).toMatchObject({ metadata: { documentRole: 'signed_agreement', salesChannelRegistration: { sales_channel: 'company_premises', customer_signed_on: '2026-12-18' } } })
  })

  it('stoppar ett avtal vars mix saknar avtalsmall innan kunden sparas', async () => {
    io.choice = link
    ;(io as { offer?: unknown }).offer = { id: 'offer-a', contract_type: 'mixed', commercial_snapshot: { spot_weight_percent: 40, portfolio_weight_percent: 30, fixed_weight_percent: 30 } }
    try {
      const refused = await createCustomerGraph({ companyId: 'company-a', actorUserId: 'staff-a', customerType: 'private', country: 'SE', optionalFeeLines: [], contractOfferId: 'offer-a',
      } as unknown as Parameters<typeof createCustomerGraph>[0], { onCoreCommitted: async () => { io.steps.push({ step: 'core' }) } }).catch((error: unknown) => error)
      expect(JSON.stringify(refused, Object.getOwnPropertyNames(refused as object)) + JSON.stringify(refused)).toMatch(/ingen avtalsmall/)
      expect(names()).toEqual([])
    } finally { delete (io as { offer?: unknown }).offer }
  })

  it('a refused registration stops the import and leaves the saved customer for review', async () => {
    io.choice = uploaded; io.registerError = new SalesChannelError('required')
    await expect(create(pdf())).rejects.toMatchObject({ name: 'CustomerGraphCommittedReviewError', receipt: { customer_id: 'customer-a', contract_id: 'contract-a' } })
    expect(names()).toEqual(['core', 'read'])
  })

  it('a missing facility id without a fullmakt stops the import before the registration', async () => {
    io.choice = uploaded; io.facilityKnown = false
    await expect(create(pdf())).rejects.toMatchObject({ name: 'CustomerGraphCommittedReviewError' })
    expect(names()).toEqual(['core'])
  })

  it('registers the channel before the link; a refused registration is reported by the send and never loses the customer', async () => {
    io.choice = link
    await create(null)
    expect(names()).toEqual(['core', 'register', 'orchestrate', 'send'])
    expect(io.steps[1]).toEqual(registration('signing_link', null))
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    io.steps = []; io.registerError = new SalesChannelError('required')
    await expect(create(null)).resolves.toMatchObject({ id: 'customer-a', __signingLink: { status: 'needs_review' } })
    expect(names()).toEqual(['core', 'register', 'orchestrate', 'send'])
    expect(log).toHaveBeenCalled()
    log.mockRestore()
  })
})
