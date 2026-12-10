// ediel-s4: SMTP-strypning per motpart (kvittenser undantas), larm vid global From i produktion, gallring med golv och tak
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  calls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  buckets: new Map<string, number>(),
  error: null as unknown,
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: (name: string, args: Record<string, unknown>) => {
      db.calls.push({ name, args })
      if (db.error) return Promise.resolve({ data: null, error: db.error })
      if (name === 'gridex_take_ediel_smtp_token_v1') {
        // Simple in-memory bucket without refill, keyed like the SQL primary key.
        const key = `${args.p_company_id}|${args.p_counterparty}|${args.p_environment}`
        const left = db.buckets.get(key) ?? Number(args.p_capacity)
        if (left < 1) return Promise.resolve({ data: false, error: null })
        db.buckets.set(key, left - 1)
        return Promise.resolve({ data: true, error: null })
      }
      if (name === 'gridex_purge_ediel_operational_logs_v1') return Promise.resolve({ data: 4, error: null })
      return Promise.resolve({ data: 'created', error: null })
    },
  },
}))

import { EDIEL_SMTP_THROTTLE, EDIEL_SMTP_THROTTLED, edielSmtpCounterparty, isThrottleExemptEdielResponse, takeEdielSmtpToken } from '@/lib/ediel/transport/smtpThrottle'
import { raiseSmtpFromFallbackAlarm } from '@/lib/ediel/transport/smtpFromMailbox'
import { EDIEL_OPERATIONAL_RETENTION_BOUNDS, edielRetentionDays, purgeEdielOperationalLogs } from '@/lib/ediel/retention/operationalLogRetention'

const prodat = { company_id: 'company-a', environment: 'production', message_family: 'PRODAT', receiver_ediel_id: '12345', receiver_email: 'x@motpart.se' }

beforeEach(() => { db.calls = []; db.buckets.clear(); db.error = null })

describe('Steg 4: SMTP throttle per counterparty', () => {
  it('throttles a counterparty after its burst and keeps other counterparties and companies independent', async () => {
    for (let index = 0; index < EDIEL_SMTP_THROTTLE.capacity; index += 1) {
      expect(await takeEdielSmtpToken(prodat)).toEqual({ allowed: true, reason: 'token' })
    }
    expect(await takeEdielSmtpToken(prodat)).toEqual({ allowed: false, reason: EDIEL_SMTP_THROTTLED })
    expect(await takeEdielSmtpToken({ ...prodat, receiver_ediel_id: '99999' })).toMatchObject({ allowed: true })
    expect(await takeEdielSmtpToken({ ...prodat, company_id: 'company-b' })).toMatchObject({ allowed: true })
    expect(await takeEdielSmtpToken({ ...prodat, environment: 'test' })).toMatchObject({ allowed: true })
  })

  it.each(['CONTRL', 'APERAK', 'UTILTS_ERR'])('never throttles a %s receipt, so the 30-minute deadline holds', async (family) => {
    for (let index = 0; index <= EDIEL_SMTP_THROTTLE.capacity; index += 1) await takeEdielSmtpToken(prodat)
    expect(await takeEdielSmtpToken({ ...prodat, message_family: family })).toEqual({ allowed: true, reason: 'receipt_exempt' })
    expect(db.calls.filter((call) => call.args.p_counterparty === 'ediel:12345')).toHaveLength(EDIEL_SMTP_THROTTLE.capacity + 1)
  })

  it('exempts a UTILTS stored with message_code ERR before any scope check or RPC', async () => {
    db.error = { message: 'down' }
    expect(await takeEdielSmtpToken({ message_family: 'UTILTS', message_code: 'ERR', company_id: null, receiver_ediel_id: null }))
      .toEqual({ allowed: true, reason: 'receipt_exempt' })
    expect(db.calls).toEqual([])
    expect(isThrottleExemptEdielResponse({ message_family: 'UTILTS', message_code: 'E66' })).toBe(false)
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
    await expect(purgeEdielOperationalLogs({ now: new Date('2026-12-08T12:00:00Z') })).resolves.toEqual({ ediel_inbound_poll_runs: 4, ediel_drift_alarms_resolved: 4 })
    expect(db.calls.map((call) => [call.args.p_retention_class, call.args.p_retention_days])).toEqual([
      ['ediel_inbound_poll_runs', 400], ['ediel_drift_alarms_resolved', 1096],
    ])
  })

  it('never sends an out-of-bounds request to the database', async () => {
    await expect(purgeEdielOperationalLogs({ days: { ediel_drift_alarms_resolved: 30 } })).rejects.toThrow(/outside_bounds/)
  })
})
