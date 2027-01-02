// r4456: D27, D43.2, 25.27
// När en kund avslutas avbryts kundens öppna ärenden. Ärenden som bara skapas en gång får inte försvinna då:
// motparten väntar fortfarande, eller så är pengar oreglerade. Därför ligger varje ärende kvar om typen inte står på listan
// över det som blir meningslöst. Varje typ som koden och databasen kan skapa är placerad här. Hela databasen och den riktiga avslutsfunktionen. Allt är påhittat.
import { readdirSync, readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { operationTaskLabel, taskTarget } from '@/lib/operations/taskGuide'
import { applyForwardMigration, isCaptured } from './helpers/forwardMigration'
import { CLIENT_A, CLIENT_B, REGISTRAR, begin, createNewBusinessDatabase, refusal, rollback, seed, uid } from './helpers/newBusinessGateDatabase'
import { taskTypesInCode, taskTypesInDatabase } from './helpers/taskTypes'
import { prepareSigning, seedSignable, type Signable } from './helpers/signableContractFixture'

let db: PGlite, a: Signable, b: Signable
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
beforeAll(async () => {
  db = await createNewBusinessDatabase()
  await prepareSigning(db)
  for (const file of readdirSync('supabase/migrations').sort()) if (/^2027\d{10}_.*\.sql$/.test(file) && !isCaptured(file)) await applyForwardMigration(db, file)
  await seed(db, `insert into permissions(key,name,is_active) values('switching.write','x',true) on conflict do nothing`)
  a = await seedSignable(db, 1000, CLIENT_A)
  b = await seedSignable(db, 2000, CLIENT_B)
}, 600_000)
afterAll(() => db?.close())
beforeEach(async () => { await begin(db); await db.query(`select set_config('request.jwt.claims','{"role":"service_role"}',true),set_config('request.jwt.claim.role','service_role',true)`) })
afterEach(() => rollback(db))

const close = (t: Signable, mode = 'terminate') => db.query('select gridex_close_customer_lifecycle_v1($1,$2,$3,$4,$5,$6,$7,false)', [t.company, t.customer, REGISTRAR, mode, '2026-12-31', 'Prov', 'Prov'])
const open = (t: Signable, type: string, metadata: Record<string, unknown> = {}) => seed(db, `insert into customer_operation_tasks(company_id,customer_id,task_type,status,title,metadata)
  values('${t.company}','${t.customer}','${type}','open','Prov','${JSON.stringify(metadata)}')`)
const cases = () => rows<{ company_id: string; task_type: string; status: string }>('select company_id,task_type,status from customer_operation_tasks order by company_id,task_type')
const survives = async (type: string | null) => (await rows<{ yes: boolean }>('select gridex_case_outlives_customer_v1($1) yes', [type]))[0].yes

it('varje ärendetyp som bara kan skapas en gång ligger kvar när kunden avslutas', async () => {
  const indexes = await rows<{ name: string; rule: string }>(`select c.relname as name,pg_get_expr(i.indpred,i.indrelid) as rule from pg_index i join pg_class c on c.oid=i.indexrelid
    where i.indrelid='customer_operation_tasks'::regclass and i.indisunique and i.indpred is not null order by 1`)
  // Nyckeln för sistahandsleverans gäller flera typer. Den nämner ingen typ i villkoret.
  const byKey: Record<string, string[]> = { customer_operation_tasks_last_resort_uidx: ['last_resort_notice', 'last_resort_request', 'last_resort_takeover', 'ediel_supply_reception'] }
  const types = indexes.map(({ name, rule }) => byKey[name] ?? [...rule.matchAll(/'([a-z0-9]+(?:_[a-z0-9]+)+)'::text/g)].map(match => match[1]).filter(type => !['ediel_z04l_registry_monitor', 'in_invoice'].includes(type)))
  expect(indexes.length).toBeGreaterThan(12)
  for (const [n, list] of types.entries()) {
    expect(list, indexes[n].name).not.toEqual([])
    for (const type of list) expect([type, await survives(type)]).toEqual([type, true])
  }
  // Slutfakturan skapas en gång per avslutad leverans. Ett avbrutet ärende stänger också bevakningen av tiden för slutfakturan.
  expect(await survives('final_invoice_pending')).toBe(true)
  // En okänd typ, och ett ärende utan typ, tappas aldrig. Före 25.27b försvann de.
  for (const type of ['supplier_switch_stopped_followup', 'last_resort', 'xlast_resort_notice', 'en_helt_ny_typ', '', null]) expect(await survives(type)).toBe(true)
})

/** Blir meningslösa när kunden avslutas: de gäller bara att få en ny leverans att börja. Samma lista som i 20270120677001. */
const POINTLESS: Record<string, string[]> = {
  'Fullmakten behövs för att begära bytet.': ['power_of_attorney_missing', 'power_of_attorney_not_signed'],
  'Uppgiften saknas innan bytet kan sändas.': ['metering_point_missing', 'meter_point_id_missing', 'grid_owner_missing', 'grid_area_missing', 'price_area_missing', 'current_supplier_missing', 'move_in_date_missing'],
  'Kundens uppgifter ska kompletteras före bytet.': ['customer_data_review'],
  'Ett signerat avtal kan inte börja utan anläggning.': ['contract_lifecycle_readiness'],
  'Risken hos den gamla leverantören vägs in före bytet.': ['current_supplier_contract_risk'],
  'Kunden ska teckna nätavtal innan bytet görs om.': ['grid_agreement_missing'],
  'Avtalet väntar på att bolaget får ta emot nya kunder.': ['waiting_new_business'],
}
/** Ligger kvar tills någon har löst dem. */
const ESTIMATE_TASKS = ['annual_consumption_missing', 'metering_estimate_limit_reached', 'metering_reminder_required']
const CAPWAY_TASKS = ['capway_codes_review', 'capway_vat_review']
const KEPT: Record<string, string[]> = {
  'Fullmaktens giltighet kan behöva klarläggas även efter ett kundavslut.': ['poa_signer_authority'],
  'Uppskattad förbrukning kan behöva rättas även efter ett kundavslut.': ESTIMATE_TASKS,
  'Motparten eller systemet väntar på ett svar, eller ett meddelande har inte gått fram.': ['ediel_ack_overdue', 'ediel_answer_review', 'ediel_contrl_after_resend', 'ediel_duplicate_response_held', 'ediel_inbound_ack_conflict', 'ediel_invalid_ack',
    'ediel_negative_aperak', 'ediel_negative_contrl', 'ediel_outbox_reconciliation', 'ediel_outbox_unsent', 'ediel_prodat_311_unanswered', 'ediel_prodat_edition_expired', 'ediel_production_reference', 'ediel_response_risk',
    'ediel_service_permission_source_held', 'ediel_unmatched_ack', 'ediel_utilts_err', 'ediel_z04_overdue', 'ediel_z04l_anchor_missing', 'ediel_z14_reminder', 'first_mail_approval', 'inbound_ediel_mail_review'],
  'Leveransen har inte slutat hos nätägaren.': ['ediel_termination_not_sent', 'grid_termination_notice', 'send_z18_market_termination', 'move_out_confirmation_pending', 'confirmed_switch_customer_ended', 'supplier_switch_stopped_followup', 'ediel_customer_life_event'],
  'Leveransen hör till en anvisad leverans eller en leverans i sista hand med egna frister.': ['assigned_supply_info_bounced', 'assigned_supply_info_not_started', 'assigned_supply_quarterly_info', 'ediel_supply_reception', 'last_resort_notice', 'last_resort_urgent_review', 'last_resort_request', 'last_resort_takeover', 'last_resort_information', 'last_resort_contract_followup'],
  'Mätvärden eller uppgifter om anläggningen behövs för slutfakturan.': ['ediel_utilts_meter_value_review', 'meter_values_access_missing', 'metering_point_owner_conflict', 'missing_facility_id', 'missing_grid_owner', 'missing_metering_point', 'grid_owner_review_required', 'contact_grid_owner'],
  'Pengar är oreglerade.': ['billing_consumption_review', 'billing_export_blocker', 'billing_underlay_correction_review', 'break_fee_review', ...CAPWAY_TASKS, 'final_invoice_pending', 'invoice_lines_mismatch', 'invoice_review_required'],
  'Kundens ersättning för produktion är oreglerad.': ['production_compensation_review', 'production_credit_review', 'production_final_payout', 'production_invoice_refused', 'production_offset_review', 'production_own_invoice', 'production_payout_mandate',
    'production_self_billing_terms', 'production_specification', 'production_vat_limit_near', 'production_vat_limit_over', 'production_vat_status', 'production_without_invoice', 'production_zero_invoice_delivery'],
  'Energidelningen och kundens behörigheter avslutas var för sig.': ['cancelled_permission_request', 'energy_sharing_end_not_sent', 'energy_sharing_end_review', 'energy_sharing_end_unanswered', 'energy_sharing_request_again', 'energy_sharing_request_unanswered'],
  'Ärendet handlar om kundens rätt, ånger eller avtal och gäller även efter avslutet.': ['contact_customer', 'contract_end_notice_manual', 'contract_end_review', 'customer_rejected_followup', 'customer_withdrawal_followup', 'portal_contract_withdrawal_review', 'signed_contract_pdf_missing', 'duplicate_review', 'external_contract_intake_review', 'gdpr_restriction_reassessment'],
  'Ärendet gäller bolaget och inte kunden.': ['brp_daily_review', 'ediel_actor_test_watch', 'ediel_brp_loss_obstacle', 'ediel_brp_loss_overdue', 'ediel_brp_loss_restore'],
}
/** Uttryck som inte är en fast typ. Koden skickar vidare en typ som läses där den bestäms, eller skapar typerna som står här. */
const PASSED_ON = ['app/admin/customers/[id]/actions.part-1.ts: params.taskType', 'lib/customers/dataTasks.ts: input.taskType', 'lib/inbound-mail/inboundStatusUpdater.ts: input.taskType',
  // reviewTarget väljer ediel_negative_contrl eller ediel_negative_aperak. Båda läses vid valet och ligger kvar.
  'lib/inbound-mail/canonicalInboundAckStatusUpdater.ts: taskType',
  'lib/inbound-mail/inboundTaskFactory.ts: input.taskType', 
  // Den gemensamma funktionen för personalens uppgifter. Typen bestäms där den anropas och läses där.
  'lib/operations/staffTask.ts: input.taskType',
  'lib/operations/db.part-2.ts: issue.taskType',
  // En faktura som Capway inte kan få än. Koden är en av CAPWAY_TASKS, prövas nedan. Pengarna är oreglerade även efter avslutet.
  'lib/billing/invoiceApprovedDispatch.ts: issue.code',
  // Ruttärendet får stoppets kod. Alla börjar med route_ och ligger kvar: rutten behövs också för avslut och svar.
  'lib/routes/routeDecisionEngine.ts: `route_${reason.code}`.slice(0, 80)']
const COMPUTED: Record<string, string[]> = {
  'gridex_billing_source.open_estimate_task_v1: p_type': [],
  'gridex_production_settings.production_task_v1: t.kind': ['production_self_billing_terms', 'production_own_invoice', 'production_payout_mandate', 'production_without_invoice', 'production_offset_review'],
  'public.ediel_record_supply_reception_v1: v_type': ['last_resort_notice', 'ediel_supply_reception'],
  // Momsgränsen skrivs som production_vat_limit_ och near eller over.
  'public.ediel_save_production_compensation_v1: t.kind': ['production_vat_status', 'production_vat_limit_near', 'production_vat_limit_over', 'production_compensation_review'],
  'public.gridex_energy_sharing_watch_tasks_v1: d.task_type': ['energy_sharing_request_unanswered', 'energy_sharing_request_again', 'energy_sharing_end_unanswered'],
  "public.gridex_last_resort_sync_tasks_v1: v_task ->> 'type'": ['last_resort_urgent_review', 'last_resort_request', 'last_resort_takeover', 'last_resort_information', 'last_resort_contract_followup'],
  // Ingen anropar funktionen, se nedan.
  'public.gridex_upsert_customer_action_task: p_task_type': [],
}

it('varje ärendetyp i koden och databasen är placerad: kvar, eller meningslös när kunden är borta', async () => {
  const functions = await rows<{ name: string; body: string }>(`select n.nspname||'.'||p.proname as name,p.prosrc as body from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.prosrc ~* 'customer_operation_tasks|gridex_upsert_customer_action_task' order by 1`)
  const code = taskTypesInCode(['app', 'components', 'lib']), database = taskTypesInDatabase(functions)
  expect([...code.unknown.keys()].sort()).toEqual([...PASSED_ON].sort())
  expect([...database.unknown.keys()].sort()).toEqual(Object.keys(COMPUTED).sort())
  for (const [place, types] of Object.entries(COMPUTED)) {
    const body = functions.find(({ name }) => place.startsWith(`${name}: `))!.body
    for (const type of types) expect(body, `${place} ${type}`).toMatch(new RegExp(`'${type.replace(/_(?:near|over)$/, '_')}(?:'|${type.slice(type.lastIndexOf('_') + 1)}')`))
  }
  expect(functions.filter(({ name, body }) => body.includes('gridex_upsert_customer_action_task') && !name.endsWith('.gridex_upsert_customer_action_task'))).toEqual([])
  const callers = await rows<{ body: string }>(`select prosrc as body from pg_proc
    where prokind='f' and prosrc like '%gridex_billing_source.open_estimate_task_v1(%'`)
  const estimateTypes = callers.flatMap(({ body }) =>
    [...body.matchAll(/gridex_billing_source\.open_estimate_task_v1\([^,]+,[^,]+,[^,]+,\s*([^,]+),/g)].map(match => match[1]))
  expect(estimateTypes.sort()).toEqual(ESTIMATE_TASKS.map(type => `'${type}'`))
  const review = /class CapwayInvoiceReview extends Error \{\s+constructor\(readonly code: ([^)]+)\)/.exec(readFileSync('lib/integrations/billing/capway/invoiceChecks.ts', 'utf8'))
  expect([...review![1].matchAll(/'([^']+)'/g)].map(match => match[1]).sort()).toEqual(CAPWAY_TASKS)
  const found = [...new Set([...CAPWAY_TASKS, ...code.types.keys(), ...database.types.keys(), ...Object.values(COMPUTED).flat(), ...ESTIMATE_TASKS])].sort()
  const pointless = Object.values(POINTLESS).flat(), kept = Object.values(KEPT).flat()
  // Faller provet här finns en ny typ. Lägg den i KEPT, eller i POINTLESS och i databasens lista om en avslutad kund gör ärendet meningslöst.
  expect(found).toEqual([...pointless, ...kept].sort())
  const answer = await rows<{ type: string; stays: boolean }>('select t as type,gridex_case_outlives_customer_v1(t) as stays from unnest($1::text[]) t order by 1', [found])
  expect(answer.filter(row => !row.stays).map(row => row.type).sort()).toEqual([...pointless].sort())
  // Databasens lista har inga andra typer än de som är motiverade här.
  const [{ body }] = await rows<{ body: string }>("select prosrc as body from pg_proc where oid='gridex_case_outlives_customer_v1(text)'::regprocedure")
  expect([...body.replace(/--[^\n]*/g, '').matchAll(/'([^']+)'/g)].map(match => match[1]).sort()).toEqual([...pointless].sort())
}, 120_000)

it('avslutet låter varje ärende ligga kvar utom de meningslösa, bara i det egna bolaget', async () => {
  const all = [...Object.values(POINTLESS).flat(), ...Object.values(KEPT).flat()], pointless = new Set(Object.values(POINTLESS).flat())
  // Raderna läggs in utan triggrar, eftersom flera typer annars kräver sitt eget underlag.
  for (const t of [a, b]) for (const [n, type] of all.entries()) await open(t, type, { sourceId: uid(7000 + n) })
  await close(a)
  const after = await cases()
  expect(after.filter(row => row.company_id === CLIENT_A && row.status === 'cancelled').map(row => row.task_type).sort()).toEqual([...pointless].sort())
  expect(after.filter(row => row.company_id === CLIENT_A && row.status === 'open')).toHaveLength(all.length - pointless.size)
  expect(after.filter(row => row.company_id === CLIENT_B && row.status !== 'open')).toEqual([])
})

it('en utebliven kvittens syns fortfarande efter avslutet, och bevakningen skapar inget andra ärende', async () => {
  const request = uid(8801)
  await seed(db, `insert into outbound_requests(id,company_id,customer_id,site_id,metering_point_id,request_type,status,sent_at)
    values('${request}','${a.company}','${a.customer}','${a.site}','${a.meter}','supplier_switch','sent',now()-interval '2 days')`)
  const watch = async () => (await rows<{ made: boolean }>("select gridex_record_inbound_overdue_task_v1($1,$2,'ack_overdue',now(),60) made", [a.company, request]))[0].made
  expect(await watch()).toBe(true)
  await close(a)
  await watch()
  expect(await cases()).toEqual([{ company_id: CLIENT_A, task_type: 'ediel_ack_overdue', status: 'open' }])
})

it.each(['terminate', 'move_out'])('%s avbryter vanligt arbete men inte det som någon annan väntar på', async mode => {
  const kept = ['energy_sharing_end_not_sent', 'energy_sharing_request_unanswered', 'final_invoice_pending', 'grid_termination_notice', 'portal_contract_withdrawal_review', 'production_credit_review']
  for (const t of [a, b]) for (const type of [...kept, 'customer_data_review']) await open(t, type, { sourceId: uid(7), edielMessageId: uid(7), contractId: uid(7), invoiceId: uid(7) })
  await close(a, mode)
  expect((await cases()).filter(row => row.company_id === CLIENT_A)).toEqual(['customer_data_review', ...kept].map(task_type => ({ company_id: CLIENT_A, task_type, status: task_type === 'customer_data_review' ? 'cancelled' : 'open' })))
  expect((await cases()).filter(row => row.company_id === CLIENT_B).map(row => row.status)).toEqual(Array(7).fill('open'))
})

const ahead = (t: Signable, id: string) => seed(db, `insert into supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,request_type,status,incoming_supplier_name,confirmed_start_date)
  values('${id}','${t.company}','${t.customer}','${t.site}','${t.meter}','switch','accepted','Prov',(now() at time zone 'Europe/Stockholm')::date+14)`)
const end = (t: Signable) => db.query("select gridex_end_customer_keep_switch_v1($1,$2,$3,'Kunden finns inte längre.',null,'archive','Prov')", [t.company, t.customer, REGISTRAR])
it.each(['cancelled_before_start', 'rejected', 'failed'])('ärendet om det bekräftade bytet stängs när bytet är %s, bara i det egna bolaget', async state => {
  const own = uid(9001), other = uid(9002)
  await ahead(a, own); await ahead(b, other); await end(a); await end(b)
  const status = async () => (await cases()).filter(row => row.task_type === 'confirmed_switch_customer_ended').map(row => row.status)
  expect(await status()).toEqual(['open', 'open'])
  // En begäran om återtagande är inget besked från nätägaren.
  await db.query("update supplier_switch_requests set status='cancellation_sent' where id=$1", [own])
  expect(await status()).toEqual(['open', 'open'])
  expect(await refusal(db, () => db.query('update supplier_switch_requests set status=$2 where id=$1', [own, state]))).toBeNull()
  expect(await status()).toEqual(['done', 'open'])
  expect(await rows("select metadata->>'closedBy' by,resolved_at is not null at from customer_operation_tasks where status='done'")).toEqual([{ by: 'supplier_switch_' + state, at: true }])
})

it('ärendet om det bekräftade bytet har ett namn och leder till bytet', () => {
  expect(operationTaskLabel('confirmed_switch_customer_ended')).toBe('Återta bytet för en avslutad kund')
  expect(taskTarget({ task_type: 'confirmed_switch_customer_ended', customer_id: uid(1), metadata: { switchRequestId: uid(9001) } })).toMatchObject({ href: '/admin/operations/switches/' + uid(9001) })
})
