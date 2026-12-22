// Plan §11 (phase 1, avtalsmallar-plan): a signed fullmakt PDF uploaded on the
// customer card (uploadCustomerAuthorizationDocumentAction) is archived at once,
// like the intake upload: ensurePoaPdfArchive copies the original under the
// company-bound fullmakt key with its sha256, in the customer's own company.
// An archive failure keeps the upload, is shown and audited (the grid-owner
// send archives again). Unsigned or non-PDF uploads are not archived.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  company: 'company-a',
  saved: [] as Array<Record<string, unknown>>,
  archiveCalls: [] as Array<Record<string, unknown>>,
  archiveError: null as Error | null,
  audits: [] as Array<Record<string, unknown>>,
  uploads: [] as string[],
}))

const ARCHIVED_PDF = Buffer.from('%PDF-1.4\n% synthetic fullmakt, no customer data\n%%EOF')

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: async () => ({ userId: 'staff-a', isPlatformAdmin: true }),
  requireCompanyOperationalActionAccess: async () => ({ userId: 'staff-a', isPlatformAdmin: true }),
  isPlatformAdminContext: (guard: { isPlatformAdmin?: boolean }) => guard.isPlatformAdmin === true,
}))
vi.mock('@/lib/customers/uploadedPoaUnblock', () => ({ unblockWorkWaitingForUploadedPoa: async () => ({ status: 'not_usable', reason: 'not_under_test' }) }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({}) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  storage: { from: () => ({ upload: async (path: string) => { io.uploads.push(`${io.company}:${path}`); return { error: null } } }) },
} }))
vi.mock('@/lib/tenant/entityGuards', () => ({ assertCustomerSiteTenant: async () => undefined }))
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
  savePowerOfAttorney: async (_client: unknown, input: Record<string, unknown>) => { io.saved.push(input); return { id: 'poa-1', company_id: input.companyId } },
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
  resolveUploadAutomationDecision: async () => ({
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

const ORIGINAL = '%PDF-1.4\n% synthetic uploaded fullmakt\n%%EOF'

async function upload(input: { signed?: boolean; file?: File; company?: string; scopes?: string[] } = {}) {
  io.company = input.company ?? 'company-a'
  const form = new FormData()
  form.set('customer_id', 'customer-a'); form.set('site_id', 'site-a'); form.set('document_type', 'power_of_attorney')
  if (input.signed ?? true) form.set('mark_as_signed', 'on')
  form.set('signer_name', 'Test Testsson'); form.set('signer_identity_number', '000000-0000'); form.set('signed_date', '2026-12-18')
  for (const scope of input.scopes ?? []) form.append('poa_scope', scope)
  form.set('document_file', input.file ?? new File([ORIGINAL], 'fullmakt.pdf', { type: 'application/pdf' }))
  return uploadCustomerAuthorizationDocumentAction({ status: 'idle', message: '', documentId: null, duplicateDocumentId: null }, form)
}

beforeEach(() => { io.saved = []; io.archiveCalls = []; io.archiveError = null; io.audits = []; io.uploads = []; io.company = 'company-a' })

describe('customer card fullmakt upload archives the signed PDF at once (plan §11 phase 1)', () => {
  it('archives a signed PDF in the customer\'s company and audits the archive key and sha256', async () => {
    const result = await upload()
    expect(result.status).toBe('success')
    expect(io.archiveCalls).toEqual([{ companyId: 'company-a', customerId: 'customer-a', powerOfAttorneyId: 'poa-1' }])
    expect(io.audits).toHaveLength(1)
    expect(io.audits[0]).toMatchObject({
      companyId: 'company-a',
      action: 'customer_authorization_document_uploaded_v2',
      metadata: {
        linkedPowerOfAttorneyId: 'poa-1',
        fileChecksum: createHash('sha256').update(ORIGINAL).digest('hex'),
        poaArchivePath: 'companies/company-a/customers/customer-a/powers-of-attorney/poa-1/fullmakt-x.pdf',
        poaArchiveSha256: createHash('sha256').update(ARCHIVED_PDF).digest('hex'),
        poaArchiveError: null,
      },
    })
  })

  it('stores the scope that was chosen: a move-out fullmakt never becomes a switch fullmakt', async () => {
    await upload({ scopes: ['move_out'] })
    await upload({ scopes: ['supplier_switch', 'facility_information_lookup'] })
    expect(io.saved.map((row) => [row.scope, row.signedScopes])).toEqual([
      ['move_out', ['move_out']], ['supplier_switch', ['supplier_switch', 'facility_information_lookup']]])
  })

  it('each company archives into its own company (two companies)', async () => {
    await upload({ company: 'company-a' })
    await upload({ company: 'company-b' })
    expect(io.archiveCalls.map((call) => call.companyId)).toEqual(['company-a', 'company-b'])
    expect(io.audits.map((row) => [row.companyId, (row.metadata as Record<string, unknown>).poaArchivePath])).toEqual([
      ['company-a', 'companies/company-a/customers/customer-a/powers-of-attorney/poa-1/fullmakt-x.pdf'],
      ['company-b', 'companies/company-b/customers/customer-a/powers-of-attorney/poa-1/fullmakt-x.pdf'],
    ])
  })

  it('an archive failure keeps the upload, is shown to staff and audited', async () => {
    io.archiveError = new Error('Fullmakten kunde inte arkiveras som en läsbar PDF.')
    const result = await upload()
    expect(result.status).toBe('success')
    expect(result.message).toContain('Fullmaktens PDF kunde inte arkiveras ännu (Fullmakten kunde inte arkiveras som en läsbar PDF.)')
    expect(io.audits[0]).toMatchObject({
      metadata: { poaArchivePath: null, poaArchiveSha256: null, poaArchiveError: 'Fullmakten kunde inte arkiveras som en läsbar PDF.' },
    })
  })

  it('does not archive an unsigned upload or a non-PDF file', async () => {
    await upload({ signed: false })
    await upload({ file: new File(['jpeg'], 'fullmakt.jpg', { type: 'image/jpeg' }) })
    expect(io.archiveCalls).toEqual([])
    expect(io.audits.map((row) => (row.metadata as Record<string, unknown>).poaArchiveError)).toEqual([null, null])
  })
})
