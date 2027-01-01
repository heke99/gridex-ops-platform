import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type QueueRead = { count: number | null; error: { code: string; message: string } | null }
const { rpc, queues, queueFilters } = vi.hoisted(() => ({
  rpc: vi.fn(),
  queues: {} as Record<string, QueueRead>,
  queueFilters: {} as Record<string, unknown[][]>,
}))
// Två köer räknas direkt i tabellerna, utanför databasens samlade kontroll.
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc,
  from: (table: string) => {
    if (!queues[table]) throw new Error(`Oväntad tabell: ${table}`)
    const filters: unknown[][] = queueFilters[table] = []
    const query = {
      select: (columns: string, options: unknown) => { filters.push(['select', columns, options]); return query },
      eq: (column: string, value: unknown) => { filters.push(['eq', column, value]); return query },
      is: (column: string, value: unknown) => { filters.push(['is', column, value]); return query },
      lt: (column: string, value: unknown) => { filters.push(['lt', column, value]); return query },
      then: <T>(resolve: (result: QueueRead) => T) => Promise.resolve(queues[table]).then(resolve),
    }
    return query
  },
} }))

import { GET, POST } from '@/app/api/internal/system/health/route'

const sharedCheckKeys = [
  'queue:customer_operation_active_idempotency_duplicate',
  'queue:customer_operation_stale',
  'queue:email_delivery_uncertain',
  'queue:webhook_stale_processing',
  'queue:ediel_delivery_uncertain',
  'address_conflict:duplicate_open',
  'customer_site:unresolved_grid_context',
  'route:receiver_or_mailbox_missing',
  'route:required_receiver_subaddress_missing',
  'route:receiver_certificate_invalid_or_missing',
  'spot_current_day_missing',
  'spot_previous_day_missing',
  'spot_reference_window_incomplete',
  'spot_preview_stale',
  'spot_policy_fallback_conflict',
  'spot_cron_slower_than_freshness_policy',
]
const v3CheckKeys = [
  'masterdata:grid_area_ops_owner_mapping_missing',
  'masterdata:grid_owner_prodat_readiness_missing',
]
const v4CheckKeys = [
  ...v3CheckKeys,
  'route:candidate_receiver_or_mailbox_missing',
  'route:candidate_receiver_certificate_invalid_or_missing',
]
const v5CheckKeys = [
  'masterdata:grid_owner_prodat_action_required',
  'masterdata:grid_owner_prodat_out_of_scope_inventory',
  'masterdata:grid_area_ops_owner_mapping_review',
  'route:dynamic_receiver_candidate_templates',
  'route:dynamic_receiver_candidate_template_invalid',
  'route:static_candidate_receiver_or_mailbox_missing',
  'route:non_live_certificate_candidate_inventory',
  'route:static_candidate_receiver_certificate_invalid_or_missing',
]

function healthyRows(version: 'v3' | 'v4' | 'v5') {
  const versionKeys = version === 'v5' ? v5CheckKeys : version === 'v4' ? v4CheckKeys : v3CheckKeys
  return [...sharedCheckKeys, ...versionKeys].map(check_key => ({
    check_key,
    status: 'ok',
    issue_count: 0,
    details: {},
  }))
}

const healthyQueueRows = [
  { check_key: 'queue:inbound_manual_review_overdue', status: 'ok', issue_count: 0 },
  { check_key: 'queue:webhook_delivery_uncertain', status: 'ok', issue_count: 0 },
]

function request(method = 'GET') {
  return new NextRequest('https://ops.example.test/api/internal/system/health', {
    method,
    headers: { authorization: 'Bearer synthetic-health-credential' },
  })
}

function missingFunction(version: 'v3' | 'v4' | 'v5') {
  return {
    data: null,
    error: {
      code: 'PGRST202',
      message: `Could not find the function public.gridex_ops_health_checks_${version} without parameters in the schema cache`,
    },
  }
}

beforeEach(() => {
  vi.stubEnv('OPS_HEALTH_CRON_SECRET', 'synthetic-health-credential')
  vi.stubEnv('CRON_SECRET', undefined)
  rpc.mockReset()
  queues.inbound_processing_jobs = { count: 0, error: null }
  queues.webhook_deliveries = { count: 0, error: null }
})
afterEach(() => vi.unstubAllEnvs())

describe('OPS health HTTP contract', () => {
  it('PROD-238: en körning som faller lämnar ett kvitto med status failed', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      rpc.mockRejectedValue(new Error('databasen svarar inte'))
      const response = await GET(request())
      const receipts = log.mock.calls.map(([line]) => String(line)).filter(line => line.includes('ops_health_run')).map(line => JSON.parse(line))
      expect(receipts).toEqual([expect.objectContaining({ status: 'failed', http_status: response.status, code: 'ops_health_failed' })])
      expect(JSON.stringify(receipts)).not.toContain('databasen svarar inte')
    } finally { log.mockRestore() }
  })

  it('returns validated current RPC data for the authenticated cron GET', async () => {
    const rows = healthyRows('v5')
    rpc.mockResolvedValueOnce({ data: rows, error: null })
    const response = await GET(request())
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      ok: true, status: 'ok', schema_ready: true, check_version: 'v5', fallback: false,
      blocking_count: 0, warning_count: 0, checks: [...rows, ...healthyQueueRows],
    })
    expect(rpc).toHaveBeenCalledExactlyOnceWith('gridex_ops_health_checks_v5')
  })

  it.each([
    ['webhook_deliveries', 'queue:webhook_delivery_uncertain'],
    ['inbound_processing_jobs', 'queue:inbound_manual_review_overdue'],
  ])('räknar kön %s och visar aldrig ett läsfel som friskt', async (table, key) => {
    rpc.mockResolvedValue({ data: healthyRows('v5'), error: null })
    queues[table] = { count: 3, error: null }
    const waiting = await GET(request())
    expect(waiting.status).toBe(200)
    const waitingResult = await waiting.json()
    expect(waitingResult).toMatchObject({ ok: true, status: 'warning', blocking_count: 0, warning_count: 1 })
    expect(waitingResult.checks).toContainEqual({ check_key: key, status: 'warning', issue_count: 3 })
    expect(queueFilters[table]).toEqual(table === 'webhook_deliveries'
      ? [['select', 'id', { count: 'exact', head: true }], ['eq', 'status', 'delivery_uncertain']]
      : [['select', 'id', { count: 'exact', head: true }], ['eq', 'status', 'manual_review'],
          ['is', 'review_resolved_at', null], ['lt', 'review_sla_due_at', expect.any(String)]])

    for (const failed of [{ count: null, error: null }, { count: null, error: { code: '42P01', message: 'private-read-detail' } }]) {
      queues[table] = failed
      const response = await GET(request())
      expect(response.status).toBe(503)
      const result = await response.json()
      expect(result).toMatchObject({ ok: false, status: 'blocking', blocking_count: 1 })
      expect(result.checks).toContainEqual(expect.objectContaining({ check_key: key, status: 'blocking' }))
      expect(JSON.stringify(result)).not.toContain('private-read-detail')
    }
  })

  it.each([['warning', 200, true], ['blocking', 503, false]] as const)(
    'retains HTTP and count semantics for a valid current %s',
    async (status, expectedStatus, ok) => {
      const rows = healthyRows('v5')
      const key = status === 'warning' ? 'queue:customer_operation_stale' : 'queue:customer_operation_active_idempotency_duplicate'
      const row = rows.find(check => check.check_key === key)!
      Object.assign(row, { status, issue_count: 2 })
      rpc.mockResolvedValueOnce({ data: rows, error: null })
      const response = await POST(request('POST'))
      expect(response.status).toBe(expectedStatus)
      expect(await response.json()).toMatchObject({
        ok, status, schema_ready: true, check_version: 'v5', fallback: false,
        blocking_count: status === 'blocking' ? 1 : 0,
        warning_count: status === 'warning' ? 1 : 0,
      })
    },
  )

  it.each([
    ['missing payload', null],
    ['non-array payload', {}],
    ['empty checks', []],
    ['missing current check', healthyRows('v5').slice(0, -1)],
    ['missing shared check', healthyRows('v5').slice(1)],
    ['missing live receiver certificate check', healthyRows('v5').filter(row => row.check_key !== 'route:receiver_certificate_invalid_or_missing')],
    ['missing address conflict check', healthyRows('v5').filter(row => row.check_key !== 'address_conflict:duplicate_open')],
    ['missing unresolved site check', healthyRows('v5').filter(row => row.check_key !== 'customer_site:unresolved_grid_context')],
    ['bad status', [{ ...healthyRows('v5')[0], status: 'unrecognized-private-value' }, ...healthyRows('v5').slice(1)]],
    ['bad issue count', [{ ...healthyRows('v5')[0], issue_count: '0' }, ...healthyRows('v5').slice(1)]],
    ['bad row shape', [null, ...healthyRows('v5')]],
  ])('returns HTTP 503 for %s without downgrading to an older check', async (_name, data) => {
    rpc.mockResolvedValueOnce({ data, error: null })
    const response = await GET(request())
    expect(response.status).toBe(503)
    const result = await response.json()
    expect(result).toMatchObject({ ok: false, status: 'blocking', schema_ready: false, check_version: 'v5', fallback: false })
    expect(result.checks).toContainEqual(expect.objectContaining({ check_key: 'ops_health_invalid_result', status: 'blocking' }))
    expect(JSON.stringify(result)).not.toContain('unrecognized-private-value')
    expect(rpc).toHaveBeenCalledExactlyOnceWith('gridex_ops_health_checks_v5')
  })

  it('keeps native schema blockers visible when missing relations prevent complete coverage', async () => {
    const check = { check_key: 'schema:ediel_route_runtime_v', status: 'blocking', issue_count: 1 }
    rpc.mockResolvedValueOnce({ data: [check], error: null })
    const response = await GET(request())
    expect(response.status).toBe(503)
    expect((await response.json()).checks).toContainEqual(expect.objectContaining(check))
  })

  it('reports v4 diagnostics as degraded when the current function is absent', async () => {
    const data = healthyRows('v4')
    rpc.mockResolvedValueOnce(missingFunction('v5')).mockResolvedValueOnce({ data, error: null })
    const response = await GET(request())
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({
      ok: false, status: 'warning', schema_ready: true, check_version: 'v4', fallback: true, checks: [...data, ...healthyQueueRows],
    })
    expect(rpc.mock.calls).toEqual([['gridex_ops_health_checks_v5'], ['gridex_ops_health_checks_v4']])
  })

  it('reports v3 diagnostics after the exact missing functions in both data layers', async () => {
    rpc.mockResolvedValueOnce(missingFunction('v5'))
      .mockResolvedValueOnce({ data: null, error: { code: '42883', message: 'function public.gridex_ops_health_checks_v4() does not exist' } })
      .mockResolvedValueOnce({ data: healthyRows('v3'), error: null })
    const response = await GET(request())
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ schema_ready: true, check_version: 'v3', fallback: true })
    expect(rpc.mock.calls).toEqual([['gridex_ops_health_checks_v5'], ['gridex_ops_health_checks_v4'], ['gridex_ops_health_checks_v3']])
  })

  it.each(['v3', 'v4'] as const)('marks incomplete legacy %s diagnostics when the grid-owner mapping check is absent', async version => {
    rpc.mockResolvedValueOnce(missingFunction('v5'))
    if (version === 'v3') rpc.mockResolvedValueOnce(missingFunction('v4'))
    const data = healthyRows(version).filter(row => row.check_key !== 'masterdata:grid_area_ops_owner_mapping_missing')
    rpc.mockResolvedValueOnce({ data, error: null })
    const response = await GET(request())
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ ok: false, status: 'blocking', schema_ready: false, check_version: version, fallback: true })
  })

  it('returns no selected version when all supported functions are absent', async () => {
    rpc.mockResolvedValueOnce(missingFunction('v5')).mockResolvedValueOnce(missingFunction('v4')).mockResolvedValueOnce(missingFunction('v3'))
    const response = await GET(request())
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ ok: false, status: 'blocking', schema_ready: false, check_version: null, fallback: false })
    expect(rpc).toHaveBeenCalledTimes(3)
  })

  it.each([
    { code: '42703', message: 'column internal_health_detail does not exist' },
    { code: '42883', message: 'function public.internal_dependency() does not exist' },
    { code: 'PGRST202', message: 'Could not find the function public.other_function without parameters in the schema cache' },
  ])('reports the installed check failure for $code without falling back or reflecting backend details', async error => {
    rpc.mockResolvedValue({ data: null, error })
    const response = await GET(request())
    expect(response.status).toBe(503)
    const result = await response.json()
    expect(result).toMatchObject({ ok: false, status: 'blocking', schema_ready: false, check_version: 'v5', fallback: false })
    expect(JSON.stringify(result)).not.toContain(error.message)
    expect(rpc).toHaveBeenCalledExactlyOnceWith('gridex_ops_health_checks_v5')
  })

  it('returns HTTP 401 without accessing the checks when cron authentication is absent', async () => {
    const response = await GET(new NextRequest('https://ops.example.test/api/internal/system/health'))
    expect(response.status).toBe(401)
    expect(rpc).not.toHaveBeenCalled()
  })
})

describe('OPS health run receipt (API-182)', () => {
  it('writes one structured receipt per run with status, version and counts but no check details', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    try {
      const rows = healthyRows('v5')
      Object.assign(rows.find(row => row.check_key === 'queue:customer_operation_stale')!, {
        status: 'warning', issue_count: 2, details: { private_marker: 'synthetic-detail' },
      })
      rpc.mockResolvedValueOnce({ data: rows, error: null })
      const response = await GET(request())
      expect(response.status).toBe(200)
      const receipts = info.mock.calls
        .map(([line]) => { try { return JSON.parse(String(line)) } catch { return null } })
        .filter(entry => entry?.event === 'ops_health_run')
      expect(receipts).toHaveLength(1)
      expect(receipts[0]).toMatchObject({
        event: 'ops_health_run', http_status: 200, status: 'warning', schema_ready: true,
        check_version: 'v5', fallback: false, blocking_count: 0, warning_count: 1,
      })
      expect(receipts[0].warning_checks).toEqual(['queue:customer_operation_stale'])
      expect(typeof receipts[0].checked_at).toBe('string')
      expect(JSON.stringify(receipts[0])).not.toContain('synthetic-detail')
    } finally {
      info.mockRestore()
    }
  })
})
