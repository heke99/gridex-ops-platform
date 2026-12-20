import { expect, it, vi } from 'vitest'
import { queueBeneficiaryExport, readBeneficiaryExport, runBeneficiaryExports } from '@/lib/ediel/services/beneficiaryExport'
import { projectEdielSeriesToBeneficiary } from '@/lib/ediel/services/projection'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))
const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const actor = { beneficiaryCompanyId: id(1), actorUserId: id(2) }
const job = { ...actor, jobId: id(3) }
const request = { ...actor, grantId: id(4), expectedGrantVersion: 2, seriesId: id(5), fields: ['quantity'] as const,
  purpose: 'billing', startInclusive: '2027-01-01T00:00:00Z', endExclusive: '2027-02-01T00:00:00Z' }
const page = {
  grantId: id(4), grantVersion: 2, seriesId: id(5), rows: [{ quantity: '1.000' }],
  next: { readingAt: request.startInclusive, valueId: id(6) }, consumerReceiptId: id(7),
  provenance: { version: 1, sourceMessageId: id(8), sourceRawHash: 'a'.repeat(64), sourceFamily: 'UTILTS', sourceCode: 'E66',
    sourceEnvironment: 'test', sourceRole: 'DDQ', sourceApplicationReference: '23-DDQ-E66-T', sourceSenderEdielId: '54321',
    receiverActorId: id(9), receiverRole: 'energy_service_company', contractVersion: 1, contractHash: 'b'.repeat(64),
    purpose: 'billing', fields: ['quantity'], qualityOrigin: null },
}
const reply = (data: unknown) => rpc.mockResolvedValueOnce({ data, error: null })

it('returns only public E66 properties after a scoped queue, lease, execution and read', async () => {
  rpc.mockClear()
  reply({ jobId: job.jobId, status: 'queued' })
  reply([{ jobId: job.jobId, leaseToken: id(10) }])
  reply({ jobId: job.jobId, status: 'completed' })
  reply({ ...job, status: 'completed', page: { ...page, raw: 'private', next: { ...page.next, raw: 'private' },
    provenance: { ...page.provenance, raw: 'private' } } })
  await queueBeneficiaryExport(request, id(11))
  expect(await runBeneficiaryExports(actor)).toEqual({ claimed: 1, completed: 1, blocked: 0 })
  expect((await readBeneficiaryExport(job)).page).toEqual(page)
  expect(rpc.mock.calls).toHaveLength(4)
  for (const [, args] of rpc.mock.calls) expect(args).toMatchObject({ p_actor_user_id: id(2), p_beneficiary_company_id: id(1) })
  reply({ ...job, status: 'blocked', page })
  expect((await readBeneficiaryExport(job)).page).toBeNull()
  reply({ ...job, status: 'completed', page })
  await expect(readBeneficiaryExport({ ...job, beneficiaryCompanyId: id(12) })).rejects.toThrow('ediel_export_scope_mismatch')
})

it.each([
  { rows: [{ quantity: { raw: 'private' } }] },
  { next: { ...page.next, readingAt: ['private'] } },
  { provenance: { ...page.provenance, sourceRawHash: ['a'.repeat(64)] } },
  { provenance: { ...page.provenance, fields: ['raw'] }, rows: [{ raw: 'private' }] },
  { provenance: { ...page.provenance, fields: ['quality'] }, rows: [{ quality: '56' }] },
  { grantVersion: 0 },
])('holds malformed E66 page %# on both read paths', async patch => {
  const malformed = { ...page, ...patch }
  reply({ ...job, status: 'completed', page: malformed })
  await expect(readBeneficiaryExport(job)).rejects.toThrow('ediel_beneficiary_provenance_invalid')
  reply(malformed)
  await expect(projectEdielSeriesToBeneficiary(request)).rejects.toThrow('ediel_beneficiary_provenance_invalid')
})

it('never reuses a completed page if a later read fails authorization', async () => {
  reply({ ...job, status: 'completed', page })
  expect((await readBeneficiaryExport(job)).page).toEqual(page)
  const denied = new Error('synthetic grant revoked')
  rpc.mockResolvedValueOnce({ data: { ...job, status: 'completed', page }, error: denied })
  await expect(readBeneficiaryExport(job)).rejects.toBe(denied)
})

const period = { ...request, fields: ['reading_at'] as const,
  startInclusive: '2027-01-01T00:00:00.000001Z', endExclusive: '2027-01-01T00:00:01.000001Z' }
function timed(times: (string | null)[], next: typeof page.next | null = null) {
  return { ...page, rows: times.map(reading_at => ({ reading_at })), next,
    provenance: { ...page.provenance, fields: period.fields } }
}

it.each([
  [request.startInclusive], [period.endExclusive], [null], ['2027-02-29T00:00:00Z'],
  ['2027-01-01T00:00:00.1Z', period.endExclusive],
  ['2027-01-01T00:00:00.1Z', period.startInclusive],
])('holds the whole direct page for an invalid, out-of-range or unordered reading %#', async (...times) => {
  reply(timed(times))
  await expect(projectEdielSeriesToBeneficiary(period)).rejects.toThrow('ediel_beneficiary_provenance_invalid')
})

it('preserves microseconds, equivalent offsets and readings at the same instant', async () => {
  const valid = timed([period.startInclusive, '2027-01-01T01:00:00.000001+01:00', '2027-01-01T00:00:01Z'],
    { readingAt: '2027-01-01T01:00:01+01:00', valueId: id(12) })
  reply(valid)
  await expect(projectEdielSeriesToBeneficiary(period)).resolves.toEqual(valid)
})

it.each([request.startInclusive, period.endExclusive])('checks cursor range even without a reading_at column %s', async readingAt => {
  reply({ ...page, next: { readingAt, valueId: id(12) } })
  await expect(projectEdielSeriesToBeneficiary({ ...period, fields: request.fields })).rejects.toThrow('ediel_beneficiary_provenance_invalid')
})

it.each([id(9), id(10)])('requires a forward cursor at identical instants %s', async valueId => {
  const after = { readingAt: period.startInclusive, valueId: id(10) }
  reply(timed([period.startInclusive], { ...after, valueId }))
  await expect(projectEdielSeriesToBeneficiary({ ...period, after })).rejects.toThrow('ediel_beneficiary_provenance_invalid')
})

it('rejects a row before the supplied cursor even when the last row moves forward', async () => {
  const after = { readingAt: '2027-01-01T00:00:00.5Z', valueId: id(10) }
  reply(timed([period.startInclusive, '2027-01-01T00:00:01Z'], { readingAt: '2027-01-01T00:00:01Z', valueId: id(11) }))
  await expect(projectEdielSeriesToBeneficiary({ ...period, after })).rejects.toThrow('ediel_beneficiary_provenance_invalid')
})

it('binds a supplied next cursor to the last visible reading on direct and export reads', async () => {
  const mismatch = timed([period.startInclusive], { readingAt: '2027-01-01T00:00:01Z', valueId: id(11) })
  reply({ ...job, status: 'completed', page: mismatch })
  await expect(readBeneficiaryExport(job)).rejects.toThrow('ediel_beneficiary_provenance_invalid')
  reply(mismatch)
  await expect(projectEdielSeriesToBeneficiary(period)).rejects.toThrow('ediel_beneficiary_provenance_invalid')
})

it('accepts a later UUID at the same instant, including a different offset', async () => {
  const after = { readingAt: period.startInclusive, valueId: id(10) }
  const valid = timed([period.startInclusive], { readingAt: '2027-01-01T01:00:00.000001+01:00', valueId: id(11) })
  reply(valid)
  await expect(projectEdielSeriesToBeneficiary({ ...period, after })).resolves.toEqual(valid)
})

it('rejects a cursor for an empty page but accepts an empty result without a cursor', async () => {
  reply(timed([], page.next))
  await expect(projectEdielSeriesToBeneficiary(period)).rejects.toThrow('ediel_beneficiary_provenance_invalid')
  reply(timed([]))
  await expect(projectEdielSeriesToBeneficiary(period)).resolves.toEqual(timed([]))
})

it.each([
  ['DDQ', '23-DDQ-E66-S'], ['DDQ', '23-DDQ-E66-T'],
  ['DGI', '23-DGI-E66-S'], ['DGI', '23-DGI-E66-T'],
])('preserves verified %s E66 source %s on direct and export reads', async (sourceRole, sourceApplicationReference) => {
  const valid = { ...page, provenance: { ...page.provenance, sourceRole, sourceApplicationReference } }
  reply(valid)
  expect(await projectEdielSeriesToBeneficiary(request)).toEqual(valid)
  reply({ ...job, status: 'completed', page: valid })
  expect((await readBeneficiaryExport(job)).page).toEqual(valid)
})

it.each([
  ['DDQ', '23-DDQ-E31-T'], ['DDQ', '23-DDQ-S02-S'], ['DGI', '23-DGI-PRODAT'],
  ['DDQ', '23-DGI-E66-S'], ['DGI', '23-DDQ-E66-T'], ['DGI', '30-DGI-UTILTS'],
  ['DDQ', '23-DDQ-E66-T-extra'], ['DGI', '23-DGI-E66-T '],
])('rejects inconsistent %s E66 reference %s on direct and export reads', async (sourceRole, sourceApplicationReference) => {
  const invalid = { ...page, provenance: { ...page.provenance, sourceRole, sourceApplicationReference } }
  reply(invalid)
  await expect(projectEdielSeriesToBeneficiary(request)).rejects.toThrow('ediel_beneficiary_provenance_invalid')
  reply({ ...job, status: 'completed', page: invalid })
  await expect(readBeneficiaryExport(job)).rejects.toThrow('ediel_beneficiary_provenance_invalid')
})
