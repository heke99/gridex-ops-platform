import { z } from 'zod'
import { buildRegistryPublicationPlan } from './registryPublicationPlan'
import { applyActorImportRoleScope } from './importRoleScope'
import { planGridOwnerReconciliation } from './gridOwnerReconciliation'
import { normalizeOrgNumber, normalizeRole } from './normalizeActor'
import { assessProductionGridOwnerSource, isProductionTestActor } from './productionGridOwnerSource'
import type { ParsedActorRegistryActor } from './types'

const text = z.string().nullable()
const route = z.object({
  messageFamily: z.string(), environment: z.string(), applicationReference: text,
  subaddress: text, communicationType: text, communicationAddress: text, partyId: text,
  interchangePartyId: text, partyIdQualifier: text, partyIdResponsible: text,
  interchangeIdQualifier: text, ediCharset: text, ediSyntax: text,
})
const actor = z.object({
  actorId: z.string().min(1), edielId: z.string().min(1), name: z.string(),
  legalName: text, orgNumber: text, svkId: text, eic: text, countryCode: text, market: text,
  roles: z.array(z.string()), routes: z.array(route),
})
export const digest = z.string().regex(/^[a-f0-9]{64}$/)
export const registryReviewSnapshot = z.object({
  snapshotHash: digest,
  actors: z.array(actor),
  unidentified: z.array(z.object({ actorId: z.string().min(1), name: z.string() })),
  gridOwners: z.array(z.object({
    id: z.string().min(1), name: z.string(), company_id: text, ediel_id: text, org_number: text,
    communication_email: text, default_prodat_subaddress: text, default_utilts_subaddress: text,
    is_active: z.boolean().nullable(), verified_for_customer_flow: z.boolean().nullable(), environment: text,
  })),
})

const values = z.record(z.string(),z.string())
const publication = z.strictObject({
  version:z.literal(1),
  entries:z.array(z.strictObject({
    edielId:z.string().min(1), role:z.enum(['grid_owner','electricity_supplier','balance_responsible']),
    status:z.enum(['held','candidate']), reasons:z.array(z.string().min(1)),
  }).refine(e=>(e.status==='held')===(e.reasons.length>0))).min(1),
  routes:z.array(z.strictObject({
    edielId:z.string().min(1), family:z.enum(['PRODAT','UTILTS']), status:z.enum(['held','candidate']),
    reason:z.string().min(1).nullable(), routeSha256:digest.nullable(),
  }).refine(r=>r.status==='held' ? !!r.reason && r.routeSha256===null : r.reason===null && !!r.routeSha256)),
})

export const registryReviewPlan = z.object({
  publication:publication.optional(),
  version: z.literal(1),
  // Earlier private copies remain readable, but cannot supply a new plan.
  roleScope: z.object({
    included:z.int().nonnegative(), outside:z.int().nonnegative(), narrowed:z.int().nonnegative(),
    owners:z.int().nonnegative(), suppliers:z.int().nonnegative(), balancing:z.int().nonnegative(), test:z.int().nonnegative(),
  }).optional(),
  electricity: z.number().int(), gas: z.number().int(), unknownMarket: z.number().int(),
  rows: z.array(z.object({
    id: z.string(), change: z.enum(['new','changed','absent','same','unclear']),
    before: z.array(values), after: z.array(values), changed: z.array(z.string()),
    holds: z.array(z.string()), owner: z.boolean(),
  })),
  owners: z.array(z.object({ id: z.string(), name: z.string(), change: z.string(), before: values, after: values })),
  flags: z.array(z.object({ id: text, name: z.string(), reason: z.string() })),
})
export type RegistryReviewPlan = z.infer<typeof registryReviewPlan>
type ReviewRow = RegistryReviewPlan['rows'][number]
type Snapshot = z.infer<typeof registryReviewSnapshot>
type Source = ParsedActorRegistryActor | z.infer<typeof actor>

function roleNames(item: Source) {
  const raw = 'raw' in item && Array.isArray(item.raw.originalRoles) ? item.raw.originalRoles : item.roles
  // The legacy register contains both canonical roles and portal codes.
  return Array.from(new Set(raw.filter(r => r && r !== 'other').map(r => {
    const role = normalizeRole(r)
    return role === 'other' ? String(r) : role
  }))).sort().join(', ')
}

function legalNumber(item: Source) {
  const value = 'raw' in item && typeof item.raw.declaredOrgNumber === 'string'
    ? item.raw.declaredOrgNumber : item.orgNumber
  return value && /[^0-9 -]/.test(value) ? value : normalizeOrgNumber(value) ?? ''
}

function projection(item: Source) {
  const result: Record<string,string> = {
    Namn: item.name,
    // The existing XML import uses the display name only when LegalName is absent.
    'Juridiskt namn': item.legalName ?? ('raw' in item ? item.name : ''),
    Organisationsnummer: legalNumber(item),
    Marknad: item.market ?? '', Land: item.countryCode ?? '', Roller: roleNames(item), 'Svk-id': item.svkId ?? '', EIC: item.eic ?? '',
  }
  for (const family of new Set(item.routes.map(r => r.messageFamily))) {
    result['Väg ' + family] = item.routes.filter(r => r.messageFamily === family && r.environment === 'production')
      .map(r => JSON.stringify([r.communicationType, r.communicationAddress, r.subaddress || null,
        r.interchangePartyId, r.interchangeIdQualifier, r.partyId, r.partyIdQualifier, r.partyIdResponsible,
        r.ediCharset, r.ediSyntax, r.applicationReference || null])).sort().join('\n')
  }
  return result
}

function group<T extends Source>(items: T[]) {
  const groups = new Map<string,T[]>()
  for (const item of items) {
    if (!item.edielId) continue
    const list = groups.get(item.edielId) ?? []
    list.push(item)
    groups.set(item.edielId,list)
  }
  return groups
}

export function buildRegistryFileReview(source: ParsedActorRegistryActor[], snapshot: Snapshot): RegistryReviewPlan {
  const electricity = source.filter(a => a.market === 'EL')
  if (!electricity.length) throw Error('registry_review_electricity_required')
  const current = group(snapshot.actors)
  const incoming = group(electricity)
  const multipleIds = new Set<string>()
  const seen = new Set<string>()
  for (const row of snapshot.actors) {
    if (seen.has(row.actorId)) multipleIds.add(row.actorId)
    seen.add(row.actorId)
  }
  const rows: ReviewRow[] = []
  for (const id of [...new Set([...current.keys(),...incoming.keys()])].sort()) {
    const old = current.get(id) ?? [], next = incoming.get(id) ?? []
    const before = old.map(projection), after = next.map(projection)
    const ambiguous = old.length > 1 || next.length > 1
    const changed = before.length === 1 && after.length === 1
      ? [...new Set([...Object.keys(before[0]),...Object.keys(after[0])])]
          .filter(key => !(key === 'Marknad' && !before[0].Marknad) &&
            (before[0][key] ?? '') !== (after[0][key] ?? '')) : []
    const change = ambiguous ? 'unclear' : !next.length ? 'absent' : !old.length ? 'new' : changed.length ? 'changed' : 'same'
    const holds: string[] = []
    if (old.some(r=>!r.market)) holds.push('Tidigare marknad saknar källbevis')
    if (old.some(r=>r.market && r.market !== 'EL') && next.length) holds.push('Annan marknad i registret')
    if (next.some(r=>!Array.isArray(r.raw.registryDiagnostics) || r.raw.registryDiagnostics.length))
      holds.push('Kontrollera ofullständiga eller motstridiga källuppgifter')
    if (ambiguous) holds.push('Flera rader med samma id')
    if (old.some(r => multipleIds.has(r.actorId))) holds.push('Flera id på samma aktörskort')
    if (isProductionTestActor(id) || [...old,...next].some(r => isProductionTestActor(id,r.name) || isProductionTestActor(id,r.legalName))) holds.push('Testpost')
    if (!next.length) holds.push(source.some(a => a.edielId === id && a.market === 'GAS') ? 'Finns enbart i gasdelen' : 'Saknas i eldelen')
    if (changed.includes('Organisationsnummer') || changed.includes('Juridiskt namn')) holds.push('Kontrollera juridisk identitet')
    const owner = [...old,...next].some(r => r.roles.some(role => normalizeRole(role) === 'grid_owner'))
    if (owner) for (const family of ['PRODAT','UTILTS'] as const) {
      const result = assessProductionGridOwnerSource(source,id,family)
      if (result.status === 'held') holds.push(family + ' · ' + result.reason)
    }
    rows.push({ id, change, before, after, changed, holds, owner })
  }
  for (const item of snapshot.unidentified) {
    rows.push({ id: '', change:'unclear', before:[{ Namn:item.name }], after:[], changed:[],
      holds:['Aktörskort utan Ediel-id'],owner:false })
  }
  for (const item of source.filter(a => (!a.edielId && a.market === 'EL') || !a.market)) {
    rows.push({ id:item.edielId ?? '',change:'unclear',before:[],after:[projection(item)],changed:[],
      holds:[item.market ? 'Ediel-id saknas' : 'Oklar marknad'],owner:false })
  }
  // Report the existing reconciliation proposals, including warnings. Never
  // apply a patch here. Other tenants' rows participate only in collision checks.
  const proposal = planGridOwnerReconciliation({
    sourceKind:'companies_xml', actors:source,
    gridOwners:snapshot.gridOwners.filter(g => g.environment === 'production'),
  })
  const fields = (patch: Record<string,string | null | undefined>) =>
    Object.fromEntries(Object.entries(patch).map(([k,v]) => [k,v ?? '']))
  const flags: RegistryReviewPlan['flags'] = proposal.flags.map(f => ({id:f.edielId,name:f.name,reason:f.code}))
  const unique = (id: string, name: string) => {
    const row = rows.find(r => r.id === id)
    if (row && row.change !== 'unclear' && row.after.length === 1 &&
        !row.holds.includes('Testpost') && !row.holds.includes('Flera id på samma aktörskort') &&
        !source.some(a => a.edielId === id && !a.market)) return true
    flags.push({id,name,reason:'Posten kräver separat kontroll innan något kan föreslås'})
    return false
  }
  const owners: RegistryReviewPlan['owners'] = proposal.updates.filter(u => {
    if (u.matchedBy === 'ediel_id') return unique(u.edielId,u.name)
    flags.push({id:null,name:u.name,reason:'Ediel-id saknas. Kontrollera identiteten manuellt.'})
    return false
  }).map(u => ({
    id:u.edielId,name:u.name,change:'Ändring',before:fields(u.before),after:fields(u.patch),
  }))
  for (const {row,name,edielId} of proposal.creates) if (unique(edielId,name)) owners.push({
    id:edielId,name,change:'Ny',before:{},after:fields({org_number:row.org_number,
      communication_email:row.communication_email,default_prodat_subaddress:row.default_prodat_subaddress,
      default_utilts_subaddress:row.default_utilts_subaddress}),
  })
  for (const owner of owners) {
    const row = rows.find(row => row.id === owner.id)
    for (const hold of row?.holds ?? ['Aktören kan inte kopplas till registret']) {
      if (hold === 'Tidigare marknad saknar källbevis') continue // Shown once on the actor card
      flags.push({ id:owner.id, name:owner.name, reason:hold })
    }
  }
  const gas = source.filter(a => a.market === 'GAS').length
  // Count rows before qualification. The role filter can include a test
  // identity, so these numbers must never be treated as an allow-list.
  const { actors, scope } = applyActorImportRoleScope(electricity)
  const roleScope = {
    included:scope.inScope, outside:scope.outOfScopeCount, narrowed:scope.narrowedCount,
    owners:actors.filter(a=>a.roles.includes('grid_owner')).length,
    suppliers:actors.filter(a=>a.roles.includes('electricity_supplier')).length,
    balancing:actors.filter(a=>a.roles.includes('balance_responsible')).length,
    test:actors.filter(a=>isProductionTestActor(a.edielId,a.name) || isProductionTestActor(a.edielId,a.legalName)).length,
  }
  // Read-only previews remain useful for rejected, test-only and out-of-scope files.
  // Never authorize one of these to close every entry in an existing register.
  let proposalForPublication
  try {
    proposalForPublication=buildRegistryPublicationPlan(source,snapshot)
  } catch (error) {
    if (!(error instanceof Error && error.message==='registry_publication_identified_actor_required')) throw error
  }
  return registryReviewPlan.parse({
    ...(proposalForPublication ? {publication:proposalForPublication} : {}),
    roleScope,
    version:1,electricity:electricity.length,gas,unknownMarket:source.length-electricity.length-gas,rows,
    owners,
    flags,
  })
}
