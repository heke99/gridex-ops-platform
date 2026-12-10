// The database binds a technical expectation plan's sourceTrace to the document
// name of the guide scope in the published projection
// (gridex_ediel_transport.technical_expectation_editions) and rejects every
// other name with ediel_technical_expectation_source_trace_required. The plan's
// sourceTrace comes from the guide registry in TypeScript. A guide document
// renamed in the registry without a new projection migration therefore stops
// every outbound business message of that family in the native chain
// (the Z05 supplier suite on the combined step 4 train, PR #1362).
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { canonicalRegisteredEdielGuideScopes } from '@/lib/ediel/rulebook/canonicalEdielFacade'
import { frozenEdielGuideMatchesRegistered, resolveAuthoritativeEdielGuide } from '@/lib/ediel/rulebook/guideRegistry'

type Scope = { family: string; guideVersion: string; guideRevision: string | null; canonicalGuideRevision: string; documentName: string }

const MIGRATIONS = path.resolve(__dirname, '..', 'supabase', 'migrations')
const BLOCK = /-- BEGIN CANONICAL TECHNICAL EXPECTATION PROJECTION\n[\s\S]*?\(SELECT '((?:[^']|'')*)'::jsonb value\)/g

function latestPublishedScopes(): { file: string; scopes: Scope[] } {
  let latest: { file: string; scopes: Scope[] } | null = null
  for (const file of readdirSync(MIGRATIONS).filter((name) => /^\d{14}_.+\.sql$/.test(name)).sort()) {
    const text = readFileSync(path.join(MIGRATIONS, file), 'utf8')
    for (const match of text.matchAll(BLOCK)) {
      const edition = JSON.parse(match[1].replaceAll("''", "'")) as { projection: { scopes: Scope[] } }
      latest = { file, scopes: edition.projection.scopes }
    }
  }
  if (!latest) throw new Error('no published technical expectation projection')
  return latest
}

describe('guide document names in the registry and in the published projection', () => {
  it('every published guide scope has the same document name in the registry', () => {
    const published = latestPublishedScopes()
    expect(published.scopes.length).toBeGreaterThan(0)
    const registered = canonicalRegisteredEdielGuideScopes() as readonly Scope[]
    for (const scope of published.scopes) {
      const current = registered.filter((candidate) => candidate.family === scope.family && candidate.canonicalGuideRevision === scope.canonicalGuideRevision)
      expect(current.map((candidate) => candidate.documentName), `${published.file}: ${scope.family} ${scope.canonicalGuideRevision}`).toEqual([scope.documentName])
    }
  })
})

// The national header's source edition (gridex_ediel_common_header.source_editions) freezes the
// PRODAT guide. A negative APERAK for a common-header rejection is only built when that frozen
// guide is the registered one; otherwise the processor stops with
// canonical_common_header_ack_validation_required (Z04C prohibited-effects suite, field 223).
describe('the frozen PRODAT guide of the published common-header source edition', () => {
  const HEADER = /INSERT INTO gridex_ediel_common_header\.source_editions SELECT value->>'sourceVersion',value FROM\(SELECT '((?:[^']|'')*)'::jsonb value\) edition;/g
  function latestFrozenGuide(): Record<string, unknown> {
    let guide: Record<string, unknown> | null = null
    for (const file of readdirSync(MIGRATIONS).filter((name) => /^\d{14}_.+\.sql$/.test(name)).sort()) {
      for (const match of readFileSync(path.join(MIGRATIONS, file), 'utf8').matchAll(HEADER)) {
        const edition = JSON.parse(match[1].replaceAll("''", "'")) as { catalog: { guides: Record<string, unknown>[] } }
        guide = edition.catalog.guides[0]
      }
    }
    if (!guide) throw new Error('no published common-header source edition')
    return guide
  }
  const registered = (referenceDate: string) => ({ ...resolveAuthoritativeEdielGuide({ family: 'PRODAT', referenceDate }), family: 'PRODAT' })

  it('matches the registered guide today and until the registered end date', () => {
    const frozen = latestFrozenGuide()
    expect(frozenEdielGuideMatchesRegistered(registered('2026-12-10'), frozen, '2026-12-10')).toBe(true)
    expect(frozenEdielGuideMatchesRegistered(registered('2027-03-31'), frozen, '2027-03-31')).toBe(true)
  })

  it('does not match after the registered end date, with another frozen end date, or with any other difference', () => {
    const frozen = latestFrozenGuide(), current = registered('2026-12-10')
    expect(frozenEdielGuideMatchesRegistered(current, frozen, '2027-04-01')).toBe(false)
    expect(frozenEdielGuideMatchesRegistered(registered('2027-04-01'), frozen, '2027-04-01')).toBe(false)
    expect(frozenEdielGuideMatchesRegistered(current, { ...frozen, effectiveTo: '2026-12-31' }, '2026-12-10')).toBe(false)
    expect(frozenEdielGuideMatchesRegistered(current, { ...frozen, documentName: 'annat' }, '2026-12-10')).toBe(false)
    expect(frozenEdielGuideMatchesRegistered(current, { ...frozen, extra: 1 }, '2026-12-10')).toBe(false)
    expect(frozenEdielGuideMatchesRegistered(current, frozen, 'inte-ett-datum')).toBe(false)
  })
})
