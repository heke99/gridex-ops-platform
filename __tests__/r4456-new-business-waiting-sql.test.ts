// r4456: NY.68, R5.18
//
// Nya avtal och bolagets uppsägningar väntar utan godkänt aktörstest. Proven kör de riktiga funktionerna och
// triggrarna i hela databasschemat. Spärren slås på med samma funktion som plattformen har.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { CLIENT_A, CLIENT_B, GRIDEX, REGISTRAR, approveFully, begin, createNewBusinessDatabase, refusal, rollback, seed, setGate, uid } from './helpers/newBusinessGateDatabase'
import { importAgreement, prepareSigning, seedSignable, signOnline, signWebsite, tokenHash, terminate as endBySupplier, type Reply, type Signable } from './helpers/signableContractFixture'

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
  await seed(db, `insert into companies(id,name,status,is_active,lifecycle_status) values ('${TEST_COMPANY}','Testmiljö','active',true,'active')`)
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
  it.each([['other', 'contract_terminate_by_company', 'Uppsägningen väntar på godkänt aktörstest'], ['rescission', 'contract_rescind_by_company', 'Hävningen väntar på godkänt aktörstest']])('%s sparas och väntar', async (kind, action, title) => {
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
    'gridex_record_supplier_termination_withdrawal_v3(uuid,uuid,uuid,timestamptz,timestamptz,timestamptz,text,text,date,text,date,text,text,uuid,text,boolean,date,text)']
  for (const f of functions) for (const role of ['anon', 'authenticated', 'service_role'])
    expect([f, role, await value(`select has_function_privilege($1,'public.'||$2,'execute') as value`, [role, f])]).toEqual([f, role, role === 'service_role'])
  for (const f of ['gridex_finalize_signature_before_new_business_v1', 'gridex_finalize_website_before_new_business_v1', 'gridex_record_supplier_termination_before_new_business_v1'])
    expect(await value(`select bool_or(has_function_privilege(r,p.oid,'execute')) as value from pg_proc p,unnest(array['anon','authenticated','service_role']) r where p.proname=$1`, [f])).toBe(false)
  for (const role of ['anon', 'authenticated', 'service_role']) expect(await value(`select has_table_privilege($1,'gridex_ediel_readiness.waiting_new_business','select') as value`, [role])).toBe(false)
})
