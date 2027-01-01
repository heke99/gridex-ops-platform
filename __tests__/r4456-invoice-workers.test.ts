// r4456: 24.6, 21.1, 19.0, 15.4, NY.29, NY.54
import { applyForwardMigration } from './helpers/forwardMigration'
import { randomUUID } from 'node:crypto'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'
import { hourlyDayWire } from './helpers/agentMeterDay'
import { NETWORK, gridex } from './helpers/supplyReceptionStack'
import { productionForm } from './helpers/r443ProductionForm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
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
const lookupFailure = vi.hoisted(() => ({ point: '', hits: 0 }))
vi.mock('@/lib/ediel/matching', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ediel/matching')>()
  return {
    ...actual,
    matchMeteringPointIdByIdentifier: async (args: Parameters<typeof actual.matchMeteringPointIdByIdentifier>[0]) => {
      if (args.requireUnique && args.identifiers.includes(lookupFailure.point)) {
        lookupFailure.hits++
        throw new Error('test_registry_read_failed')
      }
      return actual.matchMeteringPointIdByIdentifier(args)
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
  const testOwners = async () => (await stack.db().query<{ body: string }>(
    `select prosrc as body from pg_proc where oid in (
      'gridex_e66_intake.require_supported_mixed_source_v1(uuid,text,uuid,uuid,uuid)'::regprocedure,
      'public.gridex_step_mixed_e66_worker_v1(uuid,text,uuid,uuid,text,uuid,text,uuid,uuid,jsonb)'::regprocedure
    ) order by oid`,
  )).rows
  const previous = await testOwners()
  expect(previous).toHaveLength(2)
  for (const owner of previous) expect(owner.body).toContain("p_environment IS DISTINCT FROM 'test'")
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
  await applyForwardMigration(stack.db(), '20270120680260_ediel_e66_readiness_batches')
  await applyForwardMigration(stack.db(), '20270120680261_ediel_e66_point_gate_batches')
  await applyForwardMigration(stack.db(), '20270120680262_ediel_e66_reply_between_turns')
  // Provets klocka går före den riktiga: starttiden läggs före provets första fil.
  await stack.db().exec(`insert into gridex_e66_intake.reply_transport_start(started_at) values ('2026-01-01') on conflict (only_row) do update set started_at=excluded.started_at`)
  expect(await testOwners()).toEqual(previous)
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
import { runMonthlyBillingAutomationForCompany } from '@/lib/billing/monthlyAutomation'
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
// GRIDEX_E66_LARGE_WIRE=1 vitest run r4456-invoice-workers.test.ts
const largeWire = process.env.GRIDEX_E66_LARGE_WIRE === '1'
it.each(largeWire ? [principals[2]] : principals.slice(0, 3))(
  'hela kedjan för $key',
  async (c) => {
    vi.setSystemTime(new Date('2026-12-10T10:00:00+01:00'))
    const account = await chain.switchIn(c)
    const period = await chain.activate(account)
    await chain.moveOut(account, period)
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
    const next = randomUUID(),
      site = randomUUID(),
      identity = '199001011235'
    if (c.n === 2) {
      const db = stack.db()
      // Only the incoming customer's registration is a fixture. The outgoing period
      // is closed by Z05 and its readings do not arrive until after the handover.
      await db.transaction(async (tx) => {
        await tx.exec('set local session_replication_role=replica')
        await tx.query(
          "insert into customers(id,company_id,customer_type,full_name,personal_number) values($1,$2,'private','Syntetisk Kund',$3)",
          [next, c.id, identity],
        )
        await tx.query('insert into customer_sites(id,company_id,customer_id,grid_owner_id) values($1,$2,$3,$4)', [
          site,
          c.id,
          next,
          c.grid,
        ])
        // This local company has already opted in to period attribution.
        await tx.query("insert into metering_period_attribution_settings(company_id,mode) values($1,'aktiv')", [c.id])
        await tx.exec('set local session_replication_role=origin; set local role service_role')
        const result = await tx.query(
          "select gridex_transfer_metering_point_customer_v1($1,$2,$3,$4,'2026-11-16') transfer",
          [c.id, account.pointId, next, site],
        )
        expect(result.rows).toMatchObject([
          { transfer: { transferred: true, previousCustomerId: account.customer, customerId: next } },
        ])
      })
      const successor = agentChain(stack, { start: '2026-11-16', end: '2026-12-01' })
      const registration = await successor.switchIn(c, 'regular', {
        transferred: true,
        pointId: account.pointId,
        customer: next,
        site,
        identity,
      })
      const incoming = await successor.activate(registration)
      expect(
        (
          await db.query('select customer_id from customer_supply_periods where company_id=$1 and id=$2', [
            c.id,
            incoming,
          ])
        ).rows,
      ).toEqual([{ customer_id: next }])
    }
    const make = (day: number, kwh = c.n, external = account.point, next?: number) =>
      hourlyDayWire(
        {
          companyId: c.id,
          actorUserId: c.actor,
          pointId: account.pointId,
          external,
          customerId: account.customer,
          siteId: account.site,
          gridId: c.grid,
          sender: c.ediel,
          agent: gridex.ediel,
          receiver: NETWORK,
        },
        2026,
        11,
        day,
        () => String(kwh),
        true,
        largeWire,
        next,
      ).raw
    const inject = async (payload: string, interrupt: boolean | 'after_metering' = false) => {
      const source = Buffer.from(
        [
          'From: sender@example.invalid',
          'To: configured@example.invalid',
          'Message-ID: <' + randomUUID() + '@example.invalid>',
          'Content-Type: text/plain; charset=utf-8',
          '',
          payload,
        ].join('\r\n'),
      )
      inbox.sources.push({ uid: ++serial, source })
      for (let i = 0; i < 6; i++) {
        const run = await runInboundEdielMailEngine({
          environment: 'test',
          force: true,
          actorUserId: c.actor,
          resumeDurableE66: true,
          allowTestEnvironmentBusinessEffects: true,
        })
        if (interrupt === 'after_metering' && i === 0) {
          expect(JSON.stringify(run.debug.autoProcessErrors)).toContain('interrupted_test_completion')
          expect(await rows(
            `select j.next_ordinal, d.normalized_at is null as pending,
                    (select count(*)::int from gridex_e66_metering_stage.mixed_effects e where e.source_id=w.source_id) hours,
                    (select count(*)::int from ediel_messages a where a.related_message_id=w.source_id and a.message_family='APERAK') replies
             from gridex_e66_intake.work w join gridex_e66_intake.point_deliveries d using(source_id)
             join gridex_e66_metering_stage.mixed_jobs j using(source_id)
             where w.company_id=$1 and d.completed_at is null`, [c.id],
          )).toEqual([{ next_ordinal: 8, pending: true, hours: 8, replies: 0 }])
          await stack.db().exec(`drop trigger interrupt_point_step on gridex_e66_metering_stage.mixed_effects;
          update gridex_e66_intake.work set lease_until=now()-interval '1 second', ready_at=now()-interval '1 second'
          where company_id='${c.id}' and phase='qualification'`)
        } else if (interrupt === 'after_metering' && i === 1) {
          expect(run.debug.autoProcessErrors).toHaveLength(1)
          expect(await rows(
            `select gridex_e66_intake.request_upgrade_state_v1(w.source_id) as resume,
                    (select count(*)::int from gridex_e66_metering_stage.mixed_effects e where e.source_id=w.source_id) hours,
                    (select count(*)::int from ediel_messages a where a.related_message_id=w.source_id and a.message_family='APERAK') replies
             from gridex_e66_intake.work w join gridex_e66_intake.point_deliveries d using(source_id)
             where w.company_id=$1 and d.completed_at is null`, [c.id],
          )).toEqual([{ resume: 'qualify_normally', hours: 24, replies: 0 }])
          await stack.db().exec(`drop trigger interrupt_point_reply on ediel_messages;
          update gridex_e66_intake.work set lease_until=now()-interval '1 second', ready_at=now()-interval '1 second'
          where company_id='${c.id}' and phase='qualification'`)
        } else if (interrupt && i === 0) {
          expect(JSON.stringify(run.debug.autoProcessErrors)).toContain('interrupted_test_completion')
          await stack.db().exec(`drop trigger interrupt_finish on gridex_e66_intake.registration_rejections;
          update gridex_e66_intake.work set lease_until=now()-interval '1 second', ready_at=now()-interval '1 second'
          where company_id='${c.id}' and phase='qualification'`)
          expect(
            await rows(
              `select gridex_e66_intake.request_upgrade_state_v1(source_id) as resume
          from gridex_e66_intake.registration_rejections where company_id=$1 and completed_at is null`,
              [c.id],
            ),
          ).toEqual([{ resume: 'qualify_normally' }])
        } else {
          expect(run.debug.autoProcessErrors).toEqual([])
        }
      }
    }
    if (largeWire) {
      // The final, known IDE begins after 8192 segments. Each preceding
      // series is well-formed but belongs to an unregistered point.
      const wires = Array.from({ length: 21 }, (_, index) => {
        const prefix = '735999888' + (20000000 + index)
        const sum = Array.from(prefix).reduce((a, v, i) => a + Number(v) * (i % 2 === 0 ? 3 : 1), 0)
        return make(14, c.n, prefix + ((10 - (sum % 10)) % 10))
      })
      const known = make(14)
      const body = [...wires.slice(1), known].map(wire => wire.slice(wire.indexOf('IDE+24+'), wire.indexOf('UNT+'))).join('')
      const payload = recountEdifactUnt(wires[0].replace('UNT+', body + 'UNT+'))
      expect(payload.slice(0, payload.lastIndexOf('IDE+24+')).split("'").length - 1).toBeGreaterThan(8192)
      console.info('25.2', payload.length, payload.split("'").length - 1)
      await inject(payload)
      expect(await rows(
        `select w.phase,
           (select count(*)::int from normalized_metering_values v where v.source_message_id=w.source_id
             and v.metering_point_id=$3) as quarters,
           (select count(*)::int from ediel_messages a where a.related_message_id=w.source_id
             and a.message_family='APERAK' and a.ack_outcome='positive') as accepted,
           (select count(*)::int from ediel_messages a where a.related_message_id=w.source_id
             and a.message_family='UTILTS_ERR') as rejected
         from gridex_e66_intake.work w join ediel_messages m on m.id=w.source_id
         where w.company_id=$1 and m.raw_payload=$2`,
        [c.id, payload, account.pointId],
      )).toEqual([{ phase: 'points_complete', quarters: 96, accepted: 1, rejected: 21 }])
      return
    }
    const totals = () =>
      rows(
        `select customer_id,count(*)::int hours,sum(quantity_kwh)::int kwh from normalized_metering_values
      where company_id=$1 and revision_status='current' group by customer_id`,
        [c.id],
      )
    if (c.n === 3) {
      const foreign = await chain.switchIn(principals[3], 'unplanned')
      const pending = await chain.switchIn(c, 'unplanned')
      // A real Z03 with the same external number. Only the other company has
      // registered the external number on a metering point so far.
      await stack.db().exec(`set session_replication_role=replica;
      update metering_points set metering_point_id='735999888000000079',meter_point_id='735999888000000079',ediel_metering_point_id='735999888000000079'
      where company_id='${c.id}' and id='${pending.pointId}'; set session_replication_role=origin`)
      expect(await rows('select company_id from metering_points where metering_point_id=$1', [pending.point])).toEqual([
        { company_id: foreign.c.id },
      ])
      const cases = () =>
        rows(
          `select i.extracted_identifiers, i.suggested_matches, i.candidate_company_ids, i.status from ediel_unresolved_items i
      where i.company_id=$1 and i.extracted_identifiers->>'externalMeteringPointId'=$2`,
          [c.id, pending.point],
        )
      await stack.db().exec(`create function pg_temp.block_completion() returns trigger language plpgsql as $$
      begin raise exception 'interrupted_test_completion'; end $$;
      create trigger interrupt_finish before update of completed_at on gridex_e66_intake.registration_rejections
      for each row execute function pg_temp.block_completion()`)
      const unknown = make(14, 1, pending.point)
      await inject(unknown, true)
      expect(
        await rows(
          `select w.phase, r.rejection_reason, r.completed_at is not null done, a.ack_outcome,
      a.status, a.raw_payload like '%+E10::260%' as e10, a.immutable_payload_hash=r.response_sha256 sealed
      from gridex_e66_intake.work w join gridex_e66_intake.registration_rejections r using(source_id,company_id)
      join ediel_messages a on a.related_message_id=w.source_id and a.company_id=w.company_id
      where w.company_id=$1 and a.message_family='UTILTS_ERR'`,
          [c.id],
        ),
      ).toEqual([
        {
          phase: 'registration_rejected',
          rejection_reason: 'UTILTS_E66_UNKNOWN_METERING_POINT',
          done: true,
          ack_outcome: 'negative',
          status: 'draft',
          e10: true,
          sealed: true,
        },
      ])
      expect(await totals()).toEqual([])
      const expectedCase = [
        {
          extracted_identifiers: {
            reason: 'UTILTS_E66_UNKNOWN_METERING_POINT',
            externalMeteringPointId: pending.point,
            switchRequestId: pending.switchId,
          },
          suggested_matches: [],
          candidate_company_ids: [],
          status: 'open',
        },
      ]
      expect(await cases()).toEqual(expectedCase)
      const route = (await rows(
        `select m.message_family,m.application_reference,m.status,o.status as queued, m.raw_payload,
      m.route_profile_id=o.route_profile_id and m.company_id=o.company_id and m.environment=o.environment same_route
      from ediel_messages m left join ediel_outbox o on o.ediel_message_id=m.id
      where m.company_id=$1 and m.related_message_id in (select source_id from gridex_e66_intake.registration_rejections)
      order by m.message_family`,
        [c.id],
      )) as { raw_payload: string }[]
      expect(route).toMatchObject(
        ['CONTRL', 'UTILTS_ERR'].map((message_family) => ({
          message_family,
          application_reference: '23-DDQ-E66-T',
          status: 'draft',
          queued: 'queued',
          same_route: true,
        })),
      )
      expect(route).toHaveLength(2)
      const err = route[1].raw_payload
      for (const part of [
        `NAD+MS+${c.ediel}:`,
        `NAD+MR+${NETWORK}:`,
        `LOC+172+${pending.point}::9`,
        'STS+E01::260+41+E10::260',
        'RFF+TN:' + unknown.match(/IDE\+24\+([^']+)/)?.[1],
        'RFF+E66:' + unknown.match(/BGM\+[^+]+\+([^+]+)/)?.[1],
      ])
        expect(err).toContain(part)
      // A new physical transaction for the missing point, alongside a
      // complete day owned by the active supply. Neither reuses the first IDE.
      const known = make(14)
      const missing = make(14, 2, pending.point)
      const mixed = recountEdifactUnt(
        known.replace('UNT+', missing.slice(missing.indexOf('IDE+24+'), missing.indexOf('UNT+')) + 'UNT+'),
      )
      const received = [{ customer_id: account.customer, hours: 24, kwh: c.n * 24 }]
      await stack.db().exec(`create trigger interrupt_point_step before insert on gridex_e66_metering_stage.mixed_effects
        for each row when (new.ordinal=8) execute function pg_temp.block_completion();
        create trigger interrupt_point_reply before insert on ediel_messages
        for each row when (new.direction='outbound' and new.message_family='APERAK')
        execute function pg_temp.block_completion()`)
      await inject(mixed, 'after_metering')
      await inject(mixed)
      expect(await cases()).toEqual(expectedCase)
      expect(await totals()).toEqual(received)
      const answers = await rows<{ raw_payload: string }>(
        `select a.message_family,a.raw_payload,w.phase
         from gridex_e66_intake.work w join ediel_messages m on m.id=w.source_id
         join ediel_messages a on a.related_message_id=w.source_id and a.company_id=w.company_id
         where w.company_id=$1 and m.raw_payload=$2 order by a.message_family`,
        [c.id, mixed],
      )
      expect(answers).toMatchObject(['APERAK', 'CONTRL', 'UTILTS_ERR'].map(message_family => ({
        message_family, phase: 'points_complete',
      })))
      expect(answers[0].raw_payload).toContain('RFF+ACW:' + known.match(/IDE\+24\+([^']+)/)?.[1])
      expect(answers[2].raw_payload).toContain('RFF+TN:' + missing.match(/IDE\+24\+([^']+)/)?.[1])
      expect(answers[2].raw_payload).toContain('LOC+172+' + pending.point + '::9')
      expect(answers[2].raw_payload).toContain('STS+E01::260+41+E10::260')

      // A read error must be retained for review, never converted into E10.
      const unreadable = '735999888000000055'
      lookupFailure.point = unreadable
      try {
        await inject(make(13, 1, unreadable))
      } finally {
        lookupFailure.point = ''
      }
      expect(lookupFailure.hits).toBeGreaterThan(0)
      // The own and the pending row refer to the same external ID through
      // different columns. No unique match is possible.
      const ambiguous = '735999888000000062'
      await stack.db().exec(`set session_replication_role=replica;
      update metering_points set meter_point_id='${ambiguous}' where company_id='${c.id}' and id='${pending.pointId}';
      update metering_points set metering_point_id='${ambiguous}' where company_id='${c.id}' and id='${account.pointId}';
      set session_replication_role=origin`)
      await inject(make(12, 1, ambiguous))
      await stack.db().exec(`set session_replication_role=replica;
      update metering_points set metering_point_id='${account.point}' where company_id='${c.id}' and id='${account.pointId}';
      set session_replication_role=origin`)
      expect(
        await rows(
          `select extracted_identifiers->>'externalMeteringPointId' as point from ediel_unresolved_items
      where company_id=$1 and status='open' and extracted_identifiers->>'reason'='metering_point_not_matched_within_tenant'
      order by 1`,
          [c.id],
        ),
      ).toEqual([{ point: unreadable }, { point: ambiguous }])
      expect(
        await rows(`select count(*)::int as n from ediel_messages where company_id=$1 and message_family='UTILTS_ERR'`, [
          c.id,
        ]),
      ).toEqual([{ n: 2 }])
      expect(
        await rows(
          `select count(*)::int as n from gridex_e66_intake.work where company_id=$1 and phase='qualification'
      and lease_token is null and ready_at>now()`,
          [c.id],
        ),
      ).toEqual([{ n: 2 }])
      expect(await totals()).toEqual(received)
    }
    const last = make(15, c.n, account.point, c.n === 2 ? c.n + 10 : undefined)
    await inject(last)
    if (c.n !== 3) await inject(make(14))
    if (c.n === 1) await inject(last)
    const expected = [{ customer_id: account.customer, hours: 48, kwh: c.n * 48 }]
    if (c.n === 2) expected.push({ customer_id: next, hours: 24, kwh: (c.n + 10) * 24 })
    expect(await totals()).toHaveLength(expected.length)
    expect(await totals()).toEqual(expect.arrayContaining(expected))
    expect(
      await rows(
        `select a.message_family, a.ack_outcome, count(*)::int n
    from gridex_e66_intake.work w join ediel_messages a on a.related_message_id=w.source_id and a.company_id=w.company_id
    where w.company_id=$1 and w.phase='complete' group by 1,2 order by 1`,
        [c.id],
      ),
    ).toEqual([{ message_family: 'APERAK', ack_outcome: 'positive', n: c.n === 3 ? 1 : 2 },
      // 25.12: varje fil får också sin CONTRL.
      { message_family: 'CONTRL', ack_outcome: 'positive', n: c.n === 3 ? 1 : 2 }])
    if (c.n === 1)
      expect(
        await rows(
          `select a.ack_outcome, a.raw_payload like '%UCI+%+4''%' as rejected, i.match_status, s.company_id
    from ediel_messages a join ediel_messages s on s.id=a.related_message_id
    left join inbound_email_messages i on i.id=s.inbound_email_message_id
    where a.direction='outbound' and a.message_family='CONTRL' and s.raw_payload=$1 order by a.ack_outcome`,
          [last],
        ),
      // Teknisk Ediel-anvisning s. 13 och 25: samma referens en gång till avvisas, och den första filens svar står kvar.
      ).toEqual([{ ack_outcome: 'negative', rejected: true, match_status: 'interchange_file_rejected', company_id: null },
        { ack_outcome: 'positive', rejected: false, match_status: expect.any(String), company_id: c.id }])
    const monthly = () =>
      runMonthlyBillingAutomationForCompany({ companyId: c.id, actorUserId: c.actor, billingMonth: '2026-11' })
    const result = await monthly()
    expect(result).toMatchObject({ prepared: 1, blocked: c.n === 2 ? 1 : 0, failed: 0 })
    const invoices = () =>
      rows('select id,status,customer_id,total_kwh from customer_invoices where company_id=$1', [c.id])
    const drafts = await invoices()
    expect(
      await rows('select customer_id,total_kwh::int kwh from billing_underlays where company_id=$1 and customer_id=$2', [
        c.id,
        account.customer,
      ]),
    ).toEqual([{ customer_id: account.customer, kwh: c.n * 48 }])
    expect(drafts).toMatchObject([{ status: 'draft', customer_id: account.customer }])
    expect(Number(drafts[0].total_kwh)).toBe(48 * c.n)
    if (c.n === 1) {
      await stack.db().exec(`set session_replication_role=replica;
      update customer_invoices set status='issued',issued_at=now() where id='${drafts[0].id}';
      set session_replication_role=origin`)
      vi.setSystemTime(new Date('2026-12-10T11:00:00+01:00'))
      await inject(make(14, c.n + 2))
      const corrected = await monthly()
      expect(corrected).toMatchObject({ status: 'completed_with_blockers', prepared: 0, failed: 0, blocked: 1 })
      expect(JSON.stringify(corrected.underlayResult)).toContain('billing_source_finalized_underlay_requires_correction')
      expect(await totals()).toEqual([{ customer_id: account.customer, hours: 48, kwh: 96 }])
      expect(await invoices()).toEqual([{ ...drafts[0], status: 'issued' }])
    }
    if (c.n === 3 && process.env.GRIDEX_E66_SIZE_POINTS) {
      // GRIDEX_E66_SIZE_POINTS=13: 22,680 bytes, 12 known hourly series and
      // one unknown. At 9ae1b220e the 60 s claim expired during APERAK
      // creation (60.848 s locally). The threshold depends on the machine,
      // so verify receipts on replay instead of asserting an elapsed time.
      const points = Number(process.env.GRIDEX_E66_SIZE_POINTS)
      expect(Number.isSafeInteger(points) && points >= 2 && points <= 100).toBe(true)
      const wires: string[] = []
      for (let index = 0; index < points; index++) {
        const prefix = '735999888' + (20000000 + index)
        const sum = Array.from(prefix).reduce((a, v, i) => a + Number(v) * (i % 2 === 0 ? 3 : 1), 0)
        const external = prefix + ((10 - (sum % 10)) % 10)
        if (index < points - 1) {
          await rows(
            `insert into metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,
                ediel_metering_point_id,meter_point_id,grid_owner_id,grid_owner_ediel_id,grid_area_code)
              select gen_random_uuid(),company_id,customer_id,site_id,customer_site_id,$1,$1,$1,
                grid_owner_id,grid_owner_ediel_id,grid_area_code from metering_points where id=$2 and company_id=$3`,
            [external, account.pointId, c.id],
          )
        }
        wires.push(make(14, c.n, external))
      }
      const body = wires.slice(1).map(wire => wire.slice(wire.indexOf('IDE+24+'), wire.indexOf('UNT+'))).join('')
      const payload = recountEdifactUnt(wires[0].replace('UNT+', body + 'UNT+'))
      // PGlite reads Date.now(). Keep the synthetic business date but let
      // the database lease run at actual wall speed for the size sweep.
      const base = Date.now()
      const started = performance.now()
      const clock = vi.spyOn(Date, 'now').mockImplementation(() => base + Math.floor(performance.now() - started))
      try {
        await inject(payload)
      } finally {
        clock.mockRestore()
        console.info({ points, bytes: Buffer.byteLength(payload), elapsedMs: Math.round(performance.now() - started) })
      }
      await inject(payload)
      expect(await rows(
        `select w.phase,
           (select count(*)::int from normalized_metering_values v where v.source_message_id=w.source_id) hours,
           (select count(distinct v.metering_point_id)::int from normalized_metering_values v
              where v.source_message_id=w.source_id) meters,
           (select count(*)::int from gridex_e66_metering_stage.mixed_chunk_receipts r where r.source_id=w.source_id) chunks,
           (select count(*)::int from ediel_messages a where a.related_message_id=w.source_id and a.message_family='APERAK') accepted,
           (select count(*)::int from ediel_messages a where a.related_message_id=w.source_id and a.message_family='UTILTS_ERR') rejected
         from gridex_e66_intake.work w join ediel_messages m on m.id=w.source_id
         where w.company_id=$1 and m.raw_payload=$2`,
        [c.id, payload],
      )).toEqual([{
        phase: 'points_complete', hours: 24 * (points - 1), meters: points - 1, chunks: 3 * (points - 1),
        accepted: points - 1, rejected: 1,
      }])
    }
  },
  largeWire ? 900000 : 360000,
)
