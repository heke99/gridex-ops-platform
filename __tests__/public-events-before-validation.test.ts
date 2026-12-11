// AUD-API-2026-12-02 F6: GET /api/v1/events documents `before` as an RFC 3339 date-time and
// 400 invalid_cursor. The route accepted anything JavaScript's Date parser accepts ("1",
// "Dec 1 2026", "2026-02-30" → 2 March) and sent the raw text to PostgreSQL, which either
// rejected it (500 events_read_failed) or read another instant than JavaScript validated.
// A calendar date (UTC midnight in both) stays accepted for compatibility.
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ reads: [] as Array<Record<string, unknown>> }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/integrations/apiAuth', () => ({
  currentIntegrationApiResponseContext: () => null,
  logIntegrationApiRequest: vi.fn(async () => undefined),
  requireIntegrationApiAccess: async () => ({
    ok: true, client: { id: 'client_synthetic', company_id: 'company_synthetic', scopes: ['events.read'], metadata: {} },
    context: { companyId: 'company_synthetic' },
  }),
}))
vi.mock('@/lib/integrations/tenantContext', () => ({ loadExternalTenantReference: async () => 'synthetic-organization' }))
vi.mock('@/lib/events/domainEvents', () => ({
  listDomainEventsForCompany: async (input: Record<string, unknown>) => {
    io.reads.push(input)
    // Stand-in for PostgreSQL rejecting a value that is not a timestamptz literal.
    if (typeof input.cursorOccurredBefore === 'string' && !/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(input.cursorOccurredBefore)) {
      throw { code: '22007', message: `invalid input syntax for type timestamp with time zone: "${input.cursorOccurredBefore}"` }
    }
    return []
  },
}))

import { GET } from '@/app/api/v1/events/route'

const read = (before: string) => GET(new NextRequest(`https://api.example.invalid/api/v1/events?before=${encodeURIComponent(before)}`))

beforeEach(() => { io.reads = []; vi.spyOn(console, 'error').mockImplementation(() => undefined) })

describe('GET /api/v1/events before parameter', () => {
  it.each(['1', 'Dec 1 2026', '2026-02-30', '2026-02-30T10:00:00Z', '2026-12-01 10:00', '2026-12-01T10:00:00'])(
    'rejects %j with 400 invalid_cursor before any read', async (before) => {
      const response = await read(before)
      expect(response.status).toBe(400)
      expect((await response.json()).error).toMatchObject({ code: 'invalid_cursor', field: 'before', retryable: false })
      expect(io.reads).toEqual([])
    })

  it.each(['2026-12-01T10:00:00Z', '2026-12-01T10:00:00.123456+01:00', '2026-12-01'])('reads with a valid date-time %j unchanged', async (before) => {
    const response = await read(before)
    expect(response.status).toBe(200)
    expect(io.reads).toHaveLength(1)
    expect(io.reads[0].cursorOccurredBefore).toBe(before)
  })
})
