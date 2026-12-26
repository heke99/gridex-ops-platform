// r4456: 6.3, NY.54, SV.04, TR.08
// Hämtning och utkorg varannan minut. T 24-A-7 s. 12: CONTRL normalt inom 3 minuter från att filen kom till konverteraren.
import { expect, it, vi } from 'vitest'
import { crons } from '../vercel.json'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
import { maxDuration as inboundMaximum } from '@/app/api/internal/inbound-mail/cron/route'
import { maxDuration as outboxMaximum } from '@/app/api/ediel/outbox/process/route'
import { EDIEL_OUTBOX_SCHEDULED_BUDGET_MS } from '@/lib/ediel/outbox/drainEdielOutbox'
import { IMAP_BUSINESS_RECEIPT_PENDING, nextEdielImapRetry } from '@/lib/inbound-mail/edielImapScan'
import { edielMailboxLeaseMs, isEdielMailboxDueForPolling } from '@/lib/inbound-mail/edielMailboxPoller.part-1'
import { EDIEL_INBOUND_STALE_JOB_MINUTES } from '@/lib/inbound-mail/edielMailboxPoller.part-2'

const schedule = (path: string) => crons.find(own => own.path === path)?.schedule
const minutes = (expression: string) => {
  const [, from, to, step] = /^(\d+)-(\d+)\/(\d+) \* \* \* \*$/.exec(expression)!.map(Number)
  return Array.from({ length: 60 }, (_, minute) => minute).filter(minute => minute >= from && minute <= to && (minute - from) % step === 0)
}
const inbound = minutes(schedule('/api/internal/inbound-mail/cron?environment=production')!)
const outbox = minutes(schedule('/api/ediel/outbox/process')!)

it('hämtar varannan minut och sänder minuten efter', () => {
  expect(inbound).toEqual(Array.from({ length: 30 }, (_, i) => i * 2))
  expect(outbox).toEqual(inbound.map(minute => minute + 1))
  // 720 körningar per dygn i stället för 288 för vart och ett av de två jobben.
  expect([inbound.length * 24, outbox.length * 24]).toEqual([720, 720])
})
it('de nattliga jobben och kontrollen minut 17 har samma tider som förut', () => {
  expect(crons.filter(own => /^17 |^\d+ [12] /.test(own.schedule)).map(own => [own.path, own.schedule])).toEqual([
    ['/api/cron/ediel/actor-readiness?mode=full', '25 2 * * *'], ['/api/cron/ediel/actor-readiness?mode=gates', '17 * * * *'], ['/api/internal/system/health', '35 2 * * *'],
    ['/api/cron/gdpr/customer-data-purge', '40 1 * * *'], ['/api/cron/gdpr/ai-retention', '45 1 * * *'], ['/api/cron/gdpr/portal-retention', '50 1 * * *']])
})
it('brevlådan läses vid varje start även när förra körningen började några sekunder sent', () => {
  const mailbox = { locked_at: null, last_polled_at: '2027-04-01T06:00:20.000Z', poll_interval_minutes: 1 }
  expect(isEdielMailboxDueForPolling(mailbox, { nowMs: Date.parse('2027-04-01T06:02:01.000Z') })).toBe(true)
  // Med den gamla inställningen hoppades körningar över.
  expect(isEdielMailboxDueForPolling({ ...mailbox, poll_interval_minutes: 5 }, { nowMs: Date.parse('2027-04-01T06:05:01.000Z') })).toBe(false)
})
it('en körning som pågår stänger ute nästa från brevlådan, och en som dog gör det högst två minuter', () => {
  const now = Date.parse('2027-04-01T06:04:00.000Z')
  const own = { locked_at: '2027-04-01T06:00:00.000Z', last_polled_at: '2027-04-01T06:00:00.000Z', poll_interval_minutes: 1 }
  expect(isEdielMailboxDueForPolling({ ...own, lock_heartbeat_at: '2027-04-01T06:03:45.000Z' }, { nowMs: now })).toBe(false)
  expect(isEdielMailboxDueForPolling({ ...own, lock_heartbeat_at: '2027-04-01T06:01:59.000Z' }, { nowMs: now })).toBe(true)
  expect(edielMailboxLeaseMs()).toBeLessThanOrEqual(120_000)
})
it('ett mejl eller jobb som en körning håller tas av en annan först när den första säkert är slut', () => {
  vi.useFakeTimers({ now: Date.parse('2027-04-01T06:00:00.000Z') })
  try {
    const retry = nextEdielImapRetry(undefined, IMAP_BUSINESS_RECEIPT_PENDING)
    expect(Date.parse(retry.nextAttemptAt!) - Date.now()).toBeGreaterThanOrEqual(inboundMaximum * 1000)
  } finally { vi.useRealTimers() }
  expect(EDIEL_INBOUND_STALE_JOB_MINUTES * 60).toBeGreaterThan(inboundMaximum)
  // Tiden räcker till ett försök till inom fristen på 30 minuter.
  expect(EDIEL_INBOUND_STALE_JOB_MINUTES).toBeLessThan(10)
})
it('utkorgen börjar inget nytt meddelande när nästa körning startar', () => {
  expect(EDIEL_OUTBOX_SCHEDULED_BUDGET_MS).toBeLessThan(120_000)
  expect(EDIEL_OUTBOX_SCHEDULED_BUDGET_MS / 1000).toBeLessThan(outboxMaximum)
})
