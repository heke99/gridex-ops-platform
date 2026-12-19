// scenario: EDIEL03.05 (active deadline sweep, controlled clock, injected audit-write failure).
// Real local PostgreSQL through the product's own checkAckDeadlines. The SLA timer is service-role seeded on the product's
// normal-switch original (the timer owner is outside this scenario); the clock is the sweep's own `now` argument.
import {afterEach, describe, expect, it, vi} from 'vitest'
vi.mock('server-only', () => ({}))
import * as events from '@/lib/ediel/db'
import {checkAckDeadlines} from '@/lib/ediel/sla/checkAckDeadlines'
import {seedNormalSwitchNativeFixture, futureNativeSupplyDate, nativeSql as sql, literal} from './helpers/ediel-normal-switch-native-fixture'

type Fixture = Awaited<ReturnType<typeof seedNormalSwitchNativeFixture>>
vi.stubEnv('EMAIL_PROVIDER', 'resend')
const NOW = '2026-12-02T12:00:00.000Z'
afterEach(() => { sql(`DROP TRIGGER IF EXISTS natmail_fail_event ON public.ediel_message_events; DROP FUNCTION IF EXISTS public.natmail_fail_event(); SELECT to_jsonb(true)`) })

async function seedOverdue(): Promise<{f: Fixture; timerId: string}> {
  const f = await seedNormalSwitchNativeFixture({requestedStartDate: futureNativeSupplyDate()})
  const timerId = sql<string>(`INSERT INTO public.ediel_sla_timers(company_id,ediel_message_id,timer_type,status,due_at,warning_at,critical_at,payload,created_by)
    VALUES(${literal(f.companyId)},${literal(f.originalZ03.id)},'contrl_due','open',${literal(NOW)}::timestamptz-interval '1 hour',
      ${literal(NOW)}::timestamptz-interval '3 hours',${literal(NOW)}::timestamptz-interval '2 hours','{}'::jsonb,${literal(f.actorUserId)}) RETURNING to_jsonb(id)`)
  return {f, timerId}
}
const timer = (id: string) => sql<{status: string; payload: Record<string, unknown>}>(`SELECT to_jsonb(t) FROM public.ediel_sla_timers t WHERE id=${literal(id)}`)
const slaEvents = (f: Fixture) => sql<number>(`SELECT to_jsonb(count(*)) FROM public.ediel_message_events WHERE ediel_message_id=${literal(f.originalZ03.id)} AND message LIKE 'Ediel SLA timer is now expired%'`)
const sweep = (f: Fixture, now = NOW) => checkAckDeadlines({actorUserId: f.actorUserId, companyId: f.companyId, now})

describe('EDIEL03.05 deadline sweep', () => {
  it('expiry persists the expired status and exactly one review event; a repeated sweep adds nothing', async () => {
    const {f, timerId} = await seedOverdue()
    expect(await sweep(f)).toMatchObject({expired: 1, updated: 1, readFailures: []})
    expect(timer(timerId).status).toBe('expired')
    expect(slaEvents(f)).toBe(1)
    expect(await sweep(f)).toMatchObject({expired: 0, updated: 0})
    expect(slaEvents(f)).toBe(1)
  })

  it('timers are judged on the supplied clock only: before the warning point nothing changes, after it the status steps warning -> critical -> expired', async () => {
    const {f, timerId} = await seedOverdue()
    sql(`UPDATE public.ediel_sla_timers SET due_at=${literal(NOW)}::timestamptz+interval '3 hours',warning_at=${literal(NOW)}::timestamptz+interval '1 hour',critical_at=${literal(NOW)}::timestamptz+interval '2 hours' WHERE id=${literal(timerId)}; SELECT to_jsonb(true)`)
    expect(await sweep(f)).toMatchObject({updated: 0}); expect(timer(timerId).status).toBe('open')
    expect(await sweep(f, '2026-12-02T13:30:00.000Z')).toMatchObject({warning: 1}); expect(timer(timerId).status).toBe('warning')
    expect(await sweep(f, '2026-12-02T14:30:00.000Z')).toMatchObject({critical: 1}); expect(timer(timerId).status).toBe('critical')
    expect(await sweep(f, '2026-12-02T15:30:00.000Z')).toMatchObject({expired: 1}); expect(timer(timerId).status).toBe('expired')
  })

  it('two concurrent recoveries return the same persisted expiry for this tenant and timer', async () => {
    const {f, timerId} = await seedOverdue()
    sql(`UPDATE public.ediel_sla_timers SET status='expired' WHERE id=${literal(timerId)} RETURNING to_jsonb(id)`)
    expect(slaEvents(f)).toBe(0)

    // Both sweeps must see missing history before either real INSERT can run.
    const write = events.createEdielMessageEvent
    const ids: string[] = []
    let attempts = 0
    let release!: () => void
    let timeout!: ReturnType<typeof setTimeout>
    let timedOut = false
    const bothReady = new Promise<void>(resolve => {
      release = resolve
      timeout = setTimeout(() => { timedOut = true; resolve() }, 15_000)
    })
    const spy = vi.spyOn(events, 'createEdielMessageEvent').mockImplementation(async input => {
      if (input.edielMessageId !== f.originalZ03.id || input.payload?.timerId !== timerId) return write(input)
      attempts++
      if (attempts === 2) release()
      await bothReady
      const event = await write(input)
      ids.push(event.id)
      return event
    })
    try {
      const results = await Promise.allSettled([sweep(f), sweep(f)])
      for (const result of results) {
        if (result.status === 'rejected') throw result.reason
        expect(result.value).toMatchObject({expired: 0, updated: 0, readFailures: []})
        expect(result.value.historyFailures).toBeUndefined()
      }
    } finally {
      clearTimeout(timeout)
      spy.mockRestore()
    }
    expect(timedOut).toBe(false)
    expect(attempts).toBe(2)
    expect(ids).toHaveLength(2)
    expect(ids[0]).toBe(ids[1])
    expect(ids[0]).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
    const persisted = sql<string[]>(`SELECT coalesce(jsonb_agg(e.id), '[]'::jsonb)
      FROM public.ediel_message_events e JOIN public.ediel_sla_timers t
        ON e.company_id=t.company_id AND e.ediel_message_id=t.ediel_message_id
      WHERE t.id=${literal(timerId)} AND t.company_id=${literal(f.companyId)} AND t.ediel_message_id=${literal(f.originalZ03.id)}
        AND e.event_type='manual_note' AND e.event_status='error' AND e.event_payload->>'status'='expired'
        AND e.event_payload->>'timerId'=t.id::text AND e.event_payload->>'timerType'=t.timer_type
        AND (e.event_payload->>'dueAt')::timestamptz=t.due_at`)
    expect(persisted).toEqual([ids[0]])
    expect((await sweep(f)).historyFailures).toBeUndefined()
    expect(slaEvents(f)).toBe(1)
  })

  it('a transient audit-write failure at expiry is recovered by a later sweep: the review event exists exactly once (F3)', async () => {
    const {f, timerId} = await seedOverdue()
    sql(`CREATE FUNCTION public.natmail_fail_event() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN
        IF NEW.ediel_message_id='${f.originalZ03.id}' AND NEW.message LIKE 'Ediel SLA timer is now%' THEN RAISE EXCEPTION 'natmail_injected_audit_write_failure' USING ERRCODE='XX001'; END IF; RETURN NEW; END $f$;
      CREATE TRIGGER natmail_fail_event BEFORE INSERT ON public.ediel_message_events FOR EACH ROW EXECUTE FUNCTION public.natmail_fail_event(); SELECT to_jsonb(true)`)
    await sweep(f)
    expect(timer(timerId).status).toBe('expired') // the status is already durable ...
    expect(slaEvents(f)).toBe(0)                  // ... but its review event was lost
    sql(`DROP TRIGGER natmail_fail_event ON public.ediel_message_events; SELECT to_jsonb(true)`)
    await sweep(f)
    expect(slaEvents(f)).toBe(1)
    await sweep(f)
    expect(slaEvents(f)).toBe(1) // recovered exactly once
  })
})
