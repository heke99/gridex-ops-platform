import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createCompanyAction } from '@/app/admin/companies/actions'

const io = vi.hoisted(() => ({
  actorId: '10000000-0000-4000-8000-000000000110',
  companyId: '20000000-0000-4000-8000-000000000110',
  guard: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
  invite: vi.fn(),
  seedEmail: vi.fn(),
  seedOnboarding: vi.fn(),
  audit: vi.fn(),
  revalidate: vi.fn(),
}))

vi.mock('next/cache', () => ({ revalidatePath: io.revalidate }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: io.guard }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: io.actorId } } }) },
  }),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: io.from } }))
vi.mock('@/lib/tenant/scope', () => ({ listOperationalCompaniesForUser: vi.fn() }))
vi.mock('@/lib/tenant/governance', () => ({ logTenantGovernanceEvent: io.audit }))
vi.mock('@/lib/tenant/staffCommands', () => ({}))
vi.mock('@/lib/auth/companyInvitationFlow', () => ({ provisionCompanyInvitation: io.invite }))
vi.mock('@/lib/email/bootstrap', () => ({ seedDefaultCompanyEmailConfiguration: io.seedEmail }))
vi.mock('@/lib/onboarding/companyReadiness', () => ({ seedCompanyOnboardingTasks: io.seedOnboarding }))

async function submit(organizationNumber?: string, invite = false) {
  const form = new FormData()
  form.set('name', 'Syntetiskt bolag')
  if (organizationNumber !== undefined) form.set('org_number', organizationNumber)
  if (invite) form.set('admin_email', 'synthetic@example.invalid')
  return createCompanyAction({ ok: false, message: '' }, form)
}

beforeEach(() => {
  vi.resetAllMocks()
  io.guard.mockResolvedValue({ userId: io.actorId })
  io.rpc.mockResolvedValue({ data: { company_id: io.companyId }, error: null })
  io.from.mockReturnValue({
    select: () => ({
      eq: () => ({
        maybeSingle: async () => ({ data: { id: io.companyId }, error: null }),
      }),
    }),
  })
  io.seedOnboarding.mockResolvedValue(undefined)
})

describe('organisationsnummer vid bolagsskapande', () => {
  const invalidNumber = { ok: false, message: 'Ange ett giltigt svenskt organisationsnummer med kontrollsiffra.' }

  it('stops a supplied value without digits before the company command', async () => {
    expect(await submit('inte angett ännu', true)).toEqual(invalidNumber)
    expect(io.rpc).not.toHaveBeenCalled()
    expect(io.invite).not.toHaveBeenCalled()
    expect(io.audit).not.toHaveBeenCalled()
  })

  it('maps the canonical checksum rejection to a field message before any follow-up', async () => {
    io.rpc.mockResolvedValue({ data: null, error: { code: '23514', message: 'invalid_swedish_organization_number' } })

    expect(await submit('550000-0005', true)).toEqual(invalidNumber)
    expect(io.rpc).toHaveBeenCalledExactlyOnceWith('canonical_provision_company', {
      p_command: expect.objectContaining({ organization_number: '550000-0005', actor_user_id: io.actorId }),
    })
    expect(io.from).not.toHaveBeenCalled()
    expect(io.seedEmail).not.toHaveBeenCalled()
    expect(io.seedOnboarding).not.toHaveBeenCalled()
    expect(io.invite).not.toHaveBeenCalled()
    expect(io.audit).not.toHaveBeenCalled()
  })

  it.each([undefined, '', ' \t '])('preserves an incomplete draft for %s', async (value) => {
    expect((await submit(value)).ok).toBe(true)
    expect(io.rpc).toHaveBeenCalledExactlyOnceWith('canonical_provision_company', {
      p_command: expect.objectContaining({ organization_number: null, actor_user_id: io.actorId }),
    })
    expect(io.invite).not.toHaveBeenCalled()
  })

  it('leaves a supplied number with digits to canonical normalization and continues the admin flow', async () => {
    expect((await submit(' 550000 0004 ', true)).ok).toBe(true)
    expect(io.rpc).toHaveBeenCalledExactlyOnceWith('canonical_provision_company', {
      p_command: expect.objectContaining({ organization_number: '550000 0004', actor_user_id: io.actorId }),
    })
    expect(io.invite).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ companyId: io.companyId, actorUserId: io.actorId }))
  })

  it.each([
    { code: '23514', message: 'another_fixture_constraint' },
    { code: '23505', message: 'invalid_swedish_organization_number' },
  ])('preserves unrelated database error $code $message', async (error) => {
    io.rpc.mockResolvedValue({ data: null, error })

    expect(await submit('550000-0004', true)).toEqual({ ok: false, message: `${error.message} · kod: ${error.code}` })
    expect(io.invite).not.toHaveBeenCalled()
  })

  it('checks the existing platform permission before reporting malformed data', async () => {
    io.guard.mockRejectedValue(new Error('Åtkomst nekad.'))

    expect(await submit('inte angett ännu')).toEqual({ ok: false, message: 'Åtkomst nekad.' })
    expect(io.rpc).not.toHaveBeenCalled()
  })
})
