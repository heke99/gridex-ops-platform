// r443: prodspärrar
// Triggrar, unika index och läsare: produktionens egna objekt mot mains skrivvägar.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ALIGNMENT, bootConstraintDatabase, RECAPTURED, seedCustomerSite } from './helpers/r443ProductionForm'

const LIMIT = 30_000
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = id(1), customer = id(2), request = id(10), source = id(11), site = id(13), point = id(14), underlay = id(15)
let production: PGlite, aligned: PGlite

/** Skrivningen som bryter spärren: exakt felkod före, godtagen efter. */
async function blockedOnlyBefore(code: string, prepare: string, write: string) {
  for (const db of [production, aligned]) {
    await db.exec('truncate public.ediel_messages, public.outbound_requests, public.partner_exports, public.billing_underlays, public.customer_contracts, public.ediel_ack_sla_events, public.ediel_message_events cascade')
    if (prepare) await db.exec(prepare)
    if (db === production) await expect(db.exec(write)).rejects.toMatchObject({ code })
    else await db.exec(write)
  }
}
const message = (columns: Record<string, string | null>) => {
  const row: Record<string, string | null> = { company_id: company, environment: 'test', message_standard: 'edifact', sender_ediel_id: '54321', receiver_ediel_id: '12345', status: 'received', ...columns }
  return `insert into public.ediel_messages(${Object.keys(row).join(',')}) values (${Object.values(row).map((value) => (value === null ? 'null' : `'${value}'`)).join(',')});`
}

/** Utskicket och de mottagna meddelanden som en kvittens pekar på. */
const answered = `insert into public.outbound_requests(id, company_id, customer_id, site_id, metering_point_id, request_type, source_type, source_id, status, channel_type, payload)
  values ('${request}', '${company}', '${customer}', '${site}', '${point}', 'customer_masterdata', 'manual', '${source}', 'prepared', 'ediel_partner', '${JSON.stringify({ customer: { id: customer, full_name: 'Test Kund', email: 'kund@example.invalid', personal_number: '190001010000' }, site: { id: site, facility_id: '735999000000000001' }, metering_point: { id: point } })}');
  ${[source, id(120), id(121)].map((related, n) => message({ id: related, direction: 'inbound', message_family: 'PRODAT', message_code: 'Z04', interchange_reference: `K${n}`, transaction_reference: `K${n}`, external_reference: `K${n}` })).join('\n')}`

describe('produktionens egna triggrar, index och läsare', () => {
  beforeAll(async () => {
    production = await bootConstraintDatabase('production')
    aligned = await bootConstraintDatabase('production')
    await aligned.exec(ALIGNMENT)
    for (const target of [production, aligned]) await target.exec(seedCustomerSite({ company, customer, places: [[site, point]] }))
  }, LIMIT * 2)
  afterAll(async () => { await production?.close(); await aligned?.close() })

  it('utskick som skapas i SQL bär referenser i payload; kundkopian granskas som förut när den finns', async () => {
    const insert = (payload: string, status = 'prepared') => `insert into public.outbound_requests(id, company_id, customer_id, site_id, metering_point_id, request_type, source_type, source_id, status, channel_type, payload)
      values ('${request}', '${company}', '${customer}', '${site}', '${point}', 'customer_masterdata', 'manual', '${source}', '${status}', 'ediel_partner', '${payload}');`
    await blockedOnlyBefore('P0001', '', insert(`{"requestedChangeEventId":"${source}","intentId":"${source}"}`))
    await aligned.exec('truncate public.outbound_requests cascade')
    await expect(aligned.exec(insert('{"customer":{"id":"x"}}'))).rejects.toThrow(/missing customer\.full_name/)
    await expect(aligned.exec(insert(`{"intentId":"${source}"}`, 'acknowledged'))).rejects.toThrow(/before sent_at is set/)
    await expect(aligned.exec(insert('{}').replace(`'${customer}'`, 'null'))).rejects.toThrow(/missing customer_id/)
    // Utan kundkopia gäller fortfarande objektet och mottagaradressen för manuell e-post.
    await expect(aligned.exec(insert('{}').replace(`'${point}'`, 'null').replace("'customer_masterdata'", "'meter_values'"))).rejects.toThrow(/missing metering_point_id/)
    const email = (routeId: string) => insert('{}').replace("'ediel_partner'", `'email_manual'`).replace('channel_type, payload)', 'channel_type, payload, communication_route_id)').replace(/\);$/, `, ${routeId});`)
    await aligned.exec(`insert into public.communication_routes(id, company_id, route_name, route_scope, route_type, target_email, target_system) values
      ('${id(60)}', '${company}', 'Utan adress', 'customer_masterdata', 'email_manual', ' ', 'partner_system'), ('${id(61)}', '${company}', 'Med adress', 'customer_masterdata', 'email_manual', 'nat@example.test', 'partner_system')`)
    await expect(aligned.exec(email('null'))).rejects.toThrow(/Email route requires target_email/)
    await expect(aligned.exec(email(`'${id(60)}'`))).rejects.toThrow(/Email route requires target_email/)
    await aligned.exec(email(`'${id(61)}'`))
  }, LIMIT)

  it('exportkön kan köa och hålla en rad; en export utan underlag stoppas', async () => {
    const insert = `insert into public.partner_exports(company_id, customer_id, site_id, metering_point_id, billing_underlay_id, export_kind, target_system, status, payload, queued_at, adapter_key, payload_version)
      values ('${company}', '${customer}', '${site}', '${point}', '${underlay}', 'billing_underlay', 'capway', 'queued', '{"exportRunId":"r","underlay":{},"contract":{}}', now(), 'gridex_billing_partner_v1', 'partner_export_v4c');`
    await blockedOnlyBefore('P0001', '', insert)
    await aligned.exec(`update public.partner_exports set status = 'restricted_review', failure_reason = 'customer_processing_restricted'`)
    await expect(aligned.exec(insert.replace(`'${underlay}'`, 'null'))).rejects.toThrow(/missing customer_id or billing_underlay_id/)
  }, LIMIT)

  it('ett interchange kan bära flera UNH, och samma referenser kan komma i ett nytt interchange', async () => {
    const z04 = (interchange: string, transaction: string) => message({ direction: 'inbound', message_family: 'PRODAT', message_code: 'Z04', interchange_reference: interchange, transaction_reference: transaction, external_reference: 'BGM' })
    await blockedOnlyBefore('23505', z04('I1', 'T1'), z04('I1', 'T2'))
    await blockedOnlyBefore('23505', z04('I1', 'T1'), z04('I2', 'T1'))
    await expect(aligned.exec(z04('I2', 'T1'))).rejects.toMatchObject({ code: '23505' })
  }, LIMIT)

  it('varje mottaget svar på samma begäran får sin egen kvittens, och en kvittens kan köas om', async () => {
    const ack = (columns: Record<string, string | null>) => message({ direction: 'outbound', status: 'sent', outbound_request_id: request, message_version: 'v', ...columns })
    const own = (n: number, extra: Record<string, string | null> = {}) => ack({ id: id(n), message_family: 'CONTRL', message_code: 'CONTRL', related_message_id: id(n + 100), transaction_reference: `C${n}`, ack_outcome: 'positive', ...extra })
    await blockedOnlyBefore('23505', `${answered} ${own(20)}`, own(21))
    await blockedOnlyBefore('23505', `${answered} ${own(20).replace(`'${request}'`, 'null')}`, own(22, { related_message_id: id(120), requeue_of_message_id: id(20), outbound_request_id: null }))
    // Fortfarande en kvittens per källa och utfall.
    await expect(aligned.exec(own(23, { related_message_id: id(120) }))).rejects.toMatchObject({ code: '23505' })
    const object = (n: number) => ack({ id: id(n), outbound_request_id: null, message_family: 'APERAK', message_code: 'APERAK', related_message_id: source, transaction_reference: `A${n}`, ack_outcome: 'negative', parsed_payload: '{"ackScope":"object"}' })
    await blockedOnlyBefore('23505', `${answered} ${object(30)}`, object(31))
  }, LIMIT)

  it('ett nytt original för samma begäran stoppas fortfarande', async () => {
    const original = (n: number) => message({ id: id(n), direction: 'outbound', status: 'sent', message_family: 'PRODAT', message_code: 'Z03', outbound_request_id: request })
    await aligned.exec(`truncate public.ediel_messages, public.outbound_requests cascade; ${answered}`)
    await aligned.exec(original(40))
    await expect(aligned.exec(original(41))).rejects.toMatchObject({ code: '23505' })
  }, LIMIT)

  it('en anläggning kan ha ett uttags- och ett inmatningsavtal men inte två av samma slag', async () => {
    const signed = (direction: string) => `insert into public.customer_contracts(company_id, customer_id, site_id, contract_name, contract_type, energy_direction, status, signed_at)
      values ('${company}', '${customer}', '${site}', 'Avtal', 'variable', '${direction}', 'signed', now());`
    await blockedOnlyBefore('23505', signed('consumption'), signed('production'))
    await expect(aligned.exec(signed('production'))).rejects.toMatchObject({ code: '23505' })
  }, LIMIT)

  it('ett avvisat eller aldrig avsänt utskick får ett nytt försök; ett möjligen levererat får det inte', async () => {
    const attempt = (columns: Record<string, string>) => {
      const row: Record<string, string> = { company_id: company, customer_id: customer, request_type: 'supplier_switch', source_type: 'supplier_switch_request', source_id: source, status: 'queued',
        payload: '{"customer":{"id":"k","full_name":"Test Kund","phone":"0","personal_number":"1"},"site":{"id":"s"},"metering_point":{"id":"m"}}', ...columns }
      return `insert into public.outbound_requests(${Object.keys(row).join(',')}) values (${Object.values(row).map((value) => `'${value}'`).join(',')});`
    }
    const stopped = { status: 'failed', blocking_reasons: '[{"code":"route_missing"}]' }
    await blockedOnlyBefore('23505', attempt(stopped), attempt({}))
    await blockedOnlyBefore('23505', attempt({ status: 'failed', sent_at: '2026-12-01', response_payload: '{"inboundAckOutcome":"negative"}' }), attempt({}))
    await aligned.exec(`update public.outbound_requests set status = 'application_rejected' where status = 'queued'`)
    await aligned.exec(attempt({}))
    await aligned.exec(`update public.outbound_requests set status = 'syntax_accepted' where status = 'queued'`)
    await expect(aligned.exec(attempt({}))).rejects.toMatchObject({ code: '23505' })
    // 'failed' satt på ett utskick som skickats, köats, förberetts eller saknar angivet hinder.
    for (const uncertain of [{ sent_at: '2026-12-01' }, { attempts_count: '1' }, { prepared_at: '2026-12-01' }, { response_payload: '{"edielMessageId":"m"}' }, { blocking_reasons: '[]' }] as Record<string, string>[]) {
      await aligned.exec(`truncate public.outbound_requests cascade; ${attempt({ ...stopped, ...uncertain })}`)
      await expect(aligned.exec(attempt({})), JSON.stringify(uncertain)).rejects.toMatchObject({ code: '23505' })
    }
    // Ett uttryckligt avbrott släpper alltid platsen.
    await aligned.exec(`update public.outbound_requests set status = 'cancelled'; ${attempt({})}`)
  }, LIMIT)

  it('kvittensvyn och Z01-bevakningen känner igen accepted och rejected', async () => {
    const z01 = (n: number, contrl: string, aperak: string, outcome: string) => message({ id: id(n), direction: 'outbound', status: 'sent', message_family: 'PRODAT', message_code: 'Z01',
      requires_contrl: 'true', requires_aperak: 'true', contrl_status: contrl, aperak_status: aperak, ack_outcome: outcome, message_sent_at: '2026-12-01T08:00:00Z', contrl_due_at: '2026-12-01T08:30:00Z' })
    const rows = [z01(50, 'accepted', 'accepted', 'positive'), z01(51, 'accepted', 'rejected', 'negative'), z01(52, 'rejected', 'pending', 'negative'), z01(53, 'failed', 'pending', 'negative'), z01(54, 'pending', 'pending', '')].join('\n').replace("''", 'null')
    const main = await bootConstraintDatabase('main')
    const states = async (db: PGlite) => (await db.query<{ s: string }>('select canonical_ack_state s from public.ediel_message_ack_state_v order by id')).rows.map((row) => row.s)
    const overdue = async (db: PGlite) => {
      await db.query('select public.gridex_escalate_overdue_z01_responses()')
      return (await db.query<{ m: string }>('select ediel_message_id m from public.ediel_ack_sla_events order by 1')).rows.map((row) => row.m)
    }
    await main.exec(rows)
    const open = async () => (await main.query<{ m: string }>(`select distinct ediel_message_id m from public.ediel_ack_sla_events where status = 'open' order by 1`)).rows.map((row) => row.m)
    if (!RECAPTURED) {
      expect(await states(main)).toEqual(['in_progress', 'in_progress', 'awaiting_aperak', 'contrl_failed', 'awaiting_contrl'])
      expect(await overdue(main)).toEqual([id(50), id(51), id(52), id(53), id(54)])
    }
    await main.exec(ALIGNMENT)
    expect(await states(main)).toEqual(['aperak_received_positive', 'aperak_received_negative', 'contrl_failed', 'contrl_failed', 'awaiting_contrl'])
    // Mottagna svar, även avvisningar, stänger bevakningen; bara den uteblivna kvittensen är kvar.
    await overdue(main)
    expect(await open()).toEqual([id(54)])
    await main.exec('truncate public.ediel_ack_sla_events, public.ediel_message_events cascade')
    expect(await overdue(main)).toEqual([id(54)])
    await main.close()
  }, LIMIT)

  it('ett svar på originalet, även en avvisning, stoppar omsändning som förlorad överföring', async () => {
    // Skyddet självt körs oförändrat; graflås, trådtolkning och transportjournal är enkla ersättare.
    const db = await bootConstraintDatabase('main')
    await db.exec(`
      create schema gridex_ediel_transport;
      create table gridex_ediel_transport.attempts(id uuid, message_id uuid, company_id uuid, environment text, classification text, entered_at timestamptz, observed_at timestamptz, binding jsonb);
      create table gridex_received_sources.prodat_recovery_operations(id uuid);
      create function gridex_received_sources.prelock_recovery_candidate_v1(uuid, uuid, uuid) returns void language sql as 'select';
      create function gridex_received_sources.prodat_recovery_wire_v1(text) returns jsonb language sql as $f$ select '{"family":"PRODAT"}'::jsonb $f$;`)
    await db.exec(ALIGNMENT)
    await db.exec(`${message({ id: id(70), direction: 'outbound', status: 'failed', message_family: 'PRODAT', message_code: 'Z03', raw_payload: 'original', immutable_rendered_at: '2026-12-01' })}
      update public.ediel_messages set immutable_payload_hash = encode(sha256(convert_to(raw_payload, 'UTF8')), 'hex');
      insert into gridex_ediel_transport.attempts select '${id(71)}', id, company_id, environment, 'explicit_negative', now(), now(), jsonb_build_object('originalHash', immutable_payload_hash) from public.ediel_messages;`)
    const assess = async (column: string, status: string) => {
      await db.exec(`update public.ediel_messages set contrl_status = 'pending', aperak_status = 'pending'; update public.ediel_messages set ${column} = '${status}'`)
      return (await db.query<{ r: { status: string } }>(`select gridex_received_sources.assess_recovery_source_v1('${company}', '${id(70)}', '${id(72)}', '${id(73)}', null, '${id(71)}', null) r`)).rows[0].r.status
    }
    expect(await assess('contrl_status', 'pending')).toBe('qualified')
    for (const column of ['contrl_status', 'aperak_status']) for (const status of ['received', 'accepted', 'rejected', 'failed']) {
      expect(await assess(column, status), `${column}=${status}`).toBe('held')
    }
    // Samma villkor i den funktion som förbrukar sändningsrätten.
    const consume = (await db.query<{ s: string }>(`select prosrc s from pg_proc where proname = 'ediel_consume_prodat_retry_authorization_v1'`)).rows[0].s
    expect(consume).toContain(`(m.contrl_status IN ('received','accepted','rejected','failed')) IS TRUE OR (m.aperak_status IN ('received','accepted','rejected','failed')) IS TRUE`)
    await db.close()
  }, LIMIT)

  it('en funktion med känd md5 men fel antal förekomster stoppar migreringen', async () => {
    const db = await bootConstraintDatabase('main')
    const patch = /CREATE FUNCTION pg_temp\.r443_patch_function[\s\S]*?END \$f\$;/.exec(ALIGNMENT)![0]
    await db.exec(`${patch} create function public.offer() returns text language plpgsql as 'begin return ''a a''; end';`)
    const call = (count: number) => db.query(`select pg_temp.r443_patch_function('public.offer()', (select md5(prosrc) from pg_proc where proname = 'offer'), 'a a', 'b b', ${count})`)
    await expect(call(2)).rejects.toThrow(/unexpected_function: public\.offer\(\) har inte 2 förekomster/)
    await call(1)
    expect((await db.query<{ v: string }>('select public.offer() v')).rows[0].v).toBe('b b')
    await db.close()
  }, LIMIT)
})
