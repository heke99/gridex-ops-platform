// Plan §11 (phase 1, avtalsmallar-plan): a manually registered customer's
// existing unsigned contract gets its signed PDF from the customer card.
// The real server action and the real canonical import run; the database,
// storage, consent and copy collaborators are recorded fakes. Checked:
//  - the contract is read in the customer's company and customer only (two
//    companies), and a foreign or signed contract is refused before any bytes;
//  - the bytes go to the company-bound key companies/<company>/customers/
//    <customer>/<scope>/complete_agreement/<file>, with their sha256, as the
//    complete_agreement document that fires the import trigger;
//  - PDF, date and quarter-hour consent are checked; DB refusals are mapped;
//  - every outcome is audited and the customer copy status is reported;
//  - the contract-create channel keeps its earlier key and return value.
import { createHash } from 'node:crypto'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const COMPANY_A = '11111111-1111-4111-8111-111111111111'
const COMPANY_B = '22222222-2222-4222-8222-222222222222'
const CUSTOMER_A = '33333333-3333-4333-8333-333333333333'
const CUSTOMER_B = '44444444-4444-4444-8444-444444444444'
const SITE_A = '55555555-5555-4555-8555-555555555555'
const METER_A = '66666666-6666-4666-8666-666666666666'
const CONTRACT_A = '77777777-7777-4777-8777-777777777777'
const CONTRACT_B = '88888888-8888-4888-8888-888888888888'
const CONTRACT_A_SIGNED = '99999999-9999-4999-8999-999999999999'

type Contract = Record<string, unknown> & { id: string; company_id: string; customer_id: string }

const io = vi.hoisted(() => ({
  contracts: [] as Array<Record<string, unknown>>,
  customerCompany: {} as Record<string, string>,
  staffCompanies: [] as string[],
  uploads: [] as Array<{ bucket: string; path: string; sha256: string; contentType: unknown }>,
  saved: [] as Array<Record<string, unknown>>,
  saveError: null as Error | null,
  audits: [] as Array<Record<string, unknown>>,
  copies: [] as Array<Record<string, unknown>>,
  copyResult: { ok: true, status: 'queued', recipient: 'kund@example.test', documentSha256: 'x', communicationLogId: 'log-1' } as Record<string, unknown>,
  consentRequired: false,
  consentCalls: [] as Array<Record<string, unknown>>,
  revalidated: [] as string[],
  contractReads: [] as Array<Record<string, unknown>>,
  rows: {} as Record<string, Array<Record<string, unknown>>>,
  registrations: [] as Array<Record<string, unknown>>,
  denied: [] as string[],
  switchPoa: 'poa-stored' as string | null,
  poas: [] as Array<Record<string, unknown>>,
  poaError: null as Error | null,
  poaSteps: [] as Array<Record<string, unknown> & { step: string }>,
  archiveError: null as Error | null,
}))

vi.mock('server-only', () => ({}))
const guarded = vi.hoisted(() => ({ access: vi.fn(async (_input: unknown) => 'none') }))
vi.mock('@/lib/customers/protectedIdentity', async original => ({ ...await original<object>(), protectedCustomerAccess: guarded.access }))
vi.mock('next/cache', () => ({ revalidatePath: (path: string) => { io.revalidated.push(path) } }))
vi.mock('next/navigation', () => ({ unstable_rethrow: () => undefined }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: async () => ({ userId: 'staff-a' }),
  requireCompanyOperationalActionAccess: async (companyId: string, requirement: string[] | { anyOf: string[] }) => {
    const permissions = Array.isArray(requirement) ? requirement : requirement.anyOf
    if (permissions.every((permission) => io.denied.includes(permission))) throw new Error('Unauthorized')
    if (!io.staffCompanies.includes(companyId)) throw new Error('Unauthorized')
    return { userId: 'staff-a' }
  },
}))
vi.mock('@/lib/tenant/entityGuards', () => ({
  loadCustomerTenantContext: async (customerId: string) => {
    const companyId = io.customerCompany[customerId]
    if (!companyId) throw new Error('Kunden hittades inte.')
    return { companyId, customer: { id: customerId, company_id: companyId } }
  },
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    from(table: string) {
      const filters: Record<string, unknown> = {}
      const builder = {
        select: () => builder,
        eq: (key: string, value: unknown) => { filters[key] = value; return builder },
        maybeSingle: async () => {
          if (table !== 'customer_contracts') return { data: null, error: null }
          io.contractReads.push({ ...filters })
          const row = io.contracts.find((contract) => Object.entries(filters).every(([key, value]) => contract[key] === value))
          return { data: row ?? null, error: null }
        },
      }
      return builder
    },
  }),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    // N37: company-filtered reads (customer kind, facility id, fullmakt) and the registration command.
    from(table: string) {
      const filters: Array<(row: Record<string, unknown>) => boolean> = []
      const builder = {
        select: () => builder, order: () => builder, neq: () => builder, not: () => builder,
        eq: (key: string, value: unknown) => { filters.push((row) => row[key] === value); return builder },
        in: (key: string, values: unknown[]) => { filters.push((row) => values.includes(row[key])); return builder },
        maybeSingle: async () => ({ data: (io.rows[table] ?? []).find((row) => filters.every((filter) => filter(row))) ?? null, error: null }),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: (io.rows[table] ?? []).filter((row) => filters.every((filter) => filter(row))), error: null }).then(resolve),
      }
      return builder
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === 'gridex_supplier_switch_power_of_attorney_v1') return { data: io.switchPoa, error: null }
      io.registrations.push({ name, uploadsBefore: io.uploads.length, ...args })
      return { data: { id: 'registration-1', customer_kind: 'consumer' }, error: null }
    },
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string, body: Buffer, options: Record<string, unknown>) => {
          io.uploads.push({ bucket, path, sha256: createHash('sha256').update(body).digest('hex'), contentType: options.contentType })
          return { error: null }
        },
      }),
    },
  },
}))
vi.mock('@/lib/customer-contracts/signedAgreementDocument', () => ({
  registerSignedAgreementDocument: async (input: Record<string, unknown>) => {
    if (io.saveError) throw io.saveError
    io.saved.push(input)
    return { id: `authorization-${io.saved.length}` }
  },
}))
vi.mock('@/lib/operations/db', () => ({
  saveCustomerAuthorizationDocument: async (_client: unknown, input: Record<string, unknown>) => {
    if (io.saveError) throw io.saveError
    io.saved.push(input)
    return { id: `authorization-${io.saved.length}` }
  },
  savePowerOfAttorney: async (_client: unknown, input: Record<string, unknown>) => {
    if (io.poaError) throw io.poaError
    io.poas.push(input)
    return { id: `poa-${io.poas.length}` }
  },
  buildDocumentUploadIdempotencyKey: (input: Record<string, unknown>) => `${input.documentType}:${input.fileChecksum}`,
  createAuditLogEntry: async (_client: unknown, input: Record<string, unknown>) => { io.poaSteps.push({ step: 'audit', ...input }) },
}))
vi.mock('@/lib/operations/powerOfAttorneyWorkflow', () => ({
  powerOfAttorneyCoverageFromScopes: (scopes: string[]) => ({ scopes }),
  ensureAuthorizationScopeFromPowerOfAttorney: async (input: Record<string, unknown>) => { io.poaSteps.push({ step: 'scope', ...input }); return 'scope-1' },
  resolveCustomerBlockersAfterSignedPowerOfAttorney: async (input: Record<string, unknown>) => { io.poaSteps.push({ step: 'blockers', ...input }); return { resolved: 0 } },
}))
vi.mock('@/lib/customers/poaDocuments', () => ({
  ensurePoaPdfArchive: async (input: Record<string, unknown>) => {
    if (io.archiveError) throw io.archiveError
    io.poaSteps.push({ step: 'archive', ...input })
  },
}))
vi.mock('@/lib/customers/uploadedPoaUnblock', () => ({
  unblockWorkWaitingForUploadedPoa: async (input: Record<string, unknown>) => { io.poaSteps.push({ step: 'unblock', ...input }); return { status: 'done' } },
}))
vi.mock('@/lib/customer-legal/dynamicPriceConsent', () => ({
  STAFF_DYNAMIC_PRICE_CONSENT_REQUIRED_MESSAGE: 'Bekräfta kundens samtycke till kvartspris.',
  confirmStaffDynamicPriceConsentForImport: async (input: Record<string, unknown>) => {
    io.consentCalls.push(input)
    if (io.consentRequired && input.confirmed !== true) throw new Error('dynamic_price_consent_required')
    return io.consentRequired ? 'recorded' : 'not_required'
  },
  contractQuarterHourPriceConsentRequirement: async (_companyId: string, contract: Record<string, unknown>) => ({
    required: contract.contract_type === 'variable_quarterly',
  }),
}))
vi.mock('@/lib/customer-contracts/signedContractCopy', () => ({
  sendSignedContractCopy: async (input: Record<string, unknown>) => {
    io.copies.push(input)
    return io.copyResult
  },
}))
vi.mock('@/lib/audit/actionLogger', () => ({
  logAdminActionAndUsage: async (input: Record<string, unknown>) => { io.audits.push(input) },
}))
vi.mock('@/lib/customer-contracts/db', () => ({
  listCustomerContractsByCustomerId: async (customerId: string, options: { companyId?: string | null }) =>
    io.contracts.filter((contract) => contract.customer_id === customerId && (!options.companyId || contract.company_id === options.companyId)),
}))

import { uploadSignedAgreementForContractAction } from '@/app/admin/customers/[id]/contracts/[contractId]/signed-upload-actions'
import {
  importSignedAgreementForContract,
  signedAgreementObjectPath,
} from '@/lib/customer-contracts/importSignedAgreement'
import SignedAgreementUploadPanel, { unsignedContractsForUpload } from '@/components/admin/customers/contracts/SignedAgreementUploadPanel'
import { UPLOADED_SALE } from './helpers/salesChannelFixture'
import type { CustomerContractRow } from '@/lib/customer-contracts/types'

const PDF_BYTES = '%PDF-1.4\n% synthetic signed agreement, no customer data\n%%EOF'
const PDF_SHA = createHash('sha256').update(PDF_BYTES).digest('hex')

function contract(overrides: Partial<Contract> & { id: string }): Contract {
  return {
    company_id: COMPANY_A, customer_id: CUSTOMER_A, status: 'pending_signature', signed_at: null,
    site_id: SITE_A, customer_site_id: SITE_A, metering_point_id: METER_A,
    contract_name: 'Elavtal Rörligt', contract_type: 'variable_monthly', created_at: '2026-12-01T09:00:00Z',
    ...overrides,
  }
}

function form(input: {
  customerId?: string
  contractId?: string
  file?: File | null
  signedDate?: string
  consent?: boolean
  sales?: Record<string, string>
} = {}) {
  const data = new FormData()
  data.set('customer_id', input.customerId ?? CUSTOMER_A)
  data.set('customer_contract_id', input.contractId ?? CONTRACT_A)
  const file = input.file === undefined ? new File([PDF_BYTES], 'Signerat avtal.pdf', { type: 'application/pdf' }) : input.file
  if (file) data.set('signed_agreement_file', file)
  data.set('signed_date', input.signedDate ?? '2026-12-18')
  for (const [name, value] of Object.entries(input.sales ?? { sales_channel: 'company_premises' })) data.set(name, value)
  if (input.consent) data.set('dynamic_price_consent', 'yes')
  return data
}

function poa(overrides: Record<string, unknown>) {
  return { status: 'signed', signed_at: '2026-12-01T10:00:00Z', valid_from: '2026-12-01', valid_to: null, revoked_at: null, site_id: null, customer_site_id: null,
    metering_point_id: null, signed_scope_snapshot: ['supplier_switch', 'facility_information_lookup'], ...overrides }
}

const upload = (data: FormData) => uploadSignedAgreementForContractAction({ status: 'idle' }, data)

beforeEach(() => {
  io.contracts = [
    contract({ id: CONTRACT_A }),
    contract({ id: CONTRACT_A_SIGNED, status: 'signed', signed_at: '2026-11-01T10:00:00Z' }),
    contract({ id: CONTRACT_B, company_id: COMPANY_B, customer_id: CUSTOMER_B, site_id: null, customer_site_id: null, metering_point_id: null }),
  ]
  io.customerCompany = { [CUSTOMER_A]: COMPANY_A, [CUSTOMER_B]: COMPANY_B }
  io.staffCompanies = [COMPANY_A]
  io.registrations = []
  io.denied = []; io.switchPoa = 'poa-stored'; io.poas = []; io.poaError = null; io.poaSteps = []; io.archiveError = null
  io.rows = {
    customers: [{ id: CUSTOMER_A, company_id: COMPANY_A, customer_type: 'private', org_number: null }, { id: CUSTOMER_B, company_id: COMPANY_B, customer_type: 'private', org_number: null }],
    customer_sites: [{ id: SITE_A, company_id: COMPANY_A, customer_id: CUSTOMER_A, facility_id: '735999000000000017' }],
    powers_of_attorney: [poa({ id: 'poa-b', company_id: COMPANY_B, customer_id: CUSTOMER_B })],
  }
  io.uploads = []; io.saved = []; io.saveError = null; io.audits = []; io.copies = []
  io.copyResult = { ok: true, status: 'queued', recipient: 'kund@example.test', documentSha256: PDF_SHA, communicationLogId: 'log-1' }
  io.consentRequired = false; io.consentCalls = []; io.revalidated = []; io.contractReads = []
})

describe('customer card: signed PDF for an existing unsigned contract (plan §11 phase 1)', () => {
  it('imports the PDF under the company-bound key with its sha256, audits it and reports the customer copy', async () => {
    const state = await upload(form())

    expect(state).toEqual({
      status: 'imported',
      copy: 'queued',
      message: 'Det signerade avtalet är registrerat och avtalet är signerat. En kopia av det signerade avtalet har köats till kund@example.test.',
    })
    expect(io.contractReads).toEqual([{ id: CONTRACT_A, company_id: COMPANY_A, customer_id: CUSTOMER_A }])
    const [stored, archived, ...others] = io.uploads
    expect(others).toEqual([])
    // The contract archive gets an exact copy: the switch and the customer's copy read it there.
    expect(archived).toEqual({ bucket: 'customer-contract-documents', path: `${COMPANY_A}/${CONTRACT_A}/signed-contract-${PDF_SHA}.pdf`, sha256: PDF_SHA, contentType: 'application/pdf' })
    expect(stored.bucket).toBe('customer-documents')
    expect(stored.sha256).toBe(PDF_SHA)
    expect(stored.contentType).toBe('application/pdf')
    expect(stored.path).toMatch(new RegExp(
      `^companies/${COMPANY_A}/customers/${CUSTOMER_A}/site-${SITE_A}/complete_agreement/\\d{4}-\\d{2}-\\d{2}T[0-9-]+Z_Signerat_avtal\\.pdf$`,
    ))
    expect(io.saved).toHaveLength(1)
    expect(io.saved[0]).toMatchObject({
      companyId: COMPANY_A,
      customer_id: CUSTOMER_A,
      customer_contract_id: CONTRACT_A,
      site_id: SITE_A,
      metering_point_id: METER_A,
      mime_type: 'application/pdf',
      storage_bucket: 'customer-documents',
      file_path: stored.path,
      file_checksum: PDF_SHA,
      metadata: {
        source: 'customer_intake',
        documentRole: 'signed_agreement',
        channel: 'customer_card_signed_upload',
        declaredSignedDate: '2026-12-18',
      },
    })
    expect(io.copies).toEqual([{ companyId: COMPANY_A, contractId: CONTRACT_A, customerId: CUSTOMER_A, source: 'signed_upload', actorUserId: 'staff-a' }])
    expect(io.audits).toHaveLength(1)
    expect(io.audits[0]).toMatchObject({
      companyId: COMPANY_A,
      actorUserId: 'staff-a',
      customerId: CUSTOMER_A,
      entityType: 'customer_contract',
      entityId: CONTRACT_A,
      action: 'customer_contract.signed_agreement_uploaded',
      metadata: {
        customerId: CUSTOMER_A, contractId: CONTRACT_A, siteId: SITE_A, meteringPointId: METER_A,
        previousStatus: 'pending_signature', channel: 'customer_card_signed_upload', declaredSignedDate: '2026-12-18',
        authorizationDocumentId: 'authorization-1', documentSha256: PDF_SHA,
        storageBucket: 'customer-documents', storagePath: stored.path, customerCopy: 'queued',
      },
    })
    expect(io.revalidated).toEqual([
      `/admin/customers/${CUSTOMER_A}`,
      `/admin/customers/${CUSTOMER_A}/contracts/${CONTRACT_A}/signature`,
    ])
  })

  it('a contract of another company or customer is never read, written or audited (two companies)', async () => {
    // Company A staff posting company B's contract under their own customer.
    expect(await upload(form({ contractId: CONTRACT_B }))).toEqual({ status: 'refused', message: 'Avtalet hittades inte för den här kunden.' })
    expect(io.contractReads).toEqual([{ id: CONTRACT_B, company_id: COMPANY_A, customer_id: CUSTOMER_A }])

    // Company A staff posting company B's customer: refused at the company permission.
    expect(await upload(form({ customerId: CUSTOMER_B, contractId: CONTRACT_B }))).toEqual({
      status: 'refused', message: 'Du saknar behörighet att registrera ett signerat avtal för den här kunden.',
    })
    expect(io.contractReads).toHaveLength(1)
    expect(io.uploads).toEqual([])
    expect(io.saved).toEqual([])
    expect(io.audits).toEqual([])
    expect(io.copies).toEqual([])

    // Company B staff upload company B's own contract into company B only.
    io.staffCompanies = [COMPANY_B]
    const state = await upload(form({ customerId: CUSTOMER_B, contractId: CONTRACT_B }))
    expect(state.status).toBe('imported')
    expect(io.uploads.map((row) => row.path.split('/').slice(0, 5).join('/'))).toEqual([
      `companies/${COMPANY_B}/customers/${CUSTOMER_B}/customer`,
      `${COMPANY_B}/${CONTRACT_B}/signed-contract-${PDF_SHA}.pdf`,
    ])
    expect(io.saved.map((row) => [row.companyId, row.customer_id, row.customer_contract_id, row.site_id])).toEqual([
      [COMPANY_B, CUSTOMER_B, CONTRACT_B, null],
    ])
    expect(io.audits.map((row) => row.companyId)).toEqual([COMPANY_B])
  })

  it('a protected customer without the permission: no bytes are written', async () => {
    guarded.access.mockResolvedValueOnce('denied')
    expect((await upload(form())).status).toBe('refused')
    expect(io.uploads).toEqual([])
    expect(io.saved).toEqual([])
  })

  it('refuses a signed contract and invalid ids before any bytes are written', async () => {
    expect(await upload(form({ contractId: CONTRACT_A_SIGNED }))).toEqual({
      status: 'refused', message: 'Avtalet är redan signerat. Ett annat signerat avtal kan inte registreras på det.',
    })
    expect((await upload(form({ contractId: 'not-a-uuid' }))).status).toBe('refused')
    io.contracts.push(contract({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', status: 'cancelled' }))
    expect(await upload(form({ contractId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }))).toEqual({
      status: 'refused', message: 'Ett signerat avtal kan bara registreras på ett utkast eller ett avtal som väntar på signering.',
    })
    expect(io.uploads).toEqual([])
    expect(io.saved).toEqual([])
  })

  it('checks the file, its PDF header and the signing date', async () => {
    const notPdf = await upload(form({ file: new File(['hej'], 'avtal.txt', { type: 'text/plain' }) }))
    expect(notPdf).toEqual({ status: 'refused', message: 'Det signerade avtalet måste vara en PDF-fil.', field: 'signed_agreement_file' })
    const fakePdf = await upload(form({ file: new File(['<html>'], 'avtal.pdf', { type: 'application/pdf' }) }))
    expect(fakePdf).toMatchObject({ status: 'refused', field: 'signed_agreement_file' })
    const missing = await upload(form({ file: null }))
    expect(missing).toMatchObject({ status: 'refused', field: 'signed_agreement_file' })
    const future = await upload(form({ signedDate: '2999-01-01' }))
    expect(future).toEqual({ status: 'refused', message: 'Signeringsdatum kan inte vara i framtiden.', field: 'signed_date' })
    expect(io.uploads).toEqual([])
    expect(io.saved).toEqual([])
  })

  it('a quarter-hour contract needs the staff consent confirmation; it is passed to the import', async () => {
    io.consentRequired = true
    const refused = await upload(form())
    expect(refused).toEqual({ status: 'refused', message: 'Bekräfta kundens samtycke till kvartspris.', field: 'dynamic_price_consent' })
    expect(io.uploads).toEqual([])
    expect(io.saved).toEqual([])
    expect(io.audits).toMatchObject([{ action: 'customer_contract.signed_agreement_upload_refused', companyId: COMPANY_A, metadata: { refusalCode: 'dynamic_price_consent_required' } }])

    const accepted = await upload(form({ consent: true }))
    expect(accepted.status).toBe('imported')
    expect(io.consentCalls.at(-1)).toMatchObject({ companyId: COMPANY_A, customerId: CUSTOMER_A, contractId: CONTRACT_A, confirmed: true, actorUserId: 'staff-a' })
  })

  it('maps the import trigger refusal for an already finalized contract and audits it', async () => {
    io.saveError = new Error('admin_signed_contract_import_contract_already_finalized')
    const state = await upload(form())
    expect(state).toEqual({ status: 'refused', message: 'Avtalet är redan signerat. Ett annat signerat avtal kan inte registreras på det.' })
    expect(io.audits).toMatchObject([{ action: 'customer_contract.signed_agreement_upload_refused', entityId: CONTRACT_A, metadata: { refusalCode: 'already_finalized' } }])
    expect(io.copies).toEqual([])

    io.saveError = new Error('connection reset')
    expect(await upload(form())).toEqual({
      status: 'refused',
      message: 'Det signerade avtalet kunde inte registreras. Kontrollera avtalets status på kundkortet innan du försöker igen.',
    })
  })

  it('a held customer copy (unverified sender) is shown as waiting, never as sent', async () => {
    io.copyResult = { ok: false, code: 'sender_unverified', message: 'Kopian väntar tills bolagets avsändardomän är verifierad.' }
    const state = await upload(form())
    expect(state).toEqual({
      status: 'imported',
      copy: 'held',
      message: 'Det signerade avtalet är registrerat och avtalet är signerat. Kopian väntar tills bolagets avsändardomän är verifierad.',
    })
    expect(io.audits[0]).toMatchObject({ metadata: { customerCopy: 'held' } })
  })
})

describe('N37: how the contract was sold, and the fullmakt for a missing facility id', () => {
  const PHONE = { sales_channel: 'telephone_company_initiative', sales_call_at: '2026-12-16T10:00', sales_offer_sent_at: '2026-12-17T09:00', sales_offer_sent_method: 'email',
    sales_invalidity_notice: 'yes', sales_withdrawal_information: 'yes' }

  it('sends the evidence with the document, so that a refused import never replaces the registration behind the customer\'s link', async () => {
    expect((await upload(form({ sales: PHONE }))).status).toBe('imported')
    expect(io.saved[0]).toMatchObject({ companyId: COMPANY_A, customer_id: CUSTOMER_A, customer_contract_id: CONTRACT_A,
      metadata: { salesChannelRegistration: { sales_channel: 'telephone_company_initiative', offer_sent_method: 'email', customer_signed_on: '2026-12-18' } } })
    io.saved = []; io.saveError = new Error('admin_signed_contract_import_manual_binding_requires_reconciliation')
    expect((await upload(form({ sales: PHONE }))).status).toBe('refused')
    expect(io.registrations).toEqual([])
  })

  it.each([
    ['no channel', {}, 'sales_channel'],
    ['signed before the written offer', { ...PHONE, sales_offer_sent_at: '2026-12-19T09:00' }, 'sales_offer_sent_at'],
    ['no paper or consent at the customer', { sales_channel: 'off_premises', sales_withdrawal_information: 'yes' }, 'sales_information_form'],
  ])('refuses %s: nothing is registered or stored, and the refusal is audited', async (_name, sales, refusedField) => {
    expect(await upload(form({ sales }))).toMatchObject({ status: 'refused', field: refusedField })
    expect(io.registrations).toEqual([]); expect(io.uploads).toEqual([]); expect(io.saved).toEqual([])
    expect(io.audits).toMatchObject([{ action: 'customer_contract.signed_agreement_upload_refused', companyId: COMPANY_A }])
  })

  it('shows the text of a refusal from the database', async () => {
    io.saveError = new Error('sales_channel_signed_before_offer')
    expect(await upload(form({ sales: PHONE }))).toMatchObject({ status: 'refused', message: expect.stringContaining('Avtalet är då ogiltigt') })
  })

  it('needs a fullmakt only when the facility id is missing, and only the customer\'s own valid one counts', async () => {
    io.rows.customer_sites[0].facility_id = null
    for (const rows of [[], [poa({ company_id: COMPANY_B, customer_id: CUSTOMER_A })], [poa({ company_id: COMPANY_A, customer_id: CUSTOMER_A, valid_to: '2026-12-02' })],
      [poa({ company_id: COMPANY_A, customer_id: CUSTOMER_A, revoked_at: '2026-12-02T10:00:00Z' })], [poa({ company_id: COMPANY_A, customer_id: CUSTOMER_A, signed_scope_snapshot: ['move_out'] })]]) {
      io.rows.powers_of_attorney = rows
      expect(await upload(form())).toMatchObject({ status: 'refused', message: expect.stringContaining('fullmakt') })
    }
    expect(io.uploads).toEqual([])
    io.rows.powers_of_attorney = [poa({ company_id: COMPANY_A, customer_id: CUSTOMER_A })]
    expect((await upload(form())).status).toBe('imported')
  })
})

describe('the fullmakt inside the uploaded agreement (owner decision 2026-12-22)', () => {
  const SWITCH = { sales_channel: 'company_premises', poa_in_agreement_switch: 'yes', poa_in_agreement_signer: 'Anna Exempel' }
  const BOTH = { ...SWITCH, poa_in_agreement_information: 'yes' }

  it('registers exactly what staff ticked, bound to the contract, with the agreement as evidence and a certificate for the grid owner', async () => {
    const state = await upload(form({ sales: BOTH }))
    expect(state).toMatchObject({ status: 'imported', message: expect.stringContaining('gäller till och med 2027-12-17') })
    expect(state).not.toHaveProperty('poaWarning')
    expect(io.uploads.map((row) => row.bucket)).toEqual(['customer-documents', 'customer-contract-documents'])
    expect(io.poas).toEqual([expect.objectContaining({
      companyId: COMPANY_A, customer_id: CUSTOMER_A, site_id: SITE_A, customer_contract_id: CONTRACT_A, scope: 'supplier_switch', status: 'signed',
      method: 'pdf_upload', accepted_source: 'admin_manual', signed_at: '2026-12-18', signer_name: 'Anna Exempel', signer_identity_number: null,
      signedScopes: ['supplier_switch', 'facility_information_lookup'], valid_from: '2026-12-18', valid_to: '2027-12-17', document_path: null,
      scopeSummary: expect.objectContaining({ source: 'signed_agreement_upload', agreement_sha256: PDF_SHA, agreement_signed_on: '2026-12-18', grid_owner_document: 'certificate' }),
    })])
    expect(io.saved[1]).toMatchObject({ companyId: COMPANY_A, document_type: 'power_of_attorney', status: 'active', power_of_attorney_id: 'poa-1',
      customer_contract_id: CONTRACT_A, site_id: SITE_A, file_path: io.uploads[0].path, file_checksum: PDF_SHA })
    expect(io.poaSteps.map((row) => row.step)).toEqual(['scope', 'blockers', 'archive', 'unblock', 'audit'])
    expect(io.poaSteps.at(-1)).toMatchObject({ companyId: COMPANY_A, actorUserId: 'staff-a', action: 'power_of_attorney.registered_from_signed_agreement',
      metadata: { agreementSha256: PDF_SHA, contractId: CONTRACT_A, staffConfirmed: ['supplier_switch', 'facility_information_lookup'], gridOwnerDocument: 'certificate' } })
  })

  it('the whole agreement is what the grid owner gets only when staff expressly chose it', async () => {
    await upload(form({ sales: { ...BOTH, poa_in_agreement_send_whole: 'yes' } }))
    expect(io.poas).toMatchObject([{ document_path: io.uploads[0].path, scopeSummary: { grid_owner_document: 'whole_agreement' } }])
    expect(io.poaSteps.at(-1)).toMatchObject({ metadata: { gridOwnerDocument: 'whole_agreement' } })
  })

  it('without the switch fullmakt the agreement is valid, the switch is said to be stopped, and the link can be sent', async () => {
    io.switchPoa = null
    const warning = { message: expect.stringContaining('leverantörsbytet kan inte starta'), href: `/admin/customers/${CUSTOMER_A}/fullmaktslank` }
    expect(await upload(form())).toMatchObject({ status: 'imported', poaWarning: warning })
    expect(io.poas).toEqual([])
    const information = { sales_channel: 'company_premises', poa_in_agreement_information: 'yes', poa_in_agreement_signer: 'Anna Exempel' }
    expect(await upload(form({ sales: information }))).toMatchObject({ status: 'imported', poaWarning: warning })
    expect(io.poas).toMatchObject([{ signedScopes: ['facility_information_lookup'], scopeSummary: { supplier_switch: false } }])
  })

  it('the information fullmakt in the agreement is enough when the facility id is missing; the switch fullmakt alone is not', async () => {
    io.rows.customer_sites[0].facility_id = null
    expect(await upload(form({ sales: SWITCH }))).toMatchObject({ status: 'refused', message: expect.stringContaining('Anläggnings-ID saknas') })
    expect(io.uploads).toEqual([])
    expect((await upload(form({ sales: BOTH }))).status).toBe('imported')
  })

  it.each([
    ['no signer', { ...SWITCH, poa_in_agreement_signer: ' ' }, 'poa_in_agreement_signer'],
    ['a last day before the signature', { ...SWITCH, poa_in_agreement_last_day: '2026-12-18' }, 'poa_in_agreement_last_day'],
    ['more than 36 months', { ...SWITCH, poa_in_agreement_last_day: '2029-12-18' }, 'poa_in_agreement_last_day'],
  ])('refuses %s before anything is written', async (_name, sales, field) => {
    expect(await upload(form({ sales }))).toMatchObject({ status: 'refused', field })
    expect([io.uploads, io.registrations, io.poas]).toEqual([[], [], []])
  })

  it('refuses a fullmakt that has already ended, and takes the last day the agreement names', async () => {
    expect(await upload(form({ signedDate: '2020-01-10', sales: SWITCH }))).toMatchObject({ status: 'refused', message: expect.stringContaining('till och med 2021-01-09') })
    expect((await upload(form({ sales: { ...SWITCH, poa_in_agreement_last_day: '2028-06-30' } }))).status).toBe('imported')
    expect(io.poas).toMatchObject([{ valid_to: '2028-06-30' }])
  })

  it('needs the fullmakt permission in the customer\'s company, and a facility', async () => {
    io.denied = ['masterdata.write', 'poa.write']
    expect(await upload(form({ sales: SWITCH }))).toMatchObject({ status: 'refused', message: expect.stringContaining('behörighet att registrera fullmakter') })
    expect(io.uploads).toEqual([])
    expect((await upload(form())).status).toBe('imported')
    io.denied = []
    io.contracts[0].site_id = null; io.contracts[0].customer_site_id = null
    expect(await upload(form({ sales: SWITCH }))).toMatchObject({ status: 'refused', message: expect.stringContaining('behöver en anläggning') })
  })

  it('a failure after the import never says the agreement failed, and points to the fullmakt', async () => {
    io.poaError = new Error('connection reset')
    expect(await upload(form({ sales: SWITCH }))).toMatchObject({ status: 'imported',
      poaWarning: { message: expect.stringContaining('fullmakten i avtalet kunde inte registreras'), href: `/admin/customers/${CUSTOMER_A}/fullmaktslank` } })
    io.poaError = null; io.archiveError = new Error('storage down')
    const state = await upload(form({ sales: SWITCH }))
    expect(state).toMatchObject({ status: 'imported', message: expect.stringContaining('kunde inte arkiveras ännu') })
    expect(io.poaSteps.at(-1)).toMatchObject({ step: 'audit', metadata: { failures: { archive: 'storage down' } } })
  })

  it('the form asks for the two fullmakter one by one, unticked', async () => {
    const html = renderToStaticMarkup(await SignedAgreementUploadPanel({ customerId: CUSTOMER_A, companyId: COMPANY_A }))
    for (const name of ['poa_in_agreement_information', 'poa_in_agreement_switch']) {
      const input = html.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`))?.[0]
      expect(input).toContain('type="checkbox"')
      expect(input).not.toContain('checked')
    }
    expect(html).not.toContain('name="poa_in_agreement_signer"')
  })
})

describe('open facility decisions are reachable from the customer card', () => {
  const issue = (overrides: Record<string, unknown>) => ({ id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', company_id: COMPANY_A, customer_id: CUSTOMER_A,
    issue_type: 'contract_send_value_conflict', status: 'open', metadata: { contract_id: CONTRACT_A }, ...overrides })
  const render = async () => renderToStaticMarkup(await SignedAgreementUploadPanel({ customerId: CUSTOMER_A, companyId: COMPANY_A }))

  it('links to the open row of the contract, never to a closed one or another company\'s', async () => {
    io.rows.facility_data_quality_issues = [issue({})]
    expect(await render()).toContain(`href="/admin/customers/${CUSTOMER_A}/contracts/${CONTRACT_A}/facility-values?issue=eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"`)
    io.rows.facility_data_quality_issues = [issue({ company_id: COMPANY_B }), issue({ status: 'resolved' }), issue({ issue_type: 'other' })]
    expect(await render()).not.toContain('facility-values')
  })
})

describe('object keys of the signed-agreement import', () => {
  it('the contract-create channel keeps its earlier key and return value', async () => {
    const result = await importSignedAgreementForContract({
      companyId: COMPANY_A, customerId: CUSTOMER_A, contractId: CONTRACT_A, siteId: SITE_A, meteringPointId: null,
      file: new File([PDF_BYTES], 'avtal.pdf', { type: 'application/pdf' }),
      declaredSignedDate: null, dynamicPriceConsentConfirmed: false, actorUserId: 'staff-a', salesChannel: UPLOADED_SALE,
    })
    expect(result).toEqual({ documentId: 'authorization-1' })
    expect(io.uploads[0].path).toMatch(new RegExp(`^${CUSTOMER_A}/site-${SITE_A}/complete_agreement/[0-9TZ-]+_avtal\\.pdf$`))
    expect(io.saved[0]).toMatchObject({ metadata: { channel: 'admin_contract_create' }, notes: 'Signerat avtal uppladdat när avtalet skapades.' })
  })

  it('the customer-card key is company-bound, refuses non-UUID scope and keeps .pdf within 255 characters', () => {
    const base = { channel: 'customer_card_signed_upload' as const, companyId: COMPANY_A, customerId: CUSTOMER_A, stamp: '2026-12-20T10-00-00-000Z' }
    expect(signedAgreementObjectPath({ ...base, siteId: null, fileName: 'Kund åäö avtal.pdf' }))
      .toBe(`companies/${COMPANY_A}/customers/${CUSTOMER_A}/customer/complete_agreement/2026-12-20T10-00-00-000Z_Kund_a_a_o_avtal.pdf`)
    expect(() => signedAgreementObjectPath({ ...base, companyId: 'company-a', siteId: null, fileName: 'a.pdf' })).toThrow('signed_agreement_object_scope_invalid')
    expect(() => signedAgreementObjectPath({ ...base, siteId: '../x', fileName: 'a.pdf' })).toThrow('signed_agreement_object_scope_invalid')
    const long = signedAgreementObjectPath({ ...base, siteId: SITE_A, fileName: `${'x'.repeat(400)}.pdf` })
    const segments = long.split('/')
    expect(segments).toHaveLength(7)
    expect(segments[6].length).toBeLessThanOrEqual(255)
    expect(segments[6]).toMatch(/^[A-Za-z0-9][A-Za-z0-9._-]*\.pdf$/)
  })
})

describe('the customer card panel lists only the customer\'s own unsigned contracts', () => {
  it('filters by company, customer, status and signing time', () => {
    const rows = [
      ...io.contracts,
      contract({ id: 'c-draft', status: 'draft' }),
      contract({ id: 'c-failed', status: 'signature_failed' }),
      contract({ id: 'c-active', status: 'active', signed_at: '2026-10-01T00:00:00Z' }),
      contract({ id: 'c-other-customer', customer_id: CUSTOMER_B }),
    ] as unknown as CustomerContractRow[]
    expect(unsignedContractsForUpload(rows, { companyId: COMPANY_A, customerId: CUSTOMER_A }).map((row) => row.id))
      .toEqual([CONTRACT_A, 'c-draft', 'c-failed'])
  })

  it('renders the upload form for company A\'s unsigned contract and the consent box only where needed', async () => {
    io.contracts.push(contract({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', contract_name: 'Kvartsavtal', contract_type: 'variable_quarterly', status: 'draft' }))
    const html = renderToStaticMarkup(await SignedAgreementUploadPanel({ customerId: CUSTOMER_A, companyId: COMPANY_A }))
    expect(html).toContain('Registrera signerat avtal')
    expect(html).toContain(`value="${CONTRACT_A}"`)
    expect(html).toContain('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
    expect(html).not.toContain(`value="${CONTRACT_A_SIGNED}"`)
    // N37: the earlier signed contract is shown as missing its sales channel, unchanged.
    expect(html).toContain('Uppgift om hur avtalet såldes saknas.')
    expect(html).toContain(`href="/admin/customers/${CUSTOMER_A}/contracts/${CONTRACT_A_SIGNED}/signature"`)
    expect(html.match(/name="sales_channel"/g)).toHaveLength(4)
    expect(html).not.toContain(CONTRACT_B)
    expect(html).toContain('name="signed_agreement_file"')
    // Two contracts: nothing is preselected, so no consent box until one is chosen.
    expect(html).not.toContain('name="dynamic_price_consent"')

    io.contracts = [contract({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', contract_type: 'variable_quarterly', status: 'draft' })]
    const single = renderToStaticMarkup(await SignedAgreementUploadPanel({ customerId: CUSTOMER_A, companyId: COMPANY_A }))
    expect(single).toContain('name="dynamic_price_consent"')
  })
})
