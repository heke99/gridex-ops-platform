// r4456: NY.59, NY.62, PM.01, PM.15, R5.17
// Mottagen Z04D blir bolagets leverans för kundens inmatade el, genom det riktiga inkommande flödet mot hela
// databasschemat i PGlite. Uppdragsbolag B har produktionsavtal avstängt. Inget sänds.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { pendingConsumption } from './helpers/productionReference'
import { applyForwardMigration } from './helpers/forwardMigration'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { consumptionCustomer, qualifyNetwork, seedNetworkCompany, type Customer } from './helpers/productionReceiptStack'
import { clientA, clientB, gridex, noticeWire, ownPoint, receive, smtpEnvironment, startSupplyReceptionStack, type Company, type Notice } from './helpers/supplyReceptionStack'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite }))
const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => {
  const client = pgliteServiceClient(() => io.db)
  return { supabaseService: { from: client.from, rpc: (name: string, args?: Record<string, unknown>) => {
    const reply = client.rpc(name, args)
    return Object.assign(reply, { abortSignal: () => reply })
  } } }
})

// Vem som är inloggad och får skriva i bolaget. Raderna läses ur databasen med bolagsvillkoret från åtgärden.
const page = vi.hoisted(() => ({ context: { userId: '', companyId: '' }, writable: true }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', async original => ({ ...await original<object>(), requireAdminActionAccess: async () => page.context }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminTenantReadScope: async () => ({ companyId: page.context.companyId }) }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => pgliteServiceClient(() => io.db) }))
vi.mock('@/lib/operations/db', async original => ({ ...await original<object>(), canWriteOperationTaskCompany: async () => page.writable }))

import { registerProductionReceiptAction } from '@/app/admin/operations/tasks/productionReceiptAction'
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { productionReceiptReasons, receiveProductionAfterApproval, waitingProduction } from '@/lib/ediel/production/productionReceipt'

const T = 600_000, DAY = 86_400_000
const rows = async <R,>(sql: string, params: unknown[] = []) => (await io.db.query<R>(sql, params)).rows
const one = async <R,>(sql: string, params: unknown[] = []) => (await rows<R>(sql, params))[0]
/** Fält 210: midnatt svensk normaltid så många dagar från nu. */
const startIn = (days: number) => new Date(Date.now() + 3_600_000 + days * DAY).toISOString().slice(0, 10)
const field210 = (day: string) => `${day.replaceAll('-', '')}0000`
/** Varje prov har egna anläggnings-id, för produktionen och för förbrukningen i fält 319. */
let facility = 0
const facilities = () => { facility += 1; return { point: `7351234567${String(facility).padStart(4, '0')}1000`, consumptionPoint: `7351234567${String(facility).padStart(4, '0')}9000` } }
const notice = (c: Company, n: Partial<Notice> & { product?: string } = {}) => {
  const { product = 'L635Q', ...rest } = n
  return noticeWire(c, { subtype: 'D', document: '202612221200', start: '202701150000', ...rest }).replaceAll('L641Q', product)
}
async function arrive(c: Company, wire: string) {
  const messageId = await receive(io.db, c, wire)
  await processInboundEdielMessage({ actorUserId: c.actor, edielMessageId: messageId })
  return messageId
}
async function arrivePending(c: Company, wire: string) {
  for (const [, ref] of wire.matchAll(/RFF\+Z07:(\d+)'/g)) await pendingConsumption(io.db, c, ref)
  return arrive(c, wire)
}
const again = (c: Company, messageId: string) => processInboundEdielMessage({ actorUserId: c.actor, edielMessageId: messageId })
const summary = async (messageId: string) => (await rows<{ s: string }>(`select m.message_family||':'||m.ack_outcome||':'||coalesce(o.status,'-') s from ediel_messages m
  left join ediel_outbox o on o.ediel_message_id=m.id where m.related_message_id=$1 and m.direction='outbound' order by 1`, [messageId])).map(r => r.s)
const positive = ['APERAK:positive:queued', 'CONTRL:positive:queued']
const taskStatus = async (messageId: string) => (await rows<{ status: string }>(`select status from customer_operation_tasks where metadata->>'lastResortMessageId'=$1`, [messageId])).map(r => r.status)
type Supply = { id: string; company: string; customer: string; status: string; start: string; contract: string | null; own: string; direction: string; site: string; siteType: string; linked: string | null; ground: string | null; reviewer: string | null }
/** Leveranser på produktionsanläggningar i ett bolag, med anläggning, koppling och grund. */
const supplies = (c: Company, point: string) => rows<Supply>(`select p.id, p.company_id company, p.customer_id customer, p.status, p.start_date::text start, p.contract_id contract, mp.ediel_metering_point_id own,
    mp.product_direction direction, s.id site, s.site_type "siteType", mp.consumption_metering_point_id linked, g.ground_kind ground, g.approved_by reviewer
  from customer_supply_periods p join metering_points mp on mp.id=p.metering_point_id join customer_sites s on s.id=mp.site_id
  left join gridex_received_sources.regulated_supply_ground_versions g on g.company_id=p.company_id and g.id::text=p.metadata#>>'{sourceGroundId}'
  where p.company_id=$1 and left(mp.ediel_metering_point_id,14)=left($2,14) and mp.product_direction='production' order by mp.ediel_metering_point_id`, [c.id, point])
/** Slår på eller av nya produktionsavtal genom bolagets inställning. Mottagningen ska aldrig läsa den. */
const offers = (c: Company, on: boolean) => io.db.exec(`set session_replication_role = replica; insert into gridex_production_settings.offer_decisions(company_id,enabled,valid_from,reason,decided_by,shutdown_snapshot)
  values ('${c.id}',${on},'2026-01-01','Syntetiskt beslut','${c.actor}',${on ? 'null' : `'{}'`}); set session_replication_role = origin`)
/** Samma anrop som flödet gör, för att läsa skälet. */
const apply = async (c: Company, messageId: string) => {
  await io.db.exec('set role service_role')
  try { return (await one<{ r: Record<string, unknown> }>('select ediel_apply_supply_source_v1($1,$2,$3) r', [c.id, messageId, c.actor])).r } finally { await io.db.exec('reset role') }
}
const fromTask = (id: string) => { const form = new FormData(); form.set('task_id', id); return registerProductionReceiptAction(null, form) }
/** Raderna om väntande anläggningar som uppgiften visar. */
const waiting = async (messageId: string) => waitingProduction((await one<{ metadata: Record<string, unknown> }>(`select metadata from customer_operation_tasks where metadata->>'lastResortMessageId'=$1`, [messageId])).metadata)
const grounds = async (c: Company) => (await one<{ n: number }>(`select count(*)::int n from gridex_received_sources.regulated_supply_ground_versions where company_id=$1`, [c.id])).n
const untouched = async () => rows(`select (select jsonb_agg(to_jsonb(p) order by p.id) from customer_supply_periods p where source='synthetic') periods,
  (select jsonb_agg(to_jsonb(p) order by p.id) from metering_points p where product_direction is distinct from 'production') points`)

beforeAll(async () => {
  for (const [key, value] of Object.entries(smtpEnvironment)) vi.stubEnv(key, value)
  io.db = await startSupplyReceptionStack(async db => {
    for (const name of ['20261227000000_ediel_supply_reception', '20261229000000_ediel_production_direction_and_consumption_link', '20261229100000_ediel_production_company_settings',
      '20261229500000_ediel_production_receipt_obligation', '20270120330000_ediel_match_production_reference', '20270120335000_ediel_saved_production_reference', '20270120433001_ediel_first_production_reference', '20270120520000_last_resort_area_hold']) await applyForwardMigration(db, name)
    await applyForwardMigration(db, '20270120602000_ediel_prodat_receive_every_subtype')
  })
  await seedNetworkCompany(io.db)
  for (const [n, c] of [gridex, clientA, clientB].entries()) await qualifyNetwork(io.db, c, n + 1)
}, 300_000)
// PGlite saknar autovacuum. Utan aktuell statistik väljer databasen långsamma vägar när raderna blir fler.
beforeEach(async () => { await io.db.exec('analyze') }, 60_000)
afterAll(async () => { await io.db?.close(); vi.unstubAllEnvs(); expect(delivery).not.toHaveBeenCalled() })

describe('mottagning av inmatad el', () => {
  it('ett bolag utan produktionsavtal får leveransen, svarar positivt och är klart', async () => {
    const f = facilities(), own = await consumptionCustomer(io.db, clientB, f.consumptionPoint), before = await untouched()
    const messageId = await arrive(clientB, notice(clientB, f))
    expect(await supplies(clientB, f.point)).toEqual([expect.objectContaining({ customer: own.customer, start: '2027-01-15', contract: null, own: f.point, direction: 'production', siteType: 'production',
      linked: own.point, ground: 'received_z04d', reviewer: null })])
    await io.db.exec('begin read only')
    try {
      const current = await one(`select gridex_regulated_supply.received_ground_current_v1(
          (p.metadata->>'sourceGroundId')::uuid,p.company_id,p.metering_point_id,p.market_start_at) valid
        from public.customer_supply_periods p where p.company_id=$1 and p.source_message_id=$2`, [clientB.id,messageId])
      expect(current).toEqual({ valid:true })
    } finally { await io.db.exec('rollback') }
    expect(await summary(messageId)).toEqual(positive)
    expect(await taskStatus(messageId)).toEqual(['done'])
    expect(await untouched()).toEqual(before)
  }, T)

  it.each([['liten anläggning', 'L638Q', '1000', 'aktiv'], ['stor anläggning', 'L638Q', '95000000', 'av'], ['stor anläggning', 'L641Q', '95000000', 'saknas']])(
    'storlek, energityp och inställningen för nya avtal hindrar aldrig: %s %s %s kWh, inställning %s', async (_, product, annualKwh, setting) => {
      const f = facilities(), c = setting === 'saknas' ? gridex : clientA
      await consumptionCustomer(io.db, c, f.consumptionPoint)
      if (setting !== 'saknas') await offers(c, setting === 'aktiv')
      const messageId = await arrive(c, notice(c, { ...f, product, annualKwh }))
      expect(await supplies(c, f.point)).toHaveLength(1)
      expect(await summary(messageId)).toEqual(positive)
      expect(await taskStatus(messageId)).toEqual(['done'])
    }, T)

  it.each([['tio dagar bakåt', -10], ['trettio dagar framåt', 30], ['mer än en månad framåt', 70]])('start %s tas emot från fält 210', async (_, days) => {
    const f = facilities(), start = startIn(days)
    await consumptionCustomer(io.db, clientA, f.consumptionPoint)
    const messageId = await arrive(clientA, notice(clientA, { ...f, start: field210(start) }))
    expect(await supplies(clientA, f.point)).toEqual([expect.objectContaining({ start, siteType: 'production' })])
    expect(await one(`select market_start_at = ($2||' 00:00:00+01')::timestamptz ok from customer_supply_periods where id=$1`, [(await supplies(clientA, f.point))[0].id, start])).toEqual({ ok: true })
    expect(await taskStatus(messageId)).toEqual(['done'])
  }, T)

  it('en bekräftad förbrukning som börjar samma dag räcker', async () => {
    const f = facilities()
    await consumptionCustomer(io.db, gridex, f.consumptionPoint, { status: 'confirmed_by_grid_owner', from: '2027-01-15' })
    await arrive(gridex, notice(gridex, f))
    expect(await supplies(gridex, f.point)).toHaveLength(1)
  }, T)

  it('samma Z04D igen ger samma leverans, ett svar och en grund', async () => {
    const f = facilities()
    await consumptionCustomer(io.db, clientA, f.consumptionPoint)
    const before = await grounds(clientA), messageId = await arrive(clientA, notice(clientA, f)), first = await supplies(clientA, f.point)
    await again(clientA, messageId)
    expect(await supplies(clientA, f.point)).toEqual(first)
    expect(await grounds(clientA)).toBe(before + 1)
    expect(await summary(messageId)).toEqual(positive)
    expect(await taskStatus(messageId)).toEqual(['done'])
    expect(await one(`select count(*)::int n from domain_events where event_type='production_receipt.registered' and company_id=$1 and payload->>'supply_period_id'=$2`, [clientA.id, first[0].id])).toEqual({ n: 1 })
  }, T)

  it('händelsen bär bara bolagets egna id och talar om att avtal saknas', async () => {
    const f = facilities(), own = await consumptionCustomer(io.db, clientB, f.consumptionPoint)
    await arrive(clientB, notice(clientB, f))
    const [supply] = await supplies(clientB, f.point)
    const event = await one<{ payload: Record<string, unknown>; customer: string }>(`select payload, subject_customer_id customer from domain_events where event_type='production_receipt.registered' and aggregate_id=$1`, [supply.id])
    expect(event.customer).toBe(own.customer)
    expect(event.payload).toMatchObject({ company_id: clientB.id, customer_id: own.customer, supply_period_id: supply.id, start_date: '2027-01-15', consumption_metering_point_id: own.point,
      consumption_point_reference: f.consumptionPoint, has_production_contract: false })
    expect(JSON.stringify(event.payload)).not.toMatch(/199001011234|Synthetic Customer/)
  }, T)

  it('varje anläggning i ett meddelande får sin egen leverans', async () => {
    const f = facilities()
    await consumptionCustomer(io.db, clientA, f.consumptionPoint)
    const messageId = await arrive(clientA, notice(clientA, { ...f, count: 2 }))
    expect((await supplies(clientA, f.point)).map(s => s.own)).toEqual([f.point, ownPoint(1, f.point)])
    expect(await summary(messageId)).toEqual(positive)
    expect(await taskStatus(messageId)).toEqual(['done'])
  }, T)

  it('saknas kunden till en av två anläggningar svaras båda, men ingen registreras förrän båda kan tas emot', async () => {
    const f = facilities()
    await consumptionCustomer(io.db, clientA, f.consumptionPoint)
    const before = [await grounds(clientA), await one(`select count(*)::int n from metering_points where company_id=$1`, [clientA.id])]
    const wire = notice(clientA, { ...f, count: 2 }), at = wire.lastIndexOf(`RFF+Z07:${f.consumptionPoint}'`)
    const messageId = await arrivePending(clientA, wire.slice(0, at) + `RFF+Z07:${facilities().consumptionPoint}'` + wire.slice(wire.indexOf("'", at) + 1))
    expect(await rows(`select id from customer_supply_periods where source_message_id=$1`, [messageId])).toEqual([])
    expect([await grounds(clientA), await one(`select count(*)::int n from metering_points where company_id=$1`, [clientA.id])]).toEqual(before)
    expect(await summary(messageId)).toEqual(positive)
    expect(await taskStatus(messageId)).toEqual(['open'])
    const result = await apply(clientA, messageId)
    expect((result.partition as { disposition: string; reason: string }[]).map(entry => [entry.disposition, entry.reason])).toEqual([['held', 'production_receipt_waits_for_message'], ['held', 'production_receipt_consumption_unknown']])
    expect(await waiting(messageId)).toEqual([expect.stringMatching(new RegExp(`^Anläggning ${f.point}: Den är klar att registrera men väntar`)),
      expect.stringMatching(new RegExp(`^Anläggning ${ownPoint(1, f.point)}: Förbrukningsanläggningen i fält 319 finns inte`))])
  }, T)

  it.each(['production', 'mixed', 'consumption'])('en produktionspunkt som redan finns på en anläggning av typen %s återanvänds och får bara det som saknas', async siteType => {
    const f = facilities(), own = await consumptionCustomer(io.db, clientA, f.consumptionPoint), site = crypto.randomUUID(), point = crypto.randomUUID()
    await io.db.exec(`set session_replication_role = replica;
      insert into customer_sites(id,company_id,customer_id,site_name,facility_id,site_type,status) values ('${site}','${clientA.id}','${own.customer}','Solceller','${f.point}','${siteType}','active');
      insert into metering_points(id,company_id,customer_id,site_id,meter_point_id,metering_point_id,status,measurement_type,product_direction) values ('${point}','${clientA.id}','${own.customer}','${site}','${f.point}','${f.point}','active','production','production');
      set session_replication_role = origin`)
    await arrive(clientA, notice(clientA, f))
    expect(await supplies(clientA, f.point)).toEqual([expect.objectContaining({ site, linked: own.point })])
    expect(await one(`select id, site_id site from metering_points where company_id=$1 and ediel_metering_point_id=$2`, [clientA.id, f.point])).toEqual({ id: point, site })
    expect(await one(`select site_name name from customer_sites where id=$1`, [site])).toEqual({ name: 'Solceller' })
  }, T)

  it('en ny produktionspunkt läggs aldrig på en anläggning som står som förbrukning', async () => {
    const f = facilities(), own = await consumptionCustomer(io.db, clientA, f.consumptionPoint)
    await io.db.exec(`set session_replication_role = replica; insert into customer_sites(company_id,customer_id,site_name,facility_id,site_type,status)
      values ('${clientA.id}','${own.customer}','Hem 2','${f.point}','consumption','active'); set session_replication_role = origin`)
    const messageId = await arrive(clientA, notice(clientA, f))
    expect(await supplies(clientA, f.point)).toEqual([])
    expect(JSON.stringify(await apply(clientA, messageId))).toContain('production_receipt_own_point_conflict')
  }, T)
})

describe('det som en person måste avgöra', () => {
  type Case = [name: string, reason: string, seed: (f: ReturnType<typeof facilities>) => Promise<Customer | void>, edit?: (wire: string) => string]
  const cases: Case[] = [
    ['fält 319 finns bara i ansökan', 'production_receipt_consumption_unknown', f => pendingConsumption(io.db, clientA, f.consumptionPoint)],
    ['fält 319 gäller en annan kund', 'production_receipt_other_customer', f => consumptionCustomer(io.db, clientA, f.consumptionPoint, { identity: '198507099805' })],
    ['fält 319 är en produktionsanläggning', 'production_receipt_reference_not_consumption', f => consumptionCustomer(io.db, clientA, f.consumptionPoint, { direction: 'production' })],
    ['leveransen upphör före start', 'production_receipt_no_consumption_supply', f => consumptionCustomer(io.db, clientA, f.consumptionPoint, { to: '2027-01-01', status: 'ending' })],
    ['leveransen upphör på startdagen', 'production_receipt_no_consumption_supply', f => consumptionCustomer(io.db, clientA, f.consumptionPoint, { to: '2027-01-15', status: 'ending' })],
    ['leveransen börjar efter start', 'production_receipt_no_consumption_supply', f => consumptionCustomer(io.db, clientA, f.consumptionPoint, { from: '2027-01-16', status: 'confirmed_by_grid_owner' })],
    ['leveransen är inte bekräftad', 'production_receipt_no_consumption_supply', f => consumptionCustomer(io.db, clientA, f.consumptionPoint, { status: 'pending' })],
    ['förbrukningen hör till ett annat nätföretag', 'production_receipt_network_mismatch', f => consumptionCustomer(io.db, clientA, f.consumptionPoint, { grid: '61002' })],
    ['energityp för förbrukning', 'production_receipt_energy_type_contradicts', f => consumptionCustomer(io.db, clientA, f.consumptionPoint), wire => wire.replace('L635Q', 'L639Q')],
  ]
  it.each(cases)('%s: positivt svar, öppen uppgift och ingen leverans', async (_, reason, seed, edit = wire => wire) => {
    const f = facilities()
    await seed(f)
    const before = [await grounds(clientA), await one(`select count(*)::int n from metering_points`), await one(`select count(*)::int n from customer_sites`)]
    const messageId = await arrive(clientA, edit(notice(clientA, f)))
    expect((await rows<{ status: string }>(`select status from customer_supply_periods where source_message_id=$1`, [messageId]))).toEqual([])
    expect([await grounds(clientA), await one(`select count(*)::int n from metering_points`), await one(`select count(*)::int n from customer_sites`)]).toEqual(before)
    expect(await summary(messageId)).toEqual(positive)
    expect(await taskStatus(messageId)).toEqual(['open'])
    const result = await apply(clientA, messageId)
    expect(result).toMatchObject({ applied: false })
    expect(JSON.stringify(result)).toContain(reason)
    expect(productionReceiptReasons({ partition: null, reason })[0]).not.toContain('plattformsadministratör')
  }, T)

  it('anläggningen finns redan hos en annan kund eller med en pågående leverans', async () => {
    for (const kind of ['kund', 'riktning', 'period'] as const) {
      const f = facilities()
      const own = await consumptionCustomer(io.db, clientA, f.consumptionPoint)
      const other = await consumptionCustomer(io.db, clientA, f.point, { identity: '198507099805', direction: kind === 'riktning' ? 'consumption' : 'production' })
      if (kind !== 'kund') await io.db.exec(`set session_replication_role = replica; update metering_points set customer_id='${own.customer}' where id='${other.point}'; update customer_sites set customer_id='${own.customer}', site_type='production' where id='${other.site}'; set session_replication_role = origin`)
      const messageId = await arrive(clientA, notice(clientA, f))
      expect(JSON.stringify(await apply(clientA, messageId))).toContain(kind === 'period' ? 'regulated_supply_conflicting_period' : 'production_receipt_own_point_conflict')
      expect(await taskStatus(messageId)).toEqual(['open'])
    }
  }, T)

  it('en kund som läggs upp efteråt ger leveransen när ärendet är godkänt, utan nytt svar', async () => {
    const f = facilities(), messageId = await arrivePending(clientA, notice(clientA, f))
    expect(await taskStatus(messageId)).toEqual(['open'])
    const before = await summary(messageId)
    await consumptionCustomer(io.db, clientA, f.consumptionPoint)
    await receiveProductionAfterApproval({ actorUserId: clientA.actor, messageId })
    expect(await supplies(clientA, f.point)).toHaveLength(1)
    expect(await summary(messageId)).toEqual(before)
    await again(clientA, messageId)
    expect(await summary(messageId)).toEqual(before)
    expect(await taskStatus(messageId)).toEqual(['done'])
  }, T)

  it('två anläggningar: båda slutförs från den öppna uppgiften när den andra kunden är upplagd, utan nytt svar', async () => {
    const f = facilities(), second = facilities().consumptionPoint
    await consumptionCustomer(io.db, clientA, f.consumptionPoint)
    const wire = notice(clientA, { ...f, count: 2 }), at = wire.lastIndexOf(`RFF+Z07:${f.consumptionPoint}'`)
    const messageId = await arrivePending(clientA, wire.slice(0, at) + `RFF+Z07:${second}'` + wire.slice(wire.indexOf("'", at) + 1))
    const answers = await summary(messageId), received = () => rows<{ point: string }>(`select p.id, mp.ediel_metering_point_id point from customer_supply_periods p join metering_points mp on mp.id=p.metering_point_id where p.source_message_id=$1`, [messageId])
    expect(answers).toEqual(positive); expect(await taskStatus(messageId)).toEqual(['open']); expect(await waiting(messageId)).toHaveLength(2)
    await consumptionCustomer(io.db, clientA, second)
    // Fel bolag och en användare utan rätt i bolaget stoppas före varje skrivning.
    const [{ id }] = await rows<{ id: string }>(`select id from customer_operation_tasks where metadata->>'lastResortMessageId'=$1`, [messageId])
    page.context = { userId: clientB.actor, companyId: clientB.id }
    await expect(fromTask(id)).rejects.toThrow('kan inte ändras i det här bolaget')
    expect(await received()).toEqual([])
    page.context = { userId: clientA.actor, companyId: clientA.id }; page.writable = false
    await expect(fromTask(id)).rejects.toThrow('kan inte ändras i det här bolaget')
    page.writable = true
    expect(await fromTask(id)).toEqual({ registered: true, reasons: [] })
    const done = await received()
    expect(done.map(p => p.point).sort()).toEqual([f.point, ownPoint(1, f.point)].sort())
    expect(await fromTask(id)).toEqual({ registered: true, reasons: [] }); expect(await received()).toEqual(done)
    expect(await summary(messageId)).toEqual(answers)
    expect(await taskStatus(messageId)).toEqual(['done']); expect(await waiting(messageId)).toEqual([])
  }, T)

  it('ändras en leverans mitt i registreringen sparas ingenting, och allt kan registreras efteråt', async () => {
    const f = facilities(), second = facilities().consumptionPoint, wire = notice(clientA, { ...f, count: 2 }), at = wire.lastIndexOf(`RFF+Z07:${f.consumptionPoint}'`)
    const messageId = await arrivePending(clientA, wire.slice(0, at) + `RFF+Z07:${second}'` + wire.slice(wire.indexOf("'", at) + 1)), answers = await summary(messageId)
    await consumptionCustomer(io.db, clientA, f.consumptionPoint); const own = await consumptionCustomer(io.db, clientA, second)
    const [{ id }] = await rows<{ id: string }>(`select id from customer_operation_tasks where metadata->>'lastResortMessageId'=$1`, [messageId]), before = await grounds(clientA)
    page.context = { userId: clientA.actor, companyId: clientA.id }; page.writable = true
    // Provkörningen körs som vanligt. Direkt efter den upphör den andra förbrukningsleveransen, som om någon annan ändrade den.
    const args = 'uuid,uuid,uuid,jsonb,uuid[],uuid', name = 'gridex_regulated_supply.waiting_production_objects_v1'
    await io.db.exec(`alter function ${name}(${args}) rename to trial_v1; create function ${name}(${args}) returns jsonb language plpgsql security definer as $f$ declare r jsonb;
      begin r:=gridex_regulated_supply.trial_v1($1,$2,$3,$4,$5,$6); perform set_config('session_replication_role','replica',true); update public.customer_supply_periods set status='cancelled' where metering_point_id='${own.point}'; perform set_config('session_replication_role','origin',true); return r; end $f$`)
    const wrong = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try { expect(await fromTask(id)).toEqual({ registered: false, reasons: [expect.stringContaining('Inget är sparat. Försök igen.')] }) }
    finally { wrong.mockRestore(); await io.db.exec(`drop function ${name}(${args}); alter function gridex_regulated_supply.trial_v1(${args}) rename to waiting_production_objects_v1`) }
    expect(await rows(`select id from customer_supply_periods where source_message_id=$1`, [messageId])).toEqual([]); expect(await grounds(clientA)).toBe(before); expect(await taskStatus(messageId)).toEqual(['open'])
    expect(await fromTask(id)).toEqual({ registered: true, reasons: [] })
    expect(await rows(`select id from customer_supply_periods where source_message_id=$1`, [messageId])).toHaveLength(2)
    expect(await summary(messageId)).toEqual(answers); expect(await taskStatus(messageId)).toEqual(['done'])
  }, T)

  it('uppgiften stängs bara när alla anläggningar är mottagna och svaret är positivt', async () => {
    const f = facilities(); await consumptionCustomer(io.db, clientA, f.consumptionPoint)
    const messageId = await arrive(clientA, notice(clientA, { ...f, count: 2 })); expect(await taskStatus(messageId)).toEqual(['done'])
    const settle = async (change: string, restore: string) => {
      const set = (sql: string) => io.db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin`)
      await set(`${change}; update customer_operation_tasks set status='open',metadata=metadata-'closedBy' where metadata->>'lastResortMessageId'='${messageId}'`)
      await io.db.query('select gridex_regulated_supply.settle_reception_task_v1($1,$2)', [clientA.id, messageId])
      const status = await taskStatus(messageId); await set(restore); return status
    }
    const answer = (outcome: string) => `update ediel_messages set ack_outcome='${outcome}' where related_message_id='${messageId}' and message_family='APERAK'`
    const ground = (at: string) => `update gridex_received_sources.regulated_supply_ground_versions set revoked_at=${at} where id=(select id from gridex_received_sources.regulated_supply_ground_versions where source_message_id='${messageId}' order by id limit 1)`
    expect(await settle(answer('negative'), answer('positive'))).toEqual(['open'])
    expect(await settle(ground('now()'), ground('null'))).toEqual(['open'])
    expect(await settle('select 1', 'select 1')).toEqual(['done'])
  }, T)

  it('avvisas en av två anläggningar tas den andra emot, och handläggaren får veta vilken som är vilken', async () => {
    const f = facilities(); await consumptionCustomer(io.db, clientA, f.consumptionPoint)
    const wire = notice(clientA, { ...f, count: 2 }), at = wire.lastIndexOf(`RFF+Z07:${f.consumptionPoint}'`)
    const messageId = await arrive(clientA, (wire.slice(0, at) + wire.slice(wire.indexOf("'", at) + 1)).replace(/UNT\+(\d+)/, (_, n) => `UNT+${Number(n) - 1}`))
    expect((await supplies(clientA, f.point)).map(s => s.own)).toEqual([f.point])
    const [task] = await rows<{ id: string; status: string; description: string }>(`select id,status,description from customer_operation_tasks where metadata->>'lastResortMessageId'=$1`, [messageId])
    expect(task.status).toBe('open'); expect(task.description).toContain('Stäng sedan uppgiften själv.'); expect(task.description).not.toContain('Uppgiften stängs när alla är registrerade')
    page.context = { userId: clientA.actor, companyId: clientA.id }; page.writable = true
    expect(await fromTask(task.id)).toEqual({ registered: true, reasons: [`Anläggning ${f.point}: Den är mottagen.`, `Anläggning ${ownPoint(1, f.point)}: Den är avvisad i svaret till nätföretaget och ska inte registreras.`,
      'Kontrollera de avvisade med nätföretaget och stäng sedan uppgiften själv.'] })
    expect(await supplies(clientA, f.point)).toHaveLength(1); expect(await waiting(messageId)).toEqual([])
  }, T)

  it('en uppgift som en person har ändrat rörs inte av systemet, varken när svaret går iväg eller misslyckas', async () => {
    const f = facilities(); await consumptionCustomer(io.db, clientA, f.consumptionPoint)
    const messageId = await arrive(clientA, notice(clientA, f)); expect(await taskStatus(messageId)).toEqual(['done'])
    const answer = (status: string) => io.db.exec(`alter table ediel_outbox disable trigger user; alter table ediel_outbox enable trigger ediel_outbox_reception_answer;
      update ediel_outbox set status='${status}' where source_message_id='${messageId}' and message_family='APERAK'; alter table ediel_outbox enable trigger user`)
    // Samma skrivning som updateOperationTaskStatus: bara läge och tid ändras.
    const person = (status: string, resolved: string | null) => rows(`update customer_operation_tasks set status=$2,resolved_at=$3 where metadata->>'lastResortMessageId'=$1`, [messageId, status, resolved])
    await person('open', null); await answer('sent'); expect(await taskStatus(messageId)).toEqual(['open'])
    await person('done', new Date().toISOString()); await answer('failed'); expect(await taskStatus(messageId)).toEqual(['done'])
  }, T)

  it('byter förbrukningen kund senare finns underlaget kvar för den tidigare kundens tid, men inte för ett annat bolag', async () => {
    const f = facilities(), own = await consumptionCustomer(io.db, clientA, f.consumptionPoint), next = await consumptionCustomer(io.db, clientA, facilities().consumptionPoint, { identity: '198507099805' })
    await arrive(clientA, notice(clientA, { ...f, start: field210(startIn(-10)) }))
    const [supply] = await supplies(clientA, f.point)
    await io.db.exec('set role service_role')
    try { await io.db.query('select ediel_advance_supply_deadlines_v1($1,$2,100)', [clientA.id, clientA.actor]) } finally { await io.db.exec('reset role') }
    const covered = async (c: Company) => (await one<{ b: unknown }>('select gridex_received_sources.supply_period_source_basis_v1($1,$2,$3,$4) b', [c.id, supply.id, `${startIn(-10)}T00:00:00+01:00`, `${startIn(-9)}T00:00:00+01:00`])).b
    expect(await covered(clientA)).not.toBeNull()
    await io.db.exec(`set session_replication_role = replica; update metering_points set customer_id='${next.customer}',site_id='${next.site}' where id='${own.point}'; set session_replication_role = origin`)
    expect(await covered(clientA)).not.toBeNull(); expect(await covered(clientB)).toBeNull()
  }, T)

  it('en uppgift som pekar på ett annat bolags meddelande registrerar ingenting', async () => {
    const f = facilities(), messageId = await arrivePending(clientB, notice(clientB, f)), mine = await arrivePending(clientA, notice(clientA, facilities()))
    await consumptionCustomer(io.db, clientB, f.consumptionPoint)
    const [{ id }] = await rows<{ id: string }>(`update customer_operation_tasks set metadata=metadata||jsonb_build_object('lastResortMessageId',$2::text,'lastResortTaskKey','notice:'||$2::text) where metadata->>'lastResortMessageId'=$1 returning id`, [mine, messageId])
    page.context = { userId: clientA.actor, companyId: clientA.id }; page.writable = true
    await expect(fromTask(id)).rejects.toThrow('Uppgiften gäller inte en mottagning av el.')
    expect(await supplies(clientB, f.point)).toEqual([])
  }, T)

  it('ett fel efter godkännandet når inte handläggaren, för godkännandet gäller', async () => {
    const wrong = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await expect(receiveProductionAfterApproval({ actorUserId: clientA.actor, messageId: 'inte-ett-id' })).resolves.toBeUndefined()
    expect(wrong).toHaveBeenCalledWith('[production-receipt] registration after approval failed', expect.anything()); wrong.mockRestore()
  }, T)

  it('uppgiften visar vad som väntar utan att påverka svaret, även när det inte går att spara', async () => {
    const f = facilities(), other = await arrivePending(clientB, notice(clientB, facilities())), task = async (id: string) => rows(`select * from customer_operation_tasks where metadata->>'lastResortMessageId'=$1`, [id])
    const untouchedTask = await task(other)
    const wrong = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await io.db.exec('alter function ediel_note_waiting_production_v1(uuid,uuid,jsonb) rename to unavailable_v1')
    let messageId = ''
    try { messageId = await arrivePending(clientA, notice(clientA, f)) } finally { await io.db.exec('alter function unavailable_v1(uuid,uuid,jsonb) rename to ediel_note_waiting_production_v1') }
    expect(await summary(messageId)).toEqual(positive); expect(await waiting(messageId)).toEqual([]); expect(await taskStatus(messageId)).toEqual(['open'])
    expect(wrong.mock.calls.filter(call => String(call[0]).startsWith('[production-receipt]')).map(call => Object.keys(call[1]))).toEqual([['messageId', 'code']]); wrong.mockRestore()
    const healthy = await arrivePending(clientA, notice(clientA, facilities()))
    expect(await waiting(healthy)).toEqual([expect.stringContaining('fält 319 finns inte')])
    const first = await task(healthy); await again(clientA, healthy)
    expect(await task(healthy)).toEqual(first); expect(first).toHaveLength(1)
    expect(await summary(healthy)).toEqual(positive)
    // Fel bolag i anropet träffar ingen uppgift, och bolag B:s uppgift är orörd.
    await rows(`select ediel_note_waiting_production_v1($1,$2,'[{"facility":null,"reason":"x"}]')`, [clientA.id, other])
    expect(await task(other)).toEqual(untouchedTask)
  }, T)

  it('en anvisning av förbrukning (Z04A) sparar inga väntande anläggningar', async () => {
    const messageId = await arrive(clientA, noticeWire(clientA, { subtype: 'A', document: '202612221200', start: '202701150000' }))
    expect(await taskStatus(messageId)).toEqual(['open']); expect(await waiting(messageId)).toEqual([])
    expect(await one(`select metadata ? 'productionWaiting' saved from customer_operation_tasks where metadata->>'lastResortMessageId'=$1`, [messageId])).toEqual({ saved: false })
  }, T)

  it('en registrering efter startdagen gäller från startdagen, för aktivering, mätvärden och fakturaunderlag', async () => {
    const f = facilities(), start = startIn(-10), after = (days: number) => `${startIn(days)}T00:00:00+01:00`
    const messageId = await arrivePending(clientA, notice(clientA, { ...f, start: field210(start) }))
    expect(await supplies(clientA, f.point)).toEqual([])
    await consumptionCustomer(io.db, clientA, f.consumptionPoint)
    const [{ id }] = await rows<{ id: string }>(`select id from customer_operation_tasks where metadata->>'lastResortMessageId'=$1`, [messageId])
    page.context = { userId: clientA.actor, companyId: clientA.id }; page.writable = true
    expect(await fromTask(id)).toEqual({ registered: true, reasons: [] })
    const [supply] = await supplies(clientA, f.point); expect(supply.start).toBe(start)
    await io.db.exec('set role service_role')
    try { await io.db.query('select ediel_advance_supply_deadlines_v1($1,$2,100)', [clientA.id, clientA.actor]) } finally { await io.db.exec('reset role') }
    expect((await supplies(clientA, f.point))[0].status).toBe('active')
    // Fakturaunderlag och mätvärden frågar samma funktion om leveransen täcker tiden.
    const covered = async (c: Company, from: string, to: string) => (await one<{ b: Record<string, unknown> | null }>('select gridex_received_sources.supply_period_source_basis_v1($1,$2,$3,$4) b', [c.id, supply.id, from, to])).b
    expect(await covered(clientA, after(-10), after(-9))).not.toBeNull()
    expect(await covered(clientA, after(-10), after(0))).not.toBeNull()
    expect(await covered(clientA, after(-11), after(-9))).toBeNull()
    expect(await covered(clientB, after(-10), after(-9))).toBeNull()
  }, T)

  it('uppgiften säger varför mottagningen ännu inte går att registrera', async () => {
    const messageId = await arrivePending(clientB, notice(clientB, facilities()))
    const [{ id }] = await rows<{ id: string }>(`select id from customer_operation_tasks where metadata->>'lastResortMessageId'=$1`, [messageId])
    page.context = { userId: clientB.actor, companyId: clientB.id }
    expect(await fromTask(id)).toEqual({ registered: false, reasons: [expect.stringContaining('fält 319 finns inte hos bolaget')] })
    expect(await taskStatus(messageId)).toEqual(['open'])
  }, T)

  it('ett svar som inte gick iväg öppnar systemets stängda uppgift, en person som stängt den får den inte öppnad', async () => {
    const f = facilities()
    await consumptionCustomer(io.db, clientA, f.consumptionPoint)
    const messageId = await arrive(clientA, notice(clientA, f)), task = `where metadata->>'lastResortMessageId'='${messageId}'`
    // Sändarens egna spärrar prövas i sina prov. Här sätts bara läget, med uppföljningen påslagen.
    const answer = (status: string) => io.db.exec(`alter table ediel_outbox disable trigger user; alter table ediel_outbox enable trigger ediel_outbox_reception_answer;
      update ediel_outbox set status='${status}' where source_message_id='${messageId}' and message_family='APERAK'; alter table ediel_outbox enable trigger user`)
    for (const failed of ['failed', 'blocked', 'delivery_uncertain']) {
      await answer(failed); expect(await taskStatus(messageId)).toEqual(['open'])
      await again(clientA, messageId); expect(await taskStatus(messageId)).toEqual(['open'])
      await answer('sent'); expect(await taskStatus(messageId)).toEqual(['done'])
    }
    await answer('failed')
    await io.db.exec(`update customer_operation_tasks set status='done' ${task}`)
    await answer('blocked'); expect(await taskStatus(messageId)).toEqual(['done'])
  }, T)

  it('utan kund efter godkännandet sparas skälet på meddelandet', async () => {
    const f = facilities(), messageId = await arrivePending(clientA, notice(clientA, f))
    await receiveProductionAfterApproval({ actorUserId: clientA.actor, messageId })
    expect(await one(`select message from ediel_message_events where ediel_message_id=$1 and payload->>'productionReceipt'='held'`, [messageId]))
      .toEqual({ message: expect.stringContaining('Förbrukningsanläggningen i fält 319 finns inte hos bolaget') })
  }, T)
})

describe('bolagsgräns', () => {
  it('fält 319 som bara finns hos A ger B varken leverans, koppling eller upplysning', async () => {
    const f = facilities(), own = await consumptionCustomer(io.db, clientA, f.consumptionPoint), before = await untouched()
    const messageId = await arrive(clientB, notice(clientB, f))
    expect(await supplies(clientB, f.point)).toEqual([])
    expect(await supplies(clientA, f.point)).toEqual([])
    const result = await apply(clientB, messageId)
    expect(await summary(messageId)).toEqual(['APERAK:negative:queued','CONTRL:positive:queued'])
    expect(result).toMatchObject({ applied: false, reason: 'no_qualified_supply_objects', partition: [{ disposition: 'held', reason: 'own_application_not_accepted' }] })
    for (const value of Object.values(own)) expect(JSON.stringify([result, await rows(`select * from customer_operation_tasks where company_id=$1`, [clientB.id])])).not.toContain(value)
    expect(await untouched()).toEqual(before)
  }, T)

  it('samma anläggnings-id hos A och B ger var sin leverans', async () => {
    const f = facilities(), a = await consumptionCustomer(io.db, clientA, f.consumptionPoint), b = await consumptionCustomer(io.db, clientB, f.consumptionPoint)
    await arrive(clientB, notice(clientB, f))
    expect(await supplies(clientB, f.point)).toEqual([expect.objectContaining({ company: clientB.id, customer: b.customer, linked: b.point })])
    expect(await supplies(clientA, f.point)).toEqual([])
    await arrive(clientA, notice(clientA, f))
    expect(await supplies(clientA, f.point)).toEqual([expect.objectContaining({ company: clientA.id, customer: a.customer, linked: a.point })])
  }, T)

  it('ett annat bolags meddelande och direkta anrop från en användare nekas', async () => {
    const f = facilities()
    await consumptionCustomer(io.db, clientA, f.consumptionPoint)
    const messageId = await receive(io.db, clientA, notice(clientA, f))
    await expect(rows(`select gridex_regulated_supply.receive_production_v1($1,$2,$3,'{}'::jsonb,$3)`, [clientB.id, messageId, clientB.actor])).rejects.toThrow('production_receipt_message_not_in_company')
    for (const signature of ['receive_production_v1(uuid,uuid,uuid,jsonb,uuid)', 'received_ground_current_v1(uuid,uuid,uuid,timestamptz)', 'received_object_hash_v1(uuid,text,jsonb)', 'settle_reception_task_v1(uuid,uuid)'])
      for (const role of ['anon', 'authenticated', 'service_role']) expect(await one(`select has_function_privilege($1,'gridex_regulated_supply.'||$2,'EXECUTE') ok`, [role, signature])).toEqual({ ok: false })
  }, T)

  it('en mottagen grund kan varken ändras eller bära uppgifter från ett annat bolag', async () => {
    const f = facilities(), other = await consumptionCustomer(io.db, clientB, facilities().consumptionPoint)
    await consumptionCustomer(io.db, clientA, f.consumptionPoint)
    const messageId = await arrive(clientA, notice(clientA, f))
    const table = 'gridex_received_sources.regulated_supply_ground_versions'
    await expect(io.db.query(`update ${table} set consumption_metering_point_id=$2 where source_message_id=$1`, [messageId, other.point])).rejects.toThrow('regulated_ground_source_immutable')
    const copy = (changes: string) => io.db.query(`insert into ${table} select (jsonb_populate_record(g, jsonb_build_object('id',gen_random_uuid(),'registry_version','x'||gen_random_uuid()) || $2::jsonb)).* from ${table} g where source_message_id=$1`, [messageId, changes])
    await expect(copy(JSON.stringify({ consumption_metering_point_id: other.point }))).rejects.toThrow('company_consumption_point_fk')
    await expect(copy(JSON.stringify({ company_id: clientB.id }))).rejects.toThrow(/_fk|_fkey/)
    for (const changes of [{ ground_kind: 'reviewed' }, { process: 'assigned_supply' }, { source_message_id: null }]) await expect(copy(JSON.stringify(changes))).rejects.toThrow('kind_check')
  }, T)
})

describe('efter mottagningen', () => {
  const advance = async (c: Company) => { await io.db.exec('set role service_role'); try { return await rows(`select ediel_advance_supply_deadlines_v1($1,$2,100)`, [c.id, c.actor]) } finally { await io.db.exec('reset role') } }
  it('en startad mottagning aktiveras och ger underlag för mätvärden', async () => {
    const f = facilities(), start = startIn(-10)
    await consumptionCustomer(io.db, clientB, f.consumptionPoint)
    await arrive(clientB, notice(clientB, { ...f, start: field210(start) }))
    await advance(clientB)
    const [supply] = await supplies(clientB, f.point)
    expect(supply.status).toBe('active')
    expect(await one(`select gridex_received_sources.supply_period_source_basis_v1($1,$2,$3::timestamptz,$4::timestamptz) is not null ok`, [clientB.id, supply.id, `${start} 00:00:00+01`, `${startIn(-5)} 00:00:00+01`])).toEqual({ ok: true })
  }, T)

  it('en kommande mottagning aktiveras inte i förtid', async () => {
    const f = facilities()
    await consumptionCustomer(io.db, clientB, f.consumptionPoint)
    await arrive(clientB, notice(clientB, { ...f, start: field210(startIn(20)) }))
    await advance(clientB)
    expect((await supplies(clientB, f.point))[0].status).toBe('confirmed_by_grid_owner')
  }, T)

  it('Z04A för en anläggning ger som förut ingen leverans utan granskad grund', async () => {
    for (const start of ['202706300000', '202707010000']) {
      const f = facilities()
      await consumptionCustomer(io.db, clientA, f.consumptionPoint)
      const messageId = await arrive(clientA, noticeWire(clientA, { subtype: 'A', document: '202612221200', start, point: f.point }).replaceAll('L639Q', 'L641Q'))
      expect(await supplies(clientA, f.point)).toEqual([])
      expect(await taskStatus(messageId)).toEqual(['open'])
      expect(JSON.stringify(await apply(clientA, messageId))).not.toContain('production_receipt')
    }
  }, T)
})
