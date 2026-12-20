// The platform admin "Spara avancerat" form re-submits every permission group
// whose scopes the key already has (app/admin/platform/api-clients/page.tsx
// renders a group checked when any of its scopes is present). Saving without
// changing any checkbox must keep every scope a website or Mina sidor key was
// provisioned with, and must never add partner scopes to it.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { API_CLIENT_PROFILES } from '@/lib/integrations/apiClientProfiles'
import { ALLOWED_INTEGRATION_API_SCOPE_VALUES, INTEGRATION_API_PERMISSION_GROUPS } from '@/lib/integrations/apiClientScopes'

const io = vi.hoisted(() => ({
  current: null as Record<string, unknown> | null,
  updates: [] as Array<Record<string, unknown>>,
}))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: '00000000-0000-4000-8000-0000000000ad' }) }))
vi.mock('@/lib/integrations/tenantWebsiteProvisioning', () => ({ provisionTenantWebsiteIntegration: async () => { throw new Error('not used') } }))
vi.mock('@/lib/integrations/tenantWebsiteReadiness', () => ({
  reconcileTenantWebsiteCapabilities: async () => ({ complete_tenant_website_ready: false, blockers: [] }),
}))
vi.mock('@/lib/supabase/service', () => {
  const builder = (table: string) => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => ({ data: table === 'integration_api_clients' ? io.current : null, error: null }),
      update: (patch: Record<string, unknown>) => {
        if (table === 'integration_api_clients') io.updates.push(patch)
        const result = { error: null, eq: () => result, then: (resolve: (value: unknown) => unknown) => resolve({ error: null }) }
        return result
      },
      insert: () => ({ then: (resolve: (value: unknown) => unknown) => resolve(null) }),
    }
    return chain
  }
  return { supabaseService: { from: builder } }
})

const { updateIntegrationApiClientPermissionsAction } = await import('@/app/admin/platform/api-clients/actions')

/** The groups page.tsx renders as checked for a key with these scopes. */
function checkedGroups(scopes: string[]): string[] {
  return INTEGRATION_API_PERMISSION_GROUPS
    .filter((group) => group.scopes.some((scope) => scopes.includes(scope)))
    .map((group) => group.groupKey)
}

async function saveUnchanged(scopes: string[]): Promise<string[]> {
  io.current = {
    id: '00000000-0000-4000-8000-0000000000c1', company_id: '00000000-0000-4000-8000-0000000000a1', status: 'active',
    profile_key: 'tenant_website', scopes, permission_groups: [], allowed_origins: ['https://tenant.example'],
    metadata: { go_live_flow: 'canonical_tenant_website_v2', provisioning_receipt_id: 'receipt-1' },
  }
  const form = new FormData()
  form.set('clientId', String(io.current.id))
  for (const group of checkedGroups(scopes)) form.append('permissionGroups', group)
  form.set('allowedOrigins', 'https://tenant.example')
  await updateIntegrationApiClientPermissionsAction(form)
  const saved = io.updates.find((patch) => Array.isArray(patch.scopes))
  if (!saved) throw new Error('scopes were not saved')
  return saved.scopes as string[]
}

beforeEach(() => { io.updates = []; io.current = null })

describe('saving API client permissions without changes', () => {
  it.each([
    ['tenant_website', API_CLIENT_PROFILES.tenant_website.defaultScopes],
    ['customer_portal', API_CLIENT_PROFILES.customer_portal.defaultScopes],
    ['website_signup', API_CLIENT_PROFILES.website_signup.defaultScopes],
  ])('keeps every %s scope and adds no partner scope', async (_profile, scopes) => {
    const saved = await saveUnchanged([...scopes])
    expect(saved).toEqual(expect.arrayContaining([...scopes]))
    expect(saved.filter((scope) => scope.startsWith('partner_'))).toEqual([])
  })

  it('keeps a partner key\'s write and read scopes', async () => {
    const scopes = ['partner_customers.write', 'partner_customers.read', 'partner_invoices.read']
    const saved = await saveUnchanged(scopes)
    expect(saved).toEqual(expect.arrayContaining(scopes))
  })

  it('adds no partner read scope to a website key that also has a partner write scope', async () => {
    const scopes = ['website_events.write', 'partner_contracts.write', 'customer_profile.read']
    const saved = await saveUnchanged(scopes)
    expect(saved).toEqual(expect.arrayContaining(scopes))
    expect(saved.filter((scope) => /^partner_.*\.read$/.test(scope))).toEqual([])
  })

  it('keeps every partner read scope on a partner key that has them', async () => {
    const reads = [
      'partner_contracts.read', 'partner_customers.read', 'partner_sites.read',
      'partner_power_of_attorney.read', 'partner_invoices.read', 'partner_metering.read',
    ]
    const savedReadOnly = await saveUnchanged([...reads])
    expect([...savedReadOnly].sort()).toEqual([...reads].sort())

    io.updates = []
    const withWrites = ['partner_contracts.write', 'partner_webhooks.manage', ...reads]
    const savedWithWrites = await saveUnchanged(withWrites)
    expect(savedWithWrites).toEqual(expect.arrayContaining(withWrites))
  })

  it('keeps every partner scope in the allowed scope list', () => {
    for (const scope of [
      'partner_contracts.write', 'partner_customers.write', 'partner_sites.write', 'partner_power_of_attorney.write',
      'partner_webhooks.manage', 'partner_contracts.read', 'partner_customers.read', 'partner_sites.read',
      'partner_power_of_attorney.read', 'partner_invoices.read', 'partner_metering.read',
    ]) expect(ALLOWED_INTEGRATION_API_SCOPE_VALUES.has(scope)).toBe(true)
  })
})
