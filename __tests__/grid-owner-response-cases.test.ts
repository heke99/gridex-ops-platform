import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import CustomerCases from '@/components/admin/cases/CustomerCases'
import { ROLE_PERMISSION_PROFILES } from '@/lib/admin/accessModel'
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { createInboundOverdueTasks } from '@/lib/inbound-mail/inboundOverdueMonitor'
import { installJourneyMigrations } from './helpers/collection13Journey'
import { buildCancellationProspectiveZ04 } from '@/scripts/helpers/ediel-cancellation-prospective-source-2ea'
import { gridex, NETWORK, smtpEnvironment } from './helpers/supplyReceptionStack'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { agentChain, principals, receive } from './helpers/agentSupplyChain'

const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore, headers: async () => new Headers() }))

const sentAt = '2026-11-02T09:00:00Z'
const stack = createNativeRestStack()
const chain = agentChain(stack, { start: '2026-11-30', end: '2026-12-02' }, 'internal_drafts')
type Account = Awaited<ReturnType<typeof chain.switchIn>>
async function rows<T = Record<string, unknown>>(sql: string, values: unknown[] = []) {
  return (await stack.db().query<T>(sql, values)).rows
}

beforeAll(async () => {
  vi.stubGlobal('React', React)
  for (const [k,v] of Object.entries(smtpEnvironment)) vi.stubEnv(k, v)
  let now = Date.parse('2026-11-20T08:00:00Z')
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => ++now)
  try {
    await chain.start({ journey: true })
  } finally { clock.mockRestore() }
  await installJourneyMigrations(stack.db())
  await stack.db().exec('grant usage on schema extensions to service_role; grant usage on schema auth to service_role')
}, 300_000)

afterAll(async () => {
  await stack.stop()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  expect(delivery).not.toHaveBeenCalled()
})

async function card(a: Account) {
  const view = await CustomerCases({ companyId: a.c.id, customerId: a.customer, actorUserId: a.c.actor,
    isPlatformAdmin: false, permissions: ROLE_PERMISSION_PROFILES.company_admin.permissions })
  const html = renderToStaticMarkup(view)
  const result = html.slice(html.indexOf('</form>')).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')
  expect(html).not.toContain('Ärendena kunde inte läsas')
  return result
}

async function newAnswer(a: Account, point: string) {
  const c = a.c
  const wire = buildCancellationProspectiveZ04({ external: point, receiver: NETWORK, sender: c.ediel, brpEdielId: c.brp,
    customerIdentity: { id: a.identity }, gridAreaCode: 'TES', caseReference: a.li, requestedStartDate: a.start })
    .replace('+' + c.ediel + ':14+', '+' + gridex.ediel + ':14+')
  const id = await receive(stack.db(), c, wire, 'Z04')
  await processInboundEdielMessage({ actorUserId: c.actor, edielMessageId: id })
  expect(await rows('select status from ediel_messages where id=$1 and company_id=$2', [id, c.id])).toEqual([{ status: 'validated' }])
}

it.each([
  ['nej', 0], ['sent', 1], ['dubbelt', 2], ['uteblivet', 3], ['fel anläggning', 0],
] as const)('Nätägarsvar från skickat byte till kundkortet, %s', async (path, index) => {
  const c = principals[index]
  stack.signIn(c.actor, c.id)
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(new Date(sentAt))
    const a = await chain.switchIn(c, path === 'fel anläggning' ? 'extra' : 'regular')
    await rows(`update outbound_requests set message_code='Z03', message_family='PRODAT', sent_at=$3
      where company_id=$1 and id=$2`, [c.id, a.request, sentAt])
    expect(await card(a)).toContain('Nätägaren ska svara.')
    if (path === 'nej') await chain.gridRefusal(a)
    if (path === 'sent' || path === 'uteblivet') {
      await rows(`update outbound_requests set status='application_accepted',acknowledged_at=sent_at
        where company_id=$1 and id=$2`, [c.id, a.request])
      for (const [checkedAt, z04Overdue] of [['2026-11-05T22:59:59Z', 0], ['2026-11-06T00:00:00Z', 1], ['2026-11-06T00:01:00Z', 0]] as const) {
        vi.setSystemTime(new Date(checkedAt))
        expect(await createInboundOverdueTasks({ checkedAt })).toMatchObject({ z04Overdue, failedWrites: 0 })
      }
      const overdue = await card(a)
      expect(overdue).toContain('Behöver åtgärd (1)')
      expect(overdue).toContain('Kontakta nätägaren. Svaret på anmälan är försenat.')
      expect(overdue).not.toContain('skicka igen')
    }
    vi.setSystemTime(new Date('2026-12-10T10:00:00Z'))
    if (path === 'fel anläggning') await newAnswer(a, '735999888000000123')
    if (path === 'sent' || path === 'dubbelt') {
      const period = await chain.stageActivation(a)
      if (path === 'dubbelt') {
        const [message] = await rows<{wire: string; id: string; ref: string}>(`select raw_payload wire, id, interchange_reference ref from ediel_messages
          where id=(select source_message_id from customer_supply_periods where id=$1)`, [period])
        // Samma kuvert, omkörning av originalet, samma BGM i nytt kuvert, sedan ett nytt besked om samma byte.
        await expect(receive(stack.db(), c, message.wire, 'Z04')).rejects.toMatchObject({ code: '23505', constraint: 'ux_ediel_inbound_interchange_message' })
        await processInboundEdielMessage({ actorUserId: c.actor, edielMessageId: message.id })
        const resend = await receive(stack.db(), c, message.wire.replaceAll(message.ref, 'RESEND95'), 'Z04')
        await processInboundEdielMessage({ actorUserId: c.actor, edielMessageId: resend })
        await newAnswer(a, a.point)
        expect(await rows(`select id from customer_supply_periods where company_id=$1 and source_switch_request_id=$2
          and source_message_id=$3`, [c.id, a.switchId, message.id])).toEqual([{ id: period }])
      }
    }
    const outcome = await card(a)
    expect(outcome).not.toContain('utskicket kom inte iväg')
    const periods = await rows('select id from customer_supply_periods where company_id=$1 and source_switch_request_id=$2', [c.id, a.switchId])
    if (path === 'sent' || path === 'dubbelt') {
      expect(periods).toHaveLength(1)
      expect(outcome).toContain('Accepterad')
      expect(outcome).toContain('Systemet går vidare av sig självt.')
      expect(outcome).not.toContain('Kontakta nätägaren')
      expect(outcome).toContain('Behöver åtgärd (0)')
      if (path === 'sent') {
        expect(outcome).toContain('Svar har kommit')
        expect(outcome).toContain('Nätägarens svar kom efter fristen')
      }
    } else {
      expect(periods).toHaveLength(0)
      if (path === 'nej') {
        expect(outcome).toContain('Nätägaren nekade')
        expect(outcome).toContain('Felaktigt Sekvensnummer 4')
        expect(outcome).toContain('Rätta uppgiften och anmäl bytet igen.')
      } else {
        expect(outcome).toContain('Nätägaren ska svara.')
        expect(outcome).not.toContain('Accepterad')
        if (path === 'uteblivet') {
          expect(outcome).toContain('Kontakta nätägaren. Svaret på anmälan är försenat.')
          // En avslutad uppföljning är varken ett nytt skick eller en bekräftelse av bytet.
          expect(await rows(`update customer_operation_tasks set status='done', resolved_at=now()
            where company_id=$1 and customer_id=$2 and task_type='ediel_z04_overdue' and metadata->>'sourceId'=$3
            returning id`, [c.id, a.customer, a.request])).toHaveLength(1)
          const afterFollowup = await card(a)
          expect(afterFollowup).toContain('Nätägaren ska svara.')
          expect(afterFollowup).not.toContain('skicka igen')
        }
      }
    }
  } finally { vi.useRealTimers() }
}, 120_000)
