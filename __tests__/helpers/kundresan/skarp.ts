// Det skarpa bytet i kundresan. Bolagets egna uppgifter lämnas och granskas genom samma knappar som personalen har.
// Bara det som måste komma utifrån är påhittat: registreringarna i aktörsregistret och nätägarens nyckel, handling och kvitto.
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { BRP_EDIEL, employ, GRID_AREA, GRID_EDIEL, GRID_MAIL, SUPPLIER_EDIEL, type Company } from './bolag'
import { form, go, type Journey } from './resa'

const idle = { ok: false, message: '' }
const sha = (value: Buffer) => createHash('sha256').update(value).digest('hex')
export const document = (label: string, text = label) => new File([`%PDF-1.7\n${label}\n${text}\n%%EOF`], `${label}.pdf`, { type: 'application/pdf' })
export type Saved = { ok: boolean; message: string }
const saved = (result: Saved) => { if (!result.ok) throw new Error(result.message); return result.message }

/** Svenska kraftnäts registrering av bolaget och av balansansvarig, som plattformen har fört in i registret. */
export async function registerExternally(j: Journey, c: Company, brp = true) {
  const [{ actor_id: actor }] = await j.stack.query<{ actor_id: string }>(`select actor_id from public.tenant_actor_identifiers where company_id = $1 and environment = 'test'`, [c.companyId])
  await j.stack.query(`insert into public.tenant_ediel_profiles(company_id, environment, market, is_enabled, valid_from) values ($1, 'production', 'electricity', true, '2027-01-01T00:00:00Z')`, [c.companyId])
  await j.stack.query(`insert into public.tenant_actor_roles(company_id, environment, actor_id, role_code, valid_from) values ($1, 'production', $2, 'electricity_supplier', '2027-01-01T00:00:00Z')`, [c.companyId, actor])
  await j.stack.query(`insert into public.tenant_actor_identifiers(company_id, environment, actor_id, identifier_type, identifier_value, valid_from) values ($1, 'production', $2, 'EdielId', $3, '2027-01-01T00:00:00Z')`, [c.companyId, actor, SUPPLIER_EDIEL])
  // Riggens nätägare är registrerad i testmiljön; i ops-dev är alla 218 registrerade i produktion.
  await j.stack.query(`update public.grid_owners set environment = 'production' where id = $1`, [c.gridOwnerId])
  if (brp) await registerBalanceActor(j)
}
export async function registerBalanceActor(j: Journey) {
  const [{ id }] = await j.stack.query<{ id: string }>(`insert into public.platform_market_actors(name, status, match_status, visible_to_tenants) values ('Balansansvarig AB', 'active', 'verified', true) returning id`)
  await j.stack.query(`insert into public.platform_actor_identifiers(actor_id, identifier_type, identifier_value, is_verified) values ($1, 'EdielId', $2, true)`, [id, BRP_EDIEL])
  await j.stack.query(`insert into public.platform_actor_roles(actor_id, actor_role, is_active) values ($1, 'balance_responsible', true)`, [id])
}

export async function appointReviewer(j: Journey, c: Company, environment = 'production') {
  const reviewer = await employ(j, c.companyId, `granskare-${randomUUID().slice(0, 6)}@kundresan.example`, 'Gry Granskare', 'company_admin')
  const { setSourceReviewerAction } = await import('@/app/admin/company-settings/source-statement-actions')
  await j.actAs(c.admin, c.companyId)
  for (const permission of ['ediel.source.review', 'ediel.network_registry.review']) saved(await setSourceReviewerAction(idle, form({ company_id: c.companyId, environment, user_id: reviewer, permission, grant: 'yes', reason: 'Granskar men lämnar inga uppgifter' })))
  return reviewer
}

const overview = async (c: Company, environment: 'test' | 'production') => (await import('@/lib/operations/sourceStatements')).loadSourceStatementOverview(c.companyId, environment)

/** Bemyndigandet, balansavtalet och registerutdraget: registrerade av en person, godkända av en annan. */
export async function registerOwnSources(j: Journey, c: Company, reviewer: string, environment: 'test' | 'production' = 'production') {
  const actions = await import('@/app/admin/company-settings/source-statement-actions')
  const base = { company_id: c.companyId, environment }
  await j.actAs(c.staff, c.companyId)
  saved(await actions.registerSourceIssuerAction(idle, form({ ...base, purpose: 'own_statements', representative_user_id: c.staff, authority_reference: 'Fullmakt 2027-01', valid_from: '2027-01-01', valid_to: '2027-12-31', document: document('Bemyndigande') })))
  saved(await actions.registerBalanceAgreementAction(idle, form({ ...base, brp_ediel_id: BRP_EDIEL, reference: 'Balansavtal 2027', valid_from: '2027-01-01', document: document('Balansavtal') })))
  saved(await actions.registerBalanceRegistryExtractAction(idle, form({ ...base, brp_ediel_id: BRP_EDIEL, source_reference: 'Edielportalen', registry_version: '2027-01-04', grid_areas: GRID_AREA, document: document('Registerutdrag') })))
  const view = await overview(c, environment)
  await j.actAs(reviewer, c.companyId)
  saved(await actions.decideSourceIssuerAction(idle, form({ ...base, registration_id: view.issuers[0].id, decision: 'approve', reason: 'Firmatecknarens underskrift kontrollerad' })))
  saved(await actions.decideBalanceRegistryExtractAction(idle, form({ ...base, extract_id: view.registryExtracts[0].id, decision: 'approve', reason: 'Jämfört med Edielportalen' })))
}

/** Nyckeln, det daterade originalet och kvittot från nätägaren. Två personer i bolaget intygar att de kommer därifrån. */
export async function receiveGridOwnerRegistry(j: Journey, c: Company, reviewer: string, environment: 'test' | 'production' = 'production') {
  const actions = await import('@/app/admin/company-settings/source-statement-actions')
  const { archiveNetworkRegistrySource, reviewNetworkRegistrySource } = await import('@/lib/ediel/production/networkRegistrySource')
  const gridOwnersKey = randomBytes(32), base = { company_id: c.companyId, environment }
  await j.actAs(c.staff, c.companyId)
  saved(await actions.registerSourceIssuerAction(idle, form({ ...base, purpose: 'network_registry', network_actor_id: c.gridMarketActorId, received_key: gridOwnersKey.toString('hex'), registry_version: 'MELLANSJO-2027', authority_reference: 'Mellansjö behörighet', valid_from: '2027-01-01', valid_to: '2027-12-31', document: document('Behörighetshandling') })))
  const pending = (await overview(c, environment)).issuers.find((row) => row.purpose === 'network_registry')!
  await j.actAs(reviewer, c.companyId)
  saved(await actions.decideSourceIssuerAction(idle, form({ ...base, registration_id: pending.id, decision: 'approve', reason: 'Kontrollerat med nätägaren per telefon' })))
  const issuer = (await overview(c, environment)).issuers.find((row) => row.id === pending.id)!
  const clause = { locator: 'sida 1', quote: 'Mellansjö Elnät AB är registrerad nätägare med detta Ediel-ID.' }
  const original = Buffer.from(await document('Nätregister', clause.quote).arrayBuffer())
  const submission = { environment, networkActorId: c.gridMarketActorId, validFrom: new Date(Math.floor(Date.now() / 60000) * 60000 - 3600000).toISOString(), validUntil: '2027-12-31T00:00:00.000Z', source: { bytesBase64: original.toString('base64'), mimeType: 'application/pdf' as const, reference: 'Mellansjö nätregister', version: '1' } }
  const [{ claims }] = await j.stack.query<{ claims: unknown }>(`select gridex_network_registry_sources.claims_v1($1, $2::jsonb) claims`, [c.companyId, JSON.stringify(submission)])
  const receipt = Buffer.from(JSON.stringify({ format: 'ediel_network_registry_receipt_v1', receiptId: randomUUID(), claims, sourceHash: sha(original), sourceReference: 'Mellansjö nätregister', sourceVersion: '1', registryVersion: 'MELLANSJO-2027', clause, issuedAt: new Date(Date.now() - 60000).toISOString(), expiresAt: '2027-12-31T00:00:00.000Z' }))
  const archived = await archiveNetworkRegistrySource({ ...submission, issuerReceipt: { keyId: issuer.networkKeyId!, representationId: issuer.networkRepresentationId!, payloadBase64: receipt.toString('base64'), signatureHex: createHmac('sha256', gridOwnersKey).update(receipt).digest('hex') }, companyId: c.companyId, actorUserId: c.staff } as never)
  const reviewed = await reviewNetworkRegistrySource({ ...archived, companyId: c.companyId, actorUserId: reviewer, decision: 'approve', reason: 'Granskat av en annan person', clause } as never)
  if (reviewed.status !== 'authorized') throw new Error(JSON.stringify(reviewed))
}

/** Plattformen läser in Edielportalens registerfil och kontrollerar nätägaren; sedan skapas bolagets vägar på nytt. */
export async function importOfficialRegistry(j: Journey, c: Company) {
  const { importActorRegistryXmlAction } = await import('@/app/admin/network-owners/actions')
  const { verifyPlatformActorForCustomerFlowAction } = await import('@/app/admin/ediel/actors/actions')
  const { bulkMaterializeOperationalRoutesAction, confirmBlankSubaddressAction } = await import('@/app/admin/ediel/route-readiness/actions')
  await j.actAs(c.admin, c.companyId)
  const xml = `<Market Code="EL" Country="SE"><Company><Name>Mellansjö Elnät AB</Name><Key Type="EdielId">${GRID_EDIEL}</Key><Role>DSO</Role><EDIFACTDetails Type="PRODAT"><Environment>production</Environment><PartyId>${GRID_EDIEL}</PartyId><InterchangePartyId>${GRID_EDIEL}</InterchangePartyId><CommunicationAddress Type="SMTP">${GRID_MAIL}</CommunicationAddress></EDIFACTDetails></Company></Market>`
  await importActorRegistryXmlAction(form({ actor_registry_xml: new File([xml], 'edielportalen.xml', { type: 'text/xml' }) }))
  const routes = await j.stack.query<{ id: string; metadata: Record<string, unknown> }>(`select * from public.platform_actor_routes where actor_id = $1 and message_family = 'PRODAT'`, [c.gridMarketActorId])
  await verifyPlatformActorForCustomerFlowAction(form({ actorId: c.gridMarketActorId }))
  for (const route of routes) if (route.metadata.subaddress_status !== 'not_required_confirmed') await go(confirmBlankSubaddressAction(form({ platformActorRouteId: route.id, sourceReference: 'Edielportalen 2027-01-18', reason: 'Fältet är tomt i portalen' })))
  await go(bulkMaterializeOperationalRoutesAction(form({ companyId: c.companyId, environment: 'production', messageFamily: 'PRODAT', mode: 'apply' })))
  return routes
}

/** De tre uppgifterna för ett avtal: lämnade av den behöriga personen. */
export async function submitStatement(j: Journey, c: Company, contractId: string, startDate: string, kind: string, more: Record<string, unknown> = {}, environment = 'production'): Promise<Saved> {
  const { submitOwnSourceStatementAction } = await import('@/app/admin/company-settings/source-statement-actions')
  await j.actAs(c.staff, c.companyId)
  return submitOwnSourceStatementAction(idle, form({ company_id: c.companyId, environment, contract_id: contractId, kind, start_date: startDate, attest: 'yes', ...(kind === 'requested_method' ? { requested_method: 'Z04' } : {}), ...more }))
}

/** Granskaren öppnar uppgiften på den befintliga granskningssidan och godkänner den. */
export async function reviewStatements(j: Journey, c: Company, reviewer: string, contractId: string, environment: 'test' | 'production' = 'production') {
  const row = (await overview(c, environment)).contracts.find((contract) => contract.contractId === contractId)!
  await j.actAs(reviewer, c.companyId)
  const { readContractOriginalSource, reviewContractOriginalSource } = await import('@/lib/ediel/production/contractOriginalSourceIntake')
  const { readSignedBrpDeclaration, reviewSignedBrpDeclaration } = await import('@/lib/ediel/production/signedBrpDeclarationIntake')
  for (const id of [row.requestedMethodArtifactId, row.customerMasterdataArtifactId]) if (id) {
    const a = await readContractOriginalSource(id)
    const result = await reviewContractOriginalSource({ artifactId: id, sourceHash: a.sourceHash, agreementHash: a.agreementHash, claimsHash: a.claimsHash, decision: 'approve', reason: 'Jämfört med avtalet' })
    if (result.status !== 'authorized') throw new Error(JSON.stringify(result))
  }
  if (row.balanceResponsibleArtifactId) {
    const a = await readSignedBrpDeclaration(c.companyId, row.balanceResponsibleArtifactId) as unknown as Record<string, string>
    const result = await reviewSignedBrpDeclaration(c.companyId, row.balanceResponsibleArtifactId, { agreementHash: a.agreementHash, sourceHash: a.sourceHash, claimsHash: a.claimsHash, decision: 'approve', reason: 'Jämfört med balansavtalet', clause: { locator: 'Balansavtalet, sida 1', quote: 'Balansansvarig enligt avtalet' } } as never) as { status: string }
    if (result.status !== 'authorized') throw new Error(JSON.stringify(result))
  }
}
