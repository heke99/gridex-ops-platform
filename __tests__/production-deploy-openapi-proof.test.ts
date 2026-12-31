// API-185 (finding IDs, not masterplan register IDs)
// Executes the actual workflow step script with a recording `node` stub: no deployment or provider request.
import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const require = createRequire(import.meta.url)
const { load } = require('js-yaml') as { load: (text: string) => unknown }

type Step = { name?: string; if?: string; run?: string; uses?: string; env?: Record<string, string>; shell?: string }
const workflow = load(readFileSync(new URL('../.github/workflows/vercel-production-deploy.yml', import.meta.url), 'utf8')) as {
  jobs: { deploy: { steps: Step[]; env?: Record<string, string> } }
}
const steps = workflow.jobs.deploy.steps
const PROOF = 'Prove deployed OpenAPI release for the dispatched commit'
const READY = 'Wait for production deployment'
const CREATE = 'Create production deployment from current main commit'
const sha = 'a'.repeat(40)

const homes: string[] = []
afterEach(() => { for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true }) })

function runProof(deploymentUrl: string, nodeExit = 0) {
  const step = steps.find((candidate) => candidate.name === PROOF)
  expect(step?.run).toBeTypeOf('string')
  const home = mkdtempSync(join(tmpdir(), 'deploy-proof-')); homes.push(home)
  const bin = join(home, 'bin'); mkdirSync(bin)
  const record = join(home, 'node-call.json')
  writeFileSync(join(bin, 'node'), `#!/bin/bash
printf '{"argv":"%s","base":"%s"}' "$*" "$GRIDEX_API_BASE_URL" > "$FIXTURE_RECORD"
exit ${nodeExit}
`, { mode: 0o700 })
  const result = spawnSync('/bin/bash', ['-c', step!.run!], {
    encoding: 'utf8', timeout: 5000,
    env: { PATH: bin, GITHUB_SHA: sha, DEPLOYMENT_URL: deploymentUrl, FIXTURE_RECORD: record, NODE_ENV: 'test' },
  })
  expect(result.error).toBeUndefined()
  return {
    status: result.status,
    output: result.stdout + result.stderr,
    call: existsSync(record) ? JSON.parse(readFileSync(record, 'utf8')) as { argv: string; base: string } : null,
  }
}

describe('API-185 production deploy proves the served OpenAPI release for the dispatched commit', () => {
  it('runs the proof after READY, only on the credentialed path and without provider credentials', () => {
    const proof = steps.findIndex((step) => step.name === PROOF)
    const ready = steps.findIndex((step) => step.name === READY)
    expect(ready).toBeGreaterThan(0)
    expect(proof).toBe(ready + 1)
    expect(steps[proof].if).toBe("steps.credential.outputs.available == 'true'")
    expect(steps[proof].env?.DEPLOYMENT_URL).toBe('${{ steps.create.outputs.deployment_url }}')
    expect(Object.values(steps[proof].env ?? {}).join(' ')).not.toContain('VERCEL_TOKEN')
    expect(steps.some((step) => step.name === CREATE)).toBe(true)
  })

  it('verifies the deployment origin with --deploy-proof and the exact dispatched commit', () => {
    const result = runProof('gridex-ops-platform-abc123-team.vercel.app')
    expect(result.status).toBe(0)
    expect(result.call).toEqual({
      argv: `scripts/verify-openapi-release.cjs --deploy-proof ${sha}`,
      base: 'https://gridex-ops-platform-abc123-team.vercel.app',
    })
  })

  it('fails the job when the release proof fails', () => {
    const result = runProof('gridex-ops-platform-abc123-team.vercel.app', 1)
    expect(result.status).not.toBe(0)
    expect(result.call).not.toBeNull()
  })

  it.each([
    '', 'https://gridex.vercel.app', 'gridex.vercel.app/path', 'gridex.vercel.app?x=1', 'user@gridex.vercel.app',
    'gridex.vercel.app:8443', 'localhost', '-gridex.vercel.app',
  ])('rejects a non-host deployment URL %j before running the proof', (url) => {
    const result = runProof(url)
    expect(result.status).not.toBe(0)
    expect(result.call).toBeNull()
  })
})

describe('PROD-213 the production domain serves the dispatched commit', () => {
  function proveDomain(origin: string, failures: number, attempts = 3) {
    const step = steps.find((candidate) => candidate.name === 'Prove the production domain serves the dispatched commit')
    expect(step?.run).toBeTypeOf('string')
    const home = mkdtempSync(join(tmpdir(), 'domain-proof-')); homes.push(home)
    const bin = join(home, 'bin'); mkdirSync(bin)
    const record = join(home, 'calls')
    writeFileSync(record, '')
    writeFileSync(join(bin, 'sleep'), '#!/bin/bash\nexit 0\n', { mode: 0o700 })
    writeFileSync(join(bin, 'node'), `#!/bin/bash
echo "$GRIDEX_API_BASE_URL $*" >> "$FIXTURE_RECORD"
count=0; while read -r _; do count=$((count + 1)); done < "$FIXTURE_RECORD"
if ((count <= ${failures})); then exit 1; fi
exit 0
`, { mode: 0o700 })
    const result = spawnSync('/bin/bash', ['-c', step!.run!], { encoding: 'utf8', timeout: 5000,
      env: { PATH: bin, GITHUB_SHA: sha, PRODUCTION_ORIGIN: origin, PROOF_ATTEMPTS: String(attempts), PROOF_INTERVAL_SECONDS: '0', FIXTURE_RECORD: record, NODE_ENV: 'test' } })
    return { status: result.status, calls: readFileSync(record, 'utf8').split('\n').filter(Boolean) }
  }

  it('proves the exact commit on the public origin and waits for a late domain switch', () => {
    const call = `https://ops.example.test scripts/verify-openapi-release.cjs --deploy-proof ${sha}`
    expect(proveDomain('https://ops.example.test/', 1)).toEqual({ status: 0, calls: [call, call] })
  })

  it('fails when the domain keeps serving another version', () => {
    const result = proveDomain('https://ops.example.test', 99)
    expect(result.status).not.toBe(0)
    expect(result.calls).toHaveLength(3)
  })

  const GUARD = 'Require the production origin before deploying'
  const guard = (origin: string) => {
    const step = steps.find((candidate) => candidate.name === GUARD)
    expect(step?.run).toBeTypeOf('string')
    const result = spawnSync('/bin/bash', ['-c', step!.run!], { encoding: 'utf8', timeout: 5000, env: { PATH: '', PRODUCTION_ORIGIN: origin, NODE_ENV: 'test' } })
    return { status: result.status, output: result.stdout + result.stderr }
  }

  it.each(['', 'http://ops.example.test', 'https://ops.example.test/path'])('stops for %j before anything is deployed and says where to set it', (origin) => {
    const names = steps.map((step) => step.name)
    expect(names.indexOf(GUARD)).toBeGreaterThan(0)
    expect(names.indexOf(GUARD)).toBeLessThan(names.indexOf(CREATE))
    const result = guard(origin)
    expect(result.status).not.toBe(0)
    expect(result.output).toMatch(/EDIEL_RELEASE_RECEIPT_BASE_URL.*Settings, Secrets and variables, Actions, Variables/)
  })

  it.each(['https://ops.example.test', 'https://ops.example.test/'])('lets %j through', (origin) => {
    expect(guard(origin).status).toBe(0)
  })
})
