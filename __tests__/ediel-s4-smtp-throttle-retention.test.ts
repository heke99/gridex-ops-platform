// ediel-s4: SMTP-strypning per motpart (kvittenser undantas), larm vid global From i produktion, gallring med golv och tak
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  calls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  buckets: new Map<string, number>(),
  error: null as unknown,
  capacity: 60,
  adminResult: null as unknown,
  answer: null as { value: unknown } | null,
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: (name: string, args: Record<string, unknown>) => {
      db.calls.push({ name, args })
      if (db.error) return Promise.resolve({ data: null, error: db.error })
      if (name === 'gridex_take_ediel_smtp_token_v1') {
        if (db.answer) return Promise.resolve({ data: db.answer.value, error: null })
        // In-memory bucket without refill, keyed like the SQL primary key. The
        // limit is the database's: the application sends no capacity.
        const key = `${args.p_company_id}|${args.p_counterparty}|${args.p_environment}`
        const left = db.buckets.get(key) ?? db.capacity
        if (left < 1) return Promise.resolve({ data: { allowed: false, retryAfterSeconds: 5, capacity: db.capacity }, error: null })
        db.buckets.set(key, left - 1)
        return Promise.resolve({ data: { allowed: true, retryAfterSeconds: 0, capacity: db.capacity }, error: null })
      }
      if (name === 'ediel_admin_set_smtp_throttle_limit_v1') return Promise.resolve({ data: db.adminResult, error: null })
      if (name === 'gridex_purge_ediel_operational_logs_v1') return Promise.resolve({ data: 4, error: null })
      return Promise.resolve({ data: 'created', error: null })
    },
  },
}))

import { adminSetEdielSmtpThrottleLimit, EDIEL_SMTP_THROTTLE_CEILING, EDIEL_SMTP_THROTTLE_PLATFORM_DEFAULT, EDIEL_SMTP_THROTTLED, edielSmtpCounterparty, takeEdielSmtpToken } from '@/lib/ediel/transport/smtpThrottle'
import { isPrescribedEdielResponse } from '@/lib/ediel/prescribedResponse'
import { raiseSmtpFromFallbackAlarm } from '@/lib/ediel/transport/smtpFromMailbox'
import { EDIEL_OPERATIONAL_RETENTION_BOUNDS, edielRetentionDays, purgeEdielOperationalLogs } from '@/lib/ediel/retention/operationalLogRetention'

const prodat = { company_id: 'company-a', environment: 'production', message_family: 'PRODAT', receiver_ediel_id: '12345', receiver_email: 'x@motpart.se' }

beforeEach(() => { db.calls = []; db.buckets.clear(); db.error = null; db.capacity = 60; db.adminResult = null; db.answer = null })

describe('Steg 4: SMTP throttle per counterparty', () => {
  it('throttles a counterparty after its burst and keeps other counterparties and companies independent', async () => {
    for (let index = 0; index < db.capacity; index += 1) {
      expect(await takeEdielSmtpToken(prodat)).toEqual({ allowed: true, reason: 'token' })
    }
    expect(await takeEdielSmtpToken(prodat)).toEqual({ allowed: false, reason: EDIEL_SMTP_THROTTLED, retryAfterSeconds: 5 })
    expect(await takeEdielSmtpToken({ ...prodat, receiver_ediel_id: '99999' })).toMatchObject({ allowed: true })
    expect(await takeEdielSmtpToken({ ...prodat, company_id: 'company-b' })).toMatchObject({ allowed: true })
    expect(await takeEdielSmtpToken({ ...prodat, environment: 'test' })).toMatchObject({ allowed: true })
  })

  it('sends no limit of its own: the database owns the limit, and the outbox row is named for the wait', async () => {
    const now = new Date('2026-12-10T12:00:00Z')
    await takeEdielSmtpToken(prodat, { outboxId: 'outbox-1', now })
    await takeEdielSmtpToken(prodat)
    expect(db.calls.map((call) => call.args)).toEqual([
      { p_company_id: 'company-a', p_counterparty: 'ediel:12345', p_environment: 'production', p_outbox_id: 'outbox-1', p_now: now.toISOString() },
      { p_company_id: 'company-a', p_counterparty: 'ediel:12345', p_environment: 'production', p_outbox_id: null, p_now: expect.any(String) },
    ])
    expect(EDIEL_SMTP_THROTTLE_PLATFORM_DEFAULT).toEqual({ capacity: 60, refillPerMinute: 30 })
  })

  it('a configured higher limit lets more through without a code change', async () => {
    db.capacity = 200
    for (let index = 0; index < 200; index += 1) expect((await takeEdielSmtpToken(prodat)).allowed).toBe(true)
    expect((await takeEdielSmtpToken(prodat)).allowed).toBe(false)
  })

  it.each([true, false, null, {}, { allowed: false }, { allowed: false, retryAfterSeconds: 0 }, { allowed: 'yes' }])('rejects an answer it cannot read instead of guessing: %j', async (answer) => {
    db.answer = { value: answer }
    await expect(takeEdielSmtpToken(prodat)).rejects.toThrow('ediel_smtp_throttle_invalid_response')
  })

  it.each(['CONTRL', 'APERAK', 'UTILTS_ERR'])('never throttles a %s receipt, so the 30-minute deadline holds', async (family) => {
    for (let index = 0; index <= db.capacity; index += 1) await takeEdielSmtpToken(prodat)
    expect(await takeEdielSmtpToken({ ...prodat, message_family: family })).toEqual({ allowed: true, reason: 'receipt_exempt' })
    expect(db.calls.filter((call) => call.args.p_counterparty === 'ediel:12345')).toHaveLength(db.capacity + 1)
  })

  it('exempts a UTILTS stored with message_code ERR before any scope check or RPC', async () => {
    db.error = { message: 'down' }
    expect(await takeEdielSmtpToken({ message_family: 'UTILTS', message_code: 'ERR', company_id: null, receiver_ediel_id: null }))
      .toEqual({ allowed: true, reason: 'receipt_exempt' })
    expect(db.calls).toEqual([])
    expect(isPrescribedEdielResponse({ message_family: 'UTILTS', message_code: 'E66' })).toBe(false)
  })

  it('fails closed on a missing scope or an unreadable bucket', async () => {
    await expect(takeEdielSmtpToken({ ...prodat, company_id: null })).rejects.toThrow('ediel_smtp_throttle_scope_missing')
    db.error = { message: 'down' }
    await expect(takeEdielSmtpToken(prodat)).rejects.toThrow('ediel_smtp_throttle_unavailable')
  })

  it('keys the counterparty by Ediel party, else by address', () => {
    expect(edielSmtpCounterparty(prodat)).toBe('ediel:12345')
    expect(edielSmtpCounterparty({ ...prodat, receiver_ediel_id: null })).toBe('email:x@motpart.se')
  })
})

describe('Steg 4: SMTP throttle limits are an admin action', () => {
  const companyId = '00000000-0000-4000-8000-000000000001', actorUserId = '00000000-0000-4000-8000-000000000002'
  const base = { companyId, actorUserId, environment: 'production' as const, reason: 'Hög volym mot motparten' }
  it('sets a counterparty override through the audited database function', async () => {
    db.adminResult = { companyId, environment: 'production', counterparty: 'ediel:12345', effective: { capacity: 120, refillPerMinute: 60, source: 'counterparty_override' } }
    const result = await adminSetEdielSmtpThrottleLimit({ ...base, counterparty: ' EDIEL:12345 ', limit: { capacity: 120, refillPerMinute: 60 } })
    expect(result.effective).toEqual({ capacity: 120, refillPerMinute: 60, source: 'counterparty_override' })
    expect(db.calls).toEqual([{ name: 'ediel_admin_set_smtp_throttle_limit_v1', args: { p_company_id: companyId, p_actor_user_id: actorUserId,
      p_environment: 'production', p_counterparty: 'ediel:12345', p_capacity: 120, p_refill_per_minute: 60, p_reason: 'Hög volym mot motparten' } }])
  })
  it('removes a row with a null limit so the next level applies', async () => {
    db.adminResult = { companyId, environment: 'production', counterparty: null, effective: { capacity: 60, refillPerMinute: 30, source: 'platform_default' } }
    await adminSetEdielSmtpThrottleLimit({ ...base, limit: null })
    expect(db.calls[0].args).toMatchObject({ p_counterparty: null, p_capacity: null, p_refill_per_minute: null })
  })
  it('never sends a limit above the ceiling, a malformed counterparty or a missing reason to the database', async () => {
    const over = EDIEL_SMTP_THROTTLE_CEILING.capacity + 1
    await expect(adminSetEdielSmtpThrottleLimit({ ...base, limit: { capacity: over, refillPerMinute: 30 } })).rejects.toThrow('outside_bounds')
    await expect(adminSetEdielSmtpThrottleLimit({ ...base, limit: { capacity: 60, refillPerMinute: 601 } })).rejects.toThrow('outside_bounds')
    await expect(adminSetEdielSmtpThrottleLimit({ ...base, limit: { capacity: 0, refillPerMinute: 30 } })).rejects.toThrow('outside_bounds')
    await expect(adminSetEdielSmtpThrottleLimit({ ...base, limit: { capacity: 1.5, refillPerMinute: 30 } })).rejects.toThrow('outside_bounds')
    await expect(adminSetEdielSmtpThrottleLimit({ ...base, counterparty: '12345', limit: null })).rejects.toThrow('limit_invalid')
    await expect(adminSetEdielSmtpThrottleLimit({ ...base, reason: ' ', limit: null })).rejects.toThrow('reason_required')
    await expect(adminSetEdielSmtpThrottleLimit({ ...base, companyId: 'x', limit: null })).rejects.toThrow('limit_invalid')
    expect(db.calls).toEqual([])
  })
  it('fails when the database does not confirm the effective limit', async () => {
    db.adminResult = {}
    await expect(adminSetEdielSmtpThrottleLimit({ ...base, limit: null })).rejects.toThrow('unconfirmed')
  })
})

describe('Steg 4: global From fallback raises an alarm in production', () => {
  it('raises smtp_from_fallback for a production send on the configured default', async () => {
    expect(await raiseSmtpFromFallbackAlarm({ id: 'm-1', ...prodat, sender_email: null }, { from: 'g@x.se', source: 'configured_default' })).toBe(true)
    expect(db.calls).toEqual([expect.objectContaining({ name: 'gridex_raise_ediel_drift_alarm_v1',
      args: expect.objectContaining({ p_company_id: 'company-a', p_alarm_kind: 'smtp_from_fallback', p_environment: 'production' }) })])
  })

  it('does not alarm for a mailbox address or in test', async () => {
    expect(await raiseSmtpFromFallbackAlarm(prodat, { from: 'a@x.se', source: 'message_mailbox' })).toBe(false)
    expect(await raiseSmtpFromFallbackAlarm({ ...prodat, environment: 'test' }, { from: 'g@x.se', source: 'configured_default' })).toBe(false)
    expect(db.calls).toEqual([])
  })
})

describe('Steg 4: Ediel retention has a floor and a ceiling', () => {
  it('rejects days below the floor or above the ceiling and defaults to the ceiling', () => {
    const bounds = EDIEL_OPERATIONAL_RETENTION_BOUNDS.ediel_inbound_poll_runs
    expect(edielRetentionDays('ediel_inbound_poll_runs')).toBe(bounds.ceilingDays)
    expect(edielRetentionDays('ediel_inbound_poll_runs', bounds.floorDays)).toBe(bounds.floorDays)
    expect(() => edielRetentionDays('ediel_inbound_poll_runs', bounds.floorDays - 1)).toThrow(/outside_bounds/)
    expect(() => edielRetentionDays('ediel_inbound_poll_runs', bounds.ceilingDays + 1)).toThrow(/outside_bounds/)
  })

  it('purges every class inside its bounds and reports the counts', async () => {
    await expect(purgeEdielOperationalLogs({ now: new Date('2026-12-08T12:00:00Z') })).resolves.toEqual({ ediel_inbound_poll_runs: 4, ediel_drift_alarms_resolved: 4, ediel_rule_log_measurements: 4 })
    expect(db.calls.map((call) => [call.args.p_retention_class, call.args.p_retention_days])).toEqual([
      ['ediel_inbound_poll_runs', 400], ['ediel_drift_alarms_resolved', 1096], ['ediel_rule_log_measurements', 400],
    ])
  })

  it('never sends an out-of-bounds request to the database', async () => {
    await expect(purgeEdielOperationalLogs({ days: { ediel_drift_alarms_resolved: 30 } })).rejects.toThrow(/outside_bounds/)
  })
})
