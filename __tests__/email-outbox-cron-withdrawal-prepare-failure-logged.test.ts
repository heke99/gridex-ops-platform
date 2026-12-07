// JOBS-05 (audit 2026-12-02): a failure while preparing due withdrawal confirmations was
// swallowed without any log line or trace, leaving only an unexplained
// completed_with_errors run row. The outbox itself must still be processed.
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  runs: [] as Record<string, unknown>[],
  prepare: vi.fn(),
  process: vi.fn(),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => ({
    insert: (row: Record<string, unknown>) => {
      if (table === 'tenant_email_outbox_runs') io.runs.push(row)
      return Promise.resolve({ error: null })
    },
  }),
} }))
vi.mock('@/lib/email/withdrawalConfirmation', () => ({ preparePendingWithdrawalConfirmations: io.prepare }))
vi.mock('@/lib/email/emailOutbox', () => ({ processTenantEmailOutbox: io.process }))

import { GET } from '@/app/api/internal/email/outbox/process/route'

const call = () => GET(new NextRequest('https://ops.example.test/api/internal/email/outbox/process', {
  headers: { authorization: 'Bearer synthetic-cron-secret' },
}))

beforeEach(() => {
  vi.stubEnv('CRON_SECRET', 'synthetic-cron-secret')
  vi.stubEnv('EMAIL_OUTBOX_CRON_SECRET', undefined)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  io.runs = []
  io.prepare.mockReset()
  io.process.mockReset().mockResolvedValue({ scanned: 0, claimed: 0, sent: 0, retried: 0, failed: 0, skipped: 0, errors: [] })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('tenant email outbox cron withdrawal preparation failure', () => {
  it('logs a traced structured event and still drains the outbox', async () => {
    io.prepare.mockRejectedValue(Object.assign(new Error('synthetic list outage'), { code: '57014' }))
    const response = await call()
    expect(response.status).toBe(200)
    expect(io.process).toHaveBeenCalledOnce()

    expect(console.error).toHaveBeenCalledWith('[tenant-email-outbox-cron] withdrawal confirmation preparation failed', expect.objectContaining({
      event: 'withdrawal_confirmation_prepare_failed',
      code: '57014',
      trace_id: expect.any(String),
    }))
    const logged = vi.mocked(console.error).mock.calls.find(([message]) => String(message).includes('withdrawal confirmation'))
    const traceId = (logged?.[1] as { trace_id: string }).trace_id
    expect(io.runs).toHaveLength(1)
    expect(io.runs[0]).toMatchObject({
      status: 'completed_with_errors',
      metadata: { withdrawalConfirmations: null, withdrawal_confirmation_trace_id: traceId },
    })
    expect(JSON.stringify(await response.json())).not.toContain('synthetic')
  })
})
