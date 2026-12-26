import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'

const root = process.cwd()
const runner = 'scripts/gridex-tenant-runtime-e2e.mjs'
const fakeUrl = pathToFileURL(path.resolve(root, '__tests__/fixtures/gridex-tenant-runtime-fake-postgrest.mjs')).href
const stagingRef = 'abcdefghijklmnopqrst'

function run(mode: 'fresh' | 'ready' | 'missing-admin-core' | 'extra-optional' | 'paused-invitation-unavailable' | 'paused-job-written' | 'paused-outbox-written') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gridex-runtime-e2e-'))
  try {
    // The runner locates its evidence directory relative to import.meta.url.
    // Give each synthetic run a private tree, including the real local helpers.
    for (const file of [
      runner,
      'scripts/lib/e2e-staging-project.mjs',
      'scripts/gridex-contract-staging-roundtrip.mjs',
      'e2e/production/helpers/swedish-organization-number.mjs',
    ]) {
      const target = path.join(dir, file)
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.copyFileSync(path.join(root, file), target)
    }
    const scriptUrl = pathToFileURL(path.join(dir, runner)).href
    const callLog = path.join(dir, 'calls.ndjson')
    const result = spawnSync(process.execPath, ['--input-type=module', '--eval', `await import(${JSON.stringify(scriptUrl)})`], {
      cwd: dir, encoding: 'utf8', timeout: 30000,
      env: {
        PATH: process.env.PATH,
        NODE_ENV: 'test',
        NODE_OPTIONS: `--import=${fakeUrl}`,
        FAKE_READINESS_MODE: mode,
        FAKE_CALL_LOG: callLog,
        GRIDEX_E2E_SUPABASE_URL: `https://${stagingRef}.supabase.co`,
        GRIDEX_E2E_SUPABASE_SERVICE_ROLE_KEY: 'synthetic-only',
        GRIDEX_E2E_ACTOR_USER_ID: '00000000-0000-4000-8000-000000000001',
        GRIDEX_E2E_CONFIRM_STAGING: 'YES',
        GRIDEX_E2E_ALLOW_MUTATION: 'YES',
        GRIDEX_E2E_TARGET: 'staging',
        GRIDEX_E2E_STAGING_PROJECT_REF: stagingRef,
      },
    })
    const calls = fs.existsSync(callLog)
      ? fs.readFileSync(callLog, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
      : []
    const evidence = JSON.parse(fs.readFileSync(path.join(dir, 'e2e-artifacts/gridex-tenant-runtime-e2e.json'), 'utf8'))
    expect(evidence.status).toBe(result.status === 0 ? 'passed' : 'failed')
    return { ...result, calls }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

it('proves readiness-gated activation of a fresh tenant instead of requiring it to become active', () => {
  const result = run('fresh')
  expect(result.stderr).toBe('')
  expect(result.status).toBe(0)
  expect(result.stdout).toContain('PASS readiness gate refuses activating unprepared tenant A')
  expect(result.stdout).toContain('PASS paused tenant rejects new writes')
  expect(result.stdout).toContain('PASS paused unprepared tenant A cannot bypass readiness by resuming')
  expect(result.stdout).toContain('PASS close tenant A terminally')
  expect(result.stdout).toContain('Gridex runtime tenant E2E passed')
  const targets = result.calls
    .filter((call) => call.path.endsWith('/canonical_transition_tenant_lifecycle'))
    .map((call) => call.body.p_target_status)
  expect(targets).toEqual(['active', 'paused', 'active', 'closed', 'active', 'pending_deletion', 'deleted_test_only'])
  const commands = result.calls.filter((call) => call.path.endsWith('/canonical_create_tenant_invitation'))
  expect(commands).toHaveLength(3)
  expect(commands.every((call) => call.body.p_command.staff_operation === 'invite' && call.body.p_command.channel === 'ops')).toBe(true)
  const readbacks = result.calls.filter((call) => ['/rest/v1/company_invitations', '/rest/v1/company_provisioning_jobs', '/rest/v1/canonical_event_outbox'].includes(call.path))
  const paused = commands[2].body.p_command
  expect(readbacks.map((call) => [call.path, call.query.company_id, call.query.idempotency_key])).toEqual([
    ['/rest/v1/company_invitations', `eq.${paused.company_id}`, `eq.${paused.idempotency_key}`],
    ['/rest/v1/company_provisioning_jobs', `eq.${paused.company_id}`, `eq.${paused.idempotency_key}`],
    ['/rest/v1/canonical_event_outbox', `eq.${paused.company_id}`, `eq.${paused.idempotency_key}`],
  ])
})

it.each([
  ['paused-invitation-unavailable', 'canonical OPS refusal (HTTP 503)'],
  ['paused-job-written', 'Paused invitation refusal left a write'],
  ['paused-outbox-written', 'Paused invitation refusal left a write'],
] as const)('fails the complete scenario when %s prevents confirmed refusal', (mode, message) => {
  const result = run(mode)
  expect(result.status).toBe(1)
  expect(result.stderr).toContain(message)
  expect(result.stderr).not.toContain('synthetic-private-rpc-detail')
  expect(result.stdout).not.toContain('PASS paused tenant rejects new writes')
})

it('fails when the readiness gate does not refuse activation of an unprepared tenant', () => {
  const result = run('ready')
  expect(result.status).toBe(1)
  expect(result.stderr).toContain('Readiness gate did not refuse activation of unprepared tenant')
})

it('accepts additional optional readiness blockers as long as the core set is present', () => {
  const result = run('extra-optional')
  expect(result.stderr).toBe('')
  expect(result.status).toBe(0)
  expect(result.stdout).toContain('Gridex runtime tenant E2E passed')
})

it('fails when a core readiness blocker is absent from the refusal', () => {
  const result = run('missing-admin-core')
  expect(result.status).toBe(1)
  expect(result.stderr).toContain('Readiness refusal lacks core blockers')
  expect(result.stderr).toContain('tenant_missing_admin')
})
