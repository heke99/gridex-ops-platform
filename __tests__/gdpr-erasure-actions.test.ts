// finding: GDPR-ERASE-01 (ägarbeslut 2026-12-02, docs/gdpr/erasure-flow.md)
// OPS-åtgärderna för raderingsärenden: behörighet customers.erasure.execute,
// bolaget kommer från vald bolagskontext (aldrig från formuläret),
// lagringsobjekt tas bort i samma begäran och varje utfall kvitteras.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getRoleProfilePermissions, hasPermissionRequirement, type PermissionRequirement } from '@/lib/admin/accessModel'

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
  decideErasureAction,
  executeErasureAction,
  registerErasureCaseAction,
  retryErasureStorageAction,
} from '@/app/admin/gdpr/actions'
import { GET as exportLedger } from '@/app/admin/gdpr/ledger/route'

const CASE_ID = '40000000-0000-4000-8000-000000000001'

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
  io.permissions = ['customers.erasure.execute']
  io.companyId = 'company-A'
  io.rpcCalls = []
  io.rpcResults = {}
  io.removed = []
  io.removeResults = {}
  io.selects = []
  io.selectRows = {}
  io.operated = []
})

describe('GDPR-ERASE-01: behörighet', () => {
  it('utan customers.erasure.execute nås varken kund eller databaskommando', async () => {
    io.permissions = ['customers.write', 'masterdata.write', 'customers.move_out.register']
    const url = await redirectOf(registerErasureCaseAction(form({ customer_ref: 'K-1' })))
    expect(url).toBe('/admin/gdpr?error=customer_erasure_permission_required')
    expect(io.selects).toEqual([])
    expect(io.rpcCalls).toEqual([])
  })

  it.each([
    ['operations_agent', true],
    ['operations_manager', true],
    ['company_admin', true],
    ['admin', true],
    ['super_admin', true],
    ['customer_service_agent', false],
    ['customer_service_manager', false],
    ['finance_readonly', false],
    ['sales_manager', false],
  ])('%s via rollprofil: får hantera raderingsärenden = %s', async (role, allowed) => {
    io.permissions = getRoleProfilePermissions(role)
    io.rpcResults.gridex_decide_customer_erasure_v1 = { data: { status: 'decided' } }
    const url = await redirectOf(decideErasureAction(form({ case_id: CASE_ID, outcome: 'execute', rationale: 'Kundens begäran prövad.' })))
    if (allowed) {
      expect(url).toBe(`/admin/gdpr/${CASE_ID}?ok=decided`)
      expect(io.rpcCalls.map((call) => call.name)).toEqual(['gridex_decide_customer_erasure_v1'])
    } else {
      expect(url).toBe(`/admin/gdpr/${CASE_ID}?error=customer_erasure_permission_required`)
      expect(io.rpcCalls).toEqual([])
    }
  })
})

describe('GDPR-ERASE-01: tenant', () => {
  it('registrerar i valt bolag; ett company_id i formuläret ignoreras', async () => {
    io.selectRows.customers = { id: 'customer-1' }
    io.rpcResults.gridex_register_customer_erasure_case_v1 = { data: { caseId: CASE_ID } }
    const url = await redirectOf(registerErasureCaseAction(form({
      customer_ref: 'K-100', company_id: 'company-B', request_channel: 'customer', gridex_role: 'processor',
      received_at: '2026-12-01', request_reference: 'KT-9',
    })))
    expect(url).toBe(`/admin/gdpr/${CASE_ID}?ok=registered`)
    expect(io.operated).toEqual(['company-A'])
    expect(io.selects).toEqual([{ companyId: 'company-A', table: 'customers', filters: [['eq', 'customer_number', 'K-100']] }])
    expect(io.rpcCalls).toEqual([{ name: 'gridex_register_customer_erasure_case_v1', args: {
      p_company_id: 'company-A', p_customer_id: 'customer-1', p_actor_user_id: 'actor-1',
      p_request: { requestChannel: 'customer', gridexRole: 'processor', receivedAt: '2026-12-01', requestReference: 'KT-9' },
    } }])
  })

  it('kund som inte finns i valt bolag registreras inte', async () => {
    const url = await redirectOf(registerErasureCaseAction(form({ customer_ref: 'K-404' })))
    expect(url).toBe('/admin/gdpr?error=customer_not_found_for_tenant')
    expect(io.rpcCalls).toEqual([])
  })

  it('utan valt bolag görs inget', async () => {
    io.companyId = null
    const url = await redirectOf(decideErasureAction(form({ case_id: CASE_ID, outcome: 'reject', rationale: 'Ingen grund.' })))
    expect(url).toBe(`/admin/gdpr/${CASE_ID}?error=customer_erasure_company_required`)
    expect(io.rpcCalls).toEqual([])
  })
})

describe('GDPR-ERASE-01: verkställande och lagringsobjekt', () => {
  it('kräver RADERA som bekräftelse', async () => {
    const url = await redirectOf(executeErasureAction(form({ case_id: CASE_ID, confirm: 'radera' })))
    expect(url).toBe(`/admin/gdpr/${CASE_ID}?error=customer_erasure_confirm_required`)
    expect(io.rpcCalls).toEqual([])
  })

  it('tar bort lagringsobjekten direkt och kvitterar varje utfall', async () => {
    io.rpcResults.gridex_execute_customer_erasure_v1 = { data: { status: 'executing', storageObjects: [
      { objectId: 'o-1', bucket: 'support-case-attachments', path: 'a/1.pdf' },
      { objectId: 'o-2', bucket: 'customer-documents', path: 'b/2.pdf' },
      { objectId: 'o-3', bucket: 'customer-documents', path: 'c/3.pdf' },
    ] } }
    io.rpcResults.gridex_confirm_customer_erasure_storage_v1 = { data: { completedCases: [] } }
    io.removeResults['b/2.pdf'] = { data: [], error: null }
    io.removeResults['c/3.pdf'] = 'throw'

    const url = await redirectOf(executeErasureAction(form({ case_id: CASE_ID, confirm: 'RADERA' })))
    expect(url).toBe(`/admin/gdpr/${CASE_ID}?ok=executed&removed=2&failed=1`)
    expect(io.removed).toEqual([
      { bucket: 'support-case-attachments', paths: ['a/1.pdf'] },
      { bucket: 'customer-documents', paths: ['b/2.pdf'] },
      { bucket: 'customer-documents', paths: ['c/3.pdf'] },
    ])
    expect(io.rpcCalls).toEqual([
      { name: 'gridex_execute_customer_erasure_v1', args: { p_company_id: 'company-A', p_case_id: CASE_ID, p_actor_user_id: 'actor-1' } },
      { name: 'gridex_confirm_customer_erasure_storage_v1', args: { p_company_id: 'company-A', p_actor_user_id: 'actor-1', p_results: [
        { objectId: 'o-1', outcome: 'removed' },
        { objectId: 'o-2', outcome: 'missing' },
        { objectId: 'o-3', outcome: 'failed', errorCode: 'storage_unavailable' },
      ] } },
    ])
  })

  it('databasens vägran (inaktuell plan) visas och inget lagringsobjekt rörs', async () => {
    io.rpcResults.gridex_execute_customer_erasure_v1 = { error: { message: 'customer_erasure_plan_stale' } }
    const url = await redirectOf(executeErasureAction(form({ case_id: CASE_ID, confirm: 'RADERA' })))
    expect(url).toBe(`/admin/gdpr/${CASE_ID}?error=customer_erasure_plan_stale`)
    expect(io.removed).toEqual([])
  })

  it('nytt försök läser väntande objekt i valt bolag och kvitterar dem', async () => {
    io.selectRows.customer_erasure_storage_objects = [{ id: 'o-3', bucket: 'customer-documents', storage_path: 'c/3.pdf' }]
    io.rpcResults.gridex_confirm_customer_erasure_storage_v1 = { data: { completedCases: [CASE_ID] } }
    const url = await redirectOf(retryErasureStorageAction(form({ case_id: CASE_ID })))
    expect(url).toBe(`/admin/gdpr/${CASE_ID}?ok=storage_retried&removed=1&failed=0`)
    expect(io.selects).toEqual([{ companyId: 'company-A', table: 'customer_erasure_storage_objects',
      filters: [['eq', 'case_id', CASE_ID], ['in', 'status', ['pending', 'failed']]] }])
  })
})

describe('GDPR-ERASE-01: export av raderingsloggen', () => {
  it('ger loggen som bilaga för valt bolag', async () => {
    io.rpcResults.gridex_customer_erasure_ledger_export_v1 = { data: { format: 'gridex-customer-erasure-ledger/v1', companyId: 'company-A', entries: [] } }
    const response = await exportLedger()
    expect(response.status).toBe(200)
    expect(response.headers.get('content-disposition')).toMatch(/^attachment; filename="raderingslogg-company-A-\d{4}-\d{2}-\d{2}\.json"$/)
    expect(await response.json()).toMatchObject({ format: 'gridex-customer-erasure-ledger/v1', companyId: 'company-A' })
    expect(io.rpcCalls).toEqual([{ name: 'gridex_customer_erasure_ledger_export_v1', args: { p_company_id: 'company-A', p_actor_user_id: 'actor-1' } }])
  })

  it('nekar utan behörighet', async () => {
    io.permissions = ['customers.read']
    const response = await exportLedger()
    expect(response.status).toBe(403)
    expect(io.rpcCalls).toEqual([])
  })
})
