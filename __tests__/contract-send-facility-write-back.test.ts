// Plan §11 (phase 2, avtalsmallar-plan): after a contract is sent for signing, the
// facility values of the frozen document are written back to the contract's own
// site and metering point (registerContractSendFacility ->
// gridex_register_contract_facility_values_v1). Checked here, calling the code:
// the wrapper (address fill only, the RPC arguments, failure as a notice), the send
// action (write-back after the send, a conflict goes to the confirm page, the notice
// otherwise, nothing written when the send fails), and the confirm/keep actions
// (values from the database conflict row, company and permission binding). Two
// companies, synthetic ids; the SQL itself is proved in
// contract-send-facility-write-back-sql.test.ts.
// Owner decisions 2026-12-20 (811000, SQL in contract-facility-confirmed-overwrite-sql.test.ts):
// protected conflicts (grid-owner verified, signed) and meter_point_id conflicts are read
// from the database row and confirmed with the derived facility id.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ContractSendFacility } from '@/lib/customer-contracts/contractSendFacility'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  rpc: vi.fn(),
  address: vi.fn(),
  send: vi.fn(),
  companyOf: {} as Record<string, string>,
  scopedPermissions: {} as Record<string, string[]>,
}))

function query(table: string, companyId?: string) {
  const filters: Array<(r: Row) => boolean> = companyId ? [(r) => r.company_id === companyId] : []
  let one = false
  const q = {
    select: () => q,
    eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return q },
    maybeSingle: () => { one = true; return q },
    single: () => { one = true; return q },
    then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
      const rows = (io.tables[table] ?? []).filter((r) => filters.every((f) => f(r)))
      return Promise.resolve({ data: one ? rows[0] ?? null : rows, error: null }).then(resolve, reject)
    },
  }
  return q
}

vi.mock('@/lib/customer-contracts/salesChannelStore', async () => (await import('./helpers/salesChannelFixture')).salesChannelStoreMock())
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customers/protectedIdentity', async original => ({ ...await original<object>(), protectedCustomerAccess: async () => 'none' }))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw Error('REDIRECT:' + url) },
  unstable_rethrow: (e: unknown) => { if (e instanceof Error && e.message.startsWith('REDIRECT:')) throw e },
}))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: async () => ({ userId: 'staff-a' }),
  requireCompanyOperationalActionAccess: async (companyId: string, required: string[]) => {
    if (!required.every((p) => (io.scopedPermissions[companyId] ?? []).includes(p))) throw Error('Forbidden')
    return { userId: `staff-${companyId}` }
  },
}))
vi.mock('@/lib/tenant/entityGuards', () => ({
  loadCustomerTenantContext: async (customerId: string) => ({ companyId: io.companyOf[customerId] }),
  assertContractTenant: async () => undefined,
}))
vi.mock('@/lib/tenant/governance', () => ({ canSendSignatureForCompany: async () => true }))
vi.mock('@/lib/customer-contracts/autoSendSigningLink', () => ({ contractHasValidSigningSite: async () => true, SIGNING_LINK_SITE_REQUIRED_MESSAGE: 'site' }))
vi.mock('@/lib/customer-contracts/db', () => ({ getCustomerContractById: async () => null }))
vi.mock('@/components/admin/customers/contracts/actions', () => ({ updateContractAction: async () => undefined }))
vi.mock('@/lib/customer-contracts/onlineSigning', () => ({ sendOnlineContractSignatureRequest: io.send }))
vi.mock('@/lib/customer-sites/addressIntake', () => ({ applyCustomerSiteAddressCandidate: io.address }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (t: string) => query(t), rpc: io.rpc } }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: (companyId: string, table: string) => query(table, companyId) }))

import {
  confirmedFacilityValues,
  contractFacilityWriteBackNotice,
  parseWriteBackConflicts,
  registerContractSendFacility,
} from '@/lib/customer-contracts/contractFacilityWriteBack'
import { sendContractSignatureLinkAction } from '@/app/admin/customers/[id]/contracts/[contractId]/signature/actions'
import {
  confirmContractFacilityValuesAction,
  keepContractFacilityValuesAction,
} from '@/app/admin/customers/[id]/contracts/[contractId]/facility-values/actions'

function id(n: number) { return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}` }
const A = id(1), B = id(2)
const custA = id(11), custB = id(12)
const siteA = id(21), siteB = id(22)
const contractA = id(31), contractB = id(32)
const issueA = id(41), issueB = id(42)

function facility(overrides: Partial<ContractSendFacility> = {}): ContractSendFacility {
  return {
    siteId: siteA,
    values: { facilityId: '735999000000000001', gridAreaId: 'STH', priceArea: 'SE3', address: { street: 'Exempelgatan 1', postalCode: '12345', city: 'Exempelstad' } },
    changes: [{ field: 'facilityId', stored: null, entered: '735999000000000001' }],
    ...overrides,
  }
}

const done = (extra: Row = {}) => ({ data: { ok: true, site_id: siteA, changed: [], conflicts: [], refused: [], issue_id: null, ...extra }, error: null })

beforeEach(() => {
  vi.clearAllMocks()
  io.companyOf = { [custA]: A, [custB]: B }
  io.scopedPermissions = { [A]: ['contracts.write'], [B]: ['contracts.write'] }
  io.tables = {
    customer_sites: [
      { id: siteA, company_id: A, customer_id: custA, street: 'Exempelgatan 1', postal_code: '12345', city: 'Exempelstad', address_hash: 'h1' },
      { id: siteB, company_id: B, customer_id: custB, street: null, postal_code: null, city: null, address_hash: null },
    ],
    customer_contracts: [
      { id: contractA, company_id: A, customer_id: custA, status: 'pending_signature', signed_at: null },
      { id: contractB, company_id: B, customer_id: custB, status: 'draft', signed_at: null },
    ],
    customers: [{ id: custA, company_id: A, email: 'signer@example.invalid' }, { id: custB, company_id: B, email: 'other@example.invalid' }],
    facility_data_quality_issues: [
      { id: issueA, company_id: A, customer_id: custA, customer_site_id: siteA, issue_type: 'contract_send_value_conflict', status: 'open',
        metadata: { contract_id: contractA, conflicts: [{ field: 'facility_id', stored: 'OLD-111111', entered: 'NEW-222222' }] } },
      { id: issueB, company_id: B, customer_id: custB, customer_site_id: siteB, issue_type: 'contract_send_value_conflict', status: 'open',
        metadata: { contract_id: contractB, conflicts: [{ field: 'price_area_code', stored: 'SE1', entered: 'SE2' }] } },
    ],
  }
  io.rpc.mockResolvedValue(done())
  io.address.mockResolvedValue({ status: 'updated', siteId: siteB, addressHash: 'h2', normalized: 'x' })
})

describe('registerContractSendFacility', () => {
  it('sends the three identifiers to the company-bound function and never throws on a database error', async () => {
    const result = await registerContractSendFacility({ companyId: A, customerId: custA, contractId: contractA, actorUserId: 'staff-a', facility: facility() })
    expect(io.rpc).toHaveBeenCalledWith('gridex_register_contract_facility_values_v1', {
      p_company_id: A, p_customer_id: custA, p_contract_id: contractA, p_actor_user_id: 'staff-a',
      p_values: { facility_id: '735999000000000001', grid_area_code: 'STH', price_area_code: 'SE3' }, p_confirm_issue_id: null,
    })
    expect(result).toMatchObject({ status: 'done', siteId: siteA, address: 'unchanged' })
    expect(io.address).not.toHaveBeenCalled()

    io.rpc.mockResolvedValueOnce({ data: null, error: { message: 'contract_facility_permission_denied' } })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failed = await registerContractSendFacility({ companyId: A, customerId: custA, contractId: contractA, actorUserId: 'staff-a', facility: facility() })
    expect(failed).toEqual({ status: 'failed', code: 'contract_facility_permission_denied' })
    expect(contractFacilityWriteBackNotice(failed)).toMatch(/kunde inte sparas/)
    spy.mockRestore()
  })

  it('fills an empty site address through the address commit, in the contract’s own company', async () => {
    const result = await registerContractSendFacility({ companyId: B, customerId: custB, contractId: contractB, actorUserId: 'staff-b',
      facility: facility({ siteId: siteB, changes: [{ field: 'street', stored: null, entered: 'Exempelgatan 1' }] }) })
    expect(io.address).toHaveBeenCalledWith(expect.objectContaining({ companyId: B, customerId: custB, siteId: siteB,
      address: expect.objectContaining({ street: 'Exempelgatan 1', postalCode: '12345', city: 'Exempelstad', source: 'manual_intake', actorUserId: 'staff-b' }) }))
    expect(result).toMatchObject({ status: 'done', address: 'filled' })
    expect(contractFacilityWriteBackNotice(result)).toMatch(/adress sparades/)
  })

  it('never overwrites a stored address; staff are told to change it on the customer card', async () => {
    const result = await registerContractSendFacility({ companyId: A, customerId: custA, contractId: contractA, actorUserId: 'staff-a',
      facility: facility({ changes: [{ field: 'city', stored: 'Exempelstad', entered: 'Annanstad' }] }) })
    expect(io.address).not.toHaveBeenCalled()
    expect(result).toMatchObject({ status: 'done', address: 'needs_site_edit' })
    expect(contractFacilityWriteBackNotice(result)).toMatch(/Ändra adressen på kundkortet/)
  })

  it('a site of another company is not read: the write-back fails closed', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const result = await registerContractSendFacility({ companyId: A, customerId: custA, contractId: contractA, actorUserId: 'staff-a',
      facility: facility({ siteId: siteB, changes: [{ field: 'street', stored: null, entered: 'Exempelgatan 1' }] }) })
    expect(result).toEqual({ status: 'failed', code: 'write_back_failed' })
    expect(io.address).not.toHaveBeenCalled()
    expect(io.rpc).not.toHaveBeenCalled()
    spy.mockRestore()
  })

  it('explains refusals in Swedish', () => {
    const notice = contractFacilityWriteBackNotice({ status: 'done', siteId: siteA, issueId: null, address: 'unchanged', conflicts: [],
      changed: [{ field: 'price_area_code', target: 'site', from: null, to: 'SE3' }],
      refused: [{ field: 'facility_id', stored: 'OLD', entered: 'NEW', reason: 'grid_owner_verified' },
        { field: 'grid_area_code', stored: 'STH', entered: 'MMO', reason: 'contract_signed' }] })
    expect(notice).toContain('Sparat på anläggningen: elområde')
    expect(notice).toContain('nätägaren har redan verifierat')
    expect(notice).toContain('avtalet är redan signerat')
  })
})

function sendForm(customerId = custA, contractId = contractA) {
  const form = new FormData()
  form.set('customer_id', customerId)
  form.set('contract_id', contractId)
  form.set('signature_command_id', id(90))
  return form
}

describe('sendContractSignatureLinkAction write-back', () => {
  it('writes back after the send and shows what was saved', async () => {
    io.send.mockResolvedValue({ deliveryStatus: 'queued', facility: facility() })
    io.rpc.mockResolvedValue(done({ changed: [{ field: 'facility_id', target: 'site', from: null, to: '735999000000000001' }] }))
    await expect(sendContractSignatureLinkAction(sendForm())).rejects.toThrow(/REDIRECT:.*\/signature\?sent=1&delivery=queued&warning=Sparat/)
    expect(io.send).toHaveBeenCalledTimes(1)
    expect(io.rpc.mock.calls[0][1]).toMatchObject({ p_company_id: A, p_customer_id: custA, p_contract_id: contractA, p_actor_user_id: 'staff-a' })
  })

  it('a conflict goes to the confirm page, keeping the delivery state; nothing is overwritten', async () => {
    io.send.mockResolvedValue({ deliveryStatus: 'queued', held: true, facility: facility() })
    io.rpc.mockResolvedValue(done({ conflicts: [{ field: 'facility_id', stored: 'OLD-111111', entered: 'NEW-222222' }], issue_id: issueA }))
    const error = await sendContractSignatureLinkAction(sendForm()).catch((e: Error) => e)
    expect(String(error)).toMatch(new RegExp(`REDIRECT:/admin/customers/${custA}/contracts/${contractA}/facility-values\\?issue=${issueA}&delivery=held`))
    expect(io.rpc.mock.calls[0][1]).toMatchObject({ p_confirm_issue_id: null })
  })

  it('a failed send writes nothing back', async () => {
    io.send.mockRejectedValue(new Error('Signeringslänken kunde inte skickas.'))
    await expect(sendContractSignatureLinkAction(sendForm())).rejects.toThrow(/REDIRECT:.*error=/)
    expect(io.rpc).not.toHaveBeenCalled()
  })

  it('a failed write-back does not undo the send; staff get a notice', async () => {
    io.send.mockResolvedValue({ deliveryStatus: 'sent', facility: facility() })
    io.rpc.mockResolvedValue({ data: null, error: { message: 'boom' } })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(sendContractSignatureLinkAction(sendForm())).rejects.toThrow(/REDIRECT:.*sent=1&delivery=sent&warning=.*kunde%20inte%20sparas/)
    spy.mockRestore()
  })

  it('each company writes back to its own contract (two companies)', async () => {
    io.send.mockResolvedValue({ deliveryStatus: 'sent', facility: facility({ siteId: siteB, changes: [] }) })
    await sendContractSignatureLinkAction(sendForm(custB, contractB)).catch(() => undefined)
    expect(io.rpc.mock.calls[0][1]).toMatchObject({ p_company_id: B, p_customer_id: custB, p_contract_id: contractB })
  })
})

function decisionForm(customerId: string, contractId: string, issueId: string) {
  const form = new FormData()
  form.set('customer_id', customerId)
  form.set('contract_id', contractId)
  form.set('issue_id', issueId)
  return form
}

describe('facility-values decisions', () => {
  it('confirm sends the entered values of the database row with the confirmation, not form values', async () => {
    io.rpc.mockResolvedValue(done({ changed: [{ field: 'facility_id', target: 'site', from: 'OLD-111111', to: 'NEW-222222', confirmed: true }] }))
    const form = decisionForm(custA, contractA, issueA)
    form.set('facility_id', 'INJECTED-999999')
    await expect(confirmContractFacilityValuesAction(form)).rejects.toThrow(/REDIRECT:.*\/signature\?notice=Sparat/)
    expect(io.rpc).toHaveBeenCalledWith('gridex_register_contract_facility_values_v1', {
      p_company_id: A, p_customer_id: custA, p_contract_id: contractA, p_actor_user_id: `staff-${A}`,
      p_values: { facility_id: 'NEW-222222' }, p_confirm_issue_id: issueA,
    })
  })

  it('a row of another company or contract is not confirmed', async () => {
    await expect(confirmContractFacilityValuesAction(decisionForm(custA, contractA, issueB))).rejects.toThrow(/REDIRECT:.*warning=/)
    await expect(confirmContractFacilityValuesAction(decisionForm(custA, contractB, issueA))).rejects.toThrow(/REDIRECT:.*warning=/)
    expect(io.rpc).not.toHaveBeenCalled()
  })

  it('needs contracts.write in the customer’s own company', async () => {
    io.scopedPermissions = { [B]: ['contracts.write'] }
    await expect(confirmContractFacilityValuesAction(decisionForm(custA, contractA, issueA))).rejects.toThrow(/Forbidden/)
    await expect(keepContractFacilityValuesAction(decisionForm(custA, contractA, issueA))).rejects.toThrow(/Forbidden/)
    expect(io.rpc).not.toHaveBeenCalled()
  })

  it('keep closes the row through the company-bound function', async () => {
    io.rpc.mockResolvedValue({ data: { ok: true, issue_id: issueB }, error: null })
    await expect(keepContractFacilityValuesAction(decisionForm(custB, contractB, issueB))).rejects.toThrow(/REDIRECT:.*notice=/)
    expect(io.rpc).toHaveBeenCalledWith('gridex_keep_contract_facility_values_v1', {
      p_company_id: B, p_customer_id: custB, p_contract_id: contractB, p_actor_user_id: `staff-${B}`, p_issue_id: issueB,
    })
  })

  it('a stored value that changed meanwhile asks again on the new values', async () => {
    io.rpc.mockResolvedValue(done({ conflicts: [{ field: 'facility_id', stored: 'MID-444444', entered: 'NEW-222222' }], issue_id: issueA }))
    await expect(confirmContractFacilityValuesAction(decisionForm(custA, contractA, issueA))).rejects.toThrow(new RegExp(`REDIRECT:.*facility-values\\?issue=${issueA}`))
  })
})

describe('owner decisions 2026-12-20: protected values and meter_point_id', () => {
  const G1 = '735999000000000013'
  const G2 = '735999000000000020'

  it('reads protections and the verified metering point value; drops malformed entries', () => {
    expect(parseWriteBackConflicts([
      { field: 'facility_id', stored: null, entered: G2, point_stored: G1, protections: ['grid_owner_verified', 'bogus'] },
      { field: 'meter_point_id', stored: G1, entered: G2, protections: ['contract_signed'] },
      { field: 'price_area_code', stored: 'SE1', entered: 'SE2' },
      { field: 'street', stored: 'x', entered: 'y' },
      { field: 'facility_id', stored: null, entered: G2 },
    ])).toEqual([
      { field: 'facility_id', stored: null, entered: G2, pointStored: G1, protections: ['grid_owner_verified'] },
      { field: 'meter_point_id', stored: G1, entered: G2, protections: ['contract_signed'] },
      { field: 'price_area_code', stored: 'SE1', entered: 'SE2', protections: [] },
    ])
  })

  it('a meter_point_id conflict alone is confirmed with its value as the facility id; never sent as input', () => {
    expect(confirmedFacilityValues([{ field: 'meter_point_id', stored: G1, entered: G2, protections: [] }])).toEqual({ facility_id: G2 })
    expect(confirmedFacilityValues([
      { field: 'facility_id', stored: G1, entered: G2, protections: ['grid_owner_verified'] },
      { field: 'meter_point_id', stored: G1, entered: G2, protections: [] },
      { field: 'grid_area_code', stored: 'STH', entered: 'MMO', protections: ['contract_signed'] },
    ])).toEqual({ facility_id: G2, grid_area_code: 'MMO' })
  })

  it('confirm sends the derived values of the company A row with the confirmation', async () => {
    io.tables.facility_data_quality_issues[0].metadata = { contract_id: contractA, conflicts: [
      { field: 'meter_point_id', stored: G1, entered: G2, protections: ['grid_owner_verified'] },
    ] }
    io.rpc.mockResolvedValue(done({ changed: [{ field: 'meter_point_id', target: 'metering_point', from: G1, to: G2, confirmed: true, reason: 'confirmed overwrite of verified value' }] }))
    await expect(confirmContractFacilityValuesAction(decisionForm(custA, contractA, issueA))).rejects.toThrow(/REDIRECT:.*\/signature\?notice=/)
    expect(io.rpc).toHaveBeenCalledWith('gridex_register_contract_facility_values_v1', expect.objectContaining({
      p_company_id: A, p_values: { facility_id: G2 }, p_confirm_issue_id: issueA,
    }))
  })

  it('the notice says when protected values were overwritten or still need confirmation', () => {
    const overwritten = contractFacilityWriteBackNotice({ status: 'done', siteId: siteA, issueId: null, address: 'unchanged', conflicts: [], refused: [],
      changed: [{ field: 'facility_id', target: 'site', from: G1, to: G2, confirmed: true, reason: 'after signing' }] })
    expect(overwritten).toMatch(/Skyddade värden skrevs över efter bekräftelse/)
    const pending = contractFacilityWriteBackNotice({ status: 'done', siteId: siteA, issueId: issueA, address: 'unchanged', changed: [], refused: [],
      conflicts: [{ field: 'facility_id', stored: G1, entered: G2, protections: ['grid_owner_verified'] }] })
    expect(pending).toMatch(/verifierat/)
    const refused = contractFacilityWriteBackNotice({ status: 'done', siteId: siteA, issueId: null, address: 'unchanged', changed: [], conflicts: [],
      refused: [{ field: 'meter_point_id', stored: null, entered: G1, reason: 'meter_point_id_used_by_other_point' }] })
    expect(refused).toMatch(/Mätpunkts-ID sparades inte: mätpunkts-ID:t används redan/)
  })
})
