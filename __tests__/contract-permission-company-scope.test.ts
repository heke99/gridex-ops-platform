// H20 (prisfyndet): contract permissions are resolved for the selected company only. A contract
// action must not run in another company the actor merely belongs to.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => ({
  context: {
    userId: 'synthetic-user',
    email: null,
    permissions: [] as string[],
    roles: [] as string[],
    isAdmin: true,
    isPlatformAdmin: false,
    companyId: 'synthetic-company-A' as string | null,
  },
  previewContractDelete: vi.fn(),
  archiveContractProduct: vi.fn(),
  deleteContractProduct: vi.fn(),
  publishContractChannel: vi.fn(),
  unpublishContractChannel: vi.fn(),
  serviceFrom: vi.fn(),
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`)
  }),
}))

vi.mock('next/navigation', () => ({ redirect: fixture.redirect }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: vi.fn(async () => fixture.context),
  isPlatformAdminContext: (input: { isPlatformAdmin?: boolean }) => input.isPlatformAdmin === true,
}))
vi.mock('@/lib/tenant/scope', () => ({
  // The actor is a member of both synthetic companies; membership alone is not the permission.
  assertUserCanOperateCompany: vi.fn(async (_userId: string, companyId: string) => companyId),
}))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: vi.fn(async () => ({ status: 'active' })) }))
vi.mock('@/lib/contracts/adminRepository', () => ({ previewContractDelete: fixture.previewContractDelete }))
vi.mock('@/lib/contracts/adminMutations', () => ({
  archiveContractProduct: fixture.archiveContractProduct,
  deleteContractProduct: fixture.deleteContractProduct,
}))
vi.mock('@/lib/contracts/channelPublication', () => ({
  publishContractChannel: fixture.publishContractChannel,
  unpublishContractChannel: fixture.unpublishContractChannel,
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: fixture.serviceFrom } }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } })),
}))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: vi.fn() }))
vi.mock('@/lib/errors/safeActionErrors', () => ({
  toSafeContractErrorPersisted: vi.fn(async (error: unknown) => (error instanceof Error ? error.message : 'fel')),
}))

import { archiveContractAction, previewContractDeleteAction } from '@/lib/contracts/adminActions'
import {
  saveTenantPublicContractOfferAction,
  unpublishTenantPublicContractOfferAction,
} from '@/app/admin/companies/[id]/tenant-platform-actions'
import { requireContractPermissionForCompany } from '@/lib/contracts/companyPermission'

function form(values: Record<string, string>): FormData {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}

const idleState = {
  status: 'idle' as const, requestId: null, companyId: null, offerId: null,
  surface: 'contracts' as const, view: 'active' as const, page: 1, preview: null, error: null,
}

beforeEach(() => {
  fixture.context = {
    userId: 'synthetic-user', email: null, isAdmin: true, isPlatformAdmin: false,
    // Permissions and roles below were resolved for the selected company A.
    companyId: 'synthetic-company-A',
    roles: ['pricing_manager'],
    permissions: ['contracts.delete_unused', 'contracts.archive', 'contracts.pause', 'contracts.publish.website', 'pricing.publish'],
  }
  for (const mock of [fixture.previewContractDelete, fixture.archiveContractProduct, fixture.deleteContractProduct,
    fixture.publishContractChannel, fixture.unpublishContractChannel, fixture.serviceFrom, fixture.redirect]) mock.mockClear()
  fixture.previewContractDelete.mockResolvedValue({ can_delete: true })
  fixture.archiveContractProduct.mockResolvedValue({ ok: true, mode: 'archived' })
})

describe('H20: contract permissions apply to the company they were resolved for', () => {
  it('refuses the delete preview in company B with permissions resolved for company A', async () => {
    const state = await previewContractDeleteAction(idleState, form({ company_id: 'synthetic-company-B', offer_id: 'offer-B' }))
    expect(state.status).toBe('error')
    expect(state.error).toMatch(/annat bolag/)
    expect(fixture.previewContractDelete).not.toHaveBeenCalled()
  })

  it('still runs the delete preview in the company the permissions belong to', async () => {
    const state = await previewContractDeleteAction(idleState, form({ company_id: 'synthetic-company-A', offer_id: 'offer-A' }))
    expect(state.status).toBe('ready')
    expect(fixture.previewContractDelete).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'synthetic-company-A' }))
  })

  it('refuses archiving in company B', async () => {
    await expect(archiveContractAction(form({ company_id: 'synthetic-company-B', offer_id: 'offer-B' }))).rejects.toThrow(/annat bolag/)
    expect(fixture.archiveContractProduct).not.toHaveBeenCalled()
  })

  it('refuses website publication and unpublication from the company card of company B', async () => {
    await expect(saveTenantPublicContractOfferAction(form({ company_id: 'synthetic-company-B', source_contract_offer_id: 'offer-B' })))
      .rejects.toThrow(/REDIRECT:\/admin\/companies\/synthetic-company-B\?error=.*annat\+bolag/)
    await expect(unpublishTenantPublicContractOfferAction(form({ company_id: 'synthetic-company-B', source_contract_offer_id: 'offer-B' })))
      .rejects.toThrow(/REDIRECT:\/admin\/companies\/synthetic-company-B\?error=.*annat\+bolag/)
    expect(fixture.serviceFrom).not.toHaveBeenCalled()
    expect(fixture.publishContractChannel).not.toHaveBeenCalled()
    expect(fixture.unpublishContractChannel).not.toHaveBeenCalled()
  })

  it('lets a platform admin act in any company it names', async () => {
    fixture.context = { ...fixture.context, isPlatformAdmin: true, roles: [], permissions: [] }
    await expect(requireContractPermissionForCompany(['contracts.archive'], 'synthetic-company-B'))
      .resolves.toMatchObject({ companyId: 'synthetic-company-B' })
  })

  it('refuses when the selected company could not be resolved', async () => {
    fixture.context = { ...fixture.context, companyId: null }
    await expect(requireContractPermissionForCompany(['contracts.archive'], 'synthetic-company-A')).rejects.toThrow(/annat bolag/)
  })

  it('keeps refusing a missing permission in the selected company', async () => {
    await expect(requireContractPermissionForCompany(['contracts.publish.internal'], 'synthetic-company-A'))
      .rejects.toThrow('Du saknar behörigheten contracts.publish.internal.')
  })
})
