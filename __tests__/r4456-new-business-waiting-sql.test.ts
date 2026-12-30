// r4456: NY.68, R5.18
//
// Nya avtal och bolagets uppsägningar väntar utan godkänt aktörstest. Proven kör de riktiga funktionerna och
// triggrarna i hela databasschemat. Spärren slås på med samma funktion som plattformen har.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { APPROVER, CLIENT_A, CLIENT_B, GRIDEX, OUTSIDER, PLATFORM_ADMIN, REGISTRAR, approveFully, begin, createNewBusinessDatabase, refusal, rollback, seed, setGate, uid } from './helpers/newBusinessGateDatabase'
import { importAgreement, prepareSigning, seedSignable, signOnline, signWebsite, tokenHash, terminate as endBySupplier, type Signable } from './helpers/signableContractFixture'
import { DEFAULT_ROWS, PRODUCTION_TRACES, UNMARKED, actorSettings, testMark } from './helpers/newBusinessCompanyKinds'
import { withdrawalLastDay, withdrawalLastDayForDisplay } from '@/lib/time/withdrawalDeadline'

let db: PGlite
let a: Signable, b: Signable, unproven: Signable, invoiceTest: Signable
const TEST_COMPANY = uid(9)
const value = async <T>(sql: string, params: unknown[] = []) => (await db.query<{ value: T }>(sql, params)).rows[0]?.value
const contract = (t: Signable) => db.query<{ status: string; signed_at: Date | null; withdrawal_deadline_at: Date | null }>('select status,signed_at,withdrawal_deadline_at from customer_contracts where id=$1', [t.contract]).then(r => r.rows[0])
type Row = { id: string; company_id: string; status: string; action: string; channel: string; request: Record<string, unknown> | null; continuation: Record<string, unknown> | null; reason_text: string; last_error: string | null; task_id: string; request_key: string }
const waiting = async (t: Signable) => (await db.query<Row>('select * from gridex_ediel_readiness.waiting_new_business where customer_contract_id=$1 order by requested_at', [t.contract])).rows
const task = async (row: Row) => (await db.query<{ status: string; title: string; description: string; company_id: string; customer_id: string; resolved_at: Date | null; priority: string; metadata: Record<string, unknown> }>('select * from customer_operation_tasks where id=$1', [row.task_id])).rows[0]
const claim = () => value<Array<{ id: string; companyId: string }>>('select public.gridex_claim_waiting_new_business_v1(50) as value')
const release = (company: string, id: string) => value<Record<string, unknown>>('select public.gridex_release_waiting_new_business_v1($1,$2) as value', [company, id])
const terminate = (t: Signable, kind: 'other' | 'rescission' = 'other', company = t.company) => endBySupplier(db, t, REGISTRAR, kind, company)
const signedDirectly = (t: Signable) => seed(db, `update customer_contracts set status='signed',signed_at=now()-interval '1 day' where id='${t.contract}'`)

beforeAll(async () => {
  db = await createNewBusinessDatabase()
  await applyForwardMigration(db, '20270101100000_new_business_waits_for_actor_test')
  await seed(db, `insert into companies(id,name,status,is_active,lifecycle_status) values ('${TEST_COMPANY}','Testmiljö','active',true,'active');
    ${testMark(TEST_COMPANY)}`)
  await prepareSigning(db)
  a = await seedSignable(db, 1000, CLIENT_A)
  b = await seedSignable(db, 2000, CLIENT_B)
  unproven = await seedSignable(db, 3000, TEST_COMPANY)
  invoiceTest = await seedSignable(db, 4000, CLIENT_A, { testCustomer: true })
}, 240_000)
afterAll(() => db.close())
beforeEach(async () => { await begin(db); await db.query(`select set_config('request.jwt.claims','{"role":"service_role"}',true)`) })
afterEach(() => rollback(db))
/** Spärren på, med alla bolag utan godkänt test bekräftade. */
const gateOn = () => setGate(db, true, [GRIDEX, CLIENT_A, CLIENT_B])

// Bara i PGlite. Ett spår av drift räcker för den första spärren. För att
// pröva även nästa krävs ett giltigt ägaruppdrag och ett ja för just utkastet.
async function permitWaitingDraft(t: Signable) {
  const { company, customer, contract: draft } = t
  const binding = uid(9810)
  await seed(db, `
    update auth.users set email_confirmed_at=now() where id='${APPROVER}';
    update companies set operating_environment='production',live_ediel_enabled=true,ediel_production_enabled=true,
      ediel_production_status='live',live_approved_at=now() where id='${company}';
    insert into company_memberships(company_id,user_id,membership_role,accepted_at) values ('${company}','${APPROVER}','owner',now());
    insert into ediel_production_state(company_id,state) values ('${company}','live') on conflict (company_id) do nothing;
    update ediel_production_state set configuration_snapshot_id=gen_random_uuid(),readiness_check_id=gen_random_uuid(),
      first_live_send_approved_at=now(),first_live_send_approved_by='${REGISTRAR}' where company_id='${company}' and state='live';
    insert into gridex_first_z03.owner_bindings(id,company_id,membership_id,owner_user_id,membership_accepted_at,live_approved_at,snapshot_id,readiness_id)
      select '${binding}',m.company_id,m.id,m.user_id,m.accepted_at,s.first_live_send_approved_at,s.configuration_snapshot_id,s.readiness_check_id
      from company_memberships m join ediel_production_state s on s.company_id=m.company_id
      where m.company_id='${company}' and m.user_id='${APPROVER}';`)
  await db.exec(`set local request.jwt.claims='{"role":"authenticated","sub":"${APPROVER}"}'`)
  expect(await value('select gridex_confirm_first_z03_v1($1,$2,$3,$4,true) as value', [company, binding, customer, draft])).toBe(true)
  await db.exec(`set local request.jwt.claims='{"role":"service_role"}'`)
}

describe('spärren av', () => {
  it('länken, webben och inlagda papper tecknar avtalet som i dag', async () => {
    expect((await signOnline(db, a)).waiting).toBeUndefined()
    expect((await signWebsite(db, b)).status).toBe('signed')
    expect([(await contract(a)).status, (await contract(b)).status]).toEqual(['signed', 'signed'])
    expect([...await waiting(a), ...await waiting(b)]).toEqual([])
  })
  it('ett inlagt papper tecknar avtalet', async () => {
    await importAgreement(db, a, REGISTRAR)
    expect((await contract(a)).status).toBe('signed')
    expect(await waiting(a)).toEqual([])
  })
})

describe('spärren på utan godkänt aktörstest', () => {
  beforeEach(gateOn)
  it('länken: godkännandet sparas, avtalet tecknas inte och handläggaren ser skälet', async () => {
    const reply = await signOnline(db, a)
    expect(reply).toMatchObject({ waiting: true, action: 'contract_sign', status: 'pending_signature', contract_id: a.contract, request_id: a.request })
    expect(await contract(a)).toMatchObject({ status: 'pending_signature', signed_at: null })
    expect(await value('select count(*)::int as value from powers_of_attorney where customer_contract_id=$1', [a.contract])).toBe(0)
    const [row, ...more] = await waiting(a)
    expect(more).toEqual([])
    expect(row).toMatchObject({ company_id: CLIENT_A, status: 'waiting', channel: 'online_link', request: { signerIp: '192.0.2.8', poaAccepted: true } })
    const shown = await task(row)
    expect(shown).toMatchObject({ company_id: CLIENT_A, customer_id: a.customer, status: 'blocked', title: 'Avtal väntar på godkänt aktörstest' })
    expect(shown.description).toContain(row.reason_text)
    expect(shown.description).toContain('AVT-1000')
  })
  it('länken: två klick ger en begäran, och länken går att öppna efter sin sista dag', async () => {
    const first = await signOnline(db, a), second = await signOnline(db, a, '192.0.2.99')
    expect(second.waiting_id).toBe(first.waiting_id)
    expect((await waiting(a)).map(row => row.request?.signerIp)).toEqual(['192.0.2.8'])
    expect(await value(`select count(*)::int as value from customer_operation_tasks where task_type='waiting_new_business'`)).toBe(1)
    expect(await value(`select expires_at>now()+interval '300 days' as value from customer_contract_signature_requests where id=$1`, [a.request])).toBe(true)
  })
  it('en utgången eller indragen länk nekas som i dag och sparas inte som väntande', async () => {
    await seed(db, `update customer_contract_signature_requests set created_at=now()-interval '2 days',expires_at=now()-interval '1 hour' where id='${a.request}'`)
    expect((await refusal(db, () => signOnline(db, a)))?.message).toContain('expired')
    expect(await waiting(a)).toEqual([])
  })
  it('webben: begäran sparas med hela underlaget', async () => {
    expect(await signWebsite(db, b)).toMatchObject({ waiting: true, contract_id: b.contract })
    expect((await contract(b)).status).toBe('pending_signature')
    expect(await value('select count(*)::int as value from customer_legal_acceptances where contract_id=$1', [b.contract])).toBe(0)
    expect((await waiting(b))[0]).toMatchObject({ channel: 'website', company_id: CLIENT_B, request_key: b.application })
  })
  it('inlagt papper: dokumentet sparas men avtalet tecknas inte', async () => {
    const document = await importAgreement(db, a, REGISTRAR)
    expect(await value('select status as value from customer_authorization_documents where id=$1', [document])).toBe('active')
    expect((await contract(a)).status).toBe('pending_signature')
    expect((await waiting(a))[0]).toMatchObject({ channel: 'import', status: 'waiting', request: { documentId: document } })
  })
  it('en ny väg som skriver direkt på avtalet stoppas av tabellen', async () => {
    const stopped = await refusal(db, () => db.query(`update customer_contracts set status='signed',signed_at=now(),locked_at=now(),signature_snapshot='{"a":1}',signature_snapshot_sha256=repeat('f',64) where id=$1`, [a.contract]))
    expect(stopped).toMatchObject({ code: 'GX168', message: 'ediel_new_business_stopped' })
    expect(stopped?.hint).toBeTruthy()
    expect((await contract(a)).status).toBe('pending_signature')
  })
  it('den äldre signeringen är ingen omväg', async () => {
    expect(await refusal(db, () => db.query('select public.gridex_finalize_customer_contract_signature_v1($1,$2,$3)', [tokenHash(a.token), 'x', 'y']))).toMatchObject({ code: 'GX168' })
  })
  it('testmiljöbolag och fakturatestets kunder fungerar som i dag', async () => {
    expect((await signOnline(db, unproven)).waiting).toBeUndefined()
    expect((await signOnline(db, invoiceTest)).waiting).toBeUndefined()
    expect([(await contract(unproven)).status, (await contract(invoiceTest)).status]).toEqual(['signed', 'signed'])
  })
  it('ett pausat bolag med produktionsroll räknas inte som testmiljö', async () => {
    await seed(db, `update companies set status='paused' where id='${CLIENT_A}'`)
    expect(await value('select gridex_ediel_readiness.new_business_hold_v1($1,$2,$3) is not null as value', [CLIENT_A, a.customer, 'contract_sign'])).toBe(true)
  })
  it.each([
    ...UNMARKED.map(([name, sql]) => [`utan markering: ${name}`, `delete from gridex_ediel_readiness.company_test_marks; ${sql(TEST_COMPANY)}`]),
    ...PRODUCTION_TRACES.map(([name, sql]) => [`markerat, och ${name}`, sql(TEST_COMPANY)]),
  ])('%s är inte testmiljö: avtalet väntar, som i bedömningen 1.1', async (_name, sql) => {
    await seed(db, sql)
    expect(await value(`select public.company_new_business_decision_v1($1,'supplier','contract_sign')->'proceed' as value`, [TEST_COMPANY])).toBe(false)
    const production = await value<boolean>(`select c.operating_environment='production' or exists (
      select from ediel_production_state s where s.company_id=c.id and s.state='live'
    ) as value from companies c where c.id=$1`, [TEST_COMPANY])
    if (production) {
      expect((await refusal(db, () => signOnline(db, unproven)))?.message).toBe('first_z03_owner_consent_required')
      expect(await waiting(unproven)).toEqual([])
      expect(await contract(unproven)).toMatchObject({ status: 'pending_signature', signed_at: null })
      await permitWaitingDraft(unproven)
      expect(await value(`select public.company_new_business_decision_v1($1,'supplier','contract_sign')->'proceed' as value`, [TEST_COMPANY])).toBe(false)
    }
    expect((await signOnline(db, unproven)).waiting).toBe(true)
    expect((await contract(unproven)).status).toBe('pending_signature')
    expect(await waiting(unproven)).toMatchObject([{ company_id: TEST_COMPANY, status: 'waiting', action: 'contract_sign' }])
    expect(await value('select count(*)::int as value from ediel_outbox')).toBe(0)
  })
  it('rader som finns utan att någon har börjat med produktion gör inte testbolaget skarpt', async () => {
    for (const [, sql] of DEFAULT_ROWS) await seed(db, sql(TEST_COMPANY))
    expect((await signOnline(db, unproven)).waiting).toBeUndefined()
  })
  it('bara en superadmin markerar och avmarkerar, bara utan spår av produktion, och historiken går inte att ändra', async () => {
    const mark = (by: string, company = TEST_COMPANY, reason = 'Används för prov') => value<string>('select public.ediel_mark_test_company_v1($1,$2,$3) as value', [by, company, reason])
    const unmark = (by: string, id: string, company = TEST_COMPANY) => value('select public.ediel_unmark_test_company_v1($1,$2,$3) as value', [by, company, id])
    const overview = (by: string) => value<{ mayMark: boolean; marks: Array<Record<string, unknown>>; candidates: Array<{ companyId: string }> }>('select public.ediel_test_companies_v1($1) as value', [by])
    const why = async (run: () => Promise<unknown>) => (await refusal(db, run))?.message
    await seed(db, 'delete from gridex_ediel_readiness.company_test_marks')
    for (const by of [PLATFORM_ADMIN, OUTSIDER, uid(999)]) expect(await why(() => mark(by))).toBe('ediel_test_company_requires_super_admin')
    expect(await why(() => mark(APPROVER, TEST_COMPANY, '  kort '))).toBe('ediel_test_company_reason_required')
    expect(await why(() => mark(APPROVER, uid(998)))).toBe('ediel_test_company_missing')
    expect((await signOnline(db, unproven)).waiting).toBe(true)
    const id = await mark(APPROVER)
    expect(await value('select gridex_ediel_readiness.new_business_hold_v1($1,null,$2) is null as value', [TEST_COMPANY, 'contract_sign'])).toBe(true)
    expect(await why(() => mark(APPROVER))).toBe('ediel_test_company_already_marked')
    expect(await why(() => mark(APPROVER, CLIENT_A))).toBe('ediel_test_company_has_production')
    expect((await overview(PLATFORM_ADMIN)).mayMark).toBe(false)
    expect(await why(() => overview(OUTSIDER))).toBe('ediel_new_business_gate_forbidden')
    // Bolaget får ett skarpt id: markeringen finns kvar men gäller inte.
    await seed(db, actorSettings(TEST_COMPANY, 'production'))
    expect((await signOnline(db, unproven)).waiting).toBe(true)
    expect((await overview(APPROVER)).marks).toMatchObject([{ id, companyId: TEST_COMPANY, reason: 'Används för prov', markedByName: 'Person tva', removedAt: null, exempt: false }])
    await seed(db, `delete from ediel_actor_settings where company_id='${TEST_COMPANY}'`)
    expect(await why(() => unmark(PLATFORM_ADMIN, id))).toBe('ediel_test_company_requires_super_admin')
    expect(await why(() => unmark(APPROVER, id, CLIENT_A))).toBe('ediel_test_company_mark_missing')
    await unmark(REGISTRAR, id)
    expect(await why(() => unmark(REGISTRAR, id))).toBe('ediel_test_company_mark_missing')
    expect((await signOnline(db, unproven)).waiting).toBe(true)
    const after = await overview(APPROVER)
    expect(after.marks).toMatchObject([{ id, markedByName: 'Person tva', removedByName: 'Person ett', removedAt: expect.any(String), exempt: false }])
    expect(after.candidates.map(company => company.companyId)).toEqual([TEST_COMPANY])
    const again = await mark(APPROVER)
    for (const change of [`reason='något annat'`, 'removed_at=null,removed_by=null', `marked_by='${uid(999)}'`]) {
      expect(await why(() => db.query(`update gridex_ediel_readiness.company_test_marks set ${change} where id='${id}'`))).toBe('ediel_test_company_history_locked')
    }
    expect(again).not.toBe(id)
    expect((await overview(APPROVER)).marks).toHaveLength(2)
  })
  it('markeringarna går bara att nå genom funktionerna', async () => {
    const table = 'gridex_ediel_readiness.company_test_marks'
    expect((await db.query('select relrowsecurity as on,relforcerowsecurity as forced from pg_class where oid=$1::regclass', [table])).rows).toEqual([{ on: true, forced: true }])
    for (const name of ['anon', 'authenticated', 'service_role']) {
      expect(await value(`select has_table_privilege($1,$2,'select,insert,update,delete') as value`, [name, table])).toBe(false)
      for (const f of ['ediel_mark_test_company_v1(uuid,uuid,text)', 'ediel_unmark_test_company_v1(uuid,uuid,uuid)', 'ediel_test_companies_v1(uuid)']) {
        expect(await value(`select has_function_privilege($1,$2,'execute') as value`, [name, `public.${f}`]), `${name} ${f}`).toBe(name === 'service_role')
      }
    }
  })
  it('ett godkänt test för en annan roll räcker inte, och ett annat bolags test räcker inte', async () => {
    await approveFully(db, [CLIENT_B])
    expect((await signOnline(db, a)).waiting).toBe(true)
    expect((await signWebsite(db, b)).status).toBe('signed')
    expect((await contract(a)).status).toBe('pending_signature')
  })
  it('kundens ånger under väntan tas emot, och begäran stängs och tecknas aldrig', async () => {
    await signOnline(db, a)
    await db.query(`select public.gridex_record_customer_contract_event_v1($1,$2,$3,'cancelled',now(),'Kunden ångrade sig','{"reason_code":"customer_withdrawal"}'::jsonb,$4,null,null)`, [CLIENT_A, a.contract, a.customer, REGISTRAR])
    const [row] = await waiting(a)
    expect(row).toMatchObject({ status: 'cancelled', request: null })
    expect((await task(row)).status).toBe('cancelled')
    await setGate(db, false)
    expect(await claim()).toEqual([])
    expect((await contract(a)).status).toBe('cancelled')
  })
  it('ånger under väntan ändrar svaret för webbansökan', async () => {
    await signWebsite(db, b)
    await db.query(`select public.gridex_record_customer_contract_event_v1($1,$2,$3,'cancelled',now(),'Ånger','{"reason_code":"customer_withdrawal"}'::jsonb,$4,null,null)`, [CLIENT_B, b.contract, b.customer, REGISTRAR])
    expect(await value(`select next_step||':'||(response_payload->>'contract_status') as value from website_customer_applications where id=$1`, [b.application])).toBe('contract_cancelled:cancelled')
  })
})

describe('testet blir godkänt', () => {
  beforeEach(gateOn)
  it('länken: avtalet tecknas med kundens underlag, vid tidpunkten för godkännandet', async () => {
    const { waiting_id: id } = await signOnline(db, a)
    expect(await claim()).toEqual([])
    await approveFully(db, [CLIENT_A])
    expect(await claim()).toEqual([{ id, companyId: CLIENT_A }])
    expect(await release(CLIENT_A, id!)).toMatchObject({ status: 'done' })
    expect((await contract(a)).status).toBe('signed')
    expect(await value('select accepted_ip as value from powers_of_attorney where customer_contract_id=$1', [a.contract])).toBe('192.0.2.8')
    const [row] = await waiting(a)
    expect(row).toMatchObject({ status: 'done', request: null })
    expect(await task(row)).toMatchObject({ status: 'completed' })
    expect((await task(row)).resolved_at).toBeTruthy()
    expect(await value(`select signed_at>=$2 as value from customer_contracts where id=$1`, [a.contract, await value('select requested_at as value from gridex_ediel_readiness.waiting_new_business where id=$1', [id])])).toBe(true)
  })
  it('spärren stängs av: det som väntar går vidare, och två körningar tar inte samma rad', async () => {
    const { waiting_id: id } = await signOnline(db, a)
    await setGate(db, false)
    expect(await claim()).toHaveLength(1)
    expect(await claim()).toEqual([])
    await release(CLIENT_A, id!)
    expect(await release(CLIENT_A, id!)).toMatchObject({ status: 'done' })
    expect(await value('select count(*)::int as value from powers_of_attorney where customer_contract_id=$1', [a.contract])).toBe(1)
  })
  it('fel bolag kan inte släppa begäran', async () => {
    const { waiting_id: id } = await signOnline(db, a)
    await approveFully(db, [CLIENT_A, CLIENT_B])
    expect((await refusal(db, () => release(CLIENT_B, id!)))?.message).toBe('waiting_new_business_missing')
    expect(await value('select public.gridex_save_waiting_continuation_v1($1,$2,$3::jsonb) as value', [CLIENT_B, id, '{}'])).toBe(false)
    expect(await value(`select public.gridex_new_business_wait_v1($1,$2,$3,'contract_sign')->'waiting' as value`, [CLIENT_B, a.customer, a.contract])).toBeNull()
    expect((await contract(a)).status).toBe('pending_signature')
  })
  it('släpps begäran för tidigt väntar den kvar', async () => {
    const { waiting_id: id } = await signOnline(db, a)
    expect(await release(CLIENT_A, id!)).toEqual({ status: 'waiting' })
    expect((await contract(a)).status).toBe('pending_signature')
  })
  it('ändrades avtalet under väntan tecknas det inte, och handläggaren får veta varför', async () => {
    const { waiting_id: id } = await signOnline(db, a)
    await seed(db, `update customer_contracts set monthly_fee_sek=99 where id='${a.contract}'`)
    await approveFully(db, [CLIENT_A])
    expect(await release(CLIENT_A, id!)).toEqual({ status: 'needs_handler', error: 'waiting_contract_changed' })
    expect((await contract(a)).status).toBe('pending_signature')
    const [row] = await waiting(a)
    expect(row.request).not.toBeNull()
    expect(await task(row)).toMatchObject({ status: 'action_required', priority: 'urgent', title: 'Avtal som har väntat kunde inte tecknas' })
    expect((await task(row)).description).toContain('Avtalet har ändrats sedan kunden godkände det.')
    expect(await claim()).toEqual([])
  })
  it('en indragen länk tecknar inget, men begäran finns kvar', async () => {
    const { waiting_id: id } = await signOnline(db, a)
    await seed(db, `update customer_contract_signature_requests set revoked_at=now() where id='${a.request}'`)
    await approveFully(db, [CLIENT_A])
    expect(await release(CLIENT_A, id!)).toMatchObject({ status: 'needs_handler' })
    expect((await contract(a)).status).toBe('pending_signature')
  })
  it('webben: avtalet tecknas, ångerfristen räknas från nu och fortsättningen lämnas vidare en gång', async () => {
    const { waiting_id: id } = await signWebsite(db, b)
    await approveFully(db, [CLIENT_B])
    expect(await claim()).toEqual([])
    expect(await value('select public.gridex_save_waiting_continuation_v1($1,$2,$3::jsonb) as value', [CLIENT_B, id, '{"commit":{"x":1}}'])).toBe(true)
    expect(await claim()).toHaveLength(1)
    const released = await release(CLIENT_B, id!)
    expect(released).toMatchObject({ status: 'done', continuation: { commit: { x: 1 }, signature: { status: 'signed', contract_id: b.contract } } })
    expect(await value(`select signed_at>='2026-12-02' and signed_at<=clock_timestamp() as value from customer_contracts where id=$1`, [b.contract])).toBe(true)
    await db.query('select public.gridex_finish_waiting_continuation_v1($1,$2,$3)', [CLIENT_B, id, 'application_continuation_failed'])
    expect(await task((await waiting(b))[0])).toMatchObject({ status: 'action_required', title: 'Webbansökan fortsatte inte efter tecknat avtal' })
    await db.query('select public.gridex_finish_waiting_continuation_v1($1,$2)', [CLIENT_B, id])
    expect((await waiting(b))[0].continuation).toBeNull()
    expect(await task((await waiting(b))[0])).toMatchObject({ status: 'completed' })
  })
  it('webben: ligger avtalet hos handläggaren säger svaret att bolaget hör av sig', async () => {
    const message = () => value<string>(`select response_payload->'next_action'->>'message' as value from website_customer_applications where id=$1`, [b.application])
    const { waiting_id: id } = await signWebsite(db, b)
    await db.query('select public.gridex_save_waiting_continuation_v1($1,$2,$3::jsonb)', [CLIENT_B, id, '{}'])
    await seed(db, `update website_customer_applications set next_step='waiting_company_approval' where id='${b.application}'; update customer_contracts set requested_start_date=current_date-3 where id='${b.contract}'`)
    await approveFully(db, [CLIENT_B])
    expect(await message()).toBeNull()
    expect(await release(CLIENT_B, id!)).toMatchObject({ status: 'needs_handler' })
    expect(await message()).toContain('hör av sig till kunden')
  })
  it('webben: en ansökan som aldrig blev klar blir en uppgift i stället för ett avtal', async () => {
    const { waiting_id: id } = await signWebsite(db, b)
    await approveFully(db, [CLIENT_B])
    await db.query(`update gridex_ediel_readiness.waiting_new_business set requested_at=now()-interval '20 minutes' where id=$1`, [id])
    expect(await claim()).toHaveLength(1)
    expect(await release(CLIENT_B, id!)).toMatchObject({ status: 'needs_handler', error: 'waiting_application_incomplete' })
    expect((await contract(b)).status).toBe('pending_signature')
  })
  it('inlagt papper: avtalet tecknas av samma dokument', async () => {
    await importAgreement(db, a, REGISTRAR)
    const [row] = await waiting(a)
    await approveFully(db, [CLIENT_A])
    expect(await release(CLIENT_A, row.id)).toMatchObject({ status: 'done' })
    expect(await value('select status||document_sha256 as value from customer_contracts where id=$1', [a.contract])).toBe(`signed${'d'.repeat(64)}`)
    // Avtalet ingås i dag. Ångertiden räknas från signed_at, och dagen på papperet finns kvar i dokumentet.
    expect(await value('select signed_at=now() as value from customer_contracts where id=$1', [a.contract])).toBe(true)
    expect(await value(`select metadata->>'declaredSignedDate' as value from customer_authorization_documents where customer_contract_id=$1`, [a.contract])).toBe('2026-12-01')
  })
  it('inlagt papper ovanpå ett väntande klick räknas också från i dag', async () => {
    await signOnline(db, a)
    await setGate(db, false)
    await importAgreement(db, a, REGISTRAR)
    expect(await value('select status||(signed_at=now())::text as value from customer_contracts where id=$1', [a.contract])).toBe('signedtrue')
  })
  it('inlagt papper som inte har väntat räknas från dagen på papperet, som i dag', async () => {
    await approveFully(db, [CLIENT_A])
    await importAgreement(db, a, REGISTRAR)
    expect(await value(`select to_char(signed_at at time zone 'Europe/Stockholm','YYYY-MM-DD') as value from customer_contracts where id=$1`, [a.contract])).toBe('2026-12-01')
  })

  it.each<[string, () => Signable, () => Promise<unknown>]>([['länken', () => a, () => signOnline(db, a)], ['webben', () => b, () => signWebsite(db, b)], ['inlagt papper', () => a, () => importAgreement(db, a, REGISTRAR)]])(
    '%s: med ångervillkor är sista ångerdagen fjorton dagar efter den dag då avtalet tecknas, flyttad till en vardag', async (_name, of, wait) => {
      const t = of(), body = 'Påhittat ångervillkor'
      await seed(db, `insert into legal_bundle_version_documents(id,legal_bundle_version_id,module_key,title,rendered_body,content_sha256,template_version,unresolved_variables)
        values('${uid(990)}','${t.legal}','withdrawal','Ångerrätt','${body}',encode(sha256(convert_to('Ångerrätt'||chr(10)||'${body}','UTF8')),'hex'),'v1','{}')`)
      await wait()
      const [row] = await waiting(t)
      // Kunden godkände för tjugo dagar sedan. Räknat därifrån hade ångertiden redan varit slut.
      await db.query(`update gridex_ediel_readiness.waiting_new_business set requested_at=now()-interval '20 days' where id=$1`, [row.id])
      if (row.channel === 'website') await db.query('select public.gridex_save_waiting_continuation_v1($1,$2,$3::jsonb)', [t.company, row.id, '{}'])
      await approveFully(db, [CLIENT_A, CLIENT_B])
      expect(await release(t.company, row.id)).toMatchObject({ status: 'done' })
      const now = await value<Date>('select now() as value'), signed = await contract(t), lastDay = withdrawalLastDay({ acceptedAt: now })
      expect(withdrawalLastDay({ acceptedAt: signed.signed_at })).toBe(lastDay)
      expect(await value(`select $1::date-(now() at time zone 'Europe/Stockholm')::date>=14 as value`, [lastDay])).toBe(true)
      // Papper har ingen sparad frist. Där räknar kundkortet från signed_at. Länken och webben visar den sparade fristen för kunden.
      expect(withdrawalLastDayForDisplay(signed.withdrawal_deadline_at)).toBe(row.channel === 'import' ? '' : lastDay)
    })

  it.each<[string, () => Signable, () => Promise<unknown>]>([
    ['länken', () => a, () => signOnline(db, a)], ['webben', () => b, () => signWebsite(db, b)], ['inlagt papper', () => a, () => importAgreement(db, a, REGISTRAR)],
  ])('två kundkort slås ihop medan avtalet väntar (%s): raden och uppgiften följer med till kortet som blir kvar', async (_name, of, wait) => {
    const t = of(), primary = uid(991), other = uid(992), otherCompany = t.company === CLIENT_A ? CLIENT_B : CLIENT_A
    await seed(db, `insert into customers(id,company_id,customer_type,full_name,customer_number) values('${primary}','${t.company}','private','Påhittad Kund','PROV-991'),('${other}','${otherCompany}','private','Annan Kund','PROV-992')`)
    await wait()
    const merge = (company: string, to: string) => db.query('select public.gridex_merge_customers_v1($1,$2,$3::uuid[],$4,$5)', [company, to, [t.customer], REGISTRAR, 'dubblett'])
    expect((await refusal(db, () => merge(otherCompany, other)))?.message).toBe('customer_merge_source_not_found_for_tenant')
    expect((await task((await waiting(t))[0])).customer_id).toBe(t.customer)
    await merge(t.company, primary)
    const [row, ...more] = await waiting(t)
    expect(more).toEqual([])
    expect(await value('select customer_id as value from gridex_ediel_readiness.waiting_new_business where id=$1', [row.id])).toBe(primary)
    expect(await task(row)).toMatchObject({ company_id: t.company, customer_id: primary, status: 'blocked', metadata: { customerId: primary } })
    // Kundkortet som är kvar visar att det väntar.
    expect(await value(`select public.gridex_new_business_wait_v1($1,$2,$3,$4)->'waiting'->>'id' as value`, [t.company, primary, t.contract, row.action])).toBe(row.id)
    await approveFully(db, [CLIENT_A, CLIENT_B])
    expect(await release(t.company, row.id)).toMatchObject({ status: 'needs_handler', error: 'waiting_customer_merged' })
    expect((await task(row)).description).toContain('Kundkortet har slagits ihop med ett annat')
  })

  const today = `(now() at time zone 'Europe/Stockholm')::date`
  const ways: Array<[string, () => Signable, () => Promise<unknown>]> = [['länken', () => a, () => signOnline(db, a)], ['webben', () => b, () => signWebsite(db, b)], ['inlagt papper', () => a, () => importAgreement(db, a, REGISTRAR)]]
  const starts = (t: Signable, requested: string, planned: string) => seed(db, `update customer_contracts set requested_start_date=${requested},starts_at=${planned} where id='${t.contract}'`)
  // Dagen har passerat när begäran sparades en tid tidigare. Provet sätter därför datumet före begäran.
  const releaseWithStart = async (t: Signable, wait: () => Promise<unknown>, requested: string, planned = 'null') => {
    await starts(t, requested, planned)
    await wait()
    const [row] = await waiting(t)
    if (row.channel === 'website') await db.query('select public.gridex_save_waiting_continuation_v1($1,$2,$3::jsonb)', [t.company, row.id, '{}'])
    await approveFully(db, [CLIENT_A, CLIENT_B])
    return release(t.company, row.id)
  }
  it.each(ways)('%s: har den önskade startdagen passerat tecknas inget och kunden måste bekräfta ett nytt datum', async (_name, of, wait) => {
    const t = of()
    expect(await releaseWithStart(t, wait, `${today}-1`)).toEqual({ status: 'needs_handler', error: 'waiting_start_date_passed' })
    expect(await contract(t)).toMatchObject({ status: 'pending_signature', signed_at: null })
    const shown = await task((await waiting(t))[0])
    expect(shown).toMatchObject({ status: 'action_required', priority: 'urgent' })
    expect(shown.description).toContain('Kundens önskade startdag har passerat. Kunden måste bekräfta ett nytt datum.')
    expect(shown.description).not.toContain('försöker igen')
  })
  it.each(ways)('%s: startdagen i dag, eller ingen vald dag, hindrar inte', async (_name, of, wait) => {
    await db.exec('savepoint dag')
    expect(await releaseWithStart(of(), wait, today)).toMatchObject({ status: 'done' })
    await db.exec('rollback to savepoint dag')
    expect(await releaseWithStart(of(), wait, 'null')).toMatchObject({ status: 'done' })
  })
  it('avtalets startdag prövas när ingen önskad dag är sparad', async () => {
    expect(await releaseWithStart(a, () => signOnline(db, a), 'null', `${today}-1`)).toMatchObject({ error: 'waiting_start_date_passed' })
  })
  it('byter handläggaren startdag tecknas avtalet inte på det gamla godkännandet, men väl när kunden godkänner igen', async () => {
    await releaseWithStart(a, () => signOnline(db, a), `${today}-1`)
    await starts(a, `${today}+20`, `${today}+20`)
    expect(await release(CLIENT_A, (await waiting(a))[0].id)).toEqual({ status: 'needs_handler', error: 'waiting_contract_changed' })
    expect((await signOnline(db, a)).status).toBe('signed')
    expect((await waiting(a))[0].status).toBe('done')
  })
})

describe('bolagets uppsägning och hävning', () => {
  beforeEach(async () => {
    await signedDirectly(a); await signedDirectly(b)
  })
  const recorded = (t: Signable) => value<number>(`select count(*)::int as value from customer_contract_events where customer_contract_id=$1 and event_type='supplier_termination_withdrawal'`, [t.contract])
  it('spärren av: uppsägningen registreras som i dag', async () => {
    expect((await terminate(a)).waiting).toBeUndefined()
    expect(await recorded(a)).toBe(1)
    expect(await waiting(a)).toEqual([])
  })
  it.each([['other', 'contract_terminate_by_company', 'Uppsägningen väntar på godkänt aktörstest'], ['rescission', 'contract_rescind_by_company', 'Hävningen väntar på godkänt aktörstest']] as const)('%s sparas och väntar', async (kind, action, title) => {
    await gateOn()
    expect(await terminate(a, kind)).toMatchObject({ waiting: true, result: 'waiting', action })
    expect((await terminate(a, kind)).waiting).toBe(true)
    expect(await recorded(a)).toBe(0)
    expect((await contract(a)).status).toBe('signed')
    const rows = await waiting(a)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ status: 'waiting', action, channel: 'handler', request: { ground: 'Obetald', kind } })
    expect(await task(rows[0])).toMatchObject({ status: 'blocked', title })
  })
  it('godkänt test: handläggaren får uppgiften, och den stängs när uppsägningen registreras', async () => {
    await gateOn()
    const { waiting_id: id } = await terminate(a)
    await approveFully(db, [CLIENT_A])
    expect(await claim()).toHaveLength(1)
    expect(await release(CLIENT_A, id!)).toEqual({ status: 'ready' })
    expect(await recorded(a)).toBe(0)
    expect(await task((await waiting(a))[0])).toMatchObject({ status: 'action_required', title: 'Uppsägningen kan göras nu' })
    expect((await terminate(a)).waiting).toBeUndefined()
    expect(await recorded(a)).toBe(1)
    expect((await waiting(a))[0]).toMatchObject({ status: 'done', request: null })
  })
  it('en annan väg som skriver uppsägningen direkt stoppas', async () => {
    await gateOn()
    const insert = (type: string) => refusal(db, () => db.query(`insert into customer_contract_events(company_id,customer_contract_id,customer_id,event_type,happened_at) values($1,$2,$3,$4,now())`, [CLIENT_A, a.contract, a.customer, type]))
    expect(await insert('supplier_termination_withdrawal')).toMatchObject({ code: 'GX168' })
    expect(await insert('termination_notice_received')).toBeNull()
  })
  const status = (t: Signable) => value<string>('select status as value from customers where id=$1', [t.customer])
  const close = (t: Signable, mode = 'terminate', company = t.company) => db.query(`select public.gridex_close_customer_lifecycle_v1($1,$2,$3,$4,current_date,'prov','prov',false)`, [company, t.customer, REGISTRAR, mode])
  const archive = (t: Signable) => db.query(`select public.gridex_archive_customer_v1($1,$2,$3,'prov')`, [t.company, t.customer, REGISTRAR])
  const decide = (t: Signable, type: string, scope: 'customer' | 'contract') => db.query(`select public.gridex_register_customer_lifecycle_decision_v1($1,$2,$3,$4,$5,$6,now(),'prov')`, [t.company, t.customer, REGISTRAR, type, scope, scope === 'contract' ? t.contract : null])
  const onRequest = (t: Signable, endedBy: string | null, mode: string, company = t.company) => db.query(`select public.gridex_end_customer_on_request_v1($1,$2,$3,$4,$5,'prov',current_date,'prov',false)`, [company, t.customer, REGISTRAR, endedBy, mode])
  const event = (t: Signable, type: string, metadata: Record<string, unknown>) => db.query(`select public.gridex_record_customer_contract_event_v1($1,$2,$3,$4,now(),'prov',$5::jsonb,$6,null,null)`, [t.company, t.contract, t.customer, type, JSON.stringify(metadata), REGISTRAR])
  const company: Array<[string, () => Promise<unknown>]> = [['avslut', () => close(a)], ['arkivering', () => archive(a)], ['avslag för kunden', () => decide(a, 'rejected', 'customer')], ['avslag för avtalet', () => decide(a, 'rejected', 'contract')],
    ['avbrott för avtalet', () => decide(a, 'cancelled', 'contract')], ['avbrott som bolaget anger', () => event(a, 'cancelled', { ended_by: 'supplier' })], ['skrivning direkt på kunden', () => db.query(`update customers set status='terminated' where id=$1`, [a.customer])]]
  it.each(company)('databasen stoppar %s som ingen har sagt att kunden vill, även utan koden framför', async (_name, run) => {
    await gateOn()
    expect(await refusal(db, run)).toMatchObject({ code: 'GX168', message: 'ediel_new_business_stopped' })
    expect([(await contract(a)).status, await status(a)]).toEqual(['signed', await status(b)])
  })
  it.each(company)('%s fungerar som i dag när spärren är av', async (_name, run) => {
    expect(await refusal(db, run)).toBeNull()
  })
  const customer: Array<[string, () => Promise<unknown>, string]> = [['flytt', () => close(a, 'move_out'), 'terminated'], ['uppsägning', () => onRequest(a, 'customer', 'terminate'), 'terminated'], ['byte', () => onRequest(a, 'switch', 'archive'), 'cancelled'],
    ['ånger för kunden', () => decide(a, 'withdrawal', 'customer'), 'cancelled'], ['ånger för avtalet', () => decide(a, 'withdrawal', 'contract'), 'cancelled'], ['uppsägning på avtalet', () => event(a, 'terminated', { ended_by: 'customer' }), 'terminated'],
    ['byte på avtalet', () => event(a, 'terminated', { ended_by: 'switch' }), 'terminated'], ['leveransslut utan angiven orsak', () => event(a, 'terminated', { termination_reason: 'supply_end', termination_notice_date: new Date().toISOString() }), 'terminated']]
  it.each(customer)('kundens %s stoppas aldrig', async (_name, run, after) => {
    await gateOn()
    expect(await refusal(db, run)).toBeNull()
    expect((await contract(a)).status).toBe(after)
    // Beskedet gäller bara den kunden och bara i det anropet.
    expect(await refusal(db, () => archive(b))).toMatchObject({ code: 'GX168' })
  })
  it('en kund utan tecknat avtal får arkiveras, och ett testbolag avslutar som i dag', async () => {
    await gateOn()
    expect(await refusal(db, () => archive(invoiceTest))).toBeNull()
    await seed(db, `update customer_contracts set status='pending_signature',signed_at=null where id='${a.contract}'`)
    expect(await refusal(db, () => archive(a))).toBeNull()
    await signedDirectly(unproven)
    expect(await refusal(db, () => close(unproven))).toBeNull()
  })
  it('fel bolag, fel orsak och okänt sätt nekas när kunden vill sluta', async () => {
    await gateOn()
    expect(await refusal(db, () => onRequest(a, 'customer', 'archive', CLIENT_B))).toMatchObject({ message: 'customer_not_found_for_tenant' })
    for (const [endedBy, mode] of [['supplier', 'terminate'], [null, 'terminate'], ['customer', 'move_out']] as const)
      expect(await refusal(db, () => onRequest(a, endedBy, mode))).toMatchObject({ message: 'customer_lifecycle_payload_invalid' })
    expect((await contract(a)).status).toBe('signed')
  })
  it('fel bolag får samma nej som i dag och ingen väntande begäran', async () => {
    await gateOn()
    expect(await refusal(db, () => terminate(a, 'other', CLIENT_B))).toBeTruthy()
    expect(await waiting(a)).toEqual([])
  })
})

it('bara servern når funktionerna, och ingen når tabellen', async () => {
  const functions = ['gridex_new_business_wait_v1(uuid,uuid,uuid,text)', 'gridex_save_waiting_continuation_v1(uuid,uuid,jsonb)', 'gridex_finish_waiting_continuation_v1(uuid,uuid,text)', 'gridex_claim_waiting_new_business_v1(integer)',
    'gridex_release_waiting_new_business_v1(uuid,uuid)', 'gridex_finalize_customer_contract_signature_v2(text,text,text,text,boolean,text[],text)',
    'gridex_finalize_website_contract_signature(uuid,uuid,uuid,uuid,text,timestamptz,jsonb,jsonb,jsonb,text,text,text)',
    'gridex_end_customer_on_request_v1(uuid,uuid,uuid,text,text,text,date,text,boolean)', 'gridex_register_customer_lifecycle_decision_v1(uuid,uuid,uuid,text,text,uuid,timestamptz,text)',
    'gridex_record_supplier_termination_withdrawal_v3(uuid,uuid,uuid,timestamptz,timestamptz,timestamptz,text,text,date,text,date,text,text,uuid,text,boolean,date,text)']
  for (const f of functions) for (const role of ['anon', 'authenticated', 'service_role'])
    expect([f, role, await value(`select has_function_privilege($1,'public.'||$2,'execute') as value`, [role, f])]).toEqual([f, role, role === 'service_role'])
  for (const f of ['gridex_finalize_signature_before_new_business_v1', 'gridex_finalize_website_before_new_business_v1', 'gridex_record_supplier_termination_before_new_business_v1', 'gridex_register_customer_decision_before_new_business_v1'])
    expect(await value(`select bool_or(has_function_privilege(r,p.oid,'execute')) as value from pg_proc p,unnest(array['anon','authenticated','service_role']) r where p.proname=$1`, [f])).toBe(false)
  for (const role of ['anon', 'authenticated', 'service_role']) expect(await value(`select has_table_privilege($1,'gridex_ediel_readiness.waiting_new_business','select') as value`, [role])).toBe(false)
})

it('alla databasfunktioner som kan avsluta ett avtal är kända', async () => {
  // Kommer det en ny: avslutar den på bolagets vägnar ska den fråga new_business_hold_v1. Kundens och nätägarens vägar ska inte stoppas.
  const found = (await db.query<{ name: string }>(`select distinct n.nspname||'.'||p.proname as name from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where p.prosrc ~ 'gridex_record_customer_contract_event_v1\\s*\\(' and p.prosrc ~ '''(terminated|cancelled)''' order by 1`)).rows.map(row => row.name)
  expect(found).toEqual([
    // Stoppas av guard_customer_ending_v1.
    'public.gridex_archive_customer_v1', 'public.gridex_close_customer_lifecycle_v1',
    // Kundens flytt och byte.
    'public.gridex_end_customer_supply_v1',
    // Tecknar avtal. De avslutar inget.
    'public.gridex_finalize_admin_imported_signed_agreement_v1', 'public.gridex_finalize_customer_contract_signature_v1', 'public.gridex_finalize_signature_before_new_business_v1',
    'public.gridex_finalize_signature_before_record_retention_v1', 'public.gridex_prepare_signature_before_record_retention_v1',
    // Nås bara genom gridex_register_customer_lifecycle_decision_v1, som frågar först.
    'public.gridex_register_customer_decision_before_new_business_v1',
    // Leveransen har redan upphört.
    'public.gridex_supply_end_followup_v1',
  ])
})
