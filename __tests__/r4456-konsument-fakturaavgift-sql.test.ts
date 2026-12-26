// r4456: 25.18
//
// Tre saker i hela databasschemat, med de riktiga funktionerna och triggrarna:
// 1. Ingen elanvändare kan teckna ett avtal med avgift för fakturan, inte heller på papper. Äldre avtal rörs inte.
// 2. En kund med ett bekräftat byte som inte har börjat avslutas inte av misstag, och bytet blir aldrig misslyckat.
// 3. Bolagets hänvisningar till fakturan sparas för rätt bolag och ändrar inga andra inställningar.
// Alla namn, nummer och adresser är påhittade.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { SUSPEND_INVOICE_FEE_RULE_SQL, restoreInvoiceFeeRuleSql } from '@/scripts/helpers/native-fixture-company-identity'
import { isInvoiceFeeComponent } from '@/lib/customer-contracts/invoiceFeeRule'
import { commercialComponentAsPriceComponent, type CommercialPriceComponent } from '@/lib/pricing/commercialModel'
import { normalizePriceComponent } from '@/lib/pricing/snapshotComponents'
import { applyForwardMigration } from './helpers/forwardMigration'
import { CLIENT_A, CLIENT_B, OUTSIDER, REGISTRAR, begin, createNewBusinessDatabase, refusal, rollback, seed } from './helpers/newBusinessGateDatabase'
import { importAgreement, prepareSigning, seedSignable, signOnline, signWebsite, type Signable } from './helpers/signableContractFixture'

let db: PGlite
let a: Signable, b: Signable
const value = async <T>(sql: string, params: unknown[] = []) => (await db.query<{ value: T }>(sql, params)).rows[0]?.value
/** Rader som är, och inte är, en avgift för fakturan. */
const FEE_ROWS: Array<[Record<string, unknown>, boolean]> = [
  [{ component_code: 'invoice_fee' }, true], [{ component_type: 'invoice_administration_fee' }, true], [{ metadata: { component_key: 'invoice_fee' } }, true],
  [{ component_code: 'extra_1', customer_name: 'Pappersfaktura' }, true], [{ label: 'Avgift för pappersfaktura' }, true], [{ label: 'Faktureringsavgift' }, true],
  [{ label: 'Fakturaadministrationsavgift' }, true], [{ label: 'Aviavgift' }, true], [{ component_code: 'extra_2', customer_name: 'Utskick', conditions: { invoice_delivery_methods: ['paper'] } }, true],
  [{ label: 'Påminnelseavgift faktura' }, false], [{ label: 'Avgift för kravbrev' }, false], [{ component_code: 'reminder_fee', name: 'Avgift' }, false],
  [{ component_code: 'monthly_fee', name: 'Månadsavgift' }, false], [{ component_type: 'admin_fee', name: 'Administrationsavgift', unit: 'sek_invoice' }, false],
  [{ customer_name: 'Tillval', conditions: { invoice_delivery_methods: ['email', 'paper'] } }, false], [{}, false],
  // Namnet avgör inte när koden eller typen är en annan känd avgift, eller när namnet säger månadsavgift.
  [{ component_code: 'monthly_fee', name: 'Månadsavgift inkl. fakturaavgift' }, false], [{ component_type: 'fixed_monthly_fee', name: 'Månadsavgift, pappersfaktura ingår' }, false],
  [{ component_code: 'extra_3', component_type: 'addon', customer_name: 'Månadsavgift inkl. fakturaavgift' }, false], [{ componentType: 'fixed_monthly_fee', name: 'Fast avgift, faktura per e-post ingår, ingen fakturaavgift' }, false],
  [{ component_code: 'start_fee', name: 'Startavgift, pappersfaktura ingår' }, false], [{ component_code: 'variable_fee', name: 'Rörlig avgift inkl. fakturaavgift' }, false],
  // Koden säger faktura också när typen är en annan, och en avgift som bara gäller på papper är en avgift för fakturan.
  [{ component_code: 'paper_invoice', component_type: 'fixed_monthly_fee', name: 'Utskick' }, true], [{ component_code: 'extra_4', component_type: 'fixed_monthly_fee', customer_name: 'Månadsavgift', conditions: { invoice_delivery_methods: ['paper'] } }, true],
  [{ component_type: 'admin_fee', name: 'Fakturaadministrationsavgift' }, true],
  // Villkor och kundens namn ligger i metadata på frysta rader.
  [{ name: 'Utskick', metadata: { component_code: 'extra_2', conditions: { invoice_delivery_methods: ['paper'] } } }, true], [{ name: 'Utskick', metadata: { customer_name: 'Pappersfaktura' } }, true],
  [{ name: 'Utskick', metadata: { conditions: { invoice_delivery_methods: ['email', 'paper'] } } }, false], [{ name: 'Påminnelse', metadata: { conditions: { invoice_delivery_methods: ['paper'] } } }, false],
  // En månadsavgift för själva pappersfakturan är en avgift för fakturan. En månadsavgift där fakturan ingår är det inte.
  [{ component_code: 'extra_6', component_type: 'addon', customer_name: 'Månadsavgift för pappersfaktura' }, true], [{ component_code: 'monthly_fee', name: 'Månadsavgift för pappersfaktura' }, true],
  [{ component_type: 'fixed_monthly_fee', name: 'Månadsavgift pappersfaktura' }, true], [{ label: 'Månadsavgift för faktura på papper' }, true], [{ label: 'Pappersfaktura, månadsavgift' }, true],
  [{ component_code: 'monthly_fee', name: 'Månadsavgift (pappersfaktura ingår)' }, false], [{ component_code: 'monthly_fee', name: 'Månadsavgift för elavtalet, pappersfaktura ingår' }, false],
  [{ component_code: 'monthly_fee', name: 'Månadsavgift inkl. pappersfaktura' }, false], [{ component_type: 'fixed_monthly_fee', name: 'Månadsavgift för elhandel' }, false],
  ...['Månadsavgift för pappersfaktura (ingår)', 'Månadsavgift för pappersfaktura är inkluderad', 'Månadsavgift för pappersfakturan ingår', 'Månadsavgift (pappersfaktura 0 kr)', 'Månadsavgift, pappersfaktura 0,00 kr', 'Månadsavgift (pappersfaktura utan kostnad)']
    .flatMap((name): Array<[Record<string, unknown>, boolean]> => [[{ component_code: 'monthly_fee', name }, false], [{ component_code: 'extra_7', component_type: 'addon', customer_name: name }, false]]),
  [{ component_code: 'extra_8', component_type: 'addon', customer_name: 'Månadsavgift för pappersfaktura 10 kr' }, true],
  // 25.23c: "inkl." och "utan" räknas bara när de gäller fakturan, och "ingår ej" är en avgift.
  ...['Månadsavgift för pappersfaktura (inkl. moms)', 'Månadsavgift för pappersfaktura – inkl. moms', 'Månadsavgift för pappersfaktura (utan moms)', 'Månadsavgift för pappersfaktura (ingår ej)', 'Månadsavgift för pappersfaktura inkl. moms',
    'Månadsavgift för pappersfaktura ingår inte', 'Månadsavgift för faktura på papper, inklusive 25 % moms', 'Månadsavgift för pappersfaktura exkl. moms', 'Månadsavgift för pappersfaktura är inkluderad ej', 'Månadsavgift för pappersfaktura inkl. porto', 'Månadsavgift pappersfaktura (moms ingår)']
    .flatMap((name): Array<[Record<string, unknown>, boolean]> => [[{ component_code: 'monthly_fee', name }, true], [{ component_code: 'extra_9', component_type: 'addon', customer_name: name }, true]]),
  // 25.23d: fakturan med andra ord. Koden är en annan, namnet avgör.
  ...['Månadsavgift för e-faktura', 'Månadsavgift för faktura', 'Månadsavgift för fakturan', 'Månadsavgift för elektronisk faktura', 'Månadsavgift för varje faktura', 'Månadsavgift för att få e-faktura', 'Månadsavgift för faktura per e-post',
    'Månadsavgift för varje pappersfaktura', 'Månadsavgift för din pappersfaktura', 'Månadsavgift för utskickad pappersfaktura', 'Månadsavgift för varje utskickad pappersfaktura', 'Manadsavgift för e-faktura, 10 kr', 'Månadsavgift för e-faktura (inkl. moms)', 'Månadsavgift för faktura ingår ej']
    .flatMap((name): Array<[Record<string, unknown>, boolean]> => [[{ component_code: 'monthly_fee', name }, true], [{ component_code: 'extra_9', component_type: 'addon', customer_name: name }, true]]),
  ...['Månadsavgift', 'Månadsavgift, faktureras månadsvis', 'Månadsavgift för el, faktureras månadsvis', 'Månadsavgift som faktureras varje månad', 'Månadsavgift för fakturerad period', 'Månadsavgift för elavtal, e-faktura ingår', 'Månadsavgift (e-faktura ingår)', 'Månadsavgift för e-faktura ingår', 'Månadsavgift för varje pappersfaktura ingår',
    'Månadsavgift för faktura på papper ingår', 'Månadsavgift för faktura per e-post ingår', 'Månadsavgift för e-faktura 0 kr', 'Månadsavgift för kund med e-faktura', 'Månadsavgift för avtal utan faktura på papper']
    .flatMap((name): Array<[Record<string, unknown>, boolean]> => [[{ component_code: 'monthly_fee', name }, false], [{ component_code: 'extra_9', component_type: 'addon', customer_name: name }, false]]),
  [{ component_code: 'monthly_fee', name: 'Pappersfaktura ingår' }, false], [{ component_code: 'extra_9', component_type: 'addon', customer_name: 'Avgift för e-faktura' }, true],
  ...['Månadsavgift (pappersfaktura inkl.)', 'Månadsavgift, pappersfaktura ingår', 'Månadsavgift – pappersfaktura inkluderas', 'Månadsavgift för pappersfaktura utan extra kostnad', 'Månadsavgift (pappersfaktura ingår) inkl. moms', 'Månadsavgift inkl. moms, pappersfaktura ingår', 'Månadsavgift (pappersfaktura ingår ej)', 'Månadsavgift – pappersfaktura är inte inkluderad']
    .flatMap((name): Array<[Record<string, unknown>, boolean]> => [[{ component_code: 'monthly_fee', name }, false], [{ component_code: 'extra_9', component_type: 'addon', customer_name: name }, false]]),
  // 25.23e: "faktureras" och "på slutfakturan" säger hur en avgift tas ut. Fakturan som avgiften gäller stoppas som förut.
  ...['Startavgift för ny kund faktureras en gång', 'Avgift för tilläggstjänst faktureras månadsvis', 'Brytavgift för avtal på slutfakturan', 'Avgift för flytt faktureras på nästa faktura', 'Avgift för flytt på nästa faktura', 'Avgift för fakturerad period',
    'Avgift för avläsning vid slutfaktura', 'Avgift för ny kund fakturerades i januari', 'Avgift för tilläggstjänst faktureras med e-faktura'].map((customer_name): [Record<string, unknown>, boolean] => [{ component_code: 'extra_9', component_type: 'addon', customer_name }, false]),
  ...['Avgift för faktura', 'Avgift för varje faktura', 'Avgift för slutfakturan', 'Avgift för fakturering', 'Avgift för att fakturera dig', 'Avgift för fakturahantering', 'Avgift för din faktura faktureras månadsvis', 'Avgift för e-faktura faktureras på slutfakturan', 'Avgift för kopia på faktura',
    'Avgift för utskick av faktura', 'Avgift för utskick på papper av faktura', 'Avgift för faktura på papper', 'Avgift för pappersfaktura på slutfakturan'].map((customer_name): [Record<string, unknown>, boolean] => [{ component_code: 'extra_9', component_type: 'addon', customer_name }, true]),
  // Två namn på samma rad läses inte ihop till ett nytt ord, men ett delat namn är fortfarande en fakturaavgift.
  [{ name: 'Avgift för flytt på nästa faktura', customer_name: 'Avgift för flytt på nästa faktura' }, false], [{ name: 'Rad på fakturan', customer_name: 'Avgift för ny kund faktureras en gång' }, false],
  [{ name: 'Faktura', label: 'Avgift' }, true], [{ name: 'E-faktura', label: 'Administrationsavgift' }, true], [{ name: 'Avgift för utskick av', label: 'Faktura' }, true],
  // En rabatt är ingen avgift.
  [{ component_code: 'extra_5', component_type: 'discount', customer_name: 'Rabatt utan pappersfaktura' }, false], [{ calculation_type: 'discount_fixed', name: 'Rabatt på fakturaavgift' }, false],
  [{ calculationType: 'discount_per_kwh', name: 'Fakturaavgift, avdrag' }, false],
]
/** Tillägget som mallen sparar det, så att det går att göra om på samma sätt som i en offert och på en faktura. */
const addon = (row: Record<string, unknown>) => ({
  component_reference: 'extra_ref_1', component_code: 'extra_1', component_type: 'addon', customer_name: 'Tillval', invoice_line_name: null, amount: 39, unit: 'sek_invoice', ...row,
}) as unknown as CommercialPriceComponent
const remade = (row: Record<string, unknown>) => commercialComponentAsPriceComponent(addon(row), { selected: true, selectionSource: 'customer', eligible: true, siteCount: 1, invoiceDeliveryMethod: 'paper' })
const frozen = (row: Record<string, unknown>) => normalizePriceComponent({ name: 'Rad', component_type: 'addon', calculation_type: 'fixed_once', amount: 39, unit: 'sek_invoice', ...row })
const REFUSED = { code: '23514', message: 'consumer_contract_invoice_fee_not_allowed' }

beforeAll(async () => {
  db = await createNewBusinessDatabase()
  await prepareSigning(db)
  for (const name of ['20270120655201_confirmed_switch_never_failed', '20270120655301_confirmed_switch_before_customer_ending', '20270120655401_company_invoice_reference', '20270120655501_consumer_contract_without_invoice_fee', '20270120655801_no_invoice_fee_for_any_customer', '20270120670201_monthly_fee_for_any_invoice', '20270120676101_fee_billed_on_invoice']) await applyForwardMigration(db, name)
  await seed(db, `insert into permissions(key,name,is_active) values('switching.write','x',true),('billing.settings.manage','x',true) on conflict do nothing`)
  a = await seedSignable(db, 1000, CLIENT_A)
  b = await seedSignable(db, 2000, CLIENT_B)
}, 600_000)
afterAll(() => db?.close())
beforeEach(async () => { await begin(db); await db.query(`select set_config('request.jwt.claims','{"role":"service_role"}',true),set_config('request.jwt.claim.role','service_role',true)`) })
afterEach(() => rollback(db))

describe('fakturaavgift på elavtal', () => {
  const fee = (t: Signable, amount: number, customerType = 'private') => seed(db, `update customer_contracts set invoice_fee_sek=${amount} where id='${t.contract}';
    update customers set customer_type='${customerType}' where id='${t.customer}'`)
  const refused = (t: Signable, at = 'now()') => value<boolean>(`select gridex_consumer_invoice_fee_refused_v1(c,${at}) as value from customer_contracts c where id=$1`, [t.contract])
  const today = () => value<string>(`select (now() at time zone 'Europe/Stockholm')::date::text as value`)
  const status = (t: Signable) => value<string>('select status as value from customer_contracts where id=$1', [t.contract])

  it('dagen räknas i svensk tid: ett avtal från i dag nekas, ett från i går är ett äldre avtal', async () => {
    await fee(a, 19)
    const midnight = `((now() at time zone 'Europe/Stockholm')::date::timestamp at time zone 'Europe/Stockholm')`
    expect([await refused(a, `${midnight}-interval '1 microsecond'`), await refused(a, midnight), await refused(a), await refused(a, 'null')]).toEqual([false, true, true, true])
  })
  it.each(['private', 'business', 'association'])('gäller kundtyp %s', async type => {
    await fee(a, 19, type); expect(await refused(a)).toBe(true)
    await fee(a, 0, type); expect(await refused(a)).toBe(false)
  })
  it('produktionsavtal berörs inte', async () => {
    await fee(a, 19)
    expect(await value(`select gridex_consumer_invoice_fee_refused_v1(jsonb_populate_record(c,'{"energy_direction":"production"}'),now()) as value from customer_contracts c where id=$1`, [a.contract])).toBe(false)
  })
  it('avgiften hittas också i det sparade priset och bland övriga avgifter, även för papper', async () => {
    const price = (body: unknown, lines: unknown[] = []) => seed(db, `update customer_contracts set invoice_fee_sek=null,price_snapshot='${JSON.stringify(body)}',optional_fee_lines='${JSON.stringify(lines)}' where id='${a.contract}'`)
    await price({ invoiceFeeSek: 19 }); expect(await refused(a)).toBe(true)
    await price({ price_components: [{ component_code: 'invoice_fee', amount: 12.5, unit: 'sek_invoice' }] }); expect(await refused(a)).toBe(true)
    await price({ price_components: [{ component_code: 'paper_invoice', amount: 39 }, { component_code: 'invoice_fee', amount: 0 }] }); expect(await refused(a)).toBe(true)
    await price({}, [{ label: 'Pappersfaktura', amount: 39, unit: 'sek_invoice' }]); expect(await refused(a)).toBe(true)
    await price({}, [{ label: 'Pappersfaktura', amount: 0 }, { label: 'Påminnelseavgift', amount: 60 }]); expect(await refused(a)).toBe(false)
    await price({ price_components: [{ component_code: 'paper_invoice', amount: 39, selected: false }] }); expect(await refused(a)).toBe(false)
  })
  it.each(FEE_ROWS)('databasen och prismotorn läser raden lika: %j', async (row, isFee) => {
    expect(await value('select gridex_is_invoice_fee_component_v1($1::jsonb) as value', [JSON.stringify(row)])).toBe(isFee)
    expect(isInvoiceFeeComponent(row)).toBe(isFee)
  })
  it.each(FEE_ROWS.filter(([row]) => 'customer_name' in row || 'conditions' in row))('raden läses lika när den har gjorts om för offert och faktura: %j', async (row, isFee) => {
    const sql = (value: unknown) => value === null ? null : db.query<{ value: boolean }>('select gridex_is_invoice_fee_component_v1($1::jsonb) as value', [JSON.stringify(value)]).then(read => read.rows[0].value)
    const offered = remade({ ...row, invoice_line_name: 'Rad på fakturan' }), billed = frozen(row)
    expect([isInvoiceFeeComponent(offered), await sql(offered)]).toEqual([isFee, isFee])
    expect([isInvoiceFeeComponent(billed), await sql(billed)]).toEqual([isFee, isFee])
  })
  describe('databasen och prismotorn läser 12 000 slumpade namn lika', () => {
    // Fast frö, så att ett fel går att köra om.
    let state = 2523
    const pick = <T>(items: readonly T[]): T => { state = (state * 1103515245 + 12345) % 2147483648; return items[state % items.length] }
    const first = ['Månadsavgift', 'Manadsavgift', 'månadsavgift inkl. moms', 'Avgift', 'Pappersfaktura', 'Rabatt'], link = [' för ', ' för en ', ' för att få ', ' för varje ', ' för din ', ' för utskickad ', ' för varje utskickad ', ' för tillägg ', ' för tillägg på nästa ', ' ', ', ', ' (', ': ', ' – ', '- ', '']
    const paper = ['pappersfaktura', 'pappersfakturan', 'pappersfakturor', 'faktura på papper', 'elavtalet', 'e-faktura', 'faktura', 'fakturan', 'elektronisk faktura', 'faktura per e-post', 'faktureras månadsvis', 'fakturerad el', 'ny kund faktureras en gång', 'avtal på slutfakturan', 'kopia på faktura', 'fakturering'], gap = [' ', ', ', ' (', ' – ', ' är ', ': ', '']
    const tail = ['ingår', 'ingår ej', 'ingår inte', 'ingår i priset', 'inkl', 'inkl.', 'inkl. moms', 'inklusive moms', 'inkluderad', 'inkluderad inte', 'inkluderas', 'utan moms', 'utan kostnad', 'utan extra avgift', 'gratis', 'kostnadsfri', '0 kr', '0,00 kr', '0,50 kr', '10 kr', 'moms ingår', '']
    const end = ['', ')', '), inkl. moms', ', 49 kr', ' månadsavgift', ' inkl. moms']
    const names = Array.from({ length: 12000 }, () => pick(first) + pick(link) + pick(paper) + pick(gap) + pick(tail) + pick(end))
    // Dela först efter lottningen så att alla delar följer samma talföljd.
    it.each(Array.from({ length: 12 }, (_, i) => i + 1))('del %i av 12', async part => {
      const batch = names.slice((part - 1) * 1000, part * 1000)
      const read = await db.query<{ name: string; fee: boolean }>(`select name, gridex_is_invoice_fee_component_v1(jsonb_build_object('name', name)) as fee from unnest($1::text[]) with ordinality t(name, pos) order by pos`, [batch])
      expect(read.rows).toHaveLength(1000)
      expect(read.rows.map(row => row.name)).toEqual(batch)
      expect(read.rows.filter(row => row.fee !== isInvoiceFeeComponent({ name: row.name }))).toEqual([])
      expect(new Set(read.rows.map(row => row.fee)).size).toBe(2)
    })
  })
  it('en äldre fryst rad utan villkor slås upp i avtalets mall, i samma bolag', async () => {
    const rows = [{ name: 'Utskick', component_type: 'addon', amount: 39, metadata: { component_reference: 'extra_ref_1', component_code: 'extra_1' } }]
    const version = '00000000-0000-4000-8000-000000009102'
    const template = (company: string) => seed(db, `delete from price_components where price_plan_version_id='${version}';
      insert into price_components(company_id,price_plan_version_id,component_type,name,calculation_type,amount,unit,component_reference,component_code,conditions)
      values('${company}','${version}','addon','Utskick','per_invoice',39,'sek_invoice','extra_ref_1','extra_1','{"invoice_delivery_methods":["paper"]}')`)
    await seed(db, `update customer_contracts set invoice_fee_sek=0,price_plan_version_id='${version}',price_snapshot='${JSON.stringify({ price_components: rows })}' where id='${a.contract}'`)
    expect(await refused(a)).toBe(false)
    await template(b.company); expect(await refused(a)).toBe(false)
    await template(a.company); expect(await refused(a)).toBe(true)
  })
  it('nekar signering när avgiften beskrivs i två fält', async () => {
    await seed(db, `update customer_contracts set invoice_fee_sek=0,optional_fee_lines='[{"label":"Avgift för","invoice_line_name":"e-faktura","amount":27}]' where id='${a.contract}'`)
    expect(await refusal(db, () => signOnline(db, a))).toMatchObject(REFUSED)
    expect(await status(a)).toBe('pending_signature')
  })
  it('länken, webben och inlagda papper från i dag nekas och inget blir tecknat', async () => {
    await fee(a, 19); await fee(b, 19)
    expect(await refusal(db, () => signOnline(db, a))).toMatchObject(REFUSED)
    const now = await value<string>(`select to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as value`)
    expect(await refusal(db, () => signWebsite(db, b, now))).toMatchObject(REFUSED)
    const day = await today()
    expect(await refusal(db, () => importAgreement(db, a, REGISTRAR, 'd'.repeat(64), day))).toMatchObject(REFUSED)
    expect([await status(a), await status(b)]).toEqual(['pending_signature', 'pending_signature'])
  })
  it('ingen ny signeringslänk skapas för ett avtal som inte kan tecknas', async () => {
    await fee(a, 19)
    // Bolagets e-post prövas i en egen trigger och ingår inte i provet.
    await db.exec('alter table customer_contract_signature_requests disable trigger customer_contract_signature_requests_email_readiness_tg')
    const link = () => db.query(`insert into customer_contract_signature_requests(company_id,customer_id,customer_contract_id,token_hash,expires_at,recipient_email)
      values($1,$2,$3,repeat('b',64),now()+interval '1 day','kund@prov.test')`, [a.company, a.customer, a.contract])
    expect(await refusal(db, link)).toMatchObject(REFUSED)
    expect(await value('select count(*)::int as value from customer_contract_signature_requests where customer_contract_id=$1', [a.contract])).toBe(1)
  })
  it('noll kronor går att teckna, och ett äldre avtal går att läsa in med sin avgiftsrad kvar', async () => {
    await fee(a, 0); await fee(b, 19)
    await signOnline(db, a)
    expect(await status(a)).toBe('signed')
    // Dokumentet är från 2026-12-01.
    await importAgreement(db, b, REGISTRAR)
    expect(await status(b)).toBe('signed')
    expect(Number(await value('select invoice_fee_sek as value from customer_contracts where id=$1', [b.contract]))).toBe(19)
  })
  it('ett redan tecknat avtal med avgift ändras inte och kan aktiveras och avslutas', async () => {
    await fee(b, 19)
    await importAgreement(db, b, REGISTRAR)
    // Aktivering och avslut har egna krav som är prövade för sig. Här provas bara den här spärren.
    await db.exec('alter table customer_contracts disable trigger user; alter table customer_contracts enable trigger zzz_consumer_invoice_fee')
    await db.query(`update customer_contracts set status='active' where id=$1`, [b.contract])
    await db.query(`update customer_contracts set status='terminated' where id=$1`, [b.contract])
    expect(await value(`select jsonb_build_array(status,invoice_fee_sek) as value from customer_contracts where id=$1`, [b.contract])).toEqual(['terminated', 19])
  })
  it('de lokala proven kan stå för äldre avtal, och regeln är exakt tillbaka när avtalet är tecknat', async () => {
    // Provet har redan en transaktion.
    const run = async (sql: string) => (await db.exec(sql.replace(/^BEGIN;/, '').replace(/COMMIT;$/, ''))).flatMap(result => result.rows as Array<{ to_jsonb: unknown }>).at(-1)?.to_jsonb
    const rule = () => value(`select jsonb_build_array(p.oid::text,pg_get_functiondef(p.oid),p.proacl::text,p.proowner::text,p.proconfig) as value from pg_proc p where p.proname='gridex_consumer_invoice_fee_refused_v1'`)
    await fee(a, 19); await fee(b, 19)
    const before = await rule()
    const definition = await run(SUSPEND_INVOICE_FEE_RULE_SQL)
    expect(definition).toContain('gridex_contract_invoice_fee_v1(p_contract) > 0')
    // Den som kommer medan regeln är av får inget att spara och väntar.
    expect(await run(SUSPEND_INVOICE_FEE_RULE_SQL)).toBeNull()
    await signOnline(db, a)
    expect(await status(a)).toBe('signed')
    expect(await run(restoreInvoiceFeeRuleSql(definition as string))).toBe(true)
    expect(await rule()).toEqual(before)
    expect(await value(`select count(*)::int as value from pg_trigger where tgname='zzz_consumer_invoice_fee' and tgenabled='O'`)).toBe(2)
    expect([await refused(a), await refused(b)]).toEqual([true, true])
    expect(await refusal(db, () => signOnline(db, b))).toMatchObject(REFUSED)
  })
  it('de nya funktionerna kan inte köras utifrån', async () => {
    expect(await value(`select bool_or(has_function_privilege(r,p.oid,'execute')) as value from pg_proc p,unnest(ARRAY['anon','authenticated','service_role']) r
      where p.proname in ('gridex_is_invoice_fee_component_v1','gridex_contract_invoice_fee_v1','gridex_consumer_invoice_fee_refused_v1','gridex_guard_consumer_invoice_fee_v1')`)).toBe(false)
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
