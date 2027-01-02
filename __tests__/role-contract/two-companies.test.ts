/// <reference types="vite/client" />
// 79. Vi provar första beslutet. Inga verksamhetskommandon eller externa anrop.
import { readFileSync } from 'node:fs'
import { NextRequest } from 'next/server'
import { describe, expect, it, vi } from 'vitest'
import { staffPermissions, type StaffApiRequirements } from '@/lib/staff-api/context'
import { ADMIN_PATH_ACCESS } from '@/lib/admin/adminPathAccess'
import { canOpenAdminHref } from '@/lib/admin/hrefAccess'
import { CUSTOMER_DETAIL_LAYOUT_READ, CUSTOMER_DETAIL_PAGE_READ, getRoleProfilePermissions, hasPermissionRequirement,
  type PermissionRequirement } from '@/lib/admin/accessModel'
import type { GuardResult } from '@/lib/admin/guards'
import { assertCompanyAccessForGuard } from '@/lib/tenant/entityGuards'
import { requireContractPermissionAction } from '@/lib/contracts/permissions'
import { SEND_CONTRACT_SIGNATURE_REQUIREMENT, usesSavedSignatureOnly } from '@/app/admin/customers/[id]/contracts/[contractId]/signature/policy'
import { PAGE_PATH_ACCESS } from './contract'
import { apiFirstDecision } from './apiFirstDecision'

const roles = ['owner', 'company_admin', 'customer_service_agent', 'customer_service_manager',
  'operations_manager', 'finance_readonly', 'super_admin'] as const
const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const companies = [id(1), id(2)]
const actor = id(3)
const session = vi.hoisted(() => ({ company: '', role: '', permissions: [] as string[], active: [] as string[] }))
const platform = () => session.role === 'super_admin'
vi.mock('server-only', () => ({}))
vi.mock('@/lib/integrations/apiAuth', () => ({ requireIntegrationApiAccess: vi.fn() }))
vi.mock('@/lib/integrations/apiResponseProfile', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: session.company }) }) }))
class Denied extends Error {}
vi.mock('next/navigation', () => ({ redirect() { throw new Denied() } }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/tenant/scope', () => ({
  listOperationalCompaniesForUser: async () => [{ companyId: session.company, companyStatus: 'active', membershipRole: session.role }],
  assertTenantUserCanReadCompany: async (user: string, company: string) => {
    if (user !== actor || company !== session.company) throw new Denied()
    return company
  },
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: actor } } }) },
  rpc: async (name: string, args: { p_selected_company_id: string }) => {
    if (name !== 'canonical_authenticated_tenant_context') throw Error('Okänt anrop')
    // Även när valet faller tillbaka på det egna bolaget måste ett uttryckligt annat mål nekas.
    const company = platform() ? args.p_selected_company_id : session.company
    return { data: { authorized: true, user_id: actor, selected_company_id: company,
      roles: [session.role], is_platform_admin: platform(), permissions: session.permissions,
      denied_permissions: [], active_permission_keys: session.active } }
  },
}) }))

// Läs vilka krav som verkligen ställs genom att anropa varje lokal handler fram till första kontrollen.
type Rule = { kind: 'platform' | 'action' | 'api' | 'staff'; requirement: PermissionRequirement }
const recorder = vi.hoisted(() => ({
  rules: [] as Rule[], recording: false,
  stop(kind: Rule['kind'], input: PermissionRequirement | string[] = []): never {
    this.rules.push({ kind, requirement: Array.isArray(input) ? { anyOf: input } : input })
    throw new Error('Provslut')
  },
}))
vi.mock('@/lib/admin/apiGuards', async original => ({
  ...await original<typeof import('@/lib/admin/apiGuards')>(),
  requireAdminApiAccess: async (input: PermissionRequirement | string[]) => {
    recorder.rules.push({ kind: 'api', requirement: Array.isArray(input) ? { anyOf: input } : input })
    return { response: new Response(null, { status: 403 }) }
  },
}))
vi.mock('@/lib/admin/guards', async original => ({
  ...await original<typeof import('@/lib/admin/guards')>(),
  requirePlatformAdminAccess: async () => recorder.stop('platform'),
  requireAdminActionAccess: async (input: PermissionRequirement | string[]) => recorder.recording ? recorder.stop('action', input) : guards.requireAdminActionAccess(input),
}))
// De här kommandona ligger efter kontrollen. Ett anrop skulle vara ett fel i provet.
vi.mock('@/lib/billing/invoiceApprovedDispatch', () => ({}))
vi.mock('@/lib/billing/invoiceCorrectionPreparation', () => ({}))
vi.mock('@/lib/billing/invoiceReadiness', () => ({}))
vi.mock('@/lib/billing/invoiceReviewPrepare', () => ({}))
vi.mock('@/lib/billing/manualUnderlayGeneration', () => ({}))
vi.mock('@/lib/billing/providers/registry', () => ({}))
vi.mock('@/lib/cis/db', () => ({}))
vi.mock('@/lib/customer-contracts/documents', () => ({}))
vi.mock('@/lib/customer-operations/z01Finalizer', () => ({}))
vi.mock('@/lib/ediel/flows/prodatBrpChange', () => ({}))
vi.mock('@/lib/ediel/flows/prodatProductionContract', () => ({}))
vi.mock('@/lib/ediel/flows/prodatRequestedChange', () => ({}))
vi.mock('@/lib/ediel/flows/prodatMeteringMethodChange', () => ({}))
vi.mock('@/lib/ediel/inboundRequestAutomation', () => ({}))
vi.mock('@/lib/ediel/recovery/prodatRecovery', () => ({}))
vi.mock('@/lib/ediel/services/beneficiaryExport', () => ({}))
vi.mock('@/lib/operations/db', () => ({}))
vi.mock('@/lib/pricing/engine', () => ({}))
vi.mock('@/lib/pricing/spot/spotPriceImporter', () => ({}))
vi.mock('@/lib/integrations/billing/invoiceExportCore', () => ({}))
vi.mock('@/lib/inbound-mail/manualMailReviewQueue', () => ({}))
vi.mock('@/lib/inbound-mail/mailAttachmentDecisions', () => ({}))
vi.mock('@/lib/staff-api/http', () => ({
  withStaffApi: (request: NextRequest, { permission, scopes }: StaffApiRequirements) => {
    const resource = request.nextUrl.pathname.split('/')[4]
    const area = resource === 'roles' ? 'users' : resource
    expect(scopes).toEqual(['staff_' + area + (request.method === 'GET' ? '.read' : '.write')])
    recorder.stop('staff', typeof permission === 'string' ? { allOf: [permission] } : permission)
  },
}))
vi.mock('@/lib/customer-cases/db', () => ({}))
vi.mock('@/lib/customer-service/supportConversation', () => ({}))
vi.mock('@/lib/customer-service/supportAttachments', () => ({}))
vi.mock('@/lib/tenant/staffCommands', () => ({}))
vi.mock('@/lib/billing/qualifyMixedE66Billing', () => ({}))
vi.mock('@/lib/pricing/lockFreshPreview', () => ({}))
vi.mock('@/lib/pricing/spot/settlementLocker', () => ({}))
vi.mock('@/lib/ediel/transport/verifiedCopy', () => ({}))
vi.mock('@/lib/ediel/transport/copy', () => ({}))
vi.mock('@/lib/ediel/incidents/freshBusinessIncident', () => ({}))
vi.mock('@/lib/ediel/services/administration', () => ({}))
vi.mock('@/lib/integrations/billing/capway/purchase', () => ({}))
vi.mock('@/lib/integrations/billing/capway/client', () => ({}))
const guards = await vi.importActual<typeof import('@/lib/admin/guards')>('@/lib/admin/guards')
const api = await vi.importActual<typeof import('@/lib/admin/apiGuards')>('@/lib/admin/apiGuards')

async function openPage(path: string): Promise<GuardResult> {
  const access = ADMIN_PATH_ACCESS[path]
  switch (access.kind) {
    case 'platform': return guards.requirePlatformAdminAccess()
    case 'pageKey': return guards.requireAdminPageKeyAccess(access.pageKey)
    case 'customerCard':
      await guards.requireAdminPageAccess(CUSTOMER_DETAIL_LAYOUT_READ)
      return guards.requireAdminPageAccess(CUSTOMER_DETAIL_PAGE_READ)
    case 'requirement':
      for (const rule of access.requirements.slice(0, -1)) await guards.requireAdminPageAccess(rule)
      return guards.requireAdminPageAccess(access.requirements.at(-1)!)
    case 'redirect': return openPage(access.to)
    case 'database': return guards.requireAdminAccess()
  }
}

async function result(op: Promise<GuardResult>) {
  try { return await op }
  catch (error) {
    if (error instanceof Denied || error instanceof Error && error.message === 'Forbidden') return null
    throw error
  }
}
function select(role: typeof roles[number], company: string) {
  const profile = role === 'owner' ? 'company_admin' : role
  Object.assign(session, { company, role, permissions: getRoleProfilePermissions(profile) })
  return profile
}
async function checkCompany(guard: GuardResult, company: string, other: string) {
  expect(guard.companyId).toBe(company)
  expect(await assertCompanyAccessForGuard(company, guard)).toBe(company)
  if (platform()) expect(await assertCompanyAccessForGuard(other, guard)).toBe(other)
  else await expect(assertCompanyAccessForGuard(other, guard)).rejects.toThrow(/behörig/)
}
describe.each(roles)('%s', role => {
  it('prövar samtliga registrerade adminsidor i båda bolagen', async () => {
    const pages = Object.keys(import.meta.glob('/app/admin/**/page.tsx')).map(p => p.slice(4, -9))
    expect(pages.sort()).toEqual(Object.keys(ADMIN_PATH_ACCESS).sort())
    for (const [index, company] of companies.entries()) {
      const profile = select(role, company)
      for (const path of pages) {
        const href = path.replace(/\[\w+\]/g, id(4))
        const shown = canOpenAdminHref({ permissions: session.permissions, isPlatformAdmin: platform() }, href)
        const guard = await result(openPage(path))
        expect(Boolean(guard), path).toBe(PAGE_PATH_ACCESS[path]?.[profile] ?? shown)
        expect(Boolean(guard), path).toBe(shown)
        if (guard) await checkCompany(guard, company, companies[1 - index])
      }
    }
  })
})

it.each(['customer_service_agent','customer_service_manager'] as const)('%s får begära signering men inte ändra mall, pris eller villkor', async role => {
  for (const [index, company] of companies.entries()) {
    select(role, company)
    const guard = await guards.requireAdminActionAccess(SEND_CONTRACT_SIGNATURE_REQUIREMENT)
    expect(usesSavedSignatureOnly(guard)).toBe(true)
    await checkCompany(guard, company, companies[1 - index])
    for (const right of ['contracts.create', 'contracts.create_version', 'contracts.write', 'pricing.write', 'pricing.publish']) {
      await expect(requireContractPermissionAction(right, company)).rejects.toThrow('Du saknar behörigheten')
      await expect(guards.requireAdminActionAccess([right])).rejects.toThrow('Forbidden')
    }
  }
})

type Handler = (request: NextRequest, context: { params: Promise<Record<string, string>> }) => Promise<Response>
const routes = import.meta.glob<Record<string, Handler>>('/app/api/{admin,ediel,internal,v1/staff,v2/staff}/**/route.ts')

async function readRule(path: string, method: string, handler: Handler) {
  const params = Object.fromEntries([...path.matchAll(/\[(\w+)\]/g)].map(([, key]) => [key, key === 'part' ? '1' : id(4)]))
  const original = path.endsWith('contract-originals')
  const url = new URL(path.replace(/\[\w+\]/g, id(4)), 'https://unit.invalid')
  if (path.endsWith('relations') || path.endsWith('customer-switch-form-options')) url.searchParams.set('customerId', id(4))
  if (original && method === 'GET') url.searchParams.set('contractId', id(4))
  const body = original ? { operation: 'scope', contractId: id(4), environment: 'test', kind: 'masterdata_declaration' } : {}
  const request = new NextRequest(url, { method, headers: { 'content-type': 'application/json' },
    ...(method === 'GET' ? {} : { body: JSON.stringify(body) }) })
  recorder.rules = []
  recorder.recording = true
  try { await handler(request, { params: Promise.resolve(params) }) }
  catch (error) { if (!(error instanceof Error && error.message === 'Provslut')) throw error }
  finally { recorder.recording = false }
  expect(recorder.rules, method + ' ' + path).toHaveLength(1)
  return recorder.rules[0]
}

it('prövar API:ets första beslut för alla sju roller i vartdera bolaget', async () => {
  const decisions: Record<string, string> = {}
  for (const [file, load] of Object.entries(routes)) {
    if (!/^\/app\/api\/(admin|v[12]\/staff)\//.test(file) && !/requireAdminApiAccess|requirePlatformAdminAccess|requireAdminActionAccess|requestedChangeHttp|testPriceAddendumStaff/.test(readFileSync(file.slice(1), 'utf8'))) continue
    const path = file.slice(4, -9)
    const handlers = await load()
    for (const method of ['GET','POST','PUT','PATCH','DELETE']) {
      if (!handlers[method]) continue
      const rule = await readRule(path, method, handlers[method])
      const { kind, requirement } = rule
      const required = [...(requirement.allOf ?? []), ...(requirement.anyOf ?? [])]
      const key = method + ' ' + path
      const allowed: string[] = []
      for (const [index, company] of companies.entries()) {
        const other = companies[1 - index]
        for (const role of roles) {
          select(role, company)
          session.active = required
          let guard
          if (kind === 'staff') {
            const member = { role_key: role, membership_role: role, user_id: actor, status: 'active', is_active: true }
            const granted = hasPermissionRequirement(staffPermissions(member, []), requirement)
            expect(hasPermissionRequirement(staffPermissions({ ...member, is_active: false }, []), requirement)).toBe(false)
            if (index === 0 && granted) allowed.push(role)
            if (index === 1) expect(granted, key).toBe(allowed.includes(role))
            continue
          }
          if (kind === 'api') {
            const response = await api.requireAdminApiAccess(requirement)
            guard = response.guard
            if (!guard) expect(response.response?.status).toBe(403)
            if (!platform()) expect((await api.requireAdminApiAccess(requirement, { companyId: other })).response?.status).toBe(403)
          } else {
            guard = await result(kind === 'platform' ? guards.requirePlatformAdminAccess() : guards.requireAdminActionAccess(requirement))
          }
          if (guard) {
            await checkCompany(guard, company, other)
            if (index === 0) allowed.push(role)
          }
          if (index === 1) expect(Boolean(guard), key).toBe(allowed.includes(role))
        }
      }
      decisions[key] = roles.map(role => allowed.includes(role) ? 'x' : '.').join('')
    }
  }
  expect(decisions).toEqual(apiFirstDecision)
}, 90_000)
