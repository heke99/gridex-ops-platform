import { expect, it, vi } from 'vitest'
import { refreshExpiringRecipientCertificates, supabaseProactiveRefreshPorts, type RecipientCertificateRow } from '@/lib/ediel/certificates/proactiveRecipientRefresh'

const refresh = vi.hoisted(() => vi.fn())
vi.mock('@/lib/ediel/certificates/actorCertificateRefresh', () => ({ refreshCertificatesForGridOwner: refresh }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/supabase/tenantDb', () => ({ tenantDb: vi.fn() }))
vi.mock('@/lib/ediel/security/outboundRecipientCertificate', () => ({ RECIPIENT_CERTIFICATE_READ_STATUSES: [] }))
vi.mock('@/lib/ediel/security/expisoftCertificateDirectory', () => ({ directorySearchLeadDays: () => 30 }))

const now = new Date('2027-01-15T12:00:00Z')
const at = (days: number) => new Date(+now + days * 86_400_000).toISOString()
const short = {
  company_id: 'tenant', owner_ediel_id: 'recipient', environment: 'production',
  valid_from: at(-728), valid_to: at(2), status: 'valid',
}
const ports = (tenant: RecipientCertificateRow[], shared: RecipientCertificateRow[]) => ({
  listRecipientCertificates: vi.fn(async () => tenant),
  listSharedRecipientCertificates: vi.fn(async () => shared),
  onlyRevoked: vi.fn(async () => false),
  findGridOwnerId: vi.fn(async () => 'owner'),
  refreshGridOwner: vi.fn(async () => undefined),
})

it('reports a shared two-year certificate with two days left without triggering a search', async () => {
  const io = ports([], [{ ...short, valid_from: undefined }])
  const result = await refreshExpiringRecipientCertificates({ ports: io, now })
  expect(result).toMatchObject({
    due: 0, refreshed: 0, skipped: 0, errors: [],
    renewalWatch: {
      leadDays: 30,
      tenant: { expiringRecipients: 0, earliestExpiry: null },
      shared: { expiringRecipients: 1, earliestExpiry: at(2) },
    },
  })
  expect(io.listSharedRecipientCertificates).toHaveBeenCalledOnce()
  expect(io.onlyRevoked).toHaveBeenCalledOnce()
  expect(io.findGridOwnerId).not.toHaveBeenCalled()
  expect(io.refreshGridOwner).not.toHaveBeenCalled()
})

it('counts each company, receiver and environment once per scope before CRL deduplication and the search limit', async () => {
  const io = ports([short, { ...short, owner_ediel_id: 'second' }], [
    short, short, { ...short, valid_to: at(1) }, { ...short, company_id: 'other' },
    { ...short, environment: 'test' }, { ...short, owner_ediel_id: 'second' },
  ])
  const result = await refreshExpiringRecipientCertificates({ ports: io, now, limit: 1 })
  expect(result).toMatchObject({ due: 1, refreshed: 1, renewalWatch: {
    tenant: { expiringRecipients: 2, earliestExpiry: at(2) },
    shared: { expiringRecipients: 4, earliestExpiry: at(1) },
  } })
  expect(io.onlyRevoked).toHaveBeenCalledTimes(4)
  expect(io.findGridOwnerId).toHaveBeenCalledOnce()
  expect(io.refreshGridOwner).toHaveBeenCalledOnce()
  expect(JSON.stringify(result.renewalWatch)).not.toContain('second')
})

it.each(['valid', 'not_yet_valid'])('a future replacement marked %s cannot hide the earlier expiry', async status => {
  const later = { ...short, status, valid_from: at(4), valid_to: at(734) }
  const io = ports([later, short], [short, later])
  const result = await refreshExpiringRecipientCertificates({ ports: io, now })
  expect(result.renewalWatch).toMatchObject({
    tenant: { expiringRecipients: 1, earliestExpiry: at(2) },
    shared: { expiringRecipients: 1, earliestExpiry: at(2) },
  })
  expect(io.onlyRevoked).toHaveBeenCalledOnce()
  expect(io.findGridOwnerId).not.toHaveBeenCalled()
  expect(io.refreshGridOwner).not.toHaveBeenCalled()
})

it('uses the configured boundary and excludes ended, disabled, revoked and future rows from early warnings', async () => {
  const io = ports([], [short, { ...short, valid_to: at(1) },
    { ...short, owner_ediel_id: 'ended', valid_to: at(0) },
    { ...short, owner_ediel_id: 'later', valid_to: at(1.001) },
    { ...short, owner_ediel_id: 'unknown', valid_to: 'broken' },
    { ...short, owner_ediel_id: 'future', valid_from: at(0.1), valid_to: at(0.5) },
    ...['revoked', 'invalid', 'inactive', 'not_yet_valid', 'suspended', 'expired', 'validation_failed'].map(status => (
      { ...short, owner_ediel_id: status, status, valid_to: at(0.5) }
    )),
  ])
  const result = await refreshExpiringRecipientCertificates({ ports: io, now, windowDays: 1 })
  expect(result.renewalWatch).toMatchObject({ leadDays: 1, shared: { expiringRecipients: 1, earliestExpiry: at(1) } })
  expect(io.findGridOwnerId).not.toHaveBeenCalled()
})

it('distinguishes an unobserved shared inventory from a checked inventory with zero expiries', async () => {
  const io = { ...ports([], []), listSharedRecipientCertificates: undefined }
  const result = await refreshExpiringRecipientCertificates({ ports: io, now })
  expect(result.renewalWatch.shared).toBeNull()
})

const route = { actor_id: 'actor', grid_owner_id: 'owner', company_id: 'tenant', ediel_id: 'recipient', environment: 'production' }
const completed = {
  ok: true, found: 1, valid: 1, updated: 1, inserted: 0, expired: 0,
  errors: [], routes: [route], metadata: { stage: 'completed' },
}
async function runProductionAdapter(answer: unknown) {
  refresh.mockReset().mockResolvedValue(answer)
  const io = { ...ports([short], []), refreshGridOwner: supabaseProactiveRefreshPorts().refreshGridOwner }
  const result = await refreshExpiringRecipientCertificates({ ports: io, now })
  expect(refresh).toHaveBeenCalledExactlyOnceWith({ gridOwnerId: 'owner', triggeredBy: 'scheduled_30_day' })
  return result
}

it('counts only a confirmed inventory update for this receiver and scope', async () => {
  expect(await runProductionAdapter(completed)).toMatchObject({
    due: 1, refreshed: 1, inventoryConfirmed: 1, skipped: 0, errors: [],
  })
  const legacy = await refreshExpiringRecipientCertificates({ ports: ports([short], []), now })
  expect(legacy).toMatchObject({ refreshed: 1, inventoryConfirmed: 0 })
})

it('counts a missing lookup address as skipped, with no successful refresh', async () => {
  const result = await runProductionAdapter({ ok: false, skipped: true, reason: 'missing_lookup_address' })
  expect(result).toMatchObject({ due: 1, refreshed: 0, inventoryConfirmed: 0, skipped: 1 })
})

it.each([
  [{ ok: false }, 'refresh_failed'],
  [{ errors: [{ message: 'do not expose' }] }, 'refresh_failed'],
  [{ found: 0, valid: 0, metadata: { stage: 'not_found' } }, 'refresh_not_found'],
  [{ valid: 0, expired: 1 }, 'refresh_no_valid_certificate'],
  [{ metadata: { stage: 'completed', lookupOnly: true } }, 'refresh_inventory_unconfirmed'],
  [{ updated: 0 }, 'refresh_inventory_unconfirmed'],
  [{ routes: [] }, 'refresh_inventory_unconfirmed'],
  [{ routes: [{ ...route, company_id: 'other' }] }, 'refresh_inventory_unconfirmed'],
  [{ routes: [{ ...route, ediel_id: 'other' }] }, 'refresh_inventory_unconfirmed'],
  [{ routes: [{ ...route, grid_owner_id: 'other' }] }, 'refresh_inventory_unconfirmed'],
  [{ routes: [route, { ...route, environment: 'test' }] }, 'refresh_inventory_unconfirmed'],
] as const)('does not count an unconfirmed response %j', async (changes, error) => {
  const result = await runProductionAdapter({ ...completed, ...changes })
  expect(result).toMatchObject({ due: 1, refreshed: 0, inventoryConfirmed: 0, skipped: 0 })
  expect(result.errors).toEqual([{ edielId: 'recipient', error }])
})

it('fails closed on a missing production result even though void legacy ports are supported', async () => {
  const result = await runProductionAdapter(undefined)
  expect(result).toMatchObject({ refreshed: 0, inventoryConfirmed: 0, errors: [{ error: 'refresh_failed' }] })
})
