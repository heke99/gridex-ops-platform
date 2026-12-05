#!/usr/bin/env node
// C1 staging proof orchestrator.
//   GRIDEX_C1_TARGET=plan     no target: writes NOT_RUN/NOT_PROVABLE receipts (shows the catalogue and guards).
//   GRIDEX_C1_TARGET=local    loopback Supabase (owned local stack), synthetic spot month allowed.
//   GRIDEX_C1_TARGET=staging  approved staging project only (same guards as full-e2e runtime-staging).
// Runs scripts/staging-c1-proof.scenario.test.ts, then writes one receipt per finding
// (commit, steps, observed result, sha256 of artifacts) plus SHA256SUMS.
// Exit: 0 when every provable finding PASSED, 1 when any FAILED or NOT_RUN, 2 on refused target.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { VERDICT, buildReceipts, sha256, sha256Manifest, targetError } from './lib/staging-c1-proof-findings.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const target = String(process.env.GRIDEX_C1_TARGET || 'plan').toLowerCase()
const outDir = path.resolve(root, process.env.GRIDEX_C1_OUT_DIR || 'e2e-artifacts/staging-c1-proof')
const runId = process.env.GRIDEX_C1_RUN_ID || `${Date.now()}-${randomUUID().slice(0, 8)}`

const refused = targetError({ ...process.env, GRIDEX_C1_TARGET: target })
if (refused) {
  console.error(`C1 proof refused: ${refused}`)
  process.exit(2)
}

const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' }).stdout.trim()
const commit = git('rev-parse', 'HEAD')
const expected = String(process.env.GRIDEX_C1_EXPECTED_SHA || '').trim()
if (target === 'staging' && (!/^[0-9a-f]{40}$/.test(expected) || expected !== commit)) {
  console.error(`C1 proof refused: checked-out commit ${commit} is not the expected exact commit ${expected || '(missing)'}`)
  process.exit(2)
}
const dirty = git('status', '--porcelain', '--untracked-files=no')

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

let scenarioExit = null
if (target !== 'plan') {
  const child = spawnSync(process.execPath, [path.join(root, 'node_modules/vitest/vitest.mjs'), 'run', '--config', 'scripts/staging-c1-proof.config.ts'], {
    cwd: root, stdio: 'inherit',
    env: { ...process.env, GRIDEX_C1_TARGET: target, GRIDEX_C1_OUT_DIR: outDir, GRIDEX_C1_RUN_ID: runId, GRIDEX_E2E_ALLOW_OUTBOUND: 'NO' },
  })
  scenarioExit = child.status
}

const stepsFile = path.join(outDir, 'steps.json')
const log = fs.existsSync(stepsFile) ? JSON.parse(fs.readFileSync(stepsFile, 'utf8')) : { steps: [], refused_outbound: [] }

function listFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? listFiles(full) : [full]
  })
}
const artifactEntries = listFiles(outDir).filter(file => !file.includes(`${path.sep}receipts${path.sep}`) && !file.endsWith('SHA256SUMS'))
  .map(file => ({ path: path.relative(outDir, file), sha256: sha256(fs.readFileSync(file)) }))

const receipts = buildReceipts({ commit, target, runId, steps: log.steps, artifacts: artifactEntries })
fs.mkdirSync(path.join(outDir, 'receipts'), { recursive: true })
for (const receipt of receipts) {
  receipt.working_tree_clean = dirty === ''
  receipt.scenario_exit = scenarioExit
  receipt.refused_outbound = log.refused_outbound ?? []
  fs.writeFileSync(path.join(outDir, 'receipts', `${receipt.finding_id}.json`), `${JSON.stringify(receipt, null, 2)}\n`)
}
const summary = {
  run_id: runId, commit, target, working_tree_clean: dirty === '', scenario_exit: scenarioExit,
  generated_at: new Date().toISOString(),
  verdicts: Object.fromEntries(receipts.map(receipt => [receipt.finding_id, receipt.verdict])),
}
fs.writeFileSync(path.join(outDir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`)
const all = listFiles(outDir).filter(file => !file.endsWith('SHA256SUMS')).map(file => ({ path: path.relative(outDir, file), sha256: sha256(fs.readFileSync(file)) }))
fs.writeFileSync(path.join(outDir, 'SHA256SUMS'), sha256Manifest(all))

for (const receipt of receipts) console.log(`${receipt.finding_id.padEnd(13)} ${receipt.verdict}${receipt.reason ? `  ${String(receipt.reason).slice(0, 160)}` : ''}`)
const open = receipts.filter(receipt => receipt.verdict === VERDICT.FAILED || receipt.verdict === VERDICT.NOT_RUN)
process.exit(target === 'plan' ? 0 : open.length === 0 && scenarioExit === 0 ? 0 : 1)
