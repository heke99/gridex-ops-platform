// Tredelad mix: varken intern publicering eller personalens kundregistrering kan sälja den.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ offer: null as unknown, rpc: vi.fn(async () => ({ data: { ok: true }, error: null })) }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(decodeURIComponent(url.replace(/\+/g, ' '))) }, unstable_rethrow: vi.fn(), notFound: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: vi.fn() }, createSupabaseServiceRequestClient: () => ({ rpc: io.rpc }) }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }) }))
vi.mock('@/lib/contracts/permissions', () => ({ requireContractPermissionAction: async () => ({ userId: 'personal', isPlatformAdmin: false }) }))
vi.mock('@/lib/tenant/scope', () => ({ assertUserCanOperateCompany: vi.fn() }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: async () => ({ status: 'active' }) }))
vi.mock('@/lib/customer-contracts/db', () => ({ getContractOfferById: vi.fn(async () => io.offer) }))

import { publishContractVersionAction } from '@/app/admin/contracts/actions'
import { catalogueOfferSaleBlock } from '@/lib/pricing/offerSaleBlock'
const offer = (spot: number, portfolio: number, fixed: number) => ({ contract_type: 'mixed',
  commercial_snapshot: { spot_weight_percent: spot, portfolio_weight_percent: portfolio, fixed_weight_percent: fixed } })
beforeEach(() => { io.rpc.mockClear() })

describe('catalogueOfferSaleBlock', () => {
  it('stoppar bara mixar utan avtalsmall', () => {
    expect(catalogueOfferSaleBlock(offer(40, 30, 30))?.code).toBe('CONTRACT_TEMPLATE_UNSUPPORTED_MIX')
    expect(catalogueOfferSaleBlock(offer(0, 50, 50))?.code).toBe('CONTRACT_TEMPLATE_UNSUPPORTED_MIX')
    expect(catalogueOfferSaleBlock(offer(40, 60, 0))).toBeNull()
    expect(catalogueOfferSaleBlock(offer(40, 0, 60))).toBeNull()
    expect(catalogueOfferSaleBlock({ contract_type: 'mixed', commercial_snapshot: null })).toBeNull()
  })
})

describe('intern publicering', () => {
  const publish = () => {
    const form = new FormData()
    form.set('company_id', 'bolag')
    form.set('id', 'erbjudande')
    return publishContractVersionAction(form)
  }
  it('stoppar en tredelad mix innan något publiceras och säger varför', async () => {
    io.offer = offer(40, 30, 30)
    await expect(publish()).rejects.toThrow(/ingen avtalsmall/)
    expect(io.rpc.mock.calls.map((call) => (call as unknown[])[0])).not.toContain('gridex_publish_internal_contract_version')
  })
  it('släpper igenom en mix som har mall', async () => {
    io.offer = offer(40, 60, 0)
    await expect(publish()).rejects.toThrow(/success=/)
    expect(io.rpc.mock.calls.map((call) => (call as unknown[])[0])).toContain('gridex_publish_internal_contract_version')
  })
})
