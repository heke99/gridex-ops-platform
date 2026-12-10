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
