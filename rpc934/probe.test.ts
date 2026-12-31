import { PGlite } from '@electric-sql/pglite'
import { afterAll,beforeAll, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { IsolationProbe,isEmpty,outcomeKey,type Outcome,type Role,type Signature } from './__tests__/helpers/companyIsolationProbe'
import { seedTwoCompanyGraph,PLATFORM_ADMIN,MEMBER } from './__tests__/helpers/twoCompanySeedGraph'
import { registrySeeds, registryRpcs, checkRegistryRpc } from './__tests__/helpers/registryRpcIsolation'
const db = new PGlite()
let probe: IsolationProbe, surface: Signature[]
beforeAll(async () => {
  try {
    await db.exec(readFileSync('selected.sql','utf8'))
  } catch(e) {const err=e as {position:string;message:string}; throw Error(err.message+' '+readFileSync('selected.sql','utf8').slice(+err.position-70,+err.position+70))}
  for (const user of [PLATFORM_ADMIN,MEMBER.A,MEMBER.B]) {
    await db.query('insert into auth.users(id) values($1)',[user])
    await db.query("insert into public.user_profiles values($1,'active')",[user])
  }
  await db.query("insert into public.admin_users values($1,'super_admin',true)",[PLATFORM_ADMIN])
  const graph=await seedTwoCompanyGraph(db,registrySeeds)
  expect(graph.relaxed).toEqual([])
  expect(graph.skipped).toEqual([])
  probe=await IsolationProbe.create(db,graph)
  await probe.captureBaseline()
  surface=await probe.signatures(registryRpcs)
  expect(surface.length).toBe(6)
  for (const name of registryRpcs) expect(surface.filter(item => item.name === name), name).toHaveLength(1)
})
afterAll(async()=>{ await db.close() })

import { CROSS_COMPANY, WEAK_CONTROL, WITHOUT_ID } from './__tests__/helpers/rpcCompanyExceptions'
import { argumentsFor, CASES } from './__tests__/helpers/rpcCompanyCases'
const NAMES = registryRpcs
type Run = { role: Role; result: Awaited<ReturnType<IsolationProbe['probe']>> }
const done = new Map<string, Promise<Run[]>>()

function run(name: string): Promise<Run[]> {
  const known = done.get(name)
  if (known) return known
  const started = (async () => {
    const runs: Run[] = []
    if (registryRpcs.includes(name)) {
      const signatures = surface.filter(item => item.name === name)
      return [{role:'service_role' as const, result:await checkRegistryRpc(db, probe, signatures, name)}]
    }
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
        expect(outcomeKey(foreign), `${label} från bolag B ska ge samma utfall som ett id som inte finns`).toBe(outcomeKey(unknown))
        if (label !== 'alla') (outcomeKey(own) === outcomeKey(unknown) ? weak : strong).add(label)
      }
      if (company) {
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
