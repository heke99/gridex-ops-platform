// @ts-nocheck
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, afterEach, describe, it, vi } from 'vitest'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
const io = vi.hoisted(() => ({ db: null as unknown as PGlite }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db) }))
import { getCompanyNewBusinessDecision, assertCompanyNewBusinessAllowed } from '@/lib/tenant/newBusinessGate'
import { GRIDEX, CLIENT_A, CLIENT_B, approve, approveFully, begin, createNewBusinessDatabase, decide, decideMessage, message, register, rollback, seed, setGate, uid, saveSystem, refusal } from './helpers/newBusinessGateDatabase'
const lines: string[] = []
const log = (label: string, v: unknown) => { lines.push(`${label} => ${JSON.stringify(v)}`) }
const short = (d: any) => [d.outcome, d.proceed ? 'JA' : 'nej', d.enforced ? 'på' : 'av', d.status, d.reasonCode, d.variant, d.messageCode].join('/')
beforeAll(async () => { io.db = await createNewBusinessDatabase() }, 300_000)
afterAll(async () => { await io.db.close() })
beforeEach(() => begin(io.db)); afterEach(() => rollback(io.db))
const ask = async (label: string, input: any) => { try { log(label, short(await getCompanyNewBusinessDecision(input))) } catch (e) { log(label, { throws: (e as Error).message ?? e }) } }
describe('probe', () => {
  it('okänt bolag, spärren av', async () => { log('okänt bolag, av', short(await decide(io.db, uid(999)))) })
  it('två ändringar i följd', async () => {
    await saveSystem(io.db, 'PRODAT')
    await io.db.exec("set session_replication_role = replica; delete from ediel_retest_invalidations; set session_replication_role = origin")
    const at = async (d: number) => (await io.db.query<{ v: string }>(`select (clock_timestamp()-interval '${d} days')::text v`)).rows[0].v
    log('fel', await refusal(io.db, async () => { await register(io.db, GRIDEX, { at: await at(20) }); await approve(io.db, GRIDEX) }))
    log('svar', short(await decide(io.db, GRIDEX)))
    for (const d of [5, 1]) await io.db.query(`insert into ediel_retest_invalidations(company_id,actor_role,message_family,source_type,reason,created_at) values ('${GRIDEX}','supplier','PRODAT','portal_system_change','x','${await at(d)}')`)
    const d: any = await decide(io.db, GRIDEX); log('efter två', [short(d), d.lapsedAt, d.deadlineAt, d.evidenceAfter])
  })
  it('ESCO: fil med 23-DGI', async () => {
    await approveFully(io.db, [GRIDEX])
    for (const [n, code, app] of [[801, 'Z13', '23-DGI-PRODAT'], [802, 'Z18', '23-DGI-PRODAT'], [803, 'Z13', '23-DDQ-PRODAT'], [804, 'Z18', '23-DDQ-PRODAT'], [805, 'Z13', 'ANNAT']] as const) {
      await message(io.db, n, GRIDEX, { code, application: app }); const d: any = await decideMessage(io.db, GRIDEX, uid(n)); log(`${code} ${app}`, [short(d), d.actorRole])
    }
  })
})
describe('utskrift', () => {
  const chunks = () => { const out: string[] = []; let c = ''; for (const l of lines) for (const part of (l + ' ¤ ').match(/.{1,600}/gs) ?? []) { if ((c + part).length > 620) { out.push(c); c = '' } c += part } if (c) out.push(c); return out }
  for (let i = 0; i < 40; i += 1) it(`ut ${String(i).padStart(2, '0')}`, () => { const c = chunks()[i]; if (c) throw new Error(c) })
})
