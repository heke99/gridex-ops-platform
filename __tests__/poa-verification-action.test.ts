// ediel-defect: D2-FULLMAKT-WEBBPASTAENDE
// Also (review 2026-12-16, finding F1 step 2): a stored signed fullmakt whose validity has ended never activates the document.
// The real "Verifiera" action (verifyCustomerAuthorizationDocumentAndRequestDataAction)
// on a website fullmakt stored as pending_verification:
//  - signs it only through the verification RPC gridex_verify_power_of_attorney_v1, which records
//    the decision, metadata, status and audit entry in one transaction (no separate writes);
//  - turns the document's draft authorization scope active instead of inserting a second row;
//  - requeues the website application continuation held for this verification
//    (needs_review -> queued, company scoped), after which the continuation passes its
//    fullmakt gate and the workflow continues.
// Collaborators that reach the database are mocked and record what they were asked to do.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Call = { client: 'server' | 'service'; table: string; op: string; values?: unknown; filters: Array<[string, unknown[]]> }

const state = vi.hoisted(() => ({
  calls: [] as Array<{ client: string; table: string; op: string; values?: unknown; filters: Array<[string, unknown[]]> }>,
  order: [] as string[],
  scopeRows: [] as Array<Record<string, unknown>>,
  requeuedJobs: [] as Array<{ id: string }>,
  auditError: null as Error | null,
  rpcCalls: [] as Array<{ client: string; fn: string; args: Record<string, unknown> }>,
  rpcError: null as Error | null,
}))

function recordingClient(client: 'server' | 'service') {
  return {
    rpc(fn: string, args: Record<string, unknown>) {
      state.rpcCalls.push({ client, fn, args })
      state.order.push(`rpc:${fn}`)
      return Promise.resolve(state.rpcError
        ? { data: null, error: state.rpcError }
        : { data: { power_of_attorney_id: args.p_power_of_attorney_id, status: 'signed' }, error: null })
    },
    from(table: string) {
      const call: Call = { client, table, op: 'select', filters: [] }
      state.calls.push(call)
      const response = () => {
        if (table === 'authorization_scopes' && call.op === 'select') return { data: state.scopeRows, error: null }
        if (table === 'customer_operation_jobs' && call.op === 'update') return { data: state.requeuedJobs, error: null }
        if (table === 'customer_authorization_documents' && call.op === 'update') return { data: { ...DOCUMENT, status: 'active' }, error: null }
        if (table === 'authorization_scopes' && call.op === 'insert') return { data: { id: 'scope-new' }, error: null }
        return { data: null, error: null }
      }
      const builder: Record<string, unknown> = {}
      for (const op of ['update', 'insert']) {
        builder[op] = (values: unknown) => {
          call.op = op
          call.values = values
          if (table === 'powers_of_attorney' && op === 'update') state.order.push('metadata')
          return builder
        }
      }
      for (const method of ['select', 'eq', 'in', 'is', 'or', 'order', 'limit']) {
        builder[method] = (...args: unknown[]) => {
          if (method !== 'select' || call.op === 'select') call.filters.push([method, args])
          return builder
        }
      }
      builder.single = () => Promise.resolve(response())
      builder.maybeSingle = () => Promise.resolve(response())
      builder.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
        Promise.resolve(response()).then(resolve, reject)
      return builder
    },
  }
}

const COMPANY = 'company-1', CUSTOMER = 'customer-1', POA = 'poa-1'
const DOCUMENT = {
  id: 'doc-1', company_id: COMPANY, customer_id: CUSTOMER, site_id: null, metering_point_id: null,
  power_of_attorney_id: POA, document_type: 'power_of_attorney', status: 'uploaded', file_path: 'poa/doc-1.json',
  reference: 'WEB-1', notes: null, metadata: {},
}
const pendingPoa = (reasons: string[]) => ({
  id: POA, company_id: COMPANY, customer_id: CUSTOMER, site_id: null, scope: 'supplier_switch', status: 'pending_verification',
  signed_at: null, valid_from: '2026-12-01', valid_to: null, document_path: null, reference: 'WEB-1', notes: null,
  scope_summary: { scopes: ['supplier_switch'] }, signed_scope_snapshot: ['supplier_switch'],
  metadata: { source: 'website_customer_applications', poa_verification: { status: 'pending_verification', reasons } },
})

const db = vi.hoisted(() => ({
  getCustomerAuthorizationDocumentById: vi.fn(),
  getPowerOfAttorneyById: vi.fn(),
  savePowerOfAttorney: vi.fn(),
  createAuditLogEntry: vi.fn(),
  syncCustomerOperationsForCustomer: vi.fn(async () => ({})),
  syncCustomerOperationsForSite: vi.fn(async () => ({})),
  archiveCustomerAuthorizationDocument: vi.fn(),
  listActiveCustomerAuthorizationDocumentsByScope: vi.fn(),
  buildDocumentUploadIdempotencyKey: vi.fn(),
  findExistingCustomerAuthorizationDocumentByFingerprint: vi.fn(),
  saveCustomerAuthorizationDocument: vi.fn(),
  setCustomerAuthorizationDocumentAsActive: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/operations/db', () => db)
vi.mock('@/lib/supabase/service', () => ({ supabaseService: recordingClient('service') }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => recordingClient('server') }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => ({ userId: 'admin-1' }) }))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('@/lib/tenant/entityGuards', () => ({ assertCustomerSiteTenant: vi.fn() }))
vi.mock('@/lib/ediel/flows/e73CustomerCalendar', () => ({ customerCalendarE73Selection: () => null }))
vi.mock('@/lib/operations/edielAutomation', () => ({ ensureInitialSwitchEdielAutomation: vi.fn() }))
vi.mock('@/lib/operations/powerOfAttorneyWorkflow', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/operations/powerOfAttorneyWorkflow')>()
  return {
    ...actual,
    getSignedPowerOfAttorneyCoverage: vi.fn(async () => ({
      coverage: actual.powerOfAttorneyCoverageFromScopes(['supplier_switch']), signedScopes: ['supplier_switch'],
    })),
    resolveCustomerBlockersAfterSignedPowerOfAttorney: vi.fn(async () => ({ resolved: 0 })),
  }
})
vi.mock('@/app/admin/customers/[id]/document-actions.part-1', () => ({
  formValue: (formData: FormData, key: string) => {
    const value = formData.get(key)
    return typeof value === 'string' && value.trim() ? value.trim() : null
  },
  normalizeDateOrNull: (value: string | null) => value || null,
  isIsoDateBefore: () => false,
  toBoolean: () => false,
  requireCustomerDocumentActionContext: async () => ({ customer: { id: CUSTOMER, company_id: COMPANY, status: 'active' }, companyId: COMPANY }),
  resolveUploadAutomationDecision: async () => ({
    warnings: [], blockedReasons: [], shouldCreateGridOwnerRequests: false, shouldCreateSwitchRequest: false, shouldQueueSwitchOutbound: false,
    includeCustomerMasterdata: false, includeMeterValues: false, includeBillingUnderlay: false, resolvedMeteringPointId: null, resolvedGridOwnerId: null,
  }),
  queueGridOwnerRequestsFromDocument: vi.fn(),
  ensureSwitchRequestAndOutboundFromDocument: vi.fn(),
  buildCustomerDocumentPath: vi.fn(),
  buildFileChecksum: vi.fn(),
  formatMessageLines: vi.fn(),
  handleArchivedDocumentLinkedRecords: vi.fn(),
  normalizeSwitchRequestType: vi.fn(),
}))

import { verifyCustomerAuthorizationDocumentAndRequestDataAction } from '@/app/admin/customers/[id]/document-actions.part-2'
import { websitePoaContinuationGate } from '@/lib/website/customerApplicationRepair'

function form(extra: Record<string, string> = {}) {
  const data = new FormData()
  data.set('customer_id', CUSTOMER)
  data.set('document_id', DOCUMENT.id)
  for (const [key, value] of Object.entries(extra)) data.set(key, value)
  return data
}
const callsTo = (table: string, op: string) => state.calls.filter((call) => call.table === table && call.op === op)

beforeEach(() => {
  vi.clearAllMocks()
  state.calls = []
  state.order = []
  state.auditError = null
  state.rpcCalls = []
  state.rpcError = null
  state.scopeRows = [{ id: 'scope-draft', status: 'draft', signed_scope_snapshot: ['supplier_switch'], metadata: {} }]
  state.requeuedJobs = [{ id: 'job-continuation-1' }]
  db.getCustomerAuthorizationDocumentById.mockResolvedValue(DOCUMENT)
  db.getPowerOfAttorneyById.mockResolvedValueOnce(pendingPoa(['signature_not_verified']))
    .mockResolvedValue({ ...pendingPoa(['signature_not_verified']), status: 'signed', signed_at: '2026-12-07T10:00:00Z' })
  db.savePowerOfAttorney.mockImplementation(async (_client: unknown, input: Record<string, unknown>) => {
    state.order.push(`save:${String(input.status)}`)
    return { ...pendingPoa([]), status: input.status, signed_at: input.signed_at }
  })
  db.createAuditLogEntry.mockImplementation(async (_client: unknown, input: { action: string }) => {
    state.order.push(`audit:${input.action}`)
    if (state.auditError && input.action.startsWith('power_of_attorney.')) throw state.auditError
  })
})

describe('verifying a website fullmakt on the customer card', () => {
  it('signs only through the verification RPC, without separate metadata or audit writes', async () => {
    await verifyCustomerAuthorizationDocumentAndRequestDataAction(form())
    expect(state.rpcCalls).toEqual([{ client: 'server', fn: 'gridex_verify_power_of_attorney_v1',
      args: { p_power_of_attorney_id: POA, p_decision_reason: null } }])
    expect(callsTo('powers_of_attorney', 'update')).toEqual([])
    const actions = db.createAuditLogEntry.mock.calls.map(([, input]) => (input as { action: string }).action)
    expect(actions.filter((action) => action.startsWith('power_of_attorney.'))).toEqual([])
    // The follow-up save keeps the already signed row signed (no status transition).
    expect(state.order.slice(0, 2)).toEqual(['rpc:gridex_verify_power_of_attorney_v1', 'save:signed'])
  })

  it('never continues when the verification RPC refuses', async () => {
    state.rpcError = new Error('power_of_attorney_not_found_or_forbidden')
    await expect(verifyCustomerAuthorizationDocumentAndRequestDataAction(form())).rejects.toThrow('power_of_attorney_not_found_or_forbidden')
    expect(db.savePowerOfAttorney).not.toHaveBeenCalled()
    expect(callsTo('customer_operation_jobs', 'update')).toEqual([])
  })

  it('requires a reasoned decision for a signer mismatch before calling the RPC, and passes it on', async () => {
    db.getPowerOfAttorneyById.mockReset()
    db.getPowerOfAttorneyById.mockResolvedValueOnce(pendingPoa(['signature_not_verified', 'signer_identity_mismatch']))
    await expect(verifyCustomerAuthorizationDocumentAndRequestDataAction(form())).rejects.toThrow(/motiverat beslut/)
    expect(state.rpcCalls).toEqual([])
    db.getPowerOfAttorneyById.mockResolvedValueOnce(pendingPoa(['signature_not_verified', 'signer_identity_mismatch']))
      .mockResolvedValue({ ...pendingPoa([]), status: 'signed' })
    await verifyCustomerAuthorizationDocumentAndRequestDataAction(form({ verification_override_reason: 'Kontrollerat mot fullmaktsoriginalet och firmatecknaren.' }))
    expect(state.rpcCalls[0].args).toEqual({ p_power_of_attorney_id: POA, p_decision_reason: 'Kontrollerat mot fullmaktsoriginalet och firmatecknaren.' })
  })

  it('refuses to sign a revoked fullmakt whose website claim was never verified', async () => {
    db.getPowerOfAttorneyById.mockReset()
    db.getPowerOfAttorneyById.mockResolvedValue({ ...pendingPoa(['signature_not_verified']), status: 'revoked' })
    await expect(verifyCustomerAuthorizationDocumentAndRequestDataAction(form())).rejects.toThrow(/avslutad \(revoked\)/)
    expect(db.savePowerOfAttorney).not.toHaveBeenCalled()
    expect(state.rpcCalls).toEqual([])
  })

  it('never calls the verification RPC for a pending fullmakt that carries a revocation time', async () => {
    db.getPowerOfAttorneyById.mockReset()
    db.getPowerOfAttorneyById.mockResolvedValue({ ...pendingPoa(['signature_not_verified']), revoked_at: '2026-11-15T10:00:00Z' })
    await expect(verifyCustomerAuthorizationDocumentAndRequestDataAction(form({ verification_override_reason: 'Kontrollerat mot fullmaktsoriginalet och firmatecknaren.' }))).rejects.toThrow(/avslutad \(revoked\)/)
    expect(db.savePowerOfAttorney).not.toHaveBeenCalled()
    expect(state.rpcCalls).toEqual([])
  })

  it('never activates the document for a stored signed fullmakt whose validity has ended', async () => {
    db.getPowerOfAttorneyById.mockReset()
    db.getPowerOfAttorneyById.mockResolvedValue({ ...pendingPoa([]), status: 'signed', signed_at: '2024-01-01T10:00:00Z', valid_from: '2024-01-01', valid_to: '2024-12-31' })
    await expect(verifyCustomerAuthorizationDocumentAndRequestDataAction(form())).rejects.toThrow(/avslutad \(expired\).*ny fullmakt krävs/i)
    expect(db.savePowerOfAttorney).not.toHaveBeenCalled()
    expect(callsTo('customer_authorization_documents', 'update')).toEqual([])
    expect(callsTo('customer_operation_jobs', 'update')).toEqual([])
  })

  it.each([
    ['whose validity has ended', { valid_from: '2024-01-01', valid_to: '2024-12-31' }, 'expired'],
    ['that has been replaced', { replaced_by_id: 'poa-2' }, 'replaced'],
  ])('never calls the verification RPC for a pending fullmakt %s', async (_label, extra, lifecycle) => {
    db.getPowerOfAttorneyById.mockReset()
    db.getPowerOfAttorneyById.mockResolvedValue({ ...pendingPoa(['signature_not_verified']), ...extra })
    await expect(verifyCustomerAuthorizationDocumentAndRequestDataAction(form())).rejects.toThrow(new RegExp(`avslutad \\(${lifecycle}\\)`))
    expect(state.rpcCalls).toEqual([])
    expect(db.savePowerOfAttorney).not.toHaveBeenCalled()
    expect(callsTo('customer_authorization_documents', 'update')).toEqual([])
  })

  // The same ended rule as saving and the customer sync (powerOfAttorneyEndedState):
  // a rejected fullmakt has ended, so "Verifiera" says so instead of asking the
  // handler to verify it, and nothing is signed, saved or activated.
  it.each([
    ['a rejected website claim', { status: 'rejected' }],
    ['a rejected fullmakt without a website claim', { status: 'rejected', metadata: {} }],
  ])('refuses %s as ended before the RPC, the save or the document', async (_label, extra) => {
    db.getPowerOfAttorneyById.mockReset()
    db.getPowerOfAttorneyById.mockResolvedValue({ ...pendingPoa(['signature_not_verified']), ...extra })
    await expect(verifyCustomerAuthorizationDocumentAndRequestDataAction(form())).rejects.toThrow(/avslutad \(rejected\).*ny fullmakt krävs/i)
    expect(state.rpcCalls).toEqual([])
    expect(db.savePowerOfAttorney).not.toHaveBeenCalled()
    expect(callsTo('customer_authorization_documents', 'update')).toEqual([])
  })

  it('still activates the document for a stored signed fullmakt in force', async () => {
    db.getPowerOfAttorneyById.mockReset()
    db.getPowerOfAttorneyById.mockResolvedValue({ ...pendingPoa([]), status: 'signed', signed_at: '2026-12-01T10:00:00Z', valid_to: '2099-12-31' })
    await verifyCustomerAuthorizationDocumentAndRequestDataAction(form())
    expect(db.savePowerOfAttorney).not.toHaveBeenCalled()
    expect(callsTo('customer_authorization_documents', 'update')).toHaveLength(1)
  })

  it("turns the document's draft authorization scope active instead of inserting a second row", async () => {
    await verifyCustomerAuthorizationDocumentAndRequestDataAction(form())
    const lookup = callsTo('authorization_scopes', 'select')[0]
    expect(lookup.filters).toEqual(expect.arrayContaining([
      ['eq', ['company_id', COMPANY]], ['in', ['status', ['active', 'draft']]], ['eq', ['authorization_document_id', DOCUMENT.id]],
    ]))
    const [activation] = callsTo('authorization_scopes', 'update')
    expect(activation.values).toMatchObject({ status: 'active', signed_scope_snapshot: ['supplier_switch'] })
    expect(activation.filters).toEqual([['eq', ['id', 'scope-draft']]])
    expect(callsTo('authorization_scopes', 'insert')).toEqual([])
  })

  it('requeues the continuation held for this verification, company scoped, and the workflow continues', async () => {
    await verifyCustomerAuthorizationDocumentAndRequestDataAction(form())
    const [requeue] = callsTo('customer_operation_jobs', 'update')
    expect(requeue.client).toBe('service')
    expect(requeue.values).toMatchObject({ status: 'queued', locked_at: null, lock_token: null, completed_at: null, last_error: null })
    expect(requeue.filters).toEqual(expect.arrayContaining([
      ['eq', ['company_id', COMPANY]],
      ['eq', ['job_type', 'customer_application_continuation']],
      ['eq', ['status', 'needs_review']],
      ['eq', ['payload->>power_of_attorney_id', POA]],
      ['eq', ['result->>reason_code', 'power_of_attorney_pending_verification']],
    ]))
    // The requeue follows the signed status, so the rerun continuation reads 'signed' and passes its gate.
    expect(state.order.indexOf('save:signed')).toBeGreaterThanOrEqual(0)
    const finalAudit = db.createAuditLogEntry.mock.calls.map(([, input]) => input as { action: string; metadata: Record<string, unknown> })
      .find((input) => input.action === 'customer_authorization_document_verified_automation')
    expect(finalAudit?.metadata.requeuedContinuationJobIds).toEqual(['job-continuation-1'])
    expect(websitePoaContinuationGate({ powerOfAttorneyId: POA, storedStatus: 'pending_verification', snapshotSendable: true })).toBe('verification_required')
    expect(websitePoaContinuationGate({ powerOfAttorneyId: POA, storedStatus: 'signed', snapshotSendable: true })).toBe('continue')
  })
})
