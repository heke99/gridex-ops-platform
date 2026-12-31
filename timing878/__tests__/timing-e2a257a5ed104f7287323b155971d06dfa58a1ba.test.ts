import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { load } = require('js-yaml')
const { verifyReleaseEvidence } = require('../scripts/gridex-verify-production-release-evidence.cjs')
const scenarios: string[][] = require('../scripts/lib/ops-full-scenarios.json')
const sha='e2a257a5ed104f7287323b155971d06dfa58a1ba',tree='d711eb3a94e5ae879f1a25fa95cbf9ba8b517446'
const repository = { id: 1190539955, full_name: 'heke99/gridex-ops-platform' }
const time = '2026-11-28T16:00:00Z'

function fixture() {
  const runs = ['ops-hardening.yml', 'full-e2e.yml', 'full-e2e.yml', 'browser-quality-e2e.yml'].map((workflow, index) => ({
    id: index + 101, run_attempt: 2, run_number: 4 + index, event: index < 2 ? 'push' : 'workflow_dispatch', head_branch: 'main', head_sha: sha,
    path: '.github/workflows/' + workflow, repository, head_repository: repository, status: 'completed', conclusion: 'success',
  }))
  const attempts = runs.map(run => ({ ...run, run_started_at: time, updated_at: '2026-11-28T16:21:00Z' }))
  const jobs = [
    ['verify', 'quality-release-gates', 'clean-migration-replay', 'upgrade-migration-replay'],
    ['full', 'coverage'],
    ['runtime-staging', 'real-customer-staging', 'manual-all-evidence'],
    ['staging-quality-certificate'],
  ].map((group, index) => group.map((name, position) => ({
    name, id: 300 + index * 10 + position, head_sha: sha, run_id: runs[index].id, run_attempt: 2, status: 'completed',
    conclusion: 'success', started_at: time, completed_at: '2026-11-28T16:20:00Z',
  })))
  const artifacts = [
    ['gridex-ordinary-unit-101-2', 'gridex-rem-002-clean-replay', 'gridex-rem-002-upgrade-replay'],
    ['gridex-e2e-full-102', 'gridex-coverage-102'],
    ['gridex-e2e-runtime-103-2', 'gridex-e2e-real-customer-103-2'],
    ['gridex-staging-quality-certificate-104'],
  ].map((group, index) => group.map((name, position) => ({
    name, id: 600 + index * 10 + position, digest: 'sha256:' + 'd'.repeat(64), expired: false, size_in_bytes: 1,
    created_at: '2026-11-28T16:19:55Z', workflow_run: {
      id: runs[index].id, repository_id: repository.id, head_repository_id: repository.id, head_sha: sha, head_branch: 'main',
    },
  })))
  const commit = { sha, tree: { sha: tree } }
  const report = {
    schema_version: 2, suite: 'gridex-full-production-e2e', mode: 'full', status: 'passed',
    results: scenarios.map(([id, category, kind, command]) => ({
      id, category, kind, status: 'passed', exit_code: 0,
      ...(kind === 'npm' ? { script: command } : { file: command, args: [] }),
    })),
    summary: { total: scenarios.length, passed: scenarios.length, failed: 0 },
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
        if (path === 'actions/runs?head_sha=' + sha + '&per_page=100') return { workflow_runs: runs, total_count: runs.length }
        const index = runs.findIndex(run => path.startsWith('actions/runs/' + run.id + '/'))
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

const prior='f2a8b02fe1e81d93e22fcf3c0939b41795c756dc'
it('accepts same SHA for all nine synthetic jobs',()=>expect(fixture().verify()).toHaveLength(9))
it.each([0,1,2,3])('rejects a previous head at producer %i',i=>{
  const data=fixture()
  data.runs[i].head_sha=prior
  expect(data.verify).toThrow(/release_evidence_producer_missing/)
})
it.each([2,3])('rejects staging evidence at the previous head in each layer of producer %i',i=>{
  for (const stage of ['attempt','job','artifact']) {
    const data=fixture()
    if (stage==='attempt') data.attempts[i].head_sha=prior
    if (stage==='job') data.jobs[i][0].head_sha=prior
    if (stage==='artifact') data.artifacts[i][0].workflow_run.head_sha=prior
    expect(data.verify).toThrow(/release_evidence_(attempt|job|artifact)_unqualified/)
  }
})
it('accepts a delayed schedule only for its own event SHA',()=>{
  const data=fixture()
  for (const i of [2,3]) data.runs[i].event=data.attempts[i].event='schedule'
  expect(data.verify()).toHaveLength(9)
  data.runs[3].head_sha=prior
  expect(data.verify).toThrow(/release_evidence_producer_missing/)
})
it('rejects an earlier green result if the newer same-mode run is still queued',()=>{
  const data=fixture()
  data.runs.push({...data.runs[3],id:105,run_number:11,status:'in_progress'})
  data.attempts.push({...data.attempts[3],id:105,run_number:11})
  data.jobs.push(data.jobs[3].map(job=>({...job,run_id:105,conclusion:'queued'})))
  expect(data.verify).toThrow(/release_evidence_producer_not_successful/)
})
