import { createHash } from 'node:crypto'
import type { z } from 'zod'
import type { registryReviewSnapshot } from './registryFileReview'
import type { ActorRegistryRoute, ParsedActorRegistryActor } from './types'
import { cleanString, normalizeName, normalizeOrgNumber, normalizeRole } from './normalizeActor'
import { ACTOR_IMPORT_ROLE_SCOPE } from './importRoleScope'
import { assessProductionGridOwnerSource, isProductionTestActor } from './productionGridOwnerSource'

type Snapshot = z.infer<typeof registryReviewSnapshot>
type Entry = {
  edielId:string
  role:'grid_owner'|'electricity_supplier'|'balance_responsible'
  status:'held'|'candidate'
  reasons:string[]
}
type Route = {
  edielId:string
  family:'PRODAT'|'UTILTS'
  status:'held'|'candidate'
  reason:string|null
  routeSha256:string|null
}

export type RegistryPublicationPlan = { version:1; entries:Entry[]; routes:Route[] }

function registeredRole(role:string) {
  return role==='balance_responsible_party' ? 'balance_responsible' : normalizeRole(role)
}

// The parser also supplies normalized digits. A discarded letter in the
// original number must not turn a different legal party into a match.
function nonNumericIdentity(number:string|null) {
  return number!==null && /[^0-9 -]/.test(number)
}

function specialParty(role:unknown) {
  return typeof role==='string' && ['test_counterparty','ediel_portal'].includes(role.trim().toLowerCase().replace(/[ -]+/g,'_'))
}

// Bind all delivery fields to this party and family. Equal shared mailboxes
// cannot stand in for another legal recipient. Never return addresses to a log.
function routeDigest(id:string,route:ActorRegistryRoute) {
  return createHash('sha256').update(JSON.stringify([
    'gridex/registry-route/v1',id,route.market,route.environment,route.messageFamily,route.communicationType,
    route.communicationAddress,route.subaddress ?? null,route.partyId,route.partyIdQualifier,route.partyIdResponsible,
    route.interchangePartyId,route.interchangeIdQualifier,route.applicationReference,route.ediCharset,route.ediSyntax,
  ])).digest('hex')
}

// Evaluate the whole source before filtering. The application must compare
// this plan against the immutable file decision under the register locks.
// A candidate still requires separate route, role, trust and dispatch checks.
export function buildRegistryPublicationPlan(
  source:readonly ParsedActorRegistryActor[], snapshot:Snapshot,
):RegistryPublicationPlan {
  const electricity=source.filter(a=>a.market==='EL')
  if (!electricity.length) throw Error('registry_publication_electricity_required')
  if (!electricity.some(a=>a.edielId && /^[0-9]{5}$/.test(a.edielId) &&
      !isProductionTestActor(a.edielId,a.name) && !isProductionTestActor(a.edielId,a.legalName) &&
      a.roles.some(r=>ACTOR_IMPORT_ROLE_SCOPE.includes(r)))) throw Error('registry_publication_identified_actor_required')

  const shared=snapshot.gridOwners.filter(o=>o.company_id===null && o.environment==='production')
  const ids=new Set([...electricity,...snapshot.actors].map(a=>a.edielId))
  for (const owner of shared) ids.add(owner.ediel_id)
  const entries:Entry[]=[], routes:Route[]=[]
  const cardIds=new Map<string,Set<string>>()
  for (const a of snapshot.actors) {
    const known=cardIds.get(a.actorId) ?? new Set<string>()
    known.add(a.edielId)
    cardIds.set(a.actorId,known)
  }
  for (const edielId of [...ids].filter((id):id is string=>!!id?.trim()).sort()) {
    const prior=snapshot.actors.filter(a=>a.edielId===edielId)
    const owners=shared.filter(o=>o.ediel_id===edielId)
    const rows=source.filter(a=>a.edielId===edielId)
    const el=rows.filter(a=>a.market==='EL')
    const roles=new Set([...prior,...el].flatMap(a=>a.roles.map(registeredRole)))
    if (owners.length) roles.add('grid_owner')
    const reasons:string[]=[]
    if (isProductionTestActor(edielId) ||
        prior.some(a=>a.roles.some(specialParty)) ||
        el.some(a=>a.roles.some(specialParty) || (Array.isArray(a.raw.originalRoles) && a.raw.originalRoles.some(specialParty))) ||
        [...el,...prior].some(a=>isProductionTestActor(edielId,a.name) || isProductionTestActor(edielId,a.legalName)) ||
        owners.some(o=>isProductionTestActor(edielId,o.name))) reasons.push('test_actor')
    if (!/^[0-9]{5}$/.test(edielId)) reasons.push('invalid_id')
    if (rows.some(a=>a.market!=='EL' && a.market!=='GAS')) reasons.push('unknown_market')
    if (!el.length) reasons.push(rows.some(a=>a.market==='GAS')?'gas_only':'missing_actor')
    if (el.length>1 || prior.length>1 || prior.some(a=>cardIds.get(a.actorId)?.size!==1)) reasons.push('ambiguous_actor')
    const actor=el.length===1 ? el[0] : null
    if (actor) {
      if (actor.countryCode!=='SE' || !actor.name.trim() || actor.name===edielId) reasons.push('unknown_identity')
      if (prior.some(a=>a.market && a.market!=='EL')) reasons.push('market_changed')
      const declared=cleanString(actor.raw.declaredOrgNumber) ?? cleanString(actor.orgNumber)
      if (nonNumericIdentity(declared) || normalizeOrgNumber(declared)!==actor.orgNumber ||
          prior.some(a=>nonNumericIdentity(a.orgNumber) || (a.orgNumber && normalizeOrgNumber(a.orgNumber)!==actor.orgNumber) ||
          (a.legalName && normalizeName(a.legalName)!==normalizeName(actor.legalName ?? actor.name)))) reasons.push('legal_identity_changed')
    }
    for (const role of ['grid_owner','electricity_supplier','balance_responsible'] as const) {
      if (!roles.has(role)) continue
      const holds=[...reasons]
      if (actor && !actor.roles.includes(role)) holds.push('role_missing')
      if (role==='grid_owner') {
        if (owners.length>1) holds.push('duplicate_owner')
        if (owners.some(o=>o.is_active===false)) holds.push('inactive_owner')
        if (actor && owners.some(o=>nonNumericIdentity(o.org_number) || (o.org_number && normalizeOrgNumber(o.org_number)!==actor.orgNumber))) holds.push('owner_identity_changed')
      }
      entries.push({edielId,role,status:holds.length?'held':'candidate',reasons:holds})
      if (role!=='grid_owner') continue
      for (const family of ['PRODAT','UTILTS'] as const) {
        const match=assessProductionGridOwnerSource(source,edielId,family)
        if (holds.length || match.status==='held') {
          routes.push({edielId,family,status:'held',reason:holds[0] ?? (match.status==='held'?match.reason:'unverified'),routeSha256:null})
        } else {
          routes.push({edielId,family,status:'candidate',reason:null,routeSha256:routeDigest(edielId,match.route)})
        }
      }
    }
  }
  return {version:1,entries,routes}
}
