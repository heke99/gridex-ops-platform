// Steg 6: regelregistrets genererade filer spåras bara till routes som når fältkraven
// (lib/ediel/rulebook/faltkrav.ts) enligt importgrafen, aldrig till alla routes.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import nextConfig from '../next.config'

// picomatch har inga typdeklarationer i projektet; samma modul som Next använder för spårningsglobbar.
const picomatch = createRequire(import.meta.url)('picomatch') as (glob: string | readonly string[], options?: Record<string, unknown>) => (candidate: string) => boolean

const tracing = createRequire(import.meta.url)(path.resolve('scripts/ediel-rule-route-tracing.cjs')) as {
  GENERATED_GLOB: string
  FALT_GLOBS: string[]
  routesReachingFaltkrav: () => string[]
  check: () => string[]
}

const includes = nextConfig.outputFileTracingIncludes ?? {}
const traces = (files: string[]) => files.includes(tracing.GENERATED_GLOB) || tracing.FALT_GLOBS.every((g) => files.includes(g))
const ruleKeys = Object.entries(includes).filter(([, files]) => traces(files)).map(([key]) => key)
const fullKeys = Object.entries(includes).filter(([, files]) => files.includes(tracing.GENERATED_GLOB)).map(([key]) => key)

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return name === 'node_modules' || name === '__tests__' ? [] : sourceFiles(full)
    return /\.(ts|tsx)$/.test(name) && !/\.test\./.test(name) ? [full] : []
  })
}

describe('spårning av regelfilerna', () => {
  it('listan över routes är importgrafens', () => {
    expect(tracing.check()).toEqual([])
  })

  it('varje route som når faltkrav.ts får regelfilerna', () => {
    const routes = tracing.routesReachingFaltkrav()
    expect(routes.length).toBeGreaterThan(0)
    const matchers = ruleKeys.map((key) => picomatch(key, { dot: true }))
    expect(routes.filter((route) => !matchers.some((match) => match(route)))).toEqual([])
  })

  it('bara regelkatalogen i admin får alla genererade filer; övriga får falt.*.json och index.json', () => {
    expect(fullKeys).toEqual(['/admin/ediel/**'])
    expect(tracing.FALT_GLOBS).toEqual(['./lib/ediel/rules/generated/falt.*.json', './lib/ediel/rules/generated/index.json'])
    const falt = Object.entries(includes).filter(([key, files]) => key !== '/admin/ediel/**' && traces(files))
    expect(falt.length).toBeGreaterThan(100)
    for (const [key, files] of falt) expect(files, key).not.toContain(tracing.GENERATED_GLOB)
  })

  it('utanför registret läser bara faltkrav.ts genererade regler; övriga rulesForStage läser handskrivna', () => {
    const offenders: string[] = []
    for (const file of [...sourceFiles('lib'), ...sourceFiles('app')]) {
      const rel = path.relative(process.cwd(), file).replaceAll('\\', '/')
      if (rel.startsWith('lib/ediel/rules/') || rel === 'lib/ediel/rulebook/faltkrav.ts') continue
      const text = readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, '')
      for (const call of text.matchAll(/\brulesForStage\(([^)]*)\)/g)) if (!call[1].includes("ursprung: 'handskriven'")) offenders.push(rel)
      if (/\b(allGeneratedRuleIds|resolveRuleAlias|ruleOrigin)\(/.test(text)) offenders.push(rel)
    }
    expect(offenders).toEqual([])
  })

  it('ingen route-glob spårar regelfilerna till alla routes', () => {
    for (const key of ruleKeys) {
      expect(picomatch(key, { dot: true })('/login'), key).toBe(false)
      expect(picomatch(key, { dot: true })('/'), key).toBe(false)
    }
  })

  it('en dynamisk route-sökväg matchar sin egen nyckel bokstavligt', () => {
    const route = '/api/internal/contracts/[contractId]/price-addenda'
    expect(tracing.routesReachingFaltkrav()).toContain(route)
    expect(ruleKeys.some((key) => picomatch(key, { dot: true })(route))).toBe(true)
  })

  it('arbetarfilerna för e-postinläsningen finns kvar bredvid regelfilerna', () => {
    expect(includes['/api/webhooks/manual-inbound']).toContain('./lib/inbound-mail/manualMailDocumentParserWorker.cjs')
    expect(includes['/api/internal/manual-inbound/cron']).toContain('./lib/inbound-mail/manualMailDocumentParserWorker.cjs')
  })
})
