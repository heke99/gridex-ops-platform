import { NextRequest, NextResponse } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const ports = vi.hoisted(() => ({
  guard: vi.fn(),
  operationalCompany: vi.fn(),
  rpc: vi.fn(),
  listRequest: vi.fn(),
  sourceScopeRequest: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/apiGuards', () => ({
  requireAdminApiAccess: ports.guard,
  requireAdminOperationalCompany: ports.operationalCompany,
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabaseService: createClient('http://127.0.0.1:1', 'fixture-no-network', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (target, init) => {
      const url = new URL(String(target))
      expect(url.origin).toBe('http://127.0.0.1:1')
      if (init?.method === 'POST' && url.pathname.startsWith('/rest/v1/rpc/')) {
        return ports.rpc(url.pathname.split('/').at(-1), JSON.parse(String(init.body)))
      }
      if (init?.method === 'GET' && url.pathname === '/rest/v1/normalized_metering_values') {
        return ports.listRequest(url.searchParams)
      }
      if (init?.method === 'HEAD' && url.pathname === '/rest/v1/ediel_messages') {
        return ports.sourceScopeRequest(url.searchParams, new Headers(init.headers))
      }
      throw Error('Unexpected write or transport')
    } },
  }) }
})

import { GET } from '@/app/api/internal/invoices/[id]/corrections/preparation/route'

function id(index: number) {
  return '626e0105-0000-4000-8000-' + String(index).padStart(12, '0')
}

const companyId = id(1)
const actorUserId = id(12)
const origin = {
  invoiceId: id(51), invoiceNumber: 'SYNTHETIC-1', underlayId: id(31), fileId: id(61), environment: 'test',
  customerId: id(20), siteId: id(21), meteringPointId: id(22), contractId: id(23), supplyPeriodId: id(24),
  periodStart: '2026-10-25T00:00:00+02:00', periodEnd: '2026-10-25T05:00:00+01:00',
  reviewHash: '1'.repeat(64), calculationSha256: '2'.repeat(64), rowsSha256: '3'.repeat(64), artifactSha256: '4'.repeat(64),
}
const { fileId: fileIdFixture, artifactSha256: artifactShaFixture, rowsSha256: rowsShaFixture, ...groupOriginCommon } = origin
const groupedOrigin = {
  ...groupOriginCommon, kind: 'grouped_member' as const, documentSha256: '8'.repeat(64),
  sourceBasisSha256: '9'.repeat(64), sourceReference: 'invoice_source_' + 'g'.repeat(32),
}
const originName = 'gridex_read_invoice_correction_origin_v1'
const sourceName = 'gridex_read_billing_source_values_compact_v1'
const locator = (index: number) => ({ id: id(index), source_message_id: id(index + 100) })
const full = [
  ['2026-10-25T00:00:00+02:00', '2026-10-25T02:30:00+02:00'],
  ['2026-10-25T02:30:00+02:00', '2026-10-25T02:30:00+01:00'],
  ['2026-10-25T02:30:00+01:00', '2026-10-25T05:00:00+01:00'],
].map(([period_start, period_end], index) => ({
  ...locator(40 + index),
  company_id: companyId, customer_id: origin.customerId, metering_point_id: origin.meteringPointId,
  site_id: origin.siteId, customer_site_id: origin.siteId, supply_period_id: origin.supplyPeriodId,
  period_start, period_end, revision_status: 'current', billing_gate_status: 'eligible', billing_status: 'billable',
  direction: 'consumption', unit: 'kWh', quantity_kwh: '10.251',
  billing_source_basis: {
    version: 1, qualified: true, normalizedValueId: id(40 + index), sourceMessageId: id(140 + index),
    quantityKwh: '10.251', quantityType: '136', quality: null, qualityEstablished: true,
    contractHash: '5'.repeat(64), sourcePayloadHash: '6'.repeat(64), observationOrdinal: index,
  },
}))

let meterRows: typeof full
let effectiveLocators: { id: string; source_message_id: string }[]
let observedOrigin: typeof origin | typeof groupedOrigin

function readRequest(invoiceId = origin.invoiceId, underlayId = origin.underlayId, extra = '') {
  const request = new NextRequest(`http://localhost/invoices/${invoiceId}/corrections/preparation?original_underlay_id=${underlayId}${extra}`)
  return GET(request, { params: Promise.resolve({ id: invoiceId }) })
}

beforeEach(() => {
  vi.clearAllMocks()
  meterRows = structuredClone(full)
  effectiveLocators = meterRows.map(({ id, source_message_id }) => ({ id, source_message_id }))
  observedOrigin = { ...origin }
  ports.guard.mockResolvedValue({ guard: { userId: actorUserId } })
  ports.operationalCompany.mockResolvedValue(companyId)
  ports.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (name === originName) {
      expect(args).toEqual({
        p_company_id: companyId, p_invoice_id: origin.invoiceId,
        p_actor_user_id: actorUserId, p_original_underlay_id: origin.underlayId,
      })
      return Response.json(observedOrigin)
    }
    if (name === sourceName) {
      expect(args.p_company_id).toBe(companyId)
      return Response.json(meterRows.filter(row => (args.p_value_ids as string[]).includes(row.id)))
    }
    throw Error('Unexpected RPC')
  })
  ports.sourceScopeRequest.mockImplementation(async (query: URLSearchParams, headers: Headers) => {
    expect(query.get('company_id')).toBe(`eq.${companyId}`)
    expect(query.get('environment')).toBe('eq.test')
    expect(query.get('direction')).toBe('eq.inbound')
    expect(headers.get('prefer')).toContain('count=exact')
    const ids = query.get('id')?.slice(4, -1).split(',') ?? []
    expect(ids).toEqual([...new Set(effectiveLocators.map(row => row.source_message_id))])
    return new Response(null, { headers: { 'content-range': `*/${ids.length}` } })
  })
  ports.listRequest.mockImplementation(async (query: URLSearchParams) => {
    for (const [field,value] of Object.entries({
      company_id: companyId, customer_id: origin.customerId, supply_period_id: origin.supplyPeriodId,
      metering_point_id: origin.meteringPointId, revision_status: 'current', billing_gate_status: 'eligible', billing_status: 'billable',
    })) expect(query.get(field)).toBe(`eq.${value}`)
    expect(query.get('period_start')).toBe(`lt.${observedOrigin.periodEnd}`)
    expect(query.get('period_end')).toBe(`gt.${observedOrigin.periodStart}`)
    expect(query.get('direction')).toBe('in.(consumption,net_consumption)')
    const after = query.getAll('id').find(item => item.startsWith('gt.'))?.slice(3) ?? ''
    // Model an installation returning fewer rows than the user's requested limit.
    return Response.json(effectiveLocators.filter(row => row.id > after).slice(0, 2))
  })
})

describe('read-only correction preparation for an issued individual archive', () => {
  it('returns one exact point-in-time evidence summary for the winter clock fold and replay', async () => {
    const first = await readRequest()
    const firstBody = await first.json()
    expect(first.status).toBe(200)
    expect(first.headers.get('cache-control')).toBe('no-store')
    expect(firstBody).toEqual({
      approval_required: true, status: 'awaiting_finance_review',
      original: {
        invoiceId: origin.invoiceId, invoiceNumber: origin.invoiceNumber, underlayId: origin.underlayId, fileId: fileIdFixture,
        environment: 'test', periodStart: origin.periodStart, periodEnd: origin.periodEnd, reviewHash: origin.reviewHash,
        calculationSha256: origin.calculationSha256, rowsSha256: rowsShaFixture, artifactSha256: artifactShaFixture,
      },
      finalMetering: { sourceCount: 3, sourceSha256: expect.stringMatching(/^[a-f0-9]{64}$/) },
    })
    expect(await (await readRequest()).json()).toEqual(firstBody)
    expect(ports.listRequest).toHaveBeenCalledTimes(12)
    expect(ports.guard).toHaveBeenCalledWith(['billing_underlay.export'])
  })

  it('returns only the grouped member document evidence, without inventing an archive file', async () => {
    observedOrigin = groupedOrigin
    const result = await readRequest()
    const body = await result.json()
    expect(result.status).toBe(200)
    expect(body).toMatchObject({
      approval_required: true, status: 'awaiting_finance_review',
      original: {
        kind: 'grouped_member', invoiceId: groupedOrigin.invoiceId, underlayId: groupedOrigin.underlayId,
        documentSha256: groupedOrigin.documentSha256, sourceReference: groupedOrigin.sourceReference,
        sourceBasisSha256: groupedOrigin.sourceBasisSha256,
      },
      finalMetering: { sourceCount: 3, sourceSha256: expect.stringMatching(/^[a-f0-9]{64}$/) },
    })
    expect(body.original).not.toHaveProperty('fileId')
    expect(body.original).not.toHaveProperty('artifactSha256')
    expect(body.original).not.toHaveProperty('rowsSha256')
  })

  it('holds a grouped member binding changed under the same stable document', async () => {
    observedOrigin = groupedOrigin
    const rpc = ports.rpc.getMockImplementation()!
    ports.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name === sourceName) observedOrigin = { ...groupedOrigin, sourceBasisSha256: 'a'.repeat(64) }
      return rpc(name,args)
    })
    expect((await readRequest()).status).toBe(409)
  })

  it('returns no financial review status for a source with an equal-duration gap and overlap', async () => {
    meterRows[0].period_end = meterRows[1].period_end
    meterRows[1].period_end = '2026-10-25T03:30:00+01:00'
    meterRows[2].period_start = '2026-10-25T04:30:00+01:00'
    const result = await readRequest()
    expect(result.status).toBe(200)
    expect(await result.json()).toMatchObject({ status: 'awaiting_metering_evidence', reason: 'incomplete_final_period' })
  })

  it.each([
    ['nonfinal quality', (row: typeof full[number]) => { row.billing_source_basis.qualityEstablished = false }],
    ['foreign supply', (row: typeof full[number]) => { row.supply_period_id = id(98) }],
    ['foreign site alias', (row: typeof full[number]) => { row.site_id = id(98) }],
    ['superseded value', (row: typeof full[number]) => { row.revision_status = 'superseded' }],
  ])('holds %s', async (_case, change) => {
    change(meterRows[1])
    const result = await readRequest()
    const body = await result.json()
    expect(result.status).toBe(200)
    expect(body).toMatchObject({ status: 'awaiting_metering_evidence', reason: 'unqualified_final_values' })
    expect(body).not.toHaveProperty('finalMetering')
  })

  it.each([
    ['left', 0, 'period_start', '2026-10-24T23:59:59.999999+02:00'],
    ['right', 2, 'period_end', '2026-10-25T05:00:00.000001+01:00'],
  ] as const)('holds a one-microsecond %s interval overhang', async (_side, index, field, value) => {
    meterRows[index][field] = value
    const response = await readRequest()
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ status: 'awaiting_metering_evidence', reason: 'incomplete_final_period' })
  })

  it('rejects sources from another environment before qualifying the cohort', async () => {
    ports.sourceScopeRequest.mockResolvedValueOnce(new Response(null, { headers: { 'content-range': '*/2' } }))
    const response = await readRequest()
    expect(await response.json()).toMatchObject({ status: 'awaiting_metering_evidence', reason: 'unqualified_final_values' })
    expect(ports.rpc).toHaveBeenCalledTimes(1)
  })

  it('reports missing data and never guesses a final basis for an empty cohort', async () => {
    effectiveLocators = []
    const result = await readRequest()
    expect(await result.json()).toMatchObject({ status: 'awaiting_metering_evidence', reason: 'missing_final_values' })
    expect(ports.rpc).toHaveBeenCalledTimes(1)
  })

  it('holds a changed identity at the same count during collection', async () => {
    const query = ports.listRequest.getMockImplementation()!
    let initialReads = 0
    ports.listRequest.mockImplementation(async (params: URLSearchParams) => {
      if (++initialReads === 4) effectiveLocators[2] = locator(43)
      return query(params)
    })
    expect((await readRequest()).status).toBe(409)
  })

  it('holds a changed measurement fact even with the same IDs and count', async () => {
    const rpc = ports.rpc.getMockImplementation()!
    let qualifications = 0
    ports.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name === sourceName && ++qualifications === 2) {
        meterRows[1].quantity_kwh = '99.999'
        meterRows[1].billing_source_basis.quantityKwh = '99.999'
      }
      return rpc(name,args)
    })
    expect((await readRequest()).status).toBe(409)
  })

  it('revalidates the issued original before returning complete evidence', async () => {
    const rpc = ports.rpc.getMockImplementation()!
    ports.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name === sourceName) observedOrigin = { ...origin, artifactSha256: '7'.repeat(64) }
      return rpc(name,args)
    })
    expect((await readRequest()).status).toBe(409)
  })

  it.each([
    [403, '42501', 'invoice_correction_permission_denied'],
    [404, 'P0002', 'invoice_correction_original_not_found'],
    [409, '23514', 'invoice_correction_origin_unqualified'],
    [409, '23514', 'invoice_group_file_source_invalid'],
    [410, '23514', 'finance_copy_retention_tombstoned'],
  ])('maps qualified native rejection %s without listing meter values', async (status, code, message) => {
    ports.rpc.mockResolvedValueOnce(Response.json({ code, message }, { status: 400 }))
    const response = await readRequest()
    expect(response.status).toBe(status)
    expect(JSON.stringify(await response.json())).not.toContain(message)
    expect(ports.listRequest).not.toHaveBeenCalled()
  })

  it('rejects duplicate original IDs and preserves unauthorized responses without calls', async () => {
    expect((await readRequest(origin.invoiceId, origin.underlayId, `&original_underlay_id=${origin.underlayId}`)).status).toBe(400)
    ports.guard.mockResolvedValueOnce({ response: NextResponse.json({ error: 'Ej inloggad' }, { status: 401 }) })
    expect((await readRequest()).status).toBe(401)
    expect(ports.rpc).not.toHaveBeenCalled()
  })
})
