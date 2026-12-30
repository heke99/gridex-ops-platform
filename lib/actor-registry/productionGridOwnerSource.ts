import { XMLParser } from 'fast-xml-parser'
import type { ActorRegistryRoute, ParsedActorRegistryActor } from '@/lib/actor-registry/types'

const testParties = new Set(['91100', '91109', '91999', '123456', '65999'])
const testName = /(?:^|[^\p{L}\p{N}])(?:dummy|test(?:aktör|bolag|företag|leverantör|mottagare|nätägare|system)?|systemtest|fiktiv)(?:$|[^\p{L}\p{N}])/iu

/** Only for production business choices, never test-system acknowledgements. */
export function isProductionTestActor(edielId?: string | null, name?: string | null): boolean {
  return testParties.has(edielId?.trim() ?? '') || !!name && testName.test(name.normalize('NFKC'))
}

export type GridOwnerSourceHold =
  | 'test_actor' | 'invalid_id' | 'missing_actor' | 'gas_only' | 'unknown_market'
  | 'ambiguous_actor' | 'unknown_identity' | 'grid_owner_role_missing'
  | 'missing_route' | 'ambiguous_route' | 'incomplete_source' | 'identity_mismatch'
  | 'mandate_required' | 'route_unverified' | 'invalid_address' | 'test_address'

export type ProductionGridOwnerSource =
  | { status: 'candidate'; route: ActorRegistryRoute }
  | { status: 'held'; reason: GridOwnerSourceHold }

function held(reason: GridOwnerSourceHold): ProductionGridOwnerSource {
  return { status: 'held', reason }
}

/** The parser omits an incomplete EDIFACTDetails element. Do not select
 * its apparently valid sibling just because the incomplete one was omitted. */
function hasSourceIssue(actor: ParsedActorRegistryActor, family: string): boolean {
  const diagnostics = actor.raw?.registryDiagnostics
  if (!Array.isArray(diagnostics)) return true
  return diagnostics.some(issue =>
    issue?.code !== 'actor_registry_declared_route_source_required' ||
    typeof issue.declaredFamily !== 'string' || !issue.declaredFamily.trim() ||
    issue.declaredFamily.toUpperCase() === family)
}

// The shared parser defaults unrecognised values to production. Only an
// omitted environment or an explicit production declaration is usable here.
function consistentEnvironment(route: ActorRegistryRoute) {
  const fragment = route.metadata?.sourceFragment
  if (typeof fragment !== 'string') return false
  try {
    const parsed = new XMLParser({ignoreAttributes:false,parseTagValue:false,parseAttributeValue:false,
      processEntities:false,htmlEntities:false,removeNSPrefix:true,maxNestedTags:32}).parse(fragment)
    const [details] = Object.values(parsed)
    if (!details || typeof details !== 'object' || Array.isArray(details)) return false
    const declarations = Object.entries(details).filter(([key]) => /^(?:@_)?env(?:ironment)?$/i.test(key))
    if (!declarations.length) return route.environment === 'production'
    if (declarations.length !== 1 || typeof declarations[0][1] !== 'string') return false
    const declared = declarations[0][1].trim().toLowerCase()
    return route.environment === 'production' ? declared === 'production' : ['test','t','qa'].includes(declared)
  } catch { return false }
}

/**
 * Assess one family against the full, unfiltered parse of ONE companies.xml.
 * A candidate still needs the approved current file, company and route
 * permissions, certificate checks, and all existing production gates.
 */
export function assessProductionGridOwnerSource(
  actors: readonly ParsedActorRegistryActor[],
  edielId: string,
  family: 'PRODAT' | 'UTILTS',
): ProductionGridOwnerSource {
  if (isProductionTestActor(edielId)) return held('test_actor')
  if (!/^[0-9]{5}$/.test(edielId)) return held('invalid_id')
  const rows = actors.filter(actor => actor.edielId === edielId)
  if (!rows.length) return held('missing_actor')
  if (rows.some(actor => actor.market !== 'EL' && actor.market !== 'GAS')) return held('unknown_market')
  const electricity = rows.filter(actor => actor.market === 'EL')
  if (!electricity.length) return held('gas_only')
  if (electricity.length !== 1) return held('ambiguous_actor')
  const actor = electricity[0]
  if (isProductionTestActor(edielId, actor.name) || isProductionTestActor(edielId, actor.legalName)) return held('test_actor')
  if (actor.countryCode !== 'SE' || !actor.name?.trim()) return held('unknown_identity')
  if (!actor.roles.includes('grid_owner')) return held('grid_owner_role_missing')
  if (actor.routes.some(route => route.messageFamily === family && !consistentEnvironment(route))) return held('route_unverified')
  const routes = actor.routes.filter(route => route.environment === 'production' && route.messageFamily === family)
  if (!routes.length) return held('missing_route')
  if (routes.length !== 1) return held('ambiguous_route')
  if (hasSourceIssue(actor, family)) return held('incomplete_source')

  const route = routes[0]
  if (isProductionTestActor(route.partyId) || isProductionTestActor(route.interchangePartyId)) return held('test_actor')
  if (route.market !== 'EL' || route.partyId !== edielId || !route.interchangePartyId?.trim()) return held('identity_mismatch')
  if (route.interchangePartyId !== edielId || route.metadata?.representation_requires_mandate === true) return held('mandate_required')
  if (route.status !== 'active' || route.isVerified !== true) return held('route_unverified')
  const address = route.communicationAddress ?? ''
  if (route.communicationType?.toUpperCase() !== 'SMTP' || !/^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/.test(address)) return held('invalid_address')
  if (address.toLowerCase().endsWith('@ediel.se')) return held('test_address')
  return { status: 'candidate', route }
}
