// r4456: NY.42, NY.46
import { readFileSync } from 'node:fs'
import { beforeAll, expect, it } from 'vitest'
import { topLevelStatements } from './helpers/forwardMigration'
import {
  A, ACTOR, B, C, DSO, ESCO, PRODUCT, db, ends, id, openPermission, provider, publish, query, revoke, seed,
  setupApproval, setupLateValueScope, type Permission,
} from './helpers/lateValueScope'

setupLateValueScope()
setupApproval()

const migration = (name: string) => readFileSync(`supabase/migrations/${name}.sql`, 'utf8')
beforeAll(async () => {
  // Exercise the guard against the actual migration chain, including the
  // later adjustment to evidence serialization, independent of the export.
  const source = topLevelStatements(migration('20261001015846_ediel_service_scope_grant_set_and_projection_entry'))
    .find(s => s.startsWith('CREATE FUNCTION gridex_ediel_ack_replay.current_service_grant_set_v2('))
  const adjust = topLevelStatements(migration('20261001043917_ediel_service_source_network_period_timing'))
    .find(s => s.startsWith('DO ') && s.includes('current_service_grant_set_v2'))
  if (!source || !adjust) throw Error('grant set migration sequence missing')
  await db.exec(source.replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION'))
  await db.exec(adjust)
  await db.exec(migration('20270120190001_late_grant_set'))
})

const from = '2026-12-08T23:00Z', until = '2026-12-09T23:00Z'
const stop = '202612100000'
const denied = 'ediel_ack_service_scope_current_grant_required'
async function scope(p: Permission, profile: string, ids: string[] | null = null,
  options: { start?: string, end?: string, sender?: string, app?: string, contract?: object } = {}) {
  const ctx = { companyId: p.company, environment: 'test', actorRole: 'esco', family: 'UTILTS', code: 'E66',
    applicationReference: options.app ?? '23-DGI-E66-T', legalEdielId: ESCO[p.company],
    legalActorId: provider[p.company], facts: { profile: { id: profile } } }
  const [row] = await query<{ proofs: object[] }>(`select gridex_ediel_ack_replay.current_service_grant_set_v2(
    $1,'test',$2,$3,$4,$5,$6,$7,$8,$9) proofs`, [p.company,ctx,options.sender ?? DSO,p.points[0],
    PRODUCT,options.start ?? from,options.end ?? until,options.contract ?? {},ids])
  return row.proofs
}

it('keeps the original source and captured grant set when redelivering a closed period', async () => {
  const p = await openPermission()
  const g = await publish(p)
  expect(await scope(p,g.profile)).toHaveLength(1)
  expect((await ends(p,p.points,stop,'B79')).result.applied).toBe(true)
  const proof = await scope(p,g.profile)
  expect(proof).toMatchObject([{ grant: { id: g.grant, status: 'active' }, assignment: { id: g.assignment },
    permission: { id: p.id, status: 'ended' }, site: { facility_id: p.points[0], status: 'ended' } }])
  expect(await scope(p,g.profile,[g.grant])).toEqual(proof)
  await expect(scope(p,g.profile,[id(888)])).rejects.toThrow(denied)
  await expect(scope(p,g.profile,[g.grant,id(888)])).rejects.toThrow('ediel_ack_service_scope_captured_grant_not_current')
  await expect(scope(p,g.profile,[g.grant,g.grant])).rejects.toThrow('ediel_ack_service_scope_captured_set_invalid')
  await expect(scope(p,g.profile,null,{end:'2026-12-09T23:15Z'})).rejects.toThrow(denied)
  await expect(scope(p,g.profile,null,{app:'23-DDQ-E66-S'})).rejects.toThrow(denied)
  await expect(scope(p,g.profile,null,{sender:ESCO[B]})).rejects.toThrow(denied)
  await expect(scope(p,g.profile,null,{contract:{billing:{capability:'write',customerId:id(888)}}})).rejects.toThrow(denied)
})

it('only accepts measurements before local revocation even when the network ends later', async () => {
  const p = await openPermission()
  const g = await publish(p)
  await revoke(p,g)
  await seed("insert into ediel_grant_revocation_bases(grant_id,company_id,effective_at,source_reference,recorded_by) values ($1,$2,'2026-12-07T08:00Z','REF-7',$3)",
    [g.grant,A,ACTOR[A]])
  expect((await ends(p,p.points,'202612090000','B79')).result.applied).toBe(true)
  const sunday = await scope(p,g.profile,[g.grant],{ start:'2026-12-05T23:00Z',end:'2026-12-06T23:00Z' })
  expect(sunday).toMatchObject([{ grant: { id:g.grant,status:'revoked' } }])
  await expect(scope(p,g.profile,[g.grant],{start:'2026-12-07T23:00Z',end:'2026-12-08T23:00Z'})).rejects.toThrow(denied)
})

it('retains the VH grant for a completed historical delivery', async () => {
  const p = await openPermission({ mode:'S18',end:'202701010100' })
  const g = await publish(p)
  expect((await ends(p,p.points,'202701010100','B77')).result.applied).toBe(true)
  expect(await scope(p,g.profile,[g.grant])).toMatchObject([{grant:{id:g.grant},assignment:{mode:'VH'}}])
})

it('will not substitute a different tenant or another captured grant for the same point', async () => {
  const a = await openPermission()
  const b = await openPermission({ company: B, facilities: a.points })
  const c = await openPermission({ company: C, facilities: a.points })
  const ga = await publish(a), gb = await publish(b), gc = await publish(c)
  expect((await ends(a,a.points,stop,'B79')).result.applied).toBe(true)
  for (const [permission,given] of [[a,ga],[b,gb],[c,gc]] as const) {
    expect(await scope(permission,given.profile,[given.grant])).toMatchObject([
      { grant:{ id:given.grant,company_id:permission.company },permission:{ id:permission.id } },
    ])
    await expect(scope(permission,given.profile,[permission === a ? gb.grant : ga.grant])).rejects.toThrow(denied)
  }
  await expect(scope(a,ga.profile,null,{start:until,end:'2026-12-10T23:00Z'})).rejects.toThrow(denied)
})
