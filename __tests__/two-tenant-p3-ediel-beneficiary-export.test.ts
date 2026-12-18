// two-tenant matrix: EDI-07, EDI-08
// EDI-07 GET /api/ediel/beneficiary/exports/[jobId] and EDI-08 POST
// /api/ediel/beneficiary/series/[seriesId]/exports pass the admin session
// guard's company as p_beneficiary_company_id; the native RPCs resolve the job
// or the grant only inside that beneficiary company. An admin of company B
// naming a company A export job, or company A's grant/series, gets 403, no
// metering page and no queued job, even with a hostile company header/query.
import { NextRequest } from 'next/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  guard: null as null | { userId: string; companyId: string | null; roles: string[]; permissions: string[]; isPlatformAdmin: boolean },
  jobs: [] as Row[],
  grants: [] as Row[],
  queued: [] as Row[],
  rpc: [] as Array<{ name: string; args: Row }>,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/apiGuards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/apiGuards')>(),
  requireAdminApiAccess: async () => ({ guard: io.guard }),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: async (name: string, args: Row) => {
      io.rpc.push({ name, args })
      if (name === 'ediel_read_beneficiary_export_v1') {
        // Native: WHERE job.id = p_job_id AND job.beneficiary_company_id = p_beneficiary_company_id.
        const job = io.jobs.find(row => row.jobId === args.p_job_id && row.beneficiaryCompanyId === args.p_beneficiary_company_id)
        if (!job) return { data: null, error: { code: '42501', message: 'ediel_export_forbidden' } }
        return { data: { jobId: job.jobId, status: job.status, page: job.page, beneficiaryCompanyId: job.beneficiaryCompanyId, actorUserId: args.p_actor_user_id }, error: null }
      }
      if (name === 'ediel_queue_beneficiary_export_v1') {
        // Native: the current grant must be issued to p_beneficiary_company_id for this series and version.
        const grant = io.grants.find(row => row.grantId === args.p_grant_id && row.beneficiaryCompanyId === args.p_beneficiary_company_id &&
          row.seriesId === args.p_series_id && row.version === args.p_expected_grant_version)
        if (!grant) return { data: null, error: { code: '42501', message: 'ediel_grant_forbidden' } }
        const job = { jobId: '1f000000-0000-4000-8000-0000000000f1', status: 'queued', beneficiaryCompanyId: args.p_beneficiary_company_id }
        io.queued.push(job)
        return { data: { jobId: job.jobId, status: job.status }, error: null }
      }
      throw new Error(`Unexpected synthetic RPC ${name}`)
    },
  },
}))

const companyA = '1f000000-0000-4000-8000-00000000000a'
const companyB = '1f000000-0000-4000-8000-00000000000b'
const jobA = '1f000000-0000-4000-8000-0000000000a1'
const grantA = '1f000000-0000-4000-8000-0000000000a2'
const seriesA = '1f000000-0000-4000-8000-0000000000a3'
const secretValueId = '1f000000-0000-4000-8000-0000000000a4'
const idempotencyKey = '1f000000-0000-4000-8000-0000000000a5'
const fixtureId = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const pageA = {
  grantId: fixtureId(10), grantVersion: 1, seriesId: fixtureId(11), consumerReceiptId: fixtureId(12),
  rows: [{ reading_at: '2026-11-01T00:00:00.000Z', quantity: '123.456', unit: 'KWH' }],
  next: { readingAt: '2026-11-01T00:00:00.000Z', valueId: secretValueId },
  provenance: { version: 1, sourceMessageId: fixtureId(13), sourceRawHash: 'a'.repeat(64), sourceFamily: 'UTILTS', sourceCode: 'E66',
    sourceEnvironment: 'test', sourceRole: 'DGI', sourceApplicationReference: '30-DGI-UTILTS', sourceSenderEdielId: '54321',
    receiverActorId: fixtureId(14), receiverRole: 'energy_service_company', contractVersion: 1, contractHash: 'b'.repeat(64),
    purpose: 'billing', fields: ['reading_at', 'quantity', 'unit'], qualityOrigin: null },
}

let readExport: typeof import('@/app/api/ediel/beneficiary/exports/[jobId]/route').GET
let queueExport: typeof import('@/app/api/ediel/beneficiary/series/[seriesId]/exports/route').POST
beforeAll(async () => {
  ({ GET: readExport } = await import('@/app/api/ediel/beneficiary/exports/[jobId]/route'))
  ;({ POST: queueExport } = await import('@/app/api/ediel/beneficiary/series/[seriesId]/exports/route'))
}, 120_000)

function actAsAdminOf(companyId: string) {
  io.guard = { userId: `1f000000-0000-4000-8000-00000000005${companyId.slice(-1)}`, companyId, roles: ['admin'],
    isPlatformAdmin: false, permissions: ['metering.read'] }
}

beforeEach(() => {
  io.rpc = []
  io.queued = []
  io.jobs = [{ jobId: jobA, beneficiaryCompanyId: companyA, status: 'completed', page: pageA }]
  io.grants = [{ grantId: grantA, beneficiaryCompanyId: companyA, seriesId: seriesA, version: 1 }]
})

const hostile = { 'x-company-id': companyA }
async function read() {
  const response = await readExport(new NextRequest(`https://ops.example.test/api/ediel/beneficiary/exports/${jobA}?company=${companyA}`,
    { headers: hostile }), { params: Promise.resolve({ jobId: jobA }) })
  return { status: response.status, text: await response.text() }
}
async function queue() {
  const query = new URLSearchParams({ grantId: grantA, grantVersion: '1', purpose: 'Avräkning', fields: 'reading_at,quantity,unit',
    start: '2026-11-01T00:00:00Z', end: '2026-12-01T00:00:00Z', limit: '100' })
  const response = await queueExport(new NextRequest(`https://ops.example.test/api/ediel/beneficiary/series/${seriesA}/exports?${query}`,
    { method: 'POST', headers: { ...hostile, 'content-type': 'application/json' }, body: JSON.stringify({ idempotencyKey }) }),
  { params: Promise.resolve({ seriesId: seriesA }) })
  return { status: response.status, text: await response.text() }
}

describe('EDI-07 beneficiary export read of a company A job', () => {
  it('denies an admin of company B and binds the native read to company B', async () => {
    actAsAdminOf(companyB)
    const { status, text } = await read()
    expect(status).toBe(403)
    expect(text).not.toContain(secretValueId)
    expect(text).not.toContain('123.456')
    expect(io.rpc).toEqual([{ name: 'ediel_read_beneficiary_export_v1',
      args: { p_beneficiary_company_id: companyB, p_actor_user_id: io.guard!.userId, p_job_id: jobA } }])
  })

  it('returns the completed page to an admin of company A (positive control)', async () => {
    actAsAdminOf(companyA)
    const { status, text } = await read()
    expect(status).toBe(200)
    expect(text).toContain(secretValueId)
  })
})

describe('EDI-08 beneficiary export queue against company A grant/series', () => {
  it('denies an admin of company B, binds the queue RPC to company B and queues nothing', async () => {
    actAsAdminOf(companyB)
    const { status, text } = await queue()
    expect(status).toBe(403)
    expect(text).not.toContain('jobId')
    expect(io.queued).toEqual([])
    expect(io.rpc).toHaveLength(1)
    expect(io.rpc[0]).toMatchObject({ name: 'ediel_queue_beneficiary_export_v1',
      args: { p_beneficiary_company_id: companyB, p_actor_user_id: io.guard!.userId, p_grant_id: grantA, p_series_id: seriesA } })
  })

  it('queues the export for an admin of company A (positive control)', async () => {
    actAsAdminOf(companyA)
    const { status } = await queue()
    expect(status).toBe(202)
    expect(io.queued).toEqual([expect.objectContaining({ beneficiaryCompanyId: companyA })])
  })
})
