#!/usr/bin/env node
'use strict'

// Without arguments: the whole ordinary suite in one run.
// --part=n/6: one deterministic part of the catalog. --merge=<directory>: the parts
// must all have passed on this checkout, and together be the catalog exactly once.
// --merge-full: only the full E2E job, with all six parts from this exact attempt.

const { isUtf8 } = require('node:buffer')
const { execFileSync, spawnSync } = require('node:child_process')
const { createHash, randomUUID } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const partCount = 6
const [mode, ...extraArguments] = process.argv.slice(2)
const partIndex = Number(/^--part=([1-9])\/6$/.exec(mode ?? '')?.[1] ?? 0)
const fullMerge = mode === '--merge-full'
const mergeDirectory = fullMerge
  ? path.join(process.env.RUNNER_TEMP || '', 'gridex-full-unit-parts')
  : /^--merge=(.+)$/.exec(mode ?? '')?.[1]
const artifact = path.join(root, 'e2e-artifacts', 'ordinary-unit')
const maxBytes = 1024 * 1024
// Files under ten seconds are not listed in ordinary-unit-durations.json. This is about their mean with loading.
const usualSeconds = 2
const runId = randomUUID()
const receiptName = `vitest-file-receipt-${runId}.json`
const executionPath = path.join(artifact, 'execution.json')
const binding = {
  runId: process.env.GITHUB_RUN_ID ?? null,
  runAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null,
  job: process.env.GITHUB_JOB ?? null,
}
const execution = {
  schema: 'gridex-ordinary-unit-execution-v1',
  command: 'npm test',
  unitRunId: runId,
  workflowJob: binding,
  source: null,
  state: 'incomplete',
  reason: 'initializing',
  expectedFiles: null,
  processExit: null,
  result: null,
  receiptSha256: null,
  ...(partIndex && { part: { index: partIndex, count: partCount }, catalogSha256: null }),
  ...(mergeDirectory && { command: 'merge of ordinary unit parts', parts: [] }),
}
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const execOptions = { cwd: root, encoding: 'utf8', timeout: 90_000, maxBuffer: maxBytes }

function save() {
  const temporary = `${executionPath}.tmp`
  const fd = fs.openSync(temporary, 'wx', 0o600)
  try {
    fs.writeFileSync(fd, `${JSON.stringify(execution)}\n`)
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
  fs.renameSync(temporary, executionPath)
  const directory = fs.openSync(artifact, 'r')
  try {
    fs.fsyncSync(directory)
  } finally {
    fs.closeSync(directory)
  }
}

function repositoryPath(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) throw new Error('invalid_file')
  const relative = path.relative(root, file).split(path.sep).join('/')
  if (!relative || relative.startsWith('../') || path.isAbsolute(relative)) throw new Error('outside_checkout')
  return relative
}

function readReceipt(file = path.join(artifact, receiptName)) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
  try {
    const stat = fs.fstatSync(fd)
    if (!stat.isFile() || stat.size > maxBytes) throw new Error('receipt_file')
    const bytes = Buffer.alloc(stat.size + 1)
    const length = fs.readSync(fd, bytes, 0, bytes.length, 0)
    if (length !== stat.size) throw new Error('receipt_size')
    const body = bytes.subarray(0, length)
    if (!isUtf8(body)) throw new Error('receipt_encoding')
    return { body, data: JSON.parse(body.toString('utf8')) }
  } finally {
    fs.closeSync(fd)
  }
}

function sameSource(data) {
  return data.source?.commit === execution.source.commit && data.source?.tree === execution.source.tree
    && data.source?.clean === true && data.sourceUnchanged === true
}

function checkoutStillMatches() {
  const [commit, tree] = execFileSync('git', ['--no-replace-objects', 'rev-parse', 'HEAD', 'HEAD^{tree}'], execOptions).trim().split('\n')
  return commit === execution.source.commit && tree === execution.source.tree
    && execFileSync('git', ['status', '--porcelain', '--untracked-files=normal'], execOptions).trim() === ''
}

function verifyReceipt(data, run = { unitRunId: runId, workflowJob: binding, expectedFiles: execution.expectedFiles }) {
  if (data.schema !== 'gridex-vitest-file-receipt-v1' || data.ordinaryUnitRunId !== run.unitRunId || !sameSource(data)) return false
  const job = data.workflowJob
  if (run.workflowJob.job === null ? job !== null : job?.runId !== run.workflowJob.runId ||
    job?.runAttempt !== run.workflowJob.runAttempt || job?.job !== run.workflowJob.job) return false
  if (data.state !== 'complete' || data.integrityFailures !== 0 || !['passed', 'failed'].includes(data.reason) ||
    !Array.isArray(data.files) || !data.files.every((row) => ['passed', 'failed', 'skipped'].includes(row.status)) ||
    !Number.isSafeInteger(data.unhandledErrorCount) || data.unhandledErrorCount < 0) return false
  const observedFiles = data.files.map(({file}) => file).sort()
  return data.expectedFileCount === run.expectedFiles.length &&
    JSON.stringify(observedFiles) === JSON.stringify(run.expectedFiles)
}

/**
 * Every file belongs to exactly one part. The slowest file goes first, always to the part with the
 * least time so far. Measured seconds only balance the parts: a file that is not listed gets the
 * usual weight and still runs. The same checkout always gives the same parts.
 */
function partFiles(files, index) {
  const measured = new Map(Object.entries(JSON.parse(fs.readFileSync(path.join(root, 'scripts/lib/ordinary-unit-durations.json'), 'utf8'))))
  const weight = (file) => {
    const seconds = measured.get(file)
    return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : usualSeconds
  }
  const order = files.map((file) => ({ file, seconds: weight(file), key: digest(file) }))
    .sort((a, b) => b.seconds - a.seconds || (a.key < b.key ? -1 : 1))
  const parts = Array.from({ length: partCount }, () => ({ seconds: 0, files: [] }))
  for (const { file, seconds } of order) {
    const part = parts.reduce((least, next) => (next.seconds < least.seconds ? next : least))
    part.files.push(file)
    part.seconds += seconds
  }
  return parts[index - 1].files.sort()
}

function mergeParts(files) {
  const directory = path.resolve(root, mergeDirectory)
  const names = fs.readdirSync(directory).sort()
  if (names.length !== partCount) throw new Error('part_missing')
  const seen = new Set()
  const runs = new Set()
  const observed = []
  for (const name of names) {
    const { body: partBody, data: part } = readReceipt(path.join(directory, name, 'execution.json'))
    const index = part.part?.index
    if (part.schema !== execution.schema || part.part?.count !== partCount || !Number.isInteger(index) || index < 1 || index > partCount || seen.has(index)) throw new Error('part_identity')
    seen.add(index)
    if (part.source?.commit !== execution.source.commit || part.source?.tree !== execution.source.tree || part.catalogSha256 !== digest(JSON.stringify(files))) throw new Error('part_source')
    // A rerun of only the failed jobs keeps the passed parts from an earlier attempt of the same run.
    const job = part.workflowJob
    if (binding.job === null ? job?.job !== null : job?.job !== 'ordinary-unit-part' || job.runId !== binding.runId
      || !/^[1-9][0-9]{0,19}$/.test(job.runAttempt ?? '') || Number(job.runAttempt) > Number(binding.runAttempt)) throw new Error('part_job')
    if (fullMerge && (job.runAttempt !== binding.runAttempt ||
        name !== `gridex-full-unit-${binding.runId}-${binding.runAttempt}-${index}` ||
        part.reason !== 'catalog_verified' || part.command !== 'npm test' || runs.has(part.unitRunId))) {
      throw new Error('full_part_binding')
    }
    runs.add(part.unitRunId)
    if (part.state !== 'complete' || part.result !== 'passed' || part.processExit !== 0) throw new Error('part_not_passed')
    if (JSON.stringify(part.expectedFiles) !== JSON.stringify(partFiles(files, index))) throw new Error('part_files')
    if (!/^[0-9a-f-]{36}$/.test(part.unitRunId ?? '')) throw new Error('part_run')
    const { body, data } = readReceipt(path.join(directory, name, `vitest-file-receipt-${part.unitRunId}.json`))
    if (digest(body) !== part.receiptSha256 || !verifyReceipt(data, part) || data.reason !== 'passed' || data.unhandledErrorCount !== 0
      || data.files.some((row) => row.status === 'failed')
      || (fullMerge && !data.files.some((row) => row.status === 'passed'))) throw new Error('part_receipt')
    observed.push(...data.files.map(({file}) => file))
    fs.writeFileSync(path.join(artifact, `part-${index}-execution.json`), partBody, { flag: 'wx', mode: 0o600 })
    fs.writeFileSync(path.join(artifact, `part-${index}-vitest-file-receipt.json`), body, { flag: 'wx', mode: 0o600 })
    execution.parts.push({ index, runAttempt: job.runAttempt, unitRunId: part.unitRunId, fileCount: data.files.length, receiptSha256: part.receiptSha256 })
  }
  // No file missing and none twice, whatever the parts claim about themselves.
  if (JSON.stringify(observed.sort()) !== JSON.stringify(files)) throw new Error('part_union')
  if (!checkoutStillMatches()) throw new Error('checkout_changed')
  execution.state = 'complete'
  execution.reason = 'parts_verified'
  execution.result = 'passed'
  execution.processExit = 0
  if (fullMerge) console.log(`Verified ${partCount} ordinary parts covering ${files.length} files`)
  return 0
}

function main() {
  if (extraArguments.length > 0 || (mode !== undefined && !partIndex && !mergeDirectory) || partIndex > partCount) return 1
  fs.mkdirSync(path.dirname(artifact), { recursive: true })
  if (!fs.lstatSync(path.dirname(artifact)).isDirectory()) return 1
  fs.mkdirSync(artifact, { mode: 0o700 })
  save()
  try {
    const number = /^[1-9][0-9]{0,19}$/
    if (fullMerge && (process.env.GITHUB_ACTIONS !== 'true' || process.env.PARTS_RESULT !== 'success'
      || !path.isAbsolute(mergeDirectory) || !process.env.GITHUB_REPOSITORY || !process.env.GITHUB_REF
      || process.env.GITHUB_WORKFLOW_REF !== `${process.env.GITHUB_REPOSITORY}/.github/workflows/full-e2e.yml@${process.env.GITHUB_REF}`
      || !['push', 'schedule', 'workflow_dispatch'].includes(process.env.GITHUB_EVENT_NAME))) throw new Error('wrong_full_job')
    if (process.env.GITHUB_ACTIONS === 'true') {
      const expectedJob = partIndex ? 'ordinary-unit-part' : fullMerge ? 'full' : 'quality-release-gates'
      if (binding.job !== expectedJob || !number.test(binding.runId ?? '') || !number.test(binding.runAttempt ?? '')) {
        throw new Error('wrong_ci_job')
      }
    } else if (Object.values(binding).some((value) => value !== null)) {
      throw new Error('partial_ci_context')
    }
    const [commit, tree] = execFileSync('git', ['--no-replace-objects', 'rev-parse', 'HEAD', 'HEAD^{tree}'], execOptions).trim().split('\n')
    if (![commit, tree].every((value) => /^[a-f0-9]{40}$/.test(value))) throw new Error('checkout_source')
    execution.source = { commit, tree }
    if (fullMerge && (commit !== process.env.GITHUB_SHA || !checkoutStillMatches())) throw new Error('full_checkout')
    execution.reason = 'collecting_catalog'
    save()
    const env = { ...process.env, CI: 'true' }
    delete env.GRIDEX_ORDINARY_UNIT_RECEIPT_ID
    const records = JSON.parse(execFileSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'list', '--filesOnly', '--json'], { ...execOptions, env }))
    const files = records.map(({file}) => repositoryPath(file)).sort()
    const catalog = new Set(files)
    if (files.length < 1 || files.length > 10_000 || catalog.size !== files.length || Buffer.byteLength(JSON.stringify(files)) > maxBytes - 4096) throw new Error('unit_catalog')
    const tracked = new Set(execFileSync('git', ['--no-replace-objects', 'ls-tree', '-r', '-z', '--name-only', commit, '--', '__tests__'], execOptions).split('\0'))
    if (files.some((file) => !tracked.has(file))) throw new Error('untracked_unit_file')
    if (fullMerge && [...tracked].some((file) => file.endsWith('.test.ts') && !catalog.has(file))) throw new Error('incomplete_unit_catalog')
    execution.expectedFiles = partIndex ? partFiles(files, partIndex) : files
    // Without file arguments npm test would run the whole suite.
    if (execution.expectedFiles.length === 0) throw new Error('empty_part')
    if (partIndex) execution.catalogSha256 = digest(JSON.stringify(files))
    if (mergeDirectory) {
      execution.reason = 'verifying_parts'
      return mergeParts(files)
    }
    execution.reason = 'running_npm_test'
    save()

    const child = spawnSync('npm', partIndex ? ['test', '--', ...execution.expectedFiles] : ['test'], { cwd: root, stdio: 'inherit', env: { ...env, GRIDEX_ORDINARY_UNIT_RECEIPT_ID: runId } })
    execution.processExit = child.status
    execution.reason = child.status === null ? 'npm_interrupted' : 'receipt_unverified'
    if (child.status !== null && [0, 1].includes(child.status)) {
      try {
        const { body, data } = readReceipt()
        const failed = data.reason === 'failed' || data.unhandledErrorCount > 0 || data.files?.some((row) => row.status === 'failed')
        if (verifyReceipt(data) && checkoutStillMatches() && failed === (child.status !== 0)) {
          execution.receiptSha256 = digest(body)
          execution.state = 'complete'
          execution.reason = 'catalog_verified'
          execution.result = failed ? 'failed' : data.files.some((row) => row.status === 'passed') ? 'passed' : 'skipped'
        }
      } catch {
        // A missing or invalid sibling receipt remains incomplete.
      }
    }
    return child.status === 0 && execution.state === 'complete' && execution.result === 'passed' ? 0 : child.status || 1
  } catch (error) {
    if (mergeDirectory) {
      execution.reason = /^[a-z_]{1,40}$/.test(error?.message ?? '') ? error.message : 'parts_unverified'
      console.error(`Ordinary unit parts were not accepted: ${execution.reason}`)
    }
    return 1
  } finally {
    save()
  }
}

process.exitCode = main()
