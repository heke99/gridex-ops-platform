// r4456: 24.3
// Bolag A får aldrig läsa eller ändra bolag B:s data genom att skicka med B:s id.
// Provet styrs av katalogen: varje funktion i public som samling 11–14 eller en senare migrering
// skapar eller ändrar, och som authenticated eller service_role får köra, anropas som bolag A med ett
// verkligt id från bolag B och med ett id som inte finns. Utfallen ska vara lika in i felkod och text,
// inget från B får synas och ingen rad hos B får ändras. En ny funktion utan fall gör provet rött.
import { readdirSync, readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyPendingMigrations, createIsolationDatabase } from './helpers/companyIsolationDatabase'
import { IsolationProbe, isEmpty, outcomeKey, type Outcome, type Role, type Signature } from './helpers/companyIsolationProbe'
import { argumentsFor, CASES } from './helpers/rpcCompanyCases'
import { CHANGED_IN_PLACE, CROSS_COMPANY, EXISTENCE_REVEALED, TRUSTS_CALLER, WEAK_CONTROL, WITHOUT_ID } from './helpers/rpcCompanyExceptions'

// Filerna däremellan, 20261230–20270102, fanns redan före samling 11.
const inScope = (file: string) => /^\d{14}_.*\.sql$/.test(file) && (file.startsWith('20261229') || file >= '20270103')
/** Funktioner som en migrering skapar eller hämtar ur katalogen för att ändra. */
function namedInMigrations(): string[] {
  const names = new Set<string>()
  for (const file of readdirSync('supabase/migrations').filter(inScope)) {
    const sql = readFileSync(`supabase/migrations/${file}`, 'utf8').replace(/--[^\n]*/g, '')
    for (const match of sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+(?:"?public"?\.)?"?(\w+)"?\s*\(|'public\.(\w+)\s*\(/gi)) names.add(match[1] ?? match[2])
  }
  return [...names]
}
const NAMES = [...new Set([...namedInMigrations(), ...CHANGED_IN_PLACE])].sort()

type Run = { role: Role; result: Awaited<ReturnType<IsolationProbe['probe']>> }
let db: PGlite, probe: IsolationProbe
let surface: Signature[] = []
const done = new Map<string, Promise<Run[]>>()

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyPendingMigrations(db)
  await db.exec(`select pg_catalog.set_config('search_path', 'public, extensions', false)`)
  const graph = await createIsolationDatabase(db)
  probe = await IsolationProbe.create(db, graph)
  await probe.captureBaseline()
  surface = await probe.signatures(NAMES)
}, 600_000)
afterAll(async () => { await db?.close() })

function run(name: string): Promise<Run[]> {
  const known = done.get(name)
  if (known) return known
  const started = (async () => {
    const runs: Run[] = []
    for (const signature of surface.filter(item => item.name === name)) {
      const roles: Role[] = [...(signature.service ? ['service_role' as const] : []), ...(signature.authenticated ? ['authenticated' as const] : [])]
      for (const entry of [CASES[name] ?? {}].flat()) for (const role of entry.as ? [entry.as] : roles) {
        runs.push({ role, result: await probe.probe(signature, entry, argumentsFor(signature, entry), role) })
      }
    }
    return runs
  })()
  done.set(name, started)
  return started
}

const nothingFromB = (outcome: Outcome) => {
  expect(outcome.touchedB, 'ändrade rader hos bolag B').toEqual([])
  expect(outcome.leaked, `uppgift från bolag B i svaret: ${outcome.error ?? outcome.result.slice(0, 300)}`).toBe(false)
}

describe('bolagsgränsen i databasfunktionerna', () => {
  it('omfattar de ändrade funktionerna och har inga undantag för annat', () => {
    const present = new Set(surface.map(item => item.name))
    expect(CHANGED_IN_PLACE.filter(name => !present.has(name))).toEqual([])
    expect(present.size).toBeGreaterThanOrEqual(254)
    const listed = [CASES, CROSS_COMPANY, EXISTENCE_REVEALED, TRUSTS_CALLER, WEAK_CONTROL, WITHOUT_ID].flatMap(list => Object.keys(list))
    expect(listed.filter(name => !present.has(name))).toEqual([])
  })

  it('har inga oprövade namn som får köras', async () => {
    const { rows } = await db.query<{ name: string }>(`select distinct proname as name from pg_proc where pronamespace='public'::regnamespace and proname=any($1::text[])
      and prorettype not in ('trigger'::regtype,'event_trigger'::regtype) and (has_function_privilege('authenticated',oid,'execute') or has_function_privilege('service_role',oid,'execute')) order by 1`, [NAMES])
    expect(rows.map(row => row.name)).toEqual([...new Set(surface.map(item => item.name))].sort())
  })

  it('låter bara service_role hämta ur kön för inkommande post', async () => {
    const claim = 'public.claim_inbound_processing_jobs(text,integer,text,interval)'
    const { rows } = await db.query(`select r.rolname as role, has_function_privilege(r.oid,'${claim}','execute') as allowed
      from pg_roles r where r.rolname in ('anon','authenticated','service_role') order by 1`)
    expect(rows).toEqual([{ role: 'anon', allowed: false }, { role: 'authenticated', allowed: false }, { role: 'service_role', allowed: true }])
    const everyone = await db.query(`select 1 from pg_proc p, aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid='${claim}'::regprocedure and a.grantee=0`)
    expect(everyone.rows, 'PUBLIC ska inte ha körrätt').toEqual([])
  })

  // Namnen är kända före databasen. Ett namn som rollerna inte får köra har inga körningar att pröva.
  it.each(NAMES)('%s', async name => {
    const signatures = surface.filter(item => item.name === name)
    if (signatures.length === 0) return
    const runs = await run(name)
    if (name in CROSS_COMPANY) {
      for (const { role, result: { own, company } } of runs) if (company) {
        nothingFromB(company)
        expect(isEmpty(company), 'en vanlig handläggare får inte använda funktionen').toBe(true)
      } else if (role === 'authenticated') {
        nothingFromB(own)
        expect(isEmpty(own), 'en funktion utan bolagsgräns får inte ge en inloggad användare något').toBe(true)
      }
      return
    }
    const strong = new Set<string>(), weak = new Set<string>()
    let accepted = false
    for (const { result: { own, probes, company } } of runs) {
      accepted ||= own.error === null
      nothingFromB(own)
      for (const { label, foreign, unknown } of probes) {
        nothingFromB(foreign)
        if (!(name in EXISTENCE_REVEALED)) expect(outcomeKey(foreign), `${label} från bolag B ska ge samma utfall som ett id som inte finns`).toBe(outcomeKey(unknown))
        if (label !== 'alla') (outcomeKey(own) === outcomeKey(unknown) ? weak : strong).add(label)
      }
      if (company && !(name in TRUSTS_CALLER)) {
        nothingFromB(company)
        expect(isEmpty(company), `bolag A med bolag B angivet: ${company.error ?? company.result.slice(0, 300)}`).toBe(true)
      }
    }
    const open = [...weak].filter(label => !strong.has(label))
    if (strong.size + weak.size === 0) {
      if (!(name in WITHOUT_ID)) expect.fail('Funktionen saknar fall med ett id från bolag B. Lägg till ett i CASES eller skriv skälet i WITHOUT_ID.')
      if (!WITHOUT_ID[name].startsWith('!')) expect(accepted, 'anropet med egna värden ska lyckas').toBe(true)
    } else if (name in WEAK_CONTROL) expect(open, 'undantaget i WEAK_CONTROL behövs inte längre').not.toEqual([])
    else expect(open, 'egna id ska ge ett annat utfall än okända id').toEqual([])
  }, 120_000)
})

describe('kända avvikelser: felet skiljer B:s id från ett id som inte finns', () => {
  // Kravet står kvar och är rött. När funktionen rättas slår it.fails om och posten ska tas bort.
  it.fails.each(Object.keys(EXISTENCE_REVEALED))('%s', async name => {
    for (const { result } of await run(name)) for (const { foreign, unknown } of result.probes) expect(outcomeKey(foreign)).toBe(outcomeKey(unknown))
  }, 120_000)
})
describe('kända avvikelser: funktionen litar på att anroparen har prövat bolaget', () => {
  it.fails.each(Object.keys(TRUSTS_CALLER))('%s', async name => {
    for (const { result: { company } } of await run(name)) if (company) { nothingFromB(company); expect(isEmpty(company)).toBe(true) }
  }, 120_000)
})
