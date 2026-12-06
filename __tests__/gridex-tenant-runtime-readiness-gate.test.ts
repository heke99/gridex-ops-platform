import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'

const root = process.cwd()
const scriptUrl = pathToFileURL(path.resolve(root, 'scripts/gridex-tenant-runtime-e2e.mjs')).href
const fakeUrl = pathToFileURL(path.resolve(root, '__tests__/fixtures/gridex-tenant-runtime-fake-postgrest.mjs')).href
const stagingRef = 'abcdefghijklmnopqrst'

function run(mode: 'fresh' | 'ready' | 'missing-admin-core' | 'extra-optional') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gridex-runtime-e2e-'))
  const callLog = path.join(dir, 'calls.ndjson')
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', `await import(${JSON.stringify(scriptUrl)})`], {
    cwd: root, encoding: 'utf8', timeout: 30000,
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
  return { ...result, calls }
}

it('proves readiness-gated activation of a fresh tenant instead of requiring it to become active', () => {
  const result = run('fresh')
  expect(result.stderr).toBe('')
  expect(result.status).toBe(0)
  expect(result.stdout).toContain('PASS readiness gate refuses activating unprepared tenant A')
  expect(result.stdout).toContain('PASS paused unprepared tenant A cannot bypass readiness by resuming')
  expect(result.stdout).toContain('PASS close tenant A terminally')
  expect(result.stdout).toContain('Gridex runtime tenant E2E passed')
  const targets = result.calls
    .filter((call) => call.path.endsWith('/canonical_transition_tenant_lifecycle'))
    .map((call) => call.body.p_target_status)
  expect(targets).toEqual(['active', 'paused', 'active', 'closed', 'active', 'pending_deletion', 'deleted_test_only'])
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
