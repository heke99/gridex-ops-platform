const {applyActorImportRoleScope}=require('./importRoleScope'),{normalizeEdielId,normalizeEic,cleanString,normalizeOrgNumber}=require('./normalizeActor')
export function holdAmbiguousSecondaryIdentifiers(actors: ParsedActorRegistryActor[]): ParsedActorRegistryActor[] {
  const owners = { eic: new Map<string, Set<string>>(), svkId: new Map<string, Set<string>>() }
  for (const actor of actors) {
    const edielId = normalizeEdielId(actor.edielId); if (!edielId) continue
    for (const key of ['eic', 'svkId'] as const) {
      const value = key === 'eic' ? normalizeEic(actor.eic) : cleanString(actor.svkId)
      if (value) owners[key].set(value, (owners[key].get(value) ?? new Set()).add(edielId))
    }
  }
  return actors.map(actor => {
    const held: Record<string, string> = {}
    const eic = normalizeEic(actor.eic), svkId = cleanString(actor.svkId)
    if (eic && (owners.eic.get(eic)?.size ?? 0) > 1) held.eic = eic
    if (svkId && (owners.svkId.get(svkId)?.size ?? 0) > 1) held.svkId = svkId
    if (!Object.keys(held).length) return actor
    return { ...actor, ...(held.eic ? { eic: null } : {}), ...(held.svkId ? { svkId: null } : {}), raw: { ...actor.raw, heldAmbiguousSecondaryIdentifiers: held } }
  })
}

/** Admin import scope (owner decision 2026-12-21): hold ambiguous EIC/SvKId on
 * the full source first, then keep grid owners, electricity suppliers and balance responsible parties only.
 * Preview and apply both call this on the same source, so they always agree. */
export function scopeActorRegistryImport(actors: ParsedActorRegistryActor[]): { actors: ParsedActorRegistryActor[]; scope: ActorImportRoleScope } {
  return applyActorImportRoleScope(holdAmbiguousSecondaryIdentifiers(actors))
}
export function xmlRegistryOrgNumber(
  normalized: string | null, declared: unknown, current: string | null | undefined,
): { value: string | null; conflict: boolean } {
  if (current && typeof declared === 'string' && declared === current && normalizeOrgNumber(declared) === normalized) {
    return { value: current, conflict: false }
  }
  // A country prefix or other non-format characters are part of the identity.
  const value = typeof declared === 'string' && /[^0-9 -]/.test(declared)
    && normalizeOrgNumber(declared) === normalized ? declared : normalized
  return { value, conflict: Boolean(current && value && current !== value) }
}
const scalar=(v:unknown)=>v===undefined||v===null||v===''?null:v
const routeKeys=['messageFamily','environment','applicationReference','subaddress','communicationType','communicationAddress','partyId','interchangePartyId','partyIdQualifier','partyIdResponsible','interchangeIdQualifier','ediCharset','ediSyntax']
const route=(v:Record<string,unknown>)=>JSON.stringify(Object.fromEntries(routeKeys.map(key=>[key,key==='environment'?v[key]??'production':scalar(v[key]) ])))
/** Source absence does not order deletion or unverify a manual route. Compare
 * specified source values and route identity/security fields, not import clocks
 * or readiness/metadata flags. Same names/organization numbers do not join. */
export function diffRegistryRecord(incoming:RegistryDiffRecord,current:RegistryDiffRecord):string[]{
 const changed:string[]=[]
 for(const key of ['name','market','countryCode','orgNumber','svkId','eic'] as const)if(scalar(incoming[key])!==null&&scalar(incoming[key])!==scalar(current[key]))changed.push(key)
 if(incoming.legalName&&incoming.legalName!==current.legalName)changed.push('legalName')
 const roles=new Set(current.roles)
 if(incoming.roles.some(role=>!roles.has(role)))changed.push('roles')
 const routes=new Set(current.routes.map(route))
 if(incoming.routes.some(r=>!routes.has(route(r))))changed.push('routes')
 return changed
}
function xmlPreviewRecord(actor: ParsedActorRegistryActor): ActorImportRecord {
  return {
    market: actor.market,
    countryCode:actor.countryCode,
    sourceRecord:actor.raw,
    name: actor.name,
    orgNumber: actor.orgNumber ?? null,
    edielId: actor.edielId ?? null,
    svkId: actor.svkId ?? null,
    eic: actor.eic ?? null,
    roles: actor.roles,
    routes: actor.routes.map(route => ({
      messageFamily: route.messageFamily,
      subaddress: route.subaddress ?? null,
      communicationType: route.communicationType ?? null,
      communicationAddress: route.communicationAddress ?? null,
      ediCharset: route.ediCharset ?? null,
      ediSyntax: route.ediSyntax ?? null,
      partyId: route.partyId ?? null,
      partyIdQualifier: route.partyIdQualifier ?? null,
      partyIdResponsible: route.partyIdResponsible ?? null,
      interchangePartyId: route.interchangePartyId ?? null,
      interchangeIdQualifier: route.interchangeIdQualifier ?? null,
      applicationReference: route.applicationReference,
    })),
  }
}

/** Preview projection of a TXT or CSV record, as before the role scope. */
function buildActorImportPreview(prepared: PreparedActorImport): ActorImportPreviewSummary {
  const { snapshot, records, scope } = prepared
  const summary: ActorImportPreviewSummary = {
    recordsSeen: records.length,
    sourceRecords: scope.sourceRecords,
    importRoleScope: scope,
    newActors: 0,
    existingActors: 0,
    changedActors: 0,
    unchangedActors:0,snapshotHash:snapshot.snapshotHash,changes:[],
    gridOwners: 0,
    electricitySuppliers: 0,
    routesSeen: 0,
    prodatRoutes: 0,
    utiltsRoutes: 0,
    missingEdielId: 0,
    missingRoutes: 0,
    conflicts: 0,
    safeAutoUpdateFields: ['namn', 'org.nr', 'identifierare', 'importkälla', 'nya ej verifierade routes'],
    protectedManualFields: ['verifieringsstatus', 'auto_send_allowed', 'manuellt verifierade routes', 'mottagarcertifikat', 'kundflödes-synlighet'],
    issues: [],
  }

  for (const record of records) {
    const sourceDiagnostics = record.sourceRecord?.registryDiagnostics
    if (Array.isArray(sourceDiagnostics)) for (const diagnostic of sourceDiagnostics) {
      if (!diagnostic || typeof diagnostic !== 'object' || typeof diagnostic.code !== 'string') continue
      summary.issues.push({
        recordName: record.name,
        issueType: diagnostic.code,
        severity: 'blocking',
        message: diagnostic.code === 'actor_registry_source_market_conflict' || diagnostic.code === 'actor_registry_source_country_conflict'
          ? 'Marknad eller land motsägs av deklarationerna i Market och Company. Aktören hålls utan att välja mellan dem.'
          : diagnostic.code === 'actor_registry_source_country_required'
          ? 'Källan saknar land. Aktören hålls utan gissat land.'
          : 'Källan saknar uttrycklig familj, juridisk/teknisk routeidentitet eller transportuppgifter. Ingen route skapas från kontakt- eller postadress.',
        metadata: { sourceDiagnostic: diagnostic, edielId: record.edielId },
      })
    }
    const roles = new Set(record.roles)
    if (roles.has('grid_owner')) summary.gridOwners += 1
    if (roles.has('electricity_supplier')) summary.electricitySuppliers += 1
    summary.routesSeen += record.routes.length
    summary.prodatRoutes += record.routes.filter((route) => route.messageFamily === 'PRODAT').length
    summary.utiltsRoutes += record.routes.filter((route) => route.messageFamily === 'UTILTS').length

    const matches=snapshot.actors.filter(actor=>actor.edielId===record.edielId)
    const matchedIds=Array.from(new Set(matches.map(actor=>actor.actorId)))
    if(matchedIds.length>1){summary.conflicts+=1;summary.issues.push({recordName:record.name,issueType:'identifier_conflict',severity:'blocking',message:'Ediel-ID matchar flera juridiska aktörer. Hela tillämpningen hålls för granskning.',metadata:{edielId:record.edielId,actorIds:matchedIds}})}
    if(matchedIds.length===1){
      summary.existingActors+=1
      const declared = record.sourceRecord?.declaredOrgNumber
      const org = typeof declared === 'string' && record.market && record.countryCode
        ? xmlRegistryOrgNumber(record.orgNumber, declared, matches[0].orgNumber)
        : null
      if (org?.conflict) {
        summary.conflicts += 1
        summary.issues.push({
          recordName: record.name, issueType: 'identifier_conflict', severity: 'blocking',
          message: 'Organisationsnumret i XML-filen skiljer sig från registrerad juridisk part. Granska före import.',
          metadata: { edielId: record.edielId },
        })
      }
      const fields=diffRegistryRecord(org ? { ...record, orgNumber: org.value } : record, matches[0])
      if(fields.length){summary.changedActors+=1;summary.changes.push({edielId:record.edielId!,actorId:matchedIds[0],fields})}
      else summary.unchangedActors+=1
    }else if(matchedIds.length===0)summary.newActors+=1

    if (!record.edielId) {
      summary.missingEdielId += 1
      summary.issues.push({
        recordName: record.name,
        issueType: 'missing_identifier',
        severity: 'blocking',
        message: 'Aktören saknar Ediel-ID och får inte bli sändningsklar.',
      })
    }

    if (record.routes.length === 0) {
      summary.missingRoutes += 1
      summary.issues.push({
        recordName: record.name,
        issueType: 'missing_route',
        severity: roles.has('grid_owner') ? 'blocking' : 'warning',
        message: roles.has('grid_owner')
          ? 'Nätägaren saknar route. Kundintag kan visa aktören, men automatisk PRODAT/UTILTS måste blockeras tills route finns.'
          : 'Aktören saknar route och behöver kompletteras innan sändning.',
        metadata: { roles: record.roles, edielId: record.edielId },
      })
    }

    const missingContactRoute = record.routes.find((route) => !route.communicationAddress)
    if (missingContactRoute) {
      summary.issues.push({
        recordName: record.name,
        issueType: 'missing_contact',
        severity: 'warning',
        message: `${missingContactRoute.messageFamily} saknar SMTP/kontaktadress. Läggs i granskning innan sändning.`,
        metadata: { messageFamily: missingContactRoute.messageFamily, edielId: record.edielId },
      })
    }
  }

  if (summary.routesSeen === 0) {
    summary.issues.push({
      recordName: 'Importfilen',
      issueType: 'ediel_registry_zero_routes_source_held',
      severity: 'blocking',
      message: records.length === 0 && scope.outOfScopeCount > 0
        ? 'Ingen rad i filen är nätägare, elleverantör eller balansansvarig. Inget importeras; raderna visas som utanför importens omfattning.'
        : 'Importen saknar routes. Kontrollera originalfilens format och kommunikationsuppgifter; importen kan inte tillämpas som lyckad.',
      metadata: { recordsSeen: summary.recordsSeen, routesSeen: 0, outOfScope: scope.outOfScopeCount },
    })
  }

  return summary
}
