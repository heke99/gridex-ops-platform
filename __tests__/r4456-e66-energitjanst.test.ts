// r4456: 25.12
// Mätvärden (E66) till ett energitjänsteföretag genom de riktiga stegen. Det enda påhittade är
// registrens rader, mätavläsningarna, energidelningens klocka och avsändarens dokumenthistorik.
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
vi.setConfig({ testTimeout: 180_000 })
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
  await applyForwardMigration(stack.db(), '20270120659201_sharing_metering_values')
  await applyForwardMigration(stack.db(), '20270120663101_e66_large_files')
  await applyForwardMigration(stack.db(), '20270120672001_e66_service_company_series')
  await applyForwardMigration(stack.db(), '20270120672101_e66_older_file_after_decisions')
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
import { releaseDecidedE66 } from '@/lib/ediel/services/releaseDecidedE66'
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
const c = principals[3]
const PRODUCT = '8716867000030'
const customer = randomUUID(), site = randomUUID()
const quietly = async (sql: string, params: unknown[] = []) => {
  await stack.db().exec('set session_replication_role=replica')
  try { return await rows(sql, params) } finally { await stack.db().exec('set session_replication_role=origin') }
}
beforeAll(async () => {
  vi.setSystemTime(new Date('2026-12-10T10:00:00+01:00'))
  const statements: string[] = []
  registerUtiltsIssuer(<T>(sql: string) => { statements.push(sql); return undefined as T },
    (value) => "'" + String(value).replaceAll("'", "''") + "'", NETWORK, c.actor)
  for (const sql of statements) await stack.db().exec(sql)
  await stack.db().exec(`set session_replication_role=replica;
    update tenant_actor_roles set role_code='energy_service_company' where company_id='${c.id}';
    update ediel_actor_settings set actor_role='energy_service_company' where company_id='${c.id}';
    update tenant_counterparty_relations set mandate_roles='{energy_service_company}' where company_id='${c.id}';
    update ediel_mailboxes set is_active=true,imap_host='imap.example.invalid',username='test',metadata='{"scope":"platform_shared"}';
    insert into ediel_route_profiles(id,company_id,communication_route_id,route_name,environment,message_standard,payload_format,sender_ediel_id,receiver_ediel_id,application_reference,is_enabled,is_active,transport_security_mode,mailbox,smtp_host,smtp_port,smtp_to,receiver_email)
      select gen_random_uuid(),company_id,communication_route_id,'Synthetic E66',environment,message_standard,payload_format,sender_ediel_id,receiver_ediel_id,'23-DGI-E66-T',is_enabled,is_active,transport_security_mode,mailbox,smtp_host,smtp_port,smtp_to,receiver_email
      from ediel_route_profiles where id='${c.profile}';
    insert into communication_routes(id,company_id,route_name,route_scope,environment_type,target_email,is_active,target_system)
      select '00000000-0000-4000-8000-0000000009a1','${gridex.id}','Svar från ombudet','ediel_ack',environment_type,target_email,true,target_system from communication_routes where id='${c.route}';
    insert into ediel_route_profiles(id,company_id,communication_route_id,route_name,environment,message_standard,payload_format,sender_ediel_id,receiver_ediel_id,application_reference,is_enabled,is_active,transport_security_mode,mailbox,smtp_host,smtp_port,smtp_to,receiver_email)
      select gen_random_uuid(),'${gridex.id}','00000000-0000-4000-8000-0000000009a1','Svar från ombudet',environment,message_standard,payload_format,'${gridex.ediel}',receiver_ediel_id,'23-DGI-E66-T',true,true,transport_security_mode,mailbox,smtp_host,smtp_port,smtp_to,receiver_email from ediel_route_profiles where id='${c.profile}';
    insert into admin_users(user_id,role,is_active) values ('${c.actor}','super_admin',true);
    insert into customers(id,company_id,customer_type,status,customer_number,full_name) values('${customer}','${c.id}','private','active','K-DELNING','Testkund');
    insert into customer_sites(id,company_id,customer_id,grid_owner_id,status) values('${site}','${c.id}','${customer}','${c.grid}','active');
    set session_replication_role=origin;
    create or replace function public.gridex_ediel_smode_now_v1() returns timestamptz language sql stable as $$ select '2027-05-20T10:00:00Z'::timestamptz $$`)
  // Dokumentens krav på partens aktivering prövas i r4456-sharing-metering-values-sql.test.ts.
  await quietly(`insert into ediel_energy_sharing_s_activations(company_id,environment,dgi_ediel_id,dgi_role_verification_ref,legal_authority_decision_ref,process_authority_decision_ref,capability_owner_register_ref,individual_test_result_ref,role,purpose,quarter_metering_ref,tested_families,tested_messages,edition,tested_association_code,effective_from,recorded_by)
    values($1,'test',$2,'x','x','x','x','x','DGI','energy_sharing','x',array['PRODAT','APERAK'],array['Z13','Z14','Z15','Z18'],'P27','E2SE7A','2027-04-01',$3)`, [c.id, c.ediel, c.actor])
}, 300000)
beforeEach(async () => {
  // Ett prov som stannar får inte ta kön från nästa.
  await rows(`update gridex_e66_intake.work set lease_actor=null,lease_token=null,lease_until=null,ready_at='2030-01-01'
    where phase<>'complete' and ready_at<>'infinity' returning source_id`)
  await stack.db().exec('analyze')
  vi.setSystemTime(new Date(Date.now() + 180_000))
})

let number = 0
const register = async () => {
  const prefix = '735999888' + (50000000 + ++number)
  const sum = Array.from(prefix).reduce((a, v, i) => a + Number(v) * (i % 2 === 0 ? 3 : 1), 0)
  const external = prefix + ((10 - (sum % 10)) % 10), id = randomUUID()
  await quietly(`insert into metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,ediel_metering_point_id,meter_point_id,grid_owner_id,grid_owner_ediel_id,grid_area_code)
    values($1,$2,$3,$4,$4,$5,$5,$5,$6,$7,'TES')`, [id, c.id, customer, site, external, c.grid, NETWORK])
  return { external, id }
}
type Point = Awaited<ReturnType<typeof register>>
const minute = (iso: string) => new Date(Date.parse(iso) + 3_600_000).toISOString().replace(/\D/g, '').slice(0, 12)
/** Begäran om energidelning hos nätägaren och, när den är godkänd, tillståndet för anläggningen. */
const sharing = async (point: Point, status: 'sent' | 'approved', start = '2026-11-01T23:00:00Z') => {
  const request = randomUUID()
  await quietly(`insert into ediel_energy_sharing_s_requests(id,company_id,environment,case_id,activation_id,reference,principal,counterpart,customer_id,agreement,requested_start,frequency,product,direction,measurement_method,fields,queue_key,status,prepared_at,prepared_by,request_points,
      reserved_at,outbox_message_id,outbox_item_id,handed_off_at,sent_at,decided_at)
    values($1,$2,'test',$3,$1,$4,$5,$6,$7,'avtal',$8,'D',$9,'E17','Z04','{}','smode-z13s-'||encode(sha256(convert_to($4,'UTF8')),'hex'),$10,'2027-04-02Z',$11,array[$12],
      '2027-04-02Z',$1,$1,'2027-04-02Z','2027-04-02Z',case when $10<>'sent' then '2027-04-03Z'::timestamptz end)`,
  [request, c.id, randomUUID(), request.slice(0, 20), c.ediel, NETWORK, customer, minute(start), PRODUCT, status, c.actor, point.external])
  if (status === 'approved') await permission(request, point, start)
  return request
}
const permission = (request: string, point: Point, start = '2026-11-01T23:00:00Z') => quietly(`insert into ediel_energy_sharing_s_relations(id,company_id,environment,request_id,permission_ref,metering_point_id,grid_area,relation_start,start_at,decision_time,approved_at)
  values($1,$2,'test',$3,$4,$5,'TES',$6,$7,'202704031000','2027-04-03Z')`, [randomUUID(), c.id, request, 'P-' + request.slice(0, 20), point.external, minute(start), start])
const decide = async (request: string, point: Point, status: 'approved' | 'denied') => {
  await quietly("update ediel_energy_sharing_s_requests set status=$2,decided_at='2027-05-20Z' where id=$1", [request, status])
  if (status === 'approved') await permission(request, point)
}
const wire = (point: Point, kwh: number | string = 1) => hourlyDayWire({
  companyId: c.id, actorUserId: c.actor, pointId: point.id, external: point.external, customerId: customer,
  siteId: site, gridId: c.grid, sender: c.ediel, agent: gridex.ediel, receiver: NETWORK,
}, 2026, 11, 14, () => String(kwh), true, true).raw.replaceAll('23-DDQ-', '23-DGI-').replace('NAD+DDQ', 'NAD+DGI').replaceAll('STS+7++E88::260', 'STS+7++E23::260')
/** Samma fil med reaktiv energi. Energidelningen gäller bara aktiv energi. */
const otherProduct = (raw: string) => raw.replaceAll(PRODUCT, '8716867000047').replaceAll('KWH', 'K3')
const file = (...wires: string[]) => recountEdifactUnt(wires[0].replace('UNT+',
  wires.slice(1).map(w => w.slice(w.indexOf('IDE+24+'), w.indexOf('UNT+'))).join('') + 'UNT+'))
const send = (payload: string) => inbox.sources.push({ uid: ++serial, source: Buffer.from([
  'From: sender@example.invalid', 'To: configured@example.invalid', 'Message-ID: <' + randomUUID() + '@example.invalid>',
  'Content-Type: text/plain; charset=utf-8', '', payload].join('\r\n')) })
const run = async (times = 1) => {
  const errors: unknown[] = []
  for (let i = 0; i < times; i++) errors.push(...(await runInboundEdielMailEngine({ environment: 'test', force: true, actorUserId: c.actor,
    resumeDurableE66: true, allowTestEnvironmentBusinessEffects: true })).debug.autoProcessErrors)
  return JSON.stringify(errors)
}
// Hur många timmar som hinner lagras i en omgång beror på datorn. Provet kör tills filerna är klara.
const settle = async (...payloads: string[]) => {
  for (let i = 0; i < 12; i++) {
    expect(await run()).toBe('[]')
    const phases = await Promise.all(payloads.map(async payload => (await work(payload)).phase))
    if (phases.every(phase => ['complete', 'points_complete', 'registration_rejected'].includes(phase))) break
  }
  expect(await run()).toBe('[]')
}
const work = async (payload: string) => (await rows<{ phase: string; waits: boolean }>(`select w.phase,w.ready_at='infinity' waits
  from gridex_e66_intake.work w join ediel_messages m on m.id=w.source_id where m.raw_payload=$1`, [payload]))[0]
const ide = (w: string) => /IDE\+24\+([^']+)'/.exec(w)![1]
type Answer = { ide: string | null; family: string; codes: string[]; queued: number }
const answers = (payload: string) => rows<Answer>(`select
    coalesce(w.wire#>>'{refs,TN,0}',w.wire#>>'{refs,ACW,0}') ide,a.message_family family,
    array(select case t->>'tag' when 'ERC' then t#>>'{elements,1,0}' else t#>>'{elements,3,0}' end
      from jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(a.raw_payload)) t
      where t->>'tag'='ERC' or (t->>'tag'='STS' and t#>>'{elements,1,0}'='E01')) codes,
    (select count(*)::int from ediel_outbox o where o.ediel_message_id=a.id) queued
  from ediel_messages m join ediel_messages a on a.related_message_id=m.id and a.direction='outbound'
  cross join lateral (select gridex_ack_authority.wire_v1(a.raw_payload) wire) w where m.raw_payload=$1`, [payload])
const contrl: Answer = { ide: null, family: 'CONTRL', codes: [], queued: 1 }
const positive = (w: string): Answer => ({ ide: ide(w), family: 'APERAK', codes: ['100'], queued: 1 })
const refused = (w: string, code: string): Answer => ({ ide: ide(w), family: 'UTILTS_ERR', codes: [code], queued: 1 })
const sorted = (list: Answer[]) => list.map(row => JSON.stringify(row)).sort()
const expectAnswers = async (payload: string, ...expected: Answer[]) => expect(sorted(await answers(payload))).toEqual(sorted([contrl, ...expected]))
const cases = (payload: string) => rows<{ status: string; cause: string; text: string }>(`select i.status,i.extracted_identifiers->>'cause' cause,i.reason text
  from ediel_unresolved_items i join ediel_messages m on m.id=i.source_message_id where m.raw_payload=$1 and i.company_id=$2 order by i.created_at`, [payload, c.id])
const quarters = async (point: Point) => (await rows<{ n: number }>(`select count(*)::int n from metering_values
  where company_id=$1 and metering_point_id=$2 and is_current`, [c.id, point.id]))[0].n
const release = () => releaseDecidedE66({ environment: 'test', companyId: null, actorUserId: c.actor })

it('en serie med tillstånd lagras och besvaras', async () => {
  const point = await register()
  await sharing(point, 'approved')
  const payload = wire(point)
  send(payload)
  await settle(payload)
  expect(await work(payload)).toEqual({ phase: 'complete', waits: false })
  await expectAnswers(payload, positive(payload))
  expect(await quarters(point)).toBe(96)
  expect((await rows(`select 1 from metering_values where company_id=$1 and metering_point_id=$2
    and (billing_status='billable' or billing_gate_status='eligible')`, [c.id, point.id])).length).toBe(0)
  expect(await cases(payload)).toEqual([])

  // Samma värden i en nyare fil: inga dubbla timmar, och filen besvaras.
  vi.setSystemTime(new Date(Date.now() + 180_000))
  const again = wire(point, '1.000')
  send(again)
  await settle(again)
  expect(await work(again)).toEqual({ phase: 'complete', waits: false })
  await expectAnswers(again, positive(again))
  expect(await quarters(point)).toBe(96)
  expect(await cases(again)).toEqual([])
}, 180000)

it.each([
  ['saknat uppdrag', 'E10', 'UTILTS_DGI_OBJECT_NOT_ASSIGNED', 'Bolaget har inget uppdrag för anläggningen.'],
  ['produkt utanför uppdraget', 'E29', 'UTILTS_DGI_PRODUCT_NOT_ASSIGNED', 'Produkten ingår inte i bolagets uppdrag för anläggningen.'],
  ['period utanför uppdraget', 'E50', 'UTILTS_DGI_PERIOD_NOT_ASSIGNED', 'Perioden ligger utanför bolagets uppdrag för anläggningen.'],
])('%s ger UTILTS-ERR %s en gång och rätt orsak i händelsen', async (_name, code, reason, message) => {
  const point = await register()
  if (code === 'E29') await sharing(point, 'approved')
  if (code === 'E50') await sharing(point, 'approved', '2026-11-20T23:00:00Z')
  const payload = code === 'E29' ? otherProduct(wire(point)) : wire(point)
  send(payload)
  expect(await run(3)).toBe('[]')
  expect(await work(payload)).toEqual({ phase: 'registration_rejected', waits: false })
  await expectAnswers(payload, refused(payload, code))
  expect(await rows(`select e.payload->>'reason' reason, e.message
    from ediel_message_events e join ediel_messages m on (m.company_id,m.id)=(e.company_id,e.ediel_message_id)
    where m.company_id=$1 and m.raw_payload=$2 and e.event_type='validated' and e.event_status='warning'
      and e.payload ? 'responseMessageId'`, [c.id, payload])).toEqual([{ reason, message: message + ' Mätvärdena är avvisade.' }])
  expect(await quarters(point)).toBe(0)
  expect(await cases(payload)).toEqual([])
})

it('en serie utan uppdrag håller inte resten av filen', async () => {
  const [own, other, wrong, late, last] = [await register(), await register(), await register(), await register(), await register()]
  await sharing(own, 'approved'); await sharing(last, 'approved'); await sharing(late, 'approved', '2026-11-20T23:00:00Z')
  await sharing(wrong, 'approved')
  const wires = [own, other, wrong, late, last].map(point => point === wrong ? otherProduct(wire(point)) : wire(point)), payload = file(...wires)
  send(payload)
  await settle(payload)
  expect(await work(payload)).toEqual({ phase: 'points_complete', waits: false })
  await expectAnswers(payload, positive(wires[0]), refused(wires[1], 'E10'), refused(wires[2], 'E29'), refused(wires[3], 'E50'), positive(wires[4]))
  expect(await Promise.all([own, other, wrong, late, last].map(quarters))).toEqual([96, 0, 0, 0, 96])
  expect(await cases(payload)).toEqual([])
}, 180000)

it.each(['approved', 'denied'] as const)('energidelning som väntar hålls med ärende och följer beslutet: %s', async decision => {
  const point = await register(), known = await register(), request = await sharing(point, 'sent')
  await sharing(known, 'approved')
  const single = wire(point)
  vi.setSystemTime(new Date(Date.now() + 180_000))
  const [first, second] = [wire(known, 2), wire(point, 2)], several = file(first, second)
  send(single); send(several)
  expect(await run(3)).toBe('[]')
  for (const payload of [single, several]) {
    expect(await work(payload)).toEqual({ phase: 'qualification', waits: true })
    await expectAnswers(payload)
    expect(await cases(payload)).toEqual([{ status: 'open', cause: 'e66_waits_for_energy_sharing', text: expect.stringContaining('väntar på nätägarens svar om energidelningen') }])
  }
  // Inget beslut: inget nytt försök, inte ens långt senare.
  expect(await release()).toBe(0)
  vi.setSystemTime(new Date(Date.now() + 3 * 3600_000))
  expect(await run(2)).toBe('[]')
  expect(await work(single)).toEqual({ phase: 'qualification', waits: true })

  await decide(request, point, decision)
  expect(await release()).toBe(2)
  expect(await release()).toBe(0)
  await settle(single, several)
  const answer = (w: string) => decision === 'approved' ? positive(w) : refused(w, 'E10')
  await expectAnswers(single, answer(single))
  await expectAnswers(several, positive(first), answer(second))
  expect(await quarters(known)).toBe(96)
  expect(await quarters(point)).toBe(decision === 'approved' ? 96 : 0)
  for (const payload of [single, several]) expect((await cases(payload)).map(row => row.status)).toEqual(['resolved'])
}, 180000)

// Bara nätägarens mottagningsbevis för det skickade E73-meddelandet är ersatt i databasen.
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
/** Vår skickade begäran (E73) om dygnet i filen. */
const ownRequest = async (point: Point) => {
  const message = randomUUID(), request = randomUUID(), reference = 'E73' + message.replaceAll('-', '').slice(0, 16)
  const raw = ["UNA:+.? '", `UNB+UNOC:3+${gridex.ediel}:ZZ+${NETWORK}:ZZ+261210:0900+${message.slice(0, 8)}++23-DGI-E66-T+++1+1'`,
    "UNH+1+UTILTS:D:02B:UN:E5SE5A'", `BGM+E73::260+${reference}+9+AB'`, "DTM+137:202612100900:203'", "DTM+735:?+0100:406'",
    "MKS+23+E02::260'", `NAD+MS+${c.ediel}:SVK:260'`, `NAD+MR+${NETWORK}:SVK:260'`, "NAD+DGI'", `IDE+24+${reference}'`,
    `LOC+172+${point.external}::9'`, "LOC+239+TES:SVK:260'", `LIN+++${PRODUCT}:::9'`, "DTM+324:202611140000202611150000:719'",
    "DTM+597:202612100900:203'", "STS+7++E73::260'", "FTX+AAO+++Request missing E66'", "FTX+ZZZ+++Consumption'", "RFF+E66'",
    "UNT+19+1'", `UNZ+1+${message.slice(0, 8)}'`].join('')
  await quietly(`insert into grid_owner_data_requests(id,company_id,customer_id,site_id,metering_point_id,grid_owner_id,request_scope,status,external_reference)
    values ($1,$2,$3,$4,$5,$6,'meter_values','sent',$7)`, [request, c.id, customer, site, point.id, c.grid, reference])
  await quietly(`insert into ediel_messages(id,company_id,customer_id,site_id,metering_point_id,grid_owner_id,grid_owner_data_request_id,environment,
      direction,message_standard,message_family,message_code,status,raw_payload,immutable_payload_hash,immutable_rendered_at,message_sent_at,
      application_reference,sender_ediel_id,receiver_ediel_id,transaction_reference,external_reference)
    values ($1,$2,$3,$4,$5,$6,$7,'test','outbound','edifact','UTILTS','E73','sent',$8,encode(sha256(convert_to($8,'UTF8')),'hex'),'2026-12-10T09:00+01','2026-12-10T09:00+01',
      '23-DGI-E66-T',$9,$10,$11,$11)`, [message, c.id, customer, site, point.id, c.grid, request, raw, gridex.ediel, NETWORK, reference])
  await quietly('insert into prov_e73 values ($1)', [message])
  return { id: request, reference }
}
const reply = (reference: string, raw: string) => recountEdifactUnt(raw.replace('NAD+MS+', `RFF+ACW:${reference}'NAD+MS+`))
const requestStatus = async (id: string) => (await rows<{ status: string }>('select status from grid_owner_data_requests where id=$1', [id]))[0].status
const items = (payload: string) => rows(`select i.status,i.extracted_identifiers->>'reason' reason,i.extracted_identifiers->>'dataRequestId' request
  from ediel_unresolved_items i join ediel_messages m on m.id=i.source_message_id where m.raw_payload=$1 order by i.created_at`, [payload])
const mail = async (payload: string) => (await rows(`select j.status job,i.processing_status mail from ediel_messages m
  join inbound_email_messages i on i.id=m.inbound_email_message_id join inbound_processing_jobs j on j.inbound_email_message_id=i.id where m.raw_payload=$1`, [payload]))[0]
const close = async (payload: string) => {
  const [{ source }] = await rows<{ source: string }>('select id source from ediel_messages where raw_payload=$1', [payload])
  await stack.db().exec('set role service_role')
  try {
    return (await rows<{ answer: string }>("select gridex_decide_stuck_e66_v1($1,$2,null,$3,'close','Hanteras för hand') answer", [c.id, source, c.actor]))[0].answer
  } finally { await stack.db().exec('reset role') }
}

it.each(['E10', 'E50'] as const)('SIM-33: en nekad ensam serie (%s) som svarar på egen begäran ger ett ärende och begäran står kvar', async code => {
  const point = await register(), request = await ownRequest(point)
  if (code === 'E50') await sharing(point, 'approved', '2026-11-20T23:00:00Z')
  const payload = reply(request.reference, wire(point))
  send(payload)
  expect(await run(3)).toBe('[]')
  expect(await work(payload)).toEqual({ phase: 'registration_rejected', waits: false })
  await expectAnswers(payload, refused(payload, code))
  const one = [{ status: 'open', reason: 'e66_request_series_rejected', request: request.id }]
  expect(await items(payload)).toEqual(one)
  expect(await mail(payload)).toEqual({ job: 'done', mail: 'processed' })
  expect(await requestStatus(request.id)).toBe('sent')
  // Filen är redan besvarad och går inte att avsluta en gång till. Ärendet om begäran står kvar.
  expect(await close(payload)).toBe('not_found')
  expect(await items(payload)).toEqual(one)
})

it('SIM-33: handläggaren avslutar ett svar på egen begäran som väntar: inget svar skickas och begäran står kvar', async () => {
  const point = await register(), request = await ownRequest(point)
  await sharing(point, 'sent')
  const payload = reply(request.reference, wire(point))
  send(payload)
  expect(await run(3)).toBe('[]')
  expect(await work(payload)).toEqual({ phase: 'qualification', waits: true })
  expect(await close(payload)).toBe('ok')
  expect(await run(2)).toBe('[]')
  expect(await work(payload)).toMatchObject({ phase: 'closed' })
  await expectAnswers(payload)
  expect(await items(payload)).toEqual([{ status: 'resolved', reason: 'e66_delivery_failed', request: request.id }])
  expect(await mail(payload)).toEqual({ job: 'done', mail: 'processed' })
  expect(await requestStatus(request.id)).toBe('sent')
})
