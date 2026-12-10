// Steg 6: regelregistrets genererade filer spåras bara till routes som når fältkraven
// (lib/ediel/rulebook/faltkrav.ts) enligt importgrafen, aldrig till alla routes.
import { createRequire } from 'node:module'
import path from 'node:path'
import picomatch from 'picomatch'
import { describe, expect, it } from 'vitest'
import nextConfig from '../next.config'

const tracing = createRequire(import.meta.url)(path.resolve('scripts/ediel-rule-route-tracing.cjs')) as {
  GENERATED_GLOB: string
  routesReachingFaltkrav: () => string[]
  check: () => string[]
}

const includes = nextConfig.outputFileTracingIncludes ?? {}
const ruleKeys = Object.entries(includes).filter(([, files]) => files.includes(tracing.GENERATED_GLOB)).map(([key]) => key)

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
