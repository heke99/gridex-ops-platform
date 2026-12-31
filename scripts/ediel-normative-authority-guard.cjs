#!/usr/bin/env node
'use strict'

const { createHash } = require('node:crypto')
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
  'lib/ediel/prodat/prodatFaltPlacering.ts',
  'lib/ediel/rulebook/codeRules.ts',
  'lib/ediel/rulebook/deadlinePolicy.ts',
  'lib/ediel/rulebook/fieldMatrix.ts',
  'lib/ediel/rulebook/guideRegistry.ts',
  'lib/ediel/rulebook/prodatApplicationReference.ts',
  'lib/ediel/rulebook/prodatRulebook.ts',
  'lib/ediel/rulebook/prodatSubtypeRegistry.ts',
  'lib/ediel/rulebook/utilts25A4.ts',
  'lib/ediel/rulebook/utiltsApplicationReference.ts',
  'lib/ediel/utilts/utiltsFaltPlacering.ts',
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
  // The one owner of the validity of the regulation EIFS 2025:1 (not an Ediel guide).
  'lib/ediel/rulebook/eifs20251.ts',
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
  '@/lib/ediel/prodat/prodatFaltPlacering',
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
  '@/lib/ediel/utilts/utiltsFaltPlacering',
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
  'app/admin/ediel/actions.part-2.ts': ['agtEngine', 'agtRunMetadata', 'agtRuntime', 'negativeFixtureAuthority', 'positiveFixtureAuthority', 'startTestRun', 'testStart', 'tgtAutopilot', 'tgtCanonicalDraftRoute', 'tgtCustomerLifeEventSource', 'tgtDateEventContext', 'tgtDateEventSource', 'tgtEdifact', 'tgtEdifact.part-4', 'tgtRegisterFacts', 'tgtRegistry', 'tgtReportingPermissionContext', 'tgtReportingPermissionDraft', 'tgtTestData', 'tgtTestDataStore'],
  'app/admin/ediel/actions.part-3.ts': ['ackDecisionEngine', 'aperakErrorRuleRegistry', 'prodatPermissionEngine'],
  'app/admin/ediel/actions.part-4.ts': ['selftest'],
  'app/admin/ediel/agt/[testCaseCode]/page.tsx': ['agtRegistry', 'agtBoundRuntime', 'environmentGate'],
  'app/admin/ediel/agt/actions.ts': ['agtEngine', 'agtRegistry', 'agtBoundRuntime', 'startTestRun'],
  'app/admin/ediel/agt/page.tsx': ['agtRegistry', 'agtBoundRuntime', 'environmentGate'],
  'app/admin/ediel/certificates/actions.ts': ['retestInvalidation'],
  'app/admin/ediel/page.tsx': ['agtRuntime'],
  'app/admin/ediel/reporting-permission-action.ts': ['tgtReportingPermissionContext', 'tgtReportingPermissionForm'],
  'app/admin/ediel/routes/actions.ts': ['retestInvalidation'],
  'app/admin/ediel/system-tests/EdielReportingPermissionForm.tsx': ['tgtRegistry', 'tgtReportingPermissionAssertions', 'tgtReportingPermissionContext', 'tgtReportingPermissionNotes'],
  'app/admin/ediel/system-tests/TestStartFields.tsx': ['testStart'],
  'app/admin/ediel/system-tests/actions.part-2.ts': ['aperakErrorRuleRegistry', 'prodatPermissionEngine', 'tgtAutoMatcher', 'tgtRegistry'],
  'app/admin/ediel/system-tests/actions.part-3.ts': ['startTestRun', 'testStart', 'tgtAutopilot', 'tgtRegistry'],
  'app/admin/ediel/system-tests/actions.part-4.ts': ['tgtAutopilot', 'tgtReportingPermissionContext'],
  'app/admin/ediel/system-tests/cases/[id]/page.tsx': ['tgtRegistry'],
  'app/admin/ediel/system-tests/page.tsx': ['tgtRegistry'],
  'app/admin/ediel/test-center/actions.ts': ['testCenterRawEdifactImport', 'testCenterRuntimeChain', 'testCenterSafety', 'testCenterScenarios', 'testRunTransportMetadata', 'testStart'],
  'app/admin/ediel/test-center/invoice-test/actions.ts': ['invoiceTestCenterArchive', 'invoiceTestCenterCreation', 'invoiceTestCenterQuarantine', 'invoiceTestCenterWorkspace', 'testCenterRawEdifactImport', 'testCenterRuntimeChain', 'testCenterScenarios'],
  'app/admin/ediel/test-center/invoice-test/page.tsx': ['invoiceTestCenterWorkspace', 'invoiceTestEdifactMaterialization'],
  'app/admin/ediel/test-center/metering-to-invoice/page.tsx': ['testCenterRuntimeReadModel'],
  'app/admin/ediel/test-center/metering-to-invoice/trace/[edielMessageId]/page.tsx': ['testCenterTraceReadModel'],
  'components/admin/ediel/EdielAgtWorkbenchPanel.tsx': ['agtRegistry'],
  'components/admin/ediel/EdielProductionProdatPanel.tsx': ['tgtRegistry'],
  'components/admin/ediel/EdielTgtWorkbenchPanel.tsx': ['tgtEdifact', 'tgtRegistry', 'tgtTestData', 'tgtTestDataStore'],
  'lib/billing/invoiceTestCenterDispatch.ts': ['invoiceTestCenterWorkspace'],
  'lib/ediel/actorTestingEngine.ts': ['agtEngine', 'agtRegistry', 'startTestRun'],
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

function runtimeFiles(root, extensions = /\.(?:ts|tsx|js|jsx)$/) {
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
      if (!extensions.test(entry.name)) continue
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

// ---------------------------------------------------------------------------
// Normative literal ratchet (Ediel correction plan, step 2).
//
// Association codes, BPI codes, ERC codes and deadline intervals belong in the
// rule registry (lib/ediel/rules) and in the generated rule-edition blocks of
// the migrations. Two checks keep them from spreading:
//
// 1. Runtime code (lib, app, components; .ts, .tsx, .js, .jsx, .cjs, .mjs) is counted per category and
//    compared with scripts/ediel-normative-literal-baseline.json. A count above
//    the baseline fails. A count below it fails until the baseline is lowered
//    (--lower-literal-baseline), so the baseline only ever decreases. The
//    command never raises a count.
// 2. Migrations stamped NEW_MIGRATION_FROM or later may not contain any such
//    literal outside a generated rule-edition block. Only a block in the exact
//    form scripts/generate-ediel-rule-edition-sql.cjs writes counts as
//    generated: the marker with the 64-hex data hash, the one INSERT of the
//    edition JSON and nothing else, with the same hash inside the JSON. A
//    hand-written BEGIN/END pair around other SQL is scanned like any other
//    statement. Older migrations are applied history and are not scanned.
// ---------------------------------------------------------------------------
const LITERAL_BASELINE_FILE = 'scripts/ediel-normative-literal-baseline.json'
const NEW_MIGRATION_FROM = '20261210000000'
const MIGRATIONS_DIR = 'supabase/migrations'
// Applied after the cut-off and therefore immutable. Exempt only as these exact bytes; any edit is
// scanned again. The replacing migration is scanned as usual.
const APPLIED_MIGRATION_SHA256 = Object.freeze({
  // Applied 2026-12-21; superseded by 20261223110000_last_resort_due_day_end.sql, which has no literal.
  '20261223100000_last_resort_supply_cases.sql': '9e1fed76e31bc1eda4f0d16d795817ae5b2d546ca73a7583909aa332822be461',
  // Verbatim copies of rows inserted by migrations before the cut-off (20260930161907 to 20261001034855), for
  // databases that never received them. __tests__/r4456-reference-editions-backfill-sql.test.ts compares them.
  '20270103215000_ediel_reference_editions_backfill.sql': 'c2ee7f537bfdf225687d7f9372600b797655a92038fb6fca668b602fc91ff857',
})
const RULE_REGISTRY_PREFIX = 'lib/ediel/rules/'
const { BLOCK: RULE_EDITION_BLOCK, dataHashOfPublished } = require('./generate-ediel-rule-edition-sql.cjs')
const RULE_EDITION_SCHEMA = 'gridex-ediel-rule-edition-v1'
// A generated block counts only when it starts a line; a marker inside a string or after code does not.
const ANCHORED_RULE_EDITION_BLOCK = new RegExp(`^${RULE_EDITION_BLOCK.source}`, 'gm')
// Runtime code plus .json data under lib/ (outside the rule registry), so a catalog cannot hide in JSON.
const LITERAL_SOURCE = /\.(?:ts|tsx|js|jsx|cjs|mjs)$/
const LITERAL_JSON_SOURCE = /\.json$/
// The generated files outside the rule registry. A new one is a reviewed change here.
const GENERATED_FILES = new Set(['lib/ediel/ruleEditionPublished.generated.ts', 'lib/ediel/rules/index.generated.ts'])
const DEADLINE_CONTEXT = /due|deadline|frist|overdue|f\u00f6rfall/i
// interval '1 day', interval $$1 day$$, interval $tag$1 day$tag$ and make_interval(days => 1).
const INTERVAL_LITERAL = /\binterval\s+(?:'\s*\d[^']*'|\$([A-Za-z_]\w*)?\$\s*\d[\s\S]*?\$\1\$)|\bmake_interval\s*\(\s*\w+\s*=>\s*\d/gi

// Each category counts occurrences in a text. deadlineInterval is line based:
// an SQL interval literal on a line that names a due time or deadline.
const LITERAL_CATEGORIES = Object.freeze({
  associationCode: (text) => (text.match(/\b(?:E2SE6A|E2SE7A|E5SE5A)\b/g) ?? []).length,
  bpi: (text) => (text.match(/\b\d{2}-[A-Z]{3}-(?:PRODAT|UTILTS)\b/g) ?? []).length,
  erc: (text) => (text.match(/\berc(?:Code|_code)?\b['"]?\s*(?:===?|!==?|<>|=|:|,)\s*['"]\d{2,3}['"]|\bERC\+\d{2,3}\b/gi) ?? []).length,
  deadlineInterval: (text) => text.split('\n')
    .reduce((sum, line) => sum + (DEADLINE_CONTEXT.test(line) ? (line.match(INTERVAL_LITERAL) ?? []).length : 0), 0),
})
const LITERAL_CATEGORY_NAMES = Object.keys(LITERAL_CATEGORIES)

function countLiterals(text) {
  return Object.fromEntries(LITERAL_CATEGORY_NAMES.map((name) => [name, LITERAL_CATEGORIES[name](text)]))
}

/**
 * True for a block exactly as the generator writes it: the edition schema, the marker hash
 * inside the edition JSON and a data hash recomputed from the edition's own data.
 */
function isGeneratedRuleEditionBlock(block, literal) {
  try {
    const edition = JSON.parse(literal.replaceAll("''", "'"))
    if (edition?.schema !== RULE_EDITION_SCHEMA || typeof edition.editionDataHash !== 'string') return false
    if (dataHashOfPublished(edition) !== edition.editionDataHash) return false
    return block.startsWith(`-- BEGIN EDIEL RULE EDITION ${edition.editionDataHash}\n`)
  } catch {
    return false
  }
}

/** Migration text the guard reads: no generated rule-edition blocks, no whole-line comments. */
function migrationStatements(sql) {
  return sql.replace(ANCHORED_RULE_EDITION_BLOCK, (block, literal) => (isGeneratedRuleEditionBlock(block, literal) ? '' : block))
    .split('\n').filter((line) => !/^\s*--/.test(line)).join('\n')
}

/** Per-category totals and per-file counts for runtime code outside the rule registry. */
function countRuntimeLiterals(root = process.cwd()) {
  const totals = Object.fromEntries(LITERAL_CATEGORY_NAMES.map((name) => [name, 0]))
  const files = {}
  const jsonUnderLib = runtimeFiles(root, LITERAL_JSON_SOURCE).filter((absolute) => normalize(path.relative(root, absolute)).startsWith('lib/'))
  for (const absolute of [...runtimeFiles(root, LITERAL_SOURCE), ...jsonUnderLib]) {
    const relative = normalize(path.relative(root, absolute))
    if (relative.startsWith(RULE_REGISTRY_PREFIX) || GENERATED_FILES.has(relative)) continue
    const counts = countLiterals(fs.readFileSync(absolute, 'utf8'))
    for (const name of LITERAL_CATEGORY_NAMES) {
      if (!counts[name]) continue
      totals[name] += counts[name]
      ;(files[name] ??= {})[relative] = counts[name]
    }
  }
  return { totals, files }
}

/** Normative literals in migrations stamped NEW_MIGRATION_FROM or later. */
function scanNewMigrationLiterals(root = process.cwd()) {
  const violations = []
  const dir = path.join(root, MIGRATIONS_DIR)
  if (!fs.existsSync(dir)) return violations
  for (const name of fs.readdirSync(dir).sort()) {
    const stamp = /^(\d{14})_.*\.sql$/.exec(name)?.[1]
    if (!stamp || stamp < NEW_MIGRATION_FROM) continue
    const bytes = fs.readFileSync(path.join(dir, name))
    if (APPLIED_MIGRATION_SHA256[name] === createHash('sha256').update(bytes).digest('hex')) continue
    const counts = countLiterals(migrationStatements(bytes.toString('utf8')))
    for (const category of LITERAL_CATEGORY_NAMES) {
      if (counts[category]) {
        violations.push(`${MIGRATIONS_DIR}/${name}: ${counts[category]} normative ${category} literal(s) outside a generated rule-edition block; read them from the rule edition (param())`)
      }
    }
  }
  return violations
}

function readLiteralBaseline(root) {
  const file = path.join(root, LITERAL_BASELINE_FILE)
  if (!fs.existsSync(file)) return null
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

/** Ratchet and new-migration violations. */
function scanNormativeLiterals(root = process.cwd()) {
  const violations = scanNewMigrationLiterals(root)
  const baseline = readLiteralBaseline(root)
  if (!baseline) return [...violations, `${LITERAL_BASELINE_FILE}: baseline is missing`].sort()
  const { totals, files } = countRuntimeLiterals(root)
  const known = baseline.counts ?? {}
  for (const name of Object.keys(known)) {
    if (!LITERAL_CATEGORY_NAMES.includes(name)) violations.push(`${LITERAL_BASELINE_FILE}: unknown category ${name}`)
  }
  for (const name of LITERAL_CATEGORY_NAMES) {
    const allowed = known[name]
    if (!Number.isSafeInteger(allowed) || allowed < 0) {
      violations.push(`${LITERAL_BASELINE_FILE}: ${name} must be a non-negative integer`)
    } else if (totals[name] > allowed) {
      const top = Object.entries(files[name] ?? {}).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5)
        .map(([file, count]) => `${file} (${count})`).join(', ')
      violations.push(`normative ${name} literals grew to ${totals[name]}, above the baseline ${allowed}; read the value from the rule registry instead. Most occurrences: ${top}`)
    } else if (totals[name] < allowed) {
      violations.push(`normative ${name} literals fell to ${totals[name]}, below the baseline ${allowed}; lower it (--lower-literal-baseline)`)
    }
  }
  return violations.sort()
}

/** Lower the baseline to the current counts. Never raises a count or adds a category. */
function lowerLiteralBaseline(root = process.cwd()) {
  const baseline = readLiteralBaseline(root)
  if (!baseline) throw new Error(`${LITERAL_BASELINE_FILE}: baseline is missing`)
  const { totals } = countRuntimeLiterals(root)
  for (const name of LITERAL_CATEGORY_NAMES) {
    if (Number.isSafeInteger(baseline.counts?.[name])) baseline.counts[name] = Math.min(baseline.counts[name], totals[name])
  }
  fs.writeFileSync(path.join(root, LITERAL_BASELINE_FILE), `${JSON.stringify(baseline, null, 2)}\n`)
  return baseline.counts
}

module.exports = {
  scanNormativeAuthority,
  scanNormativeLiterals,
  scanNewMigrationLiterals,
  countRuntimeLiterals,
  countLiterals,
  lowerLiteralBaseline,
  LITERAL_BASELINE_FILE,
  NEW_MIGRATION_FROM,
}

function runCli() {
  if (process.argv.includes('--lower-literal-baseline')) {
    console.log(`Ediel normative literal baseline: ${JSON.stringify(lowerLiteralBaseline(process.cwd()))}`)
    return
  }
  const violations = [...scanNormativeAuthority(process.cwd()), ...scanNormativeLiterals(process.cwd())]
  if (violations.length) {
    console.error(`Ediel normative authority guard failed (${violations.length})`)
    for (const violation of violations) console.error(`- ${violation}`)
    process.exit(1)
  }
  console.log(`Ediel normative authority guard passed. Literals: ${JSON.stringify(countRuntimeLiterals(process.cwd()).totals)}`)
}

if (require.main === module) runCli()
