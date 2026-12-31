import { createHash } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { reviewArchivedElectricitySource } from '@/lib/actor-registry/reviewArchivedElectricitySource'
import type { RegistryReviewPlan } from '@/lib/actor-registry/registryFileReview'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))

const actor = '00000000-0000-4000-8000-000000000001'
const oldId = '00000000-0000-4000-8000-000000000002'
const newId = '00000000-0000-4000-8000-000000000003'
const generatedAt = '2026-12-28T08:00:00.123456+00:00'
const xml = Buffer.from(`<CompanyListMessage><Header GeneratedAt="${generatedAt}"/>
  <Market Code="EL" CountryCode="SE"><Company><Name>Fiktivt elnät</Name>
    <Key Type="EdielId">70101</Key><Role>Netowner</Role>
  </Company></Market></CompanyListMessage>`)
const digest = createHash('sha256').update(xml).digest('hex')
const receipt = {
  previewId:oldId, sourceSha256:digest, generatedAt, receivedAt:'2026-12-29T11:00:00Z',
  snapshotSha256:'c'.repeat(64), planSha256:'d'.repeat(64),
}
const legacy: RegistryReviewPlan = {
  version:1, electricity:1, gas:0, unknownMarket:0, owners:[], flags:[],
  rows:[{ id:'70101', change:'same', before:[], after:[], changed:[], holds:[], owner:true }],
}
const snapshot = { snapshotHash:'a'.repeat(64), actors:[], unidentified:[], gridOwners:[] }
const archive = 'ediel_archive_registry_preview_v1'
const original = 'ediel_registry_review_source_v1'
const decision = 'ediel_registry_file_decision_v1'
const ok = (data:unknown) => ({ data, error:null })
const denied = { data:null, error:{ message:'private' } }

function database() {
  const prior = { ...receipt, reviewPlan:legacy }
  const next = {
    ...receipt, previewId:newId, snapshotSha256:snapshot.snapshotHash,
    receivedAt:'2026-12-29T12:00:00Z', planSha256:'b'.repeat(64), reviewPlan:legacy,
  }
  const source = { sourceBase64:xml.toString('base64').replace(/.{76}/g,'$&\n'), sourceSha256:digest }
  const state = { prior, next, source, approved:false, revokedAt:'', drift:false, hidePlan:false, approveWhileSaving:false }
  rpc.mockImplementation(async (name:string, args:Record<string,unknown>) => {
    if (args.p_actor_user_id !== actor || name === state.revokedAt) return denied
    switch (name) {
      case 'ediel_read_registry_preview_v1':
        if (args.p_preview_id === oldId) return ok(prior)
        if (args.p_preview_id === newId) return ok(next)
        return denied
      case 'ediel_registry_review_snapshot_v1':
        return ok(state.drift ? { ...snapshot,snapshotHash:'f'.repeat(64) } : snapshot)
      case decision:
        expect(args.p_preview_id).toBe(oldId)
        return ok(state.approved ? {
          ...receipt, decisionId:'00000000-0000-4000-8000-000000000004',
          approvedAt:'2026-12-29T11:05:00Z', status:'file_approved', published:false,
        } : null)
      case original:
        return args.p_preview_id === oldId || args.p_preview_id === newId ? ok(source) : denied
      case archive:
        expect(args.p_source_base64).toBe(xml.toString('base64'))
        expect(args.p_source_sha256).toBe(digest)
        expect(args.p_snapshot_sha256).toBe(snapshot.snapshotHash)
        if (state.approveWhileSaving) state.approved = true
        if (!state.hidePlan) next.reviewPlan = args.p_review_plan as RegistryReviewPlan
        return ok(next)
      default: throw Error('unexpected_rpc')
    }
  })
  return state
}

beforeEach(() => {
  vi.useFakeTimers({ toFake:['Date'] })
  vi.setSystemTime(new Date('2026-12-30T00:00:00Z'))
  rpc.mockReset()
})
afterEach(() => {
  vi.useRealTimers()
  expect(rpc.mock.calls.every(([name]) => [
    'ediel_read_registry_preview_v1', 'ediel_registry_review_snapshot_v1', decision, original, archive,
  ].includes(name))).toBe(true)
})
const upgrade = () => reviewArchivedElectricitySource(actor,oldId)
const archived = () => rpc.mock.calls.filter(([name]) => name === archive)

it('rebuilds the legacy comparison from the exact folded original and current snapshot, returning only its private id', async () => {
  const { prior, next } = database()
  expect(await upgrade()).toBe(newId)
  expect(next.reviewPlan.publication?.entries).toMatchObject([{ edielId:'70101', role:'grid_owner' }])
  expect(next.reviewPlan.rows[0].change).toBe('new')
  expect(prior.reviewPlan).toEqual(legacy)
  expect(await reviewArchivedElectricitySource(actor,newId)).toBe(newId)
  expect(archived()).toHaveLength(1)
})

it('requires a separate decision path for an approved legacy comparison', async () => {
  database().approved = true
  await expect(upgrade()).rejects.toThrow('registry_legacy_file_decision_requires_review')
  expect(archived()).toHaveLength(0)
})

it('cannot read another superadmin’s private archive', async () => {
  database()
  await expect(reviewArchivedElectricitySource(newId,oldId)).rejects.toThrow('registry_review_read_failed')
  expect(archived()).toHaveLength(0)
})

it.each([decision, original, 'ediel_registry_review_snapshot_v1',archive])('stops when rights are revoked at %s', async name => {
  database().revokedAt = name
  await expect(upgrade()).rejects.toThrow(/registry_/)
  expect(rpc.mock.calls.at(-1)?.[0]).toBe(name)
})

it.each(['damaged bytes','wrong digest','noncanonical base64','withdrawn source','future receipt'])('rejects %s before re-archiving', async kind => {
  const { source, prior } = database()
  if (kind === 'damaged bytes') source.sourceBase64 = Buffer.from('different').toString('base64')
  if (kind === 'wrong digest') source.sourceSha256 = 'a'.repeat(64)
  if (kind === 'noncanonical base64') source.sourceBase64 += '%'
  if (kind === 'withdrawn source') prior.generatedAt = '2026-06-15T12:00:00Z'
  if (kind === 'future receipt') prior.receivedAt = '2027-01-01T00:00:00Z'
  await expect(upgrade()).rejects.toThrow(/registry_review_/)
  expect(archived()).toHaveLength(0)
})

it.each(['different header date','no publication','changed snapshot'])('does not return a replacement with %s', async kind => {
  const state = database()
  if (kind === 'different header date') state.next.generatedAt = '2026-12-28T08:00:00.123457+00:00'
  if (kind === 'no publication') state.hidePlan = true
  if (kind === 'changed snapshot') state.next.snapshotSha256 = 'e'.repeat(64)
  await expect(upgrade()).rejects.toThrow(/registry_/)
})

it('stops if an older decision is recorded while saving the new private preview', async () => {
  database().approveWhileSaving = true
  await expect(upgrade()).rejects.toThrow('registry_legacy_file_decision_requires_review')
  expect(archived()).toHaveLength(1)
})

it('rejects a stale or damaged current comparison without silently creating another one', async () => {
  const state = database()
  expect(await upgrade()).toBe(newId)
  state.drift = true
  await expect(reviewArchivedElectricitySource(actor,newId)).rejects.toThrow('registry_review_snapshot_changed')
  state.drift = false
  state.source.sourceSha256 = 'f'.repeat(64)
  await expect(reviewArchivedElectricitySource(actor,newId)).rejects.toThrow('registry_review_source_changed')
  expect(archived()).toHaveLength(1)
})
