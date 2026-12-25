// r4456: 25.5, 24.6
import { applyForwardMigration } from './helpers/forwardMigration'
import { randomUUID } from 'node:crypto'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'
import { hourlyDayWire } from './helpers/agentMeterDay'
import { NETWORK, gridex } from './helpers/supplyReceptionStack'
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
const slow = vi.hoisted(() => ({ value: 0, reply: 0, values: 0, stopAfter: 0 }))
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
      wait(slow.reply)
      return actual.prepareSourceAckDraft(input)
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
  Object.assign(slow, { value: 0, reply: 0, values: 0, stopAfter: 0 })
  linked.request = null
  await parkAll()
  vi.setSystemTime(new Date(Date.now() + 60_000))
})
// Ett prov som stannar får inte ta kön från nästa.
const parkAll = () => rows(`update gridex_e66_intake.work set lease_actor=null,lease_token=null,lease_until=null,
  ready_at='2030-01-01' where phase not in ('complete','points_complete') and company_id=$1 returning source_id`, [c.id])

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
  expect(await state(payload)).toMatchObject({ phase: 'qualification', hours: 8, replies: [] })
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
  ['D5: allt lagrat men inget svar', () => interruptAt('public.ediel_messages', "new.direction='outbound' and new.message_family='CONTRL'"), 24, 0],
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
  expect(await state(older)).toMatchObject({ phase: 'qualification', hours: 8, replies: [CONTRL, ERR] })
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
  expect(await state(older)).toMatchObject({ phase: 'qualification', hours: 0, replies: [CONTRL, ERR] })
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
  const before = await values(a.id)
  later()
  const newer = file(newerRef(wire(a.external, 5, 14, newerNext)), wire(unknown, 5))
  send(newer)
  expect(await run(3)).toBe('[]')
  // Ingen timme är ersatt eller ändrad. Punkten väntar på en handläggare.
  expect(await state(newer)).toMatchObject({ phase: 'qualification', hours: 0, replies: [CONTRL, ERR] })
  expect(await held(a.external)).toEqual([{ status: 'open' }])
  expect(await replaced(older)).toEqual([{ n: 0, hours: 0 }])
  expect(await replaced(newer)).toEqual([{ n: 0, hours: 0 }])
  expect(await values(a.id)).toEqual(before)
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
  await expire(payload)
  await run()
  // Ett ärende per fil, inga svar eller värden, och begäran är inte klar.
  expect(await cases(payload)).toHaveLength(1)
  expect(await state(payload)).toMatchObject({ phase: 'qualification', replies: [] })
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
