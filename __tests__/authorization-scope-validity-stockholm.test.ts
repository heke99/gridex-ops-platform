// ediel-defect: LIFE-02
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ scopes: [] as Array<Record<string, unknown>> }))

vi.mock('@/lib/operations/powerOfAttorneyWorkflow', () => ({
  ensureAuthorizationScopeFromPowerOfAttorney: vi.fn(async () => null),
  getSignedPowerOfAttorneyCoverage: vi.fn(async () => null),
}))

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from(table: string) {
      const builder: Record<string, unknown> = {}
      for (const method of ['select', 'eq', 'is', 'in', 'order', 'limit']) builder[method] = () => builder
      builder.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
        Promise.resolve({ data: table === 'authorization_scopes' ? state.scopes : [], error: null }).then(resolve, reject)
      return builder
    },
  },
}))

import { verifyAuthorizationScopeCoverage } from '@/lib/legal/authorizationChain'

function scope(validity: { valid_from?: string | null; valid_to?: string | null }) {
  return {
    id: 'scope-1', status: 'active', revoked_at: null,
    valid_from: validity.valid_from ?? null, valid_to: validity.valid_to ?? null,
    covers_grid_owner_data: false, covers_current_supplier_contract: true, covers_metering_data: false,
  }
}

async function covered() {
  const result = await verifyAuthorizationScopeCoverage({
    companyId: 'company-1', customerId: 'customer-1', required: ['current_supplier_contract'],
  })
  return result.covered
}

describe('verifyAuthorizationScopeCoverage: giltighet i svensk kalender', () => {
  beforeEach(() => { state.scopes = [] })
  afterEach(() => { vi.useRealTimers() })

  it('räknar inte en fullmaktsomfattning som gick ut i går efter svensk midnatt', async () => {
    // 00:30 svensk tid 3 december; UTC-datumet är fortfarande 2 december.
    vi.useFakeTimers({ now: new Date('2026-12-02T23:30:00.000Z'), toFake: ['Date'] })
    state.scopes = [scope({ valid_to: '2026-12-02' })]
    expect(await covered()).toBe(false)
  })

  it('räknar sista giltighetsdagen hela svenska dagen', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-02T22:59:00.000Z'), toFake: ['Date'] })
    state.scopes = [scope({ valid_to: '2026-12-02' })]
    expect(await covered()).toBe(true)
  })

  it('räknar inte en omfattning som börjar gälla först i morgon', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-02T12:00:00.000Z'), toFake: ['Date'] })
    state.scopes = [scope({ valid_from: '2026-12-03' })]
    expect(await covered()).toBe(false)
  })

  it('räknar en omfattning från dess första svenska giltighetsdag', async () => {
    // 00:30 svensk tid 3 december.
    vi.useFakeTimers({ now: new Date('2026-12-02T23:30:00.000Z'), toFake: ['Date'] })
    state.scopes = [scope({ valid_from: '2026-12-03', valid_to: '2027-12-03' })]
    expect(await covered()).toBe(true)
  })
})
