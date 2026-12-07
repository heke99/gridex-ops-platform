// scenario: E20
// Owned native stack only. The product queues a real Z03 for a supplier switch and its outbox worker
// (processEdielOutbox -> sendOutboxItem) hands it to SMTP; the SMTP DATA phase times out. The worker must
// record its own uncertain transport outcome, never send the same original again on its own, keep the one
// existing switch case, and the customer must see a company-side "in progress" state rather than a request
// to apply again.
import { expect, it, vi } from 'vitest'
const smtp = vi.hoisted(() => ({ calls: 0 }))
vi.mock('server-only', () => ({}))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({
  sendMail: async () => { smtp.calls++; throw Object.assign(new Error('Synthetic DATA timeout'), { code: 'ETIMEDOUT', command: 'DATA' }) },
  verify: async () => true, close: () => undefined,
}) } }))
import { processEdielOutbox } from '@/lib/ediel/outbox/processEdielOutbox'
import { buildPortalSiteSupplyStatuses } from '@/lib/customer-portal/status'
import { seedNormalSwitchNativeFixture, futureNativeSupplyDate, nativeSql as sql, literal } from './helpers/ediel-normal-switch-native-fixture'

it('E20 SMTP timeout mid-send is recorded as delivery_uncertain, never resent automatically, and the customer keeps the same case', async () => {
  for (const [k, v] of Object.entries({ EDIEL_SHARED_MAILBOX_ADDRESS: 'synthetic@example.invalid', EDIEL_APP_DKIM_ENABLED: 'false', EMAIL_PROVIDER: 'resend',
    EDIEL_SMTP_FROM: 'synthetic@example.invalid', EDIEL_SMTP_USER: 'synthetic@example.invalid', EDIEL_SMTP_PASS: 'synthetic-only', EDIEL_EMAIL_PROVIDER: 'strato' })) vi.stubEnv(k, v)
  const f = await seedNormalSwitchNativeFixture({ requestedStartDate: futureNativeSupplyDate() })
  const state = () => sql<{ outbox: Array<{ status: string; err: string | null; attempts: number }>; message: string; switches: Array<{ id: string; status: string }>; attempts: Array<string | null> }>(`SELECT jsonb_build_object(
    'outbox',(SELECT coalesce(jsonb_agg(jsonb_build_object('status',status,'err',last_error,'attempts',send_attempt_count)),'[]') FROM public.ediel_outbox WHERE company_id=${literal(f.companyId)} AND ediel_message_id=${literal(f.originalZ03.id)}),
    'message',(SELECT status FROM public.ediel_messages WHERE id=${literal(f.originalZ03.id)}),
    'switches',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'status',status)),'[]') FROM public.supplier_switch_requests WHERE company_id=${literal(f.companyId)} AND customer_id=${literal(f.customerId)}),
    'attempts',(SELECT coalesce(jsonb_agg(classification),'[]') FROM gridex_ediel_transport.attempts WHERE company_id=${literal(f.companyId)} AND message_id=${literal(f.originalZ03.id)}))`)
  const before = state()
  expect(before.switches).toEqual([{ id: f.switchId, status: expect.any(String) }])

  const first = await processEdielOutbox({ actorUserId: f.actorUserId, companyId: f.companyId, environment: 'test', limit: 1 })
  expect(first.results).toMatchObject([{ status: 'delivery_uncertain' }])
  expect(smtp.calls).toBe(1)
  const afterTimeout = state()
  expect(afterTimeout.outbox).toMatchObject([{ status: 'delivery_uncertain', err: expect.stringContaining('delivery_uncertain_after_smtp_send') }])
  expect(afterTimeout.message).not.toBe('sent')
  expect(afterTimeout.attempts).not.toContain('accepted')
  // The one existing switch case is kept, unchanged; no new request was created.
  expect(afterTimeout.switches).toEqual(before.switches)

  // The worker does not send the same original again on its own.
  const again = await processEdielOutbox({ actorUserId: f.actorUserId, companyId: f.companyId, environment: 'test', limit: 5 })
  expect(again.results.some(result => result.status === 'sent')).toBe(false)
  expect(smtp.calls).toBe(1)
  expect(state()).toEqual(afterTimeout)

  // Customer view of the same rows: company-side progress on the same site, no request to apply again.
  const rows = sql<{ sites: Record<string, unknown>[]; points: Record<string, unknown>[]; switches: Record<string, unknown>[]; periods: Record<string, unknown>[] }>(`SELECT jsonb_build_object(
    'sites',(SELECT coalesce(jsonb_agg(to_jsonb(s)),'[]') FROM public.customer_sites s WHERE company_id=${literal(f.companyId)} AND customer_id=${literal(f.customerId)}),
    'points',(SELECT coalesce(jsonb_agg(to_jsonb(p)),'[]') FROM public.metering_points p WHERE company_id=${literal(f.companyId)} AND id=${literal(f.pointId)}),
    'switches',(SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.supplier_switch_requests r WHERE company_id=${literal(f.companyId)} AND customer_id=${literal(f.customerId)}),
    'periods',(SELECT coalesce(jsonb_agg(to_jsonb(p)),'[]') FROM public.customer_supply_periods p WHERE company_id=${literal(f.companyId)} AND customer_id=${literal(f.customerId)}))`)
  const statuses = buildPortalSiteSupplyStatuses({ companyId: f.companyId, customerIds: [f.customerId], sites: rows.sites, meteringPoints: rows.points,
    switchRequests: rows.switches, supplyPeriods: rows.periods })
  // The switch case stays in its pre-answer state ('prepared'); the portal has no customer text for that state and
  // therefore shows no card for the site: in particular no failure, no customer action and no request to apply again.
  // (A dedicated "Vi kontrollerar leveransstarten" text is the open target-picture improvement, not asserted here.)
  expect(afterTimeout.switches.map(row => row.status)).toEqual(['prepared'])
  for (const status of statuses.filter(row => row.site_id === f.siteId)) {
    expect(status.responsible).not.toBe('customer')
    expect(['needs_followup', 'rejected', 'move_cancelled']).not.toContain(status.state)
  }
  expect(statuses.filter(row => row.responsible === 'customer')).toEqual([])
}, 300_000)
