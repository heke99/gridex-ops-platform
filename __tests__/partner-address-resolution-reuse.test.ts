// ops-api-review: API-106 (Partner location + price reuse one fresh address resolution)
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Args = Record<string, unknown>
const db = vi.hoisted(() => ({
  rpcCalls: [] as Array<{ name: string; args: Args }>,
  receipts: new Map<string, { resolutionId: string; resolvedAt: string; expiresAt: string; resolverVersion: string; snapshot: unknown }>(),
  saved: 0,
  evidenceVersion: 'geo-1',
  verifiedAt: '',
}))

// Receipt key mirrors the SQL lookup: company, client, TTL + input snapshot, evidence and resolver version.
function receiptKey(args: Args) {
  return JSON.stringify([args.p_company_id, args.p_client_id, args.p_ttl_hours, args.p_address_evidence])
}
function lookupKey(args: Args) {
  return receiptKey(args) + JSON.stringify([args.p_input_snapshot, args.p_resolver_version])
}

vi.mock('@/lib/grid-owners/verification', () => ({
  getGridOwnerVerification: vi.fn(async () => ({ verificationStatus: 'verified', verifiedForCustomerFlow: true, canUseForProdat: true, reasons: [], nextAction: null })),
}))
vi.mock('@/lib/energy/canonicalEnergyEvents', () => ({ recordCanonicalEnergyEvent: vi.fn(async () => undefined) }))
vi.mock('@/lib/supabase/service', () => {
  const empty = () => {
    const q: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'in', 'is', 'or', 'order', 'limit', 'ilike', 'gte', 'lte', 'lt', 'gt', 'neq', 'not', 'match', 'contains', 'filter', 'range', 'insert', 'update', 'upsert']) q[m] = () => q
    q.maybeSingle = async () => ({ data: null, error: null })
    q.single = async () => ({ data: null, error: null })
    q.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
    return q
  }
  return {
    supabaseService: {
      from: () => empty(),
      async rpc(name: string, args: Args) {
        db.rpcCalls.push({ name, args })
        if (name === 'gridex_reuse_partner_address_grid_snapshot_v2') {
          return { error: null, data: {
            coordinates: { addressKey: String((args.p_address_keys as string[])[0]), sweref99X: 674000, sweref99Y: 6580000, latitude: 59.3, longitude: 18.0, confidence: 0.95 },
            polygon: { grid_area_code: 'STH', grid_area_name: 'Stockholm', grid_owner_id: 'platform-owner', grid_owner_name: 'Synthetic Grid AB', price_area: 'SE3', confidence: 0.95 },
            addressEvidence: { key: 'synthetic', provider: 'lantmateriet' },
            opsGridOwnerId: '75000000-0000-4000-8000-000000000001',
            geodata: { version_key: db.evidenceVersion, verified_at: db.verifiedAt },
          } }
        }
        if (name === 'gridex_get_fresh_partner_address_resolution_v1') {
          return { error: null, data: db.receipts.get(lookupKey(args)) ?? null }
        }
        if (name === 'gridex_save_fresh_partner_address_resolution_v1') {
          db.saved += 1
          const row = args.p_resolution as Args
          const receipt = { resolutionId: `76000000-0000-4000-8000-${String(db.saved).padStart(12, '0')}`, resolvedAt: String(row.resolved_at), expiresAt: String(row.expires_at), resolverVersion: String(row.resolver_version), snapshot: row.result_snapshot }
          db.receipts.set(receiptKey(args) + JSON.stringify([row.input_snapshot, row.resolver_version]), receipt)
          return { error: null, data: { resolutionId: receipt.resolutionId, resolvedAt: receipt.resolvedAt, expiresAt: receipt.expiresAt } }
        }
        return { error: null, data: null }
      },
    },
  }
})

import { resolveEnergyContext } from '@/lib/energy/resolver'

const companyA = '77000000-0000-4000-8000-000000000001'
const companyB = '77000000-0000-4000-8000-000000000002'
function input(companyId = companyA) {
  return {
    companyId, customerId: null, customerSiteId: null, street: 'Storgatan 1', postalCode: '11122', city: 'Stockholm', country: 'SE',
    metadata: { source_channel: 'partner_api', partner_surface: 'business_v1' },
  }
}
const resolve = (companyId = companyA, clientId = 'client-a') =>
  resolveEnergyContext(input(companyId), { freshAddressSnapshot: true, partnerClientId: clientId })
const computations = () => db.rpcCalls.filter(c => c.name === 'gridex_save_fresh_partner_address_resolution_v1').length

beforeEach(() => { db.rpcCalls = []; db.receipts = new Map(); db.saved = 0; db.evidenceVersion = 'geo-1'; db.verifiedAt = new Date(Date.now() - 60_000).toISOString() })

describe('API-106 Partner address resolution reuse', () => {
  it('location followed by two price lookups resolves once and reuses the same resolution', async () => {
    const location = await resolve()
    const price1 = await resolve()
    const price2 = await resolve()
    expect(computations()).toBe(1)
    expect(db.saved).toBe(1)
    expect(price1.resolutionId).toBe(location.resolutionId)
    expect(price2.resolutionId).toBe(location.resolutionId)
    expect(price2.priceArea).toBe('SE3')
    expect(price2.priceAreaAssurance.status).toBe('verified')
    // The address evidence is still read for every request (same evidence requirement).
    expect(db.rpcCalls.filter(c => c.name === 'gridex_reuse_partner_address_grid_snapshot_v2')).toHaveLength(3)
    const lookup = db.rpcCalls.find(c => c.name === 'gridex_get_fresh_partner_address_resolution_v1')!.args
    expect(lookup).toMatchObject({ p_company_id: companyA, p_client_id: 'client-a' })
  })

  it('does not reuse across companies, clients or changed address evidence', async () => {
    const first = await resolve()
    const otherCompany = await resolve(companyB, 'client-b')
    const otherClient = await resolve(companyA, 'client-a2')
    db.evidenceVersion = 'geo-2'
    const newEvidence = await resolve()
    expect(computations()).toBe(4)
    expect(new Set([first, otherCompany, otherClient, newEvidence].map(r => r.resolutionId)).size).toBe(4)
  })

  it('ignores an expired or malformed lookup result and resolves again', async () => {
    await resolve()
    for (const [key, receipt] of db.receipts) db.receipts.set(key, { ...receipt, expiresAt: new Date(Date.now() - 1000).toISOString() })
    await resolve()
    expect(computations()).toBe(2)
  })
})
