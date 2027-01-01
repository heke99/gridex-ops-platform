// r4456: 25.5, 25.8, 25.9, 24.6
import { applyForwardMigration } from './helpers/forwardMigration'
import { randomUUID } from 'node:crypto'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'
import { hourlyDayWire } from './helpers/agentMeterDay'
import { NETWORK, gridex } from './helpers/supplyReceptionStack'
import { provenGridOwner } from './helpers/provenGridOwner'
import { productionForm } from './helpers/r443ProductionForm'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { smtpEnvironment } from './helpers/supplyReceptionStack'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { agentChain, principals } from './helpers/agentSupplyChain'
const delivery = vi.hoisted(() =>
  vi.fn(async () => {
    throw new Error('external_delivery_forbidden')
  }),
)
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
const jobs = vi.hoisted(() => [] as Array<() => Promise<void>>)
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (job: () => Promise<void>) => jobs.push(job),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
// Klockan går framåt för varje mätvärde eller svar när provet begär det.
const slow = vi.hoisted(() => ({ value: 0, reply: 0, values: 0, stopAfter: 0, drafts: [] as string[] }))
const wait = (ms: number) => { if (ms) vi.setSystemTime(new Date(Date.now() + ms)) }
vi.mock('@/lib/billing/meterValueBillingMatcher', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/billing/meterValueBillingMatcher')>()
  return {
    ...actual,
    updateMeterValueBillingReadiness: async (input: Parameters<typeof actual.updateMeterValueBillingReadiness>[0]) => {
      if (slow.stopAfter && slow.values >= slow.stopAfter) throw new Error('interrupted_test_readiness')
      slow.values++
      wait(slow.value)
      return actual.updateMeterValueBillingReadiness(input)
    },
  }
})
vi.mock('@/lib/ediel/ack/prepareSourceAckDraft', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ediel/ack/prepareSourceAckDraft')>()
  return {
    ...actual,
    prepareSourceAckDraft: async (input: Parameters<typeof actual.prepareSourceAckDraft>[0]) => {
      if (slow.reply) slow.drafts.push(input.ackFamily)
      wait(slow.reply)
      return actual.prepareSourceAckDraft(input)
    },
  }
})
// Underlaget till värdena saknar godkännande när provet begär det.
const basis = vi.hoisted(() => ({ unqualified: false }))
vi.mock('@/lib/billing/sourceBasis', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/billing/sourceBasis')>()
  return {
    ...actual,
    loadQualifiedBillingValues: async (...input: Parameters<typeof actual.loadQualifiedBillingValues>) => {
      const values = await actual.loadQualifiedBillingValues(...input)
      if (basis.unqualified) for (const [id, row] of values) values.set(id, { ...row, billing_source_basis: { ...row.billing_source_basis as object, qualified: false } })
      return values
    },
  }
})
// Filen är kopplad till bolagets egen begäran (E73) när provet begär det.
const linked = vi.hoisted(() => ({ request: null as null | Record<string, unknown> }))
vi.mock('@/lib/ediel/flows/utiltsDataRequest.part-1', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ediel/flows/utiltsDataRequest.part-1')>()
  return {
    ...actual,
    linkInboundUtiltsMessageCanonically: async (input: Parameters<typeof actual.linkInboundUtiltsMessageCanonically>[0]) => {
      const links = await actual.linkInboundUtiltsMessageCanonically(input)
      return linked.request ? { ...links, requestReview: null, matchedDataRequest: linked.request as never } : links
    },
  }
})
const stack = createNativeRestStack()
const chain = agentChain(stack, { start: '2026-11-14', end: '2026-11-16' })
beforeAll(async () => {
  for (const [k, v] of Object.entries(smtpEnvironment)) vi.stubEnv(k, v)
  let installed = Date.parse('2026-11-20T08:00:00Z')
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => ++installed)
  try {
    await chain.start()
  } finally {
    clock.mockRestore()
  }
  await applyForwardMigration(stack.db(), '20270120588001_inbound_claim_order')
  await applyForwardMigration(stack.db(), '20270120596000_planned_move_out_history_need')
  await applyForwardMigration(stack.db(), '20270120600000_former_customer_billing_period')
  await applyForwardMigration(stack.db(), '20270120600001_e66_supply_observation')
  await applyForwardMigration(stack.db(), '20270120600002_e66_ownership_review')
  await applyForwardMigration(stack.db(), '20270120601000_e66_unknown_point')
  await applyForwardMigration(stack.db(), '20270120646001_e66_point_delivery')
  await applyForwardMigration(stack.db(), '20270120652001_e66_request_point_delivery')
  await applyForwardMigration(stack.db(), '20270120653001_e66_stuck_delivery_decisions')
  await applyForwardMigration(stack.db(), '20270120653101_e66_newer_file_other_period')
  await applyForwardMigration(stack.db(), '20270120653201_e66_reply_after_unrequested_file')
  await applyForwardMigration(stack.db(), '20270120654001_e66_series_outcomes')
  await applyForwardMigration(stack.db(), '20270120654101_e66_reply_before_use')
  await applyForwardMigration(stack.db(), '20270120656001_ediel_unsent_outbox_retry')
  await applyForwardMigration(stack.db(), '20270120656101_ediel_smtp_mailbox_hold')
  await applyForwardMigration(stack.db(), '20270120659201_sharing_metering_values')
  await applyForwardMigration(stack.db(), '20270120663001_ediel_outbox_turns')
  await applyForwardMigration(stack.db(), '20270120663101_e66_large_files')
  await applyForwardMigration(stack.db(), '20270120672001_e66_service_company_series')
  await applyForwardMigration(stack.db(), '20270120672101_e66_older_file_after_decisions')
  await applyForwardMigration(stack.db(), '20270120673001_inbound_answers_waiting')
  await applyForwardMigration(stack.db(), '20270120673101_e66_checks_before_lock')
  await applyForwardMigration(stack.db(), '20270120676401_e66_product_not_assigned')
  await applyForwardMigration(stack.db(), '20270120678001_e66_answers_per_series')
  await applyForwardMigration(stack.db(), '20270120679300_e66_single_series_rejection')
  await applyForwardMigration(stack.db(), '20270120679301_e66_sender_and_supply_time')
  await applyForwardMigration(stack.db(), '20270120679320_e66_review_saved_with_decision')
  await applyForwardMigration(stack.db(), '20270120679321_e66_mail_closed_when_finished')
  await applyForwardMigration(stack.db(), '20270120679322_e66_changed_quality_is_a_correction')
  await applyForwardMigration(stack.db(), '20270120679323_e66_correction_after_customer_change')
  await applyForwardMigration(stack.db(), '20270120679324_e66_receipts_after_period_known')
  await applyForwardMigration(stack.db(), '20270120679325_e66_mail_closed_when_rejected')
  await applyForwardMigration(stack.db(), '20270120679326_e66_rejected_reply_to_own_request')
  await applyForwardMigration(stack.db(), '20270120679327_e66_one_case_for_rejected_reply')
  await applyForwardMigration(stack.db(), '20270120679384_e66_newer_period_plan')
  await applyForwardMigration(stack.db(), '20270120680260_ediel_e66_readiness_batches')
  await applyForwardMigration(stack.db(), '20270120680261_ediel_e66_point_gate_batches')
  await applyForwardMigration(stack.db(), '20270120680262_ediel_e66_reply_between_turns')
  await applyForwardMigration(stack.db(), '20270120680263_e66_value_lookup_by_key')
  await applyForwardMigration(stack.db(), '20270120680623_e66_quality_reply_due')
  await applyForwardMigration(stack.db(), '20270120680624_note_hourly_precision')
  await applyForwardMigration(stack.db(), '20270120680640_e66_metering_read_plans')
  await applyForwardMigration(stack.db(), '20270120680641_e66_period_read_plans')
  // Provets klocka går före den riktiga: starttiden läggs före provets första fil.
  await stack.db().exec(`insert into gridex_e66_intake.reply_transport_start(started_at) values ('2026-01-01') on conflict (only_row) do update set started_at=excluded.started_at`)
  for (const c of productionForm.checks.filter((row) =>
    ['public.customer_operation_tasks', 'public.ediel_unresolved_items'].includes(row.table),
  )) {
    await stack.db().exec(`alter table ${c.table} add constraint "r154_${c.name}" ${c.production} not valid`)
  }
}, 300000)
afterAll(async () => {
  vi.useRealTimers()
  for (const job of jobs.splice(0)) await job()
  await stack.stop()
  vi.unstubAllEnvs()
  expect(delivery).not.toHaveBeenCalled()
  expect(stack.unsupported).toEqual([])
})

const inbox = vi.hoisted(() => ({ sources: [] as Array<{ uid: number; source: Buffer }> }))
vi.mock('@/lib/inbound-mail/edielMailboxPoller.part-2', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/inbound-mail/edielMailboxPoller.part-2')>()
  return {
    ...actual,
    pollEdielMailbox: async ({ mailbox: box }: Parameters<typeof actual.pollEdielMailbox>[0]) => {
      const stored: string[] = []
      for (const { uid, source } of inbox.sources.splice(0))
        stored.push(
          (
            await actual.storeMailboxFetchMessage({
              mailbox: box,
              message: { uid, internalDate: new Date(Date.now() - 60_000 + uid * 1000), source },
              transport: { accountScope: 'c'.repeat(64), folder: 'INBOX', uidValidity: 1 },
            })
          ).id,
        )
      return {
        mailboxId: box.id,
        mailboxName: box.mailbox_name,
        companyId: box.company_id,
        environment: box.environment,
        outcome: 'complete',
        fetched: stored.length,
        stored: stored.length,
        deduped: 0,
        errors: [],
        inboundEmailMessageIds: stored,
        dedupedInboundEmailMessageIds: [],
      }
    },
  }
})

import { supabaseService } from '@/lib/supabase/service'
import { runInboundEdielMailEngine } from '@/lib/inbound-mail/edielMailboxPoller.part-3'
import { registerUtiltsIssuer, seedUtiltsIssuerHistoryGround } from '@/scripts/helpers/utiltsConsumptionParties'
vi.mock('@/lib/inbound-mail/runDurableE66', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/inbound-mail/runDurableE66')>()
  return {
    ...actual,
    prepareDurableE66Work: async (input: Parameters<typeof actual.prepareDurableE66Work>[0]) => {
      for (const id of input.sourceIds) {
        if (
          (await rows('select 1 from gridex_utilts_issuer.source_absence_grounds where source_message_id=$1', [id]))
            .length
        )
          continue
        const statements: string[] = []
        seedUtiltsIssuerHistoryGround(
          <T>(sql: string) => {
            statements.push(sql)
            return undefined as T
          },
          (value) => "'" + String(value).replaceAll("'", "''") + "'",
          id,
          input.actorUserId,
        )
        for (const sql of statements) await stack.db().exec(sql)
      }
      return actual.prepareDurableE66Work(input)
    },
  }
})
const rows = async <T = Record<string, unknown>>(q: string, params: unknown[] = []) =>
  (await stack.db().query<T>(q, params)).rows


let serial = 0
const c = principals[2]
let account: Awaited<ReturnType<typeof chain.switchIn>>
beforeAll(async () => {
  vi.setSystemTime(new Date('2026-12-10T10:00:00+01:00'))
  account = await chain.switchIn(c)
  await chain.moveOut(account, await chain.activate(account))
  const statements: string[] = []
  registerUtiltsIssuer(
    <T>(sql: string) => {
      statements.push(sql)
      return undefined as T
    },
    (value) => "'" + String(value).replaceAll("'", "''") + "'",
    NETWORK,
    c.actor,
  )
  for (const sql of statements) await stack.db().exec(sql)
  await stack.db().exec(`set session_replication_role=replica;
  update ediel_mailboxes set is_active=true,imap_host='imap.example.invalid',username='test',metadata='{"scope":"platform_shared"}';
  update companies set billing_automation_enabled=true,invoice_export_enabled=true,billing_provider_environment='test',invoice_export_target_system='file_export';
  insert into ediel_route_profiles(id,company_id,communication_route_id,route_name,environment,message_standard,payload_format,sender_ediel_id,receiver_ediel_id,application_reference,is_enabled,is_active,transport_security_mode,mailbox,smtp_host,smtp_port,smtp_to,receiver_email)
  select gen_random_uuid(),company_id,communication_route_id,'Synthetic E66',environment,message_standard,payload_format,sender_ediel_id,receiver_ediel_id,'23-DDQ-E66-T',is_enabled,is_active,transport_security_mode,mailbox,smtp_host,smtp_port,smtp_to,receiver_email from ediel_route_profiles where id='${c.profile}';
  insert into admin_users(user_id,role,is_active) values ('${c.actor}','super_admin',true);
  set session_replication_role=origin`)
  await stack.db().exec(`create function public.prov_avbrott() returns trigger language plpgsql as $$
    begin raise exception 'interrupted_test_step'; end $$`)
}, 300000)
beforeEach(async () => {
  for (const table of ['gridex_e66_metering_stage.mixed_effects', 'gridex_e66_metering_stage.effects', 'public.ediel_messages', 'public.grid_owner_data_requests'])
    await stack.db().exec(`drop trigger if exists prov_avbrott on ${table}`)
  Object.assign(slow, { value: 0, reply: 0, values: 0, stopAfter: 0 })
  slow.drafts.length = 0
  linked.request = null
  await parkAll()
  // Provdatabasen samlar aldrig egen statistik, som en riktig databas gör. Utan den blir frågorna långsammare för varje prov som har
  // lagt till mätvärden: ett prov tog 11 minuter i stället för 14 sekunder.
  await stack.db().exec('analyze')
  // Ett tidigare provs begäran får inte synas i nästa.
  await stack.db().exec(`set session_replication_role=replica; update grid_owner_data_requests set status='cancelled' where company_id='${c.id}' and status in ('pending','sent');
    set session_replication_role=origin`)
  vi.setSystemTime(new Date(Date.now() + 60_000))
})
// Ett prov som stannar får inte ta kön från nästa.
const parkAll = () => rows(`update gridex_e66_intake.work set lease_actor=null,lease_token=null,lease_until=null,
  ready_at='2030-01-01' where phase not in ('points_complete') and company_id=$1 returning source_id`, [c.id])

let number = 0
const newId = () => {
  const prefix = '735999888' + (30000000 + ++number)
  const sum = Array.from(prefix).reduce((a, v, i) => a + Number(v) * (i % 2 === 0 ? 3 : 1), 0)
  return prefix + ((10 - (sum % 10)) % 10)
}
const register = async (external: string) => {
  const [row] = await rows<{ id: string }>(
    `insert into metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,
        ediel_metering_point_id,meter_point_id,grid_owner_id,grid_owner_ediel_id,grid_area_code)
      select gen_random_uuid(),company_id,customer_id,site_id,customer_site_id,$1,$1,$1,
        grid_owner_id,grid_owner_ediel_id,grid_area_code from metering_points where id=$2 and company_id=$3 returning id`,
    [external, account.pointId, c.id])
  return { external, id: row.id }
}
const wire = (external: string, kwh = 3, from = 14, nextDayKwh?: number) => hourlyDayWire({
  companyId: c.id, actorUserId: c.actor, pointId: account.pointId, external, customerId: account.customer,
  siteId: account.site, gridId: c.grid, sender: c.ediel, agent: gridex.ediel, receiver: NETWORK,
}, 2026, 11, from, () => String(kwh), true, false, nextDayKwh).raw
const file = (...wires: string[]) => recountEdifactUnt(wires[0].replace('UNT+',
  wires.slice(1).map(w => w.slice(w.indexOf('IDE+24+'), w.indexOf('UNT+'))).join('') + 'UNT+'))
const send = (payload: string) => inbox.sources.push({ uid: ++serial, source: Buffer.from([
  'From: sender@example.invalid', 'To: configured@example.invalid', 'Message-ID: <' + randomUUID() + '@example.invalid>',
  'Content-Type: text/plain; charset=utf-8', '', payload].join('\r\n')) })
const run = async (times = 1, actorUserId = c.actor) => {
  const errors: unknown[] = []
  for (let i = 0; i < times; i++) {
    const result = await runInboundEdielMailEngine({ environment: 'test', force: true, actorUserId,
      resumeDurableE66: true, allowTestEnvironmentBusinessEffects: true })
    errors.push(...result.debug.autoProcessErrors)
  }
  return JSON.stringify(errors)
}
/** Tidigare körning dog: låset löper ut och filen kan hämtas igen. */
const expire = (payload: string) => rows(`update gridex_e66_intake.work w set lease_actor=null,lease_token=null,lease_until=null,
  ready_at=now()-interval '1 second' from ediel_messages m where m.id=w.source_id and m.raw_payload=$1 returning w.source_id`, [payload])
const interruptAt = async (table: string, when: string) => {
  await stack.db().exec(`create trigger prov_avbrott before insert on ${table} for each row when (${when})
    execute function public.prov_avbrott()`)
  return () => stack.db().exec(`drop trigger prov_avbrott on ${table}`)
}
const step = (ordinal: number) => interruptAt('gridex_e66_metering_stage.mixed_effects', `new.ordinal=${ordinal}`)
const state = async (payload: string) => (await rows<{
  phase: string; replies: string[]; unqueued: number; hours: number; receipts: number
}>(
  `select w.phase,
     (select coalesce(array_agg(a.message_family order by a.message_family),'{}') from ediel_messages a
       where a.related_message_id=w.source_id and a.direction='outbound') replies,
     (select count(*)::int from ediel_messages a where a.related_message_id=w.source_id and a.direction='outbound'
       and not exists(select from ediel_outbox o where o.ediel_message_id=a.id)) unqueued,
     (select count(*)::int from gridex_e66_metering_stage.mixed_effects e where e.source_id=w.source_id) hours
   from gridex_e66_intake.work w join ediel_messages m on m.id=w.source_id where m.raw_payload=$1`, [payload]))[0]
const replaced = (payload: string) => rows(`select count(*)::int n, count(distinct (r.transaction_id,r.ordinal))::int hours
  from gridex_e66_intake.point_replaced_hours r join ediel_messages m on m.id=r.source_id where m.raw_payload=$1`, [payload])
const values = (id: string) => rows(`select customer_id,count(*)::int hours,sum(quantity_kwh)::int kwh from normalized_metering_values
  where company_id=$1 and metering_point_id=$2 and revision_status='current' group by customer_id`, [c.id, id])
const day = (kwh = 3) => [{ customer_id: account.customer, hours: 24, kwh: kwh * 24 }]
const held = (external: string) => rows<{ status: string }>(`select status from ediel_unresolved_items where company_id=$1
  and extracted_identifiers->>'externalMeteringPointId'=$2 order by created_at`, [c.id, external])
const complete = (replies: string[]) => ({ phase: 'points_complete', replies, unqueued: 0 })
const APERAK = 'APERAK', CONTRL = 'CONTRL', ERR = 'UTILTS_ERR'

it('C: den okända punkten läggs upp efter 8 av 24 timmar', async () => {
  const a = await register(newId()), unknown = newId()
  const payload = file(wire(a.external), wire(unknown))
  const resume = await step(8)
  send(payload)
  expect(await run()).toContain('interrupted_test_step')
  expect(await state(payload)).toMatchObject({ phase: 'qualification', hours: 8, replies: [CONTRL] })
  await resume()
  const late = await register(unknown)
  await expire(payload)
  expect(await run(3)).toBe('[]')
  // Svaret följer beslutet som sparades när filen togs emot.
  expect(await state(payload)).toMatchObject(complete([APERAK, CONTRL, ERR]))
  expect(await values(a.id)).toEqual(day())
  expect(await values(late.id)).toEqual([])
}, 300000)

it.each([
  ['F: nätägaren tas bort från första punkten', 'grid_owner_id=null', 'grid_owner_id=$3'],
  ['F: första punkten byter kund', 'customer_id=(select id from customers where company_id=$2 and id<>$3 limit 1)', 'customer_id=$3'],
])('%s efter beslutet', async (name, change, restore) => {
  const a = await register(newId()), b = await register(newId()), unknown = newId()
  const owner = change.startsWith('grid') ? c.grid : account.customer
  const payload = file(wire(a.external), wire(b.external), wire(unknown))
  const resume = await step(0)
  send(payload)
  expect(await run()).toContain('interrupted_test_step')
  await resume()
  if (!change.startsWith('grid')) await stack.db().exec(`set session_replication_role=replica;
    insert into customers(id,company_id,customer_type,full_name) values (gen_random_uuid(),'${c.id}','private','Syntetisk Kund');
    set session_replication_role=origin`)
  const put = (set: string) => stack.db().transaction(async tx => {
    await tx.exec('set local session_replication_role=replica')
    await tx.query(`update metering_points set ${set} where id=$1 and company_id=$2 and $3::uuid is not null`, [a.id, c.id, owner])
  })
  await put(change)
  await expire(payload)
  expect(await run(3)).toBe('[]')
  expect(await state(payload)).toMatchObject({ phase: 'qualification', replies: [APERAK, CONTRL, ERR], unqueued: 0 })
  expect(await values(a.id)).toEqual([])
  expect(await values(b.id)).toEqual(day())
  expect(await held(a.external)).toEqual([{ status: 'open' }])
  expect(await held(b.external)).toEqual([])
  // Filen är släppt till ett senare försök och ger inget nytt förrän felet är rättat.
  expect(await rows(`select lease_token,ready_at>now() later from gridex_e66_intake.work w join ediel_messages m on m.id=w.source_id
    where m.raw_payload=$1`, [payload])).toEqual([{ lease_token: null, later: true }])
  await expire(payload)
  expect(await run(2)).toBe('[]')
  expect(await held(a.external)).toEqual([{ status: 'open' }])
  await put(restore)
  await expire(payload)
  expect(await run(2)).toBe('[]')
  expect(await state(payload)).toMatchObject(complete([APERAK, APERAK, CONTRL, ERR]))
  expect(await values(a.id)).toEqual(day())
  expect(await held(a.external)).toEqual([{ status: 'resolved' }])
}, 300000)

it.each([
  ['D4: 8 av 24 timmar lagrade', () => step(8), 8, 0],
  ['D5: allt lagrat men inget svar', () => interruptAt('public.ediel_messages', "new.direction='outbound' and new.message_family<>'CONTRL'"), 24, 0],
  ['D6: CONTRL utan utkorgspost', () => interruptAt('public.ediel_outbox', 'true'), 24, 1],
])('%s när en nyare fil kommer', async (_name, interrupt, hours, unqueued) => {
  const a = await register(newId()), unknown = newId()
  const older = file(wire(a.external), wire(unknown))
  const resume = await interrupt()
  send(older)
  expect(await run()).not.toBe('[]')
  await resume()
  expect(await state(older)).toMatchObject({ phase: 'qualification', hours, unqueued })
  await parkAll()
  // Registreringstiden (DTM+597) anges i hela minuter.
  vi.setSystemTime(new Date(Date.now() + 180_000))
  const newer = file(wire(a.external, 5), wire(unknown, 5))
  send(newer)
  expect(await run(4)).toBe('[]')
  expect(await state(newer)).toMatchObject(complete([APERAK, CONTRL, ERR]))
  expect(await values(a.id)).toEqual(day(5))
  await expire(older)
  expect(await run(3)).toBe('[]')
  expect(await state(older)).toMatchObject(complete([APERAK, CONTRL, ERR]))
  expect(await replaced(older)).toEqual([{ n: 24, hours: 24 }])
  // Det nyare värdet står kvar, en gång per timme.
  expect(await values(a.id)).toEqual(day(5))
}, 300000)

const expectOneQueueEntry = async (payload: string, count: number, contrlStatus = 'queued') => {
  const receipts = await rows(`select a.id,count(o.id)::int queued,
    bool_and(o.source_message_id=m.id and o.company_id=m.company_id and o.environment=m.environment
      and o.status=case when a.message_family='CONTRL' then $2 else 'queued' end) correct from ediel_messages m
    join ediel_messages a on a.related_message_id=m.id and a.direction='outbound'
    left join ediel_outbox o on o.ediel_message_id=a.id
    where m.raw_payload=$1 group by a.id`, [payload, contrlStatus])
  expect(receipts).toHaveLength(count)
  expect(receipts.map(row => row.queued)).toEqual(Array(count).fill(1))
  expect(receipts.map(row => row.correct)).toEqual(Array(count).fill(true))
}

it('G: omtaget börjar där det slutade och håller låset vid liv', async () => {
  const a = await register(newId()), b = await register(newId()), unknown = newId()
  const payload = file(wire(a.external), wire(b.external), wire(unknown))
  slow.stopAfter = 32
  send(payload)
  expect(await run()).toContain('interrupted_test_readiness')
  Object.assign(slow, { stopAfter: 0, values: 0, value: 2_500 })
  const resume = await interruptAt('public.ediel_messages', "new.direction='outbound' and new.message_family='UTILTS_ERR'")
  await expire(payload)
  // 48 omräknade värden tar 120 s. De 16 som återstår tar 40 s.
  expect(await run()).not.toBe('[]')
  expect(slow.values).toBe(16)
  await resume()
  Object.assign(slow, { value: 0, reply: 25_000 })
  await expire(payload)
  expect(await run()).toBe('[]')
  expect(slow.values).toBe(16)
  expect(await state(payload)).toMatchObject(complete([APERAK, APERAK, CONTRL, ERR]))
  expect(slow.drafts).toEqual([ERR])
  await expectOneQueueEntry(payload, 4)
  for (const point of [a, b]) expect(await values(point.id)).toEqual(day())
}, 300000)

it.each([
  { header: false, contrlStatus: 'queued' }, { header: true, contrlStatus: 'queued' },
  { header: false, contrlStatus: 'failed' }, { header: true, contrlStatus: 'delivery_uncertain' },
])('G2: varje återstående svar tar 25 s, huvudfel $header, CONTRL $contrlStatus', async ({ header, contrlStatus }) => {
  const a = await register(newId()), b = await register(newId())
  const payload = header ? file(wire(a.external), wire(b.external)).replace('MKS+23+', 'MKS+99+')
    : file(wire(a.external), wire(b.external), wire(newId()))
  const release = await interruptAt('public.ediel_messages', "new.direction='outbound' and new.message_family='APERAK'")
  send(payload)
  expect(await run()).toContain('interrupted_test_step')
  await release()
  await expire(payload)
  expect(await state(payload)).toMatchObject({ phase: 'qualification', replies: [CONTRL] })
  if (contrlStatus !== 'queued') await stack.db().transaction(async tx => {
    await tx.exec('set local session_replication_role=replica')
    const result = await tx.query(`update ediel_outbox o set status=$2 from ediel_messages m, ediel_messages a
      where m.raw_payload=$1 and a.related_message_id=m.id and a.message_family='CONTRL'
      and o.ediel_message_id=a.id and o.source_message_id=m.id returning o.id`, [payload, contrlStatus])
    expect(result.rows).toHaveLength(1)
  })
  const drafts = header ? [APERAK] : [APERAK, APERAK, ERR]
  const start = Date.now(), calls = stack.calls.length
  Object.assign(slow, { values: 0, reply: 25_000 })
  expect(await run()).toBe('[]')
  expect(slow.values).toBe(0)
  expect(slow.drafts).toEqual(drafts)
  expect(Date.now() - start).toBe(drafts.length * 25_000)
  expect(stack.calls.slice(calls).filter(call => call.path.endsWith('gridex_yield_e66_point_delivery_v1'))).toHaveLength(drafts.length)
  expect(await state(payload)).toMatchObject(complete([...drafts, CONTRL].sort()))
  for (const p of [a, b]) expect(await values(p.id)).toEqual(header ? [] : day())
  await expectOneQueueEntry(payload, drafts.length + 1, contrlStatus)
}, 300000)

it('ett köat svar får sändas mellan två turer, men en serie utan svar får det inte', async () => {
  const a = await register(newId()), b = await register(newId())
  const payload = file(wire(a.external), wire(b.external))
  const [first, second] = [...payload.matchAll(/IDE\+24\+([^']+)'/g)].map(match => match[1])
  const release = await interruptAt('public.ediel_messages', `new.direction='outbound' and new.message_family='APERAK' and new.raw_payload like '%${second}%'`)
  send(payload)
  expect(await run()).toContain('interrupted_test_step')
  await release()
  await expire(payload)
  expect(await state(payload)).toMatchObject({ phase: 'qualification', replies: [APERAK, CONTRL].sort() })
  const authority = (transaction: string, withReply: boolean) => rows(`select public.gridex_require_utilts_positive_ack_authority_v1(m.company_id,m.environment,m.id,$2,
    case when $3 then a.id end,case when $3 then a.raw_payload end)->>'transactionId' transaction
    from ediel_messages m join ediel_messages a on a.related_message_id=m.id and a.message_family='APERAK' where m.raw_payload=$1`, [payload, transaction, withReply])
  expect(await authority(first, true)).toEqual([{ transaction: first }])
  // Serien utan svar kräver fortfarande en pågående tur, och svaret gäller bara så länge varje timme är oförändrad.
  await expect(authority(second, false)).rejects.toThrow(/e66_(completion_unavailable|existing_work_held)/)
  await stack.db().exec('begin; set local session_replication_role=replica')
  try {
    await rows(`update metering_values set value_kwh=value_kwh+1 where company_id=$1 and metering_point_id=$2`, [c.id, a.id])
    await expect(authority(first, true)).rejects.toThrow('e66_completion_unavailable')
  } finally { await stack.db().exec('rollback') }
  expect(await run(2)).toBe('[]')
  expect(await state(payload)).toMatchObject(complete([APERAK, APERAK, CONTRL]))
}, 300000)

it('flera kända punkter och ingen okänd', async () => {
  const a = await register(newId()), b = await register(newId())
  const payload = file(wire(a.external), wire(b.external, 4))
  send(payload)
  expect(await run(3)).toBe('[]')
  expect(await state(payload)).toMatchObject(complete([APERAK, APERAK, CONTRL]))
  expect(await values(a.id)).toEqual(day())
  expect(await values(b.id)).toEqual(day(4))
}, 300000)

it('alla punkter läggs åt sidan: bara CONTRL går i väg tills felet är borta', async () => {
  const a = await register(newId()), b = await register(newId())
  const payload = file(wire(a.external), wire(b.external))
  await stack.db().exec(`create function public.prov_fel() returns trigger language plpgsql as $$
    begin raise exception 'utilts_consumption_raw_conflict' using errcode='P0U01'; end $$;
    create trigger prov_fel before insert on gridex_e66_metering_stage.mixed_effects for each row
    when (new.ordinal=8) execute function public.prov_fel()`)
  send(payload)
  expect(await run(2)).toBe('[]')
  // Åtta timmar per punkt är lagrade men inte prövade för fakturering och inte besvarade.
  expect(await state(payload)).toMatchObject({ phase: 'qualification', hours: 16, replies: [CONTRL], unqueued: 0 })
  expect(slow.values).toBe(0)
  for (const point of [a, b]) expect(await held(point.external)).toEqual([{ status: 'open' }])
  await stack.db().exec('drop trigger prov_fel on gridex_e66_metering_stage.mixed_effects')
  await expire(payload)
  expect(await run(2)).toBe('[]')
  expect(await state(payload)).toMatchObject(complete([APERAK, APERAK, CONTRL]))
  for (const point of [a, b]) {
    expect(await values(point.id)).toEqual(day())
    expect(await held(point.external)).toEqual([{ status: 'resolved' }])
  }
}, 300000)

it('en timme räknas inte som ersatt förrän det nyare värdet är lagrat', async () => {
  const a = await register(newId()), unknown = newId()
  const older = file(wire(a.external), wire(unknown))
  let resume = await step(8)
  send(older)
  expect(await run()).toContain('interrupted_test_step')
  await resume()
  await parkAll()
  vi.setSystemTime(new Date(Date.now() + 180_000))
  // Samma värden i den nyare filen: de första åtta timmarna behåller raden från den äldre.
  const newer = file(wire(a.external).replace(/(IDE\+24\+)H/, '$1N'), wire(unknown, 5))
  resume = await step(0)
  send(newer)
  expect(await run()).toContain('interrupted_test_step')
  await resume()
  await parkAll()
  await expire(older)
  expect(await run(2)).toBe('[]')
  // 25.12c: den äldre filen är mottagen och besvarad (U avsnitt 5.2 s. 107), men värdena räknas inte som ersatta än.
  expect(await state(older)).toMatchObject({ phase: 'qualification', hours: 8, replies: [APERAK, CONTRL, ERR] })
  expect(await replaced(older)).toEqual([{ n: 0, hours: 0 }])
  expect(await held(a.external)).toEqual([])
  await parkAll()
  await expire(newer)
  expect(await run(2)).toBe('[]')
  expect(await state(newer)).toMatchObject(complete([APERAK, CONTRL, ERR]))
  await expire(older)
  expect(await run(2)).toBe('[]')
  expect(await state(older)).toMatchObject(complete([APERAK, CONTRL, ERR]))
  expect(await replaced(older)).toEqual([{ n: 16, hours: 16 }])
  expect(await values(a.id)).toEqual(day())
}, 300000)

const later = (minutes = 3) => vi.setSystemTime(new Date(Date.now() + minutes * 60_000))
const newerRef = (raw: string) => raw.replace(/(IDE\+24\+)H/, '$1N')
const cases = (payload: string) => rows<{ status: string; reason: string; cause: string | null }>(
  `select i.status,i.extracted_identifiers->>'reason' reason,i.extracted_identifiers->>'cause' cause from ediel_unresolved_items i
   join ediel_messages m on m.id=i.source_message_id where m.raw_payload=$1 and i.company_id=$2
   and i.extracted_identifiers->>'transactionId' is null and i.extracted_identifiers->>'reason' like 'e66%failed' order by i.created_at`, [payload, c.id])

it.each([
  ['med andra värden', 5],
  ['med samma värden', 3],
])('1: en äldre fil prövas först efter en nyare %s', async (_name, kwh) => {
  const a = await register(newId()), unknown = newId()
  const older = file(wire(a.external), wire(unknown))
  later()
  const newer = file(newerRef(wire(a.external, kwh)), wire(unknown, 5))
  send(newer)
  expect(await run(3)).toBe('[]')
  expect(await state(newer)).toMatchObject(complete([APERAK, CONTRL, ERR]))
  send(older)
  expect(await run(3)).toBe('[]')
  expect(await state(older)).toMatchObject(complete([APERAK, CONTRL, ERR]))
  expect(await replaced(older)).toEqual([{ n: 24, hours: 24 }])
  expect(await values(a.id)).toEqual(day(kwh))
}, 300000)

it('1: den äldre filen får ett ärende om den nyare filens värden aldrig lagras', async () => {
  const a = await register(newId()), unknown = newId()
  const older = file(wire(a.external), wire(unknown))
  later()
  const newer = file(newerRef(wire(a.external, 5)), wire(unknown, 5))
  const resume = await step(0)
  send(newer)
  expect(await run()).toContain('interrupted_test_step')
  await resume()
  await rows(`update gridex_e66_intake.work w set phase='request_review',lease_actor=null,lease_token=null,lease_until=null
    from ediel_messages m where m.id=w.source_id and m.raw_payload=$1`, [newer])
  send(older)
  expect(await run(2)).toBe('[]')
  // 25.12c: filen är mottagen och besvarad (U avsnitt 5.2 s. 107). En person ser att värdena inte är inlästa.
  expect(await state(older)).toMatchObject({ phase: 'qualification', hours: 0, replies: [APERAK, CONTRL, ERR] })
  expect(await held(a.external)).toEqual([{ status: 'open' }])
  expect(await values(a.id)).toEqual([])
}, 300000)

it.each([
  ['den nyare är längre', undefined, 5],
  ['den nyare är kortare', 3, undefined],
])('2: samma timmar men annan periodlängd, %s', async (_name, olderNext, newerNext) => {
  const a = await register(newId()), unknown = newId()
  const older = file(wire(a.external, 3, 14, olderNext), wire(unknown))
  send(older)
  expect(await run(4)).toBe('[]')
  expect(await state(older)).toMatchObject(complete([APERAK, CONTRL, ERR]))
  later()
  const newer = file(newerRef(wire(a.external, 5, 14, newerNext)), wire(unknown, 5))
  send(newer)
  expect(await run(3)).toBe('[]')
  // U avsnitt 5.2 (s. 107) och 3.6.14: registreringstiden avgör vilket värde som är nyast, och svaret är positivt.
  expect(await state(newer)).toMatchObject(complete([APERAK, CONTRL, ERR]))
  expect(await held(a.external)).toEqual([])
  expect(await values(a.id)).toEqual([{ customer_id: account.customer, hours: 48, kwh: 24 * 5 + 24 * (olderNext ?? newerNext ?? 0) }])
}, 300000)

const addActor = async (member: boolean) => {
  const actor = randomUUID()
  await stack.db().exec(`set session_replication_role=replica;
    insert into auth.users(id,email,email_confirmed_at) values ('${actor}','${actor}@example.invalid',now());
    insert into user_profiles(id,email,user_status) values ('${actor}','${actor}@example.invalid','active');
    set session_replication_role=origin`)
  if (member) await stack.db().exec(`set session_replication_role=replica;
    insert into admin_users(user_id,role,is_active) values ('${actor}','super_admin',true);
    insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at,role_key)
      values ('${c.id}','${actor}','company_admin','active',true,now(),'company_admin');
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select '${actor}',company_id,permission_id,permission_key,effect,status,is_active from user_permissions
      where user_id='${c.actor}' and company_id='${c.id}';
    set session_replication_role=origin`)
  return actor
}
it.each([
  ['efter 8 av 24 timmar', () => step(8), 8, [c.actor, 'ny', 'ny']],
  ['mellan svar och utkorg', () => interruptAt('public.ediel_outbox', 'true'), 24, [c.actor, c.actor, c.actor]],
])('3: en annan behörig användare fortsätter %s', async (_name, interrupt, hours, chunks) => {
  const a = await register(newId()), unknown = newId()
  const payload = file(wire(a.external), wire(unknown))
  const resume = await interrupt()
  send(payload)
  expect(await run()).not.toBe('[]')
  await resume()
  const other = await addActor(true), stranger = await addActor(false)
  // Arbetslåset gäller även för en behörig användare.
  await run(1, other)
  expect(await state(payload)).toMatchObject({ phase: 'qualification', hours })
  await expire(payload)
  await run(1, stranger).catch(() => undefined)
  expect(await state(payload)).toMatchObject({ phase: 'qualification', hours })
  await expire(payload)
  expect(await run(2, other)).toBe('[]')
  expect(await state(payload)).toMatchObject(complete([APERAK, CONTRL, ERR]))
  expect(await values(a.id)).toEqual(day())
  // Varje steg visar vem som gjorde det.
  expect(await rows(`select r.actor_id from gridex_e66_metering_stage.mixed_chunk_receipts r join ediel_messages m on m.id=r.source_id
    where m.raw_payload=$1 order by r.start_ordinal`, [payload]))
    .toEqual(chunks.map(actor => ({ actor_id: actor === 'ny' ? other : actor })))
  expect(await rows(`select d.completed_by from gridex_e66_intake.point_deliveries d join ediel_messages m on m.id=d.source_id
    where m.raw_payload=$1`, [payload])).toEqual([{ completed_by: other }])
}, 300000)

it('4: flera serier som svar på egen begäran får ett ärende direkt', async () => {
  const a = await register(newId())
  const [request] = await rows(`insert into grid_owner_data_requests(company_id,customer_id,site_id,metering_point_id,grid_owner_id,request_scope,status)
    values ($1,$2,$3,$4,$5,'meter_values','sent') returning *`, [c.id, account.customer, account.site, a.id, c.grid])
  linked.request = request
  const payload = file(wire(a.external), wire(a.external, 4, 15))
  send(payload)
  expect(await run()).toContain('e66_request_several_points')
  expect(await cases(payload)).toEqual([{ status: 'open', reason: 'e66_delivery_failed', cause: 'e66_request_several_points' }])
  // Samma fil ger samma svar. Den väntar på en person och provas inte varje timme.
  expect(await rows(`select w.ready_at='infinity' waits from gridex_e66_intake.work w join ediel_messages m on m.id=w.source_id
    where m.raw_payload=$1`, [payload])).toEqual([{ waits: true }])
  await expire(payload)
  await run()
  // Ett ärende per fil, inga svar eller värden, och begäran är inte klar.
  expect(await cases(payload)).toHaveLength(1)
  expect(await state(payload)).toMatchObject({ phase: 'qualification', replies: [CONTRL] })
  expect(await values(a.id)).toEqual([])
  expect(await rows('select status from grid_owner_data_requests where id=$1', [request.id])).toEqual([{ status: 'sent' }])
  await rows('delete from grid_owner_data_requests where id=$1 and not exists(select from ediel_messages where grid_owner_data_request_id=$1)', [request.id])
}, 300000)

it('ett fel som inte går över får ett ärende, som stängs när filen går klart', async () => {
  const a = await register(newId()), unknown = newId()
  const payload = file(wire(a.external), wire(unknown))
  const resume = await step(8)
  send(payload)
  await run()
  await expire(payload)
  await run()
  expect(await cases(payload)).toEqual([])
  await expire(payload)
  await run()
  expect(await cases(payload)).toMatchObject([{ status: 'open', reason: 'e66_delivery_failed' }])
  expect(await rows(`select lease_token,ready_at>now()+interval '50 minutes' later from gridex_e66_intake.work w
    join ediel_messages m on m.id=w.source_id where m.raw_payload=$1`, [payload])).toEqual([{ lease_token: null, later: true }])
  await resume()
  await expire(payload)
  expect(await run(2)).toBe('[]')
  expect(await state(payload)).toMatchObject(complete([APERAK, CONTRL, ERR]))
  expect(await cases(payload)).toMatchObject([{ status: 'resolved' }])
}, 300000)

it('en punkt som byter bolag mitt i hålls och det nya bolaget får inga värden', async () => {
  const a = await register(newId()), b = await register(newId()), unknown = newId()
  const payload = file(wire(a.external), wire(b.external), wire(unknown))
  const resume = await step(8)
  send(payload)
  expect(await run()).toContain('interrupted_test_step')
  await resume()
  const other = principals[1].id
  await stack.db().transaction(async tx => {
    await tx.exec('set local session_replication_role=replica')
    await tx.query('update metering_points set company_id=$2 where id=$1 and company_id=$3', [a.id, other, c.id])
  })
  await expire(payload)
  expect(await run(3)).toBe('[]')
  expect(await state(payload)).toMatchObject({ phase: 'qualification', hours: 8 + 24, replies: [APERAK, CONTRL, ERR], unqueued: 0 })
  expect(await held(a.external)).toEqual([{ status: 'open' }])
  expect(await values(b.id)).toEqual(day())
  for (const table of ['metering_values', 'normalized_metering_values'])
    expect(await rows(`select count(*)::int n from ${table} where company_id=$1 and metering_point_id=$2`, [other, a.id])).toEqual([{ n: 0 }])
  expect(await rows(`select count(*)::int n from ediel_messages where company_id=$1 and message_code='E66'`, [other])).toEqual([{ n: 0 }])
  expect(await rows(`select count(*)::int n from ediel_unresolved_items where company_id=$1
    and extracted_identifiers->>'externalMeteringPointId'=$2`, [other, a.external])).toEqual([{ n: 0 }])
}, 300000)

it('4: en öppen begäran som filen inte nämner blir ett ärende, och värdena lagras', async () => {
  const a = await register(newId()), b = await register(newId())
  const [request] = await rows<{ id: string }>(`insert into grid_owner_data_requests(company_id,customer_id,site_id,metering_point_id,grid_owner_id,request_scope,status)
    values ($1,$2,$3,$4,$5,'meter_values','sent') returning id`, [c.id, account.customer, account.site, a.id, c.grid])
  const payload = file(wire(a.external), wire(b.external))
  send(payload)
  expect(await run(3)).toBe('[]')
  expect(await state(payload)).toMatchObject(complete([APERAK, APERAK, CONTRL]))
  expect(await values(a.id)).toEqual(day())
  expect(await rows(`select status,extracted_identifiers->>'meteringPointId' point from ediel_unresolved_items where company_id=$1
    and extracted_identifiers->>'dataRequestId'=$2`, [c.id, request.id])).toEqual([{ status: 'open', point: a.id }])
  expect(await rows('select status from grid_owner_data_requests where id=$1', [request.id])).toEqual([{ status: 'sent' }])
}, 300000)

// 25.8: ett svar på egen begäran (E73) med flera serier. Hela vägen är riktig. Bara
// leverantörens mottagningsbevis för det skickade E73-meddelandet är ersatt i databasen.
beforeAll(async () => {
  await stack.db().exec(`create table public.prov_e73(id uuid primary key);
    alter function gridex_ediel_outbound_owner.require_v1(uuid,uuid) rename to require_original_v1;
    create function gridex_ediel_outbound_owner.require_v1(p_company_id uuid,p_message_id uuid) returns jsonb
      language plpgsql security definer set search_path=pg_catalog as $$ begin
      if exists(select from public.prov_e73 p where p.id=p_message_id) then return '{}'::jsonb; end if;
      return gridex_ediel_outbound_owner.require_original_v1(p_company_id,p_message_id); end $$;
    alter function gridex_ediel_transport.accepted_source_basis_v1(public.ediel_messages) rename to accepted_original_v1;
    create function gridex_ediel_transport.accepted_source_basis_v1(p_message public.ediel_messages) returns jsonb
      language plpgsql security definer set search_path=pg_catalog as $$ begin
      if exists(select from public.prov_e73 p where p.id=p_message.id) then return '{}'::jsonb; end if;
      return gridex_ediel_transport.accepted_original_v1(p_message); end $$`)
})
type Point = { external: string; id: string }
const ownRequest = async (point: Point, from: string, until: string, scope = 'meter_values', company = c, owner = { customer: account.customer, site: account.site }) => {
  const message = randomUUID(), request = randomUUID(), reference = 'E73' + message.replaceAll('-', '').slice(0, 16)
  const raw = ["UNA:+.? '", `UNB+UNOC:3+${gridex.ediel}:ZZ+${NETWORK}:ZZ+261210:0900+${message.slice(0, 8)}++23-DDQ-E66-T+++1+1'`,
    "UNH+1+UTILTS:D:02B:UN:E5SE5A'", `BGM+E73::260+${reference}+9+AB'`, "DTM+137:202612100900:203'", "DTM+735:?+0100:406'",
    "MKS+23+E02::260'", `NAD+MS+${company.ediel}:SVK:260'`, `NAD+MR+${NETWORK}:SVK:260'`, "NAD+DDQ'", `IDE+24+${reference}'`,
    `LOC+172+${point.external}::9'`, "LOC+239+TES:SVK:260'", "LIN+++8716867000030:::9'", `DTM+324:${from}0000${until}0000:719'`,
    "DTM+597:202612100900:203'", "STS+7++E73::260'", "FTX+AAO+++Request missing E66'", "FTX+ZZZ+++Consumption'", "RFF+E66'",
    "UNT+19+1'", `UNZ+1+${message.slice(0, 8)}'`].join('')
  await stack.db().transaction(async tx => {
    await tx.exec('set local session_replication_role=replica')
    await tx.query(`insert into grid_owner_data_requests(id,company_id,customer_id,site_id,metering_point_id,grid_owner_id,request_scope,status,external_reference)
      values ($1,$2,$3,$4,$5,$6,$7,'sent',$8)`, [request, company.id, owner.customer, owner.site, point.id, company.grid, scope, reference])
    await tx.query(`insert into ediel_messages(id,company_id,customer_id,site_id,metering_point_id,grid_owner_id,grid_owner_data_request_id,environment,
        direction,message_standard,message_family,message_code,status,raw_payload,immutable_payload_hash,immutable_rendered_at,message_sent_at,
        application_reference,sender_ediel_id,receiver_ediel_id,transaction_reference,external_reference)
      values ($1,$2,$3,$4,$5,$6,$7,'test','outbound','edifact','UTILTS','E73','sent',$8,encode(sha256(convert_to($8,'UTF8')),'hex'),now(),now(),
        '23-DDQ-E66-T',$9,$10,$11,$11)`,
      [message, company.id, owner.customer, owner.site, point.id, company.grid, request, raw, gridex.ediel, NETWORK, reference])
    await tx.query('insert into prov_e73 values ($1)', [message])
  })
  return { id: request, reference }
}
const reply = (reference: string, ...wires: string[]) => recountEdifactUnt(file(...wires).replace('NAD+MS+', `RFF+ACW:${reference}'NAD+MS+`))
const requestState = async (id: string) => (await rows<Record<string, unknown>>(`select status,received_at is not null received,
  response_payload->>'e66CoverageState' coverage,(response_payload#>>'{verifiedCoverage,remainingSeconds}')::numeric::int/3600 missing,
  (select count(*)::int from metering_values v where v.source_request_id=r.id and v.is_current) hours
  from grid_owner_data_requests r where id=$1`, [id]))[0]
const requestCases = (payload: string) => rows<Record<string, unknown>>(`select i.status,i.extracted_identifiers->>'reason' reason,
  i.extracted_identifiers->>'externalMeteringPointId' point from ediel_unresolved_items i join ediel_messages m on m.id=i.source_message_id
  where m.raw_payload=$1 and i.company_id=$2 and i.extracted_identifiers->>'reason' like 'e66%' order by i.created_at,point`, [payload, c.id])
const full = { status: 'received', received: true, coverage: 'complete', missing: 0 }

it('25.8: svaret i flera serier stänger begäran först när allt har kommit, utan dubbletter efter avbrott', async () => {
  const a = await register(newId())
  const request = await ownRequest(a, '20261114', '20261116')
  const payload = reply(request.reference, wire(a.external), wire(a.external, 4, 15))
  const resume = await interruptAt('gridex_e66_metering_stage.mixed_effects', 'new.ordinal=8')
  send(payload)
  expect(await run()).toContain('interrupted_test_step')
  expect(await requestState(request.id)).toMatchObject({ status: 'sent', received: false, coverage: null, hours: 8 })
  await resume()
  await expire(payload)
  expect(await run(3)).toBe('[]')
  expect(await state(payload)).toMatchObject({ ...complete([APERAK, APERAK, CONTRL]), hours: 48 })
  expect(await requestState(request.id)).toEqual({ ...full, hours: 48 })
  expect(await values(a.id)).toEqual([{ customer_id: account.customer, hours: 48, kwh: 24 * 7 }])
  expect(await requestCases(payload)).toEqual([])
  // Samma fil en gång till ger varken nya timmar eller nya svar.
  send(payload)
  await run(2)
  expect((await rows(`select count(*)::int n from metering_values where metering_point_id=$1`, [a.id]))).toEqual([{ n: 48 }])
  expect((await rows(`select count(*)::int n from ediel_messages where company_id=$1 and direction='outbound' and message_family='APERAK'
    and related_message_id in (select id from ediel_messages where raw_payload=$2)`, [c.id, payload]))).toEqual([{ n: 2 }])
}, 300000)

it('25.8: ett delvis svar lämnar begäran öppen och nästa fil fyller den', async () => {
  const a = await register(newId())
  const request = await ownRequest(a, '20261114', '20261118')
  const first = reply(request.reference, wire(a.external), wire(a.external, 4, 15))
  send(first)
  expect(await run(3)).toBe('[]')
  expect(await state(first)).toMatchObject(complete([APERAK, APERAK, CONTRL]))
  expect(await requestState(request.id)).toEqual({ status: 'sent', received: false, coverage: 'partial', missing: 48, hours: 48 })
  const last = reply(request.reference, wire(a.external, 5, 16), wire(a.external, 6, 17))
  send(last)
  expect(await run(3)).toBe('[]')
  expect(await requestState(request.id)).toEqual({ ...full, hours: 96 })
}, 300000)

it('25.8: en fil med en serie går den vanliga vägen och räknas ihop med nästa svar', async () => {
  const a = { external: account.point, id: account.pointId }, b = await register(newId())
  const request = await ownRequest(a, '20261114', '20261116')
  const single = reply(request.reference, wire(a.external))
  send(single)
  expect(await run(5)).toBe('[]')
  expect(await state(single)).toMatchObject({ phase: 'complete', hours: 0 })
  expect(await rows(`select count(*)::int n from gridex_e66_intake.point_deliveries d join ediel_messages m on m.id=d.source_id where m.raw_payload=$1`, [single])).toEqual([{ n: 0 }])
  expect(await requestState(request.id)).toEqual({ status: 'sent', received: false, coverage: 'partial', missing: 24, hours: 24 })
  const several = reply(request.reference, wire(a.external, 4, 15), wire(b.external))
  send(several)
  expect(await run(3)).toBe('[]')
  expect(await requestState(request.id)).toEqual({ ...full, hours: 48 })
}, 300000)

it('25.8: serier för fel punkt eller fel period ger ärende och räknas inte som svar', async () => {
  const a = await register(newId()), b = await register(newId()), unknown = newId()
  const request = await ownRequest(a, '20261114', '20261115')
  const payload = reply(request.reference, wire(b.external, 5), wire(a.external), wire(a.external, 4, 15), wire(unknown))
  send(payload)
  expect(await run(3)).toBe('[]')
  expect(await state(payload)).toMatchObject(complete([APERAK, APERAK, APERAK, CONTRL, ERR]))
  expect(await requestState(request.id)).toEqual({ ...full, hours: 24 })
  // Punkten som inte begärdes har sin egen kund. Värdena är inte kopplade till begäran.
  expect(await values(b.id)).toEqual(day(5))
  expect(await rows('select distinct source_request_id from metering_values where metering_point_id=$1', [b.id])).toEqual([{ source_request_id: null }])
  expect((await requestCases(payload)).filter(row => row.reason === 'e66_series_not_requested')).toEqual([
    { status: 'open', reason: 'e66_series_not_requested', point: a.external },
    { status: 'open', reason: 'e66_series_not_requested', point: b.external }])
}, 300000)

it.each([
  ['en serie som inte begärdes', 1, full],
  ['den begärda serien', 0, { status: 'sent', received: false, hours: 0 }],
])('25.8: %s väntar på en person', async (_name, blocked, expected) => {
  const points = [await register(newId()), await register(newId())]
  const request = await ownRequest(points[0], '20261114', '20261115')
  const move = (grid: string | null) => stack.db().transaction(async tx => {
    await tx.exec('set local session_replication_role=replica')
    await tx.query('update metering_points set grid_owner_id=$2 where id=$1', [points[blocked].id, grid])
  })
  const payload = reply(request.reference, wire(points[1].external), wire(points[0].external))
  const resume = await step(0)
  send(payload)
  expect(await run()).toContain('interrupted_test_step')
  await resume()
  await move(null)
  await expire(payload)
  expect(await run(2)).toBe('[]')
  // Bara den begärda serien avgör om begäran är besvarad.
  expect(await state(payload)).toMatchObject({ phase: 'qualification', replies: [APERAK, CONTRL], unqueued: 0 })
  expect(await requestState(request.id)).toMatchObject(expected)
  await move(c.grid)
  await expire(payload)
  expect(await run(2)).toBe('[]')
  expect(await state(payload)).toMatchObject(complete([APERAK, APERAK, CONTRL]))
  expect(await requestState(request.id)).toEqual({ ...full, hours: 24 })
}, 300000)

it('25.8: underlag för faktura skapas inte på en del av svaret', async () => {
  const a = await register(newId())
  const request = await ownRequest(a, '20261114', '20261116', 'billing_underlay')
  const payload = reply(request.reference, wire(a.external), wire(a.external, 4, 15))
  send(payload)
  expect(await run(3)).toBe('[]')
  expect(await requestState(request.id)).toEqual({ ...full, hours: 48 })
  expect(await rows('select count(*)::int n from billing_underlays where metering_point_id=$1', [a.id])).toEqual([{ n: 0 }])
}, 300000)

it('25.8: ett annat bolags begäran och punkt rörs aldrig', async () => {
  const a = await register(newId()), b = await register(newId()), company = principals[1]
  const customer = randomUUID(), site = randomUUID(), twin = { external: a.external, id: randomUUID() }
  await stack.db().exec(`set session_replication_role=replica;
    insert into customers(id,company_id,customer_type,full_name) values ('${customer}','${company.id}','private','Syntetisk Kund');
    insert into customer_sites(id,company_id,customer_id,facility_id,grid_owner_id) values ('${site}','${company.id}','${customer}','${a.external}','${company.grid}');
    insert into metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,ediel_metering_point_id,meter_point_id,grid_owner_id,grid_owner_ediel_id,grid_area_code)
      values ('${twin.id}','${company.id}','${customer}','${site}','${site}','${a.external}','${a.external}','${a.external}','${company.grid}','${NETWORK}','TES');
    set session_replication_role=origin`)
  const foreign = await ownRequest(twin, '20261114', '20261116', 'meter_values', company, { customer, site })
  const own = await ownRequest(a, '20261114', '20261116')
  // Filen till det egna bolaget nämner det andra bolagets begäran. För bolaget är referensen okänd:
  // värdena tas emot som en vanlig leverans och avvikelsen syns bara internt (PV.08; UTILTS-anvisningen s. 41, 86 och 101).
  const wrong = reply(foreign.reference, wire(b.external, 6), wire(b.external, 6, 15))
  send(wrong)
  expect(await run(3)).toBe('[]')
  expect(await state(wrong)).toMatchObject({ hours: 48, replies: ['APERAK', 'APERAK', 'CONTRL'] })
  const noted = await rows(`select i.company_id,i.reason,i.extracted_identifiers from ediel_unresolved_items i
    join ediel_messages m on m.id=i.source_message_id where m.raw_payload=$1 and i.extracted_identifiers->>'reason' is not null`, [wrong])
  expect(noted).toEqual([{ company_id: c.id, reason: expect.stringContaining('okänd referens'), extracted_identifiers: { reason: 'e66_request_not_matched', cause: 'unknown_reference' } }])
  const right = reply(own.reference, wire(a.external), wire(a.external, 4, 15))
  send(right)
  expect(await run(3)).toBe('[]')
  expect(await requestState(own.id)).toEqual({ ...full, hours: 48 })
  expect(await requestState(foreign.id)).toEqual({ status: 'sent', received: false, coverage: null, missing: null, hours: 0 })
  expect(await rows('select count(*)::int n from metering_values where company_id=$1 and metering_point_id=$2', [company.id, twin.id])).toEqual([{ n: 0 }])
  expect(await rows(`select count(*)::int n from gridex_e66_intake.point_request_basis where company_id=$1`, [company.id])).toEqual([{ n: 0 }])
}, 300000)

// 25.9: filer med en serie, äldre filer som ersätts och beslut av en handläggare.
const status = async (payload: string) => (await rows<Record<string, unknown>>(`select w.phase,w.lease_token,w.ready_at>now()+interval '50 minutes' hourly,
    (select coalesce(array_agg(a.message_family order by a.message_family),'{}') from ediel_messages a
      where a.related_message_id=w.source_id and a.direction='outbound') replies
  from gridex_e66_intake.work w join ediel_messages m on m.id=w.source_id where m.raw_payload=$1`, [payload]))[0]
const release = (payload: string) => rows(`update gridex_e66_intake.work w set lease_actor=null,lease_token=null,lease_until=null,
  ready_at=clock_timestamp()-interval '1 second' from ediel_messages m where m.id=w.source_id and m.raw_payload=$1 returning w.source_id`, [payload])
const allCases = (payload: string) => rows<{ status: string; reason: string; cause: string | null }>(
  `select i.status,i.extracted_identifiers->>'reason' reason,i.extracted_identifiers->>'cause' cause from ediel_unresolved_items i
   join ediel_messages m on m.id=i.source_message_id where m.raw_payload=$1 and i.company_id=$2 and i.extracted_identifiers ? 'reason' order by i.created_at`, [payload, c.id])
const sourceOf = async (payload: string) => (await rows<{ id: string }>('select id from ediel_messages where raw_payload=$1', [payload]))[0].id
const interruptWhen = async (table: string, event: string, when: string) => {
  await stack.db().exec(`create trigger prov_avbrott before ${event} on ${table} for each row when (${when}) execute function public.prov_avbrott()`)
  return () => stack.db().exec(`drop trigger prov_avbrott on ${table}`)
}
// En egen punkt med riktig leverans. Varje prov använder en egen dag.
let extra: Awaited<ReturnType<typeof chain.switchIn>>
// Punkten för proven som använder hela november, så att ingen dag delas med andra prov.
let answers: typeof extra
beforeAll(async () => {
  vi.setSystemTime(new Date('2026-12-11T10:00:00+01:00'))
  extra = await chain.switchIn(c, 'unplanned')
  await chain.activate(extra)
  answers = await chain.switchIn(c, 'extra')
  await chain.activate(answers)
}, 300000)
let used = 16
type Day = Point & { day: number }
const single = (): Day => ({ external: extra.point, id: extra.pointId, day: ++used })
const dayFile = (point: Day, kwh = 3) => file(wire(point.external, kwh, point.day))
// Dygnet efter den 30 november är den 1 december.
const midnight = (day: number) => new Date(Date.UTC(2026, 10, day) - 3_600_000).toISOString()
const bounds = (point: Day) => [point.id, midnight(point.day), midnight(point.day + 1)]
const stored = (point: Day) => rows(`select n.customer_id,count(*)::int hours,sum(n.quantity_kwh)::int kwh from normalized_metering_values n
  join metering_values v on (v.id,v.company_id,v.customer_id)=(n.source_metering_value_id,n.company_id,n.customer_id) and v.is_current
  where n.revision_status='current' and n.metering_point_id=$1 and n.period_start>=$2 and n.period_end<=$3 group by 1`, bounds(point))
const own = (kwh = 3, hours = 24) => [{ customer_id: extra.customer, hours, kwh: kwh * hours }]
const untilCase = async (payload: string, again: unknown = '[]') => {
  for (let i = 0; i < 3; i++) {
    await release(payload)
    expect(await run()).toContain('interrupted_test_step')
    if (i < 2) expect(await cases(payload)).toEqual([])
  }
  expect(await cases(payload)).toMatchObject([{ status: 'open', reason: 'e66_delivery_failed', cause: 'interrupted_test_step' }])
  expect(await status(payload)).toMatchObject({ lease_token: null, hourly: true })
  // Ingen ny körning före nästa timme.
  expect(await run()).toEqual(again)
}

it('25.9: en serie, svaret går inte att skapa: ärende efter tre försök och nytt försök varje timme', async () => {
  const a = single()
  const payload = dayFile(a)
  const resume = await interruptWhen('public.ediel_messages', 'insert', "new.direction='outbound' and new.message_family='APERAK'")
  send(payload)
  await run(4)
  expect(await status(payload)).toMatchObject({ phase: 'complete' })
  expect(await stored(a)).toEqual(own())
  await rows('delete from gridex_e66_intake.delivery_failures f using ediel_messages m where m.id=f.source_id and m.raw_payload=$1', [payload])
  await rows(`delete from ediel_unresolved_items i using ediel_messages m where m.id=i.source_message_id and m.raw_payload=$1`, [payload])
  // 25.12c: värdena är lagrade. Bara svaret prövas igen i varje körning, så att det hinner gå inom 30 minuter.
  await untilCase(payload, expect.stringMatching(/^\["e66-waiting [0-9a-f-]+: interrupted_test_step"\]$/))
  await resume()
  await release(payload)
  expect(await run(2)).toBe('[]')
  expect(await status(payload)).toMatchObject({ phase: 'complete', replies: [APERAK, CONTRL] })
  expect(await cases(payload)).toMatchObject([{ status: 'resolved' }])
}, 300000)

it('25.9: en serie, begäran går inte att uppdatera: ärende efter tre försök och nytt försök varje timme', async () => {
  const a = single()
  const request = await ownRequest(a, `202611${a.day}`, `202611${a.day + 1}`, 'meter_values', c, { customer: extra.customer, site: extra.site })
  const payload = reply(request.reference, wire(a.external, 3, a.day))
  const resume = await interruptWhen('public.grid_owner_data_requests', 'update', `new.id='${request.id}' and new.status='received'`)
  send(payload)
  await run(4)
  expect(await status(payload)).toMatchObject({ phase: 'complete' })
  await rows('delete from gridex_e66_intake.delivery_failures f using ediel_messages m where m.id=f.source_id and m.raw_payload=$1', [payload])
  await rows(`delete from ediel_unresolved_items i using ediel_messages m where m.id=i.source_message_id and m.raw_payload=$1`, [payload])
  await untilCase(payload)
  expect(await requestState(request.id)).toMatchObject({ status: 'sent', received: false })
  await resume()
  await release(payload)
  expect(await run(3)).toBe('[]')
  expect(await requestState(request.id)).toEqual({ ...full, hours: 24 })
  expect(await status(payload)).toMatchObject({ replies: [APERAK, CONTRL] })
  expect(await cases(payload)).toMatchObject([{ status: 'resolved' }])
}, 300000)

it.each([
  ['före första timmen, andra värden', 0, 5],
  ['efter 8 av 24 timmar, andra värden', 8, 5],
  ['efter 8 av 24 timmar, samma värden', 8, 3],
])('25.9: en äldre fil med en serie besvaras positivt när en nyare har ersatt den %s', async (_name, done, kwh) => {
  const a = single()
  const older = dayFile(a)
  const resume = await interruptWhen('gridex_e66_metering_stage.effects', 'insert', `new.ordinal=${done}`)
  send(older)
  expect(await run(2)).toContain('interrupted_test_step')
  await resume()
  expect(await status(older)).toMatchObject({ phase: 'normalization' })
  await parkAll()
  later()
  const newer = newerRef(dayFile(a, kwh))
  send(newer)
  await run(5)
  // Med samma värden väntar filerna på varandra tills den äldres timmar är prövade.
  await release(older)
  await run(4)
  await release(newer)
  expect(await run(3)).toBe('[]')
  await release(older)
  expect(await run(2)).toBe('[]')
  expect(await status(newer)).toMatchObject({ phase: 'complete', replies: [APERAK, CONTRL] })
  expect(await status(older)).toMatchObject({ phase: 'complete', replies: [APERAK, CONTRL] })
  expect(await stored(a)).toEqual(own(kwh))
  expect((await allCases(older)).filter(row => row.status !== 'resolved')).toEqual([])
  expect(await rows(`select x.contract_hash=q.contract_hash same,jsonb_array_length(x.replaced_hours) hours from gridex_e66_intake.replaced_deliveries x
    join gridex_e66_intake.qualified q using(source_id) where x.source_id=$1`, [await sourceOf(older)])).toEqual([{ same: true, hours: kwh === 3 ? 24 - done : 24 }])
}, 300000)

it('25.17: en stor ersatt fil som inte hinner klart i en körning blir klar i nästa', async () => {
  const a = single()
  used++
  const twoDays = () => file(wire(a.external, 3, a.day, 3)), older = twoDays()
  const resume = await interruptWhen('gridex_e66_metering_stage.effects', 'insert', 'new.ordinal=40')
  send(older)
  await run(3).then(resume)
  expect(await status(older)).toMatchObject({ phase: 'normalization' })
  await parkAll().then(() => later())
  const newer = newerRef(twoDays())
  send(newer)
  await run(5).then(parkAll)
  const left = async () => (await rows<{ n: number }>(`select count(*)::int n from normalized_metering_values
    where source_message_id=$1 and revision_status='current' and billing_gate_evaluated_at is null`, [await sourceOf(older)]))[0].n
  expect(await left()).toBe(40)
  await release(older)
  Object.assign(slow, { values: 0, value: 1_000 })
  const start = Date.now()
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => Date.now() - start)
  try {
    expect(await run()).toBe('[]')
    // Normaliseringen har 12 sekunder. En sekund per värde ger ett avbrott mitt i sidan om 32.
    expect(Date.now() - start).toBe(12_000)
    expect([slow.values, await left()]).toEqual([12, 28])
    expect(await allCases(older)).toEqual([])
  } finally {
    clock.mockRestore()
    Object.assign(slow, { values: 0, value: 0 })
  }
  // Nästa körning. Den förra körningens tid har löpt ut av sig själv, utan att något annat ändras.
  later()
  expect(await run(2)).toBe('[]')
  expect(slow.values).toBe(28)
  expect(await left()).toBe(0)
  for (let i = 0; i < 2; i++) { await release(newer); await run(3); await release(older); await run(2) }
  for (const payload of [older, newer]) expect(await status(payload)).toMatchObject({ phase: 'complete', replies: [APERAK, CONTRL] })
}, 300000)

it('25.9: den äldre filen ersätts när alla värden är lagrade men inte prövade', async () => {
  const a = single()
  const older = dayFile(a)
  slow.stopAfter = 1
  send(older)
  expect(await run(4)).toContain('interrupted_test_readiness')
  slow.stopAfter = 0
  expect(await status(older)).toMatchObject({ phase: 'readiness' })
  await parkAll()
  later()
  const newer = newerRef(dayFile(a, 5))
  send(newer)
  expect(await run(5)).toBe('[]')
  await release(older)
  expect(await run(3)).toBe('[]')
  expect(await status(older)).toMatchObject({ phase: 'complete', replies: [APERAK, CONTRL] })
  expect(await stored(a)).toEqual(own(5))
}, 300000)

it('25.9, 25.12c: den äldre filen besvaras direkt, och väntan på den nyare syns efter en timme', async () => {
  const a = single()
  const older = dayFile(a)
  let resume = await interruptWhen('gridex_e66_metering_stage.effects', 'insert', 'new.ordinal=8')
  send(older)
  await run(2)
  await resume()
  await parkAll()
  later()
  const newer = newerRef(dayFile(a, 5))
  resume = await interruptWhen('gridex_e66_metering_stage.effects', 'insert', 'new.ordinal=0')
  send(newer)
  await run(2)
  await resume()
  await parkAll()
  await release(older)
  expect(await run(2)).toBe('[]')
  // 25.12c: den äldre filen är redan mottagen och besvarad (U avsnitt 5.2 s. 107).
  expect(await status(older)).toMatchObject({ phase: 'normalization', replies: [APERAK, CONTRL] })
  expect(await cases(older)).toEqual([])
  await rows(`update gridex_e66_intake.delivery_failures set first_at=first_at-interval '2 hours' where source_id=$1`, [await sourceOf(older)])
  await release(older)
  expect(await run()).toBe('[]')
  expect(await cases(older)).toMatchObject([{ status: 'open', cause: 'e66_newer_file_pending' }])
  expect(await stuck()).toContainEqual(expect.objectContaining({ sourceId: await sourceOf(older), waiting: true }))
  await release(newer)
  expect(await run(4)).toBe('[]')
  await release(older)
  expect(await run(3)).toBe('[]')
  expect(await status(older)).toMatchObject({ phase: 'complete', replies: [APERAK, CONTRL] })
  expect(await cases(older)).toMatchObject([{ status: 'resolved' }])
  expect(await stored(a)).toEqual(own(5))
}, 300000)

const serviceRpc = async (name: string, args: Record<string, unknown>) => {
  const { data, error } = await (supabaseService.rpc as unknown as (n: string, a: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>)
    .call(supabaseService, name, args)
  return error ? error.message : data
}
const stuck = async (company: string = c.id) => await serviceRpc('gridex_list_stuck_e66_v1', { p_company: company, p_actor: c.actor }) as Array<Record<string, unknown>>
const decide = (source: string, transaction: string | null, decision: string, note: string | null = null, company: string = c.id, actor = c.actor) =>
  serviceRpc('gridex_decide_stuck_e66_v1', { p_company: company, p_source: source, p_transaction: transaction, p_actor: actor, p_decision: decision, p_note: note })
/** Punkten tillhör en tidigare kund när filen tas emot. Efteråt byter den kund för gott. */
const formerOwner = async (point: Point) => {
  const customer = randomUUID(), site = randomUUID()
  const seed = (sql: string) => stack.db().exec(`set session_replication_role=replica;${sql};set session_replication_role=origin`)
  const [now] = await rows<{ customer_id: string; site_id: string; period: string | null }>(`select p.customer_id,p.site_id,
    (select id from customer_supply_periods s where s.metering_point_id=p.id and s.status='active') period from metering_points p where p.id=$1`, [point.id])
  await seed(`insert into customers(id,company_id,customer_type,full_name) values ('${customer}','${c.id}','private','Tidigare Kund');
    insert into customer_sites(id,company_id,customer_id,facility_id,grid_owner_id) values ('${site}','${c.id}','${customer}','${site}','${c.grid}');
    update metering_points set customer_id='${customer}',site_id='${site}',customer_site_id='${site}' where id='${point.id}';
    update customer_supply_periods set status='cancelled' where id='${now.period ?? customer}';
    insert into customer_supply_periods(id,company_id,customer_id,metering_point_id,start_date,market_start_at,status)
      values ('${site}','${c.id}','${customer}','${point.id}','2026-11-01','2026-10-31T23:00:00Z','active')`)
  return {
    customer,
    change: () => seed(`update metering_points set customer_id='${now.customer_id}',site_id='${now.site_id}',customer_site_id='${now.site_id}' where id='${point.id}';
      update customer_supply_periods set status='cancelled' where id='${site}'`),
    /** Den nya kundens leveransperiod är registrerad. */
    supplied: () => seed(now.period ? `update customer_supply_periods set status='active' where id='${now.period}'`
      : `insert into customer_supply_periods(company_id,customer_id,metering_point_id,start_date,market_start_at,status)
        values ('${c.id}','${now.customer_id}','${point.id}','2026-11-01','2026-10-31T23:00:00Z','active')`),
  }
}
/** Filen stannar före den valda timmen. Därefter byter punkten kund. */
const changedOwner = async (several: boolean, hour = 0, ownPoint = several) => {
  const a = ownPoint ? { ...await register(newId()), day: 14 } : single(), b = await register(newId())
  const owner = await formerOwner(a)
  const payload = several ? file(wire(a.external), wire(b.external)) : dayFile(a)
  const resume = await interruptWhen(`gridex_e66_metering_stage.${several ? 'mixed_effects' : 'effects'}`, 'insert', `new.ordinal=${hour}`)
  send(payload)
  expect(await run(2)).toContain('interrupted_test_step')
  await resume()
  await owner.change()
  await release(payload)
  await run(3)
  await release(payload)
  return { a, b, owner, payload, source: await sourceOf(payload) }
}
const openCases = async (payload: string) => (await allCases(payload)).filter(item => item.status !== 'resolved')

it.each([
  ['en serie', false], ['flera serier', true],
])('25.9: punkten har bytt kund för gott, %s: handläggaren prövar om och värdena hamnar på rätt kund', async (_name, several) => {
  const { a, owner, payload, source } = await changedOwner(several)
  const current = several ? account.customer : extra.customer
  expect(await stored(a)).toEqual([])
  const row = (await stuck()).find(item => item.sourceId === source)!
  expect(row).toMatchObject({ canRetry: true, canClose: true, waiting: false, externalPoint: a.external })
  const ide = row.transactionId as string | null
  expect(Boolean(ide)).toBe(several)
  // Utan en entydig leveransperiod gissas ingen kund.
  expect(await decide(source, ide, 'retry')).toBe('supply_period_missing')
  expect(await rows('select 1 from gridex_e66_intake.delivery_decisions where source_id=$1', [source])).toEqual([])
  await owner.supplied()
  // Ett annat bolag och en person utan plattformsroll nekas.
  expect(await decide(source, ide, 'retry', null, principals[1].id)).toMatch(/not_found|e66_decision_forbidden/)
  expect(await decide(source, ide, 'retry', null, c.id, await addActor(false))).toBe('e66_decision_forbidden')
  expect(await decide(source, ide, 'retry')).toBe('ok')
  expect(await run(5)).toBe('[]')
  expect(await stored(a)).toEqual([{ customer_id: current, hours: 24, kwh: 72 }])
  expect(await rows('select count(*)::int n from metering_values where customer_id=$1', [owner.customer])).toEqual([{ n: 0 }])
  expect(await status(payload)).toMatchObject({ phase: several ? 'points_complete' : 'complete', replies: several ? [APERAK, APERAK, CONTRL] : [APERAK, CONTRL] })
  expect(await openCases(payload)).toEqual([])
  expect((await stuck()).filter(item => item.sourceId === source)).toEqual([])
  expect(await rows(`select decision,reattributed,previous_owners#>>'{0,live_owner,0}' before,actor_id from gridex_e66_intake.delivery_decisions where source_id=$1`, [source]))
    .toEqual([{ decision: 'retry', reattributed: true, before: owner.customer, actor_id: c.actor }])
}, 300000)

it.each([
  ['en serie', false], ['flera serier', true],
])('25.9: handläggaren avslutar med skäl, %s: inga värden och inget positivt svar', async (_name, several) => {
  const { a, b, owner, payload, source } = await changedOwner(several)
  const ide = (await stuck()).find(item => item.sourceId === source)!.transactionId as string | null
  expect(await decide(source, ide, 'close', '  ')).toBe('e66_decision_invalid')
  expect(await decide(source, ide, 'close', 'Punkten är såld')).toBe('ok')
  expect(await decide(source, ide, 'close', 'En gång till')).toBe('not_found')
  await owner.supplied()
  await release(payload)
  expect(await run(3)).toBe('[]')
  expect(await stored(a)).toEqual([])
  if (several) expect(await values(b.id)).toEqual(day())
  // Den andra serien får sitt svar som vanligt. Den avslutade får inget.
  expect(await status(payload)).toMatchObject(several
    ? { phase: 'points_complete', replies: [APERAK, CONTRL] } : { phase: 'closed', replies: [CONTRL] })
  expect(await openCases(payload)).toEqual([])
  expect(await rows(`select resolution_notes,resolved_by from ediel_unresolved_items where source_message_id=$1 and resolution_status='closed_with_reason'`, [source]))
    .toEqual([{ resolution_notes: 'Punkten är såld', resolved_by: c.actor }])
}, 300000)

/** Alla värden är lagrade när punkten ändras. Svaret på begäran kan då inte räknas av. */
const heldRequest = async (kind: 'customer' | 'company') => {
  const a = await register(newId())
  const request = await ownRequest(a, '20261114', '20261116')
  const payload = reply(request.reference, wire(a.external), wire(a.external, 4, 15))
  const [before] = await rows<{ value: string }>(`select ${kind}_id value from metering_points where id=$1`, [a.id])
  const other = kind === 'company' ? principals[1].id : randomUUID()
  const move = (value: string) => stack.db().transaction(async tx => {
    await tx.exec('set local session_replication_role=replica')
    if (kind === 'customer') await tx.query(`insert into customers(id,company_id,customer_type,full_name) values ($1,$2,'private','Annan Kund') on conflict do nothing`, [other, c.id])
    await tx.query(`update metering_points set ${kind}_id=$2 where id=$1`, [a.id, value])
  })
  // Före svaren, eller efter svaren och före begäran.
  const resume = await (kind === 'customer'
    ? interruptWhen('ediel_messages', 'insert', "new.direction='outbound' and new.message_family='APERAK'")
    : interruptWhen('gridex_e66_intake.point_request_basis', 'update', 'true'))
  send(payload)
  expect(await run()).toContain('interrupted_test_step')
  expect(await state(payload)).toMatchObject({ phase: 'qualification', hours: 48 })
  await resume()
  await move(other)
  await release(payload)
  await run(2)
  return { a, request, payload, source: await sourceOf(payload), restore: () => move(before.value) }
}
const notUpdated = async (payload: string) => (await allCases(payload)).filter(item => item.reason === 'e66_request_not_updated').map(item => item.status)

it.each([
  ['kund', 'customer', 'timme'], ['kund', 'customer', 'prova'], ['bolag', 'company', 'timme'],
] as const)('25.9: punkten byter %s efter lagringen: begäran uppdateras när felet är rättat (%s, %s)', async (_name, kind, way) => {
  const { request, payload, source, restore } = await heldRequest(kind)
  expect(await requestState(request.id)).toMatchObject({ status: 'sent', received: false })
  expect(await notUpdated(payload)).toEqual(['open'])
  expect(await status(payload)).toMatchObject({ phase: 'qualification', lease_token: null, hourly: true })
  expect((await stuck()).find(item => item.sourceId === source)).toMatchObject({ transactionId: null, cause: 'e66_request_not_updated', canRetry: true, canClose: true })
  // Ett nytt försök utan rättning ger samma ärende, inte ett till.
  await release(payload)
  await run()
  expect(await notUpdated(payload)).toEqual(['open'])
  await restore()
  if (way === 'prova') expect(await decide(source, null, 'retry')).toBe('ok')
  else await release(payload)
  expect(await run(2)).toBe('[]')
  expect(await requestState(request.id)).toEqual({ ...full, hours: 48 })
  expect(await state(payload)).toMatchObject(complete([APERAK, APERAK, CONTRL]))
  expect(await notUpdated(payload)).toEqual(['resolved'])
  expect((await stuck()).filter(item => item.sourceId === source)).toEqual([])
}, 300000)

it('25.9: punkten är hos ett annat bolag en stund under lagringen: begäran blir ändå klar', async () => {
  const a = await register(newId())
  const request = await ownRequest(a, '20261114', '20261116')
  const payload = reply(request.reference, wire(a.external), wire(a.external, 4, 15))
  const move = (company: string) => stack.db().transaction(async tx => {
    await tx.exec('set local session_replication_role=replica')
    await tx.query('update metering_points set company_id=$2 where id=$1', [a.id, company])
  })
  const resume = await step(8)
  send(payload)
  expect(await run()).toContain('interrupted_test_step')
  await resume()
  await move(principals[1].id)
  await release(payload)
  await run()
  expect(await held(a.external)).toEqual([{ status: 'open' }, { status: 'open' }])
  await move(c.id)
  await release(payload)
  expect(await run(2)).toBe('[]')
  expect(await requestState(request.id)).toEqual({ ...full, hours: 48 })
  expect(await state(payload)).toMatchObject(complete([APERAK, APERAK, CONTRL]))
  expect(await openCases(payload)).toEqual([])
}, 300000)

it('25.9: begäran kan inte uppdateras och handläggaren avslutar: värden och svar står kvar', async () => {
  const { a, request, payload, source } = await heldRequest('customer')
  expect(await decide(source, null, 'close', 'Kunden har flyttat')).toBe('ok')
  expect(await run(2)).toBe('[]')
  expect(await state(payload)).toMatchObject(complete([APERAK, APERAK, CONTRL]))
  expect(await requestState(request.id)).toMatchObject({ status: 'sent', received: false })
  expect(await values(a.id)).toEqual([{ customer_id: account.customer, hours: 48, kwh: 24 * 7 }])
  expect(await notUpdated(payload)).toEqual(['resolved'])
}, 300000)

it.each([['utan begäran', false], ['som svar på begäran', true]])('25.9: en nyare fil har ersatt det ena av två dygn, %s: det andra dygnet lagras', async (_name, requested) => {
  const a = await register(newId()), b = await register(newId())
  const request = requested ? await ownRequest(a, '20261114', '20261116') : null
  const wires = [wire(a.external, 3, 14, 4), wire(b.external)]
  const older = request ? reply(request.reference, ...wires) : file(...wires)
  later()
  const newer = file(wire(a.external, 9), wire(b.external, 5)).replace(/(IDE\+24\+)H/g, '$1N')
  send(newer)
  expect(await run(3)).toBe('[]')
  expect(await values(a.id)).toEqual(day(9))
  send(older)
  expect(await run(5)).toBe('[]')
  expect(await status(older)).toMatchObject({ phase: 'points_complete', replies: [APERAK, APERAK, CONTRL] })
  expect((await openCases(older)).map(item => item.reason)).toEqual(requested ? ['e66_series_not_requested'] : [])
  expect(await replaced(older)).toEqual([{ n: 48, hours: 48 }])
  // Det nyare dygnet står kvar. Det andra kommer från den äldre filen.
  expect(await values(a.id)).toEqual([{ customer_id: account.customer, hours: 48, kwh: 24 * 9 + 24 * 4 }])
  expect(await values(b.id)).toEqual(day(5))
  if (request) expect(await requestState(request.id)).toEqual({ status: 'sent', received: false, coverage: 'partial', missing: 24, hours: 24 })
}, 300000)

it('25.9: timmar som redan ligger på förra kunden flyttas aldrig', async () => {
  const { a, owner, source } = await changedOwner(false, 8)
  await owner.supplied()
  const before = await stored(a)
  expect(before).toEqual([{ customer_id: owner.customer, hours: 8, kwh: 24 }])
  expect(await decide(source, null, 'retry')).toBe('stored_for_other_customer')
  expect(await stored(a)).toEqual(before)
  expect(await decide(source, null, 'close', 'Hanteras manuellt')).toBe('ok')
  expect(await stored(a)).toEqual(before)
}, 300000)

it('25.9: ett svar på förra kundens begäran och en punkt som lämnat bolaget kan inte prövas om', async () => {
  const a = single(), b = { ...await register(newId()), day: 14 }
  const owner = await formerOwner(a)
  const [{ site_id: site }] = await rows<{ site_id: string }>('select site_id from metering_points where id=$1', [a.id])
  const request = await ownRequest(a, `202611${a.day}`, `202611${a.day + 1}`, 'meter_values', c, { customer: owner.customer, site })
  const first = reply(request.reference, wire(a.external, 3, a.day)), second = dayFile(b)
  const resume = await interruptWhen('gridex_e66_metering_stage.effects', 'insert', 'new.ordinal=0')
  send(first)
  await run(2)
  send(second)
  await run(2)
  await resume()
  await owner.change()
  await owner.supplied()
  await stack.db().transaction(async tx => {
    await tx.exec('set local session_replication_role=replica')
    await tx.query('update metering_points set company_id=$2 where id=$1', [b.id, principals[1].id])
  })
  await release(first)
  await release(second)
  await run(3)
  await release(first)
  await release(second)
  expect(await decide(await sourceOf(first), null, 'retry')).toBe('request_of_other_customer')
  expect(await decide(await sourceOf(second), null, 'retry')).toBe('point_left_company')
  expect(await stored(a)).toEqual([])
  expect(await rows('select count(*)::int n from metering_values where metering_point_id=$1', [b.id])).toEqual([{ n: 0 }])
}, 300000)

/** Filer för en mätpunkt i den ordning de kommer. Varje fil ska gå klart utan ärende. */
const inOrder = async (read: () => Promise<unknown[]>, ...files: Array<[payload: string, stored: number]>) => {
  for (const [payload, kwh] of files) {
    send(payload)
    const errors = await run(3)
    // Ett flöde med en serie prövar 16 timmar för fakturering i varje körning.
    for (let i = 0; i < 8 && !/complete$/.test(String((await status(payload)).phase)); i++) expect(await run()).toBe('[]')
    expect({ errors, cases: (await allCases(payload)).map(item => item.reason), kwh: ((await read()) as Array<{ kwh: number }>)[0]?.kwh })
      .toEqual({ errors: '[]', cases: [], kwh })
    expect((await status(payload)).phase).toMatch(/^(points_)?complete$/)
    later()
  }
}
const unique = (raw: string) => raw.replace(/IDE\+24\+[^']+/g, () => 'IDE+24+N' + randomUUID().replaceAll('-', '').slice(0, 20))
// En serie går det vanliga flödet på en punkt i leverans. Flera serier går stegen, med en ny granne i varje fil.
const flows = (name: string, first: number, proof: (kwh: (day: number, value: number, next?: number) => Promise<string>, read: () => Promise<unknown[]>) => Promise<void>) => {
  it('25.9b: en serie, ' + name, () => proof(
    async (offset, value, next) => unique(hourlyDayWire({ companyId: c.id, actorUserId: c.actor, pointId: extra.pointId, external: extra.point, customerId: extra.customer,
      siteId: extra.site, gridId: c.grid, sender: c.ediel, agent: gridex.ediel, receiver: NETWORK }, 2026, 12, first + offset, () => String(value), true, false, next).raw),
    () => rows(`select sum(quantity_kwh)::int kwh from normalized_metering_values where metering_point_id=$1 and revision_status='current'
      and period_start>=$2::timestamptz and period_start<$2::timestamptz+make_interval(days=>$3)`, [extra.pointId, `2026-12-0${first}T00:00+01:00`, first === 3 ? 4 : 2])), 300000)
  it('25.9b: flera serier, ' + name, async () => {
    const a = await register(newId())
    await proof(async (offset, value, next) => unique(file(wire(a.external, value, 14 + offset, next), wire((await register(newId())).external))), () => values(a.id))
  }, 300000)
}
flows('dag för dag, och dag 1 rättas efter dag 2', 1, async (f, read) => {
  await inOrder(read, [await f(0, 3), 72])
  await inOrder(read, [await f(1, 4), 168])
  await inOrder(read, [await f(0, 9), 312])
})
flows('period efter period, och den första rättas', 3, async (f, read) => {
  await inOrder(read, [await f(0, 3, 3), 144])
  await inOrder(read, [await f(2, 4, 4), 336])
  await inOrder(read, [await f(0, 9, 9), 624])
})
flows('en period som täcker två lagrade dygn ersätter båda', 9, async (f, read) => {
  await inOrder(read, [await f(0, 3), 72])
  await inOrder(read, [await f(1, 4), 168])
  await inOrder(read, [await f(0, 5, 6), 264])
})
flows('ett dygn ersätter en del av en lagrad period', 7, async (f, read) => {
  await inOrder(read, [await f(0, 3, 4), 168])
  await inOrder(read, [await f(0, 9), 312])
  await inOrder(read, [await f(1, 1), 240])
})

const novemberFile = (day: number, value: number, next?: number) => unique(hourlyDayWire({ companyId: c.id, actorUserId: c.actor, pointId: answers.pointId, external: answers.point,
  customerId: answers.customer, siteId: answers.site, gridId: c.grid, sender: c.ediel, agent: gridex.ediel, receiver: NETWORK }, 2026, 11, day, () => String(value), true, false, next).raw)
const novemberDays = (day: number) => rows(`select n.customer_id,date_part('day',n.period_start at time zone 'Europe/Stockholm')::int as day,count(*)::int hours,sum(n.quantity_kwh)::int kwh
  from normalized_metering_values n where n.metering_point_id=$1 and n.revision_status='current' and n.period_start>=$2::timestamptz and n.period_start<$2::timestamptz+interval '2 days'
  group by 1,2 order by 2`, [answers.pointId, `2026-11-${day}T00:00+01:00`])
const finished = async (payload: string) => {
  for (let i = 0; i < 10 && !/complete$/.test(String((await status(payload))?.phase)); i++) expect(await run()).toBe('[]')
  // Svaret skapas i körningen efter den som gör filen klar.
  expect(await run(2)).toBe('[]')
  expect((await openCases(payload)).filter(item => item.reason !== 'e66_open_request_not_referenced')).toEqual([])
}

it('25.9b: en serie, en äldre fil för två dygn ersätter aldrig det nyare dygnet, och det andra dygnet lagras', async () => {
  const older = novemberFile(27, 3, 4)
  later()
  const newer = novemberFile(27, 9)
  send(newer)
  await finished(newer)
  send(older)
  await finished(older)
  expect(await status(older)).toMatchObject({ phase: 'complete', replies: [APERAK, CONTRL] })
  expect(await novemberDays(27)).toEqual([
    { customer_id: answers.customer, day: 27, hours: 24, kwh: 24 * 9 }, { customer_id: answers.customer, day: 28, hours: 24, kwh: 24 * 4 }])
  expect(await rows(`select count(*)::int n from normalized_metering_values where source_message_id=$1 and billing_gate_evaluated_at is null`, [await sourceOf(older)])).toEqual([{ n: 0 }])
  expect(await rows(`select jsonb_array_length(replaced_hours) n from gridex_e66_intake.replaced_deliveries where source_id=$1`, [await sourceOf(older)])).toEqual([{ n: 24 }])
}, 300000)

it('25.9b: en serie, ett äldre dygn ersätter aldrig en nyare fil för två dygn, och får sitt svar', async () => {
  const older = novemberFile(25, 3)
  later()
  const newer = novemberFile(25, 9, 5)
  send(newer)
  await finished(newer)
  send(older)
  await finished(older)
  expect(await status(older)).toMatchObject({ phase: 'complete', replies: [APERAK, CONTRL] })
  expect((await novemberDays(25)).map(row => row.kwh)).toEqual([24 * 9, 24 * 5])
}, 300000)

it('25.9b: en nyare fil som bekräftar värdet räknas, så en fil däremellan ersätter det inte', async () => {
  const a = await register(newId()), b = await register(newId()), x = await register(newId())
  const first = unique(file(wire(a.external, 3), wire(x.external)))
  later()
  const between = unique(file(wire(a.external, 9), wire(b.external)))
  later()
  const confirming = unique(file(wire(a.external, 3, 14, 4), wire(b.external, 5)))
  for (const payload of [first, confirming, between]) {
    send(payload)
    expect(await run(4)).toBe('[]')
    expect(await openCases(payload)).toEqual([])
  }
  expect(await values(a.id)).toEqual([{ customer_id: account.customer, hours: 48, kwh: 24 * 7 }])
  expect(await values(b.id)).toEqual(day(5))
}, 300000)

it('25.9b: samma tid i två filer med olika period avgör inget: värdet står kvar och ett ärende öppnas', async () => {
  const a = await register(newId()), b = await register(newId()), x = await register(newId())
  const first = unique(file(wire(a.external, 3), wire(b.external)))
  const same = unique(file(wire(a.external, 9, 14, 4), wire(x.external)))
  send(first)
  expect(await run(3)).toBe('[]')
  send(same)
  await run(3)
  expect(await values(a.id)).toEqual(day(3))
  expect((await openCases(same)).map(item => item.reason)).toEqual(['utilts_consumption_correction_not_newer'])
}, 300000)

it('25.9b: en nyare fil med annan period rör aldrig timmar som ligger på en annan kund eller ett annat bolag', async () => {
  const a = await register(newId()), b = await register(newId()), x = await register(newId())
  const owner = await formerOwner(a)
  send(unique(file(wire(a.external, 3), wire(b.external))))
  expect(await run(3)).toBe('[]')
  expect(await values(a.id)).toEqual([{ customer_id: owner.customer, hours: 24, kwh: 72 }])
  const before = await rows('select id,customer_id,value_kwh,is_current from metering_values where metering_point_id=$1 order by id', [a.id])
  await owner.change()
  await owner.supplied()
  later()
  const newer = unique(file(wire(a.external, 9, 14, 4), wire(x.external)))
  send(newer)
  await run(3)
  expect(await rows('select id,customer_id,value_kwh,is_current from metering_values where metering_point_id=$1 order by id', [a.id])).toEqual(before)
  expect((await openCases(newer)).length).toBe(1)
  // Samma mätpunkt hos ett annat bolag har egna värden.
  const foreign = principals[1]
  expect(await rows('select count(*)::int n from metering_values where company_id=$1', [foreign.id])).toEqual([{ n: 0 }])
}, 300000)

it('25.9b: en redan fakturerad timme som en nyare fil med annan period ändrar går den vanliga rättelsevägen', async () => {
  const a = await register(newId()), b = await register(newId()), x = await register(newId())
  send(unique(file(wire(a.external, 3), wire(b.external))))
  expect(await run(3)).toBe('[]')
  const [hour] = await rows<{ id: string; meter: string; starts: string; ends: string }>(`select id,source_metering_value_id meter,period_start starts,period_end ends
    from normalized_metering_values where metering_point_id=$1 order by period_start limit 1`, [a.id])
  const underlay = randomUUID()
  await stack.db().transaction(async tx => {
    await tx.exec('set local session_replication_role=replica')
    await tx.query(`insert into billing_underlays(id,company_id,customer_id,metering_point_id,status,energy_direction,billing_period_start,billing_period_end)
      values ($1,$2,$3,$4,'exported','consumption','2026-11-01','2026-11-30')`, [underlay, c.id, account.customer, a.id])
    await tx.query(`insert into billing_underlay_items(id,company_id,billing_underlay_id,metering_point_id,source_normalized_metering_value_id,period_start,period_end,quantity,unit)
      values (gen_random_uuid(),$1,$2,$3,$4,$5,$6,3,'kWh')`, [c.id, underlay, a.id, hour.id, hour.starts, hour.ends])
    await tx.query(`insert into gridex_billing_source.underlay_bindings(underlay_id,company_id,source_basis,source_basis_hash,exact_total_kwh) values ($1,$2,'{}',$3,3)`, [underlay, c.id, 'a'.repeat(64)])
  })
  later()
  send(unique(file(wire(a.external, 9, 14, 4), wire(x.external))))
  expect(await run(4)).toBe('[]')
  expect(await values(a.id)).toEqual([{ customer_id: account.customer, hours: 48, kwh: 24 * 13 }])
  // Fakturans underlag står kvar. Rättelsen är registrerad mot det.
  expect(await rows(`select j.previous_normalized_value_id=$2 same,n.quantity_kwh::int kwh,n.revision_status status from gridex_billing_source.correction_journal j
    join normalized_metering_values n on n.id=j.new_normalized_value_id where j.underlay_id=$1 and n.period_start=$3 `, [underlay, hour.id, hour.starts]))
    .toEqual([{ same: true, kwh: 9, status: 'current' }])
  expect(await rows('select source_normalized_metering_value_id id from billing_underlay_items where billing_underlay_id=$1', [underlay])).toEqual([{ id: hour.id }])
}, 300000)

it('25.9b: uppslaget av en lagrad timme använder indexet och läser inte bolagets alla mätvärden', async () => {
  const a = await register(newId()), b = await register(newId())
  send(unique(file(wire(a.external), wire(b.external))))
  expect(await run(3)).toBe('[]')
  const [value] = await rows<{ key: string }>('select canonical_dedupe_key key from metering_values where metering_point_id=$1 limit 1', [a.id])
  const plan = async (prepare = '') => stack.db().transaction(async tx => {
    // Samma villkor som gridex_ingest_metering_value_atomic och consume_owned_e66_meter_scoped_v1 använder.
    await tx.exec(`analyze metering_values; ${prepare}`)
    const result = await tx.query<{ 'QUERY PLAN': string }>(`explain select * from metering_values where company_id='${c.id}'
      and canonical_dedupe_key='${value.key}' and is_current order by created_at desc,id desc limit 1 for update`)
    await tx.rollback()
    return result.rows.map(row => row['QUERY PLAN']).join('\n')
  })
  expect(await plan()).toMatch(/Index Scan using metering_values_current_dedupe_idx[^]*Index Cond: [^\n]*company_id[^\n]*canonical_dedupe_key/)
  // Utan indexet finns bara läsning av fler rader.
  expect(await plan('drop index metering_values_current_dedupe_idx;')).not.toMatch(/Index Cond: [^\n]*canonical_dedupe_key/)
}, 300000)

// 25.9c: en fil som ingen begärde har redan gett timmarna. Sedan kommer svaret på vår egen begäran, eller tvärtom.
type Asked = { point: Point; day: number; days: number; owner: { customer: string; site: string }; send: (values: (hour: number) => number, reference?: string) => Promise<string>; hours: () => Promise<unknown[]> }
const asked = async (several: boolean, novemberDay: number): Promise<Asked> => {
  const point = several ? await register(newId()) : { external: answers.point, id: answers.pointId }
  const owner = several ? { customer: account.customer, site: account.site } : { customer: answers.customer, site: answers.site }
  const dayWire = (external: string, of: (hour: number) => number, date: number) => hourlyDayWire({ companyId: c.id, actorUserId: c.actor, pointId: point.id, external, customerId: owner.customer,
    siteId: owner.site, gridId: c.grid, sender: c.ediel, agent: gridex.ediel, receiver: NETWORK }, 2026, 11, date, hour => String(of(hour)), true).raw
  return { point, day: novemberDay, days: several ? 2 : 1, owner,
    send: async (of, reference) => {
      const wires = [dayWire(point.external, of, novemberDay), ...(several ? [dayWire(point.external, () => 1, novemberDay + 1)] : [])]
      return unique(reference ? reply(reference, ...wires) : file(...wires))
    },
    hours: () => rows(`select count(*)::int hours,sum(n.quantity_kwh)::int kwh from normalized_metering_values n where n.metering_point_id=$1 and n.revision_status='current'
      and n.period_start>=$2::timestamptz and n.period_start<$2::timestamptz+interval '1 day'`, [point.id, `2026-11-${novemberDay}T00:00+01:00`]) }
}
const compact = (day: number) => new Date(Date.UTC(2026, 10, day)).toISOString().slice(0, 10).replaceAll('-', '')
const askFor = (x: Asked) => ownRequest(x.point, compact(x.day), compact(x.day + x.days), 'meter_values', c, x.owner)
const deliver = async (payload: string) => { send(payload); await finished(payload) }
const answered = { status: 'received', received: true, coverage: 'complete', missing: 0 }
const changed = (hour: number) => hour === 7 ? 9 : 3
const ways = [['en serie', false], ['flera serier', true]] as const

it.each(ways)('25.9c: %s: ett nyare svar rättar en timme, de andra timmarna är lika och begäran blir klar', async (_name, several) => {
  const x = await asked(several, 14)
  await deliver(await x.send(() => 3))
  later()
  const request = await askFor(x), answer = await x.send(changed, request.reference)
  await deliver(answer)
  expect(await x.hours()).toEqual([{ hours: 24, kwh: 78 }])
  expect(await status(answer)).toMatchObject({ replies: expect.arrayContaining([APERAK]) })
  expect(await requestState(request.id)).toMatchObject(answered)
}, 300000)

it.each(ways)('25.9c: %s: svaret upprepar samma värden med samma tid, inget ändras och begäran blir klar', async (_name, several) => {
  const x = await asked(several, 15)
  const request = await askFor(x), first = await x.send(() => 3), answer = await x.send(() => 3, request.reference)
  await deliver(first)
  const before = await rows('select id from metering_values where metering_point_id=$1 order by id', [x.point.id])
  // Filen nämner inte begäran, men lagras. En person ser frågan tills svaret har kommit.
  expect((await openCases(first)).map(item => item.reason)).toEqual(['e66_open_request_not_referenced'])
  expect(await requestState(request.id)).toMatchObject({ status: 'sent', received: false })
  await deliver(answer)
  expect(await openCases(first)).toEqual([])
  expect(await rows('select id from metering_values where metering_point_id=$1 order by id', [x.point.id])).toEqual(before)
  expect(await requestState(request.id)).toMatchObject(answered)
}, 300000)

it.each(ways)('25.9c: %s: samma tid och ett annat värde avgör inget: värdet står kvar och ett ärende öppnas', async (_name, several) => {
  const x = await asked(several, 29)
  const request = await askFor(x), first = await x.send(() => 3), answer = await x.send(changed, request.reference)
  await deliver(first)
  send(answer)
  await run(5)
  expect(await x.hours()).toEqual([{ hours: 24, kwh: 72 }])
  // Flödet med en serie anger felet som orsak, flera serier anger det som skäl.
  expect((await openCases(answer)).map(item => several ? item.reason : item.cause)).toEqual(['utilts_consumption_correction_not_newer'])
  // Handläggaren ser när svaret till nätägaren ska ha gått (U 5.2: 30 minuter).
  expect(await rows(`select severity,reason from ediel_unresolved_items where source_message_id=$1 and status<>'resolved'`, [await sourceOf(answer)]))
    .toEqual([{ severity: 'critical', reason: expect.stringMatching(/^Filen har ett annat värde än det lagrade .* Svaret på filen ska sändas (senast 20\d\d-\d\d-\d\d kl\. \d\d\.\d\d|inom 30 minuter från att den kom)\.$/) }])
  expect(await requestState(request.id)).toMatchObject({ status: 'sent', received: false })
}, 300000)

it.each(ways)('25.9c: %s: ett äldre svar skriver inte över, och en person ser att begäran inte är besvarad', async (_name, several) => {
  const x = await asked(several, 30)
  const request = await askFor(x), answer = await x.send(changed, request.reference)
  later()
  const newer = await x.send(() => 3)
  await deliver(newer)
  send(answer)
  await run(6)
  expect(await x.hours()).toEqual([{ hours: 24, kwh: 72 }])
  expect((await openCases(newer)).map(item => item.reason)).toEqual(['e66_open_request_not_referenced'])
  // Filen med svaret är redan kvitterad (U 5.2), så ingen svarstid löper medan personen avgör.
  expect(await status(answer)).toMatchObject({ replies: expect.arrayContaining([APERAK]) })
  expect(await requestState(request.id)).toMatchObject({ status: 'sent', received: false })
}, 300000)

it.each(ways)('25.9c: %s: en senare fil som ingen begärde bekräftar eller rättar svaret', async (_name, several) => {
  const x = await asked(several, 16)
  const request = await askFor(x)
  await deliver(await x.send(() => 3, request.reference))
  expect(await requestState(request.id)).toMatchObject(answered)
  later()
  await deliver(await x.send(() => 3))
  expect(await x.hours()).toEqual([{ hours: 24, kwh: 72 }])
  later()
  await deliver(await x.send(changed))
  expect(await x.hours()).toEqual([{ hours: 24, kwh: 78 }])
  expect(await requestState(request.id)).toMatchObject(answered)
}, 300000)

it('25.9c: svaret ändrar en fakturerad timme: rättelsevägen gäller den, inte de fakturerade timmar som är lika', async () => {
  const x = await asked(true, 17)
  await deliver(await x.send(() => 3))
  const billed = await rows<{ id: string; starts: string; ends: string }>(`select id,period_start starts,period_end ends from normalized_metering_values
    where metering_point_id=$1 order by period_start offset 6 limit 2`, [x.point.id])
  const underlay = randomUUID()
  await stack.db().transaction(async tx => {
    await tx.exec('set local session_replication_role=replica')
    await tx.query(`insert into billing_underlays(id,company_id,customer_id,metering_point_id,status,energy_direction,billing_period_start,billing_period_end)
      values ($1,$2,$3,$4,'exported','consumption','2026-11-01','2026-11-30')`, [underlay, c.id, account.customer, x.point.id])
    for (const hour of billed) await tx.query(`insert into billing_underlay_items(id,company_id,billing_underlay_id,metering_point_id,source_normalized_metering_value_id,period_start,period_end,quantity,unit)
      values (gen_random_uuid(),$1,$2,$3,$4,$5,$6,3,'kWh')`, [c.id, underlay, x.point.id, hour.id, hour.starts, hour.ends])
    await tx.query(`insert into gridex_billing_source.underlay_bindings(underlay_id,company_id,source_basis,source_basis_hash,exact_total_kwh) values ($1,$2,'{}',$3,6)`, [underlay, c.id, 'a'.repeat(64)])
  })
  later()
  const request = await askFor(x)
  await deliver(await x.send(changed, request.reference))
  expect(await requestState(request.id)).toMatchObject(answered)
  expect(await rows(`select j.previous_normalized_value_id previous,n.quantity_kwh::int kwh from gridex_billing_source.correction_journal j
    join normalized_metering_values n on n.id=j.new_normalized_value_id where j.underlay_id=$1`, [underlay])).toEqual([{ previous: billed[1].id, kwh: 9 }])
}, 300000)

it('25.9c: frågorna som körs för varje timme slår upp raderna i index', async () => {
  const x = await asked(true, 18)
  await deliver(await x.send(() => 3))
  const [found] = await rows<{ value: string; series: string }>(`select r.value_id value,k.series_id series from gridex_utilts_binding.metering_application_receipts r
    join gridex_utilts_binding.contracts k on (k.company_id,k.source_message_id,k.transaction_id)=(r.company_id,r.source_message_id,r.transaction_id)
    join metering_values m on m.id=r.value_id where m.metering_point_id=$1 limit 1`, [x.point.id])
  const plan = async (sql: string, prepare = '') => stack.db().transaction(async tx => {
    // Tabellerna är små i provet. Frågan är om villkoret kan slås upp i ett index alls.
    await tx.exec(`set local enable_seqscan=off; ${prepare}`)
    const result = await tx.query<{ 'QUERY PLAN': string }>('explain ' + sql)
    await tx.rollback()
    return result.rows.map(row => row['QUERY PLAN']).join('\n')
  })
  const receipts = `select 1 from gridex_utilts_binding.metering_application_receipts r where (r.company_id,r.environment,r.value_id)=('${c.id}','test','${found.value}')`
  expect(await plan(receipts)).toMatch(/metering_application_receipts_value_idx[^]*Index Cond: [^\n]*value_id/)
  expect(await plan(receipts, 'drop index gridex_utilts_binding.metering_application_receipts_value_idx;')).not.toMatch(/Index Cond: [^\n]*value_id/)
  // Versionerna av samma serie och de filer som har lämnat samma värde. Villkoren tas ur funktionerna.
  // Sedan 678001 vidarebefordrar de gamla funktionerna anropen till dessa två.
  const bodies = await rows<{ body: string }>(`select prosrc body from pg_proc where oid in (
    'gridex_e66_intake.consume_e66_value_v1(uuid,uuid,text,integer,uuid,jsonb,uuid[],text,bytea)'::regprocedure,
    'gridex_e66_intake.source_probe_of_v1(uuid,uuid,text,integer,jsonb,text)'::regprocedure)`)
  expect(bodies).toHaveLength(2)
  const conditions = bodies.flatMap(({ body }) => [...body.matchAll(/WHERE (h\.company_id=p_company_id AND coalesce\([^]*?)\s+AND jsonb_build_array\(h\./g)].map(match => match[1]))
  expect(conditions).toHaveLength(3)
  for (const condition of conditions) {
    const sql = `select h.* from meter_reading_series h where ${condition.replaceAll(/(?:sc046_own|series_row)\.(\w+)/g, (_all, column: string) =>
      `(select own.${column} from meter_reading_series own where own.id='${found.series}')`).replaceAll('p_company_id', `'${c.id}'`)}`
    expect(await plan(sql, 'drop index meter_reading_series_company_period_idx;')).toMatch(/meter_reading_series_versions_idx[^]*Index Cond: [^\n]*external_metering_point_id[^\n]*period_start/)
  }
  const stated = bodies.flatMap(({ body }) => [...body.matchAll(/AND h\.id=ANY\(ARRAY\((SELECT sc046_old\.id UNION ALL [^]*?v_result\.id\))\)\)/g)].map(match => match[1]))
  expect(stated).toHaveLength(1)
  expect(await plan(`select 1 from meter_reading_series h where h.company_id='${c.id}' and h.id=any(array(${stated[0]
    .replaceAll('sc046_old.id', `'${found.series}'::uuid`).replaceAll('v_result.id', `'${found.value}'::uuid`).replaceAll('p_company_id', `'${c.id}'::uuid`)}))`, 'drop index meter_reading_series_company_period_idx; drop index meter_reading_series_versions_idx;'))
    .toMatch(/meter_reading_series_pkey[^]*Index Cond: \(id = ANY/)
}, 300000)

// 25.12c: varje serie besvaras inom 30 minuter, även när en person måste avgöra (U avsnitt 3.6.6 s. 37, 5.2 s. 101 och 107).
const reject = (source: string, transaction: string | null, code: string, company: string = c.id, actor = c.actor) =>
  serviceRpc('gridex_reject_stuck_e66_v1', { p_company: company, p_source: source, p_transaction: transaction, p_actor: actor, p_code: code, p_note: 'Kontrollerat mot avtalet' })
const stuckRow = async (source: string) => (await stuck()).find(item => item.sourceId === source)
const sentReplies = (payload: string) => rows<{ family: string; outcome: string; codes: string[]; queued: number }>(`select a.message_family family,a.ack_outcome outcome,
    array(select t#>>'{elements,3,0}' from jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(a.raw_payload)) t where t->>'tag'='STS' and t#>>'{elements,1,0}'='E01') codes,
    (select count(*)::int from ediel_outbox o where o.ediel_message_id=a.id) queued
  from ediel_messages m join ediel_messages a on a.related_message_id=m.id and a.direction='outbound' where m.raw_payload=$1 and a.message_family<>'CONTRL' order by 1,2`, [payload])
const positiveReply = { family: APERAK, outcome: 'positive', codes: [], queued: 1 }
const errorReply = (code: string) => ({ family: ERR, outcome: 'negative', codes: [code], queued: 1 })
const openRows = (source: string) => rows(`select severity,reason,extracted_identifiers->>'replyDueAt' due from ediel_unresolved_items where source_message_id=$1 and status='open' and extracted_identifiers ? 'reason'`, [source])

it.each(['46', '46::260'])('SIM-77: saknat timvärde med STS+8+%s', async quality => {
  const point = await register(newId())
  const payload = file(wire(point.external).replace("QTY+136:3'", "QTY+136:NULL'").replace("STS+7++21::260'", `STS+8+${quality}'`))
  expect(payload).toContain("QTY+136:NULL'")
  send(payload)
  const errors = await run(3)
  const source = await sourceOf(payload)
  if (quality === '46') {
    // Mottagningen ska kvitteras även om ett saknat timvärde stoppar faktureringen.
    expect(JSON.parse(errors)).toEqual(['readiness: e66_readiness_unavailable'])
    expect(await sentReplies(payload)).toEqual([positiveReply])
    expect(await cases(payload)).not.toContainEqual(expect.objectContaining({ cause: 'utilts_quantity_quality_unsupported' }))
    return
  }
  expect(errors).toContain('utilts_quantity_quality_unsupported')
  const [stamp] = await rows<{ due: Date }>(`select least(m.message_received_at,e.received_at,m.created_at)+interval '30 minutes' as due
    from ediel_messages m left join inbound_email_messages e on (e.company_id,e.environment,e.id)=(m.company_id,m.environment,m.inbound_email_message_id)
    where m.id=$1 and m.company_id=$2`, [source, c.id])
  const checkReview = async () => {
    expect(await state(payload)).toMatchObject({ phase: 'qualification', replies: [CONTRL], unqueued: 0 })
    expect(await cases(payload)).toEqual([{ status: 'open', reason: 'e66_delivery_failed', cause: 'utilts_quantity_quality_unsupported' }])
    const open = await openRows(source)
    expect(open).toEqual([{ severity: 'critical', due: expect.any(String), reason: expect.stringMatching(/kvalitetskod.*senast/) }])
    expect(new Date(String(open[0].due))).toEqual(stamp.due)
    expect(await stuckRow(source)).toMatchObject({ answered: false, rejectCode: null, replyDueAt: open[0].due })
    expect(await values(point.id)).toEqual([])
  }
  await checkReview()
  expect(await decide(source, null, 'retry')).toBe('ok')
  await run()
  await checkReview()
}, 300000)

it.each(ways.flatMap(([name, several]) => [[name, 'perioden är fel', several, 'E50'], [name, 'annat fel', several, 'E14'], [name, 'fel nätägare', several, 'E55'], [name, 'punkten har lämnat bolaget', several, 'E10']] as const))(
  '25.12c: %s, %s: handläggaren svarar att värdet inte kan lagras, en gång och med rätt kod', async (_name, _cause, several, code) => {
  const { a, b, owner, payload, source } = await changedOwner(several, 0, true)
  const row = (await stuckRow(source))!, ide = row.transactionId as string | null
  // Ärendet är brådskande och visar när svaret ska ha gått.
  expect(row).toMatchObject({ answered: false, replyDueAt: expect.any(String), rejectCode: 'E50' })
  expect(await openRows(source)).toEqual([{ severity: 'critical', due: expect.any(String), reason: expect.stringMatching(/Svaret på filen ska sändas senast 2026-12-\d\d kl\. \d\d\.\d\d\.$/) }])
  const change = (sql: string) => stack.db().exec(`set session_replication_role=replica;${sql};set session_replication_role=origin`)
  if (code === 'E14') {
    await owner.supplied()
    // En del av perioden utanför: fortfarande fel period (U bilaga 2).
    const [period] = await rows<{ id: string; start: string | null }>('select id,market_start_at::text start from customer_supply_periods where company_id=$1 and metering_point_id=$2 and status=\'active\'', [c.id, a.id])
    await change(`update customer_supply_periods set market_start_at=(select (k.contract#>>'{observations,1,periodStart}')::timestamptz
      from gridex_utilts_binding.contracts k where k.source_message_id='${source}' and k.contract#>>'{metering,meteringPointId}'='${a.id}') where id='${period.id}'`)
    expect(await stuckRow(source)).toMatchObject({ rejectCode: 'E50' })
    await change(`update customer_supply_periods set market_start_at=${period.start ? `'${period.start}'` : 'null'} where id='${period.id}'`)
  }
  if (code === 'E55') await change(`update metering_points set grid_owner_id=(select id from grid_owners where id<>'${c.grid}' limit 1) where id='${a.id}'`)
  if (code === 'E10') await change(`update metering_points set company_id='${principals[1].id}' where id='${a.id}'`)
  try {
    expect(await stuckRow(source)).toMatchObject({ rejectCode: code })
    expect(await reject(source, ide, code === 'E14' ? 'E50' : 'E14')).toBe('code_changed')
    expect(await reject(source, ide, code, principals[1].id)).toMatch(/not_found|e66_decision_forbidden/)
    expect(await reject(source, ide, code, c.id, await addActor(false))).toBe('e66_decision_forbidden')
    expect(await sentReplies(payload)).toEqual(several ? [positiveReply] : [])
    expect(await reject(source, ide, code)).toBe('ok')
    expect(await reject(source, ide, code)).toBe('not_found')
    await release(payload)
    expect(await run(3)).toBe('[]')
  } finally {
    await change(`update metering_points set company_id='${c.id}',grid_owner_id='${c.grid}' where id='${a.id}'`)
  }
  if (code !== 'E14') await owner.supplied()
  await release(payload)
  expect(await run(2)).toBe('[]')
  expect(await sentReplies(payload)).toEqual(several ? [positiveReply, errorReply(code)] : [errorReply(code)])
  expect(await stored(a)).toEqual([])
  if (several) expect(await values(b.id)).toEqual(day())
  expect(await openRows(source)).toEqual([])
  expect(await stuckRow(source)).toBeUndefined()
}, 300000)

it.each(ways)('25.12c: %s: samma tid och ett annat värde besvaras aldrig positivt, och värdet som gäller står kvar', async (_name, several) => {
  const x = await asked(several, 19), first = await x.send(() => 3), other = await x.send(changed)
  await deliver(first)
  send(other)
  await run(5)
  const source = await sourceOf(other), row = (await stuckRow(source))!
  expect(row).toMatchObject({ answered: false, rejectCode: 'E14', replyDueAt: expect.any(String) })
  const before = (await sentReplies(other)).length
  expect(await reject(source, row.transactionId as string | null, 'E14')).toBe('ok')
  await release(other)
  expect(await run(3)).toBe('[]')
  expect((await sentReplies(other)).slice(before)).toEqual([errorReply('E14')])
  expect(await x.hours()).toEqual([{ hours: 24, kwh: 72 }])
  // Nästa rättelse med nyare tid tas emot som vanligt.
  later()
  await deliver(await x.send(changed))
  expect(await x.hours()).toEqual([{ hours: 24, kwh: 78 }])
}, 300000)

it.each(ways)('25.12c: %s: en rättelse med nyare tid som stannar hos oss besvaras en gång, och aldrig igen', async (_name, several) => {
  for (const [n, end] of (['klar', 'avslutas'] as const).entries()) {
    const x = await asked(several, 20 + n)
    await deliver(await x.send(() => 3))
    later()
    const correction = await x.send(changed)
    const table = `gridex_e66_metering_stage.${several ? 'mixed_effects' : 'effects'}`
    await stack.db().exec(`create or replace function public.prov_rattelse() returns trigger language plpgsql as $$ begin raise exception 'utilts_consumption_correction_head_ambiguous' using errcode='P0U01'; end $$;
      create trigger prov_rattelse before insert on ${table} for each row when (new.ordinal=7) execute function public.prov_rattelse()`)
    send(correction)
    await run(3)
    const source = await sourceOf(correction), row = (await stuckRow(source))!, ide = row.transactionId as string | null
    const sent = await sentReplies(correction)
    expect(sent.every(item => item.outcome === 'positive' && item.queued === 1)).toBe(true)
    expect(sent).toHaveLength(several ? 2 : 1)
    expect(await x.hours()).not.toEqual([{ hours: 24, kwh: 78 }])
    expect(row).toMatchObject({ answered: true, rejectCode: null, replyDueAt: null })
    expect(await reject(source, ide, 'E14')).toBe('already_answered')
    // Omkörning ger inget nytt svar.
    await release(correction)
    await run(2)
    expect(await sentReplies(correction)).toEqual(sent)
    await stack.db().exec(`drop trigger prov_rattelse on ${table}`)
    if (end === 'avslutas') expect(await decide(source, ide, 'close', 'Rättas för hand')).toBe('ok')
    await release(correction)
    for (let i = 0; i < 5; i++) expect(await run()).toBe('[]')
    expect(await sentReplies(correction)).toEqual(sent)
    if (end === 'klar') expect(await x.hours()).toEqual([{ hours: 24, kwh: 78 }])
    expect(await openCases(correction)).toEqual([])
    expect(await stuckRow(source)).toBeUndefined()
  }
}, 600000)

it('25.12c: värdena är lagrade men kan inte faktureras ännu: positivt svar direkt, och inget nytt när filen blir klar', async () => {
  const a = single(), payload = dayFile(a)
  slow.stopAfter = 1
  send(payload)
  await run(3)
  expect(await status(payload)).toMatchObject({ phase: 'readiness', replies: [APERAK, CONTRL] })
  expect(await stored(a)).toEqual(own(3))
  slow.stopAfter = 0
  await release(payload)
  expect(await run(4)).toBe('[]')
  expect(await status(payload)).toMatchObject({ phase: 'complete', replies: [APERAK, CONTRL] })
  expect(await openCases(payload)).toEqual([])
}, 300000)

// Den nyare filen stannar. En äldre fil för samma timmar kommer före eller efter att en person har avgjort den nyare.
const newerStops = async (several: boolean, day: number) => {
  const x = await asked(several, day), table = `gridex_e66_metering_stage.${several ? 'mixed_effects' : 'effects'}`
  // Dygnen före den 14 ska också ligga inom leveransen, annars är rätt svar E50.
  const from = day < 14 ? '2026-11-01' : '2026-11-14'
  if (!several) await stack.db().exec(`set session_replication_role=replica;
    update customer_supply_periods set start_date='${from}',actual_start_date=case when actual_start_date is null then null else date '${from}' end,
      market_start_at=case when market_start_at is null then null else timestamptz '${from}T00:00+01:00' end where metering_point_id='${x.point.id}' and status='active';
    set session_replication_role=origin`)
  const blocked = async (payload: string) => {
    await stack.db().exec(`create or replace function public.prov_nyare() returns trigger language plpgsql as $$ begin raise exception 'utilts_consumption_raw_conflict' using errcode='P0U01'; end $$;
      drop trigger if exists prov_nyare on ${table}; create trigger prov_nyare before insert on ${table} for each row when (new.ordinal=0) execute function public.prov_nyare()`)
    send(payload)
    for (let i = 0; i < 4; i++) { await run(1); await release(payload) }
    await stack.db().exec(`drop trigger prov_nyare on ${table}`)
    const source = await sourceOf(payload)
    // Den nyare körs inte om av sig själv medan den äldre kommer.
    await rows("update gridex_e66_intake.work set ready_at='2030-01-01' where source_id=$1", [source])
    return { source, stopped: (await stuck()).filter(item => item.sourceId === source) }
  }
  return { ...x, blocked }
}
// Varje körning tar en fil. En fil som skjuts upp släpps först när de andra har fått sin tur.
const settle = async (...payloads: string[]) => {
  for (let i = 0; i < 3; i++) { for (const payload of payloads) await release(payload); await run(payloads.length + 1) }
}

it.each(ways.flatMap(([name, several], n) => (['före', 'efter'] as const).map((when, m) => [name, when, several, 17 + n * 5 + m] as const)))(
  '25.12c: %s: den nyare filen avvisas och den äldre, som kom %s beslutet, gäller och lagras utan nytt svar', async (_name, when, several, day) => {
  const x = await newerStops(several, day), older = await x.send(() => 3)
  later()
  const newer = await x.send(() => 5), { source, stopped } = await x.blocked(newer)
  expect(stopped).toHaveLength(several ? 2 : 1)
  const positive = Array(several ? 2 : 1).fill(positiveReply)
  if (when === 'före') {
    send(older)
    await run(2)
    expect(await sentReplies(older)).toEqual(positive)
    expect(await x.hours()).toEqual([{ hours: 0, kwh: null }])
  }
  for (const item of stopped) expect(await reject(source, item.transactionId as string | null, item.rejectCode as string)).toBe('ok')
  if (when === 'efter') send(older)
  await settle(older, newer)
  expect(await x.hours()).toEqual([{ hours: 24, kwh: 72 }])
  expect(await sentReplies(older)).toEqual(positive)
  expect(await sentReplies(newer)).toEqual(stopped.map(item => errorReply(item.rejectCode as string)))
  expect([...await openCases(older), ...await openCases(newer)]).toEqual([])
  expect((await stuck()).filter(item => item.sourceId === source)).toEqual([])
  // Nästa rättelse bygger på den äldre filen, inte på den avvisade.
  later()
  await deliver(await x.send(changed))
  expect(await x.hours()).toEqual([{ hours: 24, kwh: 78 }])
}, 600000)

it.each(ways)('25.12c: %s: den äldre filen ändrar ett ännu äldre lagrat värde när den nyare avvisas', async (_name, several) => {
  const x = await newerStops(several, 22)
  await deliver(await x.send(() => 2))
  later()
  const older = await x.send(() => 3)
  later()
  const newer = await x.send(() => 5), { source, stopped } = await x.blocked(newer)
  send(older)
  await run(2)
  const before = await sentReplies(older)
  expect(await x.hours()).toEqual([{ hours: 24, kwh: 48 }])
  // En rättelse med nyare tid är redan besvarad positivt. Bara den som inte är besvarad kan avvisas.
  for (const item of stopped) expect(await reject(source, item.transactionId as string | null, item.rejectCode as string)).toBe('ok')
  await settle(older, newer)
  expect(await x.hours()).toEqual([{ hours: 24, kwh: 72 }])
  expect(await sentReplies(older)).toEqual(before)
  expect([...await openCases(older), ...await openCases(newer)]).toEqual([])
  // Rättelsen går genom hela kedjan utan den avvisade versionen.
  later()
  await deliver(await x.send(changed))
  expect(await x.hours()).toEqual([{ hours: 24, kwh: 78 }])
}, 600000)

it('25.12c: den äldre filen svarar på vår begäran och den nyare avvisas: begäran blir klar', async () => {
  const x = await newerStops(false, 23), request = await askFor(x), older = await x.send(() => 3, request.reference)
  later()
  const newer = await x.send(() => 5), { source, stopped } = await x.blocked(newer)
  send(older)
  await run(2)
  expect(await requestState(request.id)).toMatchObject({ status: 'sent', received: false })
  expect(await reject(source, null, stopped[0].rejectCode as string)).toBe('ok')
  await settle(older, newer)
  expect(await x.hours()).toEqual([{ hours: 24, kwh: 72 }])
  expect(await requestState(request.id)).toMatchObject(answered)
  expect(await sentReplies(older)).toEqual([positiveReply])
}, 300000)

it.each(ways.flatMap(([name, several], n) => (['före', 'efter'] as const).map((when, m) => [name, when, several, 9 + n * 2 + m] as const)))(
  '25.12c: %s: den nyare filen avslutas: den äldre, som kom %s beslutet, lagras inte men får ett ärende', async (_name, when, several, day) => {
  const x = await newerStops(several, day), older = await x.send(() => 3)
  later()
  const newer = await x.send(() => 5), { source, stopped } = await x.blocked(newer)
  if (when === 'före') { send(older); await run(2) }
  for (const item of stopped) expect(await decide(source, item.transactionId as string | null, 'close', 'Rättas för hand')).toBe('ok')
  if (when === 'efter') send(older)
  await settle(older, newer)
  expect(await x.hours()).toEqual([{ hours: 0, kwh: null }])
  expect(await sentReplies(older)).toEqual(Array(several ? 2 : 1).fill(positiveReply))
  const open = (await stuck()).filter(item => item.cause === 'e66_newer_value_missing' && item.answered)
  expect(open.length).toBeGreaterThanOrEqual(several ? 2 : 1)
}, 600000)

// 25.12e: beslut i flera led, utan någon körning mellan besluten.
// Proven med en serie delar anläggning. Varje prov har ett eget dygn, och 25–28 har redan värden från 25.9b.
type Stopped = { source: string; stopped: Awaited<ReturnType<typeof stuck>> }
const decideAll = async ({ source, stopped }: Stopped, how: 'close' | 'reject') => {
  for (const item of stopped) expect(how === 'close' ? await decide(source, item.transactionId as string | null, 'close', 'Rättas för hand')
    : await reject(source, item.transactionId as string | null, item.rejectCode as string)).toBe('ok')
}
const waitsForGridOwner = async (payload: string, several: boolean) => {
  const source = await sourceOf(payload), found = (await stuck()).filter(item => item.sourceId === source)
  expect(found.map(item => [item.cause, item.canRetry])).toEqual(Array(several ? 2 : 1).fill(['e66_newer_value_missing', false]))
  const open = await rows<{ reason: string }>(`select reason from ediel_unresolved_items where source_message_id=$1 and status='open'`, [source])
  expect(open.length).toBeGreaterThanOrEqual(1)
  for (const item of open) expect(item.reason).toContain('Begär mätvärdena igen från nätägaren')
}
const quiet = () => rows("update gridex_e66_intake.work set ready_at='2030-01-01',lease_actor=null,lease_token=null,lease_until=null where phase not in ('complete','points_complete','closed') returning 1")

it.each(ways.flatMap(([name, several]) => ([['M close', 'N reject'], ['N close', 'M reject'], ['N close', 'M close']] as const).map((order, n) => [name, order.join(', '), order, several, [24, 12, 13][n]] as const)))(
  '25.12e: %s, %s: den äldsta filen får ett ärende', async (_name, _order, order, several, day) => {
  await quiet()
  const x = await newerStops(several, day), oldest = await x.send(() => 3)
  later()
  const m = await x.send(() => 4), M = await x.blocked(m)
  later()
  const n = await x.send(() => 5), N = await x.blocked(n)
  send(oldest)
  await run(2)
  for (const step of order) await decideAll(step[0] === 'M' ? M : N, step.slice(2) as 'close' | 'reject')
  await settle(oldest, m, n)
  expect(await x.hours()).toEqual([{ hours: 0, kwh: null }])
  await waitsForGridOwner(oldest, several)
  expect(await sentReplies(oldest)).toEqual(Array(several ? 2 : 1).fill(positiveReply))
}, 600000)

it.each(ways)('25.12e: %s, fyra filer: avvisade led tar närmast äldre fil i bruk, avslutade led ger varje äldre fil ett ärende', async (_name, several) => {
  for (const how of ['reject', 'close'] as const) {
    await quiet()
    const x = await newerStops(several, how === 'reject' ? 28 : 11), first = await x.send(() => 2)
    later()
    const second = await x.send(() => 3)
    later()
    const m = await x.send(() => 4), M = await x.blocked(m)
    later()
    const n = await x.send(() => 5), N = await x.blocked(n)
    send(first); send(second)
    await run(3)
    await decideAll(N, how)
    await decideAll(M, how)
    await settle(second, first, m, n)
    if (how === 'reject') {
      expect(await x.hours()).toEqual([{ hours: 24, kwh: 72 }])
      expect([...await openCases(first), ...await openCases(second)]).toEqual([])
      continue
    }
    expect(await x.hours()).toEqual([{ hours: 0, kwh: null }])
    await waitsForGridOwner(second, several)
    const source = await sourceOf(second)
    await decideAll({ source, stopped: (await stuck()).filter(item => item.sourceId === source) }, 'close')
    await settle(first)
    await waitsForGridOwner(first, several)
  }
}, 900000)

it.each(ways)('25.12e: %s: det äldre värdet är lagrat och den nyare avslutas: värdet gäller och ett ärende säger det', async (_name, several) => {
  await quiet()
  const x = await newerStops(several, 27), older = await x.send(() => 2)
  await deliver(older)
  later()
  const newer = await x.send(() => 5), stopped = await x.blocked(newer)
  await decideAll(stopped, 'close')
  await settle(newer)
  expect(await x.hours()).toEqual([{ hours: 24, kwh: 48 }])
  const source = await sourceOf(older), open = () => rows(`select reason,status from ediel_unresolved_items where source_message_id=$1 and extracted_identifiers->>'cause'='e66_older_value_applies'`, [source])
  expect(await open()).toEqual([{ status: 'open', reason: expect.stringContaining('De äldre värdena gäller tills nätägaren har skickat mätvärdena igen') }])
  if (several) return
  // Handläggaren avslutar ärendet. Det öppnas inte igen och värdet står kvar.
  expect(await stuckRow(source)).toMatchObject({ cause: 'e66_older_value_applies', canRetry: false, canClose: true })
  expect(await decide(source, null, 'close', 'Begärt på nytt')).toBe('ok')
  expect((await open()).map(item => item.status)).toEqual(['resolved'])
  expect(await x.hours()).toEqual([{ hours: 24, kwh: 48 }])
}, 600000)

// E01/EX-01: ett bedömt värde får aldrig sakna sitt ärende, och filen blir inte klar utan det.
it('E01: bedömningen och ärendet sparas tillsammans, även när körningen dör mellan dem', async () => {
  const [a, b] = [await register(newId()), await register(newId())], payload = file(wire(a.external), wire(b.external))
  const reviews = (id: string) => rows<{ status: string }>(`select status from ediel_unresolved_items where company_id=$1 and issue_type='billing_period_missing'
    and extracted_identifiers->>'meteringPointId'=$2 order by status desc`, [c.id, id])
  const evaluated = async () => (await rows<{ n: number }>(`select count(billing_gate_evaluated_at)::int n from normalized_metering_values
    where company_id=$1 and metering_point_id=any($2)`, [c.id, [a.id, b.id]]))[0].n
  slow.stopAfter = 47
  send(payload)
  await run()
  expect(await evaluated()).toBe(47)
  // Flera timmar med samma hinder delar ett ärende.
  expect([await reviews(a.id), await reviews(b.id)]).toEqual([[{ status: 'open' }], [{ status: 'open' }]])
  const [last] = await rows<{ point: string }>(`select metering_point_id point from normalized_metering_values where company_id=$1 and metering_point_id=any($2)
    and billing_gate_evaluated_at is null`, [c.id, [a.id, b.id]])
  // Handläggaren har avslutat det förra ärendet. Den sista timmen behöver därför ett nytt.
  await rows(`update ediel_unresolved_items set status='resolved',resolved_at=now() where company_id=$1 and extracted_identifiers->>'meteringPointId'=$2 returning id`, [c.id, last.point])
  slow.stopAfter = 0
  const resume = await interruptAt('public.ediel_unresolved_items', "new.issue_type='billing_period_missing'")
  await expire(payload)
  await run()
  await resume()
  // Ärendet gick inte att spara, så timmen är inte prövad.
  expect(await evaluated()).toBe(47)
  for (let i = 0; i < 2; i++) { await expire(payload); await run() }
  expect(await reviews(last.point)).toEqual([{ status: 'resolved' }, { status: 'open' }])
  expect(await evaluated()).toBe(48)
  expect(await state(payload)).toMatchObject(complete([APERAK, APERAK, CONTRL]))
}, 300000)

// SIM-65: värdena bedöms i grupp. Går ärendet inte att spara får inget värde i gruppen vara bedömt.
it.each([
  ['utan leveransperiod', false, 'billing_period_missing', 1],
  ['utan godkänt underlag', true, 'billing_period_missing', 24],
] as const)('E01: 24 timmar i en grupp blir aldrig bedömda utan ärende, %s', async (_name, unqualified, type, cases) => {
  const a = await register(newId()), payload = file(wire(a.external), wire(newId()))
  const evaluated = async () => (await rows<{ n: number }>(`select count(billing_gate_evaluated_at)::int n from normalized_metering_values
    where company_id=$1 and metering_point_id=$2`, [c.id, a.id]))[0].n
  const reviews = async () => (await rows<{ n: number; own: number }>(`select count(*)::int n,count(distinct extracted_identifiers->>'normalizedValueId')::int own
    from ediel_unresolved_items where company_id=$1 and issue_type=$3 and status='open' and extracted_identifiers->>'meteringPointId'=$2`, [c.id, a.id, type]))[0]
  basis.unqualified = unqualified
  const resume = await interruptAt('public.ediel_unresolved_items', `new.issue_type='${type}'`)
  try {
    send(payload)
    await run()
    expect(slow.values).toBeGreaterThanOrEqual(24)
    expect([await evaluated(), (await reviews()).n]).toEqual([0, 0])
    expect((await state(payload)).phase).not.toBe('points_complete')
    await resume()
    await expire(payload)
    await run()
    expect(await evaluated()).toBe(24)
    // Samma hinder delar ett ärende. Saknas underlaget får varje värde sitt eget.
    expect(await reviews()).toEqual({ n: cases, own: unqualified ? 24 : 0 })
    await expire(payload)
    await run()
    expect((await state(payload)).phase).toBe('points_complete')
    expect((await reviews()).n).toBe(cases)
  } finally {
    basis.unqualified = false
    await stack.db().exec('drop trigger if exists prov_avbrott on public.ediel_unresolved_items')
  }
}, 300000)

it('E01: ett äldre bedömt värde utan ärende prövas om innan filen blir klar', async () => {
  const [a, b] = [await register(newId()), await register(newId())], payload = file(wire(a.external), wire(b.external))
  slow.stopAfter = 47
  send(payload)
  await run()
  const [last] = await rows<{ point: string }>(`select metering_point_id point from normalized_metering_values where company_id=$1 and metering_point_id=any($2)
    and billing_gate_evaluated_at is null`, [c.id, [a.id, b.id]])
  const done = last.point === a.id ? b : a
  // Så såg raderna ut när den gamla koden dog efter den sista bedömningen.
  await rows(`update normalized_metering_values set billing_gate_snapshot=billing_gate_snapshot-'review' where company_id=$1 and metering_point_id=any($2) returning id`, [c.id, [a.id, b.id]])
  await rows(`delete from ediel_unresolved_items where company_id=$1 and extracted_identifiers->>'meteringPointId'=$2 returning id`, [c.id, done.id])
  slow.stopAfter = 0
  for (let i = 0; i < 3; i++) { await expire(payload); await run() }
  for (const point of [a, b]) expect(await rows(`select status from ediel_unresolved_items where company_id=$1 and extracted_identifiers->>'meteringPointId'=$2
    and issue_type='billing_period_missing'`, [c.id, point.id])).toEqual([{ status: 'open' }])
  expect(await state(payload)).toMatchObject(complete([APERAK, APERAK, CONTRL]))
}, 300000)

// SIM-33: jobbet och mejlet är klara när filen är det, inte före.
const mailState = async (payload: string) => (await rows(`select j.status job,j.review_resolved_at is not null reviewed,i.processing_status mail,i.match_status match
  from ediel_messages m join inbound_email_messages i on i.id=m.inbound_email_message_id join inbound_processing_jobs j on j.inbound_email_message_id=i.id
  where m.raw_payload=$1`, [payload]))[0]
const waitingMail = { job: 'manual_review', reviewed: false, mail: 'manual_review', match: 'missing' }
const finishedMail = { job: 'done', reviewed: true, mail: 'processed', match: 'matched' }

it('SIM-33: mejlet stängs när en fil med en serie är sparad och besvarad', async () => {
  const payload = dayFile(single())
  slow.stopAfter = 1
  send(payload)
  await run(2)
  expect(await mailState(payload)).toEqual(waitingMail)
  slow.stopAfter = 0
  await release(payload)
  await run(4)
  expect(await status(payload)).toMatchObject({ phase: 'complete', replies: [APERAK, CONTRL] })
  expect(await mailState(payload)).toEqual(finishedMail)
}, 300000)

it.each([['fel nätägare', 'E55'], ['okänd punkt', 'E10']] as const)('SIM-33: mejlet stängs när en ensam serie är avvisad och besvarad, %s', async (_name, code) => {
  const a = await register(newId())
  const { raw } = hourlyDayWire({ companyId: c.id, actorUserId: c.actor, pointId: a.id, external: code === 'E10' ? newId() : a.external, customerId: account.customer,
    siteId: account.site, gridId: c.grid, sender: c.ediel, agent: gridex.ediel, receiver: NETWORK }, 2026, 11, 14, () => '3', true)
  const payload = file(raw)
  if (code === 'E55') await stack.db().exec(`set session_replication_role=replica;
    with other as (insert into grid_owners(id,company_id,name,owner_code,ediel_id) values (gen_random_uuid(),'${c.id}','Annan nätägare','ANNAN','77777') returning id)
      update metering_points set grid_owner_id=(select id from other) where id='${a.id}';set session_replication_role=origin;
    ${provenGridOwner({ company: c.id, customer: account.customer, point: a.id, external: a.external, sender: '77777', actor: c.actor, start: '2026-11-01', area: 'P' + a.id.slice(0, 8) })}`)
  send(payload)
  expect(await run(4)).toBe('[]')
  expect(await status(payload)).toMatchObject({ phase: 'registration_rejected' })
  expect(await sentReplies(payload)).toEqual([errorReply(code)])
  expect(await values(a.id)).toEqual([])
  expect(await mailState(payload)).toEqual(finishedMail)
  // Utan bevis för avvisningen, eller när svaret inte är klart, står mejlet kvar.
  const source = await sourceOf(payload)
  for (const [change, closed] of [['select 1', true],
    [`update gridex_e66_intake.registration_rejections set completed_at=null,response_message_id=null,response_sha256=null where source_id='${source}'`, false],
    [`update ediel_ack_transaction_results set finalized_at=null,response_message_id=null,final_response_type=null where source_message_id='${source}'`, false],
    [`update gridex_e66_intake.registration_rejections set payload_sha256='annan' where source_id='${source}'`, false]] as const) {
    try {
      await stack.db().exec(`begin;set local session_replication_role=replica;update inbound_email_messages set processing_status='manual_review',match_status='missing'
      where id=(select mail_id from gridex_e66_intake.work where source_id='${source}');${change}`)
      expect(await rows(`select gridex_e66_intake.close_finished_mail_v1($1) closed`, [source]), change).toEqual([{ closed }])
    } finally { await stack.db().exec('rollback') }
  }
}, 300000)

it('SIM-33: mejlet stängs när en fil är avvisad för fel i formatet', async () => {
  const payload = dayFile(single()).replace(/UNT\+\d+/, 'UNT+999')
  send(payload)
  expect(await run(4)).toBe('[]')
  expect(await status(payload)).toMatchObject({ phase: 'technical_rejected', replies: [CONTRL] })
  expect(await mailState(payload)).toEqual(finishedMail)
}, 300000)

// Ett avvisat svar ger ett ärende, även när filen inte stämmer med begäran den nämner.
it.each([
  ['rätt punkt och period', null, null], ['fel punkt', 'point_mismatch', 'Filen anger en begäran om mätvärden som gäller en annan mätpunkt eller kund.'],
  ['fel period', 'disjoint_period', 'Filen anger en begäran om mätvärden som gäller en annan period.'],
  ['handläggaren har avslutat det första ärendet', 'point_mismatch', null], ['okänd referens', 'unknown_reference', null],
] as const)('SIM-33: ett avvisat svar på egen begäran ger ett öppet ärende, %s', async (name, cause, detail) => {
  const a = await register(newId()), b = await register(newId())
  const request = await ownRequest(cause === 'point_mismatch' ? b : a, cause === 'disjoint_period' ? '20261101' : '20261114', cause === 'disjoint_period' ? '20261102' : '20261115')
  // Leveransen slutar efter registreringen: E50.
  const raw = wire(a.external).replace(/DTM\+597:\d{12}:203/, 'DTM+597:202611141200:203')
  const payload = reply(cause === 'unknown_reference' ? 'E73OKAND0000077' : request.reference, raw)
  const handled = name.startsWith('handläggaren')
  if (handled) await stack.db().exec(`create function public.prov_avslutat() returns trigger language plpgsql as $$ begin new.status:='resolved'; return new; end $$;
    create trigger prov_avslutat before insert on ediel_unresolved_items for each row when (new.extracted_identifiers->>'reason'='e66_request_not_matched') execute function public.prov_avslutat()`)
  send(payload)
  expect(await run(4)).toBe('[]')
  if (handled) await stack.db().exec('drop trigger prov_avslutat on ediel_unresolved_items;drop function public.prov_avslutat()')
  expect(await status(payload)).toMatchObject({ phase: 'registration_rejected' })
  const open = await rows(`select i.extracted_identifiers->>'reason' reason,i.extracted_identifiers->>'dataRequestId' request,i.reason text
    from ediel_unresolved_items i join ediel_messages m on m.id=i.source_message_id where m.raw_payload=$1 and i.status='open'`, [payload])
  expect(open).toEqual([cause === 'unknown_reference'
    ? { reason: 'e66_request_not_matched', request: null, text: expect.stringContaining('okänd referens') }
    : { reason: 'e66_request_series_rejected', request: request.id, text: detail
      ? `${detail} Mätvärdena kunde inte godkännas och är inte sparade. Kontrollera om de behöver begäras igen.`
      : 'Mätvärdena i svaret på vår begäran kunde inte godkännas och är inte sparade. Kontrollera om de behöver begäras igen.' }])
  expect(await mailState(payload)).toMatchObject({ job: 'done', mail: 'processed' })
  expect(await requestState(request.id)).toMatchObject({ status: 'sent', received: false })
}, 300000)

/** Kör stängningen på nytt med ändrade rader. Inget sparas. */
const closesWith = async (source: string, change: string) => {
  try {
    await stack.db().exec(`begin;set local session_replication_role=replica;update inbound_email_messages set processing_status='manual_review',match_status='missing'
      where id=(select mail_id from gridex_e66_intake.work where source_id='${source}');${change}`)
    return (await rows<{ closed: boolean }>('select gridex_e66_intake.close_finished_mail_v1($1) closed', [source]))[0].closed
  } finally { await stack.db().exec('rollback') }
}

it('SIM-33: mejlet stängs när handläggaren avslutar filen', async () => {
  const { payload, source } = await changedOwner(false, 0, true)
  expect(await mailState(payload)).toEqual(waitingMail)
  expect(await decide(source, null, 'close', 'Punkten är såld')).toBe('ok')
  expect(await status(payload)).toMatchObject({ phase: 'closed', replies: [CONTRL] })
  expect(await mailState(payload)).toEqual(finishedMail)
  expect(await rows(`select j.review_resolution text from inbound_processing_jobs j join ediel_messages m on m.inbound_email_message_id=j.inbound_email_message_id where m.id=$1`, [source]))
    .toEqual([{ text: 'En handläggare avslutade filen. Inga fler mätvärden läses in.' }])
  expect(await closesWith(source, 'select 1')).toBe(true)
  // Utan handläggarens beslut är filen inte klar.
  expect(await closesWith(source, `delete from gridex_e66_intake.delivery_decisions where source_id='${source}'`)).toBe(false)
}, 300000)

it.each([['utan begäran', false], ['som svar på egen begäran', true]] as const)('SIM-33: handläggaren avvisar filen %s: mejlet stängs först när svaret är klart', async (_name, requested) => {
  const { a, payload, source } = await changedOwner(false, 0, true)
  const [{ customer_id: customer, site_id: site }] = await rows<{ customer_id: string; site_id: string }>('select customer_id,site_id from metering_points where id=$1', [a.id])
  const request = requested ? await ownRequest(a, '20261114', '20261115', 'meter_values', c, { customer, site }) : null
  if (request) await stack.db().exec(`set session_replication_role=replica;update ediel_messages set grid_owner_data_request_id='${request.id}' where id='${source}';set session_replication_role=origin`)
  const asked = () => rows(`select status,extracted_identifiers->>'dataRequestId' request from ediel_unresolved_items where source_message_id=$1 and extracted_identifiers->>'reason'='e66_request_series_rejected'`, [source])
  expect(await reject(source, null, 'E50')).toBe('ok')
  expect(await mailState(payload)).toEqual(waitingMail)
  expect(await asked()).toEqual(request ? [{ status: 'open', request: request.id }] : [])
  await release(payload)
  expect(await run(3)).toBe('[]')
  expect(await sentReplies(payload)).toEqual([errorReply('E50')])
  expect(await mailState(payload)).toEqual(finishedMail)
  expect(await closesWith(source, `delete from ediel_unresolved_items where source_message_id='${source}'`)).toBe(!request)
}, 300000)

it('SIM-33: mejlet stängs när värdena är sparade och handläggaren avslutar väntan på begäran', async () => {
  const x = await asked(false, 26), request = await askFor(x), payload = await x.send(() => 3, request.reference)
  // Svaret går, men begäran kan inte uppdateras.
  const refused = await interruptWhen('grid_owner_data_requests', 'update', "new.status='received'")
  send(payload)
  for (let i = 0; i < 6; i++) { await release(payload); await run() }
  const source = await sourceOf(payload)
  expect(await status(payload)).toMatchObject({ phase: 'complete' })
  expect(await rows('select outcome from gridex_e66_request_retry.commands where source_id=$1', [source])).toEqual([{ outcome: null }])
  // Så ser det ut när mejlet inte gick att koppla säkert vid mottagningen.
  await stack.db().exec(`set session_replication_role=replica;
    update inbound_email_messages set processing_status='manual_review',match_status='missing' where id=(select mail_id from gridex_e66_intake.work where source_id='${source}');
    update inbound_processing_jobs set status='manual_review',step='manual_review',review_reason='manual_review_unclassified' where id=(select job_id from gridex_e66_intake.handoffs where source_id='${source}');
    update gridex_e66_intake.handoffs set final_status='manual_review' where source_id='${source}';set session_replication_role=origin`)
  expect(await mailState(payload)).toEqual(waitingMail)
  expect(await decide(source, null, 'close', 'Begäran hanteras för hand')).toBe('ok')
  expect(await mailState(payload)).toEqual(finishedMail)
  await refused()
  expect(await run(2)).toBe('[]')
  expect(await x.hours()).toEqual([{ hours: 24, kwh: 72 }])
  expect(await requestState(request.id)).toMatchObject({ status: 'sent', received: false })
  // Utan beslutet väntar filen fortfarande på begäran.
  expect(await closesWith(source, `delete from gridex_e66_intake.delivery_decisions where source_id='${source}'`)).toBe(false)
}, 300000)

it('SIM-33: mejlet stängs när alla serier är klara, men inte medan en serie väntar', async () => {
  const { a, owner, payload, source } = await changedOwner(true)
  expect(await mailState(payload)).toEqual(waitingMail)
  await owner.supplied()
  expect(await decide(source, (await stuck()).find(item => item.sourceId === source)!.transactionId as string, 'retry')).toBe('ok')
  expect(await run(5)).toBe('[]')
  expect((await stored(a))[0]).toMatchObject({ hours: 24 })
  expect(await status(payload)).toMatchObject({ phase: 'points_complete', replies: [APERAK, APERAK, CONTRL] })
  expect(await mailState(payload)).toEqual(finishedMail)
}, 300000)

// E05/OPS-039: kvalitet 21 är ett tillfälligt värde. Nätägaren sänder om samma period utan koden när värdet är säkert (UTILTS-anvisningen s. 37–38 och exempel 2c–2e).
const temporary = (raw: string) => recountEdifactUnt(raw.replace(/STS\+7\+\+21::260'/g, "STS+8+21'"))
// Kod 21 gäller bara kvartar.
const quarters = (external: string, kwh = 3, day = 14) => hourlyDayWire({
  companyId: c.id, actorUserId: c.actor, pointId: account.pointId, external, customerId: account.customer,
  siteId: account.site, gridId: c.grid, sender: c.ediel, agent: gridex.ediel, receiver: NETWORK,
}, 2026, 11, day, () => String(kwh), true, true).raw
const quality = (id: string) => rows(`select v.quality_code quality,v.is_current "current",count(*)::int hours,sum(v.value_kwh)::int kwh from metering_values v
  where v.metering_point_id=$1 group by 1,2 order by 2`, [id])
it.each([['samma mängd', 3], ['ny mängd', 4]] as const)('E05: ett tillfälligt värde ersätts av det säkra värdet, %s', async (_name, kwh) => {
  const a = await register(newId()), b = await register(newId())
  const first = temporary(file(quarters(a.external), quarters(b.external)))
  later()
  const final = unique(file(quarters(a.external, kwh), quarters(b.external, kwh)))
  send(first)
  expect(await run(3)).toBe('[]')
  expect(await quality(a.id)).toEqual([{ quality: '21', current: true, hours: 96, kwh: 288 }])
  send(final)
  expect(await run(3)).toBe('[]')
  expect(await quality(a.id)).toEqual([{ quality: '21', current: false, hours: 96, kwh: 288 }, { quality: null, current: true, hours: 96, kwh: 96 * kwh }])
  expect(await openCases(final)).toEqual([])
  // En äldre fil som kommer sent gör aldrig värdet tillfälligt igen.
  expect(await state(final)).toMatchObject(complete([APERAK, APERAK, CONTRL]))
}, 300000)

it('E05: en äldre fil med sämre kvalitet som kommer sent ändrar inte det säkra värdet', async () => {
  const a = await register(newId()), b = await register(newId())
  const older = temporary(file(quarters(a.external), quarters(b.external)))
  later()
  const newer = unique(file(quarters(a.external), quarters(b.external)))
  for (const payload of [newer, older]) { send(payload); expect(await run(3)).toBe('[]') }
  expect((await quality(a.id)).filter(row => row.current)).toEqual([{ quality: null, current: true, hours: 96, kwh: 288 }])
  expect(await openCases(older)).toEqual([])
}, 300000)

it('E05: en serie, det säkra värdet går att fakturera när det tillfälliga är ersatt', async () => {
  const day = single(), first = temporary(unique(file(quarters(day.external, 3, day.day))))
  later()
  const final = unique(file(quarters(day.external, 3, day.day)))
  send(first)
  await run(3)
  send(final)
  for (let i = 0; i < 6; i++) { await run(1); await release(final) }
  await run(2)
  expect(await rows(`select to_jsonb(r) r from gridex_e66_intake.registration_rejections r where source_id=$1`, [await sourceOf(final)])).toEqual([])
  expect(await status(final)).toMatchObject({ phase: 'complete' })
  expect(await rows(`select count(*)::int hours from normalized_metering_values where source_message_id=$1 and revision_status='current' and billing_status='billable'`, [await sourceOf(final)])).toEqual([{ hours: 96 }])
}, 300000)

// E05/OPS-038: den tidigare kundens period är avslutad och punkten ligger på den nya kunden. En rättelse för den gamla perioden gäller fortfarande den tidigare kunden.
it('E05: en rättelse efter kundbytet ändrar den tidigare kundens värde, aldrig den nya kundens', async () => {
  const a = { ...await register(newId()), day: 14 }, b = await register(newId())
  const old = await formerOwner(a), contract = randomUUID(), next = randomUUID()
  const until = midnight(a.day + 1), date = until.slice(0, 10)
  const [live] = await rows<{ customer: string; site: string }>(`select customer_id customer,site_id site from metering_points where id=$1`, [b.id])
  const seed = (sql: string) => stack.db().exec(`set session_replication_role=replica;${sql};set session_replication_role=origin`)
  await seed(`insert into customer_contracts(id,company_id,customer_id,site_id,metering_point_id,status,starts_at)
      select '${contract}',company_id,customer_id,site_id,id,'signed','2026-11-01' from metering_points where id='${a.id}';
    update customer_supply_periods set contract_id='${contract}',customer_contract_id='${contract}' where metering_point_id='${a.id}' and status='active'`)
  const files = (kwh: number) => unique(file(wire(a.external, kwh, a.day), wire(b.external, kwh, a.day)))
  const first = files(3)
  send(first)
  await finished(first)
  expect(await stored(a)).toEqual([{ customer_id: old.customer, hours: 24, kwh: 72 }])
  await seed(`update customer_supply_periods set end_date='${date}',market_end_at='${until}' where metering_point_id='${a.id}' and status='active';
    update metering_points set customer_id='${live.customer}',site_id='${live.site}',customer_site_id='${live.site}' where id='${a.id}';
    insert into customer_supply_periods(id,company_id,customer_id,metering_point_id,start_date,market_start_at,status)
      values ('${next}','${c.id}','${live.customer}','${a.id}','${date}','${until}','confirmed_by_grid_owner')`)
  later()
  const corrected = files(5)
  send(corrected)
  await finished(corrected)
  expect((await openCases(corrected)).map(item => item.reason)).toEqual([])
  expect(await stored(a)).toEqual([{ customer_id: old.customer, hours: 24, kwh: 120 }])
}, 300000)

// E05/OPS-041: värdena kom innan leveransperioden var registrerad och hölls åtskilda. När perioden blir känd ska filen och begäran bli klara.
it.each(ways)('E05: %s: svaret på vår begäran blir klart när leveransperioden registreras efteråt', async (_name, several) => {
  // Dag 33 är den 3 december: ledig i de andra proven och efter leveransstarten.
  const x = await asked(several, 33)
  const seed = (sql: string) => stack.db().exec(`set session_replication_role=replica;${sql};set session_replication_role=origin`)
  if (several) await seed(`insert into customer_supply_periods(company_id,customer_id,metering_point_id,start_date,market_start_at,status)
    values ('${c.id}','${x.owner.customer}','${x.point.id}','2026-11-01','2026-10-31T23:00:00Z','active')`)
  const [period] = await rows<{ id: string }>(`select id from customer_supply_periods where metering_point_id=$1 and status='active'`, [x.point.id])
  const held = () => rows(`select count(*)::int n from metering_values where metering_point_id=$1 and status='quarantined'`, [x.point.id])
  await seed(`insert into metering_period_attribution_settings(company_id,mode) values ('${c.id}','aktiv');update customer_supply_periods set status='cancelled' where id='${period.id}'`)
  const known = `update customer_supply_periods set status='active' where id='${period.id}'`
  try {
    const request = await askFor(x), answer = await x.send(() => 3, request.reference)
    send(answer)
    for (let i = 0; i < 4; i++) { await run(); await release(answer) }
    // Med en serie hålls värdena i karantän. Med flera serier lagras inget förrän perioden är känd.
    expect(await held()).toEqual([{ n: several ? 0 : 24 }])
    expect((await openCases(answer)).length).toBeGreaterThan(0)
    expect((await status(answer)).phase).not.toMatch(/complete$/)
    expect(await requestState(request.id)).not.toMatchObject(answered)
    await seed(known)
    await rows('select gridex_release_metering_quarantine_v1($1,$2)', [c.id, x.point.id])
    expect(await held()).toEqual([{ n: 0 }])
    for (let i = 0; i < 8; i++) { await release(answer); await run() }
    expect((await openCases(answer)).map(item => item.reason)).toEqual([])
    expect((await status(answer)).phase).toMatch(/complete$/)
    expect(await requestState(request.id)).toMatchObject(answered)
  } finally {
    await seed(`delete from metering_period_attribution_settings where company_id='${c.id}';${known}`)
  }
}, 300000)

it('SIM-31: enskilda timvärden behåller fyra decimaler och loggas en gång utan ärende', async () => {
  // Eget dygn före dagarna 17 och framåt som delas ut av single().
  const point = { external: extra.point, id: extra.pointId, day: 15 }
  const payload = file(wire(point.external, 3, point.day).replace('354:1:805', '354:60:806')
    .replace("QTY+136:3'", "QTY+136:1.2345'").replace("QTY+136:3'", "QTY+136:1.234'"))
  expect(payload).toContain("DTM+354:60:806'")
  send(payload)
  expect(await run(4)).toBe('[]')
  const source = await sourceOf(payload)
  const check = async () => {
    expect(await sentReplies(payload)).toEqual([positiveReply])
    expect(await openRows(source)).toEqual([])
    expect(await rows(`select count(*)::int hours, count(*) filter(where quantity_kwh=1.2345)::int exact
      from normalized_metering_values where company_id=$1 and metering_point_id=$2 and revision_status='current'
      and period_start>=$3 and period_end<=$4`,
    [c.id, ...bounds(point)])).toEqual([{ hours: 24, exact: 1 }])
    expect(await rows(`select event_status, payload->'count' n from ediel_message_events
      where company_id=$1 and ediel_message_id=$2 and payload->>'reason'='e66_hourly_precision_retained'`, [c.id, source]))
      .toEqual([{ event_status: 'info', n: 1 }])
  }
  await check()
  send(payload)
  await run(2)
  await check()
}, 300000)

// Kör detta separat. Mätningen delar den lokala inkorgen och SQL-vägen med E66-proven ovan.
if (process.env.GRIDEX_MEASURE_E66 === '1') {
  it('SIM-65 mäter lagring och gruppvis faktureringsbedömning utan externa anrop', async () => {
    const { measureE66 } = await import('./helpers/measureE66')
    await measureE66({
      db: stack.db(), company: c.id, point: extra.pointId, customer: extra.customer,
      payload: day => unique(quarters(extra.point, 3, day)), send, status,
      run: async () => {
        const errors = await run()
        expect(inbox.sources).toHaveLength(0)
        return errors
      },
    })
  }, 600_000)
}
