// ediel-defect: A-NAMNRYMD-TRIGGER, A-KVITTENSUPPSLAG-INDEX
// Rättningsplan steg 1, "Klart när: EXPLAIN visar indexuppslag för triggern".
// The proof itself is scripts/ediel-wire-namespace-index-lookup-native.test.ts
// (EXPLAIN and function statistics against a disposable local Supabase). This
// guard keeps it running in CI: .github/workflows/native-proofs.yml runs every
// file selected by scripts/native-proofs.config.ts in a shard unless
// .github/native-proofs-ci.json moves it out, and its receipt job fails on a
// suite that is missing or failed.
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const proof = 'scripts/ediel-wire-namespace-index-lookup-native.test.ts'

describe('wire-namespace index-lookup proof runs in the native-proofs workflow', () => {
  it('is a shard suite: selected by the config glob and not classified as isolated or not applicable', () => {
    expect(existsSync(proof)).toBe(true)
    const config = readFileSync('scripts/native-proofs.config.ts', 'utf8')
    expect(config).toContain("include: ['scripts/**/*native*.test.ts']")
    expect(proof).toMatch(/^scripts\/.*native.*\.test\.ts$/)
    const classification = JSON.parse(readFileSync('.github/native-proofs-ci.json', 'utf8')) as {
      isolated: Array<{ file: string }>
      not_applicable: Record<string, string>
    }
    expect(classification.isolated.map((entry) => entry.file)).not.toContain(proof)
    expect(Object.keys(classification.not_applicable)).not.toContain(proof)
  })

  it('the workflow runs the shards on changes to the proof, lib and migrations, and its receipt lists a suite that did not run as missing', () => {
    const workflow = readFileSync('.github/workflows/native-proofs.yml', 'utf8')
    for (const path of ["- 'scripts/**/*native*.test.ts'", "- 'lib/**'", "- 'supabase/migrations/**'"]) expect(workflow).toContain(path)
    expect(workflow).toContain('bash scripts/native-proofs-ci-run.sh native-proofs-working scripts/native-proofs.config.ts --shard="$SHARD/8" $EXCLUDE')
    expect(workflow).toContain('python3 scripts/native-proofs-ci-receipt.py merge native-proofs-artifacts "$PROOF_SHA" native-proofs-receipt.json')
    const receipt = readFileSync('scripts/native-proofs-ci-receipt.py', 'utf8')
    expect(receipt).toContain("expected = sorted(glob.glob('scripts/**/*native*.test.ts', recursive=True))")
    expect(receipt).toContain("'status': 'missing'")
  })

  it('still proves both halves: one index lookup per key in the trigger, and EXPLAIN on the reference indexes', () => {
    const source = readFileSync(proof, 'utf8')
    expect(source).toContain('a reservation does one index lookup per key instead of tokenizing every legacy row')
    expect(source).toContain('EXPLAIN uses the new indexes for the business-reference, cross-tenant message and outbound-request lookups')
    expect(source).not.toMatch(/\b(?:describe|it)\.(?:skip|todo|skipIf|runIf)\b/)
  })
})
