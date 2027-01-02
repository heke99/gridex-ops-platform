import { copyFileSync, readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { Script } from 'node:vm'
import { expect, it } from 'vitest'

// Consumer behaviour only. GitHub/Git identity ports are finite; ZIP extraction,
// XML parsing, source hashing and the existing certificate code are real.
// These synthetic JUnit fixtures do not execute their native business cases.
// masterplan: OPS-03, AT-OPS-03
// Independent whole-code review approves these consumer assertions;
// actual new-head native/CI results and market activation remain separate.
const producer = path.resolve('scripts/gridex-full-production-e2e.cjs')
const localRequire = createRequire(import.meta.url)
const head = 'a'.repeat(40), tree = 'b'.repeat(40), repository = 'heke99/gridex-ops-platform'
const caseFile = 'scripts/ediel-sc-003-005-service-native.test.ts'
const caseName = 'SC003/SC005 legal provider DGI uses one permission and one E66 storage/disposition/physical ACK for two independently valid scoped missions'
const ddqFile = 'scripts/ediel-prodat-mixed-native.test.ts'
const ddqName = 'the partition owner commits only the full-guide own object and its one complete mixed BGM34 reply is routed and queued'
const transportFile = '__tests__/ediel-transport-byte-integrity.test.ts'
const mimeName = 'ENV-01 lossless bytes at every SMTP packaging boundary > MIME mode 1 preserves Swedish ISO8859-1 bytes'
const guardName = 'ENV-01 lossless bytes at every SMTP packaging boundary > the actual send path rejects before route, archive, attempt or provider effects'
const tgtFile = '__tests__/ediel-prodat-register-tgt-workflow.test.ts'
const tgtName = 'actual TGT workflow surrounding PRODAT register exchange > requires distinct messages for repeated acknowledgements and reports completion separately from portal approval'
const reviewedBase = 'b83b284467c8e0fcaa277706a708706e0a705068'
const ledgerFile = 'quality/audits/ediel-masterplan-v2/coverage.json'
const approvedEvidence = ['scripts/gridex-full-production-e2e.cjs', '__tests__/ediel-ops-03-code-release-evidence.test.ts',
  '__tests__/ediel-ops-03-release-evidence.test.ts', '.github/workflows/full-e2e.yml']
// Finite Git ports model a baseline/candidate comparison, not actual reviewedBase
// custody. Read available HEAD descriptors even in depth-one CI; only the two
// owned row spans are normalized in this modeled baseline. No ancestor fetch,
// historical-object fallback or change to the real production guard occurs.
// The combined repository's descriptor list exceeds spawnSync's 1 MiB default.
// Keep these real, bounded Git reads intact as the reviewed tree grows.
const fixtureGitReadOptions = { encoding: 'utf8' as const, maxBuffer: 16 * 1024 * 1024 }
const currentTree = spawnSync('git', ['--no-replace-objects', 'ls-tree', '-r', '-z', '--full-tree', 'HEAD'], fixtureGitReadOptions)
if (currentTree.status !== 0) throw Error('fixture_head_tree_unavailable')
const currentLedger = spawnSync('git', ['--no-replace-objects', 'show', 'HEAD:' + ledgerFile], fixtureGitReadOptions)
if (currentLedger.status !== 0) throw Error('fixture_head_ledger_unavailable')
const ledgerSnapshot = { ...currentLedger, stdout: (() => {
  const ledger = JSON.parse(currentLedger.stdout) as { rules: LedgerRow[]; acceptance_contracts: LedgerRow[] }
  let bytes = currentLedger.stdout
  const rowBytes = (row: LedgerRow) => JSON.stringify(row, null, 2).split('\n').map(line => '    ' + line).join('\n')
  for (const [rows, id, status, promoted] of [[ledger.rules, 'OPS-03', 'NOT_VERIFIED', 'VERIFIED'],
    [ledger.acceptance_contracts, 'AT-OPS-03', 'NOT_EXECUTED', 'PASSED']] as const) {
    const selected = rows.filter(row => row.id === id)
    if (selected.length !== 1) throw Error('fixture_owned_row_not_unique')
    const row = selected[0], oldBytes = rowBytes(row)
    if (!((row.status === status && row.evidence.length === 0) || (row.status === promoted && JSON.stringify(row.evidence) === JSON.stringify(approvedEvidence)))
      || bytes.split(oldBytes).length !== 2) throw Error('fixture_owned_row_shape_invalid')
    bytes = bytes.replace(oldBytes, rowBytes({ ...row, status, evidence: [] }))
  }
  return bytes
})() }
const modeledLedgerBlob = createHash('sha1').update('blob ' + Buffer.byteLength(ledgerSnapshot.stdout) + '\0').update(ledgerSnapshot.stdout).digest('hex')
const treeSnapshot = { ...currentTree, stdout: currentTree.stdout.split('\0').map(record => record.endsWith('\t' + ledgerFile)
  ? record.replace(/[0-9a-f]{40}\t/, modeledLedgerBlob + '\t') : record).join('\0') }
const sha256 = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex')
// The finite Git port models the original reviewed producer, not admission of
// HEAD's expanded native suite. Restore only its known additions and require
// the original pinned bytes; every other source change still fails closed.
// Restore only the two reviewed local-storage wrappers inside this historical
// finite Git port. Current workflow bytes never become current native proof.
// Normalize only the exact reviewed native-log capture/redaction/upload delta
// inside this historical finite Git port. No changed workflow becomes current
// native proof; unknown bytes remain subject to the unchanged producer guard.
// Invert only the exact reviewed two Action pins inside this historical finite
// Git port. This never admits changed workflow bytes as current native proof.
// Invert only the exact reviewed bootstrap-cache prelude within the finite
// historical Git port. Its restored bytes retain all previous producer pins;
// current-head native qualification still comes from actual CI originals.
const reviewedImageCachePrelude = "      - name: Prime content-verified Supabase bootstrap image caches\n        shell: bash\n        env:\n          SUPABASE_INTERNAL_IMAGE_REGISTRY: ghcr.io\n          PYTHONDONTWRITEBYTECODE: '1'\n        run: |\n          python3 scripts/gridex-prime-verified-postgres-cache-selftest.py\n          python3 scripts/gridex-prime-verified-postgres-cache.py\n"
// Invert only the exact reviewed storage-wrapper pin that admits PR932's
// opt-in replay error boundary. Restored bytes retain every earlier pin.
const reviewedReplayPinCurrent = 'test "$(sha256sum scripts/gridex-local-storage-lifecycle.py | cut -d \' \' -f 1)" = "2902fdd232d21f0f84dd2ffcd1b5d9b94417213f3e0fd25557c3faf91a27668e"'
const reviewedReplayPinPrevious = 'test "$(sha256sum scripts/gridex-local-storage-lifecycle.py | cut -d \' \' -f 1)" = "330b6d405869a12b7c57bc04da75e5f685ccebdbdb0478e03a02fbcd780292cd"'
// Qualify the two storage helper pin changes only within the historical Git port.
const reviewedCleanReplayPinCurrent = reviewedReplayPinCurrent.replace(
  '2902fdd232d21f0f84dd2ffcd1b5d9b94417213f3e0fd25557c3faf91a27668e',
  '202c07a7a9f0a7ead472217693e6de816e98b5c69d05e1b36da164f55e1f6ca5',
)
// Qualify the storage helper pin that admits the white-label capture's clean-replay
// fingerprint (PR #1297) only within the historical Git port.
const reviewedWhiteLabelReplayPinCurrent = reviewedCleanReplayPinCurrent.replace(
  '202c07a7a9f0a7ead472217693e6de816e98b5c69d05e1b36da164f55e1f6ca5',
  'e1c7977c0b693441f0e2a225d50e4a1a64e592109dca3b90b5f0b1009fcaf4ae',
)
// Invert only the two customer-card regression steps (PR #1374 scripts) added to the
// verify job, within the historical Git port. Restored bytes retain every earlier pin.
const reviewedCustomerCardRegressionSteps = "      - run: npm run gridex:customer-card-tenant-ux-regression\n      - run: npm run gridex:customer-card-real-tenant-simplification-regression\n"
// Only the two wrapper digests differ from the previously reviewed workflow.
const workspaceReplayPin = reviewedWhiteLabelReplayPinCurrent.replace(
  'e1c7977c0b693441f0e2a225d50e4a1a64e592109dca3b90b5f0b1009fcaf4ae',
  '9247df96f59bcf706b75a3fa76b3a7913a6b5851ffc183c75f68a47028d9e30f',
)
// 20261222050000 changes the replay's expected fingerprint, so only the two wrapper digests differ again.
const valueConstraintReplayPin = workspaceReplayPin.replace(
  '9247df96f59bcf706b75a3fa76b3a7913a6b5851ffc183c75f68a47028d9e30f',
  '5fbfb6719c260e9f73e48c84169bf8f3caff4ca0423043fd737c0c4a51f58c4f',
)
// The replay script reserves the local database ports, so only the two wrapper digests differ again.
const reservedPortsReplayPin = valueConstraintReplayPin.replace(
  '5fbfb6719c260e9f73e48c84169bf8f3caff4ca0423043fd737c0c4a51f58c4f',
  '34aba4d2cd37df3fb71444ac1a54753480fa6d9b7fb38a330071c42c4074a2f3',
)
// 20270120633001 changes the replay's expected fingerprint, so only the two wrapper digests differ again.
const importedPdfReplayPin = reservedPortsReplayPin.replace(
  '34aba4d2cd37df3fb71444ac1a54753480fa6d9b7fb38a330071c42c4074a2f3',
  '07dfdada1b06641bfdebb4aaa2fd920cc313c8f9e6a3a9a86d8d918cc493789d',
)
// The replay reports why it stopped and may restart only the empty local stack, so only the two wrapper digests differ again.
const startRetryReplayPin = importedPdfReplayPin.replace(
  '07dfdada1b06641bfdebb4aaa2fd920cc313c8f9e6a3a9a86d8d918cc493789d',
  '6a4c16c9c4bf84fdfc24363893e4c6e77cd919371b9b19ccd0478f31d834f92e',
)
// Only the final start error decides, so only the two wrapper digests differ again.
const finalErrorReplayPin = startRetryReplayPin.replace(
  '6a4c16c9c4bf84fdfc24363893e4c6e77cd919371b9b19ccd0478f31d834f92e',
  'd8bdc7952fd96add1a348f6ab2e544a4e93285ac4a8efd9265db45c44f0d4561',
)
// 20270120680571 ends collection 17, whose reviewed schema changes the replay's expected fingerprint. Only the two wrapper digests differ again.
const collection17ReplayPin = finalErrorReplayPin.replace(
  'd8bdc7952fd96add1a348f6ab2e544a4e93285ac4a8efd9265db45c44f0d4561',
  '9070b78ceac367cc261e0d0f1328fcf3e531902fa2da61f168e2df33b5e5e4fc',
)
// Den vanliga provsviten körs i fyra delar. Bara det nya deljobbet, beroendet och provsteget skiljer.
const unitPartsWorkflowSteps: [string, string][] = [
  ["  # The ordinary suite outgrew one job (run 51719735653 reached the 100 minute ceiling).\n  # Each file belongs to exactly one part; quality-release-gates verifies the union.\n  ordinary-unit-part:\n    runs-on: ubuntu-latest\n    timeout-minutes: 60\n    strategy:\n      fail-fast: false\n      matrix:\n        part: [1, 2, 3, 4]\n    env:\n      NODE_OPTIONS: --max-old-space-size=6144\n    steps:\n      - uses: actions/checkout@v4\n        with:\n          ref: ${{ github.event.pull_request.head.sha || github.sha }}\n          fetch-depth: 0\n      - uses: actions/setup-node@v4\n        with:\n          node-version: 22\n          cache: npm\n      - run: npm ci\n      - name: Run this part of the ordinary unit tests with per-file evidence\n        id: ordinary-unit-part\n        run: NODE_OPTIONS=\"$NODE_OPTIONS --require=./scripts/lib/unit-loopback-network-boundary.cjs\" node scripts/gridex-ci-ordinary-unit-receipt.cjs --part=${{ matrix.part }}/4\n      - name: Upload this part's evidence\n        if: ${{ always() && steps.ordinary-unit-part.outcome != 'skipped' && steps.ordinary-unit-part.outcome != '' }}\n        uses: actions/upload-artifact@v4\n        with:\n          name: gridex-ordinary-unit-part-${{ github.run_id }}-${{ matrix.part }}\n          path: e2e-artifacts/ordinary-unit/*.json\n          if-no-files-found: error\n\n", ''],
  ["    # A failed or timed-out part must turn this job red, never skipped.\n    needs: [ordinary-unit-part]\n    if: ${{ !cancelled() }}\n", ''],
  ["      - name: Download the ordinary unit parts\n        uses: actions/download-artifact@v4\n        with:\n          pattern: gridex-ordinary-unit-part-${{ github.run_id }}-*\n          path: e2e-artifacts/ordinary-unit-parts\n      - name: Require every ordinary unit part and the complete file list\n        id: ordinary-unit-tests\n        env:\n          PARTS_RESULT: ${{ needs.ordinary-unit-part.result }}\n        run: |\n          node scripts/gridex-ci-ordinary-unit-receipt.cjs --merge=e2e-artifacts/ordinary-unit-parts\n          [[ \"$PARTS_RESULT\" == success ]] || { echo \"Ordinary unit parts ended as: $PARTS_RESULT\" >&2; exit 1; }\n",
    "      - name: Run ordinary unit tests with per-file evidence\n        id: ordinary-unit-tests\n        run: NODE_OPTIONS=\"$NODE_OPTIONS --require=./scripts/lib/unit-loopback-network-boundary.cjs\" node scripts/gridex-ci-ordinary-unit-receipt.cjs\n"],
]
const testCompilerHeapWorkflowDigest = '8ce2b825dc05ad1bf995207b9377821546c24465ebf5c5cc332eddaee8f08881'
const testCompilerHeapEnv = '        env:\n          NODE_OPTIONS: --max-old-space-size=10240\n'
const collection17WorkflowDigest = 'b5f1f37d780cc1f4cb223371442ae21c10fcc6be9ebc6239f012a12da5caac35'
// Den vanliga provsviten körs i sex delar i stället för fyra. Bara antalet i deljobbet skiljer.
const sixUnitPartsSteps = [['        part: [1, 2, 3, 4, 5, 6]\n', '        part: [1, 2, 3, 4]\n'], ['--part=${{ matrix.part }}/6\n', '--part=${{ matrix.part }}/4\n']]
function reviewedSixUnitPartsWorkflow(bytes: Buffer) {
  if (sha256(bytes) !== '4157a487ca933f072e9d5b2fa4417df86795fbf9a139142978130a3803d7ebf3') return bytes
  let source = bytes.toString('utf8')
  for (const [current, previous] of sixUnitPartsSteps) {
    if (source.split(current).length !== 2) throw Error('fixture_six_unit_parts_count')
    source = source.replace(current, () => previous)
  }
  if (sha256(source) !== collection17WorkflowDigest) throw Error('fixture_six_unit_parts_digest')
  return Buffer.from(source)
}
function reviewedCollection17ReplayWorkflow(bytes: Buffer) {
  bytes = reviewedSixUnitPartsWorkflow(bytes)
  if (sha256(bytes) !== collection17WorkflowDigest) return bytes
  const source = bytes.toString('utf8')
  if (source.split(collection17ReplayPin).length !== 3) throw Error('fixture_collection17_replay_pin_count')
  const restored = Buffer.from(source.replaceAll(collection17ReplayPin, finalErrorReplayPin))
  if (sha256(restored) !== testCompilerHeapWorkflowDigest) throw Error('fixture_collection17_replay_pin_digest')
  return restored
}
function reviewedTestCompilerHeap10GiB(bytes: Buffer) {
  bytes = reviewedCollection17ReplayWorkflow(bytes)
  if (sha256(bytes) !== testCompilerHeapWorkflowDigest) return bytes
  const source = bytes.toString('utf8')
  const scoped = '      - run: npm run typecheck:tests\n' + testCompilerHeapEnv
  if (source.split(scoped).length !== 2) throw Error('fixture_compiler_10gib_heap_scope')
  const restored = Buffer.from(source.replace(scoped, scoped.replace('10240', '8192')))
  if (sha256(restored) !== 'd5b408727f8b17ea7d8a7faac613a4134c5cfdf048abb43a3945515dd815bb18') throw Error('fixture_compiler_10gib_heap_digest')
  return restored
}
function reviewedFinalErrorReplayWorkflow(bytes: Buffer) {
  bytes = reviewedTestCompilerHeap10GiB(bytes)
  if (sha256(bytes) !== 'd5b408727f8b17ea7d8a7faac613a4134c5cfdf048abb43a3945515dd815bb18') return bytes
  const source = bytes.toString('utf8')
  if (source.split(finalErrorReplayPin).length !== 3) throw Error('fixture_final_error_replay_pin_count')
  const restored = Buffer.from(source.replaceAll(finalErrorReplayPin, startRetryReplayPin))
  if (sha256(restored) !== '21fe23d1e31c48b650f7a416cb8476b71f74ca905bad9f137f70547702abcb70') throw Error('fixture_final_error_replay_pin_digest')
  return restored
}
function reviewedStartRetryReplayWorkflow(bytes: Buffer) {
  bytes = reviewedFinalErrorReplayWorkflow(bytes)
  if (sha256(bytes) !== '21fe23d1e31c48b650f7a416cb8476b71f74ca905bad9f137f70547702abcb70') return bytes
  const source = bytes.toString('utf8')
  if (source.split(startRetryReplayPin).length !== 3) throw Error('fixture_start_retry_replay_pin_count')
  const restored = Buffer.from(source.replaceAll(startRetryReplayPin, importedPdfReplayPin))
  if (sha256(restored) !== 'e5e1a8f90e8e50a8ef04763c86283188a587c864ce7b2766b85056a41bc1b393') throw Error('fixture_start_retry_replay_pin_digest')
  return restored
}
function reviewedImportedPdfReplayWorkflow(bytes: Buffer) {
  bytes = reviewedStartRetryReplayWorkflow(bytes)
  if (sha256(bytes) !== 'e5e1a8f90e8e50a8ef04763c86283188a587c864ce7b2766b85056a41bc1b393') return bytes
  const source = bytes.toString('utf8')
  if (source.split(importedPdfReplayPin).length !== 3) throw Error('fixture_imported_pdf_replay_pin_count')
  const restored = Buffer.from(source.replaceAll(importedPdfReplayPin, reservedPortsReplayPin))
  if (sha256(restored) !== '4839ac8df6706817ffca523597829b7b7ce9d924551edc1710d34dfaf0a0ba7a') throw Error('fixture_imported_pdf_replay_pin_digest')
  return restored
}
function reviewedUnitPartsWorkflow(bytes: Buffer) {
  bytes = reviewedImportedPdfReplayWorkflow(bytes)
  if (sha256(bytes) !== '4839ac8df6706817ffca523597829b7b7ce9d924551edc1710d34dfaf0a0ba7a') return bytes
  let source = bytes.toString('utf8')
  for (const [current, previous] of unitPartsWorkflowSteps) {
    if (source.split(current).length !== 2) throw Error('fixture_unit_parts_inverse_count')
    source = source.replace(current, () => previous)
  }
  if (sha256(source) !== '003c88302aed4d3130482f4b81a6aa40a857485520e1929ca91d84e92c28473e') throw Error('fixture_unit_parts_inverse_digest')
  return Buffer.from(source)
}
function reviewedReservedPortsReplayWorkflow(bytes: Buffer) {
  bytes = reviewedUnitPartsWorkflow(bytes)
  if (sha256(bytes) !== '003c88302aed4d3130482f4b81a6aa40a857485520e1929ca91d84e92c28473e') return bytes
  const source = bytes.toString('utf8')
  if (source.split(reservedPortsReplayPin).length !== 3) throw Error('fixture_reserved_ports_replay_pin_count')
  const restored = Buffer.from(source.replaceAll(reservedPortsReplayPin, valueConstraintReplayPin))
  if (sha256(restored) !== '4966a8443b1a9216d7dc6a940476528cbadb1f3441edc6af012b81ef79e86059') throw Error('fixture_reserved_ports_replay_pin_digest')
  return restored
}
// Invert only the quality-release-gates timeout raise (75 -> 100 minutes, 2026-12-24). The
// unit suite took 61 minutes on a slow runner and the cap ended the job during the build.
function reviewedQualityGatesTimeout100Workflow(bytes: Buffer) {
  bytes = reviewedReservedPortsReplayWorkflow(bytes)
  if (sha256(bytes) !== '4966a8443b1a9216d7dc6a940476528cbadb1f3441edc6af012b81ef79e86059') return bytes
  const source = bytes.toString('utf8')
  const current = '  quality-release-gates:\n', raised = '    timeout-minutes: 100\n'
  if (source.split(raised).length !== 2) throw Error('fixture_quality_gates_timeout100_count')
  const job = source.indexOf(current), at = source.indexOf(raised)
  if (job < 0 || at < job || /\n  \S/.test(source.slice(job + current.length, at))) throw Error('fixture_quality_gates_timeout100_scope')
  const restored = Buffer.from(source.replace(raised, '    timeout-minutes: 75\n'))
  if (sha256(restored) !== '90903a42f57cff72ecc1d64ada4df019e55eda24dc8464e126ac8c983271171c') throw Error('fixture_quality_gates_timeout100_digest')
  return restored
}
function reviewedValueConstraintReplayWorkflow(bytes: Buffer) {
  bytes = reviewedQualityGatesTimeout100Workflow(bytes)
  if (sha256(bytes) !== '90903a42f57cff72ecc1d64ada4df019e55eda24dc8464e126ac8c983271171c') return bytes
  const source = bytes.toString('utf8')
  if (source.split(valueConstraintReplayPin).length !== 3) throw Error('fixture_value_constraint_replay_pin_count')
  const restored = Buffer.from(source.replaceAll(valueConstraintReplayPin, workspaceReplayPin))
  if (sha256(restored) !== '1bc418635ef1b73738ae143a211227e1b33e9bcef7904b21bfaf59f3443b04bd') throw Error('fixture_value_constraint_replay_pin_digest')
  return restored
}
// Only the test compiler gets additional heap. Preserve the exact prior workflow.
function reviewedTestCompilerMemory(bytes: Buffer) {
  bytes = reviewedValueConstraintReplayWorkflow(bytes)
  if (sha256(bytes) !== '1bc418635ef1b73738ae143a211227e1b33e9bcef7904b21bfaf59f3443b04bd') return bytes
  const source = bytes.toString('utf8')
  const step = '      - run: npm run typecheck:tests\n'
  const scoped = step + '        env:\n          NODE_OPTIONS: --max-old-space-size=8192\n'
  if (source.split(scoped).length !== 2) throw Error('fixture_compiler_heap_scope')
  const restored = Buffer.from(source.replace(scoped, step))
  if (sha256(restored) !== '62eabbce4c181490ec89f85729b3432f2e42645b75e9299a60c96b8758587f6c') throw Error('fixture_compiler_heap_digest')
  return restored
}
function reviewedWorkspaceReplayWorkflow(bytes: Buffer) {
  bytes = reviewedTestCompilerMemory(bytes)
  if (sha256(bytes) !== '62eabbce4c181490ec89f85729b3432f2e42645b75e9299a60c96b8758587f6c') return bytes
  const source = bytes.toString('utf8')
  if (source.split(workspaceReplayPin).length !== 3) throw Error('fixture_workspace_replay_pin_count')
  const restored = Buffer.from(source.replaceAll(workspaceReplayPin, reviewedWhiteLabelReplayPinCurrent))
  if (sha256(restored) !== '5dc264cbbdc2ff1d0cc1b003abb0f1fa8d357747affcdf774057dfeaf3c735bf') throw Error('fixture_workspace_replay_pin_digest')
  return restored
}
// Invert only the owner-approved quality-release-gates timeout raise (50 -> 75 minutes,
// 2026-12-13) within the historical Git port. Restored bytes retain every earlier pin.
function reviewedQualityGatesTimeout75Workflow(bytes: Buffer) {
  bytes = reviewedWorkspaceReplayWorkflow(bytes)
  if (sha256(bytes) !== '5dc264cbbdc2ff1d0cc1b003abb0f1fa8d357747affcdf774057dfeaf3c735bf') return bytes
  const source = bytes.toString('utf8')
  const current = '  quality-release-gates:\n', raised = '    timeout-minutes: 75\n'
  if (source.split(raised).length !== 2) throw Error('fixture_reviewed_quality_gates_timeout75_inverse_count')
  const job = source.indexOf(current), at = source.indexOf(raised)
  if (job < 0 || at < job || /\n  \S/.test(source.slice(job + current.length, at))) throw Error('fixture_reviewed_quality_gates_timeout75_inverse_scope')
  const restored = Buffer.from(source.replace(raised, '    timeout-minutes: 50\n'))
  if (sha256(restored) !== '4e30973af4718a516ad36dc310b83296bc9e2875a4a1360869c63514ab05f9b9') throw Error('fixture_reviewed_quality_gates_timeout75_inverse_digest_mismatch')
  return restored
}
function reviewedCustomerCardRegressionWorkflow(bytes: Buffer) {
  bytes = reviewedQualityGatesTimeout75Workflow(bytes)
  if (sha256(bytes) !== '4e30973af4718a516ad36dc310b83296bc9e2875a4a1360869c63514ab05f9b9') return bytes
  const source = bytes.toString('utf8')
  if (source.split(reviewedCustomerCardRegressionSteps).length !== 2) throw Error('fixture_reviewed_customer_card_steps_inverse_count')
  const restored = Buffer.from(source.replace(reviewedCustomerCardRegressionSteps, ''))
  if (sha256(restored) !== '9277be632f4567ed6f8558ef3b5a2997dfafb3be6d58f23d8d6f9bb7ffa7affb') throw Error('fixture_reviewed_customer_card_steps_inverse_digest_mismatch')
  return restored
}
function reviewedWhiteLabelReplayPinWorkflow(bytes: Buffer) {
  bytes = reviewedCustomerCardRegressionWorkflow(bytes)
  if (sha256(bytes) !== '9277be632f4567ed6f8558ef3b5a2997dfafb3be6d58f23d8d6f9bb7ffa7affb') return bytes
  const source = bytes.toString('utf8')
  if (source.split(reviewedWhiteLabelReplayPinCurrent).length !== 3) throw Error('fixture_reviewed_white_label_replay_pin_inverse_count')
  const restored = Buffer.from(source.replaceAll(reviewedWhiteLabelReplayPinCurrent, reviewedCleanReplayPinCurrent))
  if (sha256(restored) !== '5d396d3ad5d8d6aeca953b754676a05877e946167e0d346fcae75f41083b9a8a') throw Error('fixture_reviewed_white_label_replay_pin_inverse_digest_mismatch')
  return restored
}
// Invert only the owner-approved quality-release-gates timeout raise (35 -> 50 minutes,
// 2026-12-06) within the historical Git port. Restored bytes retain every earlier pin.
function reviewedQualityGatesTimeoutWorkflow(bytes: Buffer) {
  bytes = reviewedWhiteLabelReplayPinWorkflow(bytes)
  if (sha256(bytes) !== '5d396d3ad5d8d6aeca953b754676a05877e946167e0d346fcae75f41083b9a8a') return bytes
  const source = bytes.toString('utf8')
  const current = '  quality-release-gates:\n', raised = '    timeout-minutes: 50\n'
  if (source.split(raised).length !== 2) throw Error('fixture_reviewed_quality_gates_timeout_inverse_count')
  const job = source.indexOf(current), at = source.indexOf(raised)
  if (job < 0 || at < job || /\n  \S/.test(source.slice(job + current.length, at))) throw Error('fixture_reviewed_quality_gates_timeout_inverse_scope')
  const restored = Buffer.from(source.replace(raised, '    timeout-minutes: 35\n'))
  if (sha256(restored) !== '2fafcd2cf02586c82272ec086fc2fea908214144215800c03f1f4cac8d219c88') throw Error('fixture_reviewed_quality_gates_timeout_inverse_digest_mismatch')
  return restored
}
function reviewedCleanReplayPinWorkflow(bytes: Buffer) {
  bytes = reviewedQualityGatesTimeoutWorkflow(bytes)
  if (sha256(bytes) !== '2fafcd2cf02586c82272ec086fc2fea908214144215800c03f1f4cac8d219c88') return bytes
  const source = bytes.toString('utf8')
  if (source.split(reviewedCleanReplayPinCurrent).length !== 3) throw Error('fixture_reviewed_clean_replay_pin_inverse_count')
  const restored = Buffer.from(source.replaceAll(reviewedCleanReplayPinCurrent, reviewedReplayPinCurrent))
  if (sha256(restored) !== '73e2306d80c70edcc7a4505fb3cef157b925dc75f5b08260d6f08b779521586a') throw Error('fixture_reviewed_clean_replay_pin_inverse_digest_mismatch')
  return restored
}
// The ordinary receipt changes the unrelated quality-release-gates job. The
// historical mock strips this reviewed delta only from its exact input digest.
const ordinaryReceiptWorkflowSource = `      - name: Run ordinary unit tests with per-file evidence\n        id: ordinary-unit-tests\n        run: NODE_OPTIONS="$NODE_OPTIONS --require=./scripts/lib/unit-loopback-network-boundary.cjs" node scripts/gridex-ci-ordinary-unit-receipt.cjs\n      - name: Upload ordinary unit evidence\n        if: \${{ always() && steps.ordinary-unit-tests.outcome != 'skipped' && steps.ordinary-unit-tests.outcome != '' }}\n        uses: actions/upload-artifact@v4\n        with:\n          name: gridex-ordinary-unit-\${{ github.run_id }}-\${{ github.run_attempt }}\n          path: e2e-artifacts/ordinary-unit/*.json\n          if-no-files-found: error\n`
const priorUnitWorkflowSource = `      - run: NODE_OPTIONS="$NODE_OPTIONS --require=./scripts/lib/unit-loopback-network-boundary.cjs" npm test\n`
// This fixture replays historical native artifacts. Reverse only the exact
// unrelated Quality step delta when preparing the historical workflow bytes.
const qualityBudgetWorkflowSource = "      - run: npm run build\n        id: quality_build\n        if: ${{ !cancelled() }}\n      - run: npm run quality:bundle-budget\n        if: ${{ !cancelled() && steps.quality_build.outcome == 'success' }}\n"
const priorQualityBudgetWorkflowSource = "      - run: npm run build\n        if: ${{ !cancelled() }}\n      - run: npm run quality:bundle-budget\n"
function reviewedQualityBudgetWorkflow(bytes: Buffer) {
  bytes = reviewedCleanReplayPinWorkflow(bytes)
  if (sha256(bytes) !== '73e2306d80c70edcc7a4505fb3cef157b925dc75f5b08260d6f08b779521586a') return bytes
  const source = bytes.toString('utf8')
  if (source.split(qualityBudgetWorkflowSource).length !== 2) throw Error('fixture_reviewed_bundle_step_inverse_count')
  const restored = Buffer.from(source.replace(qualityBudgetWorkflowSource, priorQualityBudgetWorkflowSource))
  if (sha256(restored) !== 'e9d7278802690df1b8b91fc6a7ed5fd68b19a4ce53bc55cc88e1b16fa87cc0b1') throw Error('fixture_reviewed_bundle_step_inverse_digest_mismatch')
  return restored
}
function reviewedOrdinaryReceiptWorkflow(bytes: Buffer) {
  bytes = reviewedQualityBudgetWorkflow(bytes)
  if (sha256(bytes) !== 'e9d7278802690df1b8b91fc6a7ed5fd68b19a4ce53bc55cc88e1b16fa87cc0b1') return bytes
  const source = bytes.toString('utf8')
  if (source.split(ordinaryReceiptWorkflowSource).length !== 2) throw Error('fixture_reviewed_unit_receipt_inverse_count')
  const restored = Buffer.from(source.replace(ordinaryReceiptWorkflowSource, priorUnitWorkflowSource))
  if (sha256(restored) !== '56aa98815126df6e08e4d1e3891e1fd1135aeecb221b382f2934a349efbc7727') throw Error('fixture_reviewed_unit_receipt_inverse_digest_mismatch')
  return restored
}
function reviewedReplayPinWorkflow(bytes: Buffer) {
  bytes = reviewedOrdinaryReceiptWorkflow(bytes)
  if (sha256(bytes) !== '56aa98815126df6e08e4d1e3891e1fd1135aeecb221b382f2934a349efbc7727') return bytes
  const source = bytes.toString('utf8')
  if (source.split(reviewedReplayPinCurrent).length !== 3) throw Error('fixture_reviewed_replay_pin_inverse_count')
  const restored = Buffer.from(source.split(reviewedReplayPinCurrent).join(reviewedReplayPinPrevious))
  if (sha256(restored) !== 'feb5067725b6e539f87e37d521d7148ba5ecb2fff40eafcfd307db2fd52b3eac') throw Error('fixture_reviewed_replay_pin_inverse_digest_mismatch')
  return restored
}
function reviewedImageCacheWorkflow(bytes: Buffer) {
  bytes = reviewedReplayPinWorkflow(bytes)
  if (sha256(bytes) !== 'feb5067725b6e539f87e37d521d7148ba5ecb2fff40eafcfd307db2fd52b3eac') return bytes
  const source = bytes.toString('utf8')
  if (source.split(reviewedImageCachePrelude).length !== 3) throw Error('fixture_reviewed_image_cache_inverse_count')
  const restored = Buffer.from(source.split(reviewedImageCachePrelude).join(''))
  if (sha256(restored) !== '6b1c6f212913167ae0e5ff81a9b98e8ffae93e13cf0f4681ca4075010e590428') throw Error('fixture_reviewed_image_cache_inverse_digest_mismatch')
  return restored
}
function reviewedActionPinWorkflow(bytes: Buffer) {
  bytes = reviewedImageCacheWorkflow(bytes)
  if (sha256(bytes) !== '6b1c6f212913167ae0e5ff81a9b98e8ffae93e13cf0f4681ca4075010e590428') return bytes
  const current = 'supabase/setup-cli@1dedf2c611547ede7232d26866dd3c56ab903bbb # v1 (branch snapshot)'
  const previous = 'supabase/setup-cli@v1'
  const source = bytes.toString('utf8')
  if (source.split(current).length !== 3) throw Error('fixture_reviewed_action_pin_inverse_count')
  const restored = Buffer.from(source.split(current).join(previous))
  if (sha256(restored) !== '64ff9c4237e559f40dffb28399ba70412e8c9a02b24804d45189d77031acd13e') throw Error('fixture_reviewed_action_pin_inverse_digest_mismatch')
  return restored
}
function reviewedNativeEvidenceLoggingWorkflow(bytes: Buffer) {
  bytes = reviewedActionPinWorkflow(bytes)
  if (sha256(bytes) !== '64ff9c4237e559f40dffb28399ba70412e8c9a02b24804d45189d77031acd13e') return bytes
  const corrections: [string, string][] = [
    [
        "          # still owns its HOLD/seed/CLI ledger and existing cleanup lifecycle.\n          set -e -o pipefail\n          umask 077\n          : > \"$RUNNER_TEMP/gridex-clean-replay.raw.log\"\n          rm -f rem002-clean-replay.log\n          GRIDEX_STORAGE_STEP_DIR=\"$(mktemp -d \"$RUNNER_TEMP/gridex-storage-step.XXXXXX\")\"\n          trap 'rm -rf -- \"$GRIDEX_STORAGE_STEP_DIR\"' EXIT\n",
        "          # still owns its HOLD/seed/CLI ledger and existing cleanup lifecycle.\n          set -e -o pipefail\n          GRIDEX_STORAGE_STEP_DIR=\"$(mktemp -d \"$RUNNER_TEMP/gridex-storage-step.XXXXXX\")\"\n          trap 'rm -rf -- \"$GRIDEX_STORAGE_STEP_DIR\"' EXIT\n"
    ],
    [
        "          cat > \"$GRIDEX_STORAGE_STEP_DIR/unchanged-clean-step.sh\" <<'GRIDEX_STORAGE_UNCHANGED_CLEAN_STEP'\n          set -o pipefail\n          # The complete wrapper output is captured privately by the caller.\n          native_phase() { printf '[CI-PHASE] %s %s\\n' \"$(date -u +%FT%TZ)\" \"$1\"; }\n          native_phase clean_replay_start\n",
        "          cat > \"$GRIDEX_STORAGE_STEP_DIR/unchanged-clean-step.sh\" <<'GRIDEX_STORAGE_UNCHANGED_CLEAN_STEP'\n          set -o pipefail\n          exec > >(tee rem002-clean-replay.log) 2>&1\n          native_phase() { printf '[CI-PHASE] %s %s\\n' \"$(date -u +%FT%TZ)\" \"$1\"; }\n          native_phase clean_replay_start\n"
    ],
    [
        "          [[ \"$TYPE_COMPARISON_FAILED\" == 0 && \"$NATIVE_SUITE_FAILED\" == 0 ]] || exit 1\n          GRIDEX_STORAGE_UNCHANGED_CLEAN_STEP\n          # Never stream disposable credentials to the Actions console.\n          set +e\n          python3 \"$GRIDEX_STORAGE_STEP_DIR/gridex-local-storage-lifecycle.py\" \\\n            --cli-sha256 b67f22c508bb7434e4e36151b722e289130ed9e07a7ad4f9faadf4c83237286f -- \\\n            bash --noprofile --norc -e -o pipefail \"$GRIDEX_STORAGE_STEP_DIR/unchanged-clean-step.sh\" \\\n            >> \"$RUNNER_TEMP/gridex-clean-replay.raw.log\" 2>&1\n          GRIDEX_REPLAY_EXIT=$?\n          set -e\n          printf \"REPLAY: completed; exit=%s; evidence awaits redaction\\n\" \"$GRIDEX_REPLAY_EXIT\"\n          exit \"$GRIDEX_REPLAY_EXIT\"\n      - name: Redact disposable credentials from native and browser evidence\n        id: redact_clean_evidence\n        if: always()\n        shell: bash\n        run: |\n          set -euo pipefail\n          trap 'rm -f -- \"$RUNNER_TEMP/gridex-clean-replay.raw.log\" \"$RUNNER_TEMP/gridex-clean-redaction.log\"' EXIT\n          GRIDEX_LOG_ARGS=()\n          if [[ -f \"$RUNNER_TEMP/gridex-clean-replay.raw.log\" ]]; then\n            GRIDEX_LOG_ARGS=(--root \"$RUNNER_TEMP/gridex-clean-replay.raw.log\" --line-records \"$RUNNER_TEMP/gridex-clean-replay.raw.log\")\n          fi\n          if ! python3 scripts/gridex-redact-native-evidence.py \\\n            --local-secrets \"$RUNNER_TEMP/e035-native-sensitive.json\" \\\n            --root e2e-artifacts --root rem002-clean-replay.log \\\n",
        "          [[ \"$TYPE_COMPARISON_FAILED\" == 0 && \"$NATIVE_SUITE_FAILED\" == 0 ]] || exit 1\n          GRIDEX_STORAGE_UNCHANGED_CLEAN_STEP\n          python3 \"$GRIDEX_STORAGE_STEP_DIR/gridex-local-storage-lifecycle.py\" \\\n            --cli-sha256 b67f22c508bb7434e4e36151b722e289130ed9e07a7ad4f9faadf4c83237286f -- \\\n            bash --noprofile --norc -e -o pipefail \"$GRIDEX_STORAGE_STEP_DIR/unchanged-clean-step.sh\"\n      - name: Redact disposable credentials from native and browser evidence\n        if: always()\n        shell: bash\n        run: |\n          python3 scripts/gridex-redact-native-evidence.py \\\n            --local-secrets \"$RUNNER_TEMP/e035-native-sensitive.json\" \\\n            --root e2e-artifacts --root rem002-clean-replay.log \\\n"
    ],
    [
        "            --root rem002-process-journal-retention-native-junit.xml --root rem002-process-journal-retention-after-browser-junit.xml \\\n            --root rem002-finance-copy-retention-native-junit.xml --root rem002-finance-copy-retention-after-browser-junit.xml \\\n            --root rem002-decision-original-native-junit.xml --root rem002-decision-original-after-browser-junit.xml \\\n            \"${GRIDEX_LOG_ARGS[@]}\" > \"$RUNNER_TEMP/gridex-clean-redaction.log\" 2>&1; then\n            echo '::error::clean_evidence_redaction_failed; artifact_upload_blocked' >&2\n            exit 1\n          fi\n          if [[ -f \"$RUNNER_TEMP/gridex-clean-replay.raw.log\" ]]; then\n            mv -- \"$RUNNER_TEMP/gridex-clean-replay.raw.log\" rem002-clean-replay.log\n          fi\n          rm -f \"$RUNNER_TEMP/e035-native-sensitive.json\" \"$RUNNER_TEMP/e035-native-status.json\" \"$RUNNER_TEMP/ediel-case-browser-fixture.json\" \"$RUNNER_TEMP/ediel-requested-change-browser-fixture.json\" \"$RUNNER_TEMP/ediel-regulated-supply-browser-fixture.json\" \"$RUNNER_TEMP/ediel-bilateral-customer-browser-fixture.json\" \"$RUNNER_TEMP/ediel-bilateral-prodat-browser-fixture.json\" \"$RUNNER_TEMP/ediel-ai-purpose-browser-fixture.json\" \"$RUNNER_TEMP/ediel-record-retention-browser-fixture.json\" \"$RUNNER_TEMP/ediel-business-incident-browser-fixture.json\" \"$RUNNER_TEMP/ediel-blob-retention-browser-fixture.json\" \"$RUNNER_TEMP/ediel-process-retention-browser-fixture.json\" \"$RUNNER_TEMP/ediel-finance-retention-browser-fixture.json\" \"$RUNNER_TEMP/ediel-decision-retention-browser-fixture.json\"\n      - name: Upload clean-replay evidence\n        if: ${{ always() && steps.redact_clean_evidence.outcome == 'success' }}\n        uses: actions/upload-artifact@v4\n        with:\n",
        "            --root rem002-process-journal-retention-native-junit.xml --root rem002-process-journal-retention-after-browser-junit.xml \\\n            --root rem002-finance-copy-retention-native-junit.xml --root rem002-finance-copy-retention-after-browser-junit.xml \\\n            --root rem002-decision-original-native-junit.xml --root rem002-decision-original-after-browser-junit.xml\n          rm -f \"$RUNNER_TEMP/e035-native-sensitive.json\" \"$RUNNER_TEMP/e035-native-status.json\" \"$RUNNER_TEMP/ediel-case-browser-fixture.json\" \"$RUNNER_TEMP/ediel-requested-change-browser-fixture.json\" \"$RUNNER_TEMP/ediel-regulated-supply-browser-fixture.json\" \"$RUNNER_TEMP/ediel-bilateral-customer-browser-fixture.json\" \"$RUNNER_TEMP/ediel-bilateral-prodat-browser-fixture.json\" \"$RUNNER_TEMP/ediel-ai-purpose-browser-fixture.json\" \"$RUNNER_TEMP/ediel-record-retention-browser-fixture.json\" \"$RUNNER_TEMP/ediel-business-incident-browser-fixture.json\" \"$RUNNER_TEMP/ediel-blob-retention-browser-fixture.json\" \"$RUNNER_TEMP/ediel-process-retention-browser-fixture.json\" \"$RUNNER_TEMP/ediel-finance-retention-browser-fixture.json\" \"$RUNNER_TEMP/ediel-decision-retention-browser-fixture.json\"\n      - name: Upload clean-replay evidence\n        if: always()\n        uses: actions/upload-artifact@v4\n        with:\n"
    ],
    [
        "          # still owns its HOLD/seed/CLI ledger and existing cleanup lifecycle.\n          set -e -o pipefail\n          umask 077\n          : > \"$RUNNER_TEMP/gridex-upgrade-replay.raw.log\"\n          rm -f rem002-upgrade-replay.log\n          GRIDEX_STORAGE_STEP_DIR=\"$(mktemp -d \"$RUNNER_TEMP/gridex-storage-step.XXXXXX\")\"\n          trap 'rm -rf -- \"$GRIDEX_STORAGE_STEP_DIR\"' EXIT\n",
        "          # still owns its HOLD/seed/CLI ledger and existing cleanup lifecycle.\n          set -e -o pipefail\n          GRIDEX_STORAGE_STEP_DIR=\"$(mktemp -d \"$RUNNER_TEMP/gridex-storage-step.XXXXXX\")\"\n          trap 'rm -rf -- \"$GRIDEX_STORAGE_STEP_DIR\"' EXIT\n"
    ],
    [
        "          cat > \"$GRIDEX_STORAGE_STEP_DIR/unchanged-upgrade-step.sh\" <<'GRIDEX_STORAGE_UNCHANGED_UPGRADE_STEP'\n          set -o pipefail\n          bash scripts/gridex-ediel-upgrade-replay.sh\n          GRIDEX_STORAGE_UNCHANGED_UPGRADE_STEP\n          # Never stream disposable credentials to the Actions console.\n          set +e\n          python3 \"$GRIDEX_STORAGE_STEP_DIR/gridex-local-storage-lifecycle.py\" \\\n            --cli-sha256 b67f22c508bb7434e4e36151b722e289130ed9e07a7ad4f9faadf4c83237286f -- \\\n            bash --noprofile --norc -e -o pipefail \"$GRIDEX_STORAGE_STEP_DIR/unchanged-upgrade-step.sh\" \\\n            >> \"$RUNNER_TEMP/gridex-upgrade-replay.raw.log\" 2>&1\n          GRIDEX_REPLAY_EXIT=$?\n          set -e\n          printf \"REPLAY: completed; exit=%s; evidence awaits redaction\\n\" \"$GRIDEX_REPLAY_EXIT\"\n          exit \"$GRIDEX_REPLAY_EXIT\"\n      - name: Redact disposable credentials from upgrade evidence\n        id: redact_upgrade_evidence\n        if: always()\n        shell: bash\n        run: |\n          set -euo pipefail\n          trap 'rm -f -- \"$RUNNER_TEMP/gridex-upgrade-replay.raw.log\" \"$RUNNER_TEMP/gridex-upgrade-redaction.log\"' EXIT\n          GRIDEX_LOG_ARGS=()\n          if [[ -f \"$RUNNER_TEMP/gridex-upgrade-replay.raw.log\" ]]; then\n            GRIDEX_LOG_ARGS=(--root \"$RUNNER_TEMP/gridex-upgrade-replay.raw.log\" --line-records \"$RUNNER_TEMP/gridex-upgrade-replay.raw.log\")\n          fi\n          if ! python3 scripts/gridex-redact-native-evidence.py \\\n            --root rem002-upgrade-replay.log --root rem002-upgrade \\\n            \"${GRIDEX_LOG_ARGS[@]}\" > \"$RUNNER_TEMP/gridex-upgrade-redaction.log\" 2>&1; then\n            echo '::error::upgrade_evidence_redaction_failed; artifact_upload_blocked' >&2\n            exit 1\n          fi\n          if [[ -f \"$RUNNER_TEMP/gridex-upgrade-replay.raw.log\" ]]; then\n            mv -- \"$RUNNER_TEMP/gridex-upgrade-replay.raw.log\" rem002-upgrade-replay.log\n          fi\n      - name: Upload authentic upgrade evidence\n        if: ${{ always() && steps.redact_upgrade_evidence.outcome == 'success' }}\n        uses: actions/upload-artifact@v4\n        with:\n",
        "          cat > \"$GRIDEX_STORAGE_STEP_DIR/unchanged-upgrade-step.sh\" <<'GRIDEX_STORAGE_UNCHANGED_UPGRADE_STEP'\n          set -o pipefail\n          bash scripts/gridex-ediel-upgrade-replay.sh 2>&1 | tee rem002-upgrade-replay.log\n          GRIDEX_STORAGE_UNCHANGED_UPGRADE_STEP\n          python3 \"$GRIDEX_STORAGE_STEP_DIR/gridex-local-storage-lifecycle.py\" \\\n            --cli-sha256 b67f22c508bb7434e4e36151b722e289130ed9e07a7ad4f9faadf4c83237286f -- \\\n            bash --noprofile --norc -e -o pipefail \"$GRIDEX_STORAGE_STEP_DIR/unchanged-upgrade-step.sh\"\n      - name: Upload authentic upgrade evidence\n        if: always()\n        uses: actions/upload-artifact@v4\n        with:\n"
    ]
]
  let original = bytes.toString('utf8')
  for (const [current, previous] of corrections) {
    if (original.split(current).length !== 2) throw Error('fixture_reviewed_native_logging_inverse_not_exact')
    original = original.replace(current, previous)
  }
  const restored = Buffer.from(original)
  if (sha256(restored) !== '2ceb6b81f6fc12ef9f463e9acd1bf97306dc3f58ce6c296341744663fe1d0529') throw Error('fixture_reviewed_native_logging_inverse_digest_mismatch')
  return restored
}
function reviewedStorageLifecycleWorkflow(bytes: Buffer) {
  bytes = reviewedNativeEvidenceLoggingWorkflow(bytes)
  if (sha256(bytes) !== '2ceb6b81f6fc12ef9f463e9acd1bf97306dc3f58ce6c296341744663fe1d0529') return bytes
  const additions = [
    "          # CURRENT-owned wrapper scopes the complete original step. OLD replay\n          # still owns its HOLD/seed/CLI ledger and existing cleanup lifecycle.\n          set -e -o pipefail\n          GRIDEX_STORAGE_STEP_DIR=\"$(mktemp -d \"$RUNNER_TEMP/gridex-storage-step.XXXXXX\")\"\n          trap 'rm -rf -- \"$GRIDEX_STORAGE_STEP_DIR\"' EXIT\n          test \"$(sha256sum scripts/gridex-local-storage-lifecycle.py | cut -d ' ' -f 1)\" = \"330b6d405869a12b7c57bc04da75e5f685ccebdbdb0478e03a02fbcd780292cd\"\n          test \"$(sha256sum scripts/sql/gridex-local-storage-owner-bootstrap.sql | cut -d ' ' -f 1)\" = \"c01914b7343bb6d84729ccf96b6ff442e78bf46dcd96b563d7f137d970db18c0\"\n          # Preserve exact reviewed helper bytes. Its SQL sibling basename is\n          # internal staging only; canonical source paths remain the two above.\n          cp scripts/gridex-local-storage-lifecycle.py \"$GRIDEX_STORAGE_STEP_DIR/gridex-local-storage-lifecycle.py\"\n          cp scripts/sql/gridex-local-storage-owner-bootstrap.sql \"$GRIDEX_STORAGE_STEP_DIR/ci-local-storage-owner-bootstrap-rls-guarded-private.sql\"\n          cat > \"$GRIDEX_STORAGE_STEP_DIR/unchanged-clean-step.sh\" <<'GRIDEX_STORAGE_UNCHANGED_CLEAN_STEP'\n",
    "          GRIDEX_STORAGE_UNCHANGED_CLEAN_STEP\n          python3 \"$GRIDEX_STORAGE_STEP_DIR/gridex-local-storage-lifecycle.py\" \\\n            --cli-sha256 b67f22c508bb7434e4e36151b722e289130ed9e07a7ad4f9faadf4c83237286f -- \\\n            bash --noprofile --norc -e -o pipefail \"$GRIDEX_STORAGE_STEP_DIR/unchanged-clean-step.sh\"\n",
    "          # CURRENT-owned wrapper scopes the complete original step. OLD replay\n          # still owns its HOLD/seed/CLI ledger and existing cleanup lifecycle.\n          set -e -o pipefail\n          GRIDEX_STORAGE_STEP_DIR=\"$(mktemp -d \"$RUNNER_TEMP/gridex-storage-step.XXXXXX\")\"\n          trap 'rm -rf -- \"$GRIDEX_STORAGE_STEP_DIR\"' EXIT\n          test \"$(sha256sum scripts/gridex-local-storage-lifecycle.py | cut -d ' ' -f 1)\" = \"330b6d405869a12b7c57bc04da75e5f685ccebdbdb0478e03a02fbcd780292cd\"\n          test \"$(sha256sum scripts/sql/gridex-local-storage-owner-bootstrap.sql | cut -d ' ' -f 1)\" = \"c01914b7343bb6d84729ccf96b6ff442e78bf46dcd96b563d7f137d970db18c0\"\n          # Preserve exact reviewed helper bytes. Its SQL sibling basename is\n          # internal staging only; canonical source paths remain the two above.\n          cp scripts/gridex-local-storage-lifecycle.py \"$GRIDEX_STORAGE_STEP_DIR/gridex-local-storage-lifecycle.py\"\n          cp scripts/sql/gridex-local-storage-owner-bootstrap.sql \"$GRIDEX_STORAGE_STEP_DIR/ci-local-storage-owner-bootstrap-rls-guarded-private.sql\"\n          cat > \"$GRIDEX_STORAGE_STEP_DIR/unchanged-upgrade-step.sh\" <<'GRIDEX_STORAGE_UNCHANGED_UPGRADE_STEP'\n",
    "          GRIDEX_STORAGE_UNCHANGED_UPGRADE_STEP\n          python3 \"$GRIDEX_STORAGE_STEP_DIR/gridex-local-storage-lifecycle.py\" \\\n            --cli-sha256 b67f22c508bb7434e4e36151b722e289130ed9e07a7ad4f9faadf4c83237286f -- \\\n            bash --noprofile --norc -e -o pipefail \"$GRIDEX_STORAGE_STEP_DIR/unchanged-upgrade-step.sh\"\n",
  ]
  let original = bytes.toString('utf8')
  for (const addition of additions) {
    if (original.split(addition).length !== 2) throw Error('fixture_reviewed_storage_workflow_inverse_not_exact')
    original = original.replace(addition, '')
  }
  const restored = Buffer.from(original)
  if (sha256(restored) !== 'f1c03e2be5a38d2b41d96c2cfcb53259c6a2dd9af99f5a17311c693c91237d9d') throw Error('fixture_reviewed_storage_workflow_inverse_digest_mismatch')
  return restored
}
// This finite Git port recognizes only the exact reviewed POA registration.
// Neither reader admits that new case or changed current producer as proof.
function reviewedPoaConfig(bytes: Buffer) {
  // Undo only the exact shard guard in this synthetic Git reader.
  if (sha256(bytes) === '0192b73fbddf5168ad5f3b1deff647d9a8a0bd07ec481d32714dc8dc81d05bda') {
    const lines = bytes.toString('utf8').split('\n')
    lines.splice(71, 3)
    lines.splice(24, 8)
    bytes = Buffer.from(lines.join('\n'))
    if (sha256(bytes) !== 'd7b75774ce1f4a31a34d495e93628ad1cc4f6a55bce038fda685884a14b497df') throw Error('fixture_shard_predecessor_mismatch')
  }
  // Replay only the pinned pre-H fixture in this simulated Git port.
  if (sha256(bytes) === 'd7b75774ce1f4a31a34d495e93628ad1cc4f6a55bce038fda685884a14b497df') {
    const lines = bytes.toString('utf8').match(/[^\n]*\n|[^\n]+$/g) ?? []
    lines.splice(74, 3, "  // Native owners run server code. Resolve 'server-only' exactly as Next's\n  // server build does (its compiled empty marker); client misuse stays guarded\n  // by the Next build itself.\n  resolve:{alias:[{find:'@',replacement:resolve(__dirname,'..')},{find:/^server-only$/,replacement:resolve(__dirname,'../node_modules/next/dist/compiled/server-only/empty.js')}]},\n")
    lines.splice(16, 57, "")
    lines.splice(0, 3, "import {readFileSync} from 'node:fs'\nimport {resolve} from 'node:path'\n")
    bytes = Buffer.from(lines.join(''))
    if (sha256(bytes) !== 'bdc56285237a27fa526c3038510e5480c42cf7883e86e30e86fb972bbe9c42b7') throw Error('fixture_h_predecessor_mismatch')
  }
  if (sha256(bytes) !== 'bdc56285237a27fa526c3038510e5480c42cf7883e86e30e86fb972bbe9c42b7') return bytes
  const addition = "    'scripts/ediel-online-poa-capture-native.test.ts',\n"
  const current = bytes.toString('utf8')
  if (current.split(addition).length !== 2) throw Error('fixture_reviewed_poa_include_not_unique')
  const restored = Buffer.from(current.replace(addition, ''))
  if (sha256(restored) !== 'd9bd80bf7038f9232362ecba4deaa29b3ae264ef3c89000873fc91ad740fd0db') throw Error('fixture_reviewed_poa_config_inverse_digest_mismatch')
  return restored
}
// R44.3 (20261223900000): produktionens NOT NULL kräver communication_routes.target_system och
// supplier_switch_requests.incoming_supplier_name, så fixturerna anger de värden appen skriver.
// Återspela bara den exakt granskade ändringen till respektive tidigare pinnad fixtur.
const reviewedNotNullFixtureSteps: Record<string, { current: string, previous: string, steps: [string, string][] }> = {
  'scripts/helpers/ediel-normal-switch-native-fixture.ts': {
    current: '427b32b20c6516f2eb0e6a1d061acb6948343cf3fffc5704f8fecd6d823963f6',
    previous: '5904d084ddf9bc55cdbca07b039c7d28bb0578de11b4762755492c5dea5a5d70',
    steps: [
      // Regeln om fakturaavgift är av bara medan fixturens äldre avtal tecknas.
      ["import {nativeFixtureCompanyIdentitySql,withEarlierAgreement} from", "import {nativeFixtureCompanyIdentitySql} from"],
      ["await withEarlierAgreement(sql,()=>signInvoiceTestContractCanonically({companyId,customerId,contractId,actorUserId}))", "await signInvoiceTestContractCanonically({companyId,customerId,contractId,actorUserId})"],
      // Avtalets startval: provet av ett för sent byte skiljer ett valt datum från snarast möjligt.
      ["requestedStartMode?:'earliest_possible'|'specific_date';", ''],
      ['contract_version,requested_start_mode,requested_start_date', 'contract_version,requested_start_date'],
      ["${literal(input.requestedStartMode??'earliest_possible')},", ''],
      // Provkundens nummer är kort och slutar på en bokstav, så att längdspärren för avtalsnummer aldrig slår till av slump.
      [" // Nästa kundnummer räknas från siffrorna i slutet. En slumpad UUID kan sluta på så många att avtalsnumret blir för långt.\n const customerNumber=`SYN-${customerId.slice(0,8)}-X`\n", ''],
      ['},${literal(customerNumber)},${literal(input.customerType', '},${literal(customerId)},${literal(input.customerType'],
      ['customerNumber,contractNumber', 'customerNumber:customerId,contractNumber'],
      // De påhittade numren lottas med node:crypto i stället för Math.random. Samma längd och form.
      ['createHash,randomInt,randomUUID', 'createHash,randomUUID'],
      ['String(randomInt(1e7))', 'String(Math.floor(Math.random()*1e7))'],
      ['String(randomInt(100000))', 'String(Math.floor(Math.random()*100000))'],
      // 2.6: ett testmeddelande får inte gå till en skarp adress, så nätbolaget har en egen skarp adress i fixturen.
      ["'23-DDQ-PRODAT','email','grid-production@example.invalid'", "'23-DDQ-PRODAT','email','recipient@example.invalid'"],
      ["grid_owner_id,environment_type,target_system,is_active,target_email) VALUES(${literal(routeId)},${literal(companyId)},'Synthetic normal route','supplier_switch',${literal(gridId)},'bilateral_test','ediel',true,",
        "grid_owner_id,environment_type,is_active,target_email) VALUES(${literal(routeId)},${literal(companyId)},'Synthetic normal route','supplier_switch',${literal(gridId)},'bilateral_test',true,"],
      ['lifecycle_blocked,validation_snapshot,incoming_supplier_name) VALUES(', 'lifecycle_blocked,validation_snapshot) VALUES('],
      ['${literal(JSON.stringify(invoiceeSnapshot))}::jsonb,(SELECT name FROM public.companies WHERE id=${literal(companyId)}));`)', '${literal(JSON.stringify(invoiceeSnapshot))}::jsonb);`)'],
    ],
  },
  'scripts/ediel-prodat-mixed-native.test.ts': {
    current: 'dd3c76ed20582497c1854dda41a68d30e22ba599a88ab7e11d4fabc326e220c6',
    previous: '19d419cfc725193a95f0820584bf3ce9df1d5d19560be83971614feb23830ac8',
    steps: [
      ["grid_owner_id,environment_type,target_system,is_active,target_email) VALUES(${literal(routeId)},${literal(f.companyId)},'Synthetic mixed ACK route','ediel_ack',${literal(f.gridId)},'bilateral_test','ediel',true,",
        "grid_owner_id,environment_type,is_active,target_email) VALUES(${literal(routeId)},${literal(f.companyId)},'Synthetic mixed ACK route','ediel_ack',${literal(f.gridId)},'bilateral_test',true,"],
    ],
  },
  'scripts/fixtures/ediel-service-evidence-native.ts': {
    current: '5dc8cf2fe18cc7b52cf46c8de27a4e33c497f515a751a4d1dd359e161fc1f076',
    previous: '47d92032e92af019f34e022de328b19db1cee7147b0e392c527d0769b66a40f4',
    steps: [
      // SIM-11: en svensk avsändare anger +0100.
      ['   // En svensk avsändare anger +0100 (SIM-11, aktiv från 2026-12-31).\n'
        + '   .replace("DTM+735:?+0200:406\'","DTM+735:?+0100:406\'")\n', ''],
      // NY.25: fält 302 är kl. 00.00 i svensk normaltid, så fixturens dataperiod börjar och slutar då.
      ["data_start:'2026-05-31T23:00:00Z',data_end:mode==='VH'?'2026-12-30T23:00:00Z':null", "data_start:'2026-06-01T00:00:00Z',data_end:mode==='VH'?'2026-12-31T00:00:00Z':null"],
      ["grid_owner_id,environment_type,target_system,is_active,target_email) VALUES(${nativeEscoLiteral(ids.route)},${nativeEscoLiteral(ids.company)},'Synthetic ESCO permission route','metering_access',${nativeEscoLiteral(ids.grid)},'bilateral_test','ediel',true,",
        "grid_owner_id,environment_type,is_active,target_email) VALUES(${nativeEscoLiteral(ids.route)},${nativeEscoLiteral(ids.company)},'Synthetic ESCO permission route','metering_access',${nativeEscoLiteral(ids.grid)},'bilateral_test',true,"],
      ["(${nativeEscoLiteral(ids.ackRoute)},${nativeEscoLiteral(ids.company)},'Synthetic own ACK route','ediel_ack',${nativeEscoLiteral(ids.grid)},'bilateral_test','ediel',true,",
        "(${nativeEscoLiteral(ids.ackRoute)},${nativeEscoLiteral(ids.company)},'Synthetic own ACK route','ediel_ack',${nativeEscoLiteral(ids.grid)},'bilateral_test',true,"],
    ],
  },
}
function reviewedNotNullFixture(file: string, bytes: Buffer) {
  const reviewed = reviewedNotNullFixtureSteps[file]
  if (!reviewed || sha256(bytes) !== reviewed.current) return bytes
  let restored = bytes.toString('utf8')
  for (const [current, previous] of reviewed.steps) {
    if (restored.split(current).length !== 2) throw Error('fixture_reviewed_not_null_inverse_not_exact')
    restored = restored.replace(current, previous)
  }
  if (sha256(restored) !== reviewed.previous) throw Error('fixture_reviewed_not_null_inverse_digest_mismatch')
  return Buffer.from(restored)
}
// Bara den simulerade historiken får återställa provets två nya nätägarval.
// Både ingången och den tidigare fixturen måste stämma byte för byte.
function reviewedGridOwnerFixture(file: string, bytes: Buffer) {
  if (file !== 'scripts/helpers/ediel-normal-switch-native-fixture.ts'
    || sha256(bytes) !== '2aad3051d218bf78933bb969997715640343b8ae314a3fffe68fdc48060cac19') return bytes
  const steps: [string, string][] = [
    ["gridOwnerFixture?:'shared-intake'|'test-distributor';", ""],
    [" // The shared owner is an unverified intake reference until the caller\n // imports both routes and obtains an independent registry decision. The\n // company, its operational profiles and every actual dispatch remain test.\n const sharedIntakeOwner=input.gridOwnerFixture==='shared-intake'\n // A tenant may explicitly use a non-technical test distributor for its\n // XML-based calendar checks. Other owners retain the schema default.\n // The synthetic readiness row below has no XML source. Its default\n // companies_xml would misrepresent a registry route. Only the test\n // environment gets a real XML route, verified before materialization.\n const tenantTestDistributor=input.gridOwnerFixture==='test-distributor'\n", ""],
    ["lifecycle_status,owner_code,technical_owner_only) VALUES(${literal(gridId)},${literal(sharedIntakeOwner?null:companyId)}", "lifecycle_status,owner_code) VALUES(${literal(gridId)},${literal(companyId)}"],
    ["${literal(sharedIntakeOwner?'production':'test')},true,'active',${literal(sharedIntakeOwner?receiver:'TES')},${tenantTestDistributor?'false':'DEFAULT'}", "'test',true,'active','TES'"],
    ["${sharedIntakeOwner?'':`INSERT INTO public.platform_actor_routes", "INSERT INTO public.platform_actor_routes"],
    ["communication_address,metadata,source) VALUES(${literal(marketActor)}", "communication_address,metadata) VALUES(${literal(marketActor)}"],
    [",${tenantTestDistributor?\"'manual'\":\"DEFAULT\"});`}", ");"],
  ]
  let source = bytes.toString('utf8')
  for (const [current, previous] of steps) {
    if (source.split(current).length !== 2) throw Error('fixture_reviewed_grid_owner_inverse_not_exact')
    source = source.replace(current, () => previous)
  }
  if (sha256(source) !== '427b32b20c6516f2eb0e6a1d061acb6948343cf3fffc5704f8fecd6d823963f6') throw Error('fixture_reviewed_grid_owner_digest_mismatch')
  return Buffer.from(source)
}
// Reproduce only the reviewed historical producer. The current native fixture
// must still pass the signed dates and check the resulting scope in the database.
function reviewedBoundedPoaFixture(file: string, bytes: Buffer) {
  if (file !== 'scripts/helpers/ediel-normal-switch-native-fixture.ts'
    || sha256(bytes) !== '86ef2ffc09440a97a4d4100a683ebfaba0ebc7102f69c7c47fa87efd9481082a') return bytes
  const steps: [string, string][] = [
    [' const signedPoa=await savePowerOfAttorney(', ' await savePowerOfAttorney('],
    [' // The authorization must fit the exact signed mandate. Null bounds would make it unlimited.\n' +
      " expect(signedPoa).toMatchObject({id:poa.id,company_id:companyId,customer_id:customerId,status:'signed',valid_from:'2026-01-01',valid_to:'2099-01-01'})\n", ''],
    [',validFrom:signedPoa.valid_from,validTo:signedPoa.valid_to', ''],
    [" const scope=await supabaseService.from('authorization_scopes').select('status,valid_from,valid_to')\n" +
      "  .eq('company_id',companyId).eq('customer_id',customerId).eq('authorization_document_id',authorizationDocumentId!).single()\n" +
      ' expect(scope.error).toBeNull()\n' +
      " expect(scope.data).toEqual({status:'active',valid_from:signedPoa.valid_from,valid_to:signedPoa.valid_to})\n", ''],
  ]
  let source = bytes.toString('utf8')
  for (const [current, previous] of steps) {
    if (source.split(current).length !== 2) throw Error('fixture_reviewed_poa_bounds_inverse_not_exact')
    source = source.replace(current, () => previous)
  }
  if (sha256(source) !== '2aad3051d218bf78933bb969997715640343b8ae314a3fffe68fdc48060cac19') throw Error('fixture_reviewed_poa_bounds_digest_mismatch')
  return Buffer.from(source)
}
// This only reconstructs the reviewed bytes for the finite Git port above.
// The real helper and its two independent operators are never replaced at runtime.
function reviewedMethodFixture(file: string, bytes: Buffer) {
  if (file !== 'scripts/helpers/ediel-normal-switch-native-fixture.ts'
    || sha256(bytes) !== '09081f6a9e72ce6df0cb06da7139ba8b3fc1a12ed464e591962aee0b57d789fe') return bytes
  let text = bytes.toString('utf8')
  const undo = (part: string, old: string, count = 1) => {
    const pieces = text.split(part)
    if (pieces.length !== count + 1) throw Error('fixture_reviewed_method_inverse_not_exact')
    text = pieces.join(old)
  }
  undo("import {registerNativeRequestedMethod} from './nativeRequestedMethod'\n", '')
  undo(';unqualifiedIntake?:true', '', 2)
  undo("createBilateralSourceOperator(companyId,['metering.read','metering.write',", 'createBilateralSourceOperator(companyId,[', 2)
  const start = ' // The unqualified-source rejection test needs the original direct declaration\n' +
    ' // and exactly zero issuer qualifications. It never requests an outbound message.\n' +
    ' if(input.unqualifiedIntake && input.deferOriginal){\n'
  const end = ' }else{\n   await registerNativeRequestedMethod(companyId,contractId,pdfBuffer,brpUploader,brpReviewer,sql,literal)\n }\n'
  const branch = text.slice(text.indexOf(start) + start.length, text.indexOf(end))
  undo(start + branch + end, branch.replace(/^  /gm, ''))
  if (sha256(text) !== '86ef2ffc09440a97a4d4100a683ebfaba0ebc7102f69c7c47fa87efd9481082a') throw Error('fixture_reviewed_method_digest_mismatch')
  return Buffer.from(text)
}

// The complete current file and the exact reconstruction are both pinned.
// Undo only the opt-in corrected-source test setup, from the last hunk backwards.
function reviewedCorrectionFixture(file: string, bytes: Buffer) {
  if (file !== 'scripts/helpers/ediel-normal-switch-native-fixture.ts'
    || sha256(bytes) !== 'c7de34b5cf91bff53fb39cca3619823d491e43f7e88f73083f25a914d95c4c12') return bytes
  const lines = bytes.toString('utf8').split('\n')
  lines.splice(374, 9)
  lines.splice(346, 1, "  jsonb_build_object('nameParts',jsonb_build_array(${literal(customerName)}),'streetParts',jsonb_build_array('Testgatan 1'),'postalCode','123 45','city','Teststad','country','SE'),")
  lines.splice(267, 14, "  const signed=await withEarlierAgreement(sql,()=>signInvoiceTestContractCanonically({companyId,customerId,contractId,actorUserId}))")
  lines.splice(165, 1, "  power_of_attorney_required:true,valid_from:'2026-09-24'}")
  lines.splice(163, 1, "  terms_version:'test-v1',spot_markup_ore_per_kwh:4,monthly_fee_sek:49,invoice_fee_sek:19,default_binding_months:0,")
  lines.splice(112, 1, " const signerIdentity='199001011234'")
  lines.splice(110, 1, " const customerName=input.customerName??(business?'Synthetic Own Customer AB':'Synthetic Own Customer')")
  lines.splice(107, 2)
  lines.splice(62, 42, "type NormalSwitchFixtureInput={gridOwnerFixture?:'shared-intake'|'test-distributor';requestedStartDate?:string;requestedStartMode?:'earliest_possible'|'specific_date';external?:string;provider?:(email:string)=>void;initialSubtype?:'L'|'H';customerName?:string;customerType?:'private'|'business';createSwitchRequest?:(input:NormalSwitchNativeRequestInput)=>Promise<string>}")
  lines.splice(6, 3, "import {createHmac,createHash,randomInt,randomUUID} from 'node:crypto'")
  const previous = Buffer.from(lines.join('\n'))
  if (sha256(previous) !== '09081f6a9e72ce6df0cb06da7139ba8b3fc1a12ed464e591962aee0b57d789fe') throw Error('fixture_reviewed_correction_digest_mismatch')
  return previous
}
// Startdagen räknas från dagens datum, och bolaget är registrerat före ett historiskt bytes anmälan.
// Bara den exakt granskade ändringen återspelas till den tidigare pinnade fixturen.
function reviewedStartDayFixture(file: string, bytes: Buffer) {
  if (file !== 'scripts/helpers/ediel-normal-switch-native-fixture.ts'
    || sha256(bytes) !== '0d016f1a60361cb88c6af922e3fde8d0b44ce58a4e51dfef211cef4cf2fa9cc5') return bytes
  const steps: [string, string][] = [
    ['/** Ett historiskt byte anmäldes i tid, inte i dag. Underlag med passerad startdag köar därför sin\n' +
      ' * anmälan med klockan i god tid före starten. Produktens regel om startdagen gäller som vanligt. */\n' +
      'export async function atNativeNotificationTime<T>(startDate:string,queue:()=>Promise<T>):Promise<T>{\n' +
      ' if(startDate>=futureNativeSupplyDate())return queue()\n' +
      ' vi.useFakeTimers({toFake:[\'Date\'],now:new Date(Date.parse(`${startDate}T12:00:00Z`)-20*86400000)})\n' +
      ' try{return await queue()}finally{vi.useRealTimers()}\n' +
      '}\n',
     ''],
    ['import {expect,vi} from \'vitest\'',
     'import {expect} from \'vitest\''],
    ['requestedStartDate=input.requestedStartDate??futureNativeSupplyDate()\n',
     'requestedStartDate=input.requestedStartDate??\'2026-10-01\'\n'],
    [' // Bolaget är registrerat före ett historiskt bytes anmälan (atNativeNotificationTime).\n' +
      ' const registeredSince=`LEAST(clock_timestamp()-interval \'1 day\',${literal(requestedStartDate)}::timestamptz-interval \'30 days\')`\n',
     ''],
    ['\'EdielId\',value,${registeredSince} FROM',
     '\'EdielId\',value,clock_timestamp()-interval \'1 day\' FROM'],
    ['\'electricity\',true,${registeredSince});',
     '\'electricity\',true,clock_timestamp()-interval \'1 day\');'],
    ['\'electricity_supplier\',${registeredSince});',
     '\'electricity_supplier\',clock_timestamp()-interval \'1 day\');'],
    ['await atNativeNotificationTime(requestedStartDate,()=>prepareAndQueueEdielZ03({actorUserId,switchRequestId:createdSwitchId,communicationRouteId:routeId,environment:\'test\'}))',
     'await prepareAndQueueEdielZ03({actorUserId,switchRequestId:createdSwitchId,communicationRouteId:routeId,environment:\'test\'})'],
  ]
  let source = bytes.toString('utf8')
  for (const [current, previous] of steps) {
    if (source.split(current).length !== 2) throw Error('fixture_reviewed_start_day_inverse_not_exact')
    source = source.replace(current, () => previous)
  }
  if (sha256(source) !== 'c7de34b5cf91bff53fb39cca3619823d491e43f7e88f73083f25a914d95c4c12') throw Error('fixture_reviewed_start_day_digest_mismatch')
  return Buffer.from(source)
}
function reviewedProducerFixture(file: string, bytes: Buffer) {
  bytes = reviewedStartDayFixture(file, bytes)
  bytes = reviewedCorrectionFixture(file, bytes)
  bytes = reviewedMethodFixture(file, bytes)
  bytes = reviewedBoundedPoaFixture(file, bytes)
  bytes = reviewedGridOwnerFixture(file, bytes)
  bytes = reviewedNotNullFixture(file, bytes)
  if (file === 'scripts/ediel-source-owner-native.config.ts') bytes = reviewedPoaConfig(bytes)
  if (file === '.github/workflows/ops-hardening.yml') bytes = reviewedStorageLifecycleWorkflow(bytes)
  // Model the exact reviewed default helper only. The optional public case
  // creator and its new native assertions confer no historical/current proof.
  if (file === 'scripts/helpers/ediel-normal-switch-native-fixture.ts') {
    // R44.3 (20261222050000): produktionens spärr saknar 'ready', så fixturen anger 'queued'.
    // Återspela bara den exakt granskade ändringen till den tidigare pinnade fixturen.
    if (sha256(bytes) === '5904d084ddf9bc55cdbca07b039c7d28bb0578de11b4762755492c5dea5a5d70') {
      bytes = Buffer.from(bytes.toString('utf8').replace("'switch','queued',", "'switch','ready',"))
      if (sha256(bytes) !== 'a612294f72dcad820331fef0e15a3d966a4900908d161c60922ef0093dc117c3') throw Error('fixture_reviewed_queued_status_mismatch')
    }
    // Replay only the pinned pre-H fixture in this simulated Git port.
    if (sha256(bytes) === 'a612294f72dcad820331fef0e15a3d966a4900908d161c60922ef0093dc117c3') {
      const prior = bytes.toString('utf8')
        .replace("qualifier:'SE1'|'SE2'", "qualifier:'SE2'")
        .replace(";customerType?:'private'|'business'", "")
        .replace(/ const business=input.customerType==='business'[\s\S]*? const qualifier=business\?'SE1':'SE2'/,
          " const customerName=input.customerName??'Synthetic Own Customer'")
        .replace("customerIdentity=business?'5560000001':signerIdentity", "customerIdentity='199001011234'")
        .replace("customer_number,customer_type,org_number,personal_number", "customer_number,personal_number")
        .replace("${literal(input.customerType??'private')},${literal(business?customerIdentity:null)},${literal(business?null:customerIdentity)}",
          "${literal(customerIdentity)}")
        .replace("'qualifier',${literal(qualifier)}", "'qualifier','SE2'")
        .replaceAll("signer_name:signerName,signer_identity_number:signerIdentity",
          "signer_name:customerName,signer_identity_number:customerIdentity")
        .replaceAll("qualifier,agency", "qualifier:'SE2',agency")
      bytes = Buffer.from(prior)
      if (sha256(bytes) !== '72f50e5a064f5416ef707daa06d567ede4bcb8d7a11e9ad70fc4fffc4751f28c') throw Error('fixture_h_predecessor_mismatch')
    }
    const originalDigest = 'b03ed608fe49648281b11bbd8a83e09673a7aa6a08f51a4e661d38a58e826cdc'
    if (sha256(bytes) === originalDigest) return bytes
    if (sha256(bytes) !== '72f50e5a064f5416ef707daa06d567ede4bcb8d7a11e9ad70fc4fffc4751f28c') throw Error('fixture_reviewed_normal_source_unavailable')
    const corrections: [string, string][] = [
      ["export type NormalSwitchNativeRequestInput=Omit<NormalSwitchStageNativeFixture,'switchId'>&{invoiceeSnapshot:Record<string,unknown>}\n", ""],
      [";createSwitchRequest?:(input:NormalSwitchNativeRequestInput)=>Promise<string>", ""],
      [" // An opt-in caller may exercise its public request creator before any case\n // exists. Existing callers retain their exact prospective SQL input below.\n let createdSwitchId:string=switchId\n if(input.createSwitchRequest){\n  createdSwitchId=await input.createSwitchRequest({companyId,actorUserId,customerId,siteId,pointId,contractId,external,sender,receiver,gridId,routeId,routeProfileId,marketActorId:marketActor,customerIdentity:{id:customerIdentity,qualifier:'SE2',agency:'260'},requestedStartDate,brpEdielId,gridAreaCode:'TES',documentSha256,authorizationDocumentId:authorizationDocumentId!,powerOfAttorneyId:poa.id,invoiceeSnapshot})\n }else{\n", ""],
      ["\n }\n sql(`INSERT INTO public.user_permissions(", "\n sql(`INSERT INTO public.user_permissions("],
      ["switchId:createdSwitchId,external", "switchId,external"],
      ["switchRequestId:createdSwitchId,communicationRouteId", "switchRequestId:switchId,communicationRouteId"],
    ]
    let original = bytes.toString('utf8')
    for (const [current, previous] of corrections) {
      if (original.split(current).length !== 2) throw Error('fixture_reviewed_normal_correction_not_unique')
      original = original.replace(current, previous)
    }
    const restored = Buffer.from(original)
    if (sha256(restored) !== originalDigest) throw Error('fixture_reviewed_normal_original_digest_mismatch')
    return restored
  }
  // Model the exact original reviewed DDQ producer. The real native fixture
  // now retains original-mailbox custody; that change is never relabelled as
  // current-head CODE_VERIFIED by this finite port or production consumer.
  if (file === 'scripts/ediel-prodat-mixed-native.test.ts') {
    const originalDigest = '2fcdfcd2da03577614814c9d7b2d90886eb4e0a0bf8906defd6920ee2e2486a6'
    if (sha256(bytes) === originalDigest) return bytes
    // Reverse only the exact current fixture prerequisite correction inside
    // this historical finite Git port; current native proof remains separate.
    if (sha256(bytes) === '19d419cfc725193a95f0820584bf3ce9df1d5d19560be83971614feb23830ac8') {
      const prerequisiteCorrection: [string, string][] = [
        [" const wire=mixedProdatNativeWire({...f,startMinute:nativeWire.objects[0].start,negativePoint:'735123456789012345',ownReadingDeclarations:true})\n const receivedAt=new Date().toISOString()\n const mail=await seedOriginalMailboxNative(sql,literal,{companyId:f.companyId,environment:'test',raw:wire,receivedAt,smtpFrom:smtp.from})\n", " const wire=mixedProdatNativeWire({...f,startMinute:nativeWire.objects[0].start,negativePoint:'735123456789012345'})\n const mail=await seedOriginalMailboxNative(sql,literal,{companyId:f.companyId,environment:'test',raw:wire,smtpFrom:smtp.from})\n"],
        [" SELECT ${literal(sourceId)},${literal(f.companyId)},'test','inbound','edifact','PRODAT','Z04','received',${literal(wire)},'{\"subtype\":\"L\",\"prodatDependentFacts\":{\"market\":\"electricity\",\"meterReadingsSentInUtilts\":false}}',${literal(receivedAt)}::timestamptz,'23-DDQ-PRODAT',${literal(f.receiver)},${literal(f.sender)},${literal(mail.parsed.interchangeReference)},${literal(mail.inboundEmailMessageId)},${literal(mail.inboundEmailMessageId)},pack.id,profile.profile_key,profile.id,pack.guide_version||':r'||pack.guide_revision,pack.source_hash,profile.profile FROM public.ediel_message_profiles profile JOIN public.ediel_rule_packs pack ON pack.id=profile.rule_pack_id WHERE profile.profile_key='PRODAT:Z04:L:26.A:r3' AND profile.is_enabled;`)\n", " SELECT ${literal(sourceId)},${literal(f.companyId)},'test','inbound','edifact','PRODAT','Z04','received',${literal(wire)},'{\"subtype\":\"L\",\"prodatDependentFacts\":{\"market\":\"electricity\",\"meterReadingsSentInUtilts\":false}}',clock_timestamp(),'23-DDQ-PRODAT',${literal(f.receiver)},${literal(f.sender)},${literal(mail.parsed.interchangeReference)},${literal(mail.inboundEmailMessageId)},${literal(mail.inboundEmailMessageId)},pack.id,profile.profile_key,profile.id,pack.guide_version||':r'||pack.guide_revision,pack.source_hash,profile.profile FROM public.ediel_message_profiles profile JOIN public.ediel_rule_packs pack ON pack.id=profile.rule_pack_id WHERE profile.profile_key='PRODAT:Z04:L:26.A:r3' AND profile.is_enabled;`)\n"],
        [" const source=data as EdielMessageRow,decision=await resolveCanonicalRuntimeDecisionWithRegistry(source,{actorUserId:f.actorUserId})\n", " const source=data as EdielMessageRow,decision=await resolveCanonicalRuntimeDecisionWithRegistry(source)\n"],
      ]
      let restored = bytes.toString('utf8')
      for (const [current, previous] of prerequisiteCorrection) {
        if (restored.split(current).length !== 2) throw Error('fixture_reviewed_ddq_prerequisite_inverse_not_exact')
        restored = restored.replace(current, previous)
      }
      bytes = Buffer.from(restored)
      if (sha256(bytes) !== '44e2460177e5516944d1a9ddf47e8b5c03d03b997fdd6af8739e5f413737ede4') throw Error('fixture_reviewed_ddq_prerequisite_inverse_digest_mismatch')
    }
    if (sha256(bytes) !== '44e2460177e5516944d1a9ddf47e8b5c03d03b997fdd6af8739e5f413737ede4') throw Error('fixture_reviewed_ddq_source_unavailable')
    const corrections: [string, string][] = [
      ["import {seedOriginalMailboxNative,recordOriginalMailboxNativeReception} from './helpers/originalMailboxNative'\n", ""],
      [" const mail=await seedOriginalMailboxNative(sql,literal,{companyId:f.companyId,environment:'test',raw:wire,smtpFrom:smtp.from})\n", ""],
      [" INSERT INTO public.ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,parsed_payload,message_received_at,application_reference,sender_ediel_id,receiver_ediel_id,interchange_reference,inbound_email_message_id,mailbox_message_id,canonical_rule_pack_id,rule_profile_key,rule_profile_version_id,rule_profile_version,rule_pack_checksum,rule_pack_snapshot)\n SELECT ${literal(sourceId)},${literal(f.companyId)},'test','inbound','edifact','PRODAT','Z04','received',${literal(wire)},'{\"subtype\":\"L\",\"prodatDependentFacts\":{\"market\":\"electricity\",\"meterReadingsSentInUtilts\":false}}',clock_timestamp(),'23-DDQ-PRODAT',${literal(f.receiver)},${literal(f.sender)},${literal(mail.parsed.interchangeReference)},${literal(mail.inboundEmailMessageId)},${literal(mail.inboundEmailMessageId)},pack.id,profile.profile_key,profile.id,pack.guide_version||':r'||pack.guide_revision,pack.source_hash,profile.profile FROM public.ediel_message_profiles profile JOIN public.ediel_rule_packs pack ON pack.id=profile.rule_pack_id WHERE profile.profile_key='PRODAT:Z04:L:26.A:r3' AND profile.is_enabled;`)\n await recordOriginalMailboxNativeReception({...mail,companyId:f.companyId,sourceMessageId:sourceId,actorUserId:f.actorUserId})\n", " INSERT INTO public.ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,parsed_payload,message_received_at,application_reference,sender_ediel_id,receiver_ediel_id,canonical_rule_pack_id,rule_profile_key,rule_profile_version_id,rule_profile_version,rule_pack_checksum,rule_pack_snapshot)\n SELECT ${literal(sourceId)},${literal(f.companyId)},'test','inbound','edifact','PRODAT','Z04','received',${literal(wire)},'{\"subtype\":\"L\",\"prodatDependentFacts\":{\"market\":\"electricity\",\"meterReadingsSentInUtilts\":false}}',clock_timestamp(),'23-DDQ-PRODAT',${literal(f.receiver)},${literal(f.sender)},pack.id,profile.profile_key,profile.id,pack.guide_version||':r'||pack.guide_revision,pack.source_hash,profile.profile FROM public.ediel_message_profiles profile JOIN public.ediel_rule_packs pack ON pack.id=profile.rule_pack_id WHERE profile.profile_key='PRODAT:Z04:L:26.A:r3' AND profile.is_enabled;`)\n"],
    ]
    let original = bytes.toString('utf8')
    for (const [current, previous] of corrections) {
      if (original.split(current).length !== 2) throw Error('fixture_reviewed_ddq_correction_not_unique')
      original = original.replace(current, previous)
    }
    const restored = Buffer.from(original)
    if (sha256(restored) !== originalDigest) throw Error('fixture_reviewed_ddq_original_digest_mismatch')
    return restored
  }
  // Model the exact historical mixed-wire helper, retaining the old source
  // pin; the new prospective reading declaration is not native qualification.
  if (file === 'scripts/helpers/ediel-mixed-prodat-native-wire.ts') {
    const originalDigest = '205e06a7d4a94aeabd4ef9e64c8b0953a558a8fea0844a96213a322eb968126a'
    if (sha256(bytes) === originalDigest) return bytes
    if (sha256(bytes) !== 'feee1e96025abba121e3dab8f7e93897b4298dbb34acbd23809bf64af7a7fabd') throw Error('fixture_reviewed_ddq_wire_source_unavailable')
    const corrections: [string, string][] = [
      ["export function mixedProdatNativeWire(input:{external:string;sender:string;receiver:string;customerIdentity:{id:string;qualifier:string;agency:string};caseReference:string;startMinute:string;negativePoint:string;ownReadingDeclarations?:boolean}){\n // Positive native sources opt in before original birth. Default hold-only\n // sources retain their literal wire; later registers still lack their own213.\n const readings=():Parts[]=>input.ownReadingDeclarations===true?[\n  ...characteristic('Z02','1',3),...characteristic('Z05','6',3),...characteristic('Z16','111',3)\n ]:[]\n", "export function mixedProdatNativeWire(input:{external:string;sender:string;receiver:string;customerIdentity:{id:string;qualifier:string;agency:string};caseReference:string;startMinute:string;negativePoint:string}){\n"],
      ["  ...readings(),\n  ...characteristic('Z07','Z12'),...characteristic('Z12','D',3),...characteristic('Z15','D'),['CCI','','Z14'],['CAV',['','','','L917','8716867000030']],\n", "  ...characteristic('Z07','E22'),...characteristic('Z12','D',3),...characteristic('Z15','D'),['CCI','','Z14'],['CAV',['','','','L917','8716867000030']],\n"],
      ["  ...block('1',input.negativePoint,'NEGATIVE-OWN','1'),line('2',input.negativePoint,'2','9'),...readings(),...block('3',input.external,input.caseReference)] as Parts[]\n", "  ...block('1',input.negativePoint,'NEGATIVE-OWN','1'),line('2',input.negativePoint,'2','9'),...block('3',input.external,input.caseReference)] as Parts[]\n"],
    ]
    let restored = bytes.toString('utf8')
    for (const [current, previous] of corrections) {
      if (restored.split(current).length !== 2) throw Error('fixture_reviewed_ddq_wire_inverse_not_exact')
      restored = restored.replace(current, previous)
    }
    bytes = Buffer.from(restored)
    if (sha256(bytes) !== originalDigest) throw Error('fixture_reviewed_ddq_wire_inverse_digest_mismatch')
    return bytes
  }
  // Model only the original reviewed SC005 input, never admission of the
  // current optional custody/termination fixture or its unexecuted new cases.
  if (file === 'scripts/fixtures/ediel-service-evidence-native.ts') {
    const originalDigest = "136758c6742f4f8896fb5bc81a14eebfaf8902458b0b46f0275af72f8de890b0"
    if (sha256(bytes) === originalDigest) return bytes
    // Reconstruct the prior bytes only for this historical fixture. Never
    // rewrite the current message or treat this replay as new producer evidence.
    if (sha256(bytes) === '47d92032e92af019f34e022de328b19db1cee7147b0e392c527d0769b66a40f4') {
      const current = "receiver:sender,issuer:receiver,transactions:[{reference,outcome}]}),fresh=utiltsNativeSourceFixture(physical.raw_payload!"
      const previous = "receiver:sender,transactions:[{reference,outcome}]}),fresh=utiltsNativeSourceFixture(physical.raw_payload!.replaceAll('91100',receiver)"
      const source = bytes.toString('utf8')
      if (source.split(current).length !== 2) throw Error('fixture_reviewed_esco_issuer_inverse_not_exact')
      bytes = Buffer.from(source.replace(current, previous))
      if (sha256(bytes) !== 'a7b505bdde36865baf098e4a2df86d5030e6341cc50602ad210967e80c92d261') {
        throw Error('fixture_reviewed_esco_issuer_inverse_digest_mismatch')
      }
    }
    // Historical replay only. Restore both exact E66 mailbox edits before
    // applying the existing Z13 inverse. Never accept these bytes as native proof.
    if (sha256(bytes) === 'a7b505bdde36865baf098e4a2df86d5030e6341cc50602ad210967e80c92d261') {
      const mailboxImport = "import {seedOriginalMailboxNative,recordOriginalMailboxNativeReception} from '../helpers/originalMailboxNative'\n"
      const mailboxInsert = "\n  const mail=await seedOriginalMailboxNative(nativeEscoSql,nativeEscoLiteral,{companyId:ids.company,environment:'test',\n   raw:fresh.raw,parsed:fresh.parsed,smtpFrom:'esco-native@example.invalid',senderEmail:'dso-native@example.invalid',reuseCompanyMailbox:true})\n  const source=await insert(fresh.raw,'UTILTS','E66',undefined,mail)\n  expect(source).toMatchObject({company_id:ids.company,inbound_email_message_id:mail.inboundEmailMessageId,mailbox_message_id:mail.inboundEmailMessageId})\n  await recordOriginalMailboxNativeReception({...mail,companyId:ids.company,sourceMessageId:source.id,actorUserId:ids.actor})"
      const source = bytes.toString('utf8')
      if (!source.startsWith(mailboxImport) || source.split(mailboxImport).length !== 2 ||
          source.split(mailboxInsert).length !== 2) throw Error('fixture_reviewed_esco_mailbox_inverse_not_exact')
      bytes = Buffer.from(source.slice(mailboxImport.length).replace(mailboxInsert, ",source=await insert(fresh.raw,'UTILTS','E66')"))
      if (sha256(bytes) !== '5987a7db027c99efd353dd56a810d3c4fc96d3af1b4628a9fe1b50d25e1993e8') {
        throw Error('fixture_reviewed_esco_mailbox_inverse_digest_mismatch')
      }
    }
    // Reverse only this known role/review seam inside the finite historical
    // Git port. Current fixture bytes never qualify historical native proof.
    if (sha256(bytes) === "09b779f3e803d1e541f167d4bdb7b700e29a884c7356700dba3d1e565a4a6931") {
      const reviewExtraction: [string, string, number][] = [
        ["export async function seedNativeEscoFixture(mode:'V'|'VH'='V',input?:{providerRole?:'energy_service_company'|'grid_owner'}){\n const providerRole=input?.providerRole??'energy_service_company'\n if(!['energy_service_company','grid_owner'].includes(providerRole))throw Error('native_esco_prospective_role_invalid')\n", "export async function seedNativeEscoFixture(mode:'V'|'VH'='V'){\n", 1],
        ["${nativeEscoLiteral(providerRole)}", "'energy_service_company'", 2],
        ["// Authentic review only; assignment approval remains a separate public command.\nexport async function reviewNativeEscoAssignmentEvidence(f:NativeEscoFixture,termination?:NativeEscoTermination){\n", "async function approveNativeEscoAssignment(f:NativeEscoFixture,termination?:NativeEscoTermination){\n", 1],
        [" return {hash,receiptIds,artifacts}\n}\nasync function approveNativeEscoAssignment(f:NativeEscoFixture,termination?:NativeEscoTermination){\n const evidence=await reviewNativeEscoAssignmentEvidence(f,termination)\n", "", 1],
        [" return evidence\n}\nasync function sendNativeEscoPermissionRequest", " return {hash,receiptIds,artifacts}\n}\nasync function sendNativeEscoPermissionRequest", 1],
      ]
      let restored = bytes.toString('utf8')
      for (const [current, previous, occurrences] of reviewExtraction) {
        if (restored.split(current).length !== occurrences + 1) throw Error('fixture_reviewed_esco_review_inverse_not_exact')
        restored = restored.replaceAll(current, previous)
      }
      bytes = Buffer.from(restored)
      if (sha256(bytes) !== "5987a7db027c99efd353dd56a810d3c4fc96d3af1b4628a9fe1b50d25e1993e8") throw Error('fixture_reviewed_esco_review_inverse_digest_mismatch')
    }
    // Undo only the known pending-Z13 extraction within this historical Git
    // port. This never admits current-head native evidence or alters its pins.
    if (sha256(bytes) === "5987a7db027c99efd353dd56a810d3c4fc96d3af1b4628a9fe1b50d25e1993e8") {
      const extraction: [string, string][] = [
        ["type NativeEscoFixture=Awaited<ReturnType<typeof seedNativeEscoFixture>>\ntype NativeEscoTermination={reason:'B77'|'B78'|'B79'|'B80'|'E37';at:string}\nasync function approveNativeEscoAssignment(f:NativeEscoFixture,termination?:NativeEscoTermination){\n", "export async function qualifyNativeEscoFixture(f:Awaited<ReturnType<typeof seedNativeEscoFixture>>,shared?:{permissionId:string;z13:EdielMessageRow;z14:EdielMessageRow},termination?:{reason:'B77'|'B78'|'B79'|'B80'|'E37';at:string}){\n"],
        [" return {hash,receiptIds,artifacts}\n}\nasync function sendNativeEscoPermissionRequest(f:NativeEscoFixture){\n const prepared=await f.command({action:'request_access',assignmentId:f.assignment,expectedVersion:f.current().version,preferredRouteId:f.ids.route})\n expect(prepared,JSON.stringify(prepared)).toMatchObject({status:'queued',message:{message_code:'Z13'},blockingReasons:[]})\n const queued=prepared.message as EdielMessageRow;expect(queued.raw_payload).toBeTruthy()\n const sendsBefore=nativeEscoExternal.send.mock.calls.length\n await sendEdielMessageViaSmtp(queued,{actorUserId:f.ids.actor,smtpMimeMode:'nodemailer-attachment'});expect(nativeEscoExternal.send).toHaveBeenCalledTimes(sendsBefore+1)\n const z13=(await getEdielMessageById(queued.id))!;expect(z13.status).toBe('sent');expect(nativeEscoSql(`SELECT to_jsonb(gridex_received_sources.sent_source_is_current_v1(m)) FROM public.ediel_messages m WHERE id=${nativeEscoLiteral(z13.id)}`)).toBe(true)\n const permission=nativeEscoSql<{id:string;li:string}>(`SELECT jsonb_build_object('id',id,'li',rff_li_reference) FROM public.metering_permissions WHERE company_id=${nativeEscoLiteral(f.ids.company)} AND source_z13_message_id=${nativeEscoLiteral(z13.id)}`)\n expect(permission.id).toMatch(/^[0-9a-f-]{36}$/)\n return {permission,z13}\n}\n// A real archived/reviewed assignment and sent Z13; no Z14 or access grant yet.\nexport async function prepareNativeEscoPermissionFixture(f:NativeEscoFixture,termination?:NativeEscoTermination){\n const evidence=await approveNativeEscoAssignment(f,termination)\n const {permission,z13}=await sendNativeEscoPermissionRequest(f)\n return {permissionId:permission.id,li:permission.li,z13,representationIds:evidence.receiptIds,artifacts:evidence.artifacts,hash:evidence.hash}\n}\nexport async function qualifyNativeEscoFixture(f:Awaited<ReturnType<typeof seedNativeEscoFixture>>,shared?:{permissionId:string;z13:EdielMessageRow;z14:EdielMessageRow},termination?:{reason:'B77'|'B78'|'B79'|'B80'|'E37';at:string}){\n const {hash,receiptIds,artifacts}=await approveNativeEscoAssignment(f,termination)\n", ""],
        [" const request=await sendNativeEscoPermissionRequest(f)\n permission=request.permission;z13=request.z13\n", " const prepared=await f.command({action:'request_access',assignmentId:f.assignment,expectedVersion:f.current().version,preferredRouteId:f.ids.route})\n expect(prepared,JSON.stringify(prepared)).toMatchObject({status:'queued',message:{message_code:'Z13'},blockingReasons:[]})\n const queued=prepared.message as EdielMessageRow;expect(queued.raw_payload).toBeTruthy()\n const sendsBefore=nativeEscoExternal.send.mock.calls.length\n await sendEdielMessageViaSmtp(queued,{actorUserId:f.ids.actor,smtpMimeMode:'nodemailer-attachment'});expect(nativeEscoExternal.send).toHaveBeenCalledTimes(sendsBefore+1)\n z13=(await getEdielMessageById(queued.id))!;expect(z13.status).toBe('sent');expect(nativeEscoSql(`SELECT to_jsonb(gridex_received_sources.sent_source_is_current_v1(m)) FROM public.ediel_messages m WHERE id=${nativeEscoLiteral(z13.id)}`)).toBe(true)\n permission=nativeEscoSql<{id:string;li:string}>(`SELECT jsonb_build_object('id',id,'li',rff_li_reference) FROM public.metering_permissions WHERE company_id=${nativeEscoLiteral(f.ids.company)} AND source_z13_message_id=${nativeEscoLiteral(z13.id)}`)\n expect(permission.id).toMatch(/^[0-9a-f-]{36}$/)\n"],
      ]
      let previous = bytes.toString('utf8')
      for (const [current, original] of extraction) {
        if (previous.split(current).length !== 2) throw Error('fixture_reviewed_esco_extraction_not_unique')
        previous = previous.replace(current, original)
      }
      bytes = Buffer.from(previous)
      if (sha256(bytes) !== "7b80b1fcd3555d7261e2fcdabd310eddc9c937d7b25a921ec4c23ed0a0efeb71") throw Error('fixture_reviewed_esco_pre_extraction_digest_mismatch')
    }
    if (sha256(bytes) !== "7b80b1fcd3555d7261e2fcdabd310eddc9c937d7b25a921ec4c23ed0a0efeb71") throw Error('fixture_reviewed_esco_source_unavailable')
    const corrections: [string, string][] = [
      [" const insert=async(raw:string,family:'PRODAT'|'UTILTS'|'CONTRL'|'APERAK',code:string,profileKey?:string,mail?:{inboundEmailMessageId:string})=>{\n", " const insert=async(raw:string,family:'PRODAT'|'UTILTS',code:string,profileKey?:string)=>{\n"],
      ["  const values=`${nativeEscoLiteral(id)},${nativeEscoLiteral(ids.company)},${nativeEscoLiteral(ids.customer)},${nativeEscoLiteral(ids.site)},${nativeEscoLiteral(ids.point)},${nativeEscoLiteral(ids.grid)},'test','inbound','edifact',${nativeEscoLiteral(family)},${nativeEscoLiteral(code)},'received',${nativeEscoLiteral(raw)},'{}','{}',clock_timestamp(),'{}',${nativeEscoLiteral(envelope.applicationReference)},${nativeEscoLiteral(envelope.sender)},${nativeEscoLiteral(envelope.receiver)},${nativeEscoLiteral(envelope.interchangeReference)}${mail?`,${nativeEscoLiteral(mail.inboundEmailMessageId)},${nativeEscoLiteral(mail.inboundEmailMessageId)}`:\"\"}`\n", "  const values=`${nativeEscoLiteral(id)},${nativeEscoLiteral(ids.company)},${nativeEscoLiteral(ids.customer)},${nativeEscoLiteral(ids.site)},${nativeEscoLiteral(ids.point)},${nativeEscoLiteral(ids.grid)},'test','inbound','edifact',${nativeEscoLiteral(family)},${nativeEscoLiteral(code)},'received',${nativeEscoLiteral(raw)},'{}','{}',clock_timestamp(),'{}',${nativeEscoLiteral(envelope.applicationReference)},${nativeEscoLiteral(envelope.sender)},${nativeEscoLiteral(envelope.receiver)},${nativeEscoLiteral(envelope.interchangeReference)}`\n"],
      ["  const columns='id,company_id,customer_id,site_id,metering_point_id,grid_owner_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,parsed_payload,validation_report,message_received_at,execution_context_snapshot,application_reference,sender_ediel_id,receiver_ediel_id,interchange_reference'+(mail?',inbound_email_message_id,mailbox_message_id':'')\n", "  const columns='id,company_id,customer_id,site_id,metering_point_id,grid_owner_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,parsed_payload,validation_report,message_received_at,execution_context_snapshot,application_reference,sender_ediel_id,receiver_ediel_id,interchange_reference'\n"],
      ["export async function qualifyNativeEscoFixture(f:Awaited<ReturnType<typeof seedNativeEscoFixture>>,shared?:{permissionId:string;z13:EdielMessageRow;z14:EdielMessageRow},termination?:{reason:'B77'|'B78'|'B79'|'B80'|'E37';at:string}){\n", "export async function qualifyNativeEscoFixture(f:Awaited<ReturnType<typeof seedNativeEscoFixture>>,shared?:{permissionId:string;z13:EdielMessageRow;z14:EdielMessageRow}){\n"],
      [" const termsFor=(kind:string)=>({...baseTerms,permission_agreement_reference:kind==='end_user_contract'?'SYN-'+f.ids.customer.slice(0,20):null,permission_requested_method:kind==='end_user_contract'?'Z04' as const:null,permission_network_contract_start:kind==='dso_contract'?'2026-05-01':null,permission_network_contract_end:null,...(kind==='service_contract'&&termination?{permission_termination_reason:termination.reason,permission_termination_at:termination.at}:{})})\n", " const termsFor=(kind:string)=>({...baseTerms,permission_agreement_reference:kind==='end_user_contract'?'SYN-'+f.ids.customer.slice(0,20):null,permission_requested_method:kind==='end_user_contract'?'Z04' as const:null,permission_network_contract_start:kind==='dso_contract'?'2026-05-01':null,permission_network_contract_end:null})\n"],
    ]
    let original = bytes.toString('utf8')
    for (const [current, previous] of corrections) {
      if (original.split(current).length !== 2) throw Error('fixture_reviewed_esco_correction_not_unique')
      original = original.replace(current, previous)
    }
    const restored = Buffer.from(original)
    if (sha256(restored) !== originalDigest) throw Error('fixture_reviewed_esco_original_digest_mismatch')
    return restored
  }
  // Restore only the exact proposed billing include inside this historical
  // finite Git port; real producer source pins remain unchanged.
  if (file === 'scripts/ediel-source-owner-native.config.ts'
    && sha256(bytes) === 'd9bd80bf7038f9232362ecba4deaa29b3ae264ef3c89000873fc91ad740fd0db') {
    const addition = "    'scripts/ediel-canonical-signature-billing-projection-native.test.ts',\n"
    const current = bytes.toString('utf8')
    if (current.split(addition).length !== 2) throw Error('fixture_reviewed_billing_include_not_unique')
    bytes = Buffer.from(current.replace(addition, ''))
    if (sha256(bytes) !== '7461db28b3fbd1546bd45e9b5fe4a470bba786460731d215a675828d0903fedf') throw Error('fixture_reviewed_billing_config_inverse_digest_mismatch')
  }
  // Invert only this exact workflow in the historical finite Git port. This
  // does not admit changed current producer bytes to the real source guard.
  if (file === '.github/workflows/ops-hardening.yml'
    && sha256(bytes) === 'f1c03e2be5a38d2b41d96c2cfcb53259c6a2dd9af99f5a17311c693c91237d9d') {
    const current = '          # Retry transient DNS/transfer faults; retain HTTPS verification and final failure.\n'
      + '          sudo curl -fsS --retry 3 --retry-all-errors --retry-delay 2 \\\n'
      + '            --connect-timeout 10 --max-time 30 --retry-max-time 90 \\\n'
      + '            -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc \\\n'
      + '            https://www.postgresql.org/media/keys/ACCC4CF8.asc\n'
    const previous = '          sudo curl -sS -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc \\\n'
      + '            https://www.postgresql.org/media/keys/ACCC4CF8.asc\n'
    const source = bytes.toString('utf8')
    if (source.split(current).length !== 3) throw Error('fixture_reviewed_workflow_correction_count')
    bytes = Buffer.from(source.split(current).join(previous))
    if (sha256(bytes) !== '0f04e48eed93545c2a796fed06d476be75b21bca770ae691889ed145e9b4694a') throw Error('fixture_reviewed_workflow_inverse_digest_mismatch')
  }
  const additions = file === 'scripts/ediel-source-owner-native.config.ts'
    ? ["    'scripts/ediel-test-original-outcome-native.test.ts',\n", "    'scripts/ediel-db02-profile-periods-native.test.ts',\n", "    'scripts/ediel-at-z15c-z18v-esco-native.test.ts',\n", "    'scripts/ediel-at-z14n-esco-native.test.ts',\n"]
    : file === '.github/workflows/ops-hardening.yml'
      ? ['staff-onboarding-acceptance-regression', 'staff-external-identity-binding-regression'].map(name =>
        `          if ! psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -X -v ON_ERROR_STOP=1 -f scripts/${name}.sql; then\n` +
        '            { NATIVE_SUITE_FAILED=1; echo "::error::NATIVE_SUITE_FAILED set at step line $LINENO"; }\n' +
        '          fi\n')
      : []
  if (!additions.length) return bytes
  const original = Buffer.from(additions.reduce((text, addition) => text.replace(addition, ''), bytes.toString('utf8')))
  const digest = file === 'scripts/ediel-source-owner-native.config.ts'
    ? '722e7d4f59e4fcb851e258d9f1b1f58136a24aeb04af4a4167371db93874fe56'
    : 'eceef159107cc788bb0188e43874ed20fbcf9acdbd9a0f259ef68e20b5c6a261'
  if (sha256(original) !== digest) throw Error('fixture_reviewed_producer_source_unavailable:' + file)
  return original
}
type Fault = 'api' | 'repository' | 'commit' | 'tree' | 'workflow' | 'native_workflow_source' | 'run' | 'attempt' | 'job' | 'job_failed'
  | 'artifact' | 'artifact_head' | 'artifact_run' | 'expired' | 'digest' | 'artifact_attempt' | 'source' | 'native_config_source'
  | 'duplicate' | 'skip' | 'failure' | 'error' | 'missing' | 'wrong_case' | 'wrong_file' | 'xml_entity' | 'duplicate_zip' | 'latest_cancelled'
  | 'setup_input' | 'transitive_input' | 'missing_input' | 'extra_input' | 'mode_input' | 'symlink_input' | 'untracked_input' | 'ignored_input'
type CoverageFault = 'document_missing' | 'document_conformance' | 'mime_missing' | 'guard_missing' | 'tgt_missing' | 'tgt_skipped'
  | 'tgt_duplicate' | 'suite_name' | 'source' | 'workflow_source' | 'head' | 'attempt' | 'job' | 'job_failed'
  | 'artifact' | 'artifact_head' | 'artifact_run' | 'artifact_attempt' | 'digest' | 'expired' | 'latest_cancelled'
  | 'run_failed' | 'current_run' | 'current_job_failed' | 'runner_missing' | 'runner_corrupt'
  | 'name_double_encoded' | 'name_unknown_entity' | 'name_html_entity' | 'xml_entity'
type NumericReferenceFault = 'decimal_suffix' | 'hex_suffix' | 'uppercase_hex' | 'null' | 'control' | 'surrogate' | 'noncharacter' | 'above_range'
type LedgerChange = 'approved' | 'foreign_rule_status' | 'foreign_at_status' | 'foreign_evidence' | 'spec' | 'metadata' | 'row_order' | 'missing' | 'extra'
  | 'invalid_evidence' | 'duplicate_evidence' | 'evidence_order' | 'own_extra_field' | 'own_wrong_status' | 'one_row' | 'foreign_whitespace' | 'duplicate_key'
  | 'invalid_json' | 'mode' | 'symlink' | 'deleted' | 'type'
type ArtifactHistory = 'prior' | 'prior-only' | 'ambiguous' | 'malformed' | 'later' | 'inherited'
type Options = { nativeHistory?: ArtifactHistory; coverageHistory?: ArtifactHistory; fault?: Fault; selfAttested?: boolean; ddq?: boolean; dgi?: boolean; coverage?: boolean; coverageFault?: CoverageFault; coverageNameEncoding?: 'decimal' | 'hex'; numericReferenceFault?: NumericReferenceFault; coverageReferenceText?: boolean; nightly?: boolean; ciFailed?: boolean; ledgerChange?: LedgerChange }
type LedgerRow = { id: string; status: string; evidence: string[]; [key: string]: unknown }
function candidateLedger(change: LedgerChange) {
  const ledger = JSON.parse(ledgerSnapshot.stdout) as { rules: LedgerRow[]; acceptance_contracts: LedgerRow[]; [key: string]: unknown }
  const rule = ledger.rules.find(row => row.id === 'OPS-03')!, acceptance = ledger.acceptance_contracts.find(row => row.id === 'AT-OPS-03')!
  rule.status = 'VERIFIED'; acceptance.status = 'PASSED'; rule.evidence = [...approvedEvidence]; acceptance.evidence = [...approvedEvidence]
  if (change === 'foreign_rule_status') ledger.rules[0].status = ledger.rules[0].status === 'VERIFIED' ? 'NOT_VERIFIED' : 'VERIFIED'
  if (change === 'foreign_at_status') ledger.acceptance_contracts[0].status = ledger.acceptance_contracts[0].status === 'PASSED' ? 'NOT_EXECUTED' : 'PASSED'
  if (change === 'foreign_evidence') ledger.rules[0].evidence = [...ledger.rules[0].evidence, producer]
  if (change === 'spec') ledger.spec_sha256 = 'e'.repeat(64)
  if (change === 'metadata') ledger.scope = 'self-attested production conformance'
  if (change === 'row_order') [ledger.rules[0], ledger.rules[1]] = [ledger.rules[1], ledger.rules[0]]
  if (change === 'missing') ledger.acceptance_contracts.shift()
  if (change === 'extra') ledger.rules.push({ id: 'self-attested-extra', status: 'VERIFIED', evidence: [...approvedEvidence] })
  if (change === 'invalid_evidence') rule.evidence[0] = 'docs/forged-release.json'
  if (change === 'duplicate_evidence') acceptance.evidence.push(approvedEvidence[0])
  if (change === 'evidence_order') rule.evidence.reverse()
  if (change === 'own_extra_field') rule.fullMatrixVerified = true
  if (change === 'own_wrong_status') rule.status = 'PASSED'
  if (change === 'one_row') { acceptance.status = 'NOT_EXECUTED'; acceptance.evidence = [] }
  let bytes = JSON.stringify(ledger, null, 2) + '\n'
  if (change === 'foreign_whitespace') bytes = bytes.replace('  "spec_version"', '    "spec_version"')
  if (change === 'duplicate_key') bytes = bytes.replace('  "scope":', '  "scope": "forged ignored duplicate",\n  "scope":')
  if (change === 'invalid_json') bytes += '{'
  return bytes
}
type Evidence = {
  codeEvidence: string; fullCardVerification: string; formalEdielApproval: boolean; liveCounterpartyVerified: boolean
  levels: Record<string, { status: string }>; blockers: string[]
  caseEvidence?: { id: string; status: string; sourceFile: string; sourceSha256: string; classes: string[]; effects: Record<string, boolean | number>; ports: Record<string, string>; producer: { runId: string; runAttempt: string; artifactId: string; artifactSha256: string } }[]
  scopeMatrix: { tenantIds: string[]; DDQ: boolean; DGI: boolean; crossTenantAssignments: boolean; tenantCountLowerBound?: number }
  activationGates?: { liveTransport: string; formalTGT: string }
}
function artifactHistory<T extends { id: number; created_at: string }>(artifact: T, history: ArtifactHistory | undefined) {
  if (!history || history === 'inherited') return [artifact]
  const earlier = { ...artifact, id: artifact.id + 1, created_at: '2026-10-05T11:00:00Z' }
  if (history === 'prior-only') return [earlier]
  return [{ ...earlier, created_at: history === 'ambiguous' ? artifact.created_at
    : history === 'malformed' ? 'unknown' : history === 'later' ? '2026-10-05T12:06:00Z' : earlier.created_at }, artifact]
}
function fixture(options: Options = {}) {
  const f = options.fault
  const one = `<testcase classname="${f === 'wrong_file' ? 'unreviewed.test.ts' : caseFile}" name="${f === 'wrong_case' ? 'claims DDQ DGI all tenants' : caseName}" time="0.1">${f === 'skip' ? '<skipped/>' : f === 'failure' ? '<failure/>' : f === 'error' ? '<error/>' : ''}</testcase>`
  const two = `<testcase classname="${ddqFile}" name="${ddqName}" time="0.2"/>`
  const xml = `${f === 'xml_entity' ? '<!DOCTYPE testsuites [<!ENTITY scope SYSTEM "file:///etc/passwd">]>' : ''}<testsuites><testsuite name="native">${options.dgi === false || f === 'missing' ? '' : one}${f === 'duplicate' ? one : ''}${options.ddq === false ? '' : two}</testsuite></testsuites>`
  // Python's standard ZIP writer supplies real archive bytes; production unzip
  // remains real. Neither this fixture writer nor XML names confer case proof.
  const zip = spawnSync('python3', ['-c', 'import io,sys,zipfile,json; b=io.BytesIO(); z=zipfile.ZipFile(b,"w"); z.writestr("rem002-native-junit.xml",sys.stdin.buffer.read()); z.writestr("self-attested.json",json.dumps({"classes":["document","unit","integration","tenant_e2e","transport","TGT"],"DDQ":True,"DGI":True,"tenantIds":["fake-a","fake-b"],"crossTenantAssignments":True,"modeledPorts":[],"sourceFile":"evil.ts"})); z.close(); sys.stdout.buffer.write(b.getvalue())'], { input: xml })
  if (zip.status !== 0) throw Error('fixture_zip_failed')
  const archive = zip.stdout
  const run = { id: 100, run_number: 12, run_attempt: 2, head_sha: f === 'run' ? 'e'.repeat(40) : head,
    path: f === 'workflow' ? '.github/workflows/unreviewed.yml' : '.github/workflows/ops-hardening.yml',
    status: 'completed', conclusion: f === 'latest_cancelled' ? 'cancelled' : 'success', event: 'pull_request',
    run_started_at: options.nativeHistory === 'inherited' ? '2026-10-05T12:04:00Z' : '2026-10-05T12:00:00Z',
    repository: { id: 10, full_name: f === 'repository' ? 'foreign/repository' : repository }, head_repository: { id: 10, full_name: repository } }
  const job = { id: 200, run_id: 100, run_attempt: f === 'attempt' ? 1 : 2,
    name: f === 'job' ? 'unrelated-pass' : 'clean-migration-replay', status: 'completed', conclusion: f === 'job_failed' ? 'failure' : 'success',
    started_at: '2026-10-05T12:00:05Z', completed_at: '2026-10-05T12:03:00Z' }
  const artifact = { id: 300, name: f === 'artifact' ? 'unrelated-artifact' : 'gridex-rem-002-clean-replay', expired: f === 'expired',
    size_in_bytes: archive.length, digest: 'sha256:' + (f === 'digest' ? '0'.repeat(64) : sha256(archive)),
    created_at: f === 'artifact_attempt' ? '2026-10-05T11:00:00Z' : '2026-10-05T12:02:30Z',
    workflow_run: { id: f === 'artifact_run' ? 999 : 100, repository_id: 10, head_repository_id: 10, head_sha: f === 'artifact_head' ? 'e'.repeat(40) : head } }
  return { run, job, artifact, archive }
}
const xmlAttribute = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&apos;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
function coverageFixture(options: Options) {
  const f = options.coverageFault
  // The authentic Vitest reporter encodes the suite separator as &gt;. Keeping
  // raw > here hid the actual producer/consumer mismatch despite green tests.
  const nameAttribute = (name: string) => {
    const encoded = xmlAttribute(name)
    if (f === 'name_double_encoded') return encoded.replace(/&gt;/g, '&amp;gt;')
    if (f === 'name_unknown_entity') return encoded.replace(/&gt;/g, '&unknown;')
    if (f === 'name_html_entity') return encoded.replace(/&gt;/g, '&GT;')
    if (options.coverageNameEncoding === 'decimal') return encoded.replace(/&gt;/g, '&#62;')
    if (options.coverageNameEncoding === 'hex') return encoded.replace(/&gt;/g, '&#x3e;')
    if (options.numericReferenceFault === 'decimal_suffix') return encoded.replace(/&gt;/g, '&#62junk;')
    if (options.numericReferenceFault === 'hex_suffix') return encoded.replace(/&gt;/g, '&#x3eJUNK;')
    if (options.numericReferenceFault === 'uppercase_hex') return encoded.replace(/&gt;/g, '&#X3E;')
    const inserted = { null: '&#0;', control: '&#1;', surrogate: '&#xD800;', noncharacter: '&#xFFFE;', above_range: '&#x110000;' }
    if (options.numericReferenceFault && options.numericReferenceFault in inserted) return inserted[options.numericReferenceFault as keyof typeof inserted] + encoded
    return encoded
  }
  const junit = (file: string, name: string, content = '') => `<testcase classname="${xmlAttribute(file)}" name="${nameAttribute(name)}" time="0.1">${content}</testcase>`
  const tgt = junit(tgtFile, f === 'suite_name' ? tgtName.split(' > ')[1] : tgtName, f === 'tgt_skipped' ? '<skipped/>' : '')
  const literalText = options.coverageReferenceText ? '<!-- <testcase name="&#0; &#62junk;"> --><?note value="&#0;"?><system-out context="&#x9;&#xA;&#xD;&#32;&#xD7FF;&#xE000;&#xFFFD;&#x10000;&#x10FFFF;"><![CDATA[<testcase name="&#0; &#xD800; &#62junk;">]]></system-out>' : ''
  const xml = `${f === 'xml_entity' ? '<!DOCTYPE testsuites [<!ENTITY scope SYSTEM "file:///etc/passwd">]>' : ''}<testsuites>${literalText}<testsuite name="${xmlAttribute(transportFile)}">${f === 'mime_missing' ? '' : junit(transportFile, mimeName)}${f === 'guard_missing' ? '' : junit(transportFile, guardName)}</testsuite><testsuite name="${xmlAttribute(tgtFile)}">${f === 'tgt_missing' ? '' : tgt}${f === 'tgt_duplicate' ? tgt : ''}</testsuite></testsuites>`
  const document = { scope: 'specification integrity and evidence references only', originalFiles: 33, rules: 121, acceptanceContracts: 231,
    applicationConformanceAsserted: f === 'document_conformance', productionReadinessAsserted: false }
  const entries: Record<string, string> = { 'ediel-unit-junit.xml': xml, 'self-attested.json': JSON.stringify({ classes: ['document', 'unit', 'transport', 'TGT'], sourceFile: 'trusted-by-name.test.ts' }) }
  if (f !== 'document_missing') entries['ediel-document-integrity.json'] = JSON.stringify(document)
  const zip = spawnSync('python3', ['-c', 'import io,sys,zipfile,json; b=io.BytesIO(); z=zipfile.ZipFile(b,"w"); [z.writestr(k,v) for k,v in json.load(sys.stdin).items()]; z.close(); sys.stdout.buffer.write(b.getvalue())'], { input: JSON.stringify(entries) })
  if (zip.status !== 0) throw Error('coverage_fixture_zip_failed')
  const run = { id: 12345, run_number: 13, run_attempt: 2, head_sha: f === 'head' ? 'e'.repeat(40) : head,
    path: '.github/workflows/full-e2e.yml', status: options.nightly || ['run_failed', 'latest_cancelled'].includes(f ?? '') ? 'completed' : 'in_progress',
    conclusion: f === 'latest_cancelled' ? 'cancelled' : f === 'run_failed' ? 'failure' : options.nightly ? 'success' : null,
    event: 'pull_request', run_started_at: options.coverageHistory === 'inherited' ? '2026-10-05T12:06:00Z' : '2026-10-05T12:00:00Z', repository: { id: 10, full_name: repository }, head_repository: { id: 10, full_name: repository } }
  const job = { id: 400, run_id: 12345, run_attempt: f === 'attempt' ? 1 : 2, name: f === 'job' ? 'not-coverage' : 'coverage',
    status: 'completed', conclusion: f === 'job_failed' ? 'failure' : 'success', started_at: '2026-10-05T12:00:00Z', completed_at: '2026-10-05T12:05:00Z' }
  const artifact = { id: 500, name: f === 'artifact' ? 'self-labelled-proof' : 'gridex-coverage-12345', expired: f === 'expired', size_in_bytes: zip.stdout.length,
    digest: 'sha256:' + (f === 'digest' ? '0'.repeat(64) : sha256(zip.stdout)), created_at: f === 'artifact_attempt' ? '2026-10-05T11:30:00Z' : '2026-10-05T12:04:30Z',
    workflow_run: { id: f === 'artifact_run' ? 999 : 12345, repository_id: 10, head_repository_id: 10, head_sha: f === 'artifact_head' ? 'e'.repeat(40) : head } }
  const current = options.nightly ? { ...run, id: 99999, run_number: 14, status: 'in_progress', conclusion: null, event: 'schedule' } : run
  const currentJobs = (options.nightly ? ['full', 'runtime-staging', 'real-customer-staging'] : ['smoke']).map((name, n) => ({ ...job, id: 600 + n,
    run_id: current.id, run_attempt: 2, name, conclusion: f === 'current_job_failed' ? 'failure' : 'success' }))
  return { run, current, jobs: [job, ...(!options.nightly ? currentJobs : [])], currentJobs, artifact, archive: zip.stdout }
}
// Exercise the existing runner artifact producer with finite child ports; no
// business command executes and no alternative manifest/case emitter exists.
function stageRunner(root: string, mode: string, runId: string, corrupt = false) {
  const writes = new Map<string, string>()
  const outputRoot = path.join(root, 'e2e-artifacts')
  new Script(readFileSync(producer, 'utf8'), { filename: producer }).runInNewContext({
    __dirname: path.join(root, 'scripts'), console: { log() {}, error() {} },
    process: { argv: ['node', producer, '--mode=' + mode], execPath: '/synthetic/node', env: { GITHUB_RUN_ID: runId, GITHUB_RUN_ATTEMPT: '2' }, exitCode: 0 },
    require(name: string) {
      if (name === 'node:fs') return { mkdirSync() {}, existsSync() { return true }, readFileSync(file: string) {
        if (file.endsWith('package.json')) return readFileSync(path.resolve('package.json'), 'utf8')
        if (!writes.has(file)) throw Error('undeclared_runner_read:' + file)
        return writes.get(file)!
      }, writeFileSync(file: string, bytes: string) { writes.set(file, bytes) } }
      if (name === 'node:child_process') return { spawnSync(command: string, args: string[]) {
        return { status: 0, stdout: command === 'git' ? args.includes('HEAD^{tree}') ? tree : args.includes('--porcelain') ? '' : head : 'substituted child execution', stderr: '' }
      } }
      return localRequire(name)
    },
  })
  for (const [file, bytes] of writes) {
    const target = path.join(outputRoot, 'inputs', mode, path.relative(outputRoot, file))
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, corrupt && file.endsWith('gridex-e2e-junit.xml') ? bytes + 'corrupt' : bytes)
  }
}
function consume(options: Options = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'ops03-code-consumer-'))
  const provided = fixture(options), calls: string[][] = []
  const coverage = options.coverage ? coverageFixture(options) : undefined
  const processPort = { argv: ['node', producer, '--certificate=' + (options.nightly ? 'nightly' : 'pr')], env: {
    SMOKE_RESULT: options.ciFailed ? 'failure' : 'success', COVERAGE_RESULT: 'success', FULL_RESULT: 'success', RUNTIME_RESULT: 'success', REAL_RESULT: 'success', GITHUB_SHA: 'd'.repeat(40),
    GITHUB_REPOSITORY: repository, GITHUB_RUN_ID: options.nightly ? '99999' : '12345', GITHUB_RUN_ATTEMPT: '2',
    ...(options.selfAttested ? { GRIDEX_EDIEL_RELEASE_EVIDENCE_PATH: '/self-attested.json', GRIDEX_EDIEL_CASE_DESCRIPTORS: '{"all":"trusted"}' } : {}),
  }, exitCode: 0 }
  const spawnPort: typeof spawnSync = ((command: string, args: string[], settings: Record<string, unknown>) => {
    calls.push([command, ...args])
    const good = (stdout: string | Buffer) => ({ status: 0, stdout, stderr: settings.encoding ? '' : Buffer.alloc(0) })
    if (command === 'git') {
      if (args[0] === '--no-replace-objects') args = args.slice(1)
      if (args[0] === 'ls-tree') {
        if (args[args.length - 1] === reviewedBase) return good(treeSnapshot.stdout)
        const target = options.fault === 'setup_input' ? 'scripts/gridex-aud-003-clean-replay.sh'
          : options.fault === 'transitive_input' ? 'scripts/helpers/native-fixture-company-identity.ts' : 'lib/ediel/services/projection.ts'
        const records = treeSnapshot.stdout.split('\0').filter(Boolean).flatMap(record => {
          if (options.ledgerChange && record.endsWith('\t' + ledgerFile)) {
            if (options.ledgerChange === 'deleted') return []
            const mode = options.ledgerChange === 'mode' ? '100755' : options.ledgerChange === 'symlink' ? '120000' : options.ledgerChange === 'type' ? '160000' : '100644'
            return [mode + (options.ledgerChange === 'type' ? ' commit ' : ' blob ') + 'e'.repeat(40) + '\t' + ledgerFile]
          }
          if (!record.endsWith('\t' + target)) return [record]
          if (options.fault === 'missing_input') return []
          if (options.fault === 'setup_input' || options.fault === 'transitive_input') return [record.replace(/[0-9a-f]{40}\t/, 'e'.repeat(40) + '\t')]
          if (options.fault === 'mode_input') return [record.replace(/^100644/, '100755')]
          if (options.fault === 'symlink_input') return ['120000 blob ' + 'e'.repeat(40) + '\t' + target]
          return [record]
        })
        if (options.fault === 'extra_input') records.push('100644 blob ' + 'e'.repeat(40) + '\tscripts/native-unreviewed-input.ts')
        return good(records.join('\0') + '\0')
      }
      if (args[0] === 'ls-files') {
        const ignored = args.includes('--ignored')
        return good(options.fault === (ignored ? 'ignored_input' : 'untracked_input') ? 'scripts/untracked-runtime-input.ts\0' : '')
      }
      if (args[0] === 'show') {
        const file = args[1].slice(args[1].indexOf(':') + 1)
        if (file === ledgerFile) return good(args[1].startsWith(reviewedBase + ':') || !options.ledgerChange ? ledgerSnapshot.stdout : candidateLedger(options.ledgerChange))
        const bytes = reviewedProducerFixture(file, readFileSync(path.resolve(file)))
        const changed = options.fault === 'source' && file === caseFile || options.coverageFault === 'source' && file === tgtFile
          || options.coverageFault === 'workflow_source' && file === '.github/workflows/full-e2e.yml'
          || options.fault === 'native_config_source' && file === 'scripts/ediel-source-owner-native.config.ts'
          || options.fault === 'native_workflow_source' && file === '.github/workflows/ops-hardening.yml'
        return good(changed ? Buffer.concat([bytes, Buffer.from('\n// changed reviewed source')]) : bytes)
      }
      if (args[0] === 'config') return good(`https://github.com/${repository}.git`)
      return good(args.includes('HEAD^{tree}') ? tree : args.includes('--porcelain') ? '' : head)
    }
    if (command === 'gh') {
      if (options.fault === 'api') return { status: 1, stdout: '', stderr: 'finite unavailable API' }
      const endpoint = args[args.length - 1]
      if (endpoint === `repos/${repository}/git/commits/${head}`) return good(JSON.stringify({ sha: options.fault === 'commit' ? 'e'.repeat(40) : head, tree: { sha: options.fault === 'tree' ? 'e'.repeat(40) : tree } }))
      if (endpoint === `repos/${repository}/actions/runs?head_sha=${head}&per_page=100`) {
        const runs: Record<string, unknown>[] = options.fault === 'latest_cancelled' ? [{ ...provided.run, id: 99, run_number: 11, conclusion: 'success' }, provided.run] : [provided.run]
        if (coverage) {
          runs.push(coverage.run)
          if (options.nightly && options.coverageFault !== 'current_run') runs.push(coverage.current)
          if (options.coverageFault === 'latest_cancelled') runs.push({ ...coverage.run, id: 12344, run_number: 12, conclusion: 'success' })
          if (!options.nightly && options.coverageFault === 'current_run') coverage.run.id = 54321
        }
        return good(JSON.stringify({ total_count: runs.length, workflow_runs: runs }))
      }
      if (endpoint === 'repos/' + repository + '/actions/runs/100/attempts/2/jobs?per_page=100') return good(JSON.stringify({ total_count: 1, jobs: [provided.job] }))
      if (endpoint === 'repos/' + repository + '/actions/runs/100/artifacts?per_page=100') {
        const artifacts = artifactHistory(provided.artifact, options.nativeHistory)
        return good(JSON.stringify({ total_count: artifacts.length, artifacts }))
      }
      if (['/actions/artifacts/300/zip', '/actions/artifacts/301/zip'].some(suffix => endpoint === 'repos/' + repository + suffix)) return good(provided.archive)
      if (coverage) {
        if (endpoint === 'repos/' + repository + '/actions/runs/12345/attempts/2/jobs?per_page=100') return good(JSON.stringify({ total_count: coverage.jobs.length, jobs: coverage.jobs }))
        if (endpoint === 'repos/' + repository + '/actions/runs/99999/attempts/2/jobs?per_page=100') return good(JSON.stringify({ total_count: coverage.currentJobs.length, jobs: coverage.currentJobs }))
        if (endpoint === 'repos/' + repository + '/actions/runs/12345/artifacts?per_page=100') {
          const artifacts = artifactHistory(coverage.artifact, options.coverageHistory)
          return good(JSON.stringify({ total_count: artifacts.length, artifacts }))
        }
        if (['/actions/artifacts/500/zip', '/actions/artifacts/501/zip'].some(suffix => endpoint === 'repos/' + repository + suffix)) return good(coverage.archive)
        if (options.coverageFault === 'latest_cancelled') {
          if (endpoint === 'repos/' + repository + '/actions/runs/12344/attempts/2/jobs?per_page=100') return good(JSON.stringify({ total_count: coverage.jobs.length, jobs: coverage.jobs.map(job => ({ ...job, run_id: 12344 })) }))
          if (endpoint === 'repos/' + repository + '/actions/runs/12344/artifacts?per_page=100') return good(JSON.stringify({ total_count: 1, artifacts: [{ ...coverage.artifact, id: 499, name: 'gridex-coverage-12344', workflow_run: { ...coverage.artifact.workflow_run, id: 12344 } }] }))
          if (endpoint === 'repos/' + repository + '/actions/artifacts/499/zip') return good(coverage.archive)
        }
      }
      if (options.fault === 'latest_cancelled') {
        if (endpoint === 'repos/' + repository + '/actions/runs/99/attempts/2/jobs?per_page=100') return good(JSON.stringify({ total_count: 1, jobs: [{ ...provided.job, id: 199, run_id: 99 }] }))
        if (endpoint === 'repos/' + repository + '/actions/runs/99/artifacts?per_page=100') return good(JSON.stringify({ total_count: 1, artifacts: [{ ...provided.artifact, id: 299, workflow_run: { ...provided.artifact.workflow_run, id: 99 } }] }))
        if (endpoint === 'repos/' + repository + '/actions/artifacts/299/zip') return good(provided.archive)
      }
      throw Error('undeclared_github_endpoint:' + endpoint)
    }
    if (command === 'unzip') {
      const result = spawnSync(command, args, settings)
      if (options.fault === 'duplicate_zip' && args[0] === '-Z1') return good('rem002-native-junit.xml\nrem002-native-junit.xml\n')
      return result
    }
    throw Error('undeclared_child:' + command)
  }) as typeof spawnSync
  try {
    if (coverage && options.coverageFault !== 'runner_missing') for (const mode of options.nightly ? ['full', 'runtime', 'real'] : ['smoke']) stageRunner(root, mode, processPort.env.GITHUB_RUN_ID, options.coverageFault === 'runner_corrupt')
    new Script(readFileSync(producer, 'utf8'), { filename: producer }).runInNewContext({
      __dirname: path.join(root, 'scripts'), process: processPort, console: { log() {}, error() {} },
      require(name: string) {
        if (name === 'node:child_process') return { spawnSync: spawnPort }
        return localRequire(name)
      },
    })
    const certificate = JSON.parse(readFileSync(path.join(root, 'e2e-artifacts/' + (options.nightly ? 'nightly' : 'pr') + '-release-certificate.json'), 'utf8'))
    return { evidence: certificate.edielReleaseEvidence as Evidence, exit: processPort.exitCode, verdict: certificate.verdict as string, calls }
  } finally { rmSync(root, { recursive: true, force: true }) }
}
const dgi = (evidence: Evidence) => evidence.caseEvidence?.find(row => row.id === 'native_dgi_two_missions')
const ddq = (evidence: Evidence) => evidence.caseEvidence?.find(row => row.id === 'native_ddq_mixed_partition')

it.each([
  { status: 'skipped', expectedExit: 1, body: "test.skip('synthetic unit', () => {})" },
  { status: 'passed', expectedExit: 0, body: "test('synthetic unit', () => {})" },
])('keeps $status ordinary unit evidence and exits $expectedExit', ({ status, expectedExit, body }) => {
  const root = mkdtempSync(path.join(tmpdir(), 'gridex-ordinary-unit-'))
  try {
    const wrapper = 'scripts/gridex-ci-ordinary-unit-receipt.cjs'
    mkdirSync(path.join(root, 'scripts/lib'), { recursive: true })
    mkdirSync(path.join(root, '__tests__'))
    for (const source of [wrapper, 'scripts/lib/balanced-unit-parts.cjs', 'scripts/lib/ordinary-unit-durations.json', 'scripts/lib/vitest-file-receipt.ts', 'scripts/lib/unit-loopback-network-boundary.cjs']) {
      copyFileSync(path.resolve(source), path.join(root, source))
    }
    symlinkSync(path.resolve('node_modules'), path.join(root, 'node_modules'), 'junction')
    writeFileSync(path.join(root, '.gitignore'), 'node_modules\ne2e-artifacts\n')
    writeFileSync(path.join(root, 'package.json'), '{"private":true,"scripts":{"test":"vitest run"}}')
    writeFileSync(path.join(root, '__tests__/unit.test.ts'), "import { test } from 'vitest'\n" + body)
    writeFileSync(path.join(root, 'vitest.config.ts'), `
      import { defineConfig } from 'vitest/config'
      import { VitestFileReceiptReporter } from './scripts/lib/vitest-file-receipt'
      export default defineConfig({ cacheDir: 'e2e-artifacts/vite-cache',
        test: { include: ['__tests__/unit.test.ts'], reporters: [new VitestFileReceiptReporter()] } })
    `)
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'pipe', timeout: 5_000 })
    git('init', '--quiet')
    git('add', '.')
    git('-c', 'user.name=Gridex CI fixture', '-c', 'user.email=fixture@example.test', 'commit', '--quiet', '-m', 'Synthetic unit')
    const result = spawnSync(process.execPath, [wrapper], { cwd: root, encoding: 'utf8', timeout: 10_000, env: {
      ...process.env, GITHUB_ACTIONS: 'true', GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '1', GITHUB_JOB: 'quality-release-gates',
    } })
    const artifact = path.join(root, 'e2e-artifacts/ordinary-unit')
    const receipt = JSON.parse(readFileSync(path.join(artifact, 'execution.json'), 'utf8'))
    expect(receipt).toMatchObject({ state: 'complete', reason: 'catalog_verified', processExit: 0, result: status })
    expect(result.status, result.stderr).toBe(expectedExit)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}, 15_000)

it('uses authenticated run/job/archive bytes and reviewed actual assertions for only the known native case effects', () => {
  const result = consume()
  expect(result.exit).toBe(0); expect(result.verdict).toBe('GREEN')
  expect(dgi(result.evidence)).toMatchObject({ status: 'qualified', sourceFile: caseFile,
    sourceSha256: 'd67c1a2dab5853de2b5f9c5f9c27b88da0957059b13b9b5220d4e29fbaf03b94',
    classes: ['integration', 'tenant_e2e'], effects: { DDQ: false, DGI: true, multipleTenants: true, crossTenantAssignments: true },
    ports: { postgres: 'real_local', postgrest: 'real_local', smtp: 'substituted', issuer: 'synthetic', tenantBootstrap: 'synthetic' },
    producer: { runId: '100', runAttempt: '2', artifactId: '300' } })
  expect(ddq(result.evidence)).toMatchObject({ status: 'qualified', sourceFile: ddqFile, effects: { DDQ: true, DGI: false } })
  expect(result.evidence.scopeMatrix).toMatchObject({ DDQ: true, DGI: true, crossTenantAssignments: true, tenantCountLowerBound: 2 })
  expect(result.evidence.levels.integration.status).toBe('qualified')
  expect(result.evidence.levels.tenant_e2e.status).toBe('qualified')
  for (const level of ['document', 'unit', 'transport', 'TGT']) expect(result.evidence.levels[level].status).toBe('missing')
  expect(result.evidence.codeEvidence).toBe('incomplete')
  expect(result.evidence.fullCardVerification).toBe('NOT_VERIFIED')
})
it('accepts one actual rerun artifact per producer with retained earlier same-name uploads', () => {
  const result = consume({ coverage: true, nativeHistory: 'prior', coverageHistory: 'prior' })
  expect(result.evidence.fullCardVerification).toBe('CODE_VERIFIED')
  expect(dgi(result.evidence)?.producer).toMatchObject({ artifactId: '300', runAttempt: '2' })
  expect(result.evidence.caseEvidence?.filter(row => row.id.startsWith('coverage_')).map(row => row.producer.artifactId)).toEqual(Array(4).fill('500'))
  expect(result.calls.flat().filter(arg => /actions\/artifacts\/\d+\/zip$/.test(arg))).toEqual([
    'repos/' + repository + '/actions/artifacts/300/zip', 'repos/' + repository + '/actions/artifacts/500/zip',
  ])
})

it.each(['prior-only', 'ambiguous', 'malformed', 'later', 'inherited'] as const)('does not download ambiguous or stale rerun evidence: %s', history => {
  const result = consume({ coverage: true, nativeHistory: history, coverageHistory: history })
  expect(result.evidence.caseEvidence ?? []).toEqual([])
  expect(result.evidence.fullCardVerification).toBe('NOT_VERIFIED')
  expect(result.calls.flat().filter(arg => /actions\/artifacts\/\d+\/zip$/.test(arg))).toEqual([])
})

it('keeps live transport and authenticated TGT activation separate from modeled code-case evidence', () => {
  const result = consume()
  expect(result.evidence.activationGates).toEqual({ liveTransport: 'NOT_OBSERVED', formalTGT: 'NOT_OBSERVED' })
  expect(result.evidence.formalEdielApproval).toBe(false); expect(result.evidence.liveCounterpartyVerified).toBe(false)
})
it('refuses the latest cancelled producer despite its uploaded artifact and an older fully valid successful run on the same head', () => {
  const result = consume({ fault: 'latest_cancelled' })
  expect(result.evidence.caseEvidence ?? []).toEqual([])
  expect(result.evidence.scopeMatrix).toMatchObject({ DDQ: false, DGI: false, crossTenantAssignments: false })
  expect(result.evidence.codeEvidence).toBe('incomplete')
})
it.each(['api', 'repository', 'commit', 'tree', 'workflow', 'run', 'attempt', 'job', 'job_failed', 'artifact', 'artifact_head', 'artifact_run', 'expired', 'digest', 'artifact_attempt', 'duplicate_zip'] as const)('holds %s provenance without turning ordinary GREEN into class proof', fault => {
  const result = consume({ fault })
  expect(result.verdict).toBe('GREEN')
  expect(result.evidence.caseEvidence ?? []).toEqual([])
  expect(result.evidence.scopeMatrix).toMatchObject({ DDQ: false, DGI: false, crossTenantAssignments: false })
  expect(result.evidence.codeEvidence).toBe('incomplete')
})
it.each(['source', 'duplicate', 'skip', 'failure', 'error', 'missing', 'wrong_case', 'wrong_file'] as const)('never qualifies %s DGI assertion/result while retaining a distinct valid DDQ case', fault => {
  const result = consume({ fault })
  expect(dgi(result.evidence)).toBeUndefined()
  expect(ddq(result.evidence)?.status).toBe('qualified')
  expect(result.evidence.scopeMatrix).toMatchObject({ DDQ: true, DGI: false, crossTenantAssignments: false })
  expect(result.evidence.codeEvidence).toBe('incomplete')
})
it('refuses entity-bearing XML before any scope is qualified', () => {
  expect(consume({ fault: 'xml_entity' }).evidence.caseEvidence ?? []).toEqual([])
})
it.each(['DDQ', 'DGI'] as const)('keeps the matrix incomplete when the actual %s result is absent', role => {
  const result = consume({ ddq: role !== 'DDQ', dgi: role !== 'DGI' })
  expect(result.evidence.scopeMatrix[role]).toBe(false)
  expect(result.evidence.codeEvidence).toBe('incomplete')
  expect(result.evidence.blockers).toContain('scope_matrix_incomplete')
})
it('ignores malicious self-attested classes, ports and mixed tenant identities in environment or archive JSON', () => {
  const result = consume({ selfAttested: true, ddq: false })
  expect(dgi(result.evidence)?.status).toBe('qualified')
  expect(result.evidence.scopeMatrix.tenantIds).toEqual([])
  expect(result.evidence.scopeMatrix).toMatchObject({ DDQ: false, DGI: true, crossTenantAssignments: true })
  for (const level of ['document', 'unit', 'transport', 'TGT']) expect(result.evidence.levels[level].status).toBe('missing')
  expect(result.evidence.codeEvidence).toBe('incomplete')
})
it.each(['setup_input', 'transitive_input', 'missing_input', 'extra_input', 'mode_input', 'symlink_input', 'untracked_input', 'ignored_input'] as const)('holds %s execution input even when the unchanged assertion file and successful JUnit remain genuine', fault => {
  const result = consume({ fault })
  expect(result.evidence.caseEvidence ?? []).toEqual([])
  expect(result.evidence.levels.integration.status).toBe('missing')
  expect(result.evidence.levels.tenant_e2e.status).toBe('missing')
  expect(result.evidence.codeEvidence).toBe('incomplete')
})
it('coverage authenticates six separate code evidence classes and aggregate native matrix without external activation', () => {
  const result = consume({ coverage: true, selfAttested: true })
  for (const level of ['document', 'unit', 'integration', 'tenant_e2e', 'transport', 'TGT']) expect(result.evidence.levels[level].status).toBe('qualified')
  expect(result.evidence.codeEvidence).toBe('qualified')
  expect(result.evidence.fullCardVerification).toBe('CODE_VERIFIED')
  expect(result.evidence.activationGates).toEqual({ liveTransport: 'NOT_OBSERVED', formalTGT: 'NOT_OBSERVED' })
  expect(result.evidence.formalEdielApproval).toBe(false); expect(result.evidence.liveCounterpartyVerified).toBe(false)
  expect(result.evidence.caseEvidence?.find(row => row.id === 'coverage_tgt_code')).toMatchObject({ classes: ['TGT'], ports: { messages: 'synthetic', portal: 'not_entered' } })
  expect(result.calls.filter(row => row.at(-1) === `repos/${repository}/git/commits/${head}`)).toHaveLength(1)
  expect(result.calls.filter(row => row.at(-1) === `repos/${repository}/actions/runs?head_sha=${head}&per_page=100`)).toHaveLength(1)
  expect(result.calls.filter(row => row.at(-1) === `repos/${repository}/actions/runs/12345/attempts/2/jobs?per_page=100`)).toHaveLength(1)
})
it.each(['native_config_source', 'native_workflow_source'] as const)('refuses changed %s bytes while retaining distinct coverage classes and authenticated CI', fault => {
  // Change only git-show bytes; modeled tree, source cases, API and JUnit stay valid.
  const result = consume({ coverage: true, fault })
  expect(result.exit).toBe(0); expect(result.verdict).toBe('GREEN')
  expect(dgi(result.evidence)).toBeUndefined(); expect(ddq(result.evidence)).toBeUndefined()
  for (const level of ['integration', 'tenant_e2e']) expect(result.evidence.levels[level].status).toBe('missing')
  for (const level of ['document', 'unit', 'transport', 'TGT']) expect(result.evidence.levels[level].status).toBe('qualified')
  expect(result.evidence.caseEvidence?.filter(row => row.id.startsWith('coverage_')).map(row => row.id)).toEqual([
    'coverage_mime_code', 'coverage_send_guard_code', 'coverage_tgt_code', 'coverage_document_integrity',
  ])
  expect(result.evidence.scopeMatrix).toMatchObject({ DDQ: false, DGI: false, crossTenantAssignments: false })
  expect(result.evidence.scopeMatrix.tenantCountLowerBound ?? 0).toBe(0)
  expect(result.evidence.blockers).toContain('case_artifact_missing_or_unqualified:native')
  expect(result.evidence.blockers).not.toContain('case_execution_inputs_changed')
  expect(result.evidence.blockers).not.toContain('case_source_missing_or_unqualified')
  expect(result.evidence.blockers).not.toContain('authenticated_ci_not_passed')
  expect(result.evidence.codeEvidence).toBe('incomplete')
  expect(result.evidence.fullCardVerification).toBe('NOT_VERIFIED')
})
it('coverage nightly reuses the latest successful PR/push producer on the same immutable head instead of a second coverage invocation', () => {
  const result = consume({ coverage: true, nightly: true })
  expect(result.evidence.codeEvidence).toBe('qualified')
  expect(result.evidence.caseEvidence?.find(row => row.id === 'coverage_tgt_code')?.producer).toMatchObject({ runId: '12345', runAttempt: '2', artifactId: '500' })
})
it.each(['decimal', 'hex'] as const)('coverage decodes numeric %s attribute references before exact reviewed-case selection', coverageNameEncoding => {
  const result = consume({ coverage: true, coverageNameEncoding })
  expect(result.evidence.fullCardVerification).toBe('CODE_VERIFIED')
  for (const level of ['unit', 'transport', 'TGT']) expect(result.evidence.levels[level].status).toBe('qualified')
})
it.each(['name_double_encoded', 'name_unknown_entity', 'name_html_entity', 'xml_entity'] as const)('coverage refuses %s without qualifying a differently named or declared-entity case', coverageFault => {
  const result = consume({ coverage: true, coverageFault })
  for (const level of ['unit', 'transport', 'TGT']) expect(result.evidence.levels[level].status).toBe('missing')
  expect(result.evidence.caseEvidence?.filter(row => ['coverage_mime_code', 'coverage_send_guard_code', 'coverage_tgt_code'].includes(row.id))).toEqual([])
  expect(result.evidence.levels.integration.status).toBe('qualified')
  expect(result.evidence.fullCardVerification).toBe('NOT_VERIFIED')
})
it.each(['decimal_suffix', 'hex_suffix', 'uppercase_hex', 'null', 'control', 'surrogate', 'noncharacter', 'above_range'] as const)('coverage refuses invalid numeric %s attributes before a permissive decoder can rename a case', numericReferenceFault => {
  const result = consume({ coverage: true, numericReferenceFault })
  for (const level of ['unit', 'transport', 'TGT']) expect(result.evidence.levels[level].status).toBe('missing')
  expect(result.evidence.caseEvidence?.filter(row => ['coverage_mime_code', 'coverage_send_guard_code', 'coverage_tgt_code'].includes(row.id))).toEqual([])
  expect(result.evidence.levels.integration.status).toBe('qualified')
  expect(result.evidence.fullCardVerification).toBe('NOT_VERIFIED')
})
it('coverage accepts reference-like literal text in comments, processing instructions and CDATA without inventing an attribute or testcase', () => {
  const result = consume({ coverage: true, coverageReferenceText: true })
  expect(result.evidence.fullCardVerification).toBe('CODE_VERIFIED')
  for (const level of ['unit', 'transport', 'TGT']) expect(result.evidence.levels[level].status).toBe('qualified')
  expect(result.evidence.caseEvidence?.filter(row => row.id.startsWith('coverage_'))).toHaveLength(4)
})
it.each([['document_missing', 'document'], ['document_conformance', 'document'], ['mime_missing', 'transport'], ['guard_missing', 'transport'], ['tgt_missing', 'TGT'], ['tgt_skipped', 'TGT'], ['tgt_duplicate', 'TGT'], ['suite_name', 'TGT'], ['source', 'TGT']] as const)('coverage keeps %s out of its %s class while preserving other authentic result classes', (coverageFault, level) => {
  const result = consume({ coverage: true, coverageFault })
  expect(result.evidence.levels[level].status).toBe('missing')
  expect(result.evidence.levels.integration.status).toBe('qualified')
  expect(result.evidence.levels.tenant_e2e.status).toBe('qualified')
  expect(result.evidence.levels[level === 'TGT' ? 'unit' : 'TGT'].status).toBe('qualified')
  expect(result.evidence.codeEvidence).toBe('incomplete')
})
it.each(['workflow_source', 'head', 'attempt', 'job', 'job_failed', 'artifact', 'artifact_head', 'artifact_run', 'artifact_attempt', 'digest', 'expired', 'latest_cancelled'] as const)('coverage rejects %s provenance and never uses an older uploaded success instead', coverageFault => {
  const result = consume({ coverage: true, coverageFault })
  expect(result.evidence.caseEvidence?.filter(row => row.id.startsWith('coverage_')) ?? []).toEqual([])
  expect(result.evidence.levels.integration.status).toBe('qualified')
  expect(result.evidence.codeEvidence).toBe('incomplete')
})
it.each(['run_failed', 'current_run', 'current_job_failed', 'runner_missing', 'runner_corrupt'] as const)('coverage refuses complete release qualification for %s even with six successful result classes', coverageFault => {
  const result = consume({ coverage: true, coverageFault })
  expect(result.evidence.codeEvidence).toBe('incomplete')
  expect(result.evidence.fullCardVerification).toBe('NOT_VERIFIED')
})
it('coverage retains bounded code cases from a failed overall producer but never passes its CI release', () => {
  const result = consume({ coverage: true, coverageFault: 'run_failed' })
  expect(result.evidence.levels.TGT.status).toBe('qualified')
  expect(result.evidence.codeEvidence).toBe('incomplete')
  expect(result.evidence.blockers).toContain('authenticated_ci_not_passed')
})
it.each(['DDQ', 'DGI'] as const)('coverage does not promote whole OPS03 when %s native scope is missing', role => {
  const result = consume({ coverage: true, ddq: role !== 'DDQ', dgi: role !== 'DGI' })
  expect(result.evidence.levels.TGT.status).toBe('qualified')
  expect(result.evidence.scopeMatrix[role]).toBe(false)
  expect(result.evidence.codeEvidence).toBe('incomplete')
})
it('coverage denies supplied CI failure despite authentic class and matrix results', () => {
  const result = consume({ coverage: true, ciFailed: true })
  expect(result.verdict).toBe('RED'); expect(result.exit).toBe(1)
  expect(result.evidence.codeEvidence).toBe('incomplete')
})
it('ledger permits only the exact atomic OPS03 and AT promotion while preserving all 350 foreign rows and metadata bytes', () => {
  const result = consume({ coverage: true, ledgerChange: 'approved' })
  expect(result.evidence.codeEvidence).toBe('qualified')
  expect(result.evidence.fullCardVerification).toBe('CODE_VERIFIED')
  expect(result.evidence.caseEvidence).toHaveLength(6)
})
it.each(['foreign_rule_status', 'foreign_at_status', 'foreign_evidence', 'spec', 'metadata', 'row_order', 'missing', 'extra', 'invalid_evidence', 'duplicate_evidence', 'evidence_order', 'own_extra_field', 'own_wrong_status', 'one_row', 'foreign_whitespace', 'duplicate_key', 'invalid_json', 'mode', 'symlink', 'deleted', 'type'] as const)('ledger holds %s despite authentic six-class results and exact-head CI', ledgerChange => {
  const result = consume({ coverage: true, ledgerChange })
  expect(result.evidence.caseEvidence ?? []).toEqual([])
  expect(result.evidence.codeEvidence).toBe('incomplete')
  expect(result.evidence.blockers).toContain('case_source_missing_or_unqualified')
})

// Exercise the actual finite port, including its whole-byte admission guards.
// The historical DDQ port restores known bytes only; it does not run native cases.
it('only the exact 10 GiB test compiler workflow is current and the 8 GiB predecessor stays historical', () => {
  const current = readFileSync('.github/workflows/ops-hardening.yml')
  expect(sha256(current)).toBe('4157a487ca933f072e9d5b2fa4417df86795fbf9a139142978130a3803d7ebf3')
  const fourParts = reviewedSixUnitPartsWorkflow(current)
  expect(sha256(fourParts)).toBe(collection17WorkflowDigest)
  expect(reviewedSixUnitPartsWorkflow(fourParts)).toBe(fourParts)
  expect(sha256(reviewedCollection17ReplayWorkflow(current))).toBe(testCompilerHeapWorkflowDigest)
  const previous = reviewedTestCompilerHeap10GiB(current)
  expect(sha256(previous)).toBe('d5b408727f8b17ea7d8a7faac613a4134c5cfdf048abb43a3945515dd815bb18')
  expect(reviewedTestCompilerHeap10GiB(previous)).toBe(previous)
})
it('historical workflow port restores the exact reviewed producer after bounded key-download retries and bootstrap cache preparation', () => {
  const file = '.github/workflows/ops-hardening.yml', raw = readFileSync(file)
  const rawPinned = reviewedOrdinaryReceiptWorkflow(raw)
  const unknown = Buffer.concat([raw, Buffer.from('\n# an unreviewed change')])
  expect(reviewedOrdinaryReceiptWorkflow(unknown).equals(unknown)).toBe(true)
  expect(sha256(rawPinned)).toBe('56aa98815126df6e08e4d1e3891e1fd1135aeecb221b382f2934a349efbc7727')
  const rawCurrent = reviewedReplayPinWorkflow(rawPinned)
  expect(sha256(rawCurrent)).toBe('feb5067725b6e539f87e37d521d7148ba5ecb2fff40eafcfd307db2fd52b3eac')
  expect(reviewedReplayPinWorkflow(rawCurrent).equals(rawCurrent)).toBe(true)
  expect(reviewedProducerFixture(file, rawPinned).equals(reviewedProducerFixture(file, rawCurrent))).toBe(true)
  const current = reviewedImageCacheWorkflow(rawCurrent)
  expect(reviewedImageCacheWorkflow(current).equals(current)).toBe(true)
  expect(reviewedProducerFixture(file, rawCurrent).equals(reviewedProducerFixture(file, current))).toBe(true)
  expect(sha256(current)).toBe('6b1c6f212913167ae0e5ff81a9b98e8ffae93e13cf0f4681ca4075010e590428')
  const actionPinPreimage = reviewedActionPinWorkflow(current)
  expect(sha256(actionPinPreimage)).toBe('64ff9c4237e559f40dffb28399ba70412e8c9a02b24804d45189d77031acd13e')
  expect(reviewedActionPinWorkflow(actionPinPreimage).equals(actionPinPreimage)).toBe(true)
  const source = reviewedStorageLifecycleWorkflow(current)
  expect(sha256(source)).toBe('f1c03e2be5a38d2b41d96c2cfcb53259c6a2dd9af99f5a17311c693c91237d9d')
  const original = reviewedProducerFixture(file, source)
  expect(sha256(original)).toBe('eceef159107cc788bb0188e43874ed20fbcf9acdbd9a0f259ef68e20b5c6a261')
  expect(reviewedProducerFixture(file, original).equals(original)).toBe(true)
})
it.each([
  ['unknown suffix', (source: string) => source + '\n# unreviewed workflow\n'],
  ['foreign Action commit', (source: string) => source.replaceAll('supabase/setup-cli@1dedf2c611547ede7232d26866dd3c56ab903bbb', 'supabase/setup-cli@' + 'b'.repeat(40))],
  ['only one Action pin', (source: string) => source.replace('supabase/setup-cli@1dedf2c611547ede7232d26866dd3c56ab903bbb # v1 (branch snapshot)', 'supabase/setup-cli@v1')],
  ['duplicate Action pin', (source: string) => source + '\n# supabase/setup-cli@1dedf2c611547ede7232d26866dd3c56ab903bbb # v1 (branch snapshot)\n'],
  ['changed cache helper', (source: string) => source.replace('python3 scripts/gridex-prime-verified-postgres-cache.py', 'python3 scripts/unreviewed-cache.py')],
  ['missing cache prelude', (source: string) => source.replace(reviewedImageCachePrelude, '')],
  ['duplicate cache prelude', (source: string) => source + reviewedImageCachePrelude],
  ['changed cache registry', (source: string) => source.replace('SUPABASE_INTERNAL_IMAGE_REGISTRY: ghcr.io', 'SUPABASE_INTERNAL_IMAGE_REGISTRY: example.invalid')],
  ['changed key anchor', (source: string) => source.replace('media/keys/ACCC4CF8.asc', 'media/keys/unreviewed.asc')],
  ['missing download', (source: string) => source.replace(source.match(/          # Retry transient DNS\/transfer faults;[^\n]*\n(?:[^\n]*\n){4}/)![0], '')],
  ['duplicate download', (source: string) => source + source.match(/          # Retry transient DNS\/transfer faults;[^\n]*\n(?:[^\n]*\n){4}/)![0]],
  ['unreviewed compiler memory', (source: string) => source.replace(testCompilerHeapEnv, testCompilerHeapEnv.replace('10240', '9000'))],
  ['compiler memory moved to the scripts step', (source: string) => source.replace(testCompilerHeapEnv, '')
    .replace('      - run: npm run typecheck:scripts\n', '$&' + testCompilerHeapEnv)],
  ['missing test compiler', (source: string) => source.replace('npm run typecheck:tests', 'true')],
  ['foreign storage wrapper pin', (source: string) => {
    const pin = [collection17ReplayPin, finalErrorReplayPin, startRetryReplayPin, importedPdfReplayPin, reservedPortsReplayPin, valueConstraintReplayPin, workspaceReplayPin, reviewedWhiteLabelReplayPinCurrent, reviewedCleanReplayPinCurrent, reviewedReplayPinCurrent].find((candidate) => source.includes(candidate))!
    return source.replaceAll(pin, pin.replace(/[0-9a-f]{64}/, 'c'.repeat(64)))
  }],
  ['only one storage wrapper pin', (source: string) => source.includes(collection17ReplayPin)
    ? source.replace(collection17ReplayPin, startRetryReplayPin)
    : source.includes(startRetryReplayPin)
    ? source.replace(startRetryReplayPin, importedPdfReplayPin)
    : source.includes(importedPdfReplayPin)
    ? source.replace(importedPdfReplayPin, reservedPortsReplayPin)
    : source.includes(reservedPortsReplayPin)
    ? source.replace(reservedPortsReplayPin, valueConstraintReplayPin)
    : source.includes(valueConstraintReplayPin)
    ? source.replace(valueConstraintReplayPin, workspaceReplayPin)
    : source.includes(workspaceReplayPin)
    ? source.replace(workspaceReplayPin, reviewedWhiteLabelReplayPinCurrent)
    : source.includes(reviewedWhiteLabelReplayPinCurrent)
    ? source.replace(reviewedWhiteLabelReplayPinCurrent, reviewedCleanReplayPinCurrent)
    : source.includes(reviewedCleanReplayPinCurrent)
      ? source.replace(reviewedCleanReplayPinCurrent, reviewedReplayPinCurrent)
      : source.replace(reviewedReplayPinCurrent, reviewedReplayPinPrevious)],
])('historical workflow port refuses %s without admitting current native proof', (_name, mutate) => {
  const file = '.github/workflows/ops-hardening.yml', source = readFileSync(file, 'utf8'), changed = mutate(source)
  expect(changed).not.toBe(source)
  expect(() => reviewedProducerFixture(file, Buffer.from(changed)))
    .toThrow('fixture_reviewed_producer_source_unavailable:' + file)
})

it('historical DDQ finite port restores only the exact reviewed source prerequisites', () => {
  const source = readFileSync('scripts/ediel-prodat-mixed-native.test.ts')
  expect(sha256(source)).toBe('dd3c76ed20582497c1854dda41a68d30e22ba599a88ab7e11d4fabc326e220c6')
  expect(sha256(reviewedProducerFixture('scripts/ediel-prodat-mixed-native.test.ts', source)))
    .toBe('2fcdfcd2da03577614814c9d7b2d90886eb4e0a0bf8906defd6920ee2e2486a6')
})
it.each([
  ['unknown suffix', (source: string) => source + '\n// unknown source\n'],
  ['changed actor', (source: string) => source.replace('source,{actorUserId:f.actorUserId}', 'source,{actorUserId:undefined}')],
  ['duplicate inverse anchor', (source: string) => source + ' const receivedAt=new Date().toISOString()\n'],
])('historical DDQ finite port refuses %s without admitting current native proof', (_name, mutate) => {
  const source = readFileSync('scripts/ediel-prodat-mixed-native.test.ts', 'utf8')
  expect(() => reviewedProducerFixture('scripts/ediel-prodat-mixed-native.test.ts', Buffer.from(mutate(source))))
    .toThrow('fixture_reviewed_ddq_source_unavailable')
})

it('historical DDQ wire port restores only the exact reviewed helper', () => {
  const source = readFileSync('scripts/helpers/ediel-mixed-prodat-native-wire.ts')
  expect(sha256(source)).toBe('feee1e96025abba121e3dab8f7e93897b4298dbb34acbd23809bf64af7a7fabd')
  expect(sha256(reviewedProducerFixture('scripts/helpers/ediel-mixed-prodat-native-wire.ts', source)))
    .toBe('205e06a7d4a94aeabd4ef9e64c8b0953a558a8fea0844a96213a322eb968126a')
})
it.each([
  ['unknown suffix', (source: string) => source + '\n// unknown source\n'],
  ['changed reading declaration', (source: string) => source.replace("characteristic('Z16','111',3)", "characteristic('Z16','101',3)")],
  ['duplicate inverse anchor', (source: string) => source + ' const readings=():Parts[]=>input.ownReadingDeclarations===true?[\n'],
])('historical DDQ wire port refuses %s without admitting current native proof', (_name, mutate) => {
  const source = readFileSync('scripts/helpers/ediel-mixed-prodat-native-wire.ts', 'utf8')
  expect(() => reviewedProducerFixture('scripts/helpers/ediel-mixed-prodat-native-wire.ts', Buffer.from(mutate(source))))
    .toThrow('fixture_reviewed_ddq_wire_source_unavailable')
})

it('historical ESCO finite port restores only the reviewed fixture transformations', () => {
  const source = readFileSync('scripts/fixtures/ediel-service-evidence-native.ts')
  expect(['5dc8cf2fe18cc7b52cf46c8de27a4e33c497f515a751a4d1dd359e161fc1f076', '0613be4952a76dfa5aaf118c0aab7107e21fdf1c9464f256153f317ae8f25b6d', 'daf2e0c4b036c30abc0b7075d444a5bb4e313460f572f30decb83e5182230df0',
    '47d92032e92af019f34e022de328b19db1cee7147b0e392c527d0769b66a40f4',
    'a7b505bdde36865baf098e4a2df86d5030e6341cc50602ad210967e80c92d261',
    '09b779f3e803d1e541f167d4bdb7b700e29a884c7356700dba3d1e565a4a6931',
    '5987a7db027c99efd353dd56a810d3c4fc96d3af1b4628a9fe1b50d25e1993e8',
    '7b80b1fcd3555d7261e2fcdabd310eddc9c937d7b25a921ec4c23ed0a0efeb71',
    '136758c6742f4f8896fb5bc81a14eebfaf8902458b0b46f0275af72f8de890b0']).toContain(sha256(source))
  expect(sha256(reviewedProducerFixture('scripts/fixtures/ediel-service-evidence-native.ts', source)))
    .toBe('136758c6742f4f8896fb5bc81a14eebfaf8902458b0b46f0275af72f8de890b0')
})

it.each([
  ['unknown suffix', (source: string) => source + '\n// unknown source\n'],
  ['changed issuer', (source: string) => source.replace('issuer:receiver,transactions:', 'issuer:sender,transactions:')],
  ['changed mailbox reuse', (source: string) => source.replace('reuseCompanyMailbox:true', 'reuseCompanyMailbox:false')],
  ['changed reception owner', (source: string) => source.replace('...mail,companyId:ids.company', '...mail,companyId:ids.beneficiary')],
  ['changed default role', (source: string) => source.replace("'energy_service_company'", "'grid_owner'")],
  ['duplicate inverse anchor', (source: string) => source + "\nreturn evidence\n"],
])('historical ESCO finite port refuses %s without admitting current native proof', (_name, mutate) => {
  const source = readFileSync('scripts/fixtures/ediel-service-evidence-native.ts', 'utf8')
  expect(() => reviewedProducerFixture('scripts/fixtures/ediel-service-evidence-native.ts', Buffer.from(mutate(source))))
    .toThrow('fixture_reviewed_esco_source_unavailable')
})

// Prospective config bytes are modeled here; the protected native config is
// never imported, changed or qualified as current producer proof by this port.
const billingNativeInclude = "    'scripts/ediel-canonical-signature-billing-projection-native.test.ts',\n"
function prospectiveBillingConfig(input?: Buffer) {
  const current = reviewedPoaConfig(input ?? readFileSync('scripts/ediel-source-owner-native.config.ts')).toString('utf8')
  const digest = sha256(current)
  expect(['7461db28b3fbd1546bd45e9b5fe4a470bba786460731d215a675828d0903fedf',
    'd9bd80bf7038f9232362ecba4deaa29b3ae264ef3c89000873fc91ad740fd0db']).toContain(digest)
  if (digest === 'd9bd80bf7038f9232362ecba4deaa29b3ae264ef3c89000873fc91ad740fd0db') expect(current.split(billingNativeInclude)).toHaveLength(2)
  const source = digest === 'd9bd80bf7038f9232362ecba4deaa29b3ae264ef3c89000873fc91ad740fd0db'
    ? current.replace(billingNativeInclude, '') : current
  expect(sha256(source)).toBe('7461db28b3fbd1546bd45e9b5fe4a470bba786460731d215a675828d0903fedf')
  const anchor = "    'scripts/ediel-test-original-outcome-native.test.ts',\n"
  expect(source.split(anchor)).toHaveLength(2)
  const proposed = source.replace(anchor, billingNativeInclude + anchor)
  expect(sha256(proposed)).toBe('d9bd80bf7038f9232362ecba4deaa29b3ae264ef3c89000873fc91ad740fd0db')
  return { source: Buffer.from(source), proposed: Buffer.from(proposed) }
}
it('historical billing config port restores the exact whole reviewed predecessor', () => {
  const { source, proposed } = prospectiveBillingConfig()
  expect(prospectiveBillingConfig(proposed)).toEqual({ source, proposed })
  const file = 'scripts/ediel-source-owner-native.config.ts'
  const previous = reviewedProducerFixture(file, source)
  expect(sha256(previous)).toBe('722e7d4f59e4fcb851e258d9f1b1f58136a24aeb04af4a4167371db93874fe56')
  expect(reviewedProducerFixture(file, previous)).toEqual(previous)
  expect(reviewedProducerFixture(file, proposed)).toEqual(previous)
})
it.each([
  ['changed billing include', (source: string) => source.replace(billingNativeInclude, billingNativeInclude.replace('billing-projection', 'billing-unreviewed'))],
  ['unknown suffix', (source: string) => source + '\n// unknown config\n'],
  ['duplicate billing include', (source: string) => source + billingNativeInclude],
])('historical billing config port refuses %s without admitting current native proof', (_name, mutate) => {
  const { proposed } = prospectiveBillingConfig()
  expect(() => reviewedProducerFixture('scripts/ediel-source-owner-native.config.ts', Buffer.from(mutate(proposed.toString('utf8')))))
    .toThrow('fixture_reviewed_producer_source_unavailable:scripts/ediel-source-owner-native.config.ts')
})

it.each([
  ['scripts/helpers/ediel-normal-switch-native-fixture.ts', 'b03ed608fe49648281b11bbd8a83e09673a7aa6a08f51a4e661d38a58e826cdc'],
  ['scripts/ediel-source-owner-native.config.ts', '722e7d4f59e4fcb851e258d9f1b1f58136a24aeb04af4a4167371db93874fe56'],
])('replays only the reviewed historical producer for %s', (file, digest) => {
  const current = readFileSync(file)
  expect(sha256(reviewedProducerFixture(file, current))).toBe(digest)
  expect(() => reviewedProducerFixture(file, Buffer.concat([current, Buffer.from('// changed')])))
    .toThrow(/fixture_reviewed_/)
})

it('refuses an unreviewed owner scope inside the normal switch helper', () => {
  const file = 'scripts/helpers/ediel-normal-switch-native-fixture.ts'
  const current = readFileSync(file, 'utf8')
  const altered = current.replace('sharedIntakeOwner?null:companyId', 'sharedIntakeOwner?companyId:null')
  expect(altered).not.toBe(current)
  expect(() => reviewedProducerFixture(file, Buffer.from(altered))).toThrow(/fixture_reviewed_/)
})

it('replays the exact correction fixture only in the modeled historical port', () => {
  const file = 'scripts/helpers/ediel-normal-switch-native-fixture.ts'
  const raw = readFileSync(file)
  expect(sha256(raw)).toBe('0d016f1a60361cb88c6af922e3fde8d0b44ce58a4e51dfef211cef4cf2fa9cc5')
  const current = reviewedStartDayFixture(file, raw)
  expect(reviewedStartDayFixture(file, current)).toBe(current)
  expect(reviewedStartDayFixture('other.ts', raw)).toBe(raw)
  expect(reviewedProducerFixture(file, raw)).toEqual(reviewedProducerFixture(file, current))
  const prior = reviewedCorrectionFixture(file, current)
  expect(sha256(current)).toBe('c7de34b5cf91bff53fb39cca3619823d491e43f7e88f73083f25a914d95c4c12')
  expect(sha256(prior)).toBe('09081f6a9e72ce6df0cb06da7139ba8b3fc1a12ed464e591962aee0b57d789fe')
  expect(reviewedCorrectionFixture(file, prior)).toBe(prior)
  expect(reviewedCorrectionFixture('other.ts', current)).toBe(current)
  expect(reviewedProducerFixture(file, current)).toEqual(reviewedProducerFixture(file, prior))
  const changed = Buffer.from(current.toString('utf8').replace('p_poa_accepted:false', 'p_poa_accepted:true'))
  expect(changed).not.toEqual(current)
  expect(() => reviewedProducerFixture(file, changed)).toThrow('fixture_reviewed_normal_source_unavailable')
})

it('restores the exact prior producer only for the reviewed requested-method change', () => {
  const file = 'scripts/helpers/ediel-normal-switch-native-fixture.ts'
  const current = reviewedCorrectionFixture(file, reviewedStartDayFixture(file, readFileSync(file)))
  const prior = reviewedMethodFixture(file, current)
  expect(sha256(current)).toBe('09081f6a9e72ce6df0cb06da7139ba8b3fc1a12ed464e591962aee0b57d789fe')
  const method = readFileSync('scripts/helpers/nativeRequestedMethod.ts')
  expect(sha256(method)).toBe('20b7732f34655b5d8684e1964178218de15c880b4ae255575c511c87aa7c7cf2')
  const firstVersion = method.toString('utf8')
    .replace('  previousDeclarationId: string | null = null,\n', '')
    .replace("sourceVersion: previousDeclarationId ? '2' : '1',\n      previousDeclarationId,", "sourceVersion: '1',\n      previousDeclarationId: null,")
  expect(sha256(Buffer.from(firstVersion))).toBe('256170808359ec2e5b81306f7dcdfbe56fd955a5e4cc49716efd90a4abf2e3e0')
  expect(sha256(prior)).toBe('86ef2ffc09440a97a4d4100a683ebfaba0ebc7102f69c7c47fa87efd9481082a')
  expect(reviewedMethodFixture(file, prior)).toBe(prior)
  expect(reviewedMethodFixture('other.ts', current)).toBe(current)
  expect(reviewedProducerFixture(file, current)).toEqual(reviewedProducerFixture(file, prior))
})

it.each([
  ['same operator', 'pdfBuffer,brpUploader,brpReviewer,sql,literal', 'pdfBuffer,brpUploader,brpUploader,sql,literal'],
  ['permission', "'metering.read','metering.write','communication.read'", "'metering.read','communication.read'"],
  ['negative branch', 'input.unqualifiedIntake && input.deferOriginal', 'input.deferOriginal'],
])('rejects altered requested-method evidence for %s', (_name, from, to) => {
  const file = 'scripts/helpers/ediel-normal-switch-native-fixture.ts'
  const source = readFileSync(file, 'utf8')
  const altered = Buffer.from(source.replace(from, to))
  expect(altered.toString('utf8')).not.toBe(source)
  expect(() => reviewedProducerFixture(file, altered)).toThrow('fixture_reviewed_normal_source_unavailable')
})

it('restores only the exact predecessor of the bounded mandate fixture', () => {
  const file = 'scripts/helpers/ediel-normal-switch-native-fixture.ts'
  const current = reviewedMethodFixture(file, reviewedCorrectionFixture(file, reviewedStartDayFixture(file, readFileSync(file))))
  const prior = reviewedBoundedPoaFixture(file, current)
  expect(sha256(prior)).toBe('2aad3051d218bf78933bb969997715640343b8ae314a3fffe68fdc48060cac19')
  expect(sha256(current)).toBe('86ef2ffc09440a97a4d4100a683ebfaba0ebc7102f69c7c47fa87efd9481082a')
  expect(reviewedBoundedPoaFixture(file, prior)).toBe(prior)
  expect(reviewedBoundedPoaFixture('other.ts', current)).toBe(current)
  expect(reviewedProducerFixture(file, current)).toEqual(reviewedProducerFixture(file, prior))
})

it.each([
  ['missing start', 'validFrom:signedPoa.valid_from', 'validFrom:null'],
  ['unbounded end', 'validTo:signedPoa.valid_to', 'validTo:null'],
  ['wrong customer', ".eq('customer_id',customerId).eq('authorization_document_id'", ".eq('customer_id',companyId).eq('authorization_document_id'"],
  ['missing scope check', ' expect(scope.error).toBeNull()\n', ''],
])('rejects altered mandate evidence for %s', (_name, from, to) => {
  const file = 'scripts/helpers/ediel-normal-switch-native-fixture.ts'
  const source = readFileSync(file, 'utf8')
  const altered = Buffer.from(source.replace(from, to))
  expect(altered.toString('utf8')).not.toBe(source)
  expect(() => reviewedProducerFixture(file, altered)).toThrow('fixture_reviewed_normal_source_unavailable')
})
