// ediel-defect: steg 8 (importvakt: S1 är bara transport)
// Rättningsplanen steg 8 (S1 blir bara transport, S2 enda effektägare)
// The inbound mail stage (S1) stores, attributes and acknowledges originals.
// It must not reach a business-effect module, directly or transitively through
// its runtime imports (type-only imports carry no code and are ignored).
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = process.cwd()
const S1_ENTRIES = [
  'lib/inbound-mail/edielInboundProcessor.ts',
  'lib/inbound-mail/inboundStatusUpdater.ts',
  'lib/inbound-mail/canonicalInboundAckStatusUpdater.ts',
]
// Business-effect owners: S2 flows, the S2 decision engine and its pipeline,
// permission/onboarding/customer-operation executors, billing and metering writers.
const FORBIDDEN: ReadonlyArray<[string, RegExp]> = [
  ['S2 flows', /^lib\/ediel\/flows\//],
  ['removed S1 shadow classifier', /^lib\/ediel\/inbound\/productionInboundDecisionEngine\.ts$/],
  ['S2 decision engine', /^lib\/ediel\/decisionEngine\.ts$/],
  ['automation pipeline', /^lib\/ediel\/orchestrator\//],
  ['permission executors', /^lib\/ediel\/permissions\//],
  ['onboarding effects', /^lib\/onboarding\//],
  ['customer operations', /^lib\/customer-operations\//],
  ['billing', /^lib\/billing\//],
  ['UTILTS persistence', /^lib\/ediel\/utilts\/transactionPersistence\.ts$/],
]

const IMPORT = /(?:^|[\s;])(?:import|export)\s+(?!type\s)[^'"`;]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|^import\s+['"]([^'"]+)['"]/gm

function resolve(from: string, specifier: string): string | null {
  let base: string
  if (specifier.startsWith('@/')) base = path.join(root, specifier.slice(2))
  else if (specifier.startsWith('.')) base = path.resolve(path.dirname(from), specifier)
  else return null
  for (const candidate of [`${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts'), base]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate
  }
  return null
}

/** Runtime import closure with the first importer of every reached file. */
function runtimeImportClosure(entries: readonly string[]): Map<string, string | null> {
  const reached = new Map<string, string | null>()
  const stack: Array<[string, string | null]> = entries.map(entry => [path.join(root, entry), null])
  while (stack.length) {
    const [file, parent] = stack.pop()!
    if (reached.has(file)) continue
    reached.set(file, parent)
    const source = fs.readFileSync(file, 'utf8').replace(/^\s*import\s+type\s[^;]*?from\s+['"][^'"]+['"]/gm, '')
    for (const match of source.matchAll(IMPORT)) {
      const target = resolve(file, match[1] ?? match[2] ?? match[3])
      if (target && !reached.has(target)) stack.push([target, file])
    }
  }
  return reached
}

describe('S1 (lib/inbound-mail transport) never imports a business effect', () => {
  it('the runtime import closure of the S1 entries reaches no effect owner', () => {
    const closure = runtimeImportClosure(S1_ENTRIES)
    expect(closure.size).toBeGreaterThan(50)
    const violations = [...closure].flatMap(([file, parent]) => {
      const relative = path.relative(root, file).split(path.sep).join('/')
      return FORBIDDEN.filter(([, pattern]) => pattern.test(relative))
        .map(([label]) => `${relative} (${label}) <- ${parent ? path.relative(root, parent) : 'entry'}`)
    })
    expect(violations).toEqual([])
  })

  it('the guard sees a forbidden import (positive control)', () => {
    const closure = runtimeImportClosure(['lib/ediel/flows/inboundProcessing.ts'])
    const reached = [...closure.keys()].map(file => path.relative(root, file).split(path.sep).join('/'))
    expect(reached.some(file => /^lib\/ediel\/flows\//.test(file))).toBe(true)
  })

  it('the removed S1 business writer and shadow classifier stay removed', () => {
    const updater = fs.readFileSync(path.join(root, 'lib/inbound-mail/inboundStatusUpdater.ts'), 'utf8')
    expect(updater).not.toMatch(/updateBusinessStatusFromInbound|classifyProductionInboundDecision|updateMeteringPermissionFromZ14/)
    expect(fs.existsSync(path.join(root, 'lib/ediel/inbound/productionInboundDecisionEngine.ts'))).toBe(false)
  })
})
