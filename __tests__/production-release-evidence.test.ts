import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { load } = require('js-yaml')
const { verifyReleaseEvidence } = require('../scripts/gridex-verify-production-release-evidence.cjs')
const sha = 'a'.repeat(40), tree = 'b'.repeat(40)
const repository = { id: 1190539955, full_name: 'heke99/gridex-ops-platform' }
const time = '2026-11-28T16:00:00Z'

function fixture() {
  const runs = ['ops-hardening.yml', 'full-e2e.yml'].map((workflow, index) => ({
    id: index + 101, run_attempt: 2, run_number: 4, event: 'push', head_branch: 'main', head_sha: sha,
    path: '.github/workflows/' + workflow, repository, head_repository: repository, status: 'completed', conclusion: 'success',
  }))
  const attempts = runs.map(run => ({ ...run, run_started_at: time, updated_at: '2026-11-28T16:21:00Z' }))
  const jobs = [
    ['verify', 'quality-release-gates', 'clean-migration-replay', 'upgrade-migration-replay'],
    ['full', 'coverage'],
  ].map((group, index) => group.map((name, position) => ({
    name, id: 300 + index * 10 + position, head_sha: sha, run_id: runs[index].id, run_attempt: 2, status: 'completed',
    conclusion: 'success', started_at: time, completed_at: '2026-11-28T16:20:00Z',
  })))
  const artifacts = [
    ['gridex-ordinary-unit-101-2', 'gridex-rem-002-clean-replay', 'gridex-rem-002-upgrade-replay'],
    ['gridex-e2e-full-102', 'gridex-coverage-102'],
  ].map((group, index) => group.map((name, position) => ({
    name, id: 600 + index * 10 + position, digest: 'sha256:' + 'd'.repeat(64), expired: false, size_in_bytes: 1,
    created_at: '2026-11-28T16:19:55Z', workflow_run: {
      id: runs[index].id, repository_id: repository.id, head_repository_id: repository.id, head_sha: sha, head_branch: 'main',
    },
  })))
  const commit = { sha, tree: { sha: tree } }
  const report = {
    schema_version: 2, suite: 'gridex-full-production-e2e', mode: 'full', status: 'passed',
    results: [{ status: 'passed', exit_code: 0 }], summary: { total: 1, passed: 1, failed: 0 },
  }
  const digest = (value: Buffer) => createHash('sha256').update(value).digest('hex')
  const receipt = {
    format: 'gridex_runner_execution_artifact_v1', mode: 'full', sourceUnchanged: true,
    source: { checkoutClean: true, candidateSha: sha, candidateTree: tree, eventSha: sha, runId: '102', runAttempt: '2' },
    files: [{ path: 'gridex-e2e-report.json', sha256: digest(Buffer.from(JSON.stringify(report))) }],
  }
  let requestedFullBytes = 0
  function verify() {
    return verifyReleaseEvidence({
      sha, tree,
      api(path: string) {
        if (path === 'git/commits/' + sha) return commit
        if (path === 'actions/runs?head_sha=' + sha + '&event=push&per_page=100') return { workflow_runs: runs, total_count: runs.length }
        const index = path.startsWith('actions/runs/101/') ? 0 : 1
        if (path === 'actions/runs/' + runs[index].id + '/attempts/' + attempts[index].run_attempt) return attempts[index]
        if (path === 'actions/runs/' + runs[index].id + '/attempts/' + attempts[index].run_attempt + '/jobs?per_page=100') return { jobs: jobs[index], total_count: jobs[index].length }
        if (path === 'actions/runs/' + runs[index].id + '/artifacts?per_page=100') return { artifacts: artifacts[index], total_count: artifacts[index].length }
        throw Error('Unregistered synthetic GitHub path')
      },
      readFullEvidence(artifact: { id: number }) {
        expect(artifact.id).toBe(610)
        requestedFullBytes += 1
        return { receipt, reportBytes: Buffer.from(JSON.stringify(report)) }
      },
    })
  }
  return { runs, attempts, jobs, artifacts, commit, report, receipt, digest, verify, requestedFullBytes: () => requestedFullBytes }
}

describe('manual production release preflight', () => {
  it('runs after canonical source checkout and before provider credentials or deployment', () => {
    const workflows = load(readFileSync('.github/workflows/vercel-production-deploy.yml', 'utf8'))
    const steps = workflows.jobs.deploy.steps as { name?: string, uses?: string, run?: string, env?: Record<string, string> }[]
    const gate = steps.findIndex(step => step.run === 'node scripts/gridex-verify-production-release-evidence.cjs')
    expect(gate).toBeGreaterThan(steps.findIndex(step => step.uses === 'actions/checkout@v4'))
    expect(gate + 1).toBe(steps.findIndex(step => step.name === 'Detect Vercel deployment credential'))
    expect(steps.slice(0, gate + 1).every(step => !step.env?.VERCEL_TOKEN)).toBe(true)
    expect(workflows.jobs.deploy.env.VERCEL_TOKEN).toBeUndefined()
    expect(workflows.permissions.actions).toBe('read')
  })

  it('requires a main push for both workflows and accepts their six exact current jobs', () => {
    const data = fixture()
    data.runs.push({ ...data.runs[0], event: 'pull_request', head_branch: 'qualification', run_number: 100 })
    expect(data.verify()).toMatchObject([
      { job: 'verify', run_id: 101, run_attempt: 2 },
      { job: 'quality-release-gates', artifact_id: 600 },
      { job: 'clean-migration-replay', artifact_id: 601 },
      { job: 'upgrade-migration-replay', artifact_id: 602 },
      { job: 'full', artifact_id: 610 },
      { job: 'coverage', artifact_id: 611 },
    ])
  })

  it.each(['foreign tree', 'foreign repository', 'no main push', 'ambiguous run', 'newer failed run',
    'foreign attempt', 'failed native job', 'prior job attempt', 'inherited job relabelled as current', 'expired archive', 'missing archive', 'prior archive upload', 'ambiguous archive',
    'unrelated archive', 'invalid digest', 'oversize Full archive'] as const)('blocks before reading Full on %s', kind => {
    const data = fixture()
    switch (kind) {
      case 'foreign tree': data.commit.tree.sha = 'd'.repeat(40); break
      case 'foreign repository': data.runs[0].head_repository = { ...repository, id: 99 }; break
      case 'no main push': data.runs[0].head_branch = 'qualification'; break
      case 'ambiguous run': data.runs.push({ ...data.runs[0], id: 200 }); break
      case 'newer failed run': data.runs.push({ ...data.runs[0], id: 200, run_number: 6, conclusion: 'failure' }); break
      case 'foreign attempt': data.attempts[0].head_sha = 'd'.repeat(40); break
      case 'failed native job': data.jobs[0][2].conclusion = 'failure'; break
      case 'prior job attempt': data.jobs[0][2].run_attempt = 1; break
      case 'inherited job relabelled as current':
        data.attempts[0].run_started_at = '2026-11-28T16:05:00Z'
        break
      case 'expired archive': data.artifacts[0][1].expired = true; break
      case 'missing archive': data.artifacts[0].pop(); break
      case 'prior archive upload': data.artifacts[0][2].created_at = '2026-11-28T15:00:00Z'; break
      case 'ambiguous archive': data.artifacts[0].push({ ...data.artifacts[0][1], id: 900 }); break
      case 'unrelated archive': data.artifacts[0][2].workflow_run.head_sha = 'c'.repeat(40); break
      case 'invalid digest': data.artifacts[0][0].digest = 'unknown'; break
      case 'oversize Full archive': data.artifacts[1][0].size_in_bytes = 64 * 1024 * 1024 + 1; break
    }
    expect(data.verify).toThrow(/^release_evidence_/)
    expect(data.requestedFullBytes()).toBe(0)
  })

  it('accepts stable artifact names when their uploads belong to the actual new attempt', () => {
    const data = fixture()
    data.runs[0].run_attempt = 3
    data.attempts[0].run_attempt = 3
    data.artifacts[0][0].name = 'gridex-ordinary-unit-101-3'
    for (const job of data.jobs[0]) job.run_attempt = 3
    expect(data.verify()).toHaveLength(6)
  })

  it('selects the only current upload when prior attempts retain the same artifact names', () => {
    const data = fixture()
    data.artifacts[0].unshift({ ...data.artifacts[0][1], id: 700, created_at: '2026-11-28T15:00:00Z' })
    data.artifacts[1].push({ ...data.artifacts[1][0], id: 701, created_at: '2026-11-28T15:20:00Z' })
    expect(data.verify()).toMatchObject([
      { job: 'verify' }, { artifact_id: 600 }, { artifact_id: 601 }, { artifact_id: 602 }, { artifact_id: 610 }, { artifact_id: 611 },
    ])
    expect(data.requestedFullBytes()).toBe(1)
  })

  it.each(['unknown', '2026-11-28T16:20:01Z'])('holds an extra same-name upload with unqualified timing %s', created_at => {
    const data = fixture()
    data.artifacts[0].push({ ...data.artifacts[0][1], id: 702, created_at })
    expect(data.verify).toThrow('release_evidence_artifact_unqualified:clean-migration-replay')
    expect(data.requestedFullBytes()).toBe(0)
  })

  it('checks the real Full receipt and refuses stale custody, changed bytes, or a red report', () => {
    const stale = fixture()
    stale.receipt.source.runAttempt = '1'
    expect(stale.verify).toThrow('release_evidence_full_receipt_unqualified')
    const modified = fixture()
    modified.receipt.sourceUnchanged = false
    expect(modified.verify).toThrow('release_evidence_full_receipt_unqualified')
    const corrupt = fixture()
    corrupt.report.results[0].exit_code = 1
    expect(corrupt.verify).toThrow('release_evidence_full_report_digest_mismatch')
    corrupt.receipt.files[0].sha256 = corrupt.digest(Buffer.from(JSON.stringify(corrupt.report)))
    expect(corrupt.verify).toThrow('release_evidence_full_report_unqualified')
  })
})
