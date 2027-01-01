// Manuellt intyg som begärdes före testregistret ska kunna beslutas efter det. Hela databasschemat, inget sänds.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { applyForwardMigration, captureBefore, topLevelStatements } from './helpers/forwardMigration'
import { begin, CLIENT_A, configure, createEdielTestDatabase, refusal, REGISTRAR, rollback, startRun, type Setup } from './helpers/edielTestRunDatabase'

const CASES: [string, Setup][] = [
  ['L2', { role: 'supplier', family: 'PRODAT', environment: 'agt_test' }],
  ['1.2.1', { role: 'supplier', family: 'PRODAT', environment: 'tgt_test' }],
  ['8.1.1', { role: 'energy_service_company', family: 'PRODAT', environment: 'tgt_test' }],
]
let db: PGlite
const before: Record<string, { run: string; id: string; version: string }> = {}
const call = async (name: string, body: Record<string, unknown>) => (await db.query<{ value: { attestation_id: string; status: string } }>(`select public.${name}($1) as value`, [JSON.stringify({ company_id: CLIENT_A, actor_user_id: REGISTRAR, ...body })])).rows[0].value
const request = (run: string, code: string) => call('canonical_request_actor_test_attestation', { test_run_id: run, test_case_code: code, reason: 'Portalen visar godkänt', evidence_reference: 'bevis/1', idempotency_key: `begäran-${run}` })
const approve = (id: string) => call('canonical_approve_actor_test_attestation', { attestation_id: id, decision_reason: 'Granskat', idempotency_key: `beslut-${id}` })

beforeAll(async () => {
  // Begäran görs i databasen före testregistret. Sedan körs filerna oförändrade ovanpå den.
  const earlier = captureBefore('20270120679500_ediel_test_case_register.sql')
  db = await createEdielTestDatabase(earlier)
  const old = topLevelStatements(readFileSync('supabase/migrations/20260528_batch_2_ediel_rulebook_system_tests.sql', 'utf8'))
  for (const statement of old.filter((s) => /insert into public\.ediel_test_(suites|cases)\b/i.test(s))) await db.exec(statement)
  for (const [code, setup] of CASES) {
    await configure(db, CLIENT_A, setup)
    const run = await startRun(db, CLIENT_A, code, setup, { rulebook_version: 'runtime-current' })
    const { attestation_id } = await request(run, code)
    const [row] = (await db.query<{ rulebook_version: string }>('select rulebook_version from ediel_test_runs where id=$1', [run])).rows
    before[code] = { run, id: attestation_id, version: row.rulebook_version }
  }
  for (const name of ['20270120679500_ediel_test_case_register', '20270120679501_ediel_agt_test_run_lock', '20270120679502_ediel_test_settings_single_switch', '20270120679503_ediel_company_readiness_repairs', '20270120679504_ediel_wizard_and_brp_single_switch', '20270120679505_ediel_test_and_route_references', '20270120679506_ediel_system_test_cleanup_and_settings']) {
    if (earlier) await db.exec(readFileSync(`supabase/migrations/${name}.sql`, 'utf8'))
    else await applyForwardMigration(db, name)
  }
}, 300_000)
afterAll(async () => { await db.close() })
beforeEach(() => begin(db))
afterEach(() => rollback(db))

it.each(CASES.map(([code]) => code))('%s: begärt före, beslutat efter', async (code) => {
  const { id, run, version } = before[code]
  expect((await db.query('select rulebook_version,is_stale from ediel_test_runs where id=$1', [run])).rows).toEqual([{ rulebook_version: version, is_stale: false }])
  expect(version).not.toBe('rulebook-2026A')
  expect((await approve(id)).status).toBe('manual_verified')
  expect((await refusal(db, () => call('canonical_approve_actor_test_attestation', { attestation_id: id, decision_reason: 'Igen', idempotency_key: 'annan' })))?.message).toContain('attestation_is_not_pending')
})
