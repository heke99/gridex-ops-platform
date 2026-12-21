// r443: prodspärrar
// Triggrar, unika index och läsare: produktionens egna objekt mot mains skrivvägar.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ALIGNMENT, bootConstraintDatabase } from './helpers/r443ProductionForm'

const LIMIT = 30_000
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = id(1), customer = id(2), request = id(10), source = id(11), site = id(13), point = id(14), underlay = id(15)
let production: PGlite, aligned: PGlite

/** Skrivningen som bryter spärren: exakt felkod före, godtagen efter. */
async function blockedOnlyBefore(code: string, prepare: string, write: string) {
  for (const db of [production, aligned]) {
    await db.exec('truncate public.ediel_messages, public.outbound_requests, public.partner_exports, public.billing_underlays, public.customer_contracts, public.ediel_ack_sla_events, public.ediel_message_events')
    if (prepare) await db.exec(prepare)
    if (db === production) await expect(db.exec(write)).rejects.toMatchObject({ code })
    else await db.exec(write)
  }
}
const message = (columns: Record<string, string | null>) => {
  const row: Record<string, string | null> = { company_id: company, environment: 'test', message_standard: 'edifact', sender_ediel_id: '54321', receiver_ediel_id: '12345', status: 'received', ...columns }
  return `insert into public.ediel_messages(${Object.keys(row).join(',')}) values (${Object.values(row).map((value) => (value === null ? 'null' : `'${value}'`)).join(',')});`
}

describe('produktionens egna triggrar, index och läsare', () => {
  beforeAll(async () => {
    production = await bootConstraintDatabase('production')
    aligned = await bootConstraintDatabase('production')
    await aligned.exec(ALIGNMENT)
  }, LIMIT * 2)
  afterAll(async () => { await production?.close(); await aligned?.close() })

  it('utskick som skapas i SQL bär referenser i payload; kundkopian granskas som förut när den finns', async () => {
    const insert = (payload: string, status = 'prepared') => `insert into public.outbound_requests(id, company_id, customer_id, site_id, metering_point_id, request_type, source_type, source_id, status, channel_type, payload)
      values ('${request}', '${company}', '${customer}', '${site}', '${point}', 'customer_masterdata', 'manual', '${source}', '${status}', 'ediel_partner', '${payload}');`
    await blockedOnlyBefore('P0001', '', insert(`{"requestedChangeEventId":"${source}","intentId":"${source}"}`))
    await aligned.exec('truncate public.outbound_requests')
    await expect(aligned.exec(insert('{"customer":{"id":"x"}}'))).rejects.toThrow(/missing customer\.full_name/)
    await expect(aligned.exec(insert(`{"intentId":"${source}"}`, 'acknowledged'))).rejects.toThrow(/before sent_at is set/)
    await expect(aligned.exec(insert('{}').replace(`'${customer}'`, 'null'))).rejects.toThrow()
  }, LIMIT)

  it('exportkön kan köa och hålla en rad; en export utan underlag stoppas', async () => {
    const insert = `insert into public.partner_exports(company_id, customer_id, site_id, metering_point_id, billing_underlay_id, export_kind, target_system, status, payload, queued_at)
      values ('${company}', '${customer}', '${site}', '${point}', '${underlay}', 'billing_underlay', 'capway', 'queued', '{"exportRunId":"r","underlay":{},"contract":{}}', now());`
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
    await blockedOnlyBefore('23505', own(20), own(21))
    await blockedOnlyBefore('23505', own(20).replace(`'${request}'`, 'null'), own(22, { related_message_id: id(120), requeue_of_message_id: id(20), outbound_request_id: null }))
    // Fortfarande en kvittens per källa och utfall.
    await expect(aligned.exec(own(23, { related_message_id: id(120) }))).rejects.toMatchObject({ code: '23505' })
    const object = (n: number) => ack({ id: id(n), outbound_request_id: null, message_family: 'APERAK', message_code: 'APERAK', related_message_id: source, transaction_reference: `A${n}`, ack_outcome: 'negative', parsed_payload: '{"ackScope":"object"}' })
    await blockedOnlyBefore('23505', object(30), object(31))
  }, LIMIT)

  it('ett nytt original för samma begäran stoppas fortfarande', async () => {
    const original = (n: number) => message({ id: id(n), direction: 'outbound', status: 'sent', message_family: 'PRODAT', message_code: 'Z03', outbound_request_id: request })
    await aligned.exec('truncate public.ediel_messages')
    await aligned.exec(original(40))
    await expect(aligned.exec(original(41))).rejects.toMatchObject({ code: '23505' })
  }, LIMIT)

  it('fakturaunderlag delas per period och riktning men aldrig dubbelt för samma del', async () => {
    const part = (start: string, end: string, direction = 'consumption') => `insert into public.billing_underlays(company_id, customer_id, metering_point_id, underlay_year, underlay_month, billing_period_start, billing_period_end, energy_direction, status)
      values ('${company}', '${customer}', '${point}', 2026, 11, '${start}', '${end}', '${direction}', 'pending');`
    await blockedOnlyBefore('23505', part('2026-11-01', '2026-11-15'), part('2026-11-15', '2026-12-01'))
    await blockedOnlyBefore('23505', part('2026-11-01', '2026-12-01'), part('2026-11-01', '2026-12-01', 'production'))
    await expect(aligned.exec(part('2026-11-01', '2026-12-01'))).rejects.toMatchObject({ code: '23505' })
    const whole = `insert into public.billing_underlays(company_id, customer_id, metering_point_id, underlay_year, underlay_month, status) values ('${company}', '${customer}', '${point}', 2026, 10, 'received');`
    await aligned.exec(whole)
    await expect(aligned.exec(whole)).rejects.toMatchObject({ code: '23505' })
  }, LIMIT)

  it('en anläggning kan ha ett uttags- och ett inmatningsavtal men inte två av samma slag', async () => {
    const signed = (direction: string) => `insert into public.customer_contracts(company_id, customer_id, site_id, contract_name, contract_type, energy_direction, status, signed_at)
      values ('${company}', '${customer}', '${site}', 'Avtal', 'variable', '${direction}', 'signed', now());`
    await blockedOnlyBefore('23505', signed('consumption'), signed('production'))
    await expect(aligned.exec(signed('production'))).rejects.toMatchObject({ code: '23505' })
  }, LIMIT)

  it('ett misslyckat eller avvisat utskick får ett nytt försök; ett pågående får ingen dubblett', async () => {
    const attempt = (status: string) => `insert into public.outbound_requests(company_id, customer_id, request_type, source_type, source_id, status, payload)
      values ('${company}', '${customer}', 'supplier_switch', 'supplier_switch_request', '${source}', '${status}', '{"customer":{"id":"k","full_name":"Test Kund","phone":"0","personal_number":"1"},"site":{"id":"s"},"metering_point":{"id":"m"}}');`
    await blockedOnlyBefore('23505', attempt('failed'), attempt('queued'))
    await aligned.exec(`update public.outbound_requests set status = 'application_rejected' where status = 'queued'`)
    await aligned.exec(attempt('queued'))
    await aligned.exec(`update public.outbound_requests set status = 'syntax_accepted' where status = 'queued'`)
    await expect(aligned.exec(attempt('queued'))).rejects.toMatchObject({ code: '23505' })
  }, LIMIT)

  it('kvittensvyn och Z01-bevakningen känner igen accepted och rejected', async () => {
    const z01 = (n: number, contrl: string, aperak: string, outcome: string) => message({ id: id(n), direction: 'outbound', status: 'sent', message_family: 'PRODAT', message_code: 'Z01',
      requires_contrl: 'true', requires_aperak: 'true', contrl_status: contrl, aperak_status: aperak, ack_outcome: outcome, message_sent_at: '2026-12-01T08:00:00Z', contrl_due_at: '2026-12-01T08:30:00Z' })
    const rows = [z01(50, 'accepted', 'accepted', 'positive'), z01(51, 'accepted', 'rejected', 'negative'), z01(52, 'rejected', 'pending', 'negative')].join('\n')
    const main = await bootConstraintDatabase('main')
    const states = async (db: PGlite) => (await db.query<{ s: string }>('select canonical_ack_state s from public.ediel_message_ack_state_v order by id')).rows.map((row) => row.s)
    const overdue = async (db: PGlite) => {
      await db.query('select public.gridex_escalate_overdue_z01_responses()')
      return (await db.query<{ m: string }>('select ediel_message_id m from public.ediel_ack_sla_events order by 1')).rows.map((row) => row.m)
    }
    await main.exec(rows)
    expect(await states(main)).toEqual(['in_progress', 'in_progress', 'awaiting_aperak'])
    expect(await overdue(main)).toEqual([id(50), id(51), id(52)])
    await main.exec(`truncate public.ediel_ack_sla_events, public.ediel_message_events; ${ALIGNMENT}`)
    expect(await states(main)).toEqual(['aperak_received_positive', 'aperak_received_negative', 'contrl_failed'])
    expect(await overdue(main)).toEqual([id(52)])
    await main.close()
  }, LIMIT)
})
