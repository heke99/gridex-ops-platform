// Testfallens register i databasen och maskinbeviset, mot hela databasschemat. Provet jämför registret med kodens
// testfall och går igenom varje fall steg för steg. Inget sänds.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { EDIEL_AGT_SUPPLIER_2026A_CASES } from '@/lib/ediel/testing/agtRegistry'
import { getEdielTgtTestCases } from '@/lib/ediel/testing/tgtRegistry'
import { applyForwardMigration, topLevelStatements } from './helpers/forwardMigration'
import { APPROVER, begin, CLIENT_A, CLIENT_B, configure, createEdielTestDatabase, linkMessage, OUTSIDER, record, refusal, REGISTRAR, rollback, seed, startRun, type Setup } from './helpers/edielTestRunDatabase'

type Definition = { suite_key: string; test_case_code: string; actor_role: string; message_family: string; message_code: string; subtype: string | null; direction: string; expected_contrl: string; expected_aperak: string; expected_utilts_err: string; rule_version: string }
type Step = { step_no: number; expected_family: string; expected_code: string; expected_direction: 'inbound' | 'outbound'; expected_ack: string | null; required: boolean; variants: string[] }
let db: PGlite
const rows = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
const definitions = () => rows<Definition>('select * from ediel_test_cases where is_active order by suite_key,test_case_code')
const stepsOf = (code: string) => rows<Step>(`select s.step_no,s.expected_family,s.expected_code,s.expected_direction,s.expected_ack,(s.notes->>'required')::boolean as required,s.notes->'variants' as variants
  from ediel_test_steps s join ediel_test_cases c on c.id=s.test_case_id where c.test_case_code=$1 order by s.step_no`, [code])
const setupOf = (d: Definition): Setup => ({ role: d.actor_role as Setup['role'], family: d.message_family as Setup['family'], environment: d.suite_key.startsWith('AGT_') ? 'agt_test' : 'tgt_test' })

/** Spelar upp hela fallet enligt databasens egna steg. change kan byta eller hoppa över ett steg. */
async function play(d: Definition, change: (step: Step) => Partial<Parameters<typeof linkMessage>[3]> | null = () => ({}), company = CLIENT_A) {
  const setup = setupOf(d)
  await configure(db, company, setup)
  const run = await startRun(db, company, d.test_case_code, setup, d.test_case_code === 'L7' ? { message_variant: '2026A G' } : {})
  let business = '', error = ''
  for (const step of await stepsOf(d.test_case_code)) {
    const edit = change(step), own = step.expected_family === d.message_family
    // Utan affärsmeddelandet finns inget att kvittera.
    if (edit === null) { if (own) business = ''; continue }
    if (!own && !business) continue
    const id = await linkMessage(db, company, run, {
      family: step.expected_family, code: step.expected_code, direction: step.expected_direction, variant: own ? step.variants[0] : undefined,
      related: own ? undefined : step.expected_family === 'APERAK' && error && step.expected_direction === 'inbound' ? error : business, outcome: step.expected_ack ?? undefined, ...edit,
    })
    if (own) business = id
    if (step.expected_family === 'UTILTS_ERR') error = id
  }
  return run
}

beforeAll(async () => {
  db = await createEdielTestDatabase()
  const old = topLevelStatements(readFileSync('supabase/migrations/20260528_batch_2_ediel_rulebook_system_tests.sql', 'utf8'))
  for (const statement of old.filter((s) => /insert into public\.ediel_test_(suites|cases)\b/i.test(s))) await db.exec(statement)
  await applyForwardMigration(db, '20270120679500_ediel_test_case_register')
}, 300_000)
afterAll(async () => { await db.close() })
beforeEach(() => begin(db))
afterEach(() => rollback(db))

describe('registret i databasen är kodens testfall', () => {
  it('varje fall i koden finns en gång, med samma riktning, facit och steg', async () => {
    const stored = await definitions()
    const code = [...EDIEL_AGT_SUPPLIER_2026A_CASES.map((c) => ({ ...c, agt: true })), ...getEdielTgtTestCases().map((c) => ({ ...c, agt: /^(E\d|UE)/.test(c.testCaseCode) }))]
    expect(stored.map((d) => d.test_case_code).sort()).toEqual(code.map((c) => c.testCaseCode).sort())
    for (const c of code) {
      const d = stored.find((x) => x.test_case_code === c.testCaseCode)!
      const first = c.expectedSteps[0]
      expect([d.test_case_code, d.suite_key, d.message_family, d.message_code, d.direction, d.rule_version]).toEqual([c.testCaseCode,
        `${c.agt ? 'AGT' : 'TGT'}_${c.suite}_${c.roleCode === 'supplier' ? 'SUPPLIER' : 'ESCO'}`, c.suite, first.code, first.direction === 'outbound' ? 'actor_to_portal' : 'portal_to_actor', 'rulebook-2026A'])
      const steps = await stepsOf(c.testCaseCode)
      expect(steps.map((s) => [s.step_no, s.expected_family, s.expected_code, s.expected_direction, s.required])).toEqual(
        c.expectedSteps.map((s) => [s.stepNo, s.family, s.code, s.direction, 'required' in s ? s.required !== false : true]))
      for (const [n, s] of c.expectedSteps.entries()) {
        if ('outcome' in s && s.outcome) expect([c.testCaseCode, n, steps[n].expected_ack]).toEqual([c.testCaseCode, n, s.outcome])
        if ('z14Variants' in s && s.z14Variants) expect(steps[n].variants.map((v) => `Z14${v}`)).toEqual(s.z14Variants)
        if ('permissionVariant' in s && s.permissionVariant) expect(steps[n].variants).toEqual([s.permissionVariant])
      }
      if ('expectedResponses' in c) {
        const wanted = c.expectedResponses.filter((r) => /^(positive|negative)_/.test(r)).map((r) => r.replace('negative_utilts', 'negative_utilts_err'))
        for (const r of wanted) expect(steps.some((s) => `${s.expected_ack}_${s.expected_family.toLowerCase()}` === r), `${c.testCaseCode} ${r}`).toBe(true)
      }
    }
  })
})

describe('maskinbevis för hela kedjan', () => {
  it('varje fall med entydigt facit kan bli godkänt, också utan den gamla variantkolumnen', async () => {
    const failures: string[] = []
    let passed = 0
    for (const d of await definitions()) {
      if ([d.expected_aperak, d.expected_utilts_err].includes('depends')) continue
      await db.exec('savepoint fall')
      try {
        const run = await play(d)
        expect((await record(db, CLIENT_A, run, d.test_case_code)).status).toBe('passed'); passed++
      } catch (error) { failures.push(`${d.test_case_code}: ${(error as Error).message}`) }
      await db.exec('rollback to savepoint fall')
    }
    expect(failures).toEqual([])
    expect(passed).toBeGreaterThan(80)
  }, 120_000)

  it('ett fall med oklart facit nekas', async () => {
    const d = (await definitions()).find((x) => x.test_case_code === 'U2.2')!
    expect((await refusal(db, async () => record(db, CLIENT_A, await play(d), 'U2.2')))?.message).toMatch(/ambiguous_aperak_definition|utilts_full_chain/)
  })

  it('varje obligatoriskt steg som saknas stoppar godkännandet', async () => {
    const all = await definitions()
    for (const code of ['L1', 'L2', 'UL2', 'E3', '8.1.1', '8.1.3', '9.1.2', '1.1.1', '1.5.1', 'U1.2.2', 'U3.1.1']) {
      const d = all.find((x) => x.test_case_code === code)!
      for (const missing of (await stepsOf(code)).filter((s) => s.required)) {
        const refused = await refusal(db, async () => record(db, CLIENT_A, await play(d, (s) => s.step_no === missing.step_no ? null : {}), code))
        expect(refused?.message, `${code} steg ${missing.step_no}`).toMatch(/missing_or_ambiguous/)
      }
    }
  }, 60_000)

  it.each([['L1', 'APERAK', { outcome: 'positive' }, 'expected_aperak'], ['L7', 'PRODAT', { variant: 'F' }, 'message_variant'], ['E3', 'PRODAT', { variant: 'VH' }, 'message_variant'],
    ['UL2', 'UTILTS', { variant: 'SCH' }, 'ul2_requires_kvart'], ['UL3', 'UTILTS', { variant: 'KVART' }, 'ul3_requires_sch'], ['UE1', 'UTILTS', { variant: 'SCH' }, 'message_variant'],
    ['1.3.1', 'APERAK', { outcome: 'positive' }, 'expected_aperak'], ['1.5', 'CONTRL', { outcome: 'positive' }, 'expected_contrl'],
    ['L2', 'APERAK', { status: 'queued' }, 'expected_aperak'], ['L2', 'APERAK', { journal: 'explicit_negative' }, 'strict_transport'],
  ] as const)('%s nekas när %s har fel innehåll', async (code, family, edit, message) => {
    const d = (await definitions()).find((x) => x.test_case_code === code)!
    expect((await refusal(db, async () => record(db, CLIENT_A, await play(d, (s) => s.expected_family === family ? edit : {}), code)))?.message).toContain(message)
  })

  it('ett svar som fallet inte ska ha stoppar godkännandet', async () => {
    const d = (await definitions()).find((x) => x.test_case_code === 'U3.1.1')!
    const run = await play(d)
    const [{ id }] = await rows<{ id: string }>(`select m.id from ediel_messages m join ediel_test_run_messages r on r.ediel_message_id=m.id where r.test_run_id=$1 and message_family='UTILTS'`, [run])
    await linkMessage(db, CLIENT_A, run, { family: 'UTILTS_ERR', direction: 'outbound', related: id })
    expect((await refusal(db, () => record(db, CLIENT_A, run, 'U3.1.1')))?.message).toContain('unexpected_utilts_err_message')
  })

  it('transportbevis skrivs bara för det vi har sänt och bara med journalens kvitto', async () => {
    const d = (await definitions()).find((x) => x.test_case_code === 'L2')!
    const evidence = async (journal: 'accepted' | null) => {
      const { attempt_id } = await record(db, CLIENT_A, await play(d, () => ({ journal })), 'L2')
      return rows<{ evidence_role: string; direction: string; journal: string | null }>(`select e.evidence_role,m.direction,e.correlation_snapshot#>>'{transport_receipt,journal}' as journal
        from actor_test_attempt_evidence e join ediel_messages m on m.id=e.ediel_message_id where e.attempt_id=$1 and e.evidence_role='transport_acceptance'`, [attempt_id])
    }
    await db.exec('savepoint a')
    expect(await evidence('accepted')).toEqual([0, 1].map(() => ({ evidence_role: 'transport_acceptance', direction: 'outbound', journal: 'smtp' })))
    await db.exec('rollback to savepoint a')
    // En fil som laddats upp för hand i portalen har inget kvitto i journalen. Då påstås inget sådant heller.
    expect(await evidence(null)).toEqual([])
  })

  it.each(["mailbox='tgt-mock-portal'", `parsed_payload='{"mockOnly":true}'`, `validation_report='{"mockOnly":true}'`])('ett simulerat portalsvar (%s) blir aldrig bevis', async (mark) => {
    const d = (await definitions()).find((x) => x.test_case_code === '1.2.1')!, run = await play(d)
    await seed(db, `update ediel_messages set ${mark} where id=(select ediel_message_id from ediel_test_run_messages r join ediel_messages m on m.id=r.ediel_message_id where test_run_id='${run}' and message_code='Z04')`)
    expect((await refusal(db, () => record(db, CLIENT_A, run, '1.2.1')))?.message).toContain('simulated_message')
  })

  it('ett annat bolag eller en person utan behörighet kan inte skapa beviset', async () => {
    const d = (await definitions()).find((x) => x.test_case_code === 'L2')!, run = await play(d)
    expect((await refusal(db, () => record(db, CLIENT_B, run, 'L2')))?.message).toContain('tenant_scoped_test_run_not_found')
    expect((await refusal(db, () => record(db, CLIENT_A, run, 'L2', OUTSIDER)))?.message).toContain('permission_denied')
  })
})

describe('körningen får regelversion, variant och miljö från fallets rad', () => {
  it.each(['E3', 'UE1', 'UL2', '8.1.1', '1.2.1'])('%s', async (code) => {
    const d = (await definitions()).find((x) => x.test_case_code === code)!, setup = setupOf(d)
    await configure(db, CLIENT_A, setup)
    const run = await startRun(db, CLIENT_A, code, setup, { environment_type: 'tgt_test' })
    expect((await rows('select rulebook_version,message_variant,environment_type from ediel_test_runs where id=$1', [run]))[0]).toEqual({ rulebook_version: 'rulebook-2026A', message_variant: d.subtype, environment_type: setup.environment })
  })

  it('en körning kan avbrytas eller underkännas när inställningen har försvunnit, men inte återupptas', async () => {
    const setup: Setup = { role: 'supplier', family: 'PRODAT', environment: 'agt_test' }
    const { route } = await configure(db, CLIENT_A, setup)
    const run = await startRun(db, CLIENT_A, 'L2', setup, { engine_version: 'actor-testing-evidence-v2' })
    await db.exec(`savepoint a; update ediel_route_profiles set sender_ediel_id='99999' where id='${route}'`)
    expect((await refusal(db, () => rows(`update ediel_test_runs set status='running' where id=$1`, [run])))?.message).toContain('sender_actor_mismatch')
    expect(await refusal(db, () => rows(`update ediel_test_runs set status='failed' where id=$1`, [run]))).toBeNull()
    await db.exec(`rollback to savepoint a; delete from ediel_active_test_configurations`)
    expect((await refusal(db, () => rows(`update ediel_test_runs set status='cancelled',environment_type='tgt_test' where id=$1`, [run])))?.message).toContain('configuration_required')
    expect(await refusal(db, () => rows(`update ediel_test_runs set status='cancelled' where id=$1`, [run]))).toBeNull()
    expect((await refusal(db, () => rows(`update ediel_test_runs set status='running' where id=$1`, [run])))?.message).toContain('configuration_required')
  })
})

describe('manuellt intyg', () => {
  const setup: Setup = { role: 'supplier', family: 'PRODAT', environment: 'agt_test' }
  const request = (run: string, change: Record<string, string> = {}) => rows<{ value: { attestation_id: string } }>('select public.canonical_request_actor_test_attestation($1) as value',
    [JSON.stringify({ company_id: CLIENT_A, test_run_id: run, actor_user_id: REGISTRAR, test_case_code: 'L2', reason: 'Portalen visar godkänt', evidence_reference: 'bevis/1', idempotency_key: 'intyg-1', ...change })])
  const approve = (id: string, change: Record<string, string> = {}) => rows<{ value: { status: string } }>('select public.canonical_approve_actor_test_attestation($1) as value',
    [JSON.stringify({ company_id: CLIENT_A, attestation_id: id, actor_user_id: REGISTRAR, decision_reason: 'Granskat', idempotency_key: `beslut-${id}`, ...change })])
  const requested = async () => { const setting = await configure(db, CLIENT_A, setup), run = await startRun(db, CLIENT_A, 'L2', setup); return { setting, run, id: (await request(run))[0].value.attestation_id } }

  it('en behörig person räcker för både begäran och beslut, och en annan behörig person går lika bra', async () => {
    const { id, run } = await requested()
    await db.exec('savepoint a')
    expect((await approve(id))[0].value.status).toBe('manual_verified')
    expect(await rows('select status,ediel_test_run_id from actor_test_results where company_id=$1', [CLIENT_A])).toEqual([{ status: 'manual_verified', ediel_test_run_id: run }])
    await db.exec('rollback to savepoint a')
    expect((await approve(id, { actor_user_id: APPROVER }))[0].value.status).toBe('manual_verified')
  })
  it('utan behörighet nekas beslutet', async () => {
    const { id } = await requested()
    expect((await refusal(db, () => approve(id, { actor_user_id: OUTSIDER })))?.message).toContain('permission_denied')
  })
  it('beslutet nekas när testinställningen eller fallets definition har ändrats sedan begäran', async () => {
    const { id, setting } = await requested()
    await db.exec(`savepoint a; update ediel_active_test_configurations set status='archived' where id='${setting.config}'`)
    expect((await refusal(db, () => approve(id)))?.message).toContain('requires_current_active_test_configuration')
    await db.exec(`rollback to savepoint a; update ediel_test_cases set is_active=false where test_case_code='L2'`)
    expect((await refusal(db, () => approve(id)))?.message).toContain('canonical_test_definition')
  })
  it.each(['cancelled', 'failed'])('en körning som är %s kan inte intygas', async (status) => {
    const { id, run } = await requested()
    await db.exec(`update ediel_test_runs set status='${status}' where id='${run}'`)
    expect((await refusal(db, () => approve(id)))?.message).toContain('cancelled_or_failed_run')
    expect((await refusal(db, () => request(run, { idempotency_key: 'intyg-2' })))?.message).toContain('cancelled_or_failed_run')
  })
  it('samma begäran igen ger samma kvitto, men en ändrad motivering får ett tydligt nej', async () => {
    const { id, run } = await requested()
    expect((await request(run))[0].value.attestation_id).toBe(id)
    expect((await refusal(db, () => request(run, { reason: 'En annan motivering' })))?.message).toContain('manual_attestation_request_already_exists')
  })
})
