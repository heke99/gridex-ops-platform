// Shared in-memory stand-ins for the contract template editor tests (avtalsmallar step B):
// a two-company store behind tenantSelect/tenantDb, a recorded service-role rpc, and the
// admin guards resolving the signed-in test user. Each test file mocks the real modules with
// these (vi.mock factories import this file), so the editor code runs unchanged.
import { NextResponse } from 'next/server'
import { vi } from 'vitest'
import { extractContractTemplateKeys } from '@/lib/contract-documents/format'
import { sha256Hex } from '@/lib/contract-documents/validate'
import { COMPANY_A, COMPANY_B, starterSource } from './contractDocumentFixtures'

export type Row = Record<string, unknown>
export type TestUser = { userId: string; companyId: string | null; isPlatformAdmin?: boolean; email?: string }

export const A = COMPANY_A.id
export const B = COMPANY_B.id
export const OWNER_A = '00000000-0000-4000-8000-0000000000a1'
export const ADMIN_A = '00000000-0000-4000-8000-0000000000a2'
export const MEMBER_A = '00000000-0000-4000-8000-0000000000a3'
export const OWNER_B = '00000000-0000-4000-8000-0000000000b1'
export const MEMBER_B = '00000000-0000-4000-8000-0000000000b2'
export const PLATFORM_ADMIN = '00000000-0000-4000-8000-0000000000f1'

export const T_A = '00000000-0000-4000-8000-00000000a0a0'
export const T_B = '00000000-0000-4000-8000-00000000b0b0'
export const V_A1 = '00000000-0000-4000-8000-00000000a001'
export const V_A2 = '00000000-0000-4000-8000-00000000a002'
export const V_B1 = '00000000-0000-4000-8000-00000000b001'

export const SOURCE = starterSource('rorligt_manadspris', 'private')
export const DRAFT_A = `${SOURCE}\nUtkast hos Testkraft.`
export const DRAFT_B = `${SOURCE}\nUtkast hos Provström.`
export const URL_A = 'https://testkraft.example.se/angerratt'
export const URL_B = 'https://provstrom.example.se/angerratt'

export const editorMock = {
  store: {} as Record<string, Row[]>,
  reads: [] as { companyId: string; table: string }[],
  rpc: vi.fn(),
  revalidatePath: vi.fn(),
  user: null as TestUser | null,
}

function version(id: string, company: string, template: string, number: number, status: string, source: string): Row {
  const keys = extractContractTemplateKeys(source)
  return { id, company_id: company, template_id: template, version_number: number, status, source_text: source,
    body_sha256: sha256Hex(source), field_keys: keys.fieldKeys, checkbox_keys: keys.checkboxKeys,
    validation_sha256: status === 'draft' ? null : 'f'.repeat(64), created_by: company === A ? OWNER_A : OWNER_B,
    created_at: '2026-12-20T08:00:00Z', updated_by: null, updated_at: '2026-12-20T08:00:00Z',
    published_by: status === 'draft' ? null : company === A ? OWNER_A : OWNER_B,
    published_at: status === 'draft' ? null : '2026-12-20T09:00:00Z', superseded_at: null }
}

const membership = (company: string, user: string, role: string, fullName: string): Row => ({
  company_id: company, user_id: user, membership_role: role, status: 'active', is_active: true,
  disabled_at: null, removed_at: null, suspended_at: null, full_name: fullName,
})

/** Two companies: A has a published version and a draft, B has a draft of the same product. */
export function resetEditorStore(): void {
  editorMock.reads.length = 0
  editorMock.rpc.mockReset()
  editorMock.revalidatePath.mockReset()
  editorMock.user = null
  editorMock.store = {
    companies: [
      { id: A, name: COMPANY_A.namn, contract_withdrawal_info_url: URL_A, contract_district_court: 'Linköpings tingsrätt', contract_payment_method: null },
      { id: B, name: COMPANY_B.namn, contract_withdrawal_info_url: URL_B, contract_district_court: null, contract_payment_method: 'Faktura via bankgiro' },
    ],
    company_memberships: [
      membership(A, OWNER_A, 'owner', 'Ägare Testkraft'),
      membership(A, ADMIN_A, 'admin', 'Admin Testkraft'),
      membership(A, MEMBER_A, 'member', 'Medlem Testkraft'),
      membership(B, OWNER_B, 'owner', 'Ägare Provström'),
      membership(B, MEMBER_B, 'member', 'Medlem Provström'),
    ],
    contract_document_templates: [
      { id: T_A, company_id: A, product_key: 'rorligt_manadspris', customer_kind: 'private', title: 'Rörligt Testkraft' },
      { id: T_B, company_id: B, product_key: 'rorligt_manadspris', customer_kind: 'private', title: 'Rörligt Provström' },
    ],
    contract_document_template_versions: [
      version(V_A2, A, T_A, 2, 'draft', DRAFT_A),
      version(V_A1, A, T_A, 1, 'published', SOURCE),
      version(V_B1, B, T_B, 1, 'draft', DRAFT_B),
    ],
  }
}

function selectChain(companyId: string, table: string, filterColumn: string | null) {
  editorMock.reads.push({ companyId, table })
  let rows = (editorMock.store[table] ?? []).filter((row) => (filterColumn ? row[filterColumn] === companyId : true))
  const chain: Record<string, unknown> = {
    eq: (column: string, value: unknown) => { rows = rows.filter((row) => row[column] === value); return chain },
    in: (column: string, values: unknown[]) => { rows = rows.filter((row) => values.includes(row[column])); return chain },
    order: () => chain,
    limit: () => chain,
    maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
    then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
      Promise.resolve({ data: rows, error: null }).then(resolve, reject),
  }
  return chain
}

export const tenantQueryModule = {
  tenantSelect: (companyId: string, table: string) => selectChain(companyId, table, 'company_id'),
}

export const tenantDbModule = {
  tenantDb: (companyId: string) => ({
    companyId,
    from: (table: string) => ({ select: () => selectChain(companyId, table, 'company_id') }),
    // The company row: the caller filters by id itself (recorded so tests can check the id).
    unscoped: () => ({ from: (table: string) => ({ select: () => selectChain(companyId, table, null) }) }),
  }),
}

export const serviceModule = {
  supabaseService: { rpc: (...args: unknown[]) => editorMock.rpc(...args) },
}

function guardResult(user: TestUser) {
  return { userId: user.userId, email: user.email ?? `${user.userId}@exempel.example`, companyId: user.companyId,
    isPlatformAdmin: user.isPlatformAdmin === true, roles: [], permissions: ['users.read'] }
}

export const guardsModule = {
  requireAdminActionAccess: async () => {
    if (!editorMock.user) throw new Error('Du saknar behörighet för åtgärden.')
    return guardResult(editorMock.user)
  },
  requireAdminPageKeyAccess: async () => {
    if (!editorMock.user) throw new Error('NEXT_REDIRECT')
    return guardResult(editorMock.user)
  },
}

export const apiGuardsModule = {
  jsonError: (message: string, status: number) => NextResponse.json({ error: message }, { status }),
  requireAdminApiAccess: async () => (editorMock.user
    ? { guard: guardResult(editorMock.user) }
    : { response: NextResponse.json({ error: 'Ej inloggad' }, { status: 401 }) }),
  requireAdminReadableCompany: async (guard: { companyId: string | null }) => {
    if (!guard.companyId) throw new Error('Kontot saknar ett aktivt bolag.')
    return guard.companyId
  },
}

export const adminScopeModule = {
  resolveAdminSelectedCompanyReadScope: async (admin: { companyId?: string | null; isPlatformAdmin?: boolean }) =>
    ({ isPlatformAdmin: admin.isPlatformAdmin === true, companyId: admin.companyId ?? null, companyName: null }),
}

export const governanceModule = {
  listCompanyUsersForGovernance: async (companyId: string) => (editorMock.store.company_memberships ?? [])
    .filter((row) => row.company_id === companyId)
    .map((row) => ({ userId: row.user_id, companyId, fullName: row.full_name, email: null })),
}

export const navigationModule = {
  unstable_rethrow: () => undefined,
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: () => { throw new Error('NEXT_REDIRECT') },
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }),
}
