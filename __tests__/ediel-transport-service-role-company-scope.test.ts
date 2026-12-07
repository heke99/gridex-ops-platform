// ediel-defect: C2-TJANSTEROLL-BOLAGSFILTER
// Service-role reads in lib/ediel/transport/index.part-1.ts and index.part-2.ts:
// helpers without callers that looked up by mailbox address or ACK reference
// across every company are gone, and the S/MIME certificate status read before
// a production send is bound to the message company (or an explicitly shared
// platform certificate). The real functions run against a finite storage port.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EdielMessageRow, EdielRouteProfileRow } from '@/lib/ediel/types'

const io = vi.hoisted(() => ({
  certificates: [] as Array<Record<string, unknown>>,
  reads: [] as Array<{ table: string; filters: string[] }>,
}))

// Evaluates the PostgREST predicates the transport uses: eq, is.null and an
// or() list of eq/is.null terms and and() groups.
function term(row: Record<string, unknown>, expression: string): boolean {
  const group = /^and\((.*)\)$/.exec(expression)
  if (group) return splitTerms(group[1]).every((inner) => term(row, inner))
  const [column, operator, ...value] = expression.split('.')
  if (operator === 'eq') return String(row[column]) === value.join('.')
  if (operator === 'is' && value.join('.') === 'null') return row[column] === null
  throw new Error(`unsupported predicate ${expression}`)
}
function splitTerms(list: string): string[] {
  const terms: string[] = []
  let depth = 0
  let current = ''
  for (const char of list) {
    if (char === ',' && depth === 0) { terms.push(current); current = ''; continue }
    if (char === '(') depth += 1
    if (char === ')') depth -= 1
    current += char
  }
  return [...terms, current]
}

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from(table: string) {
      const predicates: Array<(row: Record<string, unknown>) => boolean> = []
      const filters: string[] = []
      io.reads.push({ table, filters })
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => {
          filters.push(`${column}.eq.${String(value)}`)
          predicates.push((row) => row[column] === value)
          return query
        },
        or: (list: string) => {
          filters.push(`or(${list})`)
          predicates.push((row) => splitTerms(list).some((inner) => term(row, inner)))
          return query
        },
        maybeSingle: async () => {
          if (table !== 'ediel_certificates') throw new Error(`UNDECLARED_TABLE:${table}`)
          const rows = io.certificates.filter((row) => predicates.every((predicate) => predicate(row)))
          return { data: rows[0] ?? null, error: rows.length > 1 ? new Error('ambiguous') : null }
        },
      }
      return query
    },
  },
}))
vi.mock('@/lib/ediel/config', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/ediel/config')>(),
  // The production policy itself is covered elsewhere; this test isolates the certificate read.
  evaluateProductionTransportSecurity: () => ({ ok: true, issues: [] }),
}))

import * as transportPartOne from '@/lib/ediel/transport/index.part-1'
import * as transportPartTwo from '@/lib/ediel/transport/index.part-2'

const companyA = '10000000-0000-4000-8000-00000000000a'
const companyB = '10000000-0000-4000-8000-00000000000b'
const certificateId = '40000000-0000-4000-8000-000000000001'
const usable = { valid_from: '2020-01-01T00:00:00Z', valid_to: '2099-01-01T00:00:00Z', status: 'active' }

function production(companyId: string | null): EdielMessageRow {
  return { id: '50000000-0000-4000-8000-000000000001', company_id: companyId, environment: 'production',
    direction: 'outbound', message_standard: 'edifact', message_family: 'UTILTS', message_code: 'E31',
    receiver_ediel_id: '22222', status: 'queued' } as EdielMessageRow
}
const routeProfile = { transport_security_mode: 'required_encrypted', encryption_mode: 'smime',
  receiver_certificate_id: certificateId } as unknown as EdielRouteProfileRow

function assertSecurity(companyId: string | null) {
  return transportPartOne.assertRouteTransportSecurity({ message: production(companyId), routeProfile,
    effectiveEncryptionMode: 'smime', effectiveCertificateId: certificateId })
}

beforeEach(() => {
  io.reads = []
  io.certificates = []
})

describe('assertRouteTransportSecurity certificate status read', () => {
  it('accepts the message company\'s own usable certificate', async () => {
    io.certificates = [{ id: certificateId, company_id: companyA, scope: 'company', ...usable }]
    await expect(assertSecurity(companyA)).resolves.toBeUndefined()
    expect(io.reads).toEqual([{ table: 'ediel_certificates', filters: [
      `id.eq.${certificateId}`, `or(company_id.eq.${companyA},and(company_id.is.null,scope.eq.platform_shared))`,
    ] }])
  })

  it('accepts an explicitly shared platform certificate', async () => {
    io.certificates = [{ id: certificateId, company_id: null, scope: 'platform_shared', ...usable }]
    await expect(assertSecurity(companyA)).resolves.toBeUndefined()
  })

  it.each([
    ['another company', { company_id: companyB, scope: 'company' }],
    ['a company-less row that is not platform shared', { company_id: null, scope: 'company' }],
  ])('refuses %s\'s certificate even when it is usable', async (_label, owner) => {
    io.certificates = [{ id: certificateId, ...owner, ...usable }]
    await expect(assertSecurity(companyA)).rejects.toThrow('S/MIME-certifikat saknas eller är inte användbart')
  })

  it.each([null, '', 'not-a-uuid'])('refuses a message without a valid company (%j) before the read', async (companyId) => {
    io.certificates = [{ id: certificateId, company_id: companyA, scope: 'company', ...usable }]
    await expect(assertSecurity(companyId)).rejects.toThrow('ediel_transport_company_required')
    expect(io.reads).toEqual([])
  })
})

describe('unscoped transport helpers without callers', () => {
  it('are no longer exported', () => {
    for (const name of ['findRelatedOutboundForInboundAck', 'resolveMailboxSecurityDefaults',
      'inferAckOutcomeFromPayload', 'inferAperakOutcomeFromPayload', 'inferContrlOutcomeFromPayload']) {
      expect(Object.keys(transportPartOne)).not.toContain(name)
    }
    expect(Object.keys(transportPartTwo)).not.toContain('buildInboundAckMessageInput')
    // The parser they shared stays available to its remaining consumers.
    expect(typeof transportPartOne.parseEdifactEnvelope).toBe('function')
  })
})
