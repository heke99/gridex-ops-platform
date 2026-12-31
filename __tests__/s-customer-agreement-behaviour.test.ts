// AVT-060, AVT-010, AVT-048, AVT-012, AVT-032, AVT-094, AVT-099, PROD-219, PROD-178, AVT-043, AVT-061, AVT-062,
// AVT-020, AVT-076, AVT-007, AVT-008, AVT-005, AVT-052, AVT-068, AVT-069.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from './helpers/poaMailFakeDb'

const io = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof import('./helpers/poaMailFakeDb').createFakeDb>, rpc: vi.fn(), failAudit: false, download: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (href: string) => { throw Object.assign(new Error(decodeURIComponent(href)), { digest: 'NEXT_REDIRECT' }) } }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: 'admin' }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => table === 'audit_logs' && io.failAudit
    ? { insert: () => ({ then: (done: (r: unknown) => unknown) => Promise.resolve({ error: { message: 'nej' } }).then(done) }) }
    : io.db.client.from(table),
  rpc: (...args: unknown[]) => io.rpc(...args),
  storage: { from: () => ({ download: io.download }) },
} }))

import { frozenPriceLines } from '@/lib/customer-contracts/frozenPriceDisplay'
import { catalogPricesOverridden } from '@/lib/customer-contracts/pricingValidation'
import { DYNAMIC_PRICE_RISK_VERSION, ensureDynamicPriceConsentForSigning, websiteDynamicPriceConsent } from '@/lib/customer-legal/dynamicPriceConsent'
import { registerTermsChangeNotice } from '@/lib/customer-legal/termsChange'
import { publicPortalPowerOfAttorney } from '@/lib/customer-portal/publicDto'
import { readAdminCustomerDataChain } from '@/lib/customer-portal/supplierSwitchStatus'
import { autoSendSigningLinkAfterCreate } from '@/lib/customer-contracts/autoSendSigningLink'
import { ORGANIZATION_POA_SIGNING_MESSAGE } from '@/lib/customer-contracts/organizationSigning'
import { buildFullmaktPdfLines } from '@/lib/email/fullmaktPdf'
import { manualFacilityIssue } from '@/lib/customer-operations/manualFacilityAddress'
import { createLegalTextVersionAction } from '@/app/admin/companies/[id]/legal-actions'
import { completePoaCaptureEvidence } from '@/lib/customers/poaEvidenceCompletion'
import { poaPdfNeedsArchive, readStoredPoaPdf } from '@/lib/customers/poaDocuments'
import DocumentHistoryList from '@/components/admin/customers/document-card/DocumentHistoryList'
import { loadPublishedLegalVersion } from '@/lib/legal/publicLegalDocuments'
import { poaMailEvidenceFingerprint } from '@/lib/email/poaMailEvidence'

const C = '00000000-0000-4000-8000-000000000001', K = '00000000-0000-4000-8000-000000000002', A = '00000000-0000-4000-8000-000000000003'
beforeEach(() => { io.db = createFakeDb({}); io.rpc.mockReset(); io.failAudit = false; io.download.mockReset() })

describe('prisraden', () => {
  const line = (extra: Record<string, unknown>) => frozenPriceLines({ price_components: [{ component_type: 'discount', name: 'Rabatt', calculation_type: 'fixed_monthly', unit: 'sek_month', amount: -32, ...extra }] })
  it('säger när en rabatt slutar', () => {
    expect(line({ metadata: { duration_months: 12 } })[0]).toMatch(/^Rabatt: .32 kr\/mån exkl\. moms i 12 månader$/)
    expect(line({ valid_to: '2027-12-31', selection_policy: 'mandatory' })[0]).toContain('till och med 2027-12-31')
    expect(line({})[0]).toMatch(/exkl\. moms$/)
  })
  it('visar inte ett äldre erbjudandes sista säljdag som prisets slut', () => {
    expect(line({ valid_to: '2027-12-31' })[0]).toMatch(/exkl\. moms$/)
  })
  it('gör aldrig ett blankt belopp till noll kronor men behåller en riktig nolla', () => {
    expect(line({ amount: '  ' })).toEqual([])
    expect(line({ amount: '0' })[0]).toContain('Rabatt: 0 kr/mån')
  })
  it('har momsgrund även på äldre underlag', () => {
    expect(frozenPriceLines({ spot_markup_ore_per_kwh: 5 })).toEqual(['5 öre/kWh spotpåslag exkl. moms'])
  })
})

it('AVT-012: jämför alla prispåverkande fält', () => {
  const catalog = { start_fee_sek: 0, admin_fee_sek: 0, break_fee_sek: 100, green_fee_value: 2, notice_months: 1, optional_fee_lines: [] }
  for (const changed of [{ startFeeSek: 99 }, { adminFeeSek: 1 }, { breakFeeSek: 0 }, { greenFeeValue: 3 }, { noticeMonths: 3 }, { optionalFeeLines: [{ amount: 1 }] }]) {
    expect(catalogPricesOverridden(catalog, changed)).toBe(true)
  }
  expect(catalogPricesOverridden(catalog, { startFeeSek: 0, breakFeeSek: 100, greenFeeValue: 2, noticeMonths: 1, optionalFeeLines: [] })).toBe(false)
  expect(catalogPricesOverridden(catalog, {})).toBe(false)
})

describe('samtycke till tim- och kvartspris', () => {
  const basis = { signatureRequestId: 'r2', pricingSnapshotSha256: 'p2' }
  const ensure = (details: Record<string, unknown>, extra = {}) => {
    io.db = createFakeDb({ customer_legal_records: [{ id: 'x', company_id: C, contract_id: A, kind: 'dynamic_price_consent', closed_at: null, details }] })
    io.rpc.mockResolvedValue({ data: 'ny', error: null })
    return ensureDynamicPriceConsentForSigning({ companyId: C, customerId: K, contractId: A, contractType: 'variable_hourly', accepted: true, riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, today: '2027-01-02', basis, ...extra })
  }
  it('återanvänder bara samma risktext, begäran och pris', async () => {
    expect(await ensure({ riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, ...basis })).toBe('existing')
    expect(await ensure({ riskInformationVersion: 'gammal', ...basis })).toBe('recorded')
    expect(await ensure({ riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, ...basis, signatureRequestId: 'r1' })).toBe('recorded')
    expect(await ensure({ riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, ...basis, pricingSnapshotSha256: 'p1' })).toBe('recorded')
    await expect(ensure({}, { accepted: false })).rejects.toThrow('dynamic_price_consent_required')
  })
  it('webben måste skicka ett eget ja till den aktuella risktexten', () => {
    expect(websiteDynamicPriceConsent({ dynamic_price_consent: { accepted: true, risk_information_version: DYNAMIC_PRICE_RISK_VERSION } })).toBe(true)
    for (const value of [undefined, true, {}, { accepted: 'true', risk_information_version: DYNAMIC_PRICE_RISK_VERSION }, { accepted: true, risk_information_version: 'gammal' }]) {
      expect(websiteDynamicPriceConsent({ terms: true, dynamic_price_consent: value })).toBe(false)
    }
  })
})

it('AVT-099: portalen visar samma slutdag som statusen bygger på', () => {
  const poa = { id: A, status: 'signed', signed_at: '2026-01-01T00:00:00Z', valid_to: '2099-12-31', valid_until: '2026-02-01', expires_at: null }
  expect(publicPortalPowerOfAttorney(C, poa)).toMatchObject({ status: 'expired', valid_to: '2026-02-01' })
  expect(publicPortalPowerOfAttorney(C, { ...poa, valid_until: null })).toMatchObject({ status: 'signed', valid_to: '2099-12-31' })
  expect(publicPortalPowerOfAttorney(C, { ...poa, valid_to: null, valid_until: null })).toMatchObject({ valid_to: null })
})

it('PROD-219: ett aktivt avtal ber inte om ny fullmakt för byte', async () => {
  const input = { contracts: [{ id: 'a', status: 'active', price_plan_id: 'p' }], sites: [{ id: 's', facility_id: 'f', grid_owner_id: 'g' }], meteringPoints: [{ metering_point_id: 'm', site_id: 's' }],
    powersOfAttorney: [{ contract_id: 'a', site_id: 's', status: 'signed', scope: 'supplier_switch' }], legalAcceptances: ['terms', 'privacy_policy', 'withdrawal_info'].map(acceptance_type => ({ acceptance_type })) }
  const chain = await readAdminCustomerDataChain({ companyId: C, customerIds: [K] }, input)
  expect(chain.status.code).toBe('active')
  expect(chain.rows).toContainEqual({ label: 'Fullmakt', ok: true, detail: 'Inte aktuellt. Leveransen är igång.' })
})

describe('automatisk signeringslänk', () => {
  const send = vi.fn()
  const run = (status: string, source_type: string) => autoSendSigningLinkAfterCreate({ companyId: C, customerId: K, contractId: A, actorUserId: 'u', actorCanWriteContracts: true }, {
    loadContract: async () => ({ status, signed_at: null, source_type }), loadCustomerEmail: async () => 'prov@example.invalid', hasActiveSignatureRequest: async () => false,
    hasValidSigningSite: async () => true, send, logError: () => {} })
  beforeEach(() => { send.mockReset().mockResolvedValue({ deliveryStatus: 'queued' }) })
  it('PROD-178: skickar för ett katalogavtal i utkast men inte för andra utkast', async () => {
    expect(await run('draft', 'catalog')).toMatchObject({ status: 'queued' })
    expect(send).toHaveBeenCalledOnce()
    expect(await run('draft', 'manual_override')).toMatchObject({ status: 'skipped' })
    expect(send).toHaveBeenCalledOnce()
  })
  it('AVT-043: säger hur ett företag kan skriva under i stället', async () => {
    send.mockRejectedValue(new Error(ORGANIZATION_POA_SIGNING_MESSAGE))
    expect((await run('pending_signature', 'catalog')).message).toContain('behörig firmatecknare')
  })
})

it('AVT-061 och AVT-062: fullmaktens PDF har giltighetstid och anläggnings-ID', () => {
  const base = { powerOfAttorneyId: A, customerName: 'Prov', legalText: 'Text' } as unknown as Parameters<typeof buildFullmaktPdfLines>[0]
  const text = (extra: object) => JSON.stringify(buildFullmaktPdfLines({ ...base, ...extra }))
  expect(text({ facilityId: '735999000000000001', validFrom: '2027-01-01', validTo: '2027-12-31' })).toMatch(/735999000000000001.*Giltig: från 2027-01-01 till och med 2027-12-31/)
  expect(text({ validFrom: '2027-01-01' })).toContain('tills den återkallas')
  expect(text({})).not.toMatch(/Giltig:|Anläggnings-ID/)
})

it('AVT-020: skäl och uppsägningsrätt sparas och en tom referens nekas', async () => {
  io.db = createFakeDb({ customer_contracts: [{ id: A, company_id: C, customer_id: K }], customers: [{ id: K, company_id: C, customer_type: 'private' }] })
  io.rpc.mockResolvedValue({ data: 'id', error: null })
  const register = (noticeReference: string) => registerTermsChangeNotice({ companyId: C, contractId: A, noticeSentOn: '2027-01-02', effectiveOn: '2027-06-01', reason: ' Nya nätregler ', terminationRightStated: true, noticeReference, channel: 'email', actorUserId: 'u' })
  await expect(register('  ')).rejects.toThrow('referens_saknas')
  expect(io.rpc).not.toHaveBeenCalled()
  await register('BREV-1')
  expect(io.rpc.mock.calls[0][1].p_record.details).toMatchObject({ reason: 'Nya nätregler', terminationRightStated: true, noticeReference: 'BREV-1' })
})

it('AVT-076: ett köat mejl stoppas när ärendet är avslutat', async () => {
  const request = { id: A, request_type: 'facility_lookup', channel: 'manual_email', company_id: C, metadata: {} }
  const { manualFacilityRequest } = await import('@/lib/customer-operations/manualFacilityAddress')
  expect(manualFacilityRequest(request)).toBe(true)
  for (const status of ['cancelled', 'completed']) expect(await manualFacilityIssue(C, { ...request, status }, { queue: {} })).toMatchObject({ code: 'facility_request_closed' })
  expect(await manualFacilityIssue(C, { ...request, status: 'manual_email_queued' }, { queue: {} })).toBeNull()
  expect(await manualFacilityIssue(C, { ...request, status: 'completed' })).toBeNull()
})

describe('bolagets juridiska text', () => {
  const form = (values: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries({ company_id: C, type: 'general_consumer_terms', version: '1', title: 'T', body: 'B', legal_mode: 'addendum', publish_now: 'on', ...values })) f.set(k, v); return f }
  const run = (values = {}) => createLegalTextVersionAction(form(values)).then(() => '', (error: Error) => error.message)
  const saved = (status: string) => { io.db = createFakeDb({ canonical_tenant_legal_overrides_v: [{ id: 'v', company_id: C, status }], audit_logs: [] }); io.rpc.mockResolvedValue({ data: 'v', error: null }) }
  it('säger publicerad bara när raden är det', async () => {
    saved('published'); expect(await run()).toContain('success=Juridisk modul skapades och är publicerad.')
    saved('draft'); expect(await run()).toContain('error=Texten är sparad men inte publicerad.')
    saved('draft'); expect(await run({ publish_now: '' })).toContain('success=Juridisk modul skapades som utkast.')
  })
  it('kräver ett aktivt val och visar ett loggfel', async () => {
    saved('published')
    expect(await run({ legal_mode: '' })).toContain('error=Välj om texten ersätter')
    expect(io.rpc).not.toHaveBeenCalled()
    io.failAudit = true
    expect(await run()).toContain('error=Ändringen är sparad, men den kunde inte skrivas i revisionsloggen')
  })
})

describe('fullmaktens arkiv', () => {
  const path = `companies/${C}/customers/${K}/powers-of-attorney/${A}/fullmakt-x.pdf`
  const poa = (archive: Record<string, unknown>) => ({ id: A, company_id: C, customer_id: K, status: 'signed', signer_name: 'P', signer_identity_number: 'N', method: 'manual', accepted_at: '2026-01-01T00:00:00Z', updated_at: 't',
    document_path: path, evidence_payload: { verification_reference: 'V-1' }, metadata: { document_archive: { sha256: 'x', path, ...archive } } })
  const complete = async (row: ReturnType<typeof poa>) => {
    io.db = createFakeDb({ powers_of_attorney: [row] })
    await completePoaCaptureEvidence({ companyId: C, customerId: K, powerOfAttorneyId: A }, { signerName: 'P', signerIdentity: 'N', method: 'manual', acceptedAt: '2026-01-01T00:00:00Z', signerIp: '192.0.2.8' })
    return io.db.tables.powers_of_attorney[0] as Record<string, unknown> & { metadata: { document_archive: { evidence_sha256: string } } }
  }
  it('AVT-069: avtrycket följer med för ett original men räddar inte ett som redan avvek', async () => {
    const row = poa({ original_upload: true })
    const good = await complete(poa({ original_upload: true, evidence_sha256: poaMailEvidenceFingerprint(row) }))
    expect(good.metadata.document_archive.evidence_sha256).toBe(poaMailEvidenceFingerprint(good))
    const drifted = await complete(poa({ original_upload: true, evidence_sha256: 'avviker' }))
    expect(drifted.metadata.document_archive.evidence_sha256).toBe('avviker')
  })
  it('AVT-068: läsningen skriver ingenting och säger när PDF saknas', async () => {
    const missing = { ...poa({}), document_path: null }
    io.db = createFakeDb({ powers_of_attorney: [structuredClone(missing)] })
    expect(await readStoredPoaPdf({ companyId: C, customerId: K, powerOfAttorneyId: A })).toBeNull()
    expect(io.db.tables.powers_of_attorney).toEqual([missing])
    expect(io.download).not.toHaveBeenCalled()
    expect(poaPdfNeedsArchive(poa({ original_upload: true, evidence_sha256: 'äldre' }))).toBe(false)
    expect(poaPdfNeedsArchive(poa({ evidence_sha256: 'äldre' }))).toBe(true)
  })
})

it('AVT-052: ett tillägg visas aldrig ensamt på den publika sidan', async () => {
  const load = (legal_mode: string) => {
    io.db = createFakeDb({ companies: [{ id: C, slug: 'provbolaget', name: 'Prov', status: 'active', is_active: true }], customer_legal_bundle_documents: [], legal_bundle_version_documents: [], company_legal_text_versions: [],
      canonical_tenant_legal_overrides_v: [{ id: A, company_id: C, type: 'general_consumer_terms', version: '1', title: 'Text', body: 'Tilläggstext', status: 'published', published_at: '2027-01-01T00:00:00Z', metadata: { legal_mode } }] })
    return loadPublishedLegalVersion('provbolaget', 'general-consumer-terms', A)
  }
  expect((await load('replacement'))?.version.body).toBe('Tilläggstext')
  expect(await load('addendum')).toBeNull()
})

it('AVT-085: kundkortet visar mejlen med just den här fullmakten och säger när historiken är avkortad', () => {
  const mail = (id: string, poa: string, status: string, delivery_status: string | null) => ({ id, power_of_attorney_id: poa, to_email: `${id}@example.invalid`, case_reference: 'GRX-1', status, delivery_status, queued_at: '2027-01-02T10:00:00Z', sent_at: null })
  const render = (documentAuditLogsHasMore: boolean) => renderToStaticMarkup(createElement(DocumentHistoryList, { customerId: K, sites: [], powersOfAttorney: [],
    documentsForRender: [{ id: 'd', company_id: C, customer_id: K, power_of_attorney_id: A, document_type: 'power_of_attorney', status: 'active', title: 'Fullmakt', uploaded_at: '2027-01-01T10:00:00Z' }] as never,
    relations: { gridOwnerDataRequests: [], outboundRequests: [], switchRequests: [], documentAuditLogs: [], documentAuditLogsHasMore, manualMailings: [mail('levererat', A, 'sent', 'delivered'), mail('annan', 'annan-fullmakt', 'sent', 'delivered'), mail('okand', A, 'new_technical_state', null)] } as never })).replaceAll('<!-- -->', '')
  const html = render(true)
  expect(html).toContain('Levererat till levererat@example.invalid')
  expect(html).not.toContain('annan@example.invalid')
  expect(html).toContain('Okänt läge till okand@')
  expect(html).not.toContain('new_technical_state')
  expect(html).toContain('Bara de 200 senaste händelserna visas')
  expect(render(false)).not.toContain('Bara de 200 senaste')
})
