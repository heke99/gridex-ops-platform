const { spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

const repository = 'heke99/gridex-ops-platform'
const repositoryId = 1190539955
const shaPattern = /^[0-9a-f]{40}$/
const hashPattern = /^[0-9a-f]{64}$/
const archiveLimit = 64 * 1024 * 1024
const positiveId = value => Number.isSafeInteger(value) && value > 0
const hash = bytes => createHash('sha256').update(bytes).digest('hex')

function requireEvidence(condition, code) {
  if (!condition) throw new Error(code)
}

// The Full runner executes smoke and fullOnly once per ID, in declaration order.
const fullScenarios = require('./lib/ops-full-scenarios.json')

function matchesFullScenarios(results) {
  return results.length === fullScenarios.length && fullScenarios.every(([id, category, kind, command], index) => {
    const row = results[index]
    if (row.id !== id || row.category !== category || row.kind !== kind) return false
    if (kind === 'npm') return row.script === command
    return kind === 'node' && row.file === command && Array.isArray(row.args) && row.args.length === 0
  })
}

function inventory(response, key) {
  requireEvidence(Array.isArray(response?.[key]) && response.total_count === response[key].length,
    'release_evidence_inventory_incomplete')
  return response[key]
}

function verifyReleaseEvidence({ sha, tree, api, readFullEvidence }) {
  requireEvidence(shaPattern.test(sha) && shaPattern.test(tree), 'release_evidence_source_invalid')
  const commit = api('git/commits/' + sha)
  requireEvidence(commit?.sha === sha && commit.tree?.sha === tree, 'release_evidence_source_mismatch')
  const runs = inventory(api('actions/runs?head_sha=' + sha + '&per_page=100'), 'workflow_runs')
  const jobCache = new Map()
  function jobsFor(run) {
    requireEvidence(positiveId(run.id) && positiveId(run.run_attempt), 'release_evidence_attempt_invalid')
    const key = 'actions/runs/' + run.id + '/attempts/' + run.run_attempt
    if (!jobCache.has(key)) jobCache.set(key, inventory(api(key + '/jobs?per_page=100'), 'jobs'))
    return jobCache.get(key)
  }
  const specifications = [
    ['ops-hardening.yml', [
      ['verify'],
      ['quality-release-gates', run => 'gridex-ordinary-unit-' + run.id + '-' + run.run_attempt],
      ['clean-migration-replay', () => 'gridex-rem-002-clean-replay'],
      ['upgrade-migration-replay', () => 'gridex-rem-002-upgrade-replay'],
    ]],
    ['full-e2e.yml', [
      ['full', run => 'gridex-e2e-full-' + run.id],
      ['coverage', run => 'gridex-coverage-' + run.id],
    ]],
    ['full-e2e.yml', [['runtime-staging', run => 'gridex-e2e-runtime-' + run.id]], true],
    ['full-e2e.yml', [['real-customer-staging', run => 'gridex-e2e-real-customer-' + run.id]], true],
    ['browser-quality-e2e.yml', [['staging-quality-certificate', run => 'gridex-staging-quality-certificate-' + run.id]], true],
  ]
  return specifications.flatMap(([workflow, requirements, staging]) => {
    let matching = runs.filter(run => run.path === '.github/workflows/' + workflow
      && (staging ? ['schedule', 'workflow_dispatch'].includes(run.event) : run.event === 'push')
      && run.head_branch === 'main' && run.head_sha === sha)
    if (staging) {
      // Separate runtime and real dispatches intentionally skip the other mode.
      const target = requirements[0][0]
      matching = matching.filter(run => jobsFor(run).some(job => job.name === target && job.conclusion !== 'skipped'))
    }
    requireEvidence(matching.length > 0 && matching.every(run => positiveId(run.run_number)), 'release_evidence_producer_missing:' + workflow)
    const latest = Math.max(...matching.map(run => run.run_number))
    const selected = matching.filter(run => run.run_number === latest)
    const run = selected[0]
    requireEvidence(selected.length === 1 && run.repository?.id === repositoryId && run.head_repository?.id === repositoryId
      && run.repository.full_name === repository && run.head_repository.full_name === repository
      && positiveId(run.id) && positiveId(run.run_attempt), 'release_evidence_producer_unqualified:' + workflow)
    requireEvidence(run.status === 'completed' && run.conclusion === 'success', 'release_evidence_producer_not_successful:' + workflow)
    const attemptPath = 'actions/runs/' + run.id + '/attempts/' + run.run_attempt
    const attempt = api(attemptPath)
    const attemptStart = Date.parse(attempt?.run_started_at), attemptEnd = Date.parse(attempt?.updated_at)
    requireEvidence(attempt?.id === run.id && attempt.run_attempt === run.run_attempt && attempt.run_number === run.run_number
      && attempt.path === run.path && attempt.event === run.event && attempt.head_branch === 'main' && attempt.head_sha === sha
      && attempt.repository?.id === repositoryId && attempt.head_repository?.id === repositoryId
      && attempt.status === 'completed' && attempt.conclusion === 'success'
      && Number.isFinite(attemptStart) && attemptStart <= attemptEnd, 'release_evidence_attempt_unqualified:' + workflow)
    const jobs = jobsFor(run)
    const artifacts = inventory(api('actions/runs/' + run.id + '/artifacts?per_page=100'), 'artifacts')
    return requirements.map(([name, artifactName]) => {
      const candidates = jobs.filter(job => job.name === name)
      const job = candidates[0]
      const started = Date.parse(job?.started_at), ended = Date.parse(job?.completed_at)
      // GitHub can return inherited jobs with the current attempt number but old timestamps.
      requireEvidence(candidates.length === 1 && positiveId(job.id) && job.head_sha === sha && job.run_id === run.id
        && job.run_attempt === run.run_attempt && job.status === 'completed' && job.conclusion === 'success'
        && attemptStart <= started && started <= ended && ended <= attemptEnd,
      'release_evidence_job_unqualified:' + name)
      const result = { workflow, run_id: run.id, run_attempt: run.run_attempt, job: name, job_id: job.id }
      if (!artifactName) return result

      const baseName = artifactName(run)
      const runtime = staging && workflow === 'full-e2e.yml'
      const bundled = run.event === 'schedule' || jobs.some(item => item.name === 'manual-all-evidence' && item.conclusion !== 'skipped')
      const expectedName = runtime && bundled ? baseName + '-' + run.run_attempt : baseName
      const sameName = artifacts.filter(artifact => artifact.name === expectedName && artifact.expired === false)
      // Only a timestamp before this exact job can exclude a retained upload.
      const currentUploads = sameName.filter(artifact => {
        const created = Date.parse(artifact.created_at)
        requireEvidence(Number.isFinite(created) && created <= ended, 'release_evidence_artifact_unqualified:' + name)
        return started <= created
      })
      const [artifact] = currentUploads
      requireEvidence(currentUploads.length === 1 && positiveId(artifact.id) && positiveId(artifact.size_in_bytes)
        && /^sha256:[0-9a-f]{64}$/.test(artifact.digest)
        && artifact.workflow_run?.id === run.id && artifact.workflow_run.head_sha === sha
        && artifact.workflow_run.head_branch === 'main' && artifact.workflow_run.repository_id === repositoryId
        && artifact.workflow_run.head_repository_id === repositoryId, 'release_evidence_artifact_unqualified:' + name)

      if (name === 'full') {
        requireEvidence(artifact.size_in_bytes <= archiveLimit, 'release_evidence_full_archive_too_large')
        const { receipt, reportBytes } = readFullEvidence(artifact)
        requireEvidence(receipt?.format === 'gridex_runner_execution_artifact_v1' && receipt.mode === 'full'
          && receipt.sourceUnchanged === true && receipt.source?.checkoutClean === true
          && receipt.source.candidateSha === sha && receipt.source.candidateTree === tree && receipt.source.eventSha === sha
          && receipt.source.runId === String(run.id) && receipt.source.runAttempt === String(run.run_attempt)
          && Array.isArray(receipt.files), 'release_evidence_full_receipt_unqualified')
        const reports = receipt.files.filter(file => file?.path === 'gridex-e2e-report.json')
        requireEvidence(reports.length === 1 && hashPattern.test(reports[0].sha256) && hash(reportBytes) === reports[0].sha256,
          'release_evidence_full_report_digest_mismatch')
        const report = JSON.parse(reportBytes)
        requireEvidence(report?.schema_version === 2 && report.suite === 'gridex-full-production-e2e' && report.mode === 'full'
          && report.status === 'passed' && Array.isArray(report.results) && report.results.length > 0
          && report.summary?.total === report.results.length && report.summary.passed === report.results.length
          && report.summary.failed === 0 && report.results.every(row => row.status === 'passed' && row.exit_code === 0),
        'release_evidence_full_report_unqualified')
        requireEvidence(matchesFullScenarios(report.results), 'release_evidence_full_scenarios_unqualified')
      }
      return { ...result, artifact_id: artifact.id, artifact_digest: artifact.digest }
    })
  })
}

function command(executable, args, maxBuffer = 4 * 1024 * 1024) {
  const result = spawnSync(executable, args, { timeout: 60000, maxBuffer, stdio: ['ignore', 'pipe', 'ignore'] })
  requireEvidence(result.status === 0 && Buffer.isBuffer(result.stdout), 'release_evidence_command_failed:' + executable)
  return result.stdout
}

function github(endpoint, maxBuffer) {
  return command('gh', ['api', '--hostname', 'github.com', '--method', 'GET', 'repos/' + repository + '/' + endpoint], maxBuffer)
}

function readFullEvidence(artifact) {
  const archive = github('actions/artifacts/' + artifact.id + '/zip', archiveLimit)
  requireEvidence(archive.length === artifact.size_in_bytes && 'sha256:' + hash(archive) === artifact.digest,
    'release_evidence_full_archive_digest_mismatch')
  const directory = mkdtempSync(join(tmpdir(), 'gridex-production-proof-'))
  try {
    const file = join(directory, 'full.zip')
    writeFileSync(file, archive)
    const members = command('unzip', ['-Z1', file]).toString().split(/\r?\n/)
    function read(name) {
      requireEvidence(members.filter(member => member === name).length === 1, 'release_evidence_full_member_unqualified')
      return command('unzip', ['-p', file, name])
    }
    return { receipt: JSON.parse(read('gridex-executed-evidence.json')), reportBytes: read('gridex-e2e-report.json') }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

if (require.main === module) {
  try {
    requireEvidence(process.env.GITHUB_REPOSITORY === repository && process.env.GITHUB_REPOSITORY_ID === String(repositoryId)
      && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' && process.env.GITHUB_REF === 'refs/heads/main',
    'release_evidence_dispatch_unqualified')
    const git = ref => command('git', ['--no-replace-objects', 'rev-parse', ref]).toString().trim()
    const sha = git('HEAD'), tree = git('HEAD^{tree}')
    requireEvidence(sha === process.env.GITHUB_SHA
      && command('git', ['status', '--porcelain', '--untracked-files=normal']).length === 0, 'release_evidence_checkout_unqualified')
    const evidence = verifyReleaseEvidence({ sha, tree, api: path => JSON.parse(github(path)), readFullEvidence })
    console.log(JSON.stringify({ source_sha: sha, source_tree: tree, repository_release_evidence: evidence }))
  } catch (error) {
    const message = error instanceof Error && /^release_evidence_[a-zA-Z0-9_.:-]+$/.test(error.message)
      ? error.message : 'release_evidence_unavailable'
    console.error(message)
    process.exitCode = 1
  }
}

module.exports = { verifyReleaseEvidence }
