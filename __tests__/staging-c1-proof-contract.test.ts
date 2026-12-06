// simulation: C1 staging proof harness (guards, receipts, workflow shape) — not a proof of MAIN03-05 itself
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
// @ts-expect-error js-yaml ships no type declarations in this repo
import yaml from 'js-yaml'
import { FINDINGS, FINDING_IDS, VERDICT, appBaseUrlError, buildReceipts, sha256Manifest, targetError } from '../scripts/lib/staging-c1-proof-findings.mjs'

const staging = {
  GRIDEX_C1_TARGET: 'staging', GRIDEX_E2E_TARGET: 'staging', GRIDEX_E2E_CONFIRM_STAGING: 'YES', GRIDEX_E2E_ALLOW_MUTATION: 'YES', GRIDEX_E2E_ALLOW_OUTBOUND: 'NO',
  GRIDEX_E2E_SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co', GRIDEX_E2E_STAGING_PROJECT_REF: 'abcdefghijklmnopqrst',
  GRIDEX_E2E_SUPABASE_SERVICE_ROLE_KEY: 'x', GRIDEX_E2E_ACTOR_USER_ID: '00000000-0000-4000-8000-000000000001',
}

describe('C1 staging proof guards', () => {
  it('covers exactly the 23 C1 findings', () => {
    expect(FINDING_IDS).toEqual(['MAIN03.01', 'MAIN03.02', 'MAIN03.03', 'MAIN03.04', 'MAIN03.05', 'MAIN04.01', 'MAIN04.02', 'MAIN04.03', 'MAIN04.04', 'MAIN04.05',
      'MAIN05.01', 'MAIN05.03', 'MAIN05.04', 'MAIN05.05', 'EDIEL01.01', 'EDIEL01.02', 'EDIEL01.03', 'EDIEL01.06', 'CUSTODY01.01', 'CUSTODY01.02', 'CUSTODY01.03', 'TERM03.02', 'SITE01.05'])
  })
  it('allows the approved staging project and refuses production, outbound and missing confirmations', () => {
    expect(targetError(staging)).toBeNull()
    expect(targetError({ ...staging, GRIDEX_E2E_SUPABASE_URL: 'https://piidsfebjqjmnepdpnas.supabase.co', GRIDEX_E2E_STAGING_PROJECT_REF: 'piidsfebjqjmnepdpnas' })).toBe('staging_project_production')
    expect(targetError({ ...staging, GRIDEX_E2E_ALLOW_OUTBOUND: 'YES' })).toBe('outbound_must_be_NO')
    expect(targetError({ ...staging, GRIDEX_E2E_CONFIRM_STAGING: '' })).toBe('staging_confirmation_flags_missing')
    expect(targetError({ ...staging, VERCEL_ENV: 'production' })).toBe('production_execution_context')
    expect(targetError({ ...staging, GRIDEX_C1_TARGET: 'local' })).toBe('local_target_must_be_loopback')
    expect(targetError({ ...staging, GRIDEX_C1_TARGET: 'local', GRIDEX_E2E_SUPABASE_URL: 'http://127.0.0.1:54321' })).toBeNull()
    expect(targetError({ GRIDEX_C1_TARGET: 'plan' })).toBeNull()
  })
  it('only PASSED steps make a PASSED receipt; fixed not-provable findings never pass', () => {
    const passed = Object.values(FINDINGS as Record<string, { steps: string[] }>).flatMap(f => f.steps).map(name => ({ name, status: 'passed', observed: {} }))
    const all = buildReceipts({ commit: 'c', target: 'staging', runId: 'r', steps: passed, artifacts: [] })
    expect(all.filter((r: { verdict: string }) => r.verdict === VERDICT.NOT_PROVABLE).map((r: { finding_id: string }) => r.finding_id)).toEqual(['MAIN03.03', 'MAIN03.04', 'MAIN03.05', 'MAIN04.03', 'MAIN04.04', 'MAIN05.03', 'MAIN05.04', 'MAIN05.05', 'EDIEL01.01', 'EDIEL01.02', 'EDIEL01.03', 'EDIEL01.06', 'CUSTODY01.01', 'CUSTODY01.02', 'TERM03.02', 'SITE01.05'])
    // Real-run ceiling: exactly these 7 can become PASSED; every other finding is fixed NOT_PROVABLE.
    expect(all.filter((r: { verdict: string }) => r.verdict === VERDICT.PASSED).map((r: { finding_id: string }) => r.finding_id)).toEqual(['MAIN03.01', 'MAIN03.02', 'MAIN04.01', 'MAIN04.02', 'MAIN04.05', 'MAIN05.01', 'CUSTODY01.03'])
    const failed = buildReceipts({ commit: 'c', target: 'staging', runId: 'r', steps: passed.map(s => s.name === 'prepare_repeat' ? { ...s, status: 'failed', reason: 'x' } : s), artifacts: [] })
    expect(failed.find((r: { finding_id: string }) => r.finding_id === 'MAIN04.02')!.verdict).toBe(VERDICT.FAILED)
    expect(buildReceipts({ commit: 'c', target: 'plan', runId: 'r', steps: [], artifacts: [] }).every((r: { verdict: string }) => r.verdict !== VERDICT.PASSED)).toBe(true)
    expect(sha256Manifest([{ path: 'b', sha256: '2' }, { path: 'a', sha256: '1' }])).toBe('1  a\n2  b\n')
  })
})

describe('C1 review BLOCK regressions', () => {
  const passedSteps = () => Object.values(FINDINGS as Record<string, { steps: string[] }>).flatMap(f => f.steps).map(name => ({ name, status: 'passed', observed: {} }))
  it('self-comparing or re-call-only findings can never be PASSED, even when every step passes', () => {
    const all = buildReceipts({ commit: 'c', target: 'staging', runId: 'r', steps: passedSteps(), artifacts: [] })
    for (const id of ['MAIN03.03', 'MAIN03.04', 'MAIN03.05', 'MAIN04.03', 'MAIN04.04', 'MAIN05.03', 'MAIN05.04', 'MAIN05.05', 'EDIEL01.02', 'EDIEL01.06', 'CUSTODY01.01', 'CUSTODY01.02']) {
      const receipt = all.find((r: { finding_id: string }) => r.finding_id === id)!
      expect(receipt.verdict).toBe(VERDICT.NOT_PROVABLE)
      expect(receipt.reason).toBeTruthy()
    }
  })
  it('a dirty working tree blocks PASSED', () => {
    const dirty = buildReceipts({ commit: 'c', target: 'staging', runId: 'r', steps: passedSteps(), artifacts: [], workingTreeClean: false })
    expect(dirty.some((r: { verdict: string }) => r.verdict === VERDICT.PASSED)).toBe(false)
    const receipt = dirty.find((r: { finding_id: string }) => r.finding_id === 'MAIN04.02')!
    expect(receipt.verdict).toBe(VERDICT.FAILED)
    expect(receipt.reason).toBe('working_tree_not_clean')
    expect(receipt.working_tree_clean).toBe(false)
  })
  it('no provable finding depends on a step that always throws NotProvable', () => {
    const alwaysNotProvable = ['http_get_authenticated_twice', 'http_get_missing_and_malformed_id']
    for (const finding of Object.values(FINDINGS as Record<string, { steps: string[] }>)) for (const name of alwaysNotProvable) expect(finding.steps).not.toContain(name)
  })
  it('refuses production app base URLs', () => {
    expect(targetError({ ...staging, GRIDEX_C1_APP_BASE_URL: 'https://app.gridex.se' })).toBe('app_base_url_not_staging')
    expect(targetError({ ...staging, GRIDEX_C1_APP_BASE_URL: 'https://APP.gridex.se./' })).toBe('app_base_url_not_staging')
    expect(targetError({ ...staging, GRIDEX_C1_APP_BASE_URL: 'http://staging.example.test' })).toBe('app_base_url_must_be_https')
    expect(targetError({ ...staging, GRIDEX_C1_APP_BASE_URL: 'https://gridex-ops-platform-git-staging-div3rsa.vercel.app' })).toBeNull()
    for (const host of ['gridex-staging.vercel.app', 'evil-staging.vercel.app', 'gridex-ops-platform-div3rsa.vercel.app', 'gridex-ops-platform-qbwtt030k-div3rsa.vercel.app',
      'gridex-ops-platform-git-staging-otherteam.vercel.app', 'gridex-ops-platform-git-main-div3rsa.vercel.app', 'x.gridex-ops-platform-git-staging-div3rsa.vercel.app']) {
      expect(appBaseUrlError(`https://${host}`)).toBe('app_base_url_not_staging')
    }
    expect(appBaseUrlError('http://127.0.0.1:3000')).toBe('app_base_url_must_be_https')
    expect(appBaseUrlError('https://example.com')).toBe('app_base_url_not_staging')
    expect(appBaseUrlError('https://gridex-ops-platform.vercel.app')).toBe('app_base_url_not_staging')
    expect(appBaseUrlError('https://staging.gridex.se')).toBeNull()
    expect(appBaseUrlError('')).toBeNull()
  })
})

describe('staging-c1-proof workflow', () => {
  const workflow = yaml.load(readFileSync('.github/workflows/staging-c1-proof.yml', 'utf8')) as { on: Record<string, unknown>; permissions: unknown; jobs: Record<string, { if: string; environment: string; env: Record<string, string> }> }
  it('is manual-only, main-only, staging-e2e, read-only token and outbound NO', () => {
    expect(Object.keys(workflow.on)).toEqual(['workflow_dispatch'])
    expect(workflow.permissions).toEqual({ contents: 'read' })
    const job = workflow.jobs['c1-proof']
    expect(job.if).toBe("github.ref == 'refs/heads/main'")
    expect(job.environment).toBe('staging-e2e')
    expect(job.env.GRIDEX_E2E_ALLOW_OUTBOUND).toBe('NO')
    expect(job.env.GRIDEX_C1_EXPECTED_SHA).toBe('${{ github.sha }}')
    const secretNames = ['GRIDEX_E2E_SUPABASE_URL', 'GRIDEX_E2E_SUPABASE_SERVICE_ROLE_KEY', 'GRIDEX_E2E_ACTOR_USER_ID']
    for (const name of secretNames) expect(job.env[name]).toBeUndefined()
    const steps = (job as unknown as { steps: Array<{ run?: string; env?: Record<string, string> }> }).steps
    const withSecrets = steps.filter(s => s.env && secretNames.some(n => n in s.env!)).map(s => s.run?.split('\n')[0])
    expect(withSecrets).toEqual(['for name in GRIDEX_E2E_SUPABASE_URL GRIDEX_E2E_SUPABASE_SERVICE_ROLE_KEY GRIDEX_E2E_ACTOR_USER_ID GRIDEX_E2E_STAGING_PROJECT_REF; do', 'node scripts/staging-c1-proof.mjs'])
    expect(steps.find(s => s.run === 'npm ci')?.env).toBeUndefined()
  })
})
