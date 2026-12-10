// ediel-s4: cron maxDuration, mailbox lease shorter than maxDuration with heartbeat, test mailbox polled by cron
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

import {
  EDIEL_CRON_MAX_DURATION_SECONDS, edielMailboxHeartbeatMs, edielMailboxLeaseMs, isEdielMailboxDueForPolling,
  isMailboxLeaseLive, startMailboxLeaseHeartbeat,
} from '@/lib/inbound-mail/edielMailboxPoller.part-1'

const root = process.cwd()
const EDIEL_CRON_ROUTES = [
  'app/api/internal/inbound-mail/cron/route.ts',
  'app/api/ediel/outbox/process/route.ts',
  'app/api/ediel/outbox/process-company/route.ts',
  'app/api/cron/ediel/actor-readiness/route.ts',
  'app/api/cron/ediel/drift-alarms/route.ts',
]
const maxDurationOf = (path: string) => Number(/export const maxDuration = (\d+)/.exec(readFileSync(`${root}/${path}`, 'utf8'))?.[1])

afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers() })

describe('Steg 4: Ediel cron tolerates deploys', () => {
  it.each(EDIEL_CRON_ROUTES)('%s declares a literal maxDuration', (path) => {
    expect(maxDurationOf(path)).toBeGreaterThan(0)
    expect(maxDurationOf(path)).toBeLessThanOrEqual(EDIEL_CRON_MAX_DURATION_SECONDS)
  })

  it('the inbound cron maxDuration matches the lease ceiling constant', () => {
    expect(maxDurationOf('app/api/internal/inbound-mail/cron/route.ts')).toBe(EDIEL_CRON_MAX_DURATION_SECONDS)
  })

  it('the mailbox lease is shorter than maxDuration even when configured longer, and heartbeats beat within it', () => {
    expect(edielMailboxLeaseMs()).toBe(120_000)
    vi.stubEnv('EDIEL_INBOUND_MAILBOX_LEASE_SECONDS', '3600')
    expect(edielMailboxLeaseMs()).toBeLessThan(EDIEL_CRON_MAX_DURATION_SECONDS * 1000)
    expect(edielMailboxHeartbeatMs()).toBeLessThan(edielMailboxLeaseMs() / 2)
  })

  it('a killed worker frees the mailbox after one lease; a heartbeat keeps a live worker owning it', () => {
    const now = Date.parse('2026-12-08T10:00:00Z')
    const killed = { locked_at: '2026-12-08T09:57:30Z', lock_heartbeat_at: null, last_polled_at: '2026-12-08T09:57:30Z', poll_interval_minutes: 1 }
    expect(isMailboxLeaseLive(killed, now)).toBe(false)
    expect(isEdielMailboxDueForPolling(killed, { nowMs: now })).toBe(true)
    const beating = { ...killed, lock_heartbeat_at: '2026-12-08T09:59:30Z' }
    expect(isMailboxLeaseLive(beating, now)).toBe(true)
    expect(isEdielMailboxDueForPolling(beating, { nowMs: now })).toBe(false)
  })

  it('the heartbeat renews the exact claim and reports a lost lease', async () => {
    vi.useFakeTimers()
    const claim = { id: 'mailbox-1', locked_by: 'worker:1', locked_at: '2026-12-08T10:00:00Z' }
    const seen: unknown[] = []
    let ok = true
    const heartbeat = startMailboxLeaseHeartbeat(claim, { intervalMs: 1000, beat: async (value) => { seen.push(value); return ok } })
    await vi.advanceTimersByTimeAsync(2100)
    expect(heartbeat.beats()).toBe(2)
    expect(seen).toEqual([claim, claim])
    expect(heartbeat.lost()).toBe(false)
    ok = false
    await vi.advanceTimersByTimeAsync(1000)
    expect(heartbeat.lost()).toBe(true)
    heartbeat.stop()
    await vi.advanceTimersByTimeAsync(5000)
    expect(heartbeat.beats()).toBe(3)
  })

  // The production deployment never schedules a test-environment poller
  // (auth-outage-cron-production-safety). The drift alarms therefore run for
  // production only; an unscheduled test mailbox must not raise a standing alarm.
  it('the production mailbox and the production drift alarms are scheduled crons; the test mailbox is not', () => {
    const vercel = JSON.parse(readFileSync(`${root}/vercel.json`, 'utf8')) as { crons: Array<{ path: string }> }
    const paths = vercel.crons.map((cron) => cron.path)
    expect(paths).not.toContain('/api/internal/inbound-mail/cron?environment=test')
    expect(paths).toContain('/api/internal/inbound-mail/cron?environment=production')
    expect(paths).toContain('/api/cron/ediel/drift-alarms?environment=production')
    expect(paths.filter((path) => path.startsWith('/api/cron/ediel/drift-alarms'))).toHaveLength(1)
  })
})
