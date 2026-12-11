// Since steg 6 the guide registry binds APERAK through the rule registry and ack.ts takes
// the wire profile from selectRulebookVersion, so the former source-string checks for
// 16-B, 26-A/E2SE6A, 25-A-3/E5SE5A and the two APERAK wire profiles are asserted as
// behaviour in __tests__/ediel-aperak-source-family-binding.test.ts (run in the same step).
const fs = require('node:fs')
const assert = require('node:assert/strict')
const kernel = fs.readFileSync('lib/ediel/core/kernel.ts', 'utf8')
const selector = fs.readFileSync('lib/ediel/rulebook/versionSelector.ts', 'utf8')
const validator = fs.readFileSync('lib/ediel/rulebook/validator.ts', 'utf8')

assert(selector.includes('ediel_aperak_source_family_required'), 'generic APERAK version selection must fail closed without source family')
assert(selector.includes("sourceFamily === 'PRODAT'"), 'APERAK selector must distinguish PRODAT source')
assert(selector.includes("sourceFamily === 'UTILTS' || sourceFamily === 'UTILTS_ERR'"), 'APERAK selector must distinguish UTILTS source')
assert(validator.includes('canonical_aperak_source_profile_required'), 'APERAK validation must require source-bound profile evidence')
assert(!validator.includes("...(input.family === 'APERAK' && sourceFamily === 'PRODAT' ? ['E2SE6A'] : [])") || validator.includes('sourceMessageFamily'), 'APERAK validation must not silently fall back to generic family identity')
const blockingIndex = kernel.indexOf("const blocking = validation.issues.filter")
const evidenceIndex = kernel.indexOf("outbound_ediel_canonical_policy_evidence_missing")
assert(blockingIndex >= 0 && evidenceIndex > blockingIndex, 'real canonical policy blockers must be reported before evidence fallback')
console.log('gridex-aperak-canonical-evidence-regression: PASS')
