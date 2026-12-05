// Schemalagd gallring: autentisering, kill switch, dry-run och bolagsisolering.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const rpcMock = vi.fn()
const lockKeys: string[] = []
let companyRows: { id: string }[] = []

vi.mock('@/lib/automation/locks', () => ({
  withAutomationLock: async (input: { lockKey: string; run: () => Promise<unknown> }) => {
    lockKeys.push(input.lockKey)
    return input.run()
  },
}))

vi.mock('@/lib/supabase/service', () => {
  const query = () => {
    const q: Record<string, unknown> = {}
    let after: string | undefined
    q.select = () => q
    q.neq = () => q
    q.order = () => q
    q.gt = (_c: string, v: string) => { after = v; return q }
    q.limit = () => q
    q.then = (resolve: (v: unknown) => unknown) =>
      resolve({ data: companyRows.filter(r => after === undefined || r.id > after), error: null })
    return q
  }
  return {
    supabaseService: {
      from: () => query(),
      rpc: (fn: string, args: Record<string, unknown>) => rpcMock(fn, args),
      storage: {
        from: () => ({
          remove: async () => ({ error: null }),
          list: async () => ({ data: [], error: null }),
        }),
      },
    },
  }
})

import { GET } from '@/app/api/cron/gdpr/customer-data-purge/route'
import { readCustomerDataPurgeCronConfig, runCustomerDataPurgeForCompanies } from '@/lib/gdpr/customerDataPurgeCron'
import type { Rpc } from '@/lib/gdpr/customerDataFileDeletionJob'

const A = '00000000-0000-4000-8000-00000000000a'
const B = '00000000-0000-4000-8000-00000000000b'
const ACTOR = '11111111-1111-4111-8111-111111111111'

function req(query = '', secret: string | null = 'cron-secret') {
  return new NextRequest(`https://ops.test/api/cron/gdpr/customer-data-purge${query}`, {
    headers: secret ? { authorization: `Bearer ${secret}` } : {},
  })
}

function defaultRpc(fn: string) {
  if (fn === 'gridex_purge_customer_derived_data_v1') return { data: { mode: 'purge', summary: [] }, error: null }
  if (fn === 'gridex_customer_data_purge_file_queue_v1') return { data: [], error: null }
  return { data: null, error: { message: 'unexpected' } }
}

beforeEach(() => {
  rpcMock.mockReset()
  rpcMock.mockImplementation(async (fn: string) => defaultRpc(fn))
  lockKeys.length = 0
  companyRows = [{ id: A }, { id: B }]
  vi.stubEnv('CRON_SECRET', 'cron-secret')
  vi.stubEnv('CUSTOMER_DATA_PURGE_CRON_SECRET', '')
  vi.stubEnv('CUSTOMER_DATA_PURGE_ENABLED', '1')
  vi.stubEnv('CUSTOMER_DATA_PURGE_DRY_RUN', '')
  vi.stubEnv('CUSTOMER_DATA_PURGE_ACTOR_USER_ID', ACTOR)
  vi.spyOn(console, 'info').mockImplementation(() => {})
})

describe('customer data purge cron route', () => {
  it('requires scheduler authentication', async () => {
    expect((await GET(req('', null))).status).toBe(401)
    expect((await GET(req('', 'wrong'))).status).toBe(401)
    expect(rpcMock).not.toHaveBeenCalled()
  })

  it('kill switch: does nothing unless CUSTOMER_DATA_PURGE_ENABLED=1', async () => {
    vi.stubEnv('CUSTOMER_DATA_PURGE_ENABLED', '')
    const res = await GET(req())
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, skipped: 'disabled' })
    expect(rpcMock).not.toHaveBeenCalled()
    expect(lockKeys).toEqual([])
  })

  it('runs real purge then file job per company, each call scoped to one company', async () => {
    const res = await GET(req())
    expect(res.status).toBe(200)
    const calls = rpcMock.mock.calls.map(([fn, args]) => [fn, args.p_company_id, args.p_dry_run])
    expect(calls).toEqual([
      ['gridex_purge_customer_derived_data_v1', A, false],
      ['gridex_customer_data_purge_file_queue_v1', A, undefined],
      ['gridex_purge_customer_derived_data_v1', B, false],
      ['gridex_customer_data_purge_file_queue_v1', B, undefined],
    ])
    const purge = rpcMock.mock.calls[0][1]
    expect(purge.p_actor_user_id).toBe(ACTOR)
    expect(purge.p_categories).toEqual(['customer_monthly_metrics', 'normalized_metering_values', 'customer_case_attachments'])
    expect(lockKeys).toEqual(['gdpr:customer-data-purge:daily'])
  })

  it('honours dry-run via query flag and via env', async () => {
    await GET(req('?dry_run=1'))
    expect(rpcMock.mock.calls.filter(([fn]) => fn === 'gridex_purge_customer_derived_data_v1').every(([, a]) => a.p_dry_run === true)).toBe(true)
    rpcMock.mockClear()
    vi.stubEnv('CUSTOMER_DATA_PURGE_DRY_RUN', '1')
    const body = await (await GET(req())).json()
    expect(body.dry_run).toBe(true)
    expect(rpcMock.mock.calls.filter(([fn]) => fn === 'gridex_purge_customer_derived_data_v1').every(([, a]) => a.p_dry_run === true)).toBe(true)
  })

  it('a failing company does not stop the others and yields 207', async () => {
    rpcMock.mockImplementation(async (fn: string, args: Record<string, unknown>) =>
      fn === 'gridex_purge_customer_derived_data_v1' && args.p_company_id === A
        ? { data: null, error: { message: 'customer_data_purge_actor_not_company_member' } }
        : defaultRpc(fn))
    const res = await GET(req())
    expect(res.status).toBe(207)
    const body = await res.json()
    expect(body.companies).toEqual([
      expect.objectContaining({ companyId: A, ok: false, errorCode: 'customer_data_purge_actor_not_company_member' }),
      expect.objectContaining({ companyId: B, ok: true }),
    ])
    // Filjobbet körs inte för bolaget vars radgallring fallerade.
    expect(rpcMock.mock.calls.some(([fn, a]) => fn === 'gridex_customer_data_purge_file_queue_v1' && a.p_company_id === A)).toBe(false)
  })
})

describe('customer data purge cron config and runner', () => {
  it('real mode without a configured actor fails each company closed without RPC', async () => {
    const rpc = vi.fn() as unknown as Rpc
    const out = await runCustomerDataPurgeForCompanies({
      companyIds: [A, B], actorUserId: null, dryRun: false, rpc,
      storage: { remove: vi.fn(), exists: vi.fn() },
    })
    expect(out.map(o => o.errorCode)).toEqual(['customer_data_purge_actor_not_configured', 'customer_data_purge_actor_not_configured'])
    expect(rpc).not.toHaveBeenCalled()
  })

  it('reads config strictly', () => {
    expect(readCustomerDataPurgeCronConfig({ CUSTOMER_DATA_PURGE_ENABLED: 'true' }, null)).toEqual({ enabled: false })
    expect(readCustomerDataPurgeCronConfig({ CUSTOMER_DATA_PURGE_ENABLED: '1', CUSTOMER_DATA_PURGE_ACTOR_USER_ID: 'x' }, null))
      .toEqual({ enabled: true, dryRun: false, actorUserId: null })
    expect(readCustomerDataPurgeCronConfig({ CUSTOMER_DATA_PURGE_ENABLED: '1', CUSTOMER_DATA_PURGE_ACTOR_USER_ID: ACTOR }, 'true'))
      .toEqual({ enabled: true, dryRun: true, actorUserId: ACTOR })
  })
})
