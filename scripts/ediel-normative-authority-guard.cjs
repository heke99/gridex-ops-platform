#!/usr/bin/env node
'use strict'

const fs = require('node:fs')
const path = require('node:path')

const DEAD_PROFILE_FILES = [
  'lib/ediel/core/messageBuilder/profiles/prodat26A.ts',
  'lib/ediel/core/messageBuilder/profiles/utiltsE5SE5A.ts',
  'lib/ediel/core/messageBuilder/profiles/utiltsErrE5SE5A.ts',
  'lib/ediel/core/messageBuilder/profiles/aperakProfiles.ts',
  'lib/ediel/core/messageBuilder/profiles/contrlEdiel2.ts',
]

// Files that are allowed to OWN hand-maintained normative Ediel matrices.
// Projections may consume these registries, but must not recreate their rows.
const MATRIX_AUTHORITY_ALLOWLIST = new Set([
  'lib/ediel/ack/canonicalAckEngine.ts',
  'lib/ediel/prodat/prodat26AFieldMatrix.ts',
  'lib/ediel/rulebook/codeRules.ts',
  'lib/ediel/rulebook/deadlinePolicy.ts',
  'lib/ediel/rulebook/fieldMatrix.ts',
  'lib/ediel/rulebook/guideRegistry.ts',
  'lib/ediel/rulebook/prodatApplicationReference.ts',
  'lib/ediel/rulebook/prodatRulebook.ts',
  'lib/ediel/rulebook/prodatSubtypeRegistry.ts',
  'lib/ediel/rulebook/utilts25A4.ts',
  'lib/ediel/rulebook/utiltsApplicationReference.ts',
  'lib/ediel/rulebook/utiltsFieldMatrix.ts',
  'lib/ediel/rulebook/utiltsMarketSemantics.ts',
  'lib/ediel/rulebook/utiltsRulebook.ts',
])

// Exact protocol identifiers may appear in canonical authorities and in the
// small set of codecs/parsers that must recognize or serialize those tokens.
// Adding a new file here is an architecture decision and should be reviewed.
const NORMATIVE_LITERAL_ALLOWLIST = new Set([
  ...MATRIX_AUTHORITY_ALLOWLIST,
  'lib/ediel/ack/inboundAckOutcome.ts',
  'lib/ediel/ack.ts',
  'lib/ediel/core/ackPreflight.ts',
  'lib/ediel/core/messageBuilder/payloadPreflight.ts',
  'lib/ediel/core/messageBuilder/segmentSchema.ts',
  'lib/ediel/specRegistry.ts',
  'lib/ediel/transport/index.part-2.ts',
  'lib/ediel/utilts.ts',
  'lib/ediel/utiltsEngine.part-1.ts',
  'lib/ediel/verification/rulePackVerification.ts',
])

// Effective dates / guide identifiers have exactly these source-controlled
// owners. A projection must read them from a profile/guide, never repeat them.
const VALIDITY_AUTHORITY_ALLOWLIST = new Set([
  'lib/ediel/rulebook/deadlinePolicy.ts',
  'lib/ediel/rulebook/guideRegistry.ts',
  'lib/ediel/rulebook/prodatRulebook.ts',
  'lib/ediel/rulebook/prodatSubtypeRegistry.ts',
  'lib/ediel/rulebook/utilts25A4.ts',
  'lib/ediel/rulebook/utilts25A5.ts',
  'lib/ediel/rulebook/utiltsRulebook.ts',
])

// These modules expose narrowed TypeScript shapes or compatibility views whose
// values are populated from canonical profiles. They may repeat a literal in a
// TYPE position but are forbidden from becoming independent matrix owners.
const VALIDITY_PROJECTION_ALLOWLIST = new Set([
  'lib/ediel/rulebook/prodatRuntimeProfileRegistry.ts',
])

// Normative sub-engines may only be composed inside the canonical engine
// implementation. Operational code (core, flows, state machines, app/UI etc.)
// must consume resolveCanonicalEdielPolicy or an explicitly canonical facade.
const NORMATIVE_AUTHORITY_IMPORTS = [
  '@/lib/ediel/ack/canonicalAckEngine',
  '@/lib/ediel/prodat/prodat26AFieldMatrix',
  '@/lib/ediel/prodat/prodatDependentConditionEngine',
  '@/lib/ediel/rulebook/businessSemantics',
  '@/lib/ediel/rulebook/deadlinePolicy',
  '@/lib/ediel/rulebook/guideRegistry',
  '@/lib/ediel/rulebook/prodatApplicationReference',
  '@/lib/ediel/rulebook/prodatRulebook',
  '@/lib/ediel/rulebook/prodatSubtypeRegistry',
  '@/lib/ediel/rulebook/utilts25A4',
  '@/lib/ediel/rulebook/utilts25A5',
  '@/lib/ediel/rulebook/utiltsApplicationReference',
  '@/lib/ediel/rulebook/utiltsFieldMatrix',
  '@/lib/ediel/rulebook/utiltsMarketEngine',
  '@/lib/ediel/rulebook/utiltsMarketSemantics',
  '@/lib/ediel/rulebook/utiltsRulebook',
]

const CANONICAL_ENGINE_IMPLEMENTATION_PREFIXES = [
  'lib/ediel/ack/',
  'lib/ediel/prodat/',
  'lib/ediel/utilts/',
  'lib/ediel/rulebook/',
  'lib/ediel/profiles/',
]

// Reviewed projection/codec adapters are allowed to consume a sub-engine but
// cannot own matrices because the matrix/literal checks below still apply.
const CANONICAL_IMPORT_PROJECTION_ALLOWLIST = new Set([
  'lib/ediel/classify.ts',
  'lib/ediel/routeMatrix.ts',
  'lib/ediel/specRegistry.ts',
  'lib/ediel/utiltsEngine.ts',
  'lib/ediel/utiltsEngine.part-1.ts',
  'lib/ediel/utiltsEngine.part-2.ts',
  'lib/routes/routeReadiness.ts',
])

const FORBIDDEN_NORMATIVE_DB_READS = [
  {
    table: 'ediel_business_deadline_rules',
    pattern: /\.from\(\s*['"]ediel_business_deadline_rules['"]\s*\)/,
    reason: 'business deadlines are source-controlled canonical policy; DB rows are evidence only',
  },
  {
    table: 'market_process_policies',
    pattern: /\.from\(\s*['"]market_process_policies['"]\s*\)/,
    reason: 'supplier-switch timing is source-controlled canonical policy; DB rows are evidence only',
  },
]

// Test-centre modules under lib/ediel/testing are fixtures, not production rule
// authority. Runtime code (lib, app, components) may import them only through
// these reviewed entry points, each limited to the listed modules. A new
// production import of a testing module fails; adding an entry is an
// architecture decision that must be reviewed.
const TESTING_ROOT = 'lib/ediel/testing'
const TESTING_IMPORT_ENTRYPOINTS = new Map(Object.entries({
  'app/admin/ediel/actions.part-1.ts': ['tgtAutoMatcher', 'tgtTestData', 'tgtTestDataFileImport', 'tgtTestDataStore'],
  'app/admin/ediel/actions.part-2.ts': ['agtEngine', 'agtRunMetadata', 'agtRuntime', 'negativeFixtureAuthority', 'positiveFixtureAuthority', 'tgtAutopilot', 'tgtCanonicalDraftRoute', 'tgtCustomerLifeEventSource', 'tgtDateEventContext', 'tgtDateEventSource', 'tgtEdifact', 'tgtEdifact.part-4', 'tgtRegisterFacts', 'tgtRegistry', 'tgtReportingPermissionContext', 'tgtReportingPermissionDraft', 'tgtTestData', 'tgtTestDataStore'],
  'app/admin/ediel/actions.part-3.ts': ['ackDecisionEngine', 'aperakErrorRuleRegistry', 'prodatPermissionEngine'],
  'app/admin/ediel/actions.part-4.ts': ['selftest'],
  'app/admin/ediel/agt/[testCaseCode]/page.tsx': ['agtRegistry', 'agtRuntime', 'environmentGate'],
  'app/admin/ediel/agt/actions.ts': ['agtEngine', 'agtRegistry', 'agtRuntime'],
  'app/admin/ediel/agt/page.tsx': ['agtRegistry', 'agtRuntime', 'environmentGate'],
  'app/admin/ediel/certificates/actions.ts': ['retestInvalidation'],
  'app/admin/ediel/page.tsx': ['agtRuntime'],
  'app/admin/ediel/reporting-permission-action.ts': ['tgtReportingPermissionContext', 'tgtReportingPermissionForm'],
  'app/admin/ediel/routes/actions.ts': ['retestInvalidation'],
  'app/admin/ediel/system-tests/EdielReportingPermissionForm.tsx': ['tgtRegistry', 'tgtReportingPermissionAssertions', 'tgtReportingPermissionContext', 'tgtReportingPermissionNotes'],
  'app/admin/ediel/system-tests/actions.part-2.ts': ['aperakErrorRuleRegistry', 'prodatPermissionEngine', 'tgtAutoMatcher', 'tgtRegistry'],
  'app/admin/ediel/system-tests/actions.part-3.ts': ['tgtAutopilot', 'tgtRegistry'],
  'app/admin/ediel/system-tests/actions.part-4.ts': ['tgtAutopilot', 'tgtReportingPermissionContext'],
  'app/admin/ediel/system-tests/cases/[id]/page.tsx': ['tgtRegistry'],
  'app/admin/ediel/system-tests/page.tsx': ['tgtRegistry'],
  'app/admin/ediel/test-center/actions.ts': ['testCenterRawEdifactImport', 'testCenterRuntimeChain', 'testCenterSafety', 'testCenterScenarios', 'testRunTransportMetadata'],
  'app/admin/ediel/test-center/invoice-test/actions.ts': ['invoiceTestCenterArchive', 'invoiceTestCenterCreation', 'invoiceTestCenterQuarantine', 'invoiceTestCenterWorkspace', 'testCenterRawEdifactImport', 'testCenterRuntimeChain', 'testCenterScenarios'],
  'app/admin/ediel/test-center/invoice-test/page.tsx': ['invoiceTestCenterWorkspace', 'invoiceTestEdifactMaterialization'],
  'app/admin/ediel/test-center/metering-to-invoice/page.tsx': ['testCenterRuntimeReadModel'],
  'app/admin/ediel/test-center/metering-to-invoice/trace/[edielMessageId]/page.tsx': ['testCenterTraceReadModel'],
  'components/admin/ediel/EdielAgtWorkbenchPanel.tsx': ['agtRegistry'],
  'components/admin/ediel/EdielProductionProdatPanel.tsx': ['tgtRegistry'],
  'components/admin/ediel/EdielTgtWorkbenchPanel.tsx': ['tgtEdifact', 'tgtRegistry', 'tgtTestData', 'tgtTestDataStore'],
  'lib/billing/invoiceTestCenterDispatch.ts': ['invoiceTestCenterWorkspace'],
  'lib/ediel/actorTestingEngine.ts': ['agtEngine', 'agtRegistry'],
  'lib/ediel/core/kernel.ts': ['negativeFixtureAuthority', 'positiveFixtureAuthority'],
  'lib/ediel/operations/engineStatus.ts': ['testCaseRegistry'],
  'lib/ediel/orchestrator.ts': ['negativeFixtureAuthority', 'tgtReportingPermissionContext'],
  'lib/ediel/portalTestCustomer.ts': ['tgtTestData'],
  'lib/ediel/production/dateEventContext.ts': ['tgtDateEventContext'],
  'lib/ediel/recovery/reportingContext.ts': ['tgtReportingPermissionContext'],
  'lib/ediel/rulebook/sendGuards.ts': ['negativeFixtureAuthority'],
  'lib/ediel/rulebook/utiltsAckPolicy.ts': ['utiltsAckOverrides'],
  'lib/ediel/transport/index.part-2.ts': ['negativeFixtureAuthority', 'tgtReportingPermissionContext'],
}))

// Certified test-centre ACK fixtures change acknowledgement plans. They are
// reachable only through their environment/test-run gate, whatever the
// entry-point list above says; the runtime test-centre policy has no
// production importer at all.
const TESTING_GATED_MODULES = new Map([
  ['utiltsAckOverrides', 'lib/ediel/rulebook/utiltsAckPolicy.ts'],
  ['testCenterRuntimePolicy', null],
])

// Inside lib/ediel/testing the gated modules may only be imported by these
// modules, so no test-centre module can re-export them to production code.
const TESTING_INTERNAL_GATED_IMPORTERS = new Map([
  ['utiltsAckOverrides', []],
  ['testCenterRuntimePolicy', ['testCenterRuntimeChain']],
])

function normalize(file) {
  return file.replaceAll('\\', '/')
}

// Every source root compiled into the app (tsconfig.app.json) plus config/.
// Test files and __tests__ folders inside these roots are scanned too.
const TESTING_SCAN_ROOTS = ['app', 'components', 'lib', 'types', 'config']
const TESTING_SCAN_ROOT_FILES = ['next.config.ts', 'proxy.ts', 'next-env.d.ts']

// The legacy renderProdat26A adapter keeps the AGT actor as NAD+FR for a
// portal-snapshot test render. Only the DB01-locked AGT adapter may do that.
const LEGACY_AGT_ADAPTER = 'lib/ediel/testing/agtEngine.ts'

function sourceFiles(root, relativeRoots, skip) {
  const files = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      const relative = normalize(path.relative(root, full))
      if (entry.isDirectory()) {
        if (['node_modules', '.next'].includes(entry.name) || skip(relative)) continue
        walk(full)
        continue
      }
      if (/\.(?:[cm]?[jt]sx?)$/.test(entry.name)) files.push(relative)
    }
  }
  for (const relative of relativeRoots) {
    if (fs.existsSync(path.join(root, relative))) walk(path.join(root, relative))
  }
  return files
}

function appSourceFiles(root) {
  const files = sourceFiles(root, TESTING_SCAN_ROOTS, (relative) => relative === TESTING_ROOT)
  for (const file of TESTING_SCAN_ROOT_FILES) if (fs.existsSync(path.join(root, file))) files.push(file)
  return files
}

// Every string that can name a module: static, re-export, side-effect,
// dynamic, require, createRequire, mocks and string variables. Adjacent
// literals joined with + are concatenated; a template keeps its ${} text.
function testingImportSpecifiers(source) {
  const specifiers = []
  const literal = /(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g
  const pieces = []
  for (const match of source.matchAll(literal)) pieces.push({ start: match.index, end: match.index + match[0].length, value: match[2] })
  for (let index = 0; index < pieces.length; index++) {
    let value = pieces[index].value
    while (index + 1 < pieces.length && /^\s*\+\s*$/.test(source.slice(pieces[index].end, pieces[index + 1].start))) {
      value += pieces[index + 1].value
      index++
    }
    specifiers.push(value)
  }
  return specifiers
}

function reexportSpecifiers(source) {
  return [...source.matchAll(/\bexport\s*(?:type\s*)?(?:\*(?:\s*as\s+\w+)?|\{[^}]*\})\s*from\s*(['"`])([^'"`]+)\1/g)].map((match) => match[2])
}

function testingModuleOf(importer, specifier) {
  let resolved
  if (specifier.startsWith('.')) resolved = path.posix.normalize(path.posix.join(path.posix.dirname(importer), specifier))
  else if (specifier.startsWith('@/')) resolved = path.posix.normalize(specifier.slice(2))
  else if (specifier.startsWith('lib/')) resolved = path.posix.normalize(specifier)
  else return null
  resolved = resolved.replace(/\.(?:[cm]?[jt]sx?)$/, '').replace(/\/index$/, '')
  if (resolved === TESTING_ROOT) return 'index'
  return resolved.startsWith(`${TESTING_ROOT}/`) ? resolved.slice(TESTING_ROOT.length + 1) : null
}

// Argument text of each call to name(...), with balanced parentheses.
function callArguments(source, name) {
  const calls = []
  for (const match of source.matchAll(new RegExp(`(?<!function\\s+)\\b${name}\\s*\\(`, 'g'))) {
    let depth = 1, index = match.index + match[0].length
    const start = index
    while (index < source.length && depth > 0) {
      if (source[index] === '(') depth++
      else if (source[index] === ')') depth--
      index++
    }
    calls.push(source.slice(start, index - 1))
  }
  return calls
}

function scanTestingImports(root) {
  const violations = []
  for (const relative of appSourceFiles(root)) {
    const source = fs.readFileSync(path.join(root, relative), 'utf8')
    for (const specifier of reexportSpecifiers(source)) {
      const testingModule = testingModuleOf(relative, specifier)
      if (testingModule) violations.push(`${relative}: production runtime must not re-export ${TESTING_ROOT}/${testingModule}`)
    }
    for (const specifier of testingImportSpecifiers(source)) {
      const testingModule = testingModuleOf(relative, specifier)
      if (!testingModule) continue
      if (TESTING_GATED_MODULES.has(testingModule)) {
        const gate = TESTING_GATED_MODULES.get(testingModule)
        if (relative !== gate) {
          violations.push(gate
            ? `${relative}: imports test-centre fixture ${TESTING_ROOT}/${testingModule}; use its environment gate ${gate}`
            : `${relative}: production runtime must not import ${TESTING_ROOT}/${testingModule}`)
        }
        continue
      }
      if (!(TESTING_IMPORT_ENTRYPOINTS.get(relative) ?? []).includes(testingModule)) {
        violations.push(`${relative}: production runtime imports ${TESTING_ROOT}/${testingModule} outside the reviewed test-centre entry points`)
      }
    }
  }
  // A test-centre module must not hand a gated fixture to production.
  for (const relative of sourceFiles(root, [TESTING_ROOT], () => false)) {
    const importer = testingModuleOf(relative, `./${path.posix.basename(relative)}`)
    const source = fs.readFileSync(path.join(root, relative), 'utf8')
    for (const specifier of testingImportSpecifiers(source)) {
      const testingModule = testingModuleOf(relative, specifier)
      if (!TESTING_INTERNAL_GATED_IMPORTERS.has(testingModule) || testingModule === importer) continue
      if (!TESTING_INTERNAL_GATED_IMPORTERS.get(testingModule).includes(importer)) {
        violations.push(`${relative}: test-centre module may not import or re-export ${TESTING_ROOT}/${testingModule}`)
      }
    }
  }
  // Only the DB01-locked AGT adapter may render a legacy portal-snapshot
  // message whose NAD+FR is its own AGT actor.
  for (const relative of [...appSourceFiles(root), ...sourceFiles(root, [TESTING_ROOT], () => false)]) {
    if (relative === LEGACY_AGT_ADAPTER) continue
    const source = fs.readFileSync(path.join(root, relative), 'utf8')
    if (/\brenderProdat26A\s+as\b/.test(source)) {
      violations.push(`${relative}: renderProdat26A may not be aliased outside ${LEGACY_AGT_ADAPTER}`)
    }
    if (callArguments(source, 'renderProdat26A').some((argument) => /\bportalSnapshot\b/.test(argument))) {
      violations.push(`${relative}: only ${LEGACY_AGT_ADAPTER} may call renderProdat26A with a portal snapshot`)
    }
  }
  return violations
}

function runtimeFiles(root) {
  const roots = ['lib', 'app', 'components']
    .map((relative) => path.join(root, relative))
    .filter((absolute) => fs.existsSync(absolute))
  const files = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (['node_modules', '.next', '__tests__', 'testing'].includes(entry.name)) continue
        walk(full)
        continue
      }
      if (!/\.(?:ts|tsx|js|jsx)$/.test(entry.name)) continue
      if (/\.(?:test|spec)\./.test(entry.name)) continue
      files.push(full)
    }
  }
  for (const rootDir of roots) walk(rootDir)
  return files
}

function literalCodeCount(source, family) {
  const regex = family === 'PRODAT'
    ? /['"]Z\d{2}[A-Z]*['"]/g
    : /['"](?:S\d{2}|E\d{2}|ERR)['"]/g
  return (source.match(regex) ?? []).length
}

function isCanonicalEngineImplementation(relative) {
  return CANONICAL_ENGINE_IMPLEMENTATION_PREFIXES.some((prefix) => relative.startsWith(prefix))
}

function importedModules(source) {
  const modules = []
  for (const match of source.matchAll(/(?:from\s+|import\s*\(\s*|require\(\s*)['"]([^'"]+)['"]/g)) {
    if (match[1]) modules.push(match[1])
  }
  return modules
}

function scanNormativeAuthority(root = process.cwd()) {
  const violations = []
  const exists = (relative) => fs.existsSync(path.join(root, relative))
  const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8')

  for (const file of DEAD_PROFILE_FILES) {
    if (exists(file)) violations.push(`${file}: dead legacy profile must stay deleted`)
  }

  const validatorPath = 'lib/ediel/rulebook/validator.ts'
  if (exists(validatorPath)) {
    const validator = read(validatorPath)
    for (const family of ['PRODAT', 'UTILTS', 'UTILTS_ERR', 'APERAK', 'CONTRL']) {
      if (!validator.includes(`'${family}'`)) {
        violations.push(`${validatorPath}: canonical validator family set must include ${family}`)
      }
    }
    if (!validator.includes('isActiveCanonicalFamily(family)')) {
      violations.push(`${validatorPath}: legacy delegation must be gated behind canonical-family check`)
    }
  }

  const routeMatrixPath = 'lib/ediel/routeMatrix.ts'
  if (exists(routeMatrixPath)) {
    const routeMatrix = read(routeMatrixPath)
    for (const forbidden of [
      'ackModeForProcess',
      'applicationReferenceForProcess',
      'resolveApplicationReference',
      'canonicalAckRequirements',
      'getCanonicalUtiltsProfile',
    ]) {
      if (routeMatrix.includes(forbidden)) {
        violations.push(`${routeMatrixPath}: transport layer must not own ${forbidden}`)
      }
    }
  }

  const specRegistryPath = 'lib/ediel/specRegistry.ts'
  if (exists(specRegistryPath)) {
    const registry = read(specRegistryPath)
    if (registry.includes('LEGACY_EDIEL_INSTRUCTION_SPECS')) {
      violations.push(`${specRegistryPath}: legacy PRODAT/UTILTS instruction matrix must not return`)
    }
    if (!registry.includes('currentVersion: profile.guideVersion')) {
      violations.push(`${specRegistryPath}: PRODAT version must project profile.guideVersion`)
    }
    if (!registry.includes('validFrom: profile.effectiveFrom')) {
      violations.push(`${specRegistryPath}: validity must project profile.effectiveFrom`)
    }
    if (!registry.includes("...canonicalAckFields('PRODAT', profile.messageCode)")) {
      violations.push(`${specRegistryPath}: PRODAT ACK fields must project canonical ACK authority`)
    }
    if (!registry.includes("...canonicalAckFields('UTILTS', profile.messageCode)")) {
      violations.push(`${specRegistryPath}: UTILTS ACK fields must project canonical ACK authority`)
    }
  }

  const deadlineCalculatorPath = 'lib/ediel/calendar/deadlineCalculator.ts'
  if (exists(deadlineCalculatorPath)) {
    const deadlineCalculator = read(deadlineCalculatorPath)
    if (!deadlineCalculator.includes('canonicalDeadlineForAction')) {
      violations.push(`${deadlineCalculatorPath}: operational deadline calculator must consume canonical deadline facade`)
    }
  }

  const supplierSchedulerPath = 'lib/operations/supplierSwitchScheduler.ts'
  if (exists(supplierSchedulerPath)) {
    const scheduler = read(supplierSchedulerPath)
    if (!scheduler.includes('canonicalSupplierSwitchSendPolicyProjection')) {
      violations.push(`${supplierSchedulerPath}: supplier switch scheduler must consume canonical Z03 deadline policy`)
    }
  }

  for (const absolute of runtimeFiles(root)) {
    const relative = normalize(path.relative(root, absolute))
    const source = fs.readFileSync(absolute, 'utf8')

    if (
      relative !== validatorPath &&
      source.includes("@/lib/ediel/rulebook/validatorLegacy")
    ) {
      violations.push(`${relative}: validatorLegacy may only be reached through the canonical validator facade`)
    }

    for (const forbiddenDb of FORBIDDEN_NORMATIVE_DB_READS) {
      if (forbiddenDb.pattern.test(source)) {
        violations.push(`${relative}: reads normative DB table ${forbiddenDb.table}; ${forbiddenDb.reason}`)
      }
    }

    if (
      !isCanonicalEngineImplementation(relative) &&
      !CANONICAL_IMPORT_PROJECTION_ALLOWLIST.has(relative)
    ) {
      for (const imported of importedModules(source)) {
        if (NORMATIVE_AUTHORITY_IMPORTS.includes(imported)) {
          violations.push(`${relative}: operational runtime imports normative authority ${imported}; consume canonicalEdielPolicy/canonical facade instead`)
        }
      }
    }

    // Old route compatibility APIs are forbidden everywhere in production
    // runtime. Longer canonical function names do not match these word-boundary
    // patterns.
    if (/\backModeForProcess\b/.test(source)) {
      violations.push(`${relative}: legacy ackModeForProcess compatibility API is forbidden`)
    }
    if (/\bapplicationReferenceForProcess\b/.test(source)) {
      violations.push(`${relative}: legacy applicationReferenceForProcess compatibility API is forbidden`)
    }

    // Direct association-assigned-code CONSTANTS are a common way a parallel
    // rule source reappears. Exact codecs/parsers are explicitly allowlisted.
    const ownsAssociationLiteral = /(?:export\s+)?const\s+[A-Za-z0-9_]*(?:UNH|VERSION|ASSOCIATION|GUIDE)[A-Za-z0-9_]*\s*(?::[^=]+)?=\s*['"][^'"]*(?:E2SE6A|E5SE5A)[^'"]*['"]/i.test(source)
    if (ownsAssociationLiteral && !NORMATIVE_LITERAL_ALLOWLIST.has(relative)) {
      violations.push(`${relative}: owns E2SE6A/E5SE5A literal outside explicit allowlist`)
    }

    // Detect only literal array/object matrix ownership. Derived projections
    // such as `const utiltsProfiles = UTILTS_CANONICAL_PROFILES.map(...)` are
    // consumers, not parallel authorities, and deliberately do not trigger.
    const matrixDeclaration = /(?:export\s+)?const\s+[A-Za-z0-9_]*(?:PRODAT|UTILTS)[A-Za-z0-9_]*(?:CODES?|MATRIX|PROFILES?|RULES?)[A-Za-z0-9_]*\s*(?::[^=]+)?=\s*[\[{]/i.test(source)
    if (matrixDeclaration && !MATRIX_AUTHORITY_ALLOWLIST.has(relative)) {
      const prodatCodes = literalCodeCount(source, 'PRODAT')
      const utiltsCodes = literalCodeCount(source, 'UTILTS')
      if (prodatCodes >= 4 || utiltsCodes >= 4) {
        violations.push(`${relative}: hand-maintained Ediel code/profile matrix outside canonical allowlist (PRODAT=${prodatCodes}, UTILTS=${utiltsCodes})`)
      }
    }

    // Guide validity must never be repeated by ordinary runtime modules. A
    // separately reviewed projection allowlist covers narrowed TS compatibility
    // shapes whose actual runtime values are read from canonical profiles.
    const ownsValidityLiteral = /(?:guideVersion|guideRevision|associationAssignedCode|effectiveFrom|effectiveTo)\s*:\s*['"][^'"]+['"]/g.test(source)
    if (
      ownsValidityLiteral &&
      !VALIDITY_AUTHORITY_ALLOWLIST.has(relative) &&
      !VALIDITY_PROJECTION_ALLOWLIST.has(relative)
    ) {
      violations.push(`${relative}: owns guide/version/effective-date literal outside validity authority/projection allowlist`)
    }
  }

  violations.push(...scanTestingImports(root))

  return [...new Set(violations)].sort()
}

module.exports = { scanNormativeAuthority }

if (require.main === module) {
  const violations = scanNormativeAuthority(process.cwd())
  if (violations.length) {
    console.error(`Ediel normative authority guard failed (${violations.length})`)
    for (const violation of violations) console.error(`- ${violation}`)
    process.exit(1)
  }
  console.log('Ediel normative authority guard passed.')
}
