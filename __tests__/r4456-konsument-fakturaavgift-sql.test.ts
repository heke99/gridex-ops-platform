// r4456: 25.18
//
// Tre saker i hela databasschemat, med de riktiga funktionerna och triggrarna:
// 1. En konsument kan inte teckna ett avtal med fakturaavgift från den 1 januari 2027. Äldre avtal rörs inte.
// 2. En kund med ett bekräftat byte som inte har börjat avslutas inte av misstag, och bytet blir aldrig misslyckat.
// 3. Bolagets hänvisningar till fakturan sparas för rätt bolag och ändrar inga andra inställningar.
// Alla namn, nummer och adresser är påhittade.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { EARLIER_AGREEMENTS_SQL } from '@/scripts/helpers/native-fixture-company-identity'
import { applyForwardMigration } from './helpers/forwardMigration'
import { CLIENT_A, CLIENT_B, OUTSIDER, REGISTRAR, begin, createNewBusinessDatabase, refusal, rollback, seed } from './helpers/newBusinessGateDatabase'
import { importAgreement, prepareSigning, seedSignable, signOnline, signWebsite, type Signable } from './helpers/signableContractFixture'

let db: PGlite
let a: Signable, b: Signable
const value = async <T>(sql: string, params: unknown[] = []) => (await db.query<{ value: T }>(sql, params)).rows[0]?.value
const REFUSED = { code: '23514', message: 'consumer_contract_invoice_fee_not_allowed' }

beforeAll(async () => {
  db = await createNewBusinessDatabase()
  await prepareSigning(db)
  for (const name of ['20270120657001_confirmed_switch_never_failed', '20270120658001_confirmed_switch_before_customer_ending', '20270120658101_company_invoice_reference', '20270120658201_consumer_contract_without_invoice_fee']) await applyForwardMigration(db, name)
  await seed(db, `insert into permissions(key,name,is_active) values('switching.write','x',true),('billing.settings.manage','x',true) on conflict do nothing`)
  a = await seedSignable(db, 1000, CLIENT_A)
  b = await seedSignable(db, 2000, CLIENT_B)
}, 600_000)
afterAll(() => db?.close())
beforeEach(async () => { await begin(db); await db.query(`select set_config('request.jwt.claims','{"role":"service_role"}',true),set_config('request.jwt.claim.role','service_role',true)`) })
afterEach(() => rollback(db))

describe('fakturaavgift på konsumentavtal', () => {
  const fee = (t: Signable, amount: number, customerType = 'private') => seed(db, `update customer_contracts set invoice_fee_sek=${amount} where id='${t.contract}';
    update customers set customer_type='${customerType}' where id='${t.customer}'`)
  /** Samma spärr som i drift, men med en dag som redan har passerat. */
  const ruleFrom = async (day: string) => {
    const definition = await value<string>(`select pg_get_functiondef('public.gridex_consumer_invoice_fee_refused_v1(public.customer_contracts,timestamptz)'::regprocedure) as value`)
    expect(definition).toMatch(/DATE '\d{4}-\d\d-\d\d'/)
    await db.exec(definition.replace(/DATE '\d{4}-\d\d-\d\d'/, `DATE '${day}'`))
  }
  const status = (t: Signable) => value<string>('select status as value from customer_contracts where id=$1', [t.contract])

  it.each([
    ['2026-12-31T22:59:59Z', false], ['2026-12-31T23:00:00Z', true], ['2027-01-01T12:00:00Z', true], ['2027-06-01T00:00:00Z', true],
  ])('tecknat %s: stoppas = %s (svensk midnatt)', async (at, stopped) => {
    await fee(a, 19)
    expect(await value('select gridex_consumer_invoice_fee_refused_v1(c,$2) as value from customer_contracts c where id=$1', [a.contract, at])).toBe(stopped)
  })
  it('avgiften räknas också när den bara finns i det sparade priset, men inte en egen avgift för pappersfaktura', async () => {
    const read = () => value<boolean>(`select gridex_consumer_invoice_fee_refused_v1(c,'2027-02-01') as value from customer_contracts c where id=$1`, [a.contract])
    const price = (body: unknown) => seed(db, `update customer_contracts set invoice_fee_sek=null,price_snapshot='${JSON.stringify(body)}' where id='${a.contract}'`)
    await price({ invoiceFeeSek: 19 }); expect(await read()).toBe(true)
    await price({ price_components: [{ component_code: 'invoice_fee', amount: 12.5, unit: 'sek_invoice' }] }); expect(await read()).toBe(true)
    await price({ price_components: [{ component_code: 'paper_invoice', amount: 39, unit: 'sek_invoice' }, { component_code: 'invoice_fee', amount: 0 }] }); expect(await read()).toBe(false)
  })
  it.each(['business', 'association'])('kundtyp %s ändras inte', async type => {
    await fee(a, 19, type)
    expect(await value(`select gridex_consumer_invoice_fee_refused_v1(c,'2027-02-01') as value from customer_contracts c where id=$1`, [a.contract])).toBe(false)
  })
  it('länken, webben och inlagda papper nekas och inget blir tecknat', async () => {
    await fee(a, 19); await fee(b, 19); await ruleFrom('2020-01-01')
    expect(await refusal(db, () => signOnline(db, a))).toMatchObject(REFUSED)
    expect(await refusal(db, () => signWebsite(db, b))).toMatchObject(REFUSED)
    expect(await refusal(db, () => importAgreement(db, a, REGISTRAR))).toMatchObject(REFUSED)
    expect([await status(a), await status(b)]).toEqual(['pending_signature', 'pending_signature'])
  })
  it('ingen ny signeringslänk skapas för ett avtal som inte kan tecknas', async () => {
    await fee(a, 19); await ruleFrom('2020-01-01')
    // Bolagets e-post prövas i en egen trigger och ingår inte i provet.
    await db.exec('alter table customer_contract_signature_requests disable trigger customer_contract_signature_requests_email_readiness_tg')
    const link = () => db.query(`insert into customer_contract_signature_requests(company_id,customer_id,customer_contract_id,token_hash,expires_at,recipient_email)
      values($1,$2,$3,repeat('b',64),now()+interval '1 day','kund@prov.test')`, [a.company, a.customer, a.contract])
    expect(await refusal(db, link)).toMatchObject(REFUSED)
    expect(await value('select count(*)::int as value from customer_contract_signature_requests where customer_contract_id=$1', [a.contract])).toBe(1)
  })
  it('noll kronor går att teckna, och ett avtal tecknat före dagen går att läsa in', async () => {
    await fee(a, 0); await fee(b, 19)
    await ruleFrom('2026-12-02')
    await signOnline(db, a)
    expect(await status(a)).toBe('signed')
    // Dokumentet säger 2026-12-01, dagen före regeln.
    await importAgreement(db, b, REGISTRAR)
    expect(await status(b)).toBe('signed')
    expect(Number(await value('select invoice_fee_sek as value from customer_contracts where id=$1', [b.contract]))).toBe(19)
  })
  it('ett redan tecknat avtal med avgift ändras inte och kan aktiveras och avslutas', async () => {
    await fee(a, 19); await ruleFrom('2099-01-01')
    await signOnline(db, a)
    const before = await value('select to_jsonb(c) as value from customer_contracts c where id=$1', [a.contract])
    await ruleFrom('2020-01-01')
    expect(await value('select to_jsonb(c) as value from customer_contracts c where id=$1', [a.contract])).toEqual(before)
    // Aktivering och avslut har egna krav som är prövade för sig. Här provas bara den här spärren.
    await db.exec('alter table customer_contracts disable trigger user; alter table customer_contracts enable trigger zzz_consumer_invoice_fee')
    await db.query(`update customer_contracts set status='active' where id=$1`, [a.contract])
    await db.query(`update customer_contracts set status='terminated' where id=$1`, [a.contract])
    expect(await value(`select jsonb_build_array(status,invoice_fee_sek) as value from customer_contracts where id=$1`, [a.contract])).toEqual(['terminated', 19])
  })
  it('de lokala proven kan stå för äldre avtal utan att någon trigger stängs av', async () => {
    await fee(a, 19); await ruleFrom('2020-01-01')
    await db.exec(EARLIER_AGREEMENTS_SQL); await db.exec(EARLIER_AGREEMENTS_SQL)
    await signOnline(db, a)
    expect(await status(a)).toBe('signed')
    expect(await value(`select count(*)::int as value from pg_trigger where tgname='zzz_consumer_invoice_fee' and tgenabled='O'`)).toBe(2)
  })
})

describe('kundens avslut med ett bekräftat byte', () => {
  const SWITCH = '00000000-0000-4000-8000-000000009001', OTHER = '00000000-0000-4000-8000-000000009002'
  const addSwitch = (t: Signable, state: string, offset: number | null, id = SWITCH) => seed(db, `insert into supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,request_type,status,incoming_supplier_name,confirmed_start_date)
    values('${id}','${t.company}','${t.customer}','${t.site}','${t.meter}','switch','${state}','Prov',${offset === null ? 'null' : `(now() at time zone 'Europe/Stockholm')::date+(${offset})`})`)
  const switchStatus = (id = SWITCH) => value<string>('select status as value from supplier_switch_requests where id=$1', [id])
  const customer = (t: Signable) => value<string>('select status as value from customers where id=$1', [t.customer])
  const archive = (t: Signable) => value<Record<string, unknown>>('select gridex_archive_customer_v1($1,$2,$3,$4) as value', [t.company, t.customer, REGISTRAR, 'Prov'])
  const close = (t: Signable, mode: 'terminate' | 'move_out') => value('select gridex_close_customer_lifecycle_v1($1,$2,$3,$4,$5,$6,null,false) as value', [t.company, t.customer, REGISTRAR, mode, '2026-12-31', 'Prov'])
  const keep = (t: Signable, actor: string, reason: string, mode = 'archive') => value('select gridex_end_customer_keep_switch_v1($1,$2,$3,$4,null,$5,$6) as value', [t.company, t.customer, actor, reason, mode, 'Prov'])
  const cases = async () => (await db.query<{ company_id: string; customer_id: string; status: string; priority: string; metadata: Record<string, unknown> }>(`select * from customer_operation_tasks where task_type='confirmed_switch_customer_ended'`)).rows

  it.each([['accepted', 14], ['completed', 1], ['accepted', null], ['cancellation_requested', 14], ['cancellation_sent', 14]] as const)('%s med start om %s dagar stoppar avslutet och ändrar inget', async (state, offset) => {
    await addSwitch(a, state, offset)
    const before = await customer(a)
    for (const run of [() => archive(a), () => close(a, 'terminate'), () => close(a, 'move_out')]) {
      expect(await refusal(db, run)).toMatchObject({ code: '55000', message: 'customer_confirmed_switch_ahead', detail: expect.stringContaining(SWITCH) })
    }
    expect([await customer(a), await switchStatus()]).toEqual([before, state])
    expect(await cases()).toEqual([])
  })
  it('en behörig person avslutar med en orsak: bytet står kvar som bekräftat och får ett brådskande ärende', async () => {
    await addSwitch(a, 'accepted', 14); await addSwitch(b, 'accepted', 14, OTHER)
    await keep(a, REGISTRAR, 'Kunden finns inte längre.')
    expect([await customer(a), await switchStatus()]).toEqual(['archived', 'accepted'])
    expect(await cases()).toEqual([expect.objectContaining({ company_id: CLIENT_A, customer_id: a.customer, status: 'open', priority: 'critical',
      metadata: expect.objectContaining({ switchRequestId: SWITCH, reason: 'Kunden finns inte längre.' }) })])
    // Det andra bolagets kund och byte rörs inte, och undantaget gäller inte nästa avslut.
    expect(await switchStatus(OTHER)).toBe('accepted')
    expect(await refusal(db, () => archive(b))).toMatchObject({ message: 'customer_confirmed_switch_ahead' })
  })
  it('utan behörighet eller utan orsak går det inte', async () => {
    await addSwitch(a, 'accepted', 14)
    expect(await refusal(db, () => keep(a, OUTSIDER, 'Kunden finns inte längre.'))).toMatchObject({ code: '42501', message: 'customer_confirmed_switch_permission_denied' })
    expect(await refusal(db, () => keep(a, REGISTRAR, ' no '))).toMatchObject({ code: '22023' })
    expect(await switchStatus()).toBe('accepted')
  })
  it('en kund kan inte avslutas genom ett annat bolag', async () => {
    await addSwitch(a, 'accepted', 14)
    expect(await refusal(db, () => keep({ ...a, company: CLIENT_B }, REGISTRAR, 'Fel bolag i anropet.'))).toMatchObject({ code: 'P0002' })
    expect(await value('select gridex_confirmed_switch_ahead_v1($1,$2) as value', [CLIENT_B, a.customer])).toEqual([])
  })
  it('en påbörjad leverans avslutas på det vanliga sättet och bytet blir inte misslyckat', async () => {
    await addSwitch(a, 'completed', 0)
    await archive(a)
    expect([await customer(a), await switchStatus(), (await cases()).length]).toEqual(['archived', 'completed', 0])
  })
  it('ett byte som inte är bekräftat blir misslyckat som förut', async () => {
    await addSwitch(a, 'submitted', null)
    await archive(a)
    expect([await customer(a), await switchStatus()]).toEqual(['archived', 'failed'])
  })
  it('kundens ånger stoppas inte: bytet står kvar och får ett ärende', async () => {
    await addSwitch(a, 'accepted', 14)
    await db.query('select gridex_register_customer_lifecycle_decision_v1($1,$2,$3,$4,$5,null,now(),$6)', [a.company, a.customer, REGISTRAR, 'withdrawal', 'customer', 'Kunden ångrade sig'])
    expect([await switchStatus(), (await cases()).length]).toEqual(['accepted', 1])
  })
})

describe('bolagets hänvisningar till fakturan', () => {
  const reference = { information_url: 'https://prov.example.test/info', terms_url: 'https://prov.example.test/avtal', advice_contact: 'Rådgivningen, prov' }
  const save = (company: string, actor: string, revision: number, body: unknown = reference) => value<{ revision: number; changed: boolean }>('select gridex_save_company_invoice_reference_v1($1,$2,$3,$4) as value', [company, actor, revision, JSON.stringify(body)])
  const settings = (company: string) => value<Record<string, unknown>>('select billing_settings as value from companies where id=$1', [company])

  beforeEach(() => seed(db, `update companies set billing_settings='{"payment_terms_days":30}' where id in ('${CLIENT_A}','${CLIENT_B}')`))

  it('sparas för rätt bolag, med historik, utan att ändra andra inställningar', async () => {
    expect(await save(CLIENT_A, REGISTRAR, 0)).toEqual({ revision: 1, changed: true })
    expect(await save(CLIENT_A, REGISTRAR, 1)).toEqual({ revision: 1, changed: false })
    expect(await settings(CLIENT_A)).toMatchObject({ payment_terms_days: 30, invoice_reference: { ...reference, revision: 1 } })
    expect(await settings(CLIENT_B)).toEqual({ payment_terms_days: 30 })
    expect(await value(`select count(*)::int as value from audit_logs where action='invoice_reference_updated' and company_id=$1`, [CLIENT_A])).toBe(1)
  })
  it('nekar fel version, saknad behörighet och osäkra adresser', async () => {
    expect(await refusal(db, () => save(CLIENT_A, REGISTRAR, 4))).toMatchObject({ message: 'billing_settings_revision_conflict' })
    expect(await refusal(db, () => save(CLIENT_A, OUTSIDER, 0))).toMatchObject({ code: '42501' })
    expect(await refusal(db, () => save(CLIENT_A, REGISTRAR, 0, { ...reference, terms_url: 'http://prov.example.test' }))).toMatchObject({ code: '22023' })
    expect(await settings(CLIENT_A)).toEqual({ payment_terms_days: 30 })
  })
})
