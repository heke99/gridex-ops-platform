// ediel-defect: A-TESTCENTER-ACK-PROD
// Production runtime may reach lib/ediel/testing only through reviewed entry
// points; the certified ACK fixtures only through their environment gate.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { scanNormativeAuthority } = require('../scripts/ediel-normative-authority-guard.cjs') as {
  scanNormativeAuthority: (root?: string) => string[]
}

function scanFixture(files: Record<string, string>): string[] {
  const root = mkdtempSync(path.join(tmpdir(), 'gridex-testing-imports-'))
  try {
    for (const [file, source] of Object.entries(files)) {
      const target = path.join(root, file)
      mkdirSync(path.dirname(target), { recursive: true })
      writeFileSync(target, source)
    }
    return scanNormativeAuthority(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

const unreviewed = (file: string, module: string) => `${file}: production runtime imports lib/ediel/testing/${module} outside the reviewed test-centre entry points`
const gateOnly = (file: string) => `${file}: imports test-centre fixture lib/ediel/testing/utiltsAckOverrides; use its environment gate lib/ediel/rulebook/utiltsAckPolicy.ts`

describe('test-centre import boundary', () => {
  it('holds on the current repository', () => {
    expect(scanNormativeAuthority(process.cwd()).filter(violation => violation.includes('lib/ediel/testing'))).toEqual([])
  })

  it('rejects a new production import of a testing module in every import form', () => {
    const file = 'lib/ediel/flows/newFlow.ts'
    expect(scanFixture({ [file]: `import { a } from '@/lib/ediel/testing/agtRegistry'\nexport { b } from '@/lib/ediel/testing/tgtRegistry'\nconst c = await import('@/lib/ediel/testing/selftest')\nconst d = require('../testing/tgtTestData')` }))
      .toEqual([unreviewed(file, 'agtRegistry'), unreviewed(file, 'selftest'), unreviewed(file, 'tgtRegistry'), unreviewed(file, 'tgtTestData'),
        `${file}: production runtime must not re-export lib/ediel/testing/tgtRegistry`].sort())
  })

  it('limits a reviewed entry point to its listed modules', () => {
    const file = 'app/admin/ediel/agt/page.tsx'
    expect(scanFixture({ [file]: `import { a } from '@/lib/ediel/testing/agtRegistry'\nimport { b } from '@/lib/ediel/testing/tgtAutopilot'` }))
      .toEqual([unreviewed(file, 'tgtAutopilot')])
  })

  it('reaches the certified ACK fixtures only through the environment gate', () => {
    const action = 'app/admin/ediel/actions.part-3.ts'
    const relative = 'lib/ediel/flows/utiltsInboundPolicyProcessor.ts'
    expect(scanFixture({
      'lib/ediel/rulebook/utiltsAckPolicy.ts': `import { applyUtiltsTestAckPlanOverride } from '@/lib/ediel/testing/utiltsAckOverrides'`,
      [action]: `import { applyUtiltsTestAckPlanOverride } from '@/lib/ediel/testing/utiltsAckOverrides'`,
      [relative]: `import { applyUtiltsTestAckPlanOverride } from '../testing/utiltsAckOverrides'`,
    })).toEqual([gateOnly(action), gateOnly(relative)])
  })

  it('keeps the runtime test-centre policy out of production code', () => {
    const file = 'app/admin/ediel/test-center/actions.ts'
    expect(scanFixture({ [file]: `import { assertTestCenterRuntimeMessage } from '@/lib/ediel/testing/testCenterRuntimePolicy'` }))
      .toEqual([`${file}: production runtime must not import lib/ediel/testing/testCenterRuntimePolicy`])
  })

  it('scans other directories named testing and allows only the reviewed test-centre chain to use its policy', () => {
    const page = 'app/admin/platform/companies/[companyId]/testing/page.tsx'
    expect(scanFixture({
      [page]: `import { a } from '@/lib/ediel/testing/agtRegistry'`,
      'lib/ediel/testing/testCenterRuntimeChain.ts': `import { assertTestCenterRuntimeMessage } from '@/lib/ediel/testing/testCenterRuntimePolicy'`,
      'lib/ediel/testing/agtRegistry.ts': `import { a } from './tgtRegistry'`,
    })).toEqual([unreviewed(page, 'agtRegistry')])
  })

  it.each([
    ['an alias through ..', `import { x } from '@/lib/ediel/rulebook/../testing/utiltsAckOverrides'`],
    ['an alias through .', `import { x } from '@/lib/ediel/./testing/utiltsAckOverrides'`],
    ['a template dynamic import', 'const m = await import(`@/lib/ediel/testing/utiltsAckOverrides`)'],
    ['require with a space', `const m = require ('@/lib/ediel/testing/utiltsAckOverrides')`],
    ['a side-effect import', `import '@/lib/ediel/testing/utiltsAckOverrides'`],
    ['an index suffix', `import { x } from '@/lib/ediel/testing/utiltsAckOverrides/index'`],
    ['a file extension', `import { x } from '../testing/utiltsAckOverrides.ts'`],
  ])('catches the gated fixture behind %s', (_label, source) => {
    const file = 'lib/ediel/flows/newFlow.ts'
    expect(scanFixture({ [file]: source })).toEqual([gateOnly(file)])
  })

  it('rejects a test-centre module that re-exports a gated fixture to production', () => {
    const reexport = 'lib/ediel/testing/tgtRegistry.ts'
    const policy = 'lib/ediel/testing/agtRuntime.ts'
    expect(scanFixture({
      [reexport]: `export { applyUtiltsTestAckPlanOverride } from './utiltsAckOverrides'`,
      [policy]: `export * from '@/lib/ediel/testing/testCenterRuntimePolicy'`,
      'app/admin/ediel/system-tests/page.tsx': `import { applyUtiltsTestAckPlanOverride } from '@/lib/ediel/testing/tgtRegistry'`,
    })).toEqual([
      `${policy}: test-centre module may not import or re-export lib/ediel/testing/testCenterRuntimePolicy`,
      `${reexport}: test-centre module may not import or re-export lib/ediel/testing/utiltsAckOverrides`,
    ])
  })

  it.each([
    ['a module string held in a variable for require', `const p = '@/lib/ediel/testing/utiltsAckOverrides'; const m = require(p)`],
    ['require with string concatenation', `const m = require('@/lib/ediel/' + 'testing/utiltsAckOverrides')`],
    ['import() with string concatenation', `const m = await import('@/lib/ediel/testing/' + 'utiltsAckOverrides')`],
    ['createRequire', `import { createRequire } from 'module'; const r = createRequire(import.meta.url); r('../testing/utiltsAckOverrides')`],
    ['import = require', `import m = require('@/lib/ediel/testing/utiltsAckOverrides')`],
    ['a module mock', `vi.mock('@/lib/ediel/testing/utiltsAckOverrides')`],
    ['an .mts suffix', `import { x } from '@/lib/ediel/testing/utiltsAckOverrides.mts'`],
    ['a root-relative path', `import { x } from 'lib/ediel/testing/utiltsAckOverrides'`],
  ])('catches the gated fixture behind %s', (_label, source) => {
    const file = 'lib/ediel/flows/newFlow.ts'
    expect(scanFixture({ [file]: source })).toEqual([gateOnly(file)])
  })

  it('stops a template dynamic import whose module part is a variable', () => {
    const file = 'lib/ediel/flows/newFlow.ts'
    expect(scanFixture({ [file]: 'const n = "x"; const m = await import(`@/lib/ediel/testing/${n}`)' })).toEqual([unreviewed(file, '${n}')])
  })

  it.each(['types/reexport.ts', 'config/reexport.ts', 'proxy.ts', 'next.config.ts', 'lib/ediel/__tests__/reexport.ts', 'lib/ediel/reexport.test.ts'])(
    'scans every app source root and test file under it: %s', (file) => {
      expect(scanFixture({ [file]: `import { x } from '@/lib/ediel/testing/utiltsAckOverrides'` })).toEqual([gateOnly(file)])
    })

  it.each([
    ['export *', `export * from '@/lib/ediel/testing/utiltsAckOverrides'`],
    ['export {…} from', `export { applyUtiltsTestAckPlanOverride } from '@/lib/ediel/testing/utiltsAckOverrides'`],
  ])('forbids the gate itself to re-export the fixture with %s', (_label, source) => {
    const gate = 'lib/ediel/rulebook/utiltsAckPolicy.ts'
    expect(scanFixture({ [gate]: source })).toEqual([`${gate}: production runtime must not re-export lib/ediel/testing/utiltsAckOverrides`])
  })

  it('forbids a reviewed entry point to re-export its testing module', () => {
    const file = 'lib/ediel/core/kernel.ts'
    expect(scanFixture({ [file]: `export * from '@/lib/ediel/testing/negativeFixtureAuthority'` }))
      .toEqual([`${file}: production runtime must not re-export lib/ediel/testing/negativeFixtureAuthority`])
  })
})

describe('legacy AGT adapter lock', () => {
  const agt = 'lib/ediel/testing/agtEngine.ts'
  const snapshotCall = `const rendered = renderProdat26A({ context, portalSnapshot: { reasonForTransaction: 'Z22' } })`

  it('lets only the DB01-locked AGT adapter render a legacy portal-snapshot message', () => {
    expect(scanFixture({
      [agt]: snapshotCall,
      'lib/ediel/prodat/engine.ts': `export function renderProdat26A(input: { context: Context; portalSnapshot?: Snapshot }) { return input }`,
      'lib/customer-cases/engine.ts': `const rendered = renderProdat26A({ context })`,
    })).toEqual([])
  })

  it.each(['lib/ediel/intent/renderers/newRenderer.ts', 'app/admin/ediel/preview.ts', 'lib/ediel/testing/tgtEdifact.ts'])(
    'rejects a portal-snapshot legacy render in %s', (file) => {
      expect(scanFixture({ [file]: snapshotCall })).toEqual([`${file}: only ${agt} may call renderProdat26A with a portal snapshot`])
    })

  it('rejects aliasing the legacy adapter outside the AGT adapter', () => {
    const file = 'lib/ediel/flows/newFlow.ts'
    expect(scanFixture({ [file]: `import { renderProdat26A as render } from '@/lib/ediel/prodatEngine'` }))
      .toEqual([`${file}: renderProdat26A may not be aliased outside ${agt}`])
  })
})
