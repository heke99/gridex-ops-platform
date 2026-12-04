// finding: GDPR-RESTRICT-07 (ägarbeslut 2026-12-03, docs/gdpr/erasure-flow.md)
// OPS-kön för hållna Ediel-meddelanden: godkännandet kräver
// customers.restriction.execute, bolaget kommer från vald bolagskontext och
// alla undantagsfält skickas till databaskommandot; kön läses per bolag med
// tidigaste sista dag först.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { hasPermissionRequirement, type PermissionRequirement } from '@/lib/admin/accessModel'

const io = vi.hoisted(() => ({
  permissions: [] as string[],
  companyId: 'company-A' as string | null,
  rpcCalls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  rpcError: null as { message: string } | null,
  rpcData: { released: true } as Record<string, unknown>,
  selects: [] as Array<{ companyId: string; table: string; calls: Array<[string, ...unknown[]]> }>,
  rows: {} as Record<string, unknown[]>,
}))

vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { url }) },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))
vi.mock('@/lib/admin/guards', () => ({
  isPlatformAdminContext: () => false,
  requireAdminActionAccess: vi.fn(async (requirement: string[] | PermissionRequirement) => {
    const normalized = Array.isArray(requirement) ? { allOf: requirement } : requirement
    if (!hasPermissionRequirement(io.permissions, normalized)) throw new Error('Forbidden')
    return { userId: 'actor-1', email: null, companyId: io.companyId, permissions: io.permissions, roles: [], isAdmin: true, isPlatformAdmin: false }
  }),
}))
vi.mock('@/lib/tenant/scope', () => ({
  assertUserCanOperateCompany: vi.fn(async (_userId: string, companyId: string | null | undefined) => {
    if (companyId !== 'company-A') throw new Error('Forbidden company')
    return companyId
  }),
}))
vi.mock('@/lib/supabase/tenantQuery', () => ({
  tenantSelect: (companyId: string, table: string) => {
    const entry = { companyId, table, calls: [] as Array<[string, ...unknown[]]> }
    io.selects.push(entry)
    const result = () => Promise.resolve({ data: io.rows[table] ?? [], error: null })
    const chain: Record<string, unknown> = {}
    for (const method of ['eq', 'order']) chain[method] = (...args: unknown[]) => { entry.calls.push([method, ...args]); return chain }
    chain.in = (...args: unknown[]) => { entry.calls.push(['in', ...args]); return result() }
    chain.limit = (...args: unknown[]) => { entry.calls.push(['limit', ...args]); return result() }
    return chain
  },
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: (name: string, args: Record<string, unknown>) => {
      io.rpcCalls.push({ name, args })
      return Promise.resolve({ data: io.rpcError ? null : io.rpcData, error: io.rpcError })
    },
  },
}))

import { approveRestrictionEdielExceptionAction, recordRestrictionConsentAction, withdrawRestrictionConsentAction } from '@/app/admin/gdpr/actions'
import { daysUntilDeadline, listRestrictionEdielCases } from '@/lib/gdpr/restrictionEdielQueue'

const CASE_ID = '38000000-0000-4000-8000-000000000101'

function form(values: Record<string, string>): FormData {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}

const filled = {
  case_id: CASE_ID, message_type: 'PRODAT:Z03:L', recipient_actor: '7359991000001', market_rule: 'Elmarknadshandboken 26A 10.2.1',
  reason: 'Kundens begärda leverantörsbyte måste anmälas till nätägaren.', ground: 'legal_claims', evidence_reference: 'F-91',
}

async function redirected(run: () => Promise<void>): Promise<string> {
  try {
    await run()
  } catch (error) {
    return (error as { url?: string }).url ?? ''
  }
  throw new Error('expected redirect')
}

beforeEach(() => {
  io.permissions = ['customers.restriction.execute']
  io.companyId = 'company-A'
  io.rpcCalls = []
  io.rpcError = null
  io.rpcData = { released: true }
  io.selects = []
  io.rows = {}
})

describe('GDPR-RESTRICT-07: godkännande av undantag per Ediel-meddelande', () => {
  it('skickar alla undantagsfält med bolaget från bolagskontexten och handläggaren', async () => {
    const url = await redirected(() => approveRestrictionEdielExceptionAction(form({ ...filled, company_id: 'company-B' })))
    expect(url).toBe('/admin/gdpr/restrictions/ediel-queue?ok=ediel_exception_approved')
    expect(io.rpcCalls).toEqual([{ name: 'gridex_approve_ediel_restriction_exception_v1', args: {
      p_company_id: 'company-A', p_case_id: CASE_ID, p_actor_user_id: 'actor-1',
      p_exception: { messageType: 'PRODAT:Z03:L', recipientActor: '7359991000001', marketRule: 'Elmarknadshandboken 26A 10.2.1',
        reason: filled.reason, ground: 'legal_claims', evidenceReference: 'F-91' },
    } }])
  })

  it('utan behörighet eller med ogiltigt ärende-id anropas inget kommando', async () => {
    io.permissions = ['customers.erasure.execute']
    expect(await redirected(() => approveRestrictionEdielExceptionAction(form(filled))))
      .toBe('/admin/gdpr/restrictions/ediel-queue?error=customer_restriction_permission_required')
    io.permissions = ['customers.restriction.execute']
    expect(await redirected(() => approveRestrictionEdielExceptionAction(form({ ...filled, case_id: 'x' }))))
      .toBe('/admin/gdpr/restrictions/ediel-queue?error=restriction_ediel_case_not_found')
    expect(io.rpcCalls).toHaveLength(0)
  })

  it('databasens avslag (avtal ej verifierat) visas som felkod', async () => {
    io.rpcError = { message: 'restriction_ediel_exception_contract_unverified' }
    expect(await redirected(() => approveRestrictionEdielExceptionAction(form(filled))))
      .toBe('/admin/gdpr/restrictions/ediel-queue?error=restriction_ediel_exception_contract_unverified')
  })
})

describe('GDPR-RESTRICT-08: samtycke och routning (020095)', () => {
  const RESTRICTION_ID = '38000000-0000-4000-8000-000000000201'
  const CONSENT_ID = '38000000-0000-4000-8000-000000000301'

  it('samtyckes-id skickas bara med när det anges', async () => {
    await redirected(() => approveRestrictionEdielExceptionAction(form({ ...filled, ground: 'consent', consent_id: CONSENT_ID })))
    expect(io.rpcCalls[0].args.p_exception).toMatchObject({ ground: 'consent', consentId: CONSENT_ID })
  })

  it('obligatoriskt kontaktfält: ärendet routas och visas som stoppat', async () => {
    io.rpcData = { released: false, routed: true }
    expect(await redirected(() => approveRestrictionEdielExceptionAction(form(filled))))
      .toBe('/admin/gdpr/restrictions/ediel-queue?error=restriction_ediel_mandatory_contact_restricted')
  })

  it('registrerar samtycke med alla fält, bolaget från bolagskontexten', async () => {
    io.rpcData = { consentId: CONSENT_ID }
    const url = await redirected(() => recordRestrictionConsentAction(form({
      company_id: 'company-B', restriction_id: RESTRICTION_ID, approved_processing: 'Att Z13 skickas till nätägaren.',
      information_provided: 'Mottagare, uppgifter, ändamål och rätten att återkalla.', consented_at: '2026-12-03T10:00',
      evidence_kind: 'recorded_call', evidence_reference: 'S-77', freely_given: 'on', specific: 'on', informed: 'on', unambiguous: 'on',
      message_types: 'PRODAT:Z13', recipients: '7359991000001', segments: 'NAD+UD, CTA',
    })))
    expect(url).toBe(`/admin/gdpr/restrictions/ediel-queue?ok=consent_recorded&consent=${CONSENT_ID}`)
    expect(io.rpcCalls).toEqual([{ name: 'gridex_record_customer_restriction_consent_v1', args: {
      p_company_id: 'company-A', p_restriction_id: RESTRICTION_ID, p_actor_user_id: 'actor-1',
      p_consent: { approvedProcessing: 'Att Z13 skickas till nätägaren.', informationProvided: 'Mottagare, uppgifter, ändamål och rätten att återkalla.',
        consentedAt: '2026-12-03T09:00:00.000Z', evidenceKind: 'recorded_call', evidenceReference: 'S-77',
        freelyGiven: true, specific: true, informed: true, unambiguous: true,
        messageTypes: ['PRODAT:Z13'], recipients: ['7359991000001'], segments: ['NAD+UD', 'CTA'] },
    } }])
  })

  it('samtyckestiden från datetime-local tolkas som svensk tid (sommartid)', async () => {
    io.rpcData = { consentId: CONSENT_ID }
    await redirected(() => recordRestrictionConsentAction(form({ restriction_id: RESTRICTION_ID, consented_at: '2026-07-01T10:00' })))
    expect(io.rpcCalls[0].args.p_consent).toMatchObject({ consentedAt: '2026-07-01T08:00:00.000Z' })
  })

  it.each(['inte-en-tid', '2026-12-03T10:00:00Z', '2026-02-30T10:00', '2026-03-29T02:30'])(
    'ogiltig samtyckestid %s avvisas utan databasanrop', async (consentedAt) => {
      expect(await redirected(() => recordRestrictionConsentAction(form({ restriction_id: RESTRICTION_ID, consented_at: consentedAt }))))
        .toBe('/admin/gdpr/restrictions/ediel-queue?error=restriction_consent_time_invalid')
      expect(io.rpcCalls).toEqual([])
    })

  it('omarkerade kryssrutor skickas som false (databasen avvisar)', async () => {
    io.rpcError = { message: 'restriction_consent_not_valid' }
    expect(await redirected(() => recordRestrictionConsentAction(form({ restriction_id: RESTRICTION_ID }))))
      .toBe('/admin/gdpr/restrictions/ediel-queue?error=restriction_consent_not_valid')
    expect(io.rpcCalls[0].args.p_consent).toMatchObject({ freelyGiven: false, specific: false, informed: false, unambiguous: false })
  })

  it('återkallar samtycke inom bolaget; utan behörighet anropas inget', async () => {
    await redirected(() => withdrawRestrictionConsentAction(form({ consent_id: CONSENT_ID, withdrawal_reference: 'S-78' })))
    expect(io.rpcCalls).toEqual([{ name: 'gridex_withdraw_customer_restriction_consent_v1', args: {
      p_company_id: 'company-A', p_consent_id: CONSENT_ID, p_actor_user_id: 'actor-1', p_reference: 'S-78' } }])
    io.permissions = []
    io.rpcCalls = []
    expect(await redirected(() => withdrawRestrictionConsentAction(form({ consent_id: CONSENT_ID, withdrawal_reference: 'S-78' }))))
      .toBe('/admin/gdpr/restrictions/ediel-queue?error=customer_restriction_permission_required')
    expect(io.rpcCalls).toHaveLength(0)
  })
})

describe('GDPR-RESTRICT-07: prioriterad kö', () => {
  it('läser bara valt bolags väntande ärenden, tidigaste eller okänd sista dag först', async () => {
    io.rows.customer_restriction_ediel_cases = [{ id: 'c1', customer_id: 'k1', notification_deadline: null }]
    io.rows.customers = [{ id: 'k1', customer_number: 'F-1' }]
    io.rows.customer_processing_restrictions = [
      { id: 'r1', customer_id: 'k1', status: 'active', operations: ['ediel_outbound'] },
      { id: 'r2', customer_id: 'k1', status: 'lifted', operations: ['ediel_outbound'] },
      { id: 'r3', customer_id: 'k1', status: 'active', operations: ['communications'] },
    ]
    const cases = await listRestrictionEdielCases('company-A')
    expect(cases).toEqual([{ id: 'c1', customer_id: 'k1', notification_deadline: null, customer_number: 'F-1', restriction_ids: ['r1'] }])
    expect(io.selects.map((entry) => entry.companyId)).toEqual(['company-A', 'company-A', 'company-A'])
    expect(io.selects[0].calls).toEqual([
      ['eq', 'status', 'pending'],
      ['order', 'notification_deadline', { ascending: true, nullsFirst: true }],
      ['order', 'queued_at', { ascending: true }],
      ['limit', 100],
    ])
  })

  it('räknar dagar kvar till sista dag', () => {
    expect(daysUntilDeadline('2026-12-17', '2026-12-03')).toBe(14)
    expect(daysUntilDeadline('2026-12-01', '2026-12-03')).toBe(-2)
    expect(daysUntilDeadline(null, '2026-12-03')).toBeNull()
  })
})
