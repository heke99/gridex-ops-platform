import { createHash } from 'node:crypto'
import { EDIEL_RULE_EDITION_PUBLISHED } from '@/lib/ediel/ruleEditionPublished.generated'

/**
 * Förmågefingeravtrycket (rättningsplanen steg 4). Grindbeviset binds till vad
 * som faktiskt avgör Ediel-förmågan, inte till release-SHA:
 * - editionHash: den publicerade regelutgåvans datahash;
 * - migrationHead: senaste migrering i bygget;
 * - bundleHash: hash av Ediel-källkoden i bygget.
 * Scopets rulepack-hash binds bredvid i SQL (capabilityFingerprint i beroendet).
 * En deploy med samma tre komponenter ger samma fingeravtryck och stoppar inget.
 */
export type EdielCapabilityComponents = {
  editionHash: string
  migrationHead: string
  bundleHash: string
}

const HEX64 = /^[0-9a-f]{64}$/
const MIGRATION_HEAD = /^[0-9]{14}$/
export const EDIEL_CAPABILITY_UNAVAILABLE = 'ediel_capability_fingerprint_unavailable'

export function assertEdielCapabilityComponents(value: EdielCapabilityComponents): EdielCapabilityComponents {
  if (!HEX64.test(value.editionHash) || !HEX64.test(value.bundleHash) || !MIGRATION_HEAD.test(value.migrationHead)) {
    throw new Error(EDIEL_CAPABILITY_UNAVAILABLE)
  }
  return value
}

/** sha256 av komponenterna i kanonisk JSON (sorterade nycklar). Samma formel
 * finns i SQL: gridex_ediel_readiness.capability_fingerprint_v1. */
export function computeEdielCapabilityFingerprint(components: EdielCapabilityComponents): string {
  const c = assertEdielCapabilityComponents(components)
  const canonical = JSON.stringify({ bundleHash: c.bundleHash, editionHash: c.editionHash, migrationHead: c.migrationHead })
  return createHash('sha256').update(canonical, 'utf8').digest('hex')
}

/** Komponenterna för det bygge som körs. Bygget sätter migreringshuvud och
 * bundlehash (next.config.ts); regelutgåvan kommer ur den genererade filen. */
type BuildEnv = { EDIEL_CAPABILITY_MIGRATION_HEAD?: string; EDIEL_CAPABILITY_BUNDLE_HASH?: string }

// Läses med bokstavliga process.env-uttryck så att byggets värden bäddas in.
function buildEnv(): BuildEnv {
  return {
    EDIEL_CAPABILITY_MIGRATION_HEAD: process.env.EDIEL_CAPABILITY_MIGRATION_HEAD,
    EDIEL_CAPABILITY_BUNDLE_HASH: process.env.EDIEL_CAPABILITY_BUNDLE_HASH,
  }
}

export function currentEdielCapabilityComponents(env: BuildEnv = buildEnv()): EdielCapabilityComponents {
  return assertEdielCapabilityComponents({
    editionHash: EDIEL_RULE_EDITION_PUBLISHED.dataHash,
    migrationHead: String(env.EDIEL_CAPABILITY_MIGRATION_HEAD ?? '').trim(),
    bundleHash: String(env.EDIEL_CAPABILITY_BUNDLE_HASH ?? '').trim(),
  })
}

export function currentEdielCapabilityFingerprint(env: BuildEnv = buildEnv()): string {
  return computeEdielCapabilityFingerprint(currentEdielCapabilityComponents(env))
}
