// r4456: 25.12
import { applyForwardMigration } from './helpers/forwardMigration'
import { areaMessage, listedArea } from './helpers/omradesserieMeddelande'
import { s02PlanningFixture } from './helpers/utiltsS02PlanningFixture'
import { randomUUID } from 'node:crypto'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'
import { hourlyDayWire } from './helpers/agentMeterDay'
import { provenGridOwner } from './helpers/provenGridOwner'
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
// Cronprovet kör testmiljöns brevlåda. Bara miljöspärren öppnas då, som i produktion.
const cron = vi.hoisted(() => ({ on: false, mailbox: '00000000-0000-4000-8000-000000000050' }))
vi.mock('@/lib/ediel/inbound/environmentGate', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ediel/inbound/environmentGate')>()
  return { ...actual, decideInboundEnvironmentGate: (...input: Parameters<typeof actual.decideInboundEnvironmentGate>) =>
    cron.on ? null : actual.decideInboundEnvironmentGate(...input) }
})
const jobs = vi.hoisted(() => [] as Array<() => Promise<void>>)
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (job: () => Promise<void>) => jobs.push(job),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
// Klockan går framåt för varje mätvärde eller svar när provet begär det.
const slow = vi.hoisted(() => ({ value: 0, reply: 0, finalize: 0, values: 0, stopAfter: 0, start: 0 }))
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
vi.mock('@/lib/ediel/utilts/transactionPersistence', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ediel/utilts/transactionPersistence')>()
  return {
    ...actual,
    finalizeUtiltsTransactionAck: async (input: Parameters<typeof actual.finalizeUtiltsTransactionAck>[0]) => {
      await actual.finalizeUtiltsTransactionAck(input)
      wait(slow.finalize)
    },
  }
})
// Hur många gånger seriens samtliga kvantiteter prövas innan något sparas.
const precision = vi.hoisted(() => ({ reads: 0 }))
vi.mock('@/lib/ediel/utilts/quantityPrecision', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ediel/utilts/quantityPrecision')>()
  return { ...actual, e66PrecisionHolds: (...input: Parameters<typeof actual.e66PrecisionHolds>) => {
    precision.reads += input[0].observations.length
    return actual.e66PrecisionHolds(...input)
  } }
})
const stack = createNativeRestStack()
const chain = agentChain(stack, { start: '2026-11-14', end: '2026-11-16', settlement: 'Z32' })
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
  // Provets klocka går före den riktiga: starttiden läggs före provets första fil.
  await stack.db().exec(`insert into gridex_e66_intake.reply_transport_start(started_at) values ('2026-12-01') on conflict (only_row) do update set started_at=excluded.started_at`)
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

const inbox = vi.hoisted(() => ({ sources: [] as Array<{ uid: number; source: Buffer; at?: Date }> }))
vi.mock('@/lib/inbound-mail/edielMailboxPoller.part-2', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/inbound-mail/edielMailboxPoller.part-2')>()
  return {
    ...actual,
    pollEdielMailbox: async ({ mailbox: box }: Parameters<typeof actual.pollEdielMailbox>[0]) => {
      const stored: string[] = []
      for (const { uid, source, at } of inbox.sources.splice(0))
        stored.push(
          (
            await actual.storeMailboxFetchMessage({
              mailbox: box,
              message: { uid, internalDate: at ?? new Date(Date.now() - 60_000 + uid * 1000), source },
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
      wait(slow.start)
      slow.start = 0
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
  select gen_random_uuid(),company_id,communication_route_id,'Synthetic E66',environment,message_standard,payload_format,sender_ediel_id,receiver_ediel_id,'23-DDQ-E66-T',is_enabled,is_active,transport_security_mode,mailbox,smtp_host,smtp_port,smtp_to,receiver_email from ediel_route_profiles where id in ('${c.profile}','${principals[1].profile}');
  insert into communication_routes(id,company_id,route_name,route_scope,environment_type,target_email,is_active,target_system)
    select '00000000-0000-4000-8000-0000000009a1','${gridex.id}','Svar från ombudet','ediel_ack',environment_type,target_email,true,target_system from communication_routes
      where id=(select communication_route_id from ediel_route_profiles where id='${c.profile}');
  insert into ediel_route_profiles(id,company_id,communication_route_id,route_name,environment,message_standard,payload_format,sender_ediel_id,receiver_ediel_id,application_reference,is_enabled,is_active,transport_security_mode,mailbox,smtp_host,smtp_port,smtp_to,receiver_email)
    select gen_random_uuid(),'${gridex.id}','00000000-0000-4000-8000-0000000009a1','Svar från ombudet',environment,message_standard,payload_format,'${gridex.ediel}',receiver_ediel_id,'23-DDQ-E66-T',true,true,transport_security_mode,mailbox,smtp_host,smtp_port,smtp_to,receiver_email from ediel_route_profiles where id='${c.profile}';
  insert into admin_users(user_id,role,is_active) values ('${c.actor}','super_admin',true);
  set session_replication_role=origin`)
  await stack.db().exec(`create function public.prov_avbrott() returns trigger language plpgsql as $$
    begin raise exception 'interrupted_test_step'; end $$`)
}, 300000)
beforeEach(async () => {
  await stack.db().exec('drop trigger if exists prov_avbrott on gridex_e66_metering_stage.mixed_effects')
  Object.assign(slow, { value: 0, reply: 0, finalize: 0, values: 0, stopAfter: 0, start: 0 })
  await parkAll()
  // Statistik som i en riktig databas; annars blir frågorna långsammare för varje prov.
  await stack.db().exec('analyze')
  vi.setSystemTime(new Date(Date.now() + 180_000))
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
const values = (id: string) => rows(`select customer_id,count(*)::int hours,sum(quantity_kwh)::int kwh from normalized_metering_values
  where company_id=$1 and metering_point_id=$2 and revision_status='current' group by customer_id`, [c.id, id])
const day = (kwh = 3) => [{ customer_id: account.customer, hours: 24, kwh: kwh * 24 }]
const APERAK = 'APERAK', CONTRL = 'CONTRL', ERR = 'UTILTS_ERR'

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
const full = { status: 'received', received: true, coverage: 'complete', missing: 0 }


// Seriens egen registreringstid (DTM+597) är det första värdet efter IDE.
const registered = (w: string, at: string) => w.replace(/DTM\+597:\d{12}:203/, `DTM+597:${at}:203`)
/** Registrerad efter att filen togs emot: fel mot anvisningen, felkod 42. */
const wrong = (w: string) => registered(w, '202701011200')
/** Leveransen slutar efter registreringen: funktionsfel E50. */
const early = (w: string) => registered(w, '202611141200')
const ide = (w: string) => /IDE\+24\+([^']+)'/.exec(w)![1]
type Answer = { ide: string | null; family: string; outcome: string; codes: string[]; queued: number }
/** Varje utgående svar på filen: vilken serie det gäller, dess felkoder och hur många gånger det är köat. */
const answers = (payload: string) => rows<Answer>(`select
    coalesce(w.wire#>>'{refs,TN,0}',w.wire#>>'{refs,ACW,0}') ide,a.message_family family,a.ack_outcome outcome,
    array(select case t->>'tag' when 'ERC' then t#>>'{elements,1,0}' else t#>>'{elements,3,0}' end
      from jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(a.raw_payload)) t
      where t->>'tag'='ERC' or (t->>'tag'='STS' and t#>>'{elements,1,0}'='E01')) codes,
    (select count(*)::int from ediel_outbox o where o.ediel_message_id=a.id) queued
  from ediel_messages m join ediel_messages a on a.related_message_id=m.id and a.direction='outbound'
  cross join lateral (select gridex_ack_authority.wire_v1(a.raw_payload) wire) w
  where m.raw_payload=$1 order by a.message_family,a.created_at,1`, [payload])
const cases = (payload: string) => rows<{ status: string; reason: string; cause: string | null; text: string }>(
  `select i.status,i.extracted_identifiers->>'reason' reason,i.extracted_identifiers->>'cause' cause,i.reason text from ediel_unresolved_items i
   join ediel_messages m on m.id=i.source_message_id where m.raw_payload=$1 and i.company_id=$2 order by i.created_at,2`, [payload, c.id])
const contrl = { ide: null, family: CONTRL, outcome: 'positive', codes: [], queued: 1 }


const positive = (w: string) => ({ ide: ide(w), family: APERAK, outcome: 'positive', codes: ['100'], queued: 1 })
const guide = (w: string) => ({ ide: ide(w), family: APERAK, outcome: 'negative', codes: ['42'], queued: 1 })
const functional = (w: string, code: string) => ({ ide: ide(w), family: ERR, outcome: 'negative', codes: [code], queued: 1 })
const sorted = (list: Answer[]) => list.map(row => JSON.stringify(row)).sort()
const expectAnswers = async (payload: string, ...expected: Answer[]) =>
  expect(sorted(await answers(payload))).toEqual(sorted([contrl, ...expected]))
/** Ytterligare körningar ändrar varken svar, kö eller värden. */
const again = async (payload: string) => {
  const before = [await answers(payload), await state(payload)]
  await rows(`update gridex_e66_intake.work w set ready_at=now()-interval '1 second' from ediel_messages m
    where m.id=w.source_id and m.raw_payload=$1 returning w.source_id`, [payload])
  await run(2)
  expect([await answers(payload), await state(payload)]).toEqual(before)
}
const points = (n: number) => Promise.all(Array.from({ length: n }, () => register(newId())))
// Skyddet mot att radera ett bolag med historik prövas inte här.
const status = (company: string, value: string) => stack.db().transaction(async tx => {
  await tx.exec('set local session_replication_role=replica')
  await tx.query('update companies set status=$2 where id=$1', [company, value])
})
/** Automatikens användare arbetar för flera bolag, som i drift. */
const joins = async (company: string) => {
  await stack.db().exec(`set session_replication_role=replica;
    insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at,role_key)
      values ('${company}','${c.actor}','company_admin','active',true,now(),'company_admin') on conflict do nothing;
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select '${c.actor}','${company}',permission_id,permission_key,'allow','active',true from user_permissions where user_id='${c.actor}' and company_id='${c.id}' on conflict do nothing;
    set session_replication_role=origin`)
}
/** En ensam serie för kontots egen mätpunkt, med nya värden varje gång. */
let level = 10
const single = () => wire(account.point, ++level)

it('en serie, godkänd: CONTRL och positivt APERAK köas en gång, CONTRL först', async () => {
  const payload = single()
  send(payload)
  expect(await run(6)).toBe('[]')
  expect(await state(payload)).toMatchObject({ phase: 'complete', unqueued: 0 })
  await expectAnswers(payload, positive(payload))
  expect(await rows(`select o.message_family,o.status,o.company_id from ediel_outbox o join ediel_messages m on m.id=o.source_message_id
    where m.raw_payload=$1 order by o.created_at`, [payload])).toEqual([CONTRL, APERAK].map(message_family => ({ message_family, status: 'queued', company_id: c.id })))
  expect(await cases(payload)).toEqual([])
  // Z04 sparade avtalet i UTC. De 24 timmarna efter Z05 ska få samma
  // bedömning i alla sessioner. Inte ens en sekunds ändring får godtas.
  for (const zone of ['UTC', 'Europe/Stockholm', 'America/New_York']) {
    await stack.db().transaction(async tx => {
      await tx.query("select set_config('TimeZone',$1,true)", [zone])
      const result = await tx.query(`
        select count(*)::int as total,
          count(*) filter (where gridex_billing_source.ordinary_ended_supply_v1(
            sp,ct,n.period_start,n.period_end))::int as accepted,
          count(*) filter (where gridex_billing_source.ordinary_ended_supply_v1(
            sp,jsonb_populate_record(ct,jsonb_build_object('company_id',$3::uuid)),n.period_start,n.period_end))::int as other_company,
          count(*) filter (where gridex_billing_source.ordinary_ended_supply_v1(
            sp,jsonb_populate_record(ct,jsonb_build_object('signed_at',ct.signed_at+interval '1 second')),n.period_start,n.period_end))::int as changed,
          count(*) filter (where gridex_billing_source.ordinary_ended_supply_v1(
            sp,ct,n.period_start,sp.market_end_at+interval '1 microsecond'))::int as past_end
        from public.ediel_messages m
        join public.normalized_metering_values n on n.company_id=m.company_id and n.source_message_id=m.id
        join public.customer_supply_periods sp on sp.id=n.supply_period_id and sp.company_id=n.company_id
        join public.customer_contracts ct on ct.id=sp.contract_id and ct.company_id=sp.company_id
        where m.company_id=$1 and m.raw_payload=$2 and ct.signed_at is not null`, [c.id, payload, principals[1].id])
      expect(result.rows, zone).toEqual([{ total: 24, accepted: 24, other_company: 0, changed: 0, past_end: 0 }])
    })
  }
  await again(payload)
}, 300000)

const otherOwner = (id: string) => `insert into grid_owners(id,company_id,name,owner_code,ediel_id) values ('${id}','${c.id}','Annan nätägare','A${id.slice(0, 6)}','77777')`
const proof = (point: Point, sender = NETWORK, change: Partial<Parameters<typeof provenGridOwner>[0]> = {}) => provenGridOwner({
  company: c.id, customer: account.customer, point: point.id, external: point.external, sender, actor: c.actor, start: '2026-11-01', ...change })
const area = () => 'P' + randomUUID().slice(0, 8)
const seeded = (sql: string) => stack.db().exec(`set session_replication_role=replica;${sql};set session_replication_role=origin`)

// SIM-01 och SIM-03: ett nej skickas bara när avvikelsen är styrkt. Annars väntar filen med ett ärende.
it.each<[string, string, (point: Point, wire: string) => Promise<string>]>([
  ['nätägaren finns bara i kundens egen uppgift', 'e66_sender_unclear', async (point, w) => {
    const owner = randomUUID()
    await seeded(`${otherOwner(owner)};update metering_points set grid_owner_id='${owner}' where id='${point.id}'`)
    return w
  }],
  ['ny nätägare har skrivit om anläggningen före registerändringen', 'e66_sender_unclear', async (point, w) => {
    const owner = randomUUID(), other = { ...point, id: randomUUID() }
    await seeded(`${otherOwner(owner)};update metering_points set grid_owner_id='${owner}' where id='${point.id}';${proof(point, '77777')};${proof(other)}`)
    return w
  }],
  ['ny nätägare har skrivit genom sitt ombud före registerändringen', 'e66_sender_unclear', async (point, w) => {
    const owner = randomUUID(), other = { ...point, id: randomUUID() }
    await seeded(`${otherOwner(owner)};update metering_points set grid_owner_id='${owner}' where id='${point.id}';${proof(point, '77777', { area: area() })};${proof(other, '66666')};set session_replication_role=replica;
      update ediel_messages set raw_payload=replace(raw_payload,'NAD+FR+66666','NAD+FR+${NETWORK}') where id=(select source_message_id from customer_supply_periods where metering_point_id='${other.id}')`)
    return w
  }],
  ...([['anläggningen saknar nätområde', 'null'], ['nätområdet är okänt', "'OKÄNT'"]] as const).map(([name, code]): [string, string, (point: Point, wire: string) => Promise<string>] =>
    [`ny nätägare utan besked, och ${name}`, 'e66_sender_unclear', async (point, w) => {
      const owner = randomUUID()
      await seeded(`${otherOwner(owner)};update metering_points set grid_owner_id='${owner}',grid_area_code=${code} where id='${point.id}';${proof(point, '77777')}`)
      return w
    }]),
  ['slutet är bara planerat', 'e66_supply_unclear', async (point, w) => {
    await seeded(proof(point, NETWORK, { end: '2026-11-10', ended: 'planned' }))
    return w
  }],
  ['ett byte utan startdatum väntar', 'e66_supply_unclear', async (point, w) => {
    await seeded(`${proof(point, NETWORK, { end: '2026-11-10', ended: 'confirmed' })};set session_replication_role=replica;
      insert into supplier_switch_requests(incoming_supplier_name,company_id,customer_id,site_id,metering_point_id,status,request_type)
        values ('Påhittad','${c.id}','${account.customer}','${account.site}','${point.id}','submitted','switch')`)
    return w
  }],
])('oklart: %s: ärende, inget svar om värdena och inget sparat', async (_name, cause, seed) => {
  const [point] = await points(1), payload = await seed(point, wire(point.external))
  send(payload)
  expect(await run(4)).toBe('[]')
  await expectAnswers(payload)
  expect(await cases(payload)).toEqual([expect.objectContaining({ status: 'open', reason: 'e66_delivery_failed', cause })])
  expect(await state(payload)).toMatchObject({ phase: 'qualification' })
  expect(await values(point.id)).toEqual([])
  expect(await rows('select id from metering_values where metering_point_id=$1', [point.id])).toEqual([])
  // Slutet blir bekräftat: filen får sitt svar och ärendet stängs.
  if (cause === 'e66_supply_unclear') {
    await seeded(`update customer_supply_periods set actual_end_date=end_date where metering_point_id='${point.id}';
      update supplier_switch_requests set status='failed' where metering_point_id='${point.id}'`)
    await expire(payload)
    expect(await run(4)).toBe('[]')
    await expectAnswers(payload, functional(payload, 'E50'))
    expect((await cases(payload)).map(item => item.status)).toEqual(['resolved'])
  }
}, 300000)

it('avsändaren har GLN i stället för Ediel-id: giltigt GLN ger ett ärende och fel kontrollsiffra ger 42, aldrig E55, och inget sparat', async () => {
  for (const [gln, valid] of [['7300009000005', true], ['7300009000003', false]] as const) {
    const [point] = await points(1)
    await seeded(proof(point, NETWORK, { area: area() }))
    const payload = wire(point.external).replace(`NAD+MS+${NETWORK}:SVK:260`, `NAD+MS+${gln}::9`)
    send(payload)
    expect(await run(4)).toBe('[]')
    await expectAnswers(payload, ...valid ? [] : [{ ide: null, family: APERAK, outcome: 'negative', codes: ['42'], queued: 1 }])
    if (valid) expect(await rows(`select i.issue_type,i.status from ediel_manual_review_items i join ediel_messages m on m.id=i.ediel_message_id where m.raw_payload=$1 and i.issue_type='UTILTS_ISSUER_IDENTITY_BASIS_UNAVAILABLE'`, [payload]))
      .toEqual([{ issue_type: 'UTILTS_ISSUER_IDENTITY_BASIS_UNAVAILABLE', status: 'open' }])
    expect(await rows('select id from metering_values where metering_point_id=$1', [point.id])).toEqual([])
    await parkAll()
  }
}, 300000)

it('styrkt: nätägaren har bekräftat start och slut (Z04 och Z05): E50 efter slutet, och ett rättat värde för tiden före sparas', async () => {
  const late = wire(account.point, ++level, 20), own = single()
  for (const payload of [late, own]) send(payload)
  expect(await run(6)).toBe('[]')
  await expectAnswers(late, functional(late, 'E50'))
  await expectAnswers(own, positive(own))
  expect(await values(account.pointId)).toEqual(expect.arrayContaining([expect.objectContaining({ customer_id: account.customer })]))
}, 300000)

it('underlaget ändras mellan sparat nej och svar: ett synligt ärende, och filen tar inte nya försök av sig själv', async () => {
  const [point] = await points(1), owner = randomUUID(), payload = wire(point.external)
  await seeded(`${otherOwner(owner)};update metering_points set grid_owner_id='${owner}' where id='${point.id}';${proof(point, '77777', { area: area() })}`)
  // Svaret avbryts efter att avvisningen har sparats.
  await stack.db().exec(`create trigger prov_avbrott before insert on ediel_messages for each row when (new.message_family='UTILTS_ERR') execute function public.prov_avbrott()`)
  send(payload)
  try { expect(await run(1)).toContain('interrupted_test_step') } finally { await stack.db().exec('drop trigger prov_avbrott on ediel_messages') }
  expect(await rows(`select r.completed_at is not null done from gridex_e66_intake.registration_rejections r join ediel_messages m on m.id=r.source_id where m.raw_payload=$1`, [payload])).toEqual([{ done: false }])
  // Avvikelsen är inte längre styrkt.
  await seeded(`update metering_points set grid_owner_id='${c.grid}' where id='${point.id}'`)
  await expire(payload)
  expect(await run(2)).toBe('[]')
  await expectAnswers(payload)
  const open = async () => (await cases(payload)).filter(item => item.status === 'open')
  expect(await open()).toEqual([expect.objectContaining({ reason: 'e66_delivery_failed', cause: 'e66_rejection_basis_changed' })])
  expect(await rows('select id from metering_values where metering_point_id=$1', [point.id])).toEqual([])
  expect(await rows(`select w.ready_at='infinity' parked,w.lease_token from gridex_e66_intake.work w join ediel_messages m on m.id=w.source_id where m.raw_payload=$1`, [payload])).toEqual([{ parked: true, lease_token: null }])
  // Uppgifterna rättas tillbaka och filen prövas om: det sparade beslutet får sitt svar.
  await seeded(`update metering_points set grid_owner_id='${owner}' where id='${point.id}'`)
  await expire(payload)
  expect(await run(2)).toBe('[]')
  await expectAnswers(payload, functional(payload, 'E55'))
  expect(await open()).toEqual([])
}, 300000)

it('en godkänd serie och en oklar i samma fil: hela filen väntar', async () => {
  const [a, b] = await points(2), payload = file(wire(a.external), wire(b.external, 5, 15))
  await seeded(proof(b, NETWORK, { end: '2026-11-10', ended: 'planned' }))
  send(payload)
  expect(await run(3)).toBe('[]')
  await expectAnswers(payload)
  expect(await cases(payload)).toEqual([expect.objectContaining({ cause: 'e66_supply_unclear' })])
  for (const point of [a, b]) expect(await values(point.id)).toEqual([])
}, 300000)

it('en ensam serie med fel får sitt svar: registrerad före slutet, fel nätägare och utanför leveranstiden', async () => {
  const [foreign, later] = await points(2), owner = randomUUID()
  const wrongOnes: Array<[string, string]> = [[early(single()), 'E50'], [wire(foreign.external), 'E55'], [wire(later.external, 5), 'E50']]
  await stack.db().exec(`set session_replication_role=replica;
    ${otherOwner(owner)};
    update metering_points set grid_owner_id='${owner}' where id='${foreign.id}';
    ${proof(foreign, '77777', { area: area() })};set session_replication_role=replica;
    insert into customer_supply_periods(company_id,customer_id,metering_point_id,start_date,status)
      values ('${c.id}','${account.customer}','${later.id}','2026-11-16','active');
    set session_replication_role=origin`)
  for (const [payload, code] of wrongOnes) {
    send(payload)
    expect(await run(4), code).toBe('[]')
    await expectAnswers(payload, functional(payload, code))
    expect(await cases(payload), code).toEqual([])
    await again(payload)
  }
  for (const point of [foreign, later]) expect(await values(point.id)).toEqual([])
}, 300000)

it('två dygn i en timserie för en dygnsavräknad anläggning avvisas ur det bekräftade bytet i databasen, ett dygn i taget sparas', async () => {
  // Z32 står i det mottagna och bekräftade Z04 för anläggningen. Inget är ersatt i läsningen.
  await rows(`insert into gridex_received_sources.epoch(singleton,opened_at) values(true,'2026-01-01') on conflict do nothing`)
  const two = wire(account.point, ++level, 14, ++level), one = single()
  for (const payload of [two, one]) send(payload)
  expect(await run(6)).toBe('[]')
  await expectAnswers(two, functional(two, 'E50'))
  await expectAnswers(one, positive(one))
  expect(await rows(`select distinct r.rejection->'codes' codes from gridex_e66_intake.registration_rejections r join ediel_messages m on m.id=r.source_id where m.raw_payload=$1`, [two])).toEqual([{ codes: ['E50'] }])
}, 300000)

it('fel roll i filens referens: ett bolag som bara är leverantör svarar med CONTRL och APERAK 42 för fält 311, och en rätt fil efter fungerar', async () => {
  await rows(`insert into ediel_route_profiles select (jsonb_populate_record(p,jsonb_build_object('id',gen_random_uuid(),'application_reference','23-DGI-E66-T'))).* from ediel_route_profiles p
    where application_reference='23-DDQ-E66-T'`)
  vi.setSystemTime(new Date('2026-12-31T10:00:00+01:00'))
  const wrong = single().replaceAll('23-DDQ-E66-T', '23-DGI-E66-T')
  expect(wrong).toContain("NAD+DDQ'")
  send(wrong)
  expect(await run(4)).toBe('[]')
  await expectAnswers(wrong, { ide: null, family: APERAK, outcome: 'negative', codes: ['42'], queued: 1 })
  expect((await rows<{ raw: string }>(`select a.raw_payload raw from ediel_messages a join ediel_messages m on m.id=a.related_message_id where m.raw_payload=$1 and a.message_family='APERAK'`, [wrong]))[0].raw).toContain('311')
  const right = single()
  send(right)
  expect(await run(4)).toBe('[]')
  await expectAnswers(right, positive(right))
}, 300000)

it('gränserna för nätägaren och leveransen, fråga för fråga', async () => {
  const ask = async (sql: string) => (await rows<{ x: string | null }>(`select ${sql} x`))[0].x
  const sender = (id: string | null, point: Point, from = '2026-11-14', until = '2026-11-15') => ask(
    `gridex_e66_intake.sender_basis_v1('${c.id}',${id ? `'${id}'` : 'null'},'${point.id}','${from}T00:00+01','${until}T00:00+01')`)
  const [own, unproven, moved, summer] = await points(4), owner = randomUUID(), actor = randomUUID()
  await seeded(`${proof(own, NETWORK, { area: area() })};${proof(moved, NETWORK, { area: area() })};set session_replication_role=replica;${otherOwner(owner)};
    update metering_points set grid_owner_id='${owner}' where id='${moved.id}'`)
  // Styrkt nätägare. En främmande avsändare får nej, okänt id gör det inte.
  expect([await sender(NETWORK, own), await sender('88888', own), await sender(null, own)]).toEqual([null, 'foreign', 'unclear'])
  // Nätområdet ska gälla nu och peka på just den registrerade nätägaren.
  const ownArea = `(select grid_area_code from metering_points where id='${own.id}')`
  for (const change of ['is_active=false', "valid_to='2026-11-01'", "valid_from='2026-12-01'", 'grid_owner_id=null']) {
    await seeded(`create temp table before_change as select * from platform_grid_areas where grid_area_code=${ownArea};update platform_grid_areas set ${change} where grid_area_code=${ownArea}`)
    expect([change, await sender('88888', own)]).toEqual([change, 'unclear'])
    await seeded(`delete from platform_grid_areas where grid_area_code=${ownArea};insert into platform_grid_areas select * from before_change;drop table before_change`)
  }
  expect(await sender('88888', own)).toBe('foreign')
  // Utan mottaget meddelande från nätägaren är registret bara en uppgift.
  expect([await sender(NETWORK, unproven), await sender('88888', unproven)]).toEqual([null, 'unclear'])
  // Nätägaren har bytts i registret: båda får skicka, en tredje är oklar.
  expect([await sender('77777', moved), await sender(NETWORK, moved), await sender('88888', moved)]).toEqual([null, null, 'unclear'])
  // Samma nätägare med ett andra id, som bara gäller från och med den 15 november.
  await seeded(`insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,source,is_verified,valid_from)
    values ('${actor}','EdielId','${NETWORK}','prov',true,null),('${actor}','EdielId','99999','prov',true,'2026-11-15')`)
  try {
    expect([await sender('99999', own), await sender('99999', own, '2026-11-15', '2026-11-16')]).toEqual(['unclear', null])
    await seeded(`update platform_actor_identifiers set valid_from=null,valid_to='2026-11-13' where actor_id='${actor}' and identifier_value='99999'`)
    expect([await sender('99999', own), await sender('99999', own, '2026-11-13', '2026-11-14')]).toEqual(['unclear', null])
  } finally { await seeded(`delete from platform_actor_identifiers where actor_id='${actor}'`) }
  const legal = (raw: string) => ask(`gridex_e66_intake.legal_ediel_id_v1($a$${raw}$a$,'MS')`), raw = wire(own.external)
  expect(await legal(raw)).toBe(NETWORK)
  for (const id of ['7300009000003::9', '21X000000001:EIC:305']) expect(await legal(raw.replace(`${NETWORK}:SVK:260`, id))).toBeNull()

  // Sista dygnet slutar klockan 24 svensk normaltid, också på sommaren.
  for (const [end, next, after] of [['2026-06-30', '2026-07-01', '2026-07-02'], ['2026-10-24', '2026-10-25', '2026-10-26'], ['2026-10-31', '2026-11-01', '2026-11-02']]) {
    await seeded(`delete from customer_supply_periods where metering_point_id='${summer.id}';${proof(summer, NETWORK, { start: '2026-06-01', end, ended: 'confirmed' })}`)
    const supply = (from: string, until: string) => ask(`gridex_e66_intake.supply_basis_v1('${c.id}','${summer.id}','${from}T00:00+01','${until}T00:00+01')`)
    expect([end, await supply(end, next), await supply(next, after)]).toEqual([end, null, 'outside'])
    // Bara planerat: dygnet efter är oklart. Verkligt slut senare: samma dygn hör till leveransen.
    await seeded(`update customer_supply_periods set actual_end_date=null where metering_point_id='${summer.id}'`)
    expect([await supply(end, next), await supply(next, after), await supply('2026-05-01', '2026-05-02')]).toEqual([null, 'unclear', 'outside'])
    await seeded(`update customer_supply_periods set actual_end_date='${next}' where metering_point_id='${summer.id}'`)
    expect(await supply(next, after)).toBeNull()
  }
}, 300000)

it('en godkänd och en avvisad enligt anvisningen (42)', async () => {
  const [a, b] = await points(2), ok = wire(a.external), bad = wrong(wire(b.external, 5, 15)), payload = file(ok, bad)
  send(payload)
  expect(await run(4)).toBe('[]')
  await expectAnswers(payload, positive(ok), guide(bad))
  expect(await state(payload)).toMatchObject({ phase: 'points_complete', hours: 24, unqueued: 0 })
  expect(await values(a.id)).toEqual(day())
  expect(await values(b.id)).toEqual([])
  await again(payload)
}, 300000)

it('en godkänd och en med funktionsfel (E50)', async () => {
  const [a, b] = await points(2), ok = wire(a.external), bad = early(wire(b.external, 5, 15)), payload = file(ok, bad)
  send(payload)
  expect(await run(4)).toBe('[]')
  await expectAnswers(payload, positive(ok), functional(bad, 'E50'))
  expect(await values(a.id)).toEqual(day())
  expect(await values(b.id)).toEqual([])
  await again(payload)
}, 300000)

it('fyra olika utfall i samma fil', async () => {
  const [a, b, d] = await points(3)
  const ok = wire(a.external), format = wrong(wire(b.external, 5, 15)), late = early(wire(d.external, 6, 15)), unknown = wire(newId(), 7, 14)
  const payload = file(ok, format, late, unknown)
  send(payload)
  expect(await run(4)).toBe('[]')
  await expectAnswers(payload, positive(ok), guide(format), functional(late, 'E50'), functional(unknown, 'E10'))
  expect(await values(a.id)).toEqual(day())
  for (const point of [b, d]) expect(await values(point.id)).toEqual([])
}, 300000)

it('alla serier avvisade: varje serie får sitt svar och inget lagras', async () => {
  const [a, b] = await points(2), format = wrong(wire(a.external)), late = early(wire(b.external, 5, 15)), payload = file(format, late)
  send(payload)
  expect(await run(4)).toBe('[]')
  await expectAnswers(payload, guide(format), functional(late, 'E50'))
  expect(await state(payload)).toMatchObject({ phase: 'points_complete', hours: 0 })
  await again(payload)
}, 300000)

it.each([false, true])('fel i huvudet: ett negativt APERAK för hela filen och inga värden (paus mellan serierna: %s)', async pause => {
  const [a, b] = await points(2), payload = file(wire(a.external), wire(b.external, 5, 15)).replace("MKS+23+", "MKS+99+")
  const confirmed = () => rows(`select count(r.finalized_at)::int n,count(distinct r.response_message_id)::int replies
    from ediel_ack_transaction_results r join ediel_messages m on m.id=r.source_message_id where m.raw_payload=$1`, [payload])
  send(payload)
  if (pause) {
    slow.start = 190_000
    slow.finalize = 20_000
    expect(await run()).toBe('[]')
    expect(await confirmed()).toEqual([{ n: 1, replies: 1 }])
    expect(await state(payload)).toMatchObject({ phase: 'qualification' })
    slow.finalize = 0
  }
  expect(await run(4)).toBe('[]')
  expect(await confirmed()).toEqual([{ n: 2, replies: 1 }])
  expect(await state(payload)).toMatchObject({ phase: 'points_complete' })
  const saved = await answers(payload)
  expect(saved.filter(row => row.family === CONTRL)).toEqual([contrl])
  expect(saved.filter(row => row.family !== CONTRL)).toEqual([expect.objectContaining({ ide: null, family: APERAK, outcome: 'negative', queued: 1 })])
  for (const point of [a, b]) expect(await values(point.id)).toEqual([])
}, 300000)

it.each([
  ['efter att beslutet sparats', () => step(0)],
  ['mitt i lagringen', () => step(10)],
  ['före det negativa APERAK', () => interruptAt('public.ediel_messages', `new.message_family='APERAK' and new.ack_outcome='negative'`)],
  ['mellan svar och utkorg', () => interruptAt('public.ediel_outbox', `new.message_family='UTILTS_ERR'`)],
])('avbrott %s: samma svar en gång', async (_name, interrupt) => {
  const [a, b, d] = await points(3)
  const ok = wire(a.external), format = wrong(wire(b.external, 5, 15)), late = early(wire(d.external, 6, 15)), payload = file(ok, format, late)
  const release = await interrupt()
  send(payload)
  expect(await run()).not.toBe('[]')
  await release()
  await expire(payload)
  expect(await run(4)).toBe('[]')
  await expectAnswers(payload, positive(ok), guide(format), functional(late, 'E50'))
  expect(await values(a.id)).toEqual(day())
  for (const point of [b, d]) expect(await values(point.id)).toEqual([])
}, 300000)

// r4456 25.17: en fil lämnar plats efter sin tid och fortsätter där den slutade, utan fel och utan att vänta på att låset löper ut.
it('stor fil delar tiden med nästa fil och blir klar i samma körning', async () => {
  const all = (await points(6)).map((point, index) => wire(point.external, 3 + index, index % 4 ? 15 : 14))
  const series = all.slice(0, 4), few = all.slice(4), big = file(...series), small = file(...few)
  send(big)
  send(small)
  slow.value = 1_000
  expect(await run()).toBe('[]')
  await expectAnswers(big, ...series.map(positive))
  await expectAnswers(small, ...few.map(positive))
  const [order] = await rows<{ first: boolean }>(`select (select min(a.created_at) from ediel_messages a join ediel_messages m on m.id=a.related_message_id
      where m.raw_payload=$2 and a.message_family='APERAK')<(select min(a.created_at) from ediel_messages a join ediel_messages m on m.id=a.related_message_id
      where m.raw_payload=$1 and a.message_family='APERAK') first`, [big, small])
  expect(order).toEqual({ first: true })
  await again(big)
}, 300000)

// UTILTS 25-A-5 avsnitt 3.6.20: en överföring bör vara högst 1 MB.
it('fil över 1 MB: CONTRL och ett tydligt ärende i första körningen, inget lagras och nästa fil väntar inte', async () => {
  const [a, b, d] = await points(3), one = wire(a.external)
  const copies = Array.from({ length: Math.ceil(1_100_000 / one.length * 1.6) }, (_, n) => one.replace(/IDE\+24\+([^']+)'/, `IDE+24+S${n}'`))
  const next = [wire(b.external), wire(d.external, 5, 15)]
  const big = file(...copies), small = file(...next)
  expect(Buffer.byteLength(big)).toBeGreaterThan(1024 * 1024)
  send(big)
  send(small)
  expect(await run()).toBe('[]')
  expect(await answers(big)).toEqual([contrl])
  expect(await values(a.id)).toEqual([])
  expect(await cases(big)).toEqual([expect.objectContaining({ status: 'open', text: expect.stringContaining('större än 1 MB') })])
  await expectAnswers(small, ...next.map(positive))
  expect(await values(b.id)).toEqual(day())
  expect(await values(d.id)).toEqual(day(5))
}, 600000)

/** Samma serie med fler timmar i följd, som en månadsfil. */
const longer = (w: string, hours: number) => {
  const one = w.match(/SEQ\+\+1'[^]*?(?=SEQ\+\+2')/)![0], stamp = (h: number) => new Date(Date.UTC(2026, 10, 14, h)).toISOString().replace(/\D/g, '').slice(0, 12)
  return w.replace(/202611140000202611150000:719/, `${stamp(0)}${stamp(hours)}:719`).replace(/SEQ\+\+1'[^]*?(?=UNT\+)/,
    Array.from({ length: hours }, (_, h) => one.replace("SEQ++1'", `SEQ++${h + 1}'`).replace(/DTM\+597:\d{12}/, `DTM+597:${stamp(h)}`)).join(''))
}
it('dubbelt så många timmar i serierna ger dubbelt arbete, inte fyrdubbelt', async () => {
  const measure = async (hours: number) => {
    const series = (await points(2)).map((point, index) => longer(wire(point.external, 3 + index), hours)), payload = file(...series)
    const calls = stack.calls!.length
    Object.assign(slow, { values: 0 })
    precision.reads = 0
    send(payload)
    for (let i = 0; i < 8 && (await state(payload))?.phase !== 'points_complete'; i++) expect(await run()).toBe('[]')
    await expectAnswers(payload, ...series.map(positive))
    const [stored] = await rows<{ values: number; bytes: number; longest: number }>(`select count(*)::int as values,sum(length(m.raw_payload::text)+length(n.raw_payload::text))::int bytes,
        max(jsonb_array_length(m.raw_payload#>'{consumptionContract,observations}'))::int longest
      from metering_values m join normalized_metering_values n on n.company_id=m.company_id and n.source_metering_value_id=m.id
      join ediel_messages o on o.id=m.source_ediel_message_id where o.raw_payload=$1`, [payload])
    expect(stored).toMatchObject({ values: 2 * hours, longest: 1 })
    expect(slow.values).toBe(2 * hours)
    return { calls: stack.calls!.length - calls, bytes: stored.bytes, reads: precision.reads }
  }
  const short = await measure(104), long = await measure(208)
  for (const part of ['calls', 'bytes', 'reads'] as const) expect([part, long[part] / short[part] < 2.2]).toEqual([part, true])
}, 900000)

it.each([
  { hours: 24, count: 10, start: 0, turns: 10 },
  { hours: 128, count: 2, start: 150_000, turns: 3 },
])('fil som inte hinner klart i körningen är upplåst och fortsätter i nästa utan att något görs om ($hours timmar)', async ({ hours, count, start, turns }) => {
  const series = (await points(count)).map((point, index) => hours === 24
    ? wire(point.external, 3 + (index % 5), index ? 15 : 14)
    : longer(wire(point.external, 3 + index), hours))
  const payload = file(...series)
  const lock = () => rows(`select w.phase,w.lease_token,w.lease_until,(select count(*)::int from normalized_metering_values v where v.source_message_id=w.source_id
    and v.billing_gate_evaluated_at is not null) evaluated from gridex_e66_intake.work w join ediel_messages m on m.id=w.source_id where m.raw_payload=$1`, [payload])
  send(payload)
  // Vid 1,5 s per värde ryms 14 påbörjade värden per 20-sekunderstur.
  slow.start = start
  slow.value = 1_500
  const started = Date.now(), evaluated = turns * 14
  expect(await run()).toBe('[]')
  expect(Date.now() - started).toBe(start + evaluated * slow.value)
  expect(Date.now() - started).toBeLessThan(220_000)
  expect(await lock()).toEqual([{ phase: 'qualification', lease_token: null, lease_until: null, evaluated }])
  expect(await answers(payload)).toEqual([contrl])
  // Punkterna saknar avtal. Det ärendet gäller faktureringen, inte filen.
  expect((await cases(payload)).filter(row => row.reason)).toEqual([])
  slow.value = 0
  slow.values = 0
  expect(await run()).toBe('[]')
  expect(slow.values).toBe(hours * count - evaluated)
  await expectAnswers(payload, ...series.map(positive))
  await again(payload)
}, 300000)

it('elva giltiga serier med NA i testmiljön får ett positivt svar var även när filen återupptas', async () => {
  const series = (await points(11)).map((point, index) => longer(wire(point.external, 3 + index), 1))
  const payload = file(...series).replace("+9+AB'", "+9+NA'")
  expect(payload).toContain("+9+NA'")
  send(payload)
  expect(await run()).toBe('[]')
  await expectAnswers(payload, ...series.map(positive))
  expect(await state(payload)).toMatchObject({ phase: 'points_complete', unqueued: 0, hours: 11 })
  await again(payload)
}, 300000)

it('tolv serier: svaren skapas tio åt gången och ett per serie', async () => {
  const series = (await points(12)).map((point, index) => index % 2 ? wrong(wire(point.external, 3, 15)) : wire(point.external, 3, index ? 15 : 14))
  const payload = file(...series)
  send(payload)
  expect(await run()).toBe('[]')
  await expectAnswers(payload, ...series.map((w, index) => index % 2 ? guide(w) : positive(w)))
  expect(await state(payload)).toMatchObject({ phase: 'points_complete', unqueued: 0 })
  await again(payload)
}, 300000)

it('svar på egen begäran: den begärda serien avvisas och begäran väntar kvar', async () => {
  const [a, b] = await points(2), request = await ownRequest(a, '20261114', '20261115')
  const bad = wrong(wire(a.external)), ok = wire(b.external, 5, 15), payload = reply(request.reference, bad, ok)
  send(payload)
  expect(await run(4)).toBe('[]')
  await expectAnswers(payload, guide(bad), positive(ok))
  expect(await requestState(request.id)).toMatchObject({ status: 'sent', received: false, hours: 0 })
  expect(await values(a.id)).toEqual([])
  const text = (await cases(payload)).find(row => row.reason === 'e66_request_series_rejected')?.text
  expect(text).toBe(`En eller flera serier i svaret på begäran kunde inte godkännas. Inlästa serier: ${ide(ok)}. Avvisade serier: ${ide(bad)}. ` +
    'Avvisningarna är besvarade. Kontrollera om de saknade mätvärdena behöver begäras igen.')
}, 300000)

it('svar på egen begäran: den begärda serien är godkänd och räknas, den andra avvisas', async () => {
  const [a, b] = await points(2), request = await ownRequest(a, '20261114', '20261115')
  const ok = wire(a.external), bad = early(wire(b.external, 5, 15)), payload = reply(request.reference, ok, bad)
  send(payload)
  expect(await run(4)).toBe('[]')
  await expectAnswers(payload, positive(ok), functional(bad, 'E50'))
  expect(await requestState(request.id)).toMatchObject({ ...full, hours: 24 })
}, 300000)

it('svar på egen begäran med en serie köas som andra svar', async () => {
  const request = await ownRequest({ external: account.point, id: account.pointId }, '20261115', '20261116'), payload = reply(request.reference, wire(account.point, 9, 15))
  send(payload)
  expect(await run(8)).toBe('[]')
  await expectAnswers(payload, positive(payload))
}, 300000)

// SIM-33: ett ensamt avvisat svar på vår egen begäran lämnar begäran obesvarad. Någon måste få veta det.
const mailState = async (payload: string) => (await rows(`select j.status job,i.processing_status mail
  from ediel_messages m join inbound_email_messages i on i.id=m.inbound_email_message_id join inbound_processing_jobs j on j.inbound_email_message_id=i.id
  where m.raw_payload=$1`, [payload]))[0]
const rejectedRequest = (payload: string) => rows(`select i.status,i.extracted_identifiers->>'dataRequestId' request,i.extracted_identifiers->'rejectedSeries' rejected,i.reason text
  from ediel_unresolved_items i join ediel_messages m on m.id=i.source_message_id
  where m.raw_payload=$1 and i.company_id=$2 and i.extracted_identifiers->>'reason'='e66_request_series_rejected'`, [payload, c.id])
it.each(['anvisningsfel 42', 'E50 före slut', 'E50 utanför leverans', 'E10 okänd punkt', 'fel i formatet'] as const)(
  'SIM-33: en ensam avvisad serie som svarar på egen begäran får ett ärende, %s', async kind => {
  const [a] = await points(1), request = await ownRequest(a, '20261114', '20261115')
  if (kind === 'E50 utanför leverans') await stack.db().exec(`set session_replication_role=replica;
    insert into customer_supply_periods(company_id,customer_id,metering_point_id,start_date,status) values ('${c.id}','${account.customer}','${a.id}','2026-11-16','active');
    set session_replication_role=origin`)
  const plain = wire(kind === 'E10 okänd punkt' ? newId() : a.external)
  const raw = reply(request.reference, kind === 'anvisningsfel 42' ? wrong(plain) : kind === 'E50 före slut' ? early(plain) : plain)
  const payload = kind === 'fel i formatet' ? raw.replace(/UNT\+\d+/, 'UNT+999') : raw
  send(payload)
  expect(await run(4)).toBe('[]')
  if (kind === 'fel i formatet') expect(await state(payload)).toMatchObject({ phase: 'technical_rejected' })
  else {
    expect(await state(payload)).toMatchObject({ phase: 'registration_rejected' })
    await expectAnswers(payload, kind === 'anvisningsfel 42' ? guide(raw) : functional(raw, kind === 'E10 okänd punkt' ? 'E10' : 'E50'))
  }
  expect(await requestState(request.id)).toMatchObject({ status: 'sent', received: false, hours: 0 })
  const item = { status: 'open', request: request.id, rejected: [ide(raw)],
    text: kind === 'E10 okänd punkt'
      ? 'Filen anger en begäran om mätvärden som gäller en annan mätpunkt eller kund. Mätvärdena kunde inte godkännas och är inte sparade. Kontrollera om de behöver begäras igen.'
      : 'Mätvärdena i svaret på vår begäran kunde inte godkännas och är inte sparade. Kontrollera om de behöver begäras igen.' }
  expect(await rejectedRequest(payload)).toEqual([item])
  expect(await mailState(payload)).toEqual({ job: 'done', mail: 'processed' })
  await again(payload)
  expect(await rejectedRequest(payload)).toEqual([item])
  // Saknas ärendet stängs inte mejlet, vare sig filen är länkad till begäran eller bara nämner den.
  const [{ source }] = await rows<{ source: string }>('select id source from ediel_messages where raw_payload=$1', [payload])
  for (const [change, closed] of [['select 1', true],
    [`delete from ediel_unresolved_items where source_message_id='${source}'`, false],
    [`update ediel_messages set grid_owner_data_request_id=null where id='${source}';delete from ediel_unresolved_items where source_message_id='${source}'`, false],
    [`update ediel_messages set grid_owner_data_request_id='${request.id}' where id='${source}';delete from ediel_unresolved_items where source_message_id='${source}'`, false]] as const) {
    try {
      await stack.db().exec(`begin;set local session_replication_role=replica;update inbound_email_messages set processing_status='manual_review',match_status='missing'
        where id=(select mail_id from gridex_e66_intake.work where source_id='${source}');${change}`)
      expect(await rows('select gridex_e66_intake.close_finished_mail_v1($1) closed', [source]), change).toEqual([{ closed }])
    } finally { await stack.db().exec('rollback') }
  }
}, 300000)

it('SIM-33: en avvisad serie med en referens som inte är vår får inget ärende om begäran', async () => {
  const [a] = await points(1), payload = reply('E73OKAND0000009', early(wire(a.external)))
  send(payload)
  expect(await run(4)).toBe('[]')
  expect(await rejectedRequest(payload)).toEqual([])
  expect(await mailState(payload)).toEqual({ job: 'done', mail: 'processed' })
}, 300000)

// En fil med flera mätvärdesmeddelanden stoppas före allt annat. Mejlet är inte klart, så det får inte stängas.
it.each(['i samma fil', 'som två bilagor'] as const)('SIM-33: ett mejl med två E66 %s sparar inget och står kvar för granskning', async how => {
  const [a, b] = await points(2), one = wire(a.external), two = wire(b.external)
  if (how === 'i samma fil') {
    const second = two.slice(two.indexOf('UNH+'), two.indexOf('UNZ+')).replace('UNH+1+', 'UNH+2+').replace(/UNT\+(\d+)\+1/, 'UNT+$1+2')
    send(one.replace(/UNZ\+1\+/, second + 'UNZ+2+'))
  } else {
    const id = randomUUID(), part = (raw: string, name: string) => [`--${id}`, `Content-Type: application/edifact; name="${name}"`,
      `Content-Disposition: attachment; filename="${name}"`, '', raw].join('\r\n')
    inbox.sources.push({ uid: ++serial, source: Buffer.from(['From: sender@example.invalid', 'To: configured@example.invalid', `Message-ID: <${id}@example.invalid>`,
      'MIME-Version: 1.0', `Content-Type: multipart/mixed; boundary="${id}"`, '', part(one, 'a.edi'), part(two, 'b.edi'), `--${id}--`].join('\r\n')) })
  }
  await run(4)
  expect(await rows(`select i.processing_status mail,j.status job,(select count(*)::int from ediel_messages m where m.inbound_email_message_id=i.id) stored
    from inbound_email_messages i join inbound_processing_jobs j on j.inbound_email_message_id=i.id order by i.created_at desc limit 1`))
    .toEqual([{ mail: 'manual_review', job: 'manual_review', stored: 0 }])
  for (const point of [a, b]) expect(await values(point.id)).toEqual([])
}, 300000)

// PV.08, med stöd av UTILTS-anvisningen s. 41, 86 och 101: värdena tas emot och avvikelsen syns internt.
it('okänd referens: serierna lagras och besvaras, begäran står öppen och ett ärende skapas', async () => {
  const [b, d] = await points(2), open = await ownRequest(b, '20261114', '20261115')
  const one = single(), two = wire(b.external, 3, 14), bad = early(wire(d.external, 5, 15))
  for (const [payload, replies] of [[reply('E73OKAND0000001', one), [positive(one)]],
    [reply('E73OKAND0000002', two, bad), [positive(two), functional(bad, 'E50')]]] as const) {
    send(payload)
    expect(await run(6)).toBe('[]')
    await expectAnswers(payload, ...replies)
    expect(await cases(payload)).toContainEqual(expect.objectContaining({ status: 'open', reason: 'e66_request_not_matched', cause: 'unknown_reference' }))
  }
  expect(await values(b.id)).toEqual(day())
  expect(await values(d.id)).toEqual([])
  expect(await requestState(open.id)).toMatchObject({ status: 'sent', received: false, hours: 0 })
}, 300000)

// UTILTS-anvisningen s. 41 och 101: referensen prövas inte, och varje serie besvaras.
it('begäran gäller en annan punkt eller period, eller nämns inte: serien lagras och besvaras, begäran står öppen', async () => {
  const [a] = await points(1), own = { external: account.point, id: account.pointId }
  const otherPoint = await ownRequest(a, '20261114', '20261115'), otherPeriod = await ownRequest(own, '20261101', '20261102'), sent = [otherPoint, otherPeriod]
  const plain = single()
  send(plain)
  expect(await run(6)).toBe('[]')
  await expectAnswers(plain, positive(plain))
  // 25.9c: en fil utan referens hindras aldrig av en öppen begäran. En person får veta att begäran står öppen.
  expect(await cases(plain)).toEqual([expect.objectContaining({ status: 'open', reason: 'e66_open_request_not_referenced' })])
  for (const [cause, change] of [['point_mismatch', (w: string) => reply(otherPoint.reference, w)],
    ['disjoint_period', (w: string) => reply(otherPeriod.reference, w)]] as const) {
    // Varje fil rättar samma dygn och måste vara nyare än den förra.
    wait(180_000)
    const payload = change(single())
    send(payload)
    expect(await run(6), cause).toBe('[]')
    await expectAnswers(payload, positive(payload))
    expect(await cases(payload), cause).toEqual([expect.objectContaining({ status: 'open', reason: 'e66_request_not_matched', cause })])
  }
  for (const request of sent) expect(await requestState(request.id)).toMatchObject({ status: 'sent', received: false, hours: 0 })
  await rows(`update grid_owner_data_requests set status='cancelled' where id=any($1::uuid[]) returning id`, [sent.map(request => request.id)])
}, 300000)

it('syntaxfel: negativ CONTRL köas och inget annat', async () => {
  const payload = single().replace(/UNT\+(\d+)\+/, (_all, n) => `UNT+${Number(n) + 1}+`)
  send(payload)
  await run(4)
  expect(await answers(payload)).toEqual([{ ...contrl, outcome: 'negative' }])
}, 300000)

// Teknisk Ediel-anvisning s. 13: varje syntaxfel ger en negativ CONTRL.
const once = (from: RegExp, to: string) => (payload: string) => { const wrong = payload.replace(from, to); expect(wrong).not.toBe(payload); return wrong }
it.each<[string, (payload: string) => string]>([
  ['meddelandets referens skiljer mellan UNH och UNT', once(/UNT\+(\d+)\+1'/, "UNT+$1+2'")],
  ['filens referens skiljer mellan UNB och UNZ', once(/UNZ\+1\+[^']*'/, "UNZ+1+FEL'")],
  ['antalet meddelanden i UNZ är fel', once(/UNZ\+1\+/, 'UNZ+2+')],
  ['UNT saknas', once(/UNT\+[^']*'/, '')],
  ['UNZ saknas', once(/UNZ\+[^']*'/, '')],
  ['ett obligatoriskt element saknas', once(/QTY\+136:\d+'/, "QTY'")],
  ['ett obligatoriskt segment saknas', payload => recountEdifactUnt(once(/BGM\+[^']*'/, '')(payload))],
  ['ett segment upprepas för många gånger', payload => recountEdifactUnt(once(/(BGM\+[^']*')/, '$1$1')(payload))],
  ['ett segment har fler fält än tillåtet', once(/QTY\+136:(\d+)'/, "QTY+136:$1:KWH:1:2:3+X+Y'")],
  ['ett fält har fel format', once(/DTM\+137:[^']*'/, `DTM+137:${'X'.repeat(60)}:203'`)],
  ['skiljetecknen följer inte UNA', payload => "UNA:*.? '" + payload.replace(/^UNA.{6}/, '')],
  ['ett numeriskt fält har inledande nollor', once(/UNT\+(\d+)\+/, 'UNT+00$1+')],
])('syntaxfel: %s', async (_name, change) => {
  const sentIn = change(single())
  await joins(gridex.id)
  send(sentIn)
  await run(1)
  // En fil utan UNZ sparas med mejlets avslutande radbrytning.
  const [kept] = await rows<{ raw_payload: string }>(`select raw_payload from ediel_messages where direction='inbound' and rtrim(raw_payload,E'\\r\\n')=$1`, [sentIn.trimEnd()])
  const payload = kept?.raw_payload ?? sentIn
  const sent = await rows(`select a.ack_outcome outcome,count(o.id)::int queued from inbound_email_messages i
    join ediel_messages m on m.inbound_email_message_id=i.id join ediel_messages a on a.related_message_id=m.id and a.direction='outbound'
    left join ediel_outbox o on o.ediel_message_id=a.id where m.raw_payload=$1 group by a.id`, [payload])
  if (_name.startsWith('skiljetecknen')) {
    // Utan läsbar avsändare finns ingen att svara. Mejlet väntar på en person.
    expect(sent).toEqual([])
    expect(await rows('select processing_status from inbound_email_messages order by created_at desc limit 1')).toEqual([{ processing_status: 'manual_review' }])
    return
  }
  expect(sent).toEqual([{ outcome: 'negative', queued: 1 }])
  await run(3)
  expect((await answers(payload)).map(row => [row.family, row.outcome, row.queued])).toEqual([[CONTRL, 'negative', 1]])
  expect(await rows('select 1 from metering_values v join ediel_messages m on m.id=v.source_ediel_message_id where m.raw_payload=$1', [payload])).toEqual([])
}, 300000)

// Teknisk Ediel-anvisning s. 25: den senaste filen med samma referens avvisas, även när innehållet är detsamma.
it('återanvänd UNB-referens: den senaste filen får en negativ CONTRL och den första är orörd', async () => {
  await joins(gridex.id)
  const first = single(), reference = (payload: string) => /UNB\+[^']*'/.exec(payload)![0].split('+')[5]
  send(first)
  expect(await run(6)).toBe('[]')
  await expectAnswers(first, positive(first))
  const before = [await answers(first), await state(first)], other = single(), changed = other.replaceAll(reference(other), reference(first))
  for (const [payload, arrivals] of [[changed, 1], [first, 2]] as const) {
    send(payload)
    await run(1)
    const replies = () => rows(`select a.ack_outcome outcome,(select count(*)::int from ediel_outbox o where o.ediel_message_id=a.id) queued,m.company_id
      from inbound_email_messages i join ediel_messages m on m.inbound_email_message_id=i.id
      join ediel_messages a on a.related_message_id=m.id and a.direction='outbound' and a.message_family='CONTRL'
      where i.raw_edifact_payload=$1 order by a.ack_outcome`, [payload])
    const rejected = { outcome: 'negative', queued: 1, company_id: null }
    const expected = payload === first ? [rejected, { outcome: 'positive', queued: 1, company_id: c.id }] : [rejected]
    expect(await replies()).toEqual(expected)
    await run(3)
    expect(await replies()).toEqual(expected)
    expect(await rows('select id from inbound_email_messages where raw_edifact_payload=$1', [payload])).toHaveLength(arrivals)
  }
  expect((await answers(first)).filter(row => row.outcome !== 'negative')).toEqual(before[0])
  expect(await state(first)).toEqual(before[1])
}, 300000)

// Teknisk Ediel-anvisning s. 43: en mejlserver kan lämna samma mejl igen. Det är ingen ny överföring.
it('samma mejl läst igen: inget nytt svar och inget ärende', async () => {
  const payload = single(), sent = { uid: ++serial, source: Buffer.from(['From: sender@example.invalid', 'To: configured@example.invalid',
    'Message-ID: <' + randomUUID() + '@example.invalid>', 'Content-Type: text/plain; charset=utf-8', '', payload].join('\r\n')) }
  inbox.sources.push(sent)
  // Avbruten körning: svaret är skapat men inte köat när samma mejl läses igen.
  const resume = await interruptAt('ediel_outbox', 'true')
  try { await run(1) } finally { await resume() }
  inbox.sources.push(sent, { uid: ++serial, source: sent.source })
  await expire(payload)
  await rows(`update gridex_e66_intake.reply_transport_stops set retry_at=now()-interval '1 second' returning reply_id`)
  await run(8)
  await expectAnswers(payload, positive(payload))
  expect(await rows(`select processing_status,match_status from inbound_email_messages where raw_edifact_payload=$1 and match_status='same_mail_again'`, [payload]))
    .toEqual([{ processing_status: 'processed', match_status: 'same_mail_again' }])
  expect(await rows(`select count(*)::int n from ediel_messages a where a.direction='outbound' and a.message_family='CONTRL' and a.ack_outcome='negative'
    and a.raw_payload like '%' || $1 || '%'`, [/UNB\+[^']*'/.exec(payload)![0].split('+')[5]])).toEqual([{ n: 0 }])
}, 300000)

it.each([['samma mottagningstid', 0], ['den andra tidigare', -7000]] as const)('samma mejl två gånger innan något svar finns, %s: ett svar per serie, en gång', async (_name, offset) => {
  const payload = single(), at = new Date(Date.now() - 60_000), source = Buffer.from(['From: sender@example.invalid', 'To: configured@example.invalid',
    'Message-ID: <' + randomUUID() + '@example.invalid>', 'Content-Type: text/plain; charset=utf-8', '', payload].join('\r\n'))
  inbox.sources.push({ uid: ++serial, source, at }, { uid: ++serial, source, at: new Date(at.getTime() + offset) })
  expect(await run(6)).toBe('[]')
  await expectAnswers(payload, positive(payload))
  expect(await rows('select match_status from inbound_email_messages where raw_edifact_payload=$1 order by imap_uid', [payload])).toMatchObject([{}, { match_status: 'same_mail_again' }])
}, 300000)

it('CONTRL köas för varje fil i samma körning som filen hämtas, före innehållet', async () => {
  const [a, b] = await points(2), one = single()
  // Den andra filen rättar samma dygn och måste vara nyare än den första.
  wait(180_000)
  const next = single(), series = [wire(a.external), wire(b.external, 5, 15)]
  const files = [one, next, file(...series)]
  for (const payload of files) send(payload)
  // Prövningen stannar direkt: bara CONTRL hinner göras.
  const resume = await interruptAt('ediel_message_events', "new.event_type='validated'")
  try { await run(1) } finally { await resume() }
  for (const payload of files) expect((await answers(payload)).filter(row => row.family === CONTRL)).toEqual([contrl])
  for (const payload of files) await expire(payload)
  await run(12)
  for (const payload of [one, next]) await expectAnswers(payload, positive(payload))
  await expectAnswers(files[2], ...series.map(positive))
}, 300000)

// NY.53, NY.58, NY.68: svaret följer samma regel som alla andra svar.
it.each(['active', 'paused', 'suspended', 'onboarding'])('bolag med status %s: svaren köas', async value => {
  const payload = single()
  send(payload)
  expect(await run(4)).toBe('[]')
  await rows('delete from ediel_outbox o using ediel_messages m where m.id=o.source_message_id and m.raw_payload=$1 returning o.id', [payload])
  await status(c.id, value)
  try { await run(2) } finally { await status(c.id, 'active') }
  await expectAnswers(payload, positive(payload))
}, 300000)

it('raderat testbolag: svaren stannar som utkast med ett ärende och köas när hindret är borta', async () => {
  const payload = single()
  send(payload)
  expect(await run(4)).toBe('[]')
  await rows('delete from ediel_outbox o using ediel_messages m where m.id=o.source_message_id and m.raw_payload=$1 returning o.id', [payload])
  await status(c.id, 'deleted_test_only')
  try { await run(2) } finally { await status(c.id, 'active') }
  expect((await answers(payload)).map(row => row.queued)).toEqual([0, 0])
  expect((await cases(payload)).filter(row => row.reason === 'e66_reply_not_queued')).toEqual([
    expect.objectContaining({ status: 'open', cause: 'send_not_allowed:tenant_deleted_test_only' })])
  await rows(`update gridex_e66_intake.reply_transport_stops set retry_at=now()-interval '1 second' returning reply_id`)
  expect(await run(2)).toBe('[]')
  await expectAnswers(payload, positive(payload))
  expect((await cases(payload)).filter(row => row.reason === 'e66_reply_not_queued')).toEqual([expect.objectContaining({ status: 'resolved' })])
}, 300000)

it('utkast från före ändringen köas aldrig, inte heller när filen körs om, men räknas', async () => {
  const [a, b] = await points(2), one = single(), several = file(wire(a.external, 4, 15), wrong(wire(b.external, 5, 15)))
  const count = async () => (await rows<{ n: number }>('select public.gridex_count_old_e66_reply_drafts_v1($1)::int n', [c.id]))[0].n
  const before = await count()
  for (const payload of [one, several]) {
    send(payload)
    await run(6)
  }
  for (const payload of [one, several]) {
    await rows('delete from ediel_outbox o using ediel_messages m where m.id=o.source_message_id and m.raw_payload=$1 returning o.id', [payload])
  }
  const [start] = await rows<{ started_at: Date }>('select started_at from gridex_e66_intake.reply_transport_start')
  await rows(`update gridex_e66_intake.reply_transport_start set started_at=clock_timestamp()+interval '1 day' returning started_at`)
  try {
    await run(2)
    for (const payload of [one, several]) expect(new Set((await answers(payload)).map(row => row.queued))).toEqual(new Set([0]))
    expect(await cases(one)).toEqual([])
    expect(await count()).toBe(before + 5)
  } finally {
    await rows('update gridex_e66_intake.reply_transport_start set started_at=$1 returning started_at', [start.started_at])
  }
}, 300000)

it('två arbetare samtidigt ger en rad per svar', async () => {
  const { queueDraftedE66Replies } = await import('@/lib/inbound-mail/queueDraftedE66Replies')
  const payload = single()
  send(payload)
  expect(await run(6)).toBe('[]')
  await rows('delete from ediel_outbox o using ediel_messages m where m.id=o.source_message_id and m.raw_payload=$1 returning o.id', [payload])
  const [{ mailbox_id: mailbox }] = await rows<{ mailbox_id: string }>(`select mailbox_id from gridex_e66_intake.work w join ediel_messages m on m.id=w.source_id where m.raw_payload=$1`, [payload])
  const work = () => queueDraftedE66Replies({ environment: 'test', mailboxIds: [mailbox], companyId: null, actorUserId: c.actor })
  expect(await Promise.all([work(), work()])).toEqual([[], []])
  await expectAnswers(payload, positive(payload))
}, 300000)

it('två bolag: varje bolags svar och ärenden stannar i bolaget', async () => {
  const other = principals[1], mine = single()
  const theirs = hourlyDayWire({ companyId: other.id, actorUserId: other.actor, pointId: account.pointId, external: newId(), customerId: account.customer,
    siteId: account.site, gridId: other.grid, sender: other.ediel, agent: gridex.ediel, receiver: NETWORK }, 2026, 11, 14, () => '3', true, false).raw
  await status(other.id, 'paused')
  await joins(other.id)
  try { send(mine); send(theirs); expect(await run(6)).toBe('[]') } finally { await status(other.id, 'active') }
  await expectAnswers(mine, positive(mine))
  await expectAnswers(theirs, functional(theirs, 'E10'))
  for (const [payload, company] of [[mine, c.id], [theirs, other.id]]) {
    expect(await rows(`select distinct o.company_id outbox,a.company_id reply from ediel_messages m join ediel_messages a on a.related_message_id=m.id
      join ediel_outbox o on o.ediel_message_id=a.id where m.raw_payload=$1`, [payload])).toEqual([{ outbox: company, reply: company }])
  }
}, 300000)

it('pausat bolag: svaren tas ur kön, bolagets egna Z03 och E73 stoppas', async () => {
  const { claimEdielOutboxItemsWithProgress } = await import('@/lib/ediel/outbox/claimOutboxItems')
  const payload = single(), [a] = await points(1)
  await ownRequest(a, '20261114', '20261115')
  await status(c.id, 'paused')
  try {
    send(payload)
    expect(await run(6)).toBe('[]')
    await expectAnswers(payload, positive(payload))
    const own: string[] = []
    for (const code of ['Z03', 'E73']) {
      const [message] = await rows<{ id: string }>(`select id from ediel_messages where company_id=$1 and direction='outbound' and message_code=$2 order by created_at desc limit 1`, [c.id, code])
      expect(message, code).toBeDefined()
      own.push(message.id)
    }
    await stack.db().transaction(async tx => {
      await tx.exec('set local session_replication_role=replica')
      // Bara filens svar och de två egna meddelandena ligger i kön.
      await tx.query(`update ediel_outbox set status='sent' where ediel_message_id not in
        (select a.id from ediel_messages a join ediel_messages m on m.id=a.related_message_id where m.raw_payload=$1)`, [payload])
      await tx.query('delete from ediel_outbox where ediel_message_id=any($1)', [own])
      for (const message of own) await tx.query(`insert into ediel_outbox(company_id,ediel_message_id,status,lock_key,message_family,message_code,environment)
        select company_id,id,'queued',id::text,message_family,message_code,environment from ediel_messages where id=$1`, [message])
    })
    // Provets E73 saknar regelprofil. Den kontrollen är en egen regel; här prövas bara bolagets status.
    await stack.db().exec('alter table ediel_outbox disable trigger user')
    const claim = async () => ((await claimEdielOutboxItemsWithProgress({ workerId: 'prov', companyId: c.id, environment: 'test', limit: 25 }))
      .items as unknown as Array<{ message_family: string }>).map(item => item.message_family)
    // APERAK står kvar tills filens CONTRL är sänd.
    expect(await claim()).toEqual(['CONTRL'])
    await rows(`update ediel_outbox set status='sent' where company_id=$1 and status='sending' returning id`, [c.id])
    expect(await claim()).toEqual(['APERAK'])
    const stopped = await rows<{ code: string; blocked_reason: string }>('select message_code code,blocked_reason from ediel_outbox where ediel_message_id=any($1) order by 1', [own])
    expect(stopped).toEqual([{ code: 'E73', blocked_reason: 'tenant_paused' }, { code: 'Z03', blocked_reason: 'tenant_paused' }])
  } finally {
    await stack.db().exec('alter table ediel_outbox enable trigger user')
    await status(c.id, 'active')
  }
}, 300000)

// Nödstoppet: filen är aldrig tyst och fortsätter själv.
it('nödstopp: CONTRL och ett ärende, inga andra svar, och filen fortsätter när stoppet tas bort', async () => {
  const [a, b] = await points(2), one = single(), several = file(wire(a.external, 6), early(wire(b.external, 5, 15)))
  vi.stubEnv('GRIDEX_EDIEL_DURABLE_E66', '0')
  try {
    send(one)
    send(several)
    expect(await run(3)).toBe('[]')
    for (const payload of [one, several]) {
      expect(await answers(payload)).toEqual([contrl])
      expect(await cases(payload)).toEqual([expect.objectContaining({ status: 'open', reason: 'e66_processing_stopped' })])
      expect(await state(payload)).toMatchObject({ phase: 'qualification', hours: 0 })
    }
  } finally { vi.stubEnv('GRIDEX_EDIEL_DURABLE_E66', '') }
  await expire(one)
  await expire(several)
  expect(await run(5)).toBe('[]')
  await expectAnswers(one, positive(one))
  await expectAnswers(several, positive(several), functional(several.slice(several.lastIndexOf('IDE+24')), 'E50'))
  for (const payload of [one, several]) expect((await cases(payload)).filter(row => row.reason === 'e66_processing_stopped'))
    .toEqual([expect.objectContaining({ status: 'resolved' })])
}, 300000)

it('nödstopp mitt i lagringen: inget mer svar förrän stoppet tas bort', async () => {
  const [a, b] = await points(2), payload = file(wire(a.external), wire(b.external, 5, 15)), release = await step(5)
  send(payload)
  await run()
  await release()
  await expire(payload)
  vi.stubEnv('GRIDEX_EDIEL_DURABLE_E66', '0')
  try {
    await run(2)
    expect((await answers(payload)).map(row => row.family)).toEqual([CONTRL])
    expect(await cases(payload)).toContainEqual(expect.objectContaining({ status: 'open', reason: 'e66_processing_stopped' }))
  } finally { vi.stubEnv('GRIDEX_EDIEL_DURABLE_E66', '') }
  await expire(payload)
  await run(4)
  expect((await answers(payload)).map(row => [row.family, row.queued])).toEqual([[APERAK, 1], [APERAK, 1], [CONTRL, 1]])
}, 300000)

it('flera serier utanför stegen hålls med ett ärende, en serie släpps', async () => {
  const { holdE66WithSeveralSeries } = await import('@/lib/inbound-mail/e66Steps')
  const [a, b] = await points(2), several = file(wire(a.external), wire(b.external, 5, 15)), one = wire(a.external, 8)
  for (const payload of [several, one]) {
    send(payload)
    await run()
    await rows('delete from gridex_e66_intake.stopped_sources returning source_id')
    const [message] = await rows<Record<string, unknown>>('select * from ediel_messages where raw_payload=$1', [payload])
    const hold = (environment: string) => holdE66WithSeveralSeries({ ...message, environment } as never, c.actor)
    expect(await hold('production')).toBe(payload === several)
    expect(await hold('test')).toBe(false)
  }
}, 300000)

it('en ensam serie på direktvägen som är godkänd men inte lagrad får ett ärende i rätt bolag', async () => {
  const { holdE66WithSeveralSeries, openE66NotStoredCase } = await import('@/lib/inbound-mail/e66Steps')
  const [a] = await points(1), payload = wire(a.external)
  send(payload)
  await run()
  const [owned] = await rows<Record<string, unknown>>('select * from ediel_messages where raw_payload=$1', [payload])
  // Stegen äger filen och sköter sina egna ärenden.
  expect(await openE66NotStoredCase(c.id, String(owned.id), c.actor)).toBe(false)
  // Samma meddelande som bara direktvägen har behandlat.
  const id = randomUUID()
  await stack.db().exec(`set session_replication_role=replica; insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload)
    select '${id}',company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload from ediel_messages where id='${owned.id}'; set session_replication_role=origin`)
  expect(await holdE66WithSeveralSeries({ ...owned, id, environment: 'production' } as never, c.actor)).toBe(false)
  for (let i = 0; i < 2; i++) expect(await openE66NotStoredCase(c.id, id, c.actor)).toBe(true)
  await expect(openE66NotStoredCase(gridex.id, id, c.actor)).rejects.toThrow('e66_hold_scope_required')
  expect(await rows(`select company_id,status,extracted_identifiers->>'reason' reason,reason text from ediel_unresolved_items where source_message_id=$1`, [id]))
    .toEqual([{ company_id: c.id, status: 'open', reason: 'e66_accepted_not_stored', text: expect.stringContaining('godkända men inte lagrade') }])
}, 300000)

it('cronrutten utan flaggor kör hela vägen', async () => {
  for (const name of ['', '_REQUEST_RETRY', '_SG11_REVIEW', '_MIXED']) vi.stubEnv('GRIDEX_EDIEL_DURABLE_E66' + name, undefined)
  vi.stubEnv('CRON_SECRET', 'prov')
  vi.stubEnv('EDIEL_AUTOMATION_ACTOR_USER_ID', c.actor)
  const { GET } = await import('@/app/api/internal/inbound-mail/cron/route')
  const { NextRequest } = await import('next/server')
  cron.on = true
  try {
    const [a, b] = await points(2), ok = wire(a.external), bad = early(wire(b.external, 5, 15)), payload = file(ok, bad)
    send(payload)
    for (let i = 0; i < 4; i++) {
      const response = await GET(new NextRequest('https://ops.example.invalid/api/internal/inbound-mail/cron?environment=test&mailbox_id=' + cron.mailbox,
        { headers: { authorization: 'Bearer prov' } }))
      expect(response.status, await response.clone().text()).toBe(200)
    }
    await expectAnswers(payload, positive(ok), functional(bad, 'E50'))
    expect(await values(a.id)).toEqual(day())
  } finally { cron.on = false }
}, 300000)

// Den gamla vägen, utan stegen: ett positivt svar får aldrig gå före lagringen.
it('gamla vägen: positivt APERAK köas aldrig utan att seriens värden är sparade', async () => {
  const seed: string[] = []
  seedUtiltsIssuerHistoryGround(<T>(sql: string) => { seed.push(sql); return undefined as T },
    value => value === '@source' ? 'new.source_message_id' : "'" + String(value).replaceAll("'", "''") + "'", '@source', c.actor)
  await stack.db().exec(`create function public.prov_utfardare() returns trigger language plpgsql security definer as $prov$ begin ${seed.join(';').replace(/;?\s*$/, ';')} return new; end $prov$;
    create trigger prov_utfardare after insert on gridex_utilts_issuer.source_admissions for each row execute function public.prov_utfardare()`)
  cron.on = true
  try {
    const [a, b, d, e] = await points(4)
    const files = [file(wire(a.external), wire(b.external, 5, 15)), file(wire(d.external), early(wire(e.external, 5, 15))),
      file(wire(d.external, 6), wire(newId(), 5, 15))]
    for (const payload of files) send(payload)
    for (let i = 0; i < 2; i++) await runInboundEdielMailEngine({ environment: 'test', force: true, actorUserId: c.actor,
      resumeDurableE66: false, allowTestEnvironmentBusinessEffects: true })
    const unproven = `select m.id,a.message_family,(select count(*)::int from metering_values v where v.source_ediel_message_id=m.id) hours
      from ediel_messages m join ediel_messages a on a.related_message_id=m.id and a.message_family='APERAK' and a.ack_outcome='positive' where m.raw_payload=$1`
    // Alla serier godkända: båda sparade och besvarade. En felaktig serie: inget positivt svar, inga värden, och ett ärende.
    expect(await rows(unproven, [files[0]])).toEqual([expect.objectContaining({ hours: 48 }), expect.objectContaining({ hours: 48 })])
    for (const payload of files.slice(1)) {
      expect(await rows(unproven, [payload])).toEqual([])
      expect(await cases(payload)).toContainEqual(expect.objectContaining({ status: 'open', reason: 'e66_several_series_held' }))
    }
  } finally {
    cron.on = false
    await stack.db().exec('drop trigger prov_utfardare on gridex_utilts_issuer.source_admissions')
  }
}, 300000)

it('koderna i ett negativt APERAK läses ur den installerade anvisningen', async () => {
  const check = async (ercCode: string, text: string) => {
    const tx = { transactionId: 'PROV', disposition: 'guide_rejected', responseType: 'negative_aperak', rejection: { scope: 'transaction', applicationErrors: [{ ercCode, fieldCode: '209', text }] } }
    return rows('select gridex_e66_intake.require_point_rejection_v1($1,$1,$2::jsonb,$3::jsonb)', [randomUUID(), JSON.stringify(tx), JSON.stringify([tx])]).then(() => 'ok', (error: Error) => error.message)
  }
  expect(await check('42', 'INCORRECT DATA - 209')).toBe('ok')
  // Ett positivt svar, och en kod som anvisningen inte har för UTILTS.
  for (const [code, text] of [['100', 'INCORRECT DATA - 209'], ['100', 'OK'], ['42', 'OK'], ['40', 'INCORRECT DATA - 209'], ['', 'INCORRECT DATA - 209']]) expect(await check(code, text)).toBe('e66_point_rejection_required')
}, 60_000)

it('DDQ från brevlådan: E31, S03 och S02 svarar på den validerade raden med ursprungligt beslutsunderlag', async () => {
  const apps = ['23-DDQ-E31-S', '23-DDQ-E31-T', '23-DDQ-S03-S', '23-DDQ-S02-S']
  for (const app of apps) {
    await rows(`insert into ediel_route_profiles(id,company_id,communication_route_id,route_name,environment,message_standard,payload_format,sender_ediel_id,receiver_ediel_id,application_reference,is_enabled,is_active,transport_security_mode,mailbox,smtp_host,smtp_port,smtp_to,receiver_email)
      select gen_random_uuid(),company_id,communication_route_id,'Synthetic DDQ',environment,message_standard,payload_format,sender_ediel_id,receiver_ediel_id,$1,is_enabled,is_active,transport_security_mode,mailbox,smtp_host,smtp_port,smtp_to,receiver_email
      from ediel_route_profiles where route_name in ('Synthetic E66','Svar från ombudet') and application_reference='23-DDQ-E66-T'`, [app])
  }
  const sources = [...apps, apps[3]].map((app, i) => {
    const tx = 'UT428' + i
    const code = app.slice(7, 10)
    const product = i === 0 ? 'L917' : i === 1 ? 'L633Q' : 'L915'
    const orig = code === 'S02'
      ? s02PlanningFixture({ company: c.id, receiver: c.ediel, transactions: [
        { reference: tx, point: account.point, quantity: 55, defect: i === 4 ? 'missing-quantity' : 'clean' },
      ] }).raw_payload!.replaceAll('91100', NETWORK).replaceAll('S02NATIVE001', 'S02NEW' + i).replace('S02-DOCUMENT-001', 'S02NEW-DOC' + i)
      : areaMessage(code, 'TE428' + i, [listedArea(code, tx, product, {
        latest: '202611010000', quantity: i === 1 ? '3' : '-3', supplier: c.ediel, balance: c.brp,
      })], { app, sender: NETWORK, receiver: c.ediel })
    return orig.replace('+' + c.ediel + ':ZZ+', '+' + gridex.ediel + ':ZZ+')
      .replace(app + (code === 'S02' ? '++1' : '++++1'), app + '++1++1')
  })
  for (const w of sources) send(w)
  expect(await run(3)).toBe('[]')
  for (const [i, w] of sources.entries()) {
    const rejected = i === 4
    const saved = await rows(`select t.source_transaction_id, t.disposition, t.persistence_status
      from ediel_messages m join ediel_ack_transaction_results t on t.source_message_id=m.id and t.company_id=m.company_id
      where m.company_id=$1 and m.raw_payload=$2`, [c.id, w])
    expect(saved).toEqual([{ source_transaction_id: ide(w), disposition: rejected ? 'guide_rejected' : 'accepted',
      persistence_status: rejected ? 'not_applicable' : 'persisted' }])
    await expectAnswers(w, rejected ? { ...guide(w), codes: ['41'] } : positive(w))
    expect(await rows('select id from metering_values where source_ediel_message_id in (select id from ediel_messages where raw_payload=$1)', [w])).toEqual([])
  }
}, 240000)
