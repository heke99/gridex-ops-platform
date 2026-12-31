// Beslut 2026-12-31: ångerns omfattning är densamma i appen (withdrawalScope.ts) och i databasen (withdrawal_place_v1).
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createDatabaseBefore } from './helpers/signingChainDatabase'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'
import { withVerifiedWithdrawalScope } from '@/lib/operations/withdrawalScope'
import type { CustomerCaseRow } from '@/lib/customer-cases/types'

let db: PGlite
const [company, other, customer, merged, neighbour, A, B, foreign, elsewhere, mergedSite, MA, MA2, MB, foreignPoint, KA, KA2, KB, foreignContract] = Array.from({ length: 18 }, () => randomUUID())
const seed = (sql: string) => db.exec(`set session_replication_role=replica;${sql};set session_replication_role=origin`)
/** Kundens fyra platser där ångern kan gälla: två avtal på samma mätpunkt, ett på grannmätpunkten och ett på en annan anläggning. */
const agreements = [['KA', KA, A, MA], ['KA2', KA2, A, MA], ['KM', randomUUID(), A, MA2], ['KB', KB, B, MB]] as const
beforeAll(async () => {
  db = await createDatabaseBefore('20270120679708')
  await prepareServiceRole(db)
  await seed([[company, '5560000001'], [other, '5560000002']].map(([id, org]) => `insert into companies(id,name,org_number,status,is_active) values('${id}','Prov ${org}','${org}','active',true)`).join(';')
    + ';' + [[customer, company, null], [merged, company, customer], [neighbour, company, null]].map(([id, owner, into]) => `insert into customers(id,company_id,email,merged_into_customer_id) values('${id}','${owner}','${id}@example.invalid',${into ? `'${into}'` : 'null'})`).join(';')
    + ';' + [[A, company, customer], [B, company, customer], [foreign, company, neighbour], [elsewhere, other, customer], [mergedSite, company, merged]].map(([id, owner, who]) => `insert into customer_sites(id,company_id,customer_id,site_name) values('${id}','${owner}','${who}','Prov')`).join(';')
    + ';' + [[MA, customer, A], [MA2, customer, A], [MB, customer, B], [foreignPoint, neighbour, foreign]].map(([id, who, site]) => `insert into metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id) values('${id}','${company}','${who}','${site}','${site}','${id}')`).join(';')
    + ';' + [...agreements.map(([, id, site, meter]) => [id, customer, site, meter]), [foreignContract, neighbour, foreign, foreignPoint]].map(([id, who, site, meter]) => `insert into customer_contracts(id,company_id,customer_id,site_id,metering_point_id,contract_name,status,created_at) values('${id}','${company}','${who}','${site}','${meter}','Prov','signed',now()-interval '1 day')`).join(';'))
}, 240000)
afterAll(async () => { await db?.close() })

const caseWith = (metadata: Record<string, unknown>) => ({ id: randomUUID(), company_id: company, customer_id: customer, case_type: 'withdrawal', customer_contract_id: null,
  site_id: A, metering_point_id: MA, metadata, created_at: new Date().toISOString() }) as unknown as CustomerCaseRow
/** Vilka av kundens avtal, och byten utan avtal på samma platser, som databasen räknar till ångern. */
async function database(work: CustomerCaseRow) {
  const covered = { agreements: [] as string[], switches: [] as string[] }
  for (const [name, id, site, meter] of agreements) {
    const [row] = (await db.query<{ a: boolean; s: boolean }>(`with w as (select jsonb_populate_record(null::customer_cases,$1::jsonb) w)
      select gridex_case_confirmation.withdrawal_covers_agreement_v1(w,$2) a,
        gridex_case_confirmation.withdrawal_covers_switch_v1(w,jsonb_populate_record(null::supplier_switch_requests,$3::jsonb)) s from w`,
    [JSON.stringify(work), id, JSON.stringify({ id: randomUUID(), company_id: company, customer_id: customer, site_id: site, metering_point_id: meter, contract_id: id, created_at: '2026-01-01' })])).rows
    if (row.a) covered.agreements.push(name)
    if (row.s) covered.switches.push(name)
  }
  return covered
}
/** Samma fråga till appen, med den prövade omfattningen. */
async function app(work: CustomerCaseRow) {
  const row = await withVerifiedWithdrawalScope(pgliteServiceClient(() => db) as never, work)
  return agreements.filter(([, id, site, meter]) => row.customer_contract_id ? row.customer_contract_id === id
    : row.metering_point_id ? row.metering_point_id === meter : row.site_id ? row.site_id === site : true).map(([name]) => name)
}
const all = ['KA', 'KA2', 'KM', 'KB']
const cases: [string, Record<string, unknown>, string[]][] = [
  ['ärendets anläggning', { scopeType: 'site', scopeId: A }, ['KA', 'KA2', 'KM']],
  ['en annan anläggning än ärendets', { scopeType: 'site', scopeId: B }, ['KB']],
  ['ärendets mätpunkt', { scopeType: 'metering_point', scopeId: MA }, ['KA', 'KA2']],
  ['en annan mätpunkt än ärendets', { scopeType: 'metering_point', scopeId: MB }, ['KB']],
  ['ett avtal bland två på samma mätpunkt', { scopeType: 'contract', scopeId: KA }, ['KA']],
  ['id med stora bokstäver och mellanslag', { scopeType: 'site', scopeId: ` ${B.toUpperCase()} ` }, ['KB']],
  ['anläggning på ett hopslaget kort', { scopeType: 'site', scopeId: mergedSite }, []],
  ['hela kunden', { scopeType: 'customer', scopeId: null }, all],
  ['inget val', {}, all],
  ['anläggning utan id', { scopeType: 'site' }, all],
  ['mätpunkt utan id', { scopeType: 'metering_point', scopeId: null }, all],
  ['avtal utan id', { scopeType: 'contract' }, all],
  ['ogiltigt id', { scopeType: 'site', scopeId: 'anl-1' }, all],
  ['okänt id', { scopeType: 'site', scopeId: randomUUID() }, all],
  ['en annan kunds anläggning', { scopeType: 'site', scopeId: foreign }, all],
  ['en annan kunds mätpunkt', { scopeType: 'metering_point', scopeId: foreignPoint }, all],
  ['en annan kunds avtal', { scopeType: 'contract', scopeId: foreignContract }, all],
  ['ett annat bolags anläggning', { scopeType: 'site', scopeId: elsewhere }, all],
  ['en mätpunkt som anges som anläggning', { scopeType: 'site', scopeId: MB }, all],
]
it('före ändringen: databasen läser ärendets egen plats när id saknas och stoppar inget för ett främmande id', async () => {
  expect((await database(caseWith({ scopeType: 'site' }))).agreements).toEqual(['KA', 'KA2', 'KM'])
  expect((await database(caseWith({ scopeType: 'site', scopeId: foreign }))).agreements).toEqual([])
  await db.exec(readFileSync('supabase/migrations/20270120679708_withdrawal_verified_scope.sql', 'utf8'))
})
describe('samma svar i appen och databasen', () => {
  it.each(cases)('%s', async (_, metadata, expected) => {
    const work = caseWith(metadata), covered = await database(work)
    expect(covered).toEqual({ agreements: expected, switches: expected })
    expect(await app(work)).toEqual(expected)
  })
})
