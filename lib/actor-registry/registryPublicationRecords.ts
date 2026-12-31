import 'server-only'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { z } from 'zod'
import { holdAmbiguousSecondaryIdentifiers, xmlRegistryOrgNumber } from './importActorRegistry'
import { applyActorImportRoleScope } from './importRoleScope'
import { parseActorRegistryXml } from './parseActorRegistryXml'
import { assessProductionGridOwnerSource } from './productionGridOwnerSource'
import { buildRegistryFileReview, type RegistryReviewPlan, type registryReviewSnapshot } from './registryFileReview'
import type { ParsedActorRegistryActor } from './types'

type Snapshot = z.infer<typeof registryReviewSnapshot>

// Only for the private publication transaction. This is NOT a send permission.
// Original fragments remain necessary for route_source_v1. Never log the result.
// SQL must independently lock and compare the decision, byte archive, complete
// write set and current snapshot, including exclusions, before changing anything.
export function reviewedElectricityRecords(
  archive: { bytes: Buffer; sourceSha256: string; snapshotSha256: string; plan: RegistryReviewPlan },
  current: Snapshot,
) {
  if (archive.snapshotSha256 !== current.snapshotHash ||
      createHash('sha256').update(archive.bytes).digest('hex') !== archive.sourceSha256) {
    throw Error('registry_publication_source_changed')
  }
  const source = parseActorRegistryXml(new TextDecoder('utf-8', { fatal: true }).decode(archive.bytes))
  const review = buildRegistryFileReview(source, current)
  const plan = review.publication
  if (!plan || !isDeepStrictEqual(review, archive.plan)) throw Error('registry_publication_plan_changed')

  // Resolve secondary identifier collisions across the entire file before
  // selecting EL. A second claimant in GAS must still withhold the identifier.
  const { actors: scoped } = applyActorImportRoleScope(holdAmbiguousSecondaryIdentifiers(source))
  const records: ParsedActorRegistryActor[] = []
  const candidates = plan.entries.filter(e => e.status === 'candidate')
  for (const id of new Set(candidates.map(e => e.edielId))) {
    const matches = scoped.filter(a => a.edielId === id && a.market === 'EL')
    const actor = matches[0]
    const roles = candidates.filter(e => e.edielId === id).map(e => e.role)
    if (matches.length !== 1 || actor.countryCode !== 'SE' || !actor.raw.sourceFragment ||
        roles.some(role => !actor.roles.includes(role))) throw Error('registry_publication_party_changed')

    // Filtering GAS must not hide a second legal identity from the
    // importer's cross-market organisation-number check.
    for (const other of source.filter(a => a.edielId === id && a.market === 'GAS')) {
      const otherOrg = xmlRegistryOrgNumber(other.orgNumber ?? null, other.raw.declaredOrgNumber, null)
      if (other.countryCode !== actor.countryCode || !actor.orgNumber || otherOrg.value !== actor.orgNumber) {
        throw Error('registry_publication_market_identity_conflict')
      }
    }
    const existing = current.actors.filter(a => a.edielId === id)
    const org = xmlRegistryOrgNumber(actor.orgNumber ?? null, actor.raw.declaredOrgNumber, existing[0]?.orgNumber)
    if (existing.length > 1 || org.conflict || (existing[0]?.orgNumber && !org.value)) {
      throw Error('registry_publication_identity_changed')
    }
    const routes = plan.routes.filter(r => r.edielId === id && r.status === 'candidate').map(r => {
      const match = assessProductionGridOwnerSource(source, id, r.family)
      if (!roles.includes('grid_owner') || match.status !== 'candidate' || !match.route.metadata?.sourceFragment) {
        throw Error('registry_publication_route_changed')
      }
      return match.route
    })
    // No browser-provided normalized fields, raw control flags, legacy TXT
    // defaults, certificates, or unreviewed routes for other roles.
    records.push({
      edielId: id, market: 'EL', countryCode: 'SE', name: actor.name, legalName: actor.legalName,
      orgNumber: org.value, eic: actor.eic, svkId: actor.svkId, roles, routes, certificates: [],
      raw: actor.raw,
    })
  }
  if (!records.some(a => a.routes.some(r => r.messageFamily === 'PRODAT'))) {
    throw Error('registry_publication_no_owner_routes')
  }
  return { records, review }
}
