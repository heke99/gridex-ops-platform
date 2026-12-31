// r4456: 4.1
// ediel-rule: PRODAT-VERSION-SAND, PRODAT-VERSION-MOTTAG
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { editionDataHash, editionHash, getRule, periodAt } from '@/lib/ediel/rules/registry'
import { edielSendVersion, prodatInboundVersionRule, resolveAuthoritativeEdielGuide } from '@/lib/ediel/rulebook/guideRegistry'
import { RULE_EDITION_MIGRATIONS, ruleEditionBlock } from './helpers/smodeDb'

// The SQL register is shared. Only edition data is loaded, without any tenant activation.
const db = new PGlite()
beforeAll(async () => {
  await db.exec('create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls')
  for (const migration of RULE_EDITION_MIGRATIONS) await db.exec(readFileSync(migration, 'utf8'))
  for (const name of [
    '20261230600000_energy_sharing_v_requests',
    '20261230700000_ediel_rule_edition_termination_notice',
    '20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient',
    '20270120679144_ediel_rule_edition_utilts_agreement',
    '20270120679302_ediel_rule_edition_utilts_header',
  ]) await db.exec(ruleEditionBlock(readFileSync(`supabase/migrations/${name}.sql`, 'utf8')))
  await db.exec('set role service_role; set default_transaction_read_only = on')
}, 60_000)
afterAll(async () => { await db.close() })

type Versions = { outbound: string[]; inbound: string[]; guide: string; matrix: string }
async function versions(at: string) {
  return (await db.query<Versions>(`
    select gridex_ediel_rules.param('PRODAT-VERSION-SAND','versioner',$1) outbound,
           gridex_ediel_rules.param('PRODAT-VERSION-MOTTAG','versioner',$1) inbound,
           gridex_ediel_rules.param('PRODAT-VERSION-SAND','anvisning',$1) guide,
           gridex_ediel_rules.param('PRODAT-VERSION-SAND','faltmatris',$1) matrix`, [at])).rows[0]
}

it('reads the same published edition and version periods as the application', async () => {
  const { rows } = await db.query<{ data: string; source: string; readonly: string }>(`
    select e->>'editionDataHash' data, e->>'editionHash' source, current_setting('transaction_read_only') readonly
      from gridex_ediel_rules.current_edition() e`)
  expect(rows).toEqual([{ data: editionDataHash(), source: editionHash(), readonly: 'on' }])
  for (const id of ['PRODAT-VERSION-MOTTAG','PRODAT-VERSION-SAND'] as const) {
    const { rows } = await db.query<{ periods: unknown[] }>(`
      select gridex_ediel_rules.current_edition()->'regler'->$1::text->'perioder' periods`,[id])
    expect(rows[0].periods).toEqual(getRule(id).perioder.map(({ giltigFran, giltigTill, lage, params }) =>
      ({ giltigFran, giltigTill, lage, params })))
  }
}, 30_000)

const march = '2027-03-31T21:59:59.999Z'
const april = '2027-03-31T22:00:00Z'
const boundaries = [
  [march, '2027-03-31', '26-A', 'E2SE6A', ['E2SE6A']],
  [april, '2027-04-01', '27-A', 'E2SE7A', ['E2SE7A', 'E2SE6A']],
  ['2027-04-14T21:59:59.999Z', '2027-04-14', '27-A', 'E2SE7A', ['E2SE7A', 'E2SE6A']],
  ['2027-04-14T22:00:00Z', '2027-04-15', '27-A', 'E2SE7A', ['E2SE7A']],
] as const

it.each(['UTC', 'Europe/Stockholm', 'America/New_York'])('uses Swedish midnight in session zone %s', async zone => {
  await db.query("select set_config('TimeZone',$1,false)", [zone])
  for (const [at, day, guide, send, receive] of boundaries) {
    const actual = await versions(at)
    expect(actual, at).toEqual({ outbound: [send], inbound: receive, guide, matrix: 'certifierad' })
    expect(actual.outbound).toEqual([edielSendVersion('PRODAT',day)])
    expect(actual.guide).toBe(resolveAuthoritativeEdielGuide({ family: 'PRODAT', referenceDate: day }).guideRevision)
    // The strict register window is distinct from the existing log-only acceptance policy.
    expect(actual.inbound).toEqual(prodatInboundVersionRule(day).striktaVersioner)
    expect(periodAt('PRODAT-VERSION-MOTTAG',at).params.versioner).toEqual(actual.inbound)
  }
  // An original timestamp must remain usable after the overlap has ended.
  expect((await versions(march)).outbound).toEqual(['E2SE6A'])
}, 30_000)
