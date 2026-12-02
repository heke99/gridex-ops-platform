// finding: GDPR-RESTRICT-04 (ägarbeslut 2026-12-02, docs/gdpr/erasure-flow.md)
// OPS-åtgärderna för begränsning av behandling (art. 18): behörighet
// customers.restriction.execute, bolaget från vald bolagskontext, direkt
// tillämpning av en handläggare och hävning i ordningen beslut,
// underrättelse, hävning.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { hasPermissionRequirement, type PermissionRequirement } from '@/lib/admin/accessModel'

const io = vi.hoisted(() => ({
  permissions: [] as string[],
  companyId: 'company-A' as string | null,
  rpcCalls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  rpcResults: {} as Record<string, { data?: unknown; error?: { message: string } | null }>,
  removed: [] as Array<{ bucket: string; paths: string[] }>,
  removeResults: {} as Record<string, { data: unknown[] | null; error: { message: string } | null } | 'throw'>,
  selects: [] as Array<{ companyId: string; table: string; filters: Array<[string, string, unknown]> }>,
  selectRows: {} as Record<string, unknown>,
  operated: [] as Array<string | null | undefined>,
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
    io.operated.push(companyId)
    if (companyId !== 'company-A') throw new Error('Forbidden company')
    return companyId
  }),
}))
vi.mock('@/lib/supabase/tenantQuery', () => ({
  tenantSelect: (companyId: string, table: string) => {
    const entry = { companyId, table, filters: [] as Array<[string, string, unknown]> }
    io.selects.push(entry)
    const chain = {
      eq: (column: string, value: unknown) => { entry.filters.push(['eq', column, value]); return chain },
      in: (column: string, value: unknown) => { entry.filters.push(['in', column, value]); return chain },
      limit: () => Promise.resolve({ data: io.selectRows[table] ?? [], error: null }),
      maybeSingle: () => Promise.resolve({ data: io.selectRows[table] ?? null, error: null }),
    }
    return chain
  },
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: (name: string, args: Record<string, unknown>) => {
      io.rpcCalls.push({ name, args })
      const result = io.rpcResults[name] ?? {}
      return Promise.resolve({ data: result.data ?? null, error: result.error ?? null })
    },
    storage: {
      from: (bucket: string) => ({
        remove: (paths: string[]) => {
          io.removed.push({ bucket, paths })
          const result = io.removeResults[paths[0]] ?? { data: [{ name: paths[0] }], error: null }
          if (result === 'throw') return Promise.reject(new Error('network'))
          return Promise.resolve(result)
        },
      }),
    },
  },
}))

import {
  applyRestrictionAction,
  decideRestrictionLiftAction,
  liftRestrictionAction,
  recordRestrictionExceptionAction,
  recordRestrictionLiftNoticeAction,
  revokeRestrictionExceptionAction,
} from '@/app/admin/gdpr/actions'

const RESTRICTION_ID = '50000000-0000-4000-8000-000000000001'
const EXCEPTION_ID = '50000000-0000-4000-8000-000000000002'
const RESPONSIBLE = '50000000-0000-4000-8000-000000000003'

function form(values: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}

async function redirectOf(action: Promise<unknown>): Promise<string> {
  try {
    await action
  } catch (error) {
    const url = (error as { url?: string }).url
    if (url) return url
    throw error
  }
  throw new Error('action did not redirect')
}

beforeEach(() => {
  io.permissions = ['customers.restriction.execute']
  io.companyId = 'company-A'
  io.rpcCalls = []
  io.rpcResults = {}
  io.removed = []
  io.removeResults = {}
  io.selects = []
  io.selectRows = {}
  io.operated = []
})

function applyForm(extra: Record<string, string> = {}) {
  const data = form({
    customer_ref: 'K-7', company_id: 'company-B', gridex_role: 'controller', request_channel: 'customer', reason_code: 'accuracy_contested',
    reason: 'Kunden bestrider adressen.', reassessment_due: '2027-01-15', reassessment_responsible: 'self', ...extra,
  })
  data.append('categories', 'contact_channels')
  data.append('categories', 'identity_master')
  data.append('operations', 'communications')
  data.append('operations', 'background_jobs')
  return data
}

describe('GDPR-RESTRICT-04: tillämpning', () => {
  it('utan behörighet nås varken kund eller databaskommando', async () => {
    io.permissions = ['customers.write']
    const url = await redirectOf(applyRestrictionAction(applyForm()))
    expect(url).toBe('/admin/gdpr?error=customer_restriction_permission_required')
    expect(io.selects).toEqual([])
    expect(io.rpcCalls).toEqual([])
  })

  it('GDPR-RESTRICT-03: raderingsbehörighet räcker inte för att tillämpa eller häva', async () => {
    io.permissions = ['customers.erasure.execute']
    expect(await redirectOf(applyRestrictionAction(applyForm()))).toBe('/admin/gdpr?error=customer_restriction_permission_required')
    expect(await redirectOf(decideRestrictionLiftAction(form({ restriction_id: RESTRICTION_ID, rationale: 'Uppgifterna är korrekta.',
      lift_ground: 'accuracy_verified' })))).toBe(`/admin/gdpr/restrictions/${RESTRICTION_ID}?error=customer_restriction_permission_required`)
    expect(await redirectOf(liftRestrictionAction(form({ restriction_id: RESTRICTION_ID }))))
      .toBe(`/admin/gdpr/restrictions/${RESTRICTION_ID}?error=customer_restriction_permission_required`)
    expect(io.selects).toEqual([])
    expect(io.rpcCalls).toEqual([])
  })

  it('tillämpar direkt i valt bolag med vald omfattning; formulärets bolag ignoreras', async () => {
    io.selectRows.customers = { id: 'customer-7' }
    io.rpcResults.gridex_apply_customer_processing_restriction_v1 = { data: { restrictionId: RESTRICTION_ID } }
    const url = await redirectOf(applyRestrictionAction(applyForm()))
    expect(url).toBe(`/admin/gdpr/restrictions/${RESTRICTION_ID}?ok=restriction_applied`)
    expect(io.operated).toEqual(['company-A'])
    expect(io.selects).toEqual([{ companyId: 'company-A', table: 'customers', filters: [['eq', 'customer_number', 'K-7']] }])
    expect(io.rpcCalls).toEqual([{ name: 'gridex_apply_customer_processing_restriction_v1', args: {
      p_company_id: 'company-A', p_customer_id: 'customer-7', p_actor_user_id: 'actor-1',
      p_restriction: {
        gridexRole: 'controller', requestChannel: 'customer', reasonCode: 'accuracy_contested', reason: 'Kunden bestrider adressen.',
        categories: ['contact_channels', 'identity_master'], operations: ['communications', 'background_jobs'], effectiveFrom: null,
        reassessmentResponsible: 'actor-1', reassessmentDue: '2027-01-15', instruction: null,
      },
    } }])
  })

  it('personuppgiftsbiträde skickar elbolagets instruktion att begränsa', async () => {
    io.selectRows.customers = { id: 'customer-7' }
    io.rpcResults.gridex_apply_customer_processing_restriction_v1 = { data: { restrictionId: RESTRICTION_ID } }
    await redirectOf(applyRestrictionAction(applyForm({ gridex_role: 'processor', reassessment_responsible: RESPONSIBLE,
      instruction_reference: 'Elbolag 9', instruction_received_at: '2026-12-01' })))
    expect(io.rpcCalls[0].args.p_restriction).toMatchObject({ reassessmentResponsible: RESPONSIBLE,
      instruction: { reference: 'Elbolag 9', receivedAt: '2026-12-01', instructedAction: 'restrict' } })
  })
})

describe('GDPR-RESTRICT-04: undantag och hävning', () => {
  it('registrerar och återkallar undantag i valt bolag', async () => {
    await redirectOf(recordRestrictionExceptionAction(form({ restriction_id: RESTRICTION_ID, operation: 'communications', ground: 'legal_claims',
      documentation: 'Svar i tvist.', evidence_reference: 'T-1' })))
    await redirectOf(revokeRestrictionExceptionAction(form({ restriction_id: RESTRICTION_ID, exception_id: EXCEPTION_ID, revoke_reason: 'Tvisten avslutad.' })))
    expect(io.rpcCalls).toEqual([
      { name: 'gridex_record_customer_restriction_exception_v1', args: { p_company_id: 'company-A', p_restriction_id: RESTRICTION_ID,
        p_actor_user_id: 'actor-1', p_exception: { operation: 'communications', ground: 'legal_claims', documentation: 'Svar i tvist.', evidenceReference: 'T-1' } } },
      { name: 'gridex_revoke_customer_restriction_exception_v1', args: { p_company_id: 'company-A', p_exception_id: EXCEPTION_ID,
        p_actor_user_id: 'actor-1', p_reason: 'Tvisten avslutad.' } },
    ])
  })

  it('hävning: beslut, underrättelse och hävning; databasens vägran visas', async () => {
    expect(await redirectOf(decideRestrictionLiftAction(form({ restriction_id: RESTRICTION_ID, rationale: 'Uppgifterna är korrekta.',
      lift_ground: 'accuracy_verified' })))).toBe(`/admin/gdpr/restrictions/${RESTRICTION_ID}?ok=lift_decided`)
    io.rpcResults.gridex_lift_customer_processing_restriction_v1 = { error: { message: 'customer_restriction_subject_notification_required' } }
    expect(await redirectOf(liftRestrictionAction(form({ restriction_id: RESTRICTION_ID }))))
      .toBe(`/admin/gdpr/restrictions/${RESTRICTION_ID}?error=customer_restriction_subject_notification_required`)
    expect(await redirectOf(recordRestrictionLiftNoticeAction(form({ restriction_id: RESTRICTION_ID, notified_at: '2026-12-02T10:00:00Z',
      channel: 'letter', notice_reference: 'Brev 1' })))).toBe(`/admin/gdpr/restrictions/${RESTRICTION_ID}?ok=subject_notified`)
    expect(io.rpcCalls.map((call) => call.name)).toEqual(['gridex_decide_customer_restriction_lift_v1',
      'gridex_lift_customer_processing_restriction_v1', 'gridex_record_customer_restriction_lift_notice_v1'])
    expect(io.rpcCalls[0].args.p_decision).toEqual({ rationale: 'Uppgifterna är korrekta.', liftGround: 'accuracy_verified', instruction: null })
    expect(io.rpcCalls[2].args.p_notice).toEqual({ notifiedAt: '2026-12-02T10:00:00.000Z', channel: 'letter', reference: 'Brev 1' })
  })

  it('ogiltigt begränsnings-id når inte databasen', async () => {
    const url = await redirectOf(liftRestrictionAction(form({ restriction_id: 'x' })))
    expect(url).toBe('/admin/gdpr/restrictions/x?error=customer_restriction_not_found')
    expect(io.rpcCalls).toEqual([])
  })
})
