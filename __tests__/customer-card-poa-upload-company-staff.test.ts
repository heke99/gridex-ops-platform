// Plan §11 owner decisions 3 and 4 (2026-12-20): company staff with masterdata.write upload
// a fullmakt from the customer card in the customer's own company, never in another company;
// company staff upload fullmakter only and the platform automation switches stay off for
// them; a fullmakt for a contract is bound to it only when the contract belongs to the same
// company, customer and facility; a signed supplier-switch fullmakt calls the held-work
// unblock with the upload's scope, and its outcome is shown and audited. Two companies,
// synthetic ids; uploadCustomerAuthorizationDocumentAction is called directly.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Actor = { userId: string; company: string; platform: boolean; permissions: string[] }
const io = vi.hoisted(() => ({
  company: 'company-a',
  actor: { userId: 'staff-a', company: 'company-a', platform: false, permissions: ['masterdata.write'] } as Actor,
  scopedChecks: [] as Array<{ companyId: string; required: string[] }>,
  unblockCalls: [] as Array<Record<string, unknown>>,
  unblockResult: { status: 'done', contractId: null, requeuedJobIds: ['job-1'], resumedFacilityRequestIds: [], waitsUntil: null } as Record<string, unknown>,
  automationParams: [] as Array<Record<string, unknown>>,
  savedPoas: [] as Array<Record<string, unknown>>,
  contracts: [] as Array<Record<string, unknown>>,
  archiveCalls: [] as Array<Record<string, unknown>>,
  archiveError: null as Error | null,
  audits: [] as Array<Record<string, unknown>>,
  uploads: [] as string[],
}))

const ARCHIVED_PDF = Buffer.from('%PDF-1.4\n% synthetic fullmakt, no customer data\n%%EOF')

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: async (required: string[]) => {
    if (!io.actor.platform && !required.some((p) => io.actor.permissions.includes(p))) throw new Error('Forbidden')
    return { userId: io.actor.userId, isPlatformAdmin: io.actor.platform }
  },
  // Resolved in the customer's company: the actor's permission counts only in its own company.
  requireCompanyOperationalActionAccess: async (companyId: string, required: string[]) => {
    io.scopedChecks.push({ companyId, required })
    if (!io.actor.platform && (io.actor.company !== companyId || !required.some((p) => io.actor.permissions.includes(p)))) {
      throw new Error('Du saknar aktiv ändringsbehörighet för valt bolag.')
    }
    return { userId: io.actor.userId, isPlatformAdmin: io.actor.platform }
  },
  isPlatformAdminContext: (guard: { isPlatformAdmin?: boolean }) => guard.isPlatformAdmin === true,
}))
vi.mock('@/lib/customers/uploadedPoaUnblock', () => ({
  unblockWorkWaitingForUploadedPoa: async (input: Record<string, unknown>) => { io.unblockCalls.push(input); return io.unblockResult },
}))
vi.mock('@/lib/supabase/tenantQuery', () => ({
  tenantSelect: (companyId: string) => {
    const filters: Record<string, unknown> = {}
    const query = {
      eq: (key: string, value: unknown) => { filters[key] = value; return query },
      maybeSingle: async () => ({ data: io.contracts.find((row) => row.company_id === companyId && row.id === filters.id && row.customer_id === filters.customer_id) ?? null, error: null }),
    }
    return query
  },
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({}) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  storage: { from: () => ({ upload: async (path: string) => { io.uploads.push(`${io.company}:${path}`); return { error: null } } }) },
} }))
vi.mock('@/lib/tenant/entityGuards', () => ({
  assertCustomerSiteTenant: async () => undefined,
  assertContractTenant: async (scope: { companyId: string; customerId: string; contractId: string }) => {
    if (!io.contracts.some((row) => row.company_id === scope.companyId && row.customer_id === scope.customerId && row.id === scope.contractId)) {
      throw new Error('Avtalet tillhör inte kunden eller bolaget.')
    }
  },
}))
vi.mock('@/lib/ediel/flows/e73CustomerCalendar', () => ({ customerCalendarE73Selection: () => null }))
vi.mock('@/lib/operations/edielAutomation', () => ({ ensureInitialSwitchEdielAutomation: async () => ({ blocked: false, blockers: [], message: null }) }))
vi.mock('@/lib/customers/poaDocuments', () => ({
  ensurePoaPdfArchive: async (scope: Record<string, unknown>) => {
    io.archiveCalls.push(scope)
    if (io.archiveError) throw io.archiveError
    return { path: `companies/${scope.companyId}/customers/${scope.customerId}/powers-of-attorney/${scope.powerOfAttorneyId}/fullmakt-x.pdf`, pdf: ARCHIVED_PDF }
  },
}))
vi.mock('@/lib/operations/db', () => ({
  buildDocumentUploadIdempotencyKey: () => 'upload-intent',
  findExistingCustomerAuthorizationDocumentByFingerprint: async () => null,
  getCustomerAuthorizationDocumentById: async () => null,
  savePowerOfAttorney: async (_client: unknown, input: Record<string, unknown>) => { io.savedPoas.push(input); return { id: 'poa-1', company_id: input.companyId } },
  saveCustomerAuthorizationDocument: async (_client: unknown, input: Record<string, unknown>) => ({ id: 'doc-1', ...input }),
  createAuditLogEntry: async (_client: unknown, input: Record<string, unknown>) => { io.audits.push(input) },
  syncCustomerOperationsForSite: async () => ({}),
  syncCustomerOperationsForCustomer: async () => ({}),
  archiveCustomerAuthorizationDocument: async () => { throw new Error('not reached') },
  listActiveCustomerAuthorizationDocumentsByScope: async () => [],
  getPowerOfAttorneyById: async () => null,
  setCustomerAuthorizationDocumentAsActive: async () => undefined,
}))
vi.mock('@/lib/operations/powerOfAttorneyWorkflow', () => ({
  ensureAuthorizationScopeFromPowerOfAttorney: async () => 'scope-1',
  resolveCustomerBlockersAfterSignedPowerOfAttorney: async () => ({ resolved: 0 }),
  powerOfAttorneyCoverageFromScopes: () => ({}),
  getSignedPowerOfAttorneyCoverage: async () => ({ coverage: {}, signedScopes: [] }),
  requeueCustomerApplicationContinuationAfterVerifiedPowerOfAttorney: async () => undefined,
}))
vi.mock('@/app/admin/customers/[id]/document-actions.part-1', () => ({
  formValue: (formData: FormData, key: string) => {
    const value = formData.get(key)
    return typeof value === 'string' && value.trim() ? value.trim() : null
  },
  normalizeDateOrNull: (value: string | null) => value || null,
  isIsoDateBefore: () => false,
  toBoolean: (formData: FormData, key: string) => formData.get(key) === 'on',
  requireCustomerDocumentActionContext: async (customerId: string) => ({ customer: { id: customerId, company_id: io.company, status: 'active' }, companyId: io.company }),
  buildFileChecksum: async (file: File) => createHash('sha256').update(Buffer.from(await file.arrayBuffer())).digest('hex'),
  buildCustomerDocumentPath: () => 'customer-a/site-site-a/power_of_attorney/2026-12-20_fullmakt.pdf',
  resolveUploadAutomationDecision: async (params: Record<string, unknown>) => (io.automationParams.push(params), {
    warnings: [] as string[], blockedReasons: [] as string[], shouldCreateGridOwnerRequests: false, shouldCreateSwitchRequest: false,
    shouldQueueSwitchOutbound: false, canUseDocumentForRequests: true, canUseDocumentForSwitch: true,
    includeCustomerMasterdata: false, includeMeterValues: false, includeBillingUnderlay: false, resolvedMeteringPointId: null, resolvedGridOwnerId: null,
  }),
  queueGridOwnerRequestsFromDocument: async () => ({ createdGridOwnerRequestIds: [], createdOutboundIds: [] }),
  ensureSwitchRequestAndOutboundFromDocument: async () => ({ switchRequestId: null, switchOutboundId: null, readinessIssues: null }),
  formatMessageLines: (lines: Array<string | null>) => lines.filter(Boolean).join('\n'),
  handleArchivedDocumentLinkedRecords: async () => undefined,
  normalizeSwitchRequestType: () => 'switch',
}))

import { uploadCustomerAuthorizationDocumentAction } from '@/app/admin/customers/[id]/document-actions.part-2'

const STAFF_A: Actor = { userId: 'staff-a', company: 'company-a', platform: false, permissions: ['masterdata.write'] }
const STAFF_B: Actor = { userId: 'staff-b', company: 'company-b', platform: false, permissions: ['masterdata.write'] }
const READER_A: Actor = { userId: 'reader-a', company: 'company-a', platform: false, permissions: ['masterdata.read'] }
const PLATFORM: Actor = { userId: 'platform', company: 'company-x', platform: true, permissions: [] }

async function upload(input: { actor?: Actor; type?: string; contract?: string; signed?: boolean; scopes?: string[]; automation?: boolean } = {}) {
  io.actor = input.actor ?? STAFF_A
  const form = new FormData()
  form.set('customer_id', 'customer-a'); form.set('site_id', 'site-a'); form.set('document_type', input.type ?? 'power_of_attorney')
  if (input.signed ?? true) form.set('mark_as_signed', 'on')
  if (input.contract) form.set('contract_id', input.contract)
  for (const scope of input.scopes ?? []) form.append('poa_scope', scope)
  if (input.automation) {
    for (const key of ['auto_create_grid_owner_requests', 'auto_create_switch_request', 'auto_queue_switch_outbound', 'auto_send_requests_after_signed_fullmakt']) form.set(key, 'on')
  }
  form.set('signer_name', 'Test Testsson'); form.set('signed_date', '2026-12-18')
  form.set('document_file', new File(['%PDF-1.4 synthetic'], 'fullmakt.pdf', { type: 'application/pdf' }))
  return uploadCustomerAuthorizationDocumentAction({ status: 'idle', message: '', documentId: null, duplicateDocumentId: null }, form)
}

beforeEach(() => {
  io.company = 'company-a'
  io.scopedChecks = []; io.unblockCalls = []; io.automationParams = []; io.savedPoas = []; io.archiveCalls = []; io.audits = []; io.uploads = []
  io.unblockResult = { status: 'done', contractId: null, requeuedJobIds: ['job-1'], resumedFacilityRequestIds: [], waitsUntil: null }
  io.contracts = [
    { id: 'contract-a', company_id: 'company-a', customer_id: 'customer-a', customer_site_id: 'site-a', site_id: 'site-a' },
    { id: 'contract-other-site', company_id: 'company-a', customer_id: 'customer-a', customer_site_id: 'site-other', site_id: null },
    { id: 'contract-b', company_id: 'company-b', customer_id: 'customer-b', customer_site_id: 'site-b', site_id: 'site-b' },
  ]
})

describe('decision 4: company staff upload fullmakter on the customer card', () => {
  it('staff with masterdata.write in the customer\'s company upload; the permission is checked in that company', async () => {
    const result = await upload()
    expect(result.status).toBe('success')
    expect(io.scopedChecks).toEqual([{ companyId: 'company-a', required: ['masterdata.write', 'poa.write'] }])
    expect(io.savedPoas).toHaveLength(1)
    expect(io.savedPoas[0]).toMatchObject({ customer_id: 'customer-a', site_id: 'site-a', companyId: 'company-a', status: 'signed', method: 'pdf_upload' })
    expect(io.audits[0]).toMatchObject({ companyId: 'company-a', actorUserId: 'staff-a', metadata: { companyStaffUpload: true } })
  })

  it('staff of another company are refused before anything is stored (two companies)', async () => {
    const result = await upload({ actor: STAFF_B })
    expect(result.status).toBe('error')
    expect(result.message).toMatch(/behörighet/)
    expect(io.uploads).toEqual([]); expect(io.savedPoas).toEqual([]); expect(io.unblockCalls).toEqual([])
  })

  it('staff without masterdata.write are refused', async () => {
    await expect(upload({ actor: READER_A })).rejects.toThrow('Forbidden')
    expect(io.savedPoas).toEqual([])
  })

  it('company staff upload fullmakter only; the platform automation switches stay off for them', async () => {
    const agreement = await upload({ type: 'complete_agreement' })
    expect(agreement.status).toBe('error')
    expect(io.uploads).toEqual([])

    await upload({ automation: true })
    expect(io.automationParams.at(-1)).toMatchObject({ autoCreateGridOwnerRequests: false, autoCreateSwitchRequest: false, autoQueueSwitchOutbound: false, autoSendRequestsAfterSignedFullmakt: false })

    await upload({ actor: PLATFORM, automation: true })
    expect(io.automationParams.at(-1)).toMatchObject({ autoCreateGridOwnerRequests: true, autoCreateSwitchRequest: true, autoQueueSwitchOutbound: true })
  })
})

describe('decision 3: the upload restarts held work through the unblock', () => {
  it('a signed supplier-switch fullmakt calls the unblock with the upload scope and tells staff', async () => {
    const result = await upload()
    expect(io.unblockCalls).toEqual([expect.objectContaining({
      companyId: 'company-a', customerId: 'customer-a', siteId: 'site-a', powerOfAttorneyId: 'poa-1', authorizationDocumentId: 'doc-1', actorUserId: 'staff-a',
    })])
    expect(result.message).toContain('Leverantörsbytet som väntade på fullmakt fortsätter automatiskt')
    expect(io.audits[0]).toMatchObject({ metadata: { uploadedPoaUnblock: { status: 'done', requeuedJobIds: ['job-1'] }, uploadedPoaUnblockError: null } })
  })

  it('a facility request resumed by the fullmakt is shown', async () => {
    io.unblockResult = { status: 'done', contractId: null, requeuedJobIds: [], resumedFacilityRequestIds: ['req-1'], facilityLookupJobIds: [], followupRequestIds: [], facilityWorkScheduled: false, coversSupplierSwitch: true, waitsUntil: null }
    expect((await upload()).message).toContain('Anläggningsuppgifterna begärs nu från nätägaren med fullmakten')
  })

  it('an unsigned fullmakt does not call the unblock', async () => {
    await upload({ signed: false })
    expect(io.unblockCalls).toEqual([])
  })

  it('a fullmakt for facility information only also continues held facility work, and staff see that the switch needs its own', async () => {
    io.unblockResult = { status: 'done', contractId: null, requeuedJobIds: [], resumedFacilityRequestIds: ['req-1'], facilityLookupJobIds: [], followupRequestIds: [],
      facilityWorkScheduled: false, coversSupplierSwitch: false, waitsUntil: null }
    const result = await upload({ scopes: ['facility_information_lookup'] })
    expect(io.unblockCalls).toHaveLength(1)
    expect(result.message).toContain('Fullmakten gäller inte leverantörsbytet, så bytet behöver en egen fullmakt.')
  })

  it('facility work that waits for a later first valid day is announced', async () => {
    io.unblockResult = { status: 'done', contractId: null, requeuedJobIds: [], resumedFacilityRequestIds: [], facilityLookupJobIds: [], followupRequestIds: [],
      facilityWorkScheduled: true, coversSupplierSwitch: true, waitsUntil: '2026-12-27T23:00:00.000Z' }
    expect((await upload()).message).toContain('begärs automatiskt från nätägaren när fullmakten börjar gälla')
  })

  it('binds the fullmakt to a contract of the same company, customer and facility only', async () => {
    expect((await upload({ contract: 'contract-a' })).status).toBe('success')
    expect(io.savedPoas.at(-1)).toMatchObject({ customer_contract_id: 'contract-a' })

    const otherSite = await upload({ contract: 'contract-other-site' })
    expect(otherSite).toMatchObject({ status: 'error', message: 'Avtalet gäller inte den valda anläggningen.' })
    const otherCompany = await upload({ contract: 'contract-b' })
    expect(otherCompany).toMatchObject({ status: 'error', message: 'Avtalet tillhör inte kunden eller bolaget.' })
    expect(io.savedPoas).toHaveLength(1)
  })
})
