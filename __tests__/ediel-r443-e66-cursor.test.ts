// R44.3 E66. The server's cursor must survive paging without rounding SQL time.
import { expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET } from '@/app/api/ediel/beneficiary/series/[seriesId]/route'
import { createEdielProjectionCursor, parseEdielProjectionRequest } from '@/lib/ediel/services/projectionRequest'

const ports = vi.hoisted(() => ({ auth: vi.fn(), project: vi.fn() }))
vi.mock('@/lib/admin/apiGuards', () => ({ requireAdminApiAccess: ports.auth }))
vi.mock('@/lib/ediel/services/projection', () => ({ projectEdielSeriesToBeneficiary: ports.project }))

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const scope = { seriesId: id(1), companyId: id(2), actorUserId: id(3) }
const values = { grantId: id(4), grantVersion: '1', purpose: 'billing', fields: 'quantity',
  start: '2026-10-25T02:00:00+02:00', end: '2026-10-25T02:00:00+01:00' }
const input = parseEdielProjectionRequest({ ...scope, query: new URLSearchParams(values) })

it.each([
  ['2026-10-25T02:00:00.000001+02:00', '2026-10-25T00:00:00.000001Z'],
  ['2026-10-25T00:00:00.1234Z', '2026-10-25T00:00:00.123400Z'],
  ['2026-10-25T00:59:59.999999Z', '2026-10-25T00:59:59.999999Z'],
  ['2026-10-25T00:00:00Z', '2026-10-25T00:00:00.000Z'],
])('returns the exact position on the following request for %s', async (readingAt, expected) => {
  ports.project.mockReset()
  ports.auth.mockResolvedValue({ guard: { companyId: scope.companyId, userId: scope.actorUserId } })
  const page = { grantId: values.grantId, grantVersion: 1, seriesId: scope.seriesId, rows: [{ quantity: '0' }] }
  ports.project.mockResolvedValueOnce({ ...page, next: { readingAt, valueId: id(5) } })
    .mockResolvedValueOnce({ ...page, next: null })
  const query = new URLSearchParams(values)
  const read = () => GET(new NextRequest('https://example.invalid/series?' + query),
    { params: Promise.resolve({ seriesId: scope.seriesId }) })
  const first = await read()
  expect(first.status).toBe(200)
  query.set('cursor', (await first.json()).next)
  expect((await read()).status).toBe(200)
  expect(ports.project).toHaveBeenLastCalledWith({ ...input, after: { readingAt: expected, valueId: id(5) } })
  ports.auth.mockResolvedValue({ guard: { companyId: id(8), userId: scope.actorUserId } })
  expect((await read()).status).toBe(400)
  ports.auth.mockResolvedValue({ guard: { companyId: scope.companyId, userId: scope.actorUserId } })
  query.set('grantVersion', '2')
  expect((await read()).status).toBe(400)
  expect(ports.project).toHaveBeenCalledTimes(2)
})

it.each(['2026-10-25T00:00:00.0000001Z', '2026-10-24T23:59:59.999999Z', '2026-10-25T01:00:00.000001Z',
  '2026-10-25T01:00:00.000000Z', '2026-10-25T01:00:00Z'])('rejects invalid cursor position %s on both paths', readingAt => {
  expect(() => createEdielProjectionCursor(input, { readingAt, valueId: id(5) })).toThrow()
  const token = createEdielProjectionCursor(input, { readingAt: input.startInclusive, valueId: id(5) })!
  const cursor = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(token, 'base64url').toString()), readingAt })).toString('base64url')
  expect(() => parseEdielProjectionRequest({ ...scope, query: new URLSearchParams({ ...values, cursor }) })).toThrow()
})

it.each(['501', '1000'])('rejects limit %s before the shared grant read or export', limit => {
  const query = new URLSearchParams({ ...values, limit })
  expect(() => parseEdielProjectionRequest({ ...scope, query })).toThrow()
  query.set('limit', '500')
  expect(parseEdielProjectionRequest({ ...scope, query }).limit).toBe(500)
})
