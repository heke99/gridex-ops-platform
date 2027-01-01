// Schemalagd portal-/ansökningslagring: autentisering, kill switch, dry-run,
// avisering före stängning och bolagsisolering.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const rpcMock = vi.fn()
const sendMock = vi.fn()
const lockKeys: string[] = []
let companyRows: { id: string }[] = []
let portalUrl: string | null = null

vi.mock('@/lib/automation/locks', () => ({
  withAutomationLock: async (input: { lockKey: string; run: () => Promise<unknown> }) => {
    lockKeys.push(input.lockKey)
    return input.run()
  },
}))
vi.mock('@/lib/email/sendCompanyEmail', () => ({ sendCompanyEmail: (input: unknown) => sendMock(input) }))
vi.mock('@/lib/supabase/service', () => {
  const query = (table: string) => {
    const q: Record<string, unknown> = {}
    let after: string | undefined
    q.select = () => q
    q.neq = () => q
    q.eq = () => q
    q.order = () => q
    q.gt = (_c: string, v: string) => { after = v; return q }
    q.limit = () => q
    q.maybeSingle = async () => ({
      data: table === 'customers' ? { id: 'c', email: 'kund@example.test', full_name: 'Test Kund', customer_number: 'K1' }
        : { id: 'co', name: 'Bolag', support_email: 'support@example.test', customer_portal_url: portalUrl, branding: {} },
      error: null,
    })
    q.then = (resolve: (v: unknown) => unknown) =>
      resolve({ data: companyRows.filter(r => after === undefined || r.id > after), error: null })
    return q
  }
  return { supabaseService: { from: (t: string) => query(t), rpc: (fn: string, args: Record<string, unknown>) => {
    // Som klienten: svaret kan sorteras och läsas i sidor.
    const result = Promise.resolve(rpcMock(fn, args)) as Promise<unknown> & { order: () => typeof result; range: (from: number, to: number) => Promise<unknown> }
    result.order = () => result
    result.range = async (from, to) => {
      const answer = await result as { data: unknown }
      return Array.isArray(answer.data) ? { ...answer, data: answer.data.slice(from, to + 1) } : answer
    }
    return result
  } } }
})

import { GET } from '@/app/api/cron/gdpr/portal-retention/route'
import { accessClosureDate, readPortalRetentionCronConfig, runPortalRetentionForCompanies, type Rpc } from '@/lib/gdpr/portalRetentionCron'

const A = '00000000-0000-4000-8000-00000000000a'
const B = '00000000-0000-4000-8000-00000000000b'
const C1 = '00000000-0000-4000-8000-0000000000c1'
const ACTOR = '11111111-1111-4111-8111-111111111111'

function req(query = '', secret: string | null = 'cron-secret') {
  return new NextRequest(`https://ops.test/api/cron/gdpr/portal-retention${query}`, {
    headers: secret ? { authorization: `Bearer ${secret}` } : {},
  })
}
function defaultRpc(fn: string) {
  if (fn === 'gridex_purge_portal_application_records_v1') return { data: { mode: 'execute', summary: [] }, error: null }
  if (fn === 'gridex_portal_access_closure_status_v1') return { data: [{ customer_id: C1, stage: 'notice_due', grace_anchor_at: '2026-01-01T00:00:00Z' }], error: null }
  if (fn === 'gridex_record_portal_access_closure_notice_v1') return { data: { notice_id: 'n', duplicate: false }, error: null }
  if (fn === 'gridex_close_ceased_portal_access_v1') return { data: { mode: 'execute', accounts_closed: 0, identities_disabled: 0 }, error: null }
  if (fn === 'gridex_purge_energy_sharing_cases_v1') return { data: { mode: 'execute', due: 0, deleted: 0 }, error: null }
  if (fn === 'gridex_purge_data_attribution_records_v1') return { data: { mode: 'execute', deletedAnomalies: 0, deletedWatch: 0 }, error: null }
  if (fn === 'gridex_purge_permission_data_v1') return { data: { mode: 'execute', due: 0 }, error: null }
  if (fn === 'gridex_purge_customer_legal_records_v1') return { data: { mode: 'execute', deletedRecords: 0, deletedOnboardingAudit: 0 }, error: null }
  if (fn === 'gridex_purge_unattributed_anomalies_v1') return { data: { mode: 'execute', due: 0, deleted: 0 }, error: null }
  return { data: null, error: { message: 'unexpected' } }
}

beforeEach(() => {
  rpcMock.mockReset()
  rpcMock.mockImplementation(async (fn: string) => defaultRpc(fn))
  sendMock.mockReset()
  sendMock.mockResolvedValue({ ok: true, log: { id: 'log-1' } })
  lockKeys.length = 0
  companyRows = [{ id: A }, { id: B }]
  vi.stubEnv('CRON_SECRET', 'cron-secret')
  vi.stubEnv('PORTAL_RETENTION_ENABLED', '1')
  vi.stubEnv('PORTAL_RETENTION_BATCH_PREVIEW', '')
  vi.stubEnv('PORTAL_RETENTION_DRY_RUN', '')
  vi.stubEnv('PORTAL_RETENTION_ACTOR_USER_ID', ACTOR)
})

describe('portal retention cron config', () => {
  it('kill switch: anything but 1 disables', () => {
    expect(readPortalRetentionCronConfig({}, null)).toEqual({ enabled: false })
    expect(readPortalRetentionCronConfig({ PORTAL_RETENTION_ENABLED: 'true' }, null)).toEqual({ enabled: false })
    expect(readPortalRetentionCronConfig({ PORTAL_RETENTION_ENABLED: '1', PORTAL_RETENTION_ACTOR_USER_ID: ACTOR }, null))
      .toEqual({ enabled: true, dryRun: false, actorUserId: ACTOR })
    expect(readPortalRetentionCronConfig({ PORTAL_RETENTION_ENABLED: '1', PORTAL_RETENTION_DRY_RUN: '1' }, null))
      .toMatchObject({ dryRun: true, actorUserId: null })
    expect(readPortalRetentionCronConfig({ PORTAL_RETENTION_ENABLED: '1' }, 'true')).toMatchObject({ dryRun: true })
  })

  it('closure date in the notice is 14 days after sending', () => {
    expect(accessClosureDate(new Date('2026-12-05T10:00:00Z'))).toBe('2026-12-19')
  })
})

describe('portal retention cron route', () => {
  it('rejects unauthenticated calls and does nothing when disabled', async () => {
    expect((await GET(req('', null))).status).toBe(401)
    vi.stubEnv('PORTAL_RETENTION_ENABLED', '0')
    const res = await GET(req())
    expect(await res.json()).toEqual({ ok: true, skipped: 'disabled' })
    expect(rpcMock).not.toHaveBeenCalled()
    expect(sendMock).not.toHaveBeenCalled()
  })

  it.each([['https://mina.bolag-a.example/', /^https:\/\/mina\.bolag-a\.example\/$/], [null, /\/login$/]])('PROD-268: portaladressen %s i aviseringen', async (url, expected) => {
    portalUrl = url
    try { await GET(req()) } finally { portalUrl = null }
    expect(sendMock.mock.calls[0][0].variables.portal_url).toMatch(expected)
  })

  it('runs per company under the automation lock; notice is sent and recorded before closing', async () => {
    const res = await GET(req())
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(lockKeys).toEqual(['gdpr:portal-retention:daily'])
    for (const company of [A, B]) {
      const calls = rpcMock.mock.calls.filter(c => c[1].p_company_id === company).map(c => c[0])
      expect(calls).toEqual(['gridex_purge_portal_application_records_v1', 'gridex_portal_access_closure_status_v1',
        'gridex_record_portal_access_closure_notice_v1', 'gridex_close_ceased_portal_access_v1',
        'gridex_purge_energy_sharing_cases_v1', 'gridex_purge_data_attribution_records_v1', 'gridex_purge_permission_data_v1',
        'gridex_purge_customer_legal_records_v1'])
    }
    // SV.09, R5.14: raderingen av mätvärden är inte påslagen. Det skarpa jobbet räknar dem bara.
    const dryRun = (fn: string) => rpcMock.mock.calls.filter(c => c[0] === fn).map(c => c[1].p_dry_run)
    expect(dryRun('gridex_purge_permission_data_v1')).toEqual([true, true])
    expect(dryRun('gridex_purge_customer_legal_records_v1')).toEqual([false, false])
    // Steg 9 (ägarbeslut 2026-12-10): avvikelser och bevakning gallras i samma körning, per bolag.
    expect(body.data_attribution).toEqual([A, B].map(companyId => ({ companyId, ok: true,
      records: { mode: 'execute', deletedAnomalies: 0, deletedWatch: 0 }, permissionData: { mode: 'execute', due: 0 },
      customerLegal: { mode: 'execute', deletedRecords: 0, deletedOnboardingAudit: 0 } })))
    // Avvikelser utan bolag gallras en gång per körning.
    expect(rpcMock.mock.calls.filter(c => c[0] === 'gridex_purge_unattributed_anomalies_v1')).toHaveLength(1)
    expect(body.data_attribution_unattributed).toEqual({ ok: true, result: { mode: 'execute', due: 0, deleted: 0 } })
    // V2-ED-DDQ: energidelningsregistret gallras i samma körning, per bolag.
    expect(body.energy_sharing).toEqual([A, B].map(companyId => ({ companyId, ok: true, mode: 'execute', due: 0, deleted: 0 })))
    expect(sendMock).toHaveBeenCalledTimes(2)
    expect(sendMock.mock.calls[0][0]).toMatchObject({ companyId: A, customerId: C1, templateKey: 'portal.access_closure_notice',
      legalOrCritical: true, idempotencyKey: `portal-access-closure-notice:${C1}:2026-01-01T00:00:00Z`, to: 'kund@example.test' })
    expect(rpcMock.mock.calls.find(c => c[0] === 'gridex_record_portal_access_closure_notice_v1')![1])
      .toEqual({ p_company_id: A, p_actor_user_id: ACTOR, p_customer_id: C1, p_communication_log_id: 'log-1' })
    expect(body.companies[0].notices).toEqual({ due: 1, recorded: 1, failed: 0 })
  })

  it('dry-run sends no email, records nothing and passes p_dry_run to the database', async () => {
    const res = await GET(req('?dry_run=1'))
    expect((await res.json()).dry_run).toBe(true)
    expect(sendMock).not.toHaveBeenCalled()
    expect(rpcMock.mock.calls.some(c => c[0] === 'gridex_record_portal_access_closure_notice_v1')).toBe(false)
    expect(rpcMock.mock.calls.filter(c => 'p_dry_run' in c[1]).every(c => c[1].p_dry_run === true)).toBe(true)
  })

  it('a failed notice is not recorded and reports the company as not ok; other companies continue', async () => {
    sendMock.mockResolvedValueOnce({ ok: false, error: 'x' })
    const res = await GET(req())
    const body = await res.json()
    expect(res.status).toBe(207)
    expect(body.companies[0]).toMatchObject({ companyId: A, ok: false, notices: { due: 1, recorded: 0, failed: 1 } })
    expect(body.companies[1]).toMatchObject({ companyId: B, ok: true })
  })

  it('refuses execute mode without an actor', async () => {
    const rpc = vi.fn() as unknown as Rpc
    const out = await runPortalRetentionForCompanies({ companyIds: [A], actorUserId: null, dryRun: false, rpc, sendNotice: vi.fn() })
    expect(out).toEqual([{ companyId: A, ok: false, errorCode: 'portal_retention_actor_not_configured' }])
    expect(rpc).not.toHaveBeenCalled()
  })
})

describe('Gemensam förhandsgranskning med ett kvitto per bolag', () => {
  function batchReply(companyId: string, runId: string) {
    const base = { companyId, mode: 'dry_run' }
    return {
      ...base, runId, ok: true, summary: [], stages: { notice_due: 2 }, energyDue: 0,
      records: { ...base, dueAnomalies: 0, dueWatch: 0, legalHold: 0, deletedAnomalies: 0, deletedWatch: 0 },
      permissionData: { ...base, deletionActivated: false, due: 0, kept: 0, keptByReason: {} },
      customerLegal: { ...base, dueRecords: 0, dueOnboardingAudit: 0, duePaymentDemands: 0,
        dueDisconnectionReviews: 0, deletedRecords: 0, deletedOnboardingAudit: 0, deletedPaymentDemands: 0,
        deletedDisconnectionReviews: 0 },
    }
  }
  beforeEach(() => {
    vi.stubEnv('PORTAL_RETENTION_BATCH_PREVIEW', '1')
    rpcMock.mockImplementation(async (fn, args) => {
      if (fn === 'gridex_purge_unattributed_anomalies_v1' && args.p_dry_run === true) {
        return { data: { mode: 'dry_run', due: 0, deleted: 0 }, error: null }
      }
      if (fn !== 'gridex_portal_retention_preview_batch_v1' || args.p_actor_user_id !== ACTOR) throw Error('Oväntat anrop')
      return { data: args.p_company_ids.map((id: string) => batchReply(id, args.p_run_id)), error: null }
    })
  })

  it.each([1, 100, 1000])('förbereder %i bolag utan ett enda skarpt steg', async n => {
    companyRows = Array.from({ length: n }, (_, i) => ({ id: '00000000-0000-4000-8000-' + String(i + 1).padStart(12, '0') }))
    const response = await GET(req())
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body.dry_run).toBe(true)
    expect(body.companies.map((c: {companyId: string}) => c.companyId)).toEqual(companyRows.map(r => r.id))
    expect(body.companies[0]).toMatchObject({ runId: body.run_id, mode: 'dry_run', notices: { due: 2, recorded: 0 } })
    expect(rpcMock).toHaveBeenCalledTimes(Math.ceil(n / 25) + 1)
    expect(sendMock).not.toHaveBeenCalled()
  })

  it('nekar ett annat bolags kvitto och låter nästa bolag fortsätta', async () => {
    rpcMock.mockImplementationOnce(async (_fn, args) => {
      const bad = batchReply(A, args.p_run_id)
      bad.customerLegal.companyId = B
      return { data: [bad, batchReply(B, args.p_run_id)], error: null }
    })
    const response = await GET(req())
    expect(response.status).toBe(207)
    expect(await response.json()).toMatchObject({ failed_count: 1, companies: [
      { companyId: A, ok: false, errorCode: 'retention_preview_invalid_receipt' }, { companyId: B, ok: true },
    ] })
  })

  it('aktiverar inte ett avstängt jobb', async () => {
    vi.stubEnv('PORTAL_RETENTION_ENABLED', '0')
    expect(await (await GET(req())).json()).toMatchObject({ skipped: 'disabled' })
    expect(rpcMock).not.toHaveBeenCalled()
  })

  it('lämnar felkvitton för båda om ett svar saknas', async () => {
    rpcMock.mockResolvedValueOnce({ data: [], error: null })
    expect(await (await GET(req())).json()).toMatchObject({ failed_count: 2, companies: [
      { companyId: A, ok: false }, { companyId: B, ok: false },
    ] })
  })
})
