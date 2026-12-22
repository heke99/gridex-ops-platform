// Ediel i kundresans testmiljö. Bytesärendet, avtalet, fullmakten och kunden är de som resan själv har
// skapat; här tillkommer bara det som utomstående lämnar: nätregistret, balansavtalet, kundens
// undertecknade uppgifter och nätägarens svar. Z03 byggs och skickas av Ediels riktiga funktioner och
// svaren tas emot genom den inkommande brevlådan.
import { createHash, createHmac, randomUUID } from 'node:crypto'
import nodemailer from 'nodemailer'
import { vi } from 'vitest'
import { BRP_EDIEL, GRID_AREA, GRID_EDIEL, GRID_MAIL, SUPPLIER_EDIEL, type Company } from './bolag'
import type { Journey } from './resa'

type Row = Record<string, string>
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
export const SMTP_ENV: Record<string, string> = {
  EDIEL_SHARED_MAILBOX_ADDRESS: 'synthetic@example.invalid', EDIEL_APP_DKIM_ENABLED: 'false', EDIEL_EMAIL_PROVIDER: 'strato',
  EDIEL_SMTP_FROM: 'synthetic@example.invalid', EDIEL_SMTP_USER: 'synthetic@example.invalid', EDIEL_SMTP_PASS: 'synthetic-only',
}
type Issuer = Awaited<ReturnType<typeof prepareIssuers>>
const issuers = new Map<string, Promise<Issuer>>()

/** Nätregistret och balansansvarigs behörighet: arkiverade av en person och granskade av en annan. */
async function prepareIssuers(c: Company) {
  Object.assign(process.env, SMTP_ENV)
  vi.spyOn(nodemailer, 'createTransport').mockImplementation((() => ({ sendMail: async () => ({ accepted: [GRID_MAIL], rejected: [], messageId: `<${randomUUID()}@example.invalid>`, response: '250 ok' }) })) as unknown as typeof nodemailer.createTransport)
  const { nativeSql: sql, literal } = await import('@/scripts/helpers/billing-normal-switch-native-fixture')
  const { attachNetworkRegistrySourceFixture } = await import('@/scripts/helpers/ediel-network-registry-native-fixture')
  const { createBilateralSourceOperator } = await import('@/scripts/helpers/ediel-bilateral-customer-native-fixture')
  const { archiveNetworkRegistrySource, reviewNetworkRegistrySource } = await import('@/lib/ediel/production/networkRegistrySource')
  const registry = await attachNetworkRegistrySourceFixture({ companyId: c.companyId, actorUserId: c.admin, receiver: GRID_EDIEL } as never)
  const archived = await archiveNetworkRegistrySource({ ...registry.submission('Kundresans nätregister', registry.pdf('kundresan')), companyId: c.companyId, actorUserId: registry.uploader.id })
  const reviewed = await reviewNetworkRegistrySource({ ...archived, companyId: c.companyId, actorUserId: registry.reviewer.id, decision: 'approve', reason: 'Granskat av en annan person', clause: registry.clause })
  if (reviewed.status !== 'authorized') throw new Error(`nätregistret godkändes inte: ${JSON.stringify(reviewed)}`)

  const brpActor = randomUUID(), groundId = randomUUID()
  sql(`INSERT INTO public.platform_market_actors(id,name,status,match_status,visible_to_tenants) VALUES(${literal(brpActor)},'Balansansvarig AB','active','verified',true);
    INSERT INTO public.platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) VALUES(${literal(brpActor)},'EdielId',${literal(BRP_EDIEL)},true);
    INSERT INTO public.platform_actor_roles(actor_id,actor_role,is_active) VALUES(${literal(brpActor)},'balance_responsible',true);
    INSERT INTO gridex_brp_changes.registry_grounds(id,company_id,environment,dso_actor_id,brp_actor_id,dso_ediel_id,brp_ediel_id,grid_area_code,registry_version,source_reference,source_sha256,registry_snapshot,approved_by,approved_at,valid_from)
    VALUES(${literal(groundId)},${literal(c.companyId)},'test',${literal(c.gridMarketActorId)},${literal(brpActor)},${literal(GRID_EDIEL)},${literal(BRP_EDIEL)},${literal(GRID_AREA)},'KUNDRESAN-1',${literal(`kundresan ${groundId}`)},${literal(hash(groundId))},
      gridex_brp_changes.registry_snapshot_v1(${literal(c.gridMarketActorId)},${literal(brpActor)}),${literal(c.admin)},clock_timestamp(),'2026-01-01T00:00:00Z')`)
  const permissions = ['communication.read', 'communication.write', 'customers.read', 'customers.write', 'contracts.read', 'contracts.write']
  const uploader = await createBilateralSourceOperator(c.companyId, permissions)
  const reviewer = await createBilateralSourceOperator(c.companyId, [...permissions, 'ediel.source.review'])
  return { sql, literal, groundId, uploader, reviewer, key: randomUUID(), representation: randomUUID(), secret: Buffer.from(randomUUID()), registered: { done: false } }
}

export type SwitchCase = { switchId: string; customerId: string; siteId: string; pointId: string; contractId: string; external: string; startDate: string; identity: string; qualifier?: 'SE1' | 'SE2'; customerName: string; address: { street: string; postalCode: string; city: string } }

/** Undertecknade uppgifter som hör till det här avtalet: balansansvarig, kundens uppgifter och mätmetod. */
async function signDeclarations(j: Journey, c: Company, s: SwitchCase) {
  if (!issuers.has(c.companyId)) issuers.set(c.companyId, prepareIssuers(c))
  const g = await issuers.get(c.companyId)!
  const { sql, literal } = g
  const [document] = await j.stack.query<Row>(`select d.document_sha256, d.storage_bucket, d.storage_path from customer_contract_documents d join customer_contracts c on c.id = d.customer_contract_id and c.document_sha256 = d.document_sha256
    where c.id = $1 and d.document_type = 'signed_contract_pdf' and d.archived_at is not null`, [s.contractId])
  if (!document) throw new Error('avtalet saknar arkiverat original')
  const { supabaseService } = await import('@/lib/supabase/service')
  const file = await supabaseService.storage.from(document.storage_bucket).download(document.storage_path)
  if (file.error) throw file.error
  const agreement = Buffer.from(await file.data.arrayBuffer()), agreementHash = document.document_sha256

  const selector = { environment: 'test' as const, contractId: s.contractId, registryGroundId: g.groundId, identityAgency: '9' as const }
  const scope = await g.uploader.client.rpc('ediel_signed_brp_declaration_scope_v1', { p_company_id: c.companyId, p_actor_user_id: g.uploader.id, p_selector: { ...selector, agreementHash } })
  if (scope.error || (scope.data as { status?: string })?.status !== 'scope_available') throw new Error(`balansavtalets omfattning: ${JSON.stringify(scope.error ?? scope.data)}`)
  const legal = 'KUNDRESAN BALANSAVTAL', representationLegal = 'KUNDRESAN BEHÖRIGHET'
  if (!g.registered.done) {
    sql(`INSERT INTO gridex_brp_declaration_intake.issuer_keys(id,company_id,environment,issuer_code,legal_source_reference,legal_source_sha256,signing_key,valid_from,valid_to) VALUES(${literal(g.key)},${literal(c.companyId)},'test','SYNTHETIC',${literal(legal)},${literal(hash(legal))},decode(${literal(g.secret.toString('hex'))},'hex'),'2020-01-01','2099-01-01');
      INSERT INTO gridex_brp_declaration_intake.issuer_representations(id,company_id,environment,issuer_key_id,legal_actor_id,purpose,legal_source_reference,legal_source_sha256,valid_from,valid_to) VALUES(${literal(g.representation)},${literal(c.companyId)},'test',${literal(g.key)},${literal((scope.data as { claims: { legalActorId: string } }).claims.legalActorId)},'signed_contract_brp_declaration',${literal(representationLegal)},${literal(hash(representationLegal))},'2020-01-01','2099-01-01')`)
    g.registered.done = true
  }
  const source = Buffer.from(`Balansansvar ${s.contractId}`), sourceReference = `kundresan-brp-${s.contractId}`
  const payload = Buffer.from(JSON.stringify({ format: 'ediel_signed_brp_declaration_receipt_v1', purpose: 'signed_contract_brp_declaration', companyId: c.companyId, environment: 'test', issuerCode: 'SYNTHETIC', receiptId: randomUUID(), issuerLegalReference: legal, representationLegalReference: representationLegal,
    claimsHash: (scope.data as { claimsHash: string }).claimsHash, agreementHash, sourceHash: hash(source), sourceReference, sourceVersion: '1', issuedAt: new Date(Date.now() - 60000).toISOString(), expiresAt: new Date(Date.now() + 86400000).toISOString() }))
  const archived = await g.uploader.client.rpc('ediel_archive_signed_brp_declaration_v1', { p_company_id: c.companyId, p_actor_user_id: g.uploader.id, p_submission: { ...selector, agreementBase64: agreement.toString('base64'), sourceBase64: source.toString('base64'), sourceReference, sourceVersion: '1',
    issuerReceipt: { keyId: g.key, representationId: g.representation, payloadBase64: payload.toString('base64'), signatureHex: createHmac('sha256', g.secret).update(payload).digest('hex') } } })
  if (archived.error) throw new Error(`balansavtalet arkiverades inte: ${JSON.stringify(archived.error)}`)
  const artifact = archived.data as Row
  const review = await g.reviewer.client.rpc('ediel_review_signed_brp_declaration_v1', { p_company_id: c.companyId, p_actor_user_id: g.reviewer.id, p_artifact_id: artifact.artifactId, p_review: { agreementHash: artifact.agreementHash, sourceHash: artifact.sourceHash, claimsHash: artifact.claimsHash, decision: 'approve', reason: 'Granskat av en annan person', clause: { locator: 'sida 1', quote: 'Balansansvarig enligt avtalet' } } })
  if (review.error || (review.data as { status?: string })?.status !== 'authorized') throw new Error(`balansavtalet godkändes inte: ${JSON.stringify(review.error ?? review.data)}`)

  const declared = Buffer.from(`Kundens uppgifter ${s.contractId}`), method = Buffer.from(`Mätmetod ${s.contractId}`)
  sql(`INSERT INTO gridex_customer_masterdata.signed_declarations(company_id,customer_id,environment,contract_id,contract_revision,contract_hash,agreement_original,agreement_sha256,valid_from,customer_identity,end_user_masterdata,source_reference,source_version,source_original,source_sha256,approved_by,approved_at)
    SELECT c.company_id,c.customer_id,'test',c.id,c.signed_version,gridex_received_sources.production_contract_hash_v1(c),decode(${literal(agreement.toString('hex'))},'hex'),${literal(agreementHash)},'2026-01-01T00:00:00Z',
      ${literal({ id: s.identity, qualifier: s.qualifier ?? 'SE2', agency: '260' })}::jsonb,${literal({ nameParts: [s.customerName], streetParts: [s.address.street], postalCode: s.address.postalCode, city: s.address.city, country: 'SE' })}::jsonb,
      ${literal(`kundresan-kund-${s.contractId}`)},'1',decode(${literal(declared.toString('hex'))},'hex'),${literal(hash(declared))},${literal(c.admin)},clock_timestamp()
    FROM public.customer_contracts c WHERE c.id=${literal(s.contractId)} -- En giltig uppgift per kund, även med flera anläggningar.
      AND NOT EXISTS (SELECT FROM gridex_customer_masterdata.signed_declarations d WHERE d.company_id=c.company_id AND d.customer_id=c.customer_id AND d.environment='test');
    INSERT INTO gridex_metering_method_changes.contract_request_declarations(company_id,environment,contract_id,contract_revision,protected_contract_hash,customer_id,site_id,metering_point_id,legal_actor_id,legal_sender_id,legal_receiver_id,point_id,identity_agency,grid_area_code,requested_method,agreement_original,agreement_sha256,source_reference,source_version,source_original,source_sha256,approved_by,approved_at)
    SELECT c.company_id,'test',c.id,c.signed_version,gridex_received_sources.production_contract_hash_v1(c),c.customer_id,${literal(s.siteId)},${literal(s.pointId)},
      (gridex_ai_processing.header_company_basis_v1(c.company_id,'test',${literal(SUPPLIER_EDIEL)},${literal(GRID_EDIEL)})->>'legalActorId')::uuid,${literal(SUPPLIER_EDIEL)},${literal(GRID_EDIEL)},${literal(s.external)},'9',${literal(GRID_AREA)},'Z04',decode(${literal(agreement.toString('hex'))},'hex'),${literal(agreementHash)},
      ${literal(`kundresan-metod-${s.contractId}`)},'1',decode(${literal(method.toString('hex'))},'hex'),${literal(hash(method))},${literal(c.admin)},clock_timestamp()
    FROM public.customer_contracts c WHERE c.id=${literal(s.contractId)}`)
  return agreementHash
}

/** Z03 för resans eget bytesärende, byggt och skickat av Ediels riktiga funktioner. */
export async function sendZ03(j: Journey, c: Company, s: SwitchCase) {
  const documentSha256 = await signDeclarations(j, c, s)
  // FYND (Ediel-zonen, inte rättat): Z03 kräver ett valt underlag om fakturamottagaren och fullmaktens referens
  // (RFF+ANJ), men ingen kod i appen skriver dem på bytesärendet. Här läggs de till ur resans eget avtal och egen fullmakt.
  // Fullmakt som signeras via länk har en referens på 49 tecken. Ediel tillåter 35, så då används fullmaktens id.
  const { readContractInvoicee } = await import('@/lib/ediel/production/contractInvoicee')
  const { fact } = await readContractInvoicee({ companyId: c.companyId, customerId: s.customerId, contractId: s.contractId, meteringPointId: s.external, identityAgency: '9',
    endUser: { identity: { id: s.identity, qualifier: s.qualifier ?? 'SE2', agency: '260' }, nameParts: [s.customerName], streetParts: [s.address.street], postalCode: s.address.postalCode, city: s.address.city, country: 'SE' } })
  await j.stack.query(`update public.supplier_switch_requests set validation_snapshot = jsonb_set(validation_snapshot, '{portalData}', (validation_snapshot->'portalData') || $2::jsonb
    || (select jsonb_build_object('powerOfAttorneyReference', case when length(p.reference) <= 35 then p.reference else replace(p.id::text, '-', '') end) from public.powers_of_attorney p where p.id = supplier_switch_requests.power_of_attorney_id)) where id = $1`, [s.switchId, JSON.stringify({ dependentConditionFacts: { invoiceeObjects: [fact] } })])
  await j.actAs(c.staff, c.companyId)
  const { prepareAndQueueEdielZ03 } = await import('@/lib/ediel/flows/prodatSwitch')
  const { sendEdielMessageViaSmtp } = await import('@/lib/ediel/transport')
  const { getEdielMessageById } = await import('@/lib/ediel/db')
  const queued = await prepareAndQueueEdielZ03({ actorUserId: c.staff, switchRequestId: s.switchId, communicationRouteId: c.switchRouteId, environment: 'test' })
  await sendEdielMessageViaSmtp(queued, { actorUserId: c.staff, smtpMimeMode: 'nodemailer-attachment' })
  const originalZ03 = (await getEdielMessageById(queued.id))!
  const caseReference = /RFF\+LI:([^']+)'/.exec(originalZ03.raw_payload!)?.[1]
  if (!caseReference) throw new Error('Z03 saknar ärendereferens')
  return { companyId: c.companyId, actorUserId: c.staff, customerId: s.customerId, siteId: s.siteId, pointId: s.pointId, contractId: s.contractId, switchId: s.switchId, external: s.external, sender: SUPPLIER_EDIEL, receiver: GRID_EDIEL, gridId: c.gridOwnerId, routeId: c.switchRouteId, routeProfileId: '', marketActorId: c.gridMarketActorId,
    customerIdentity: { id: s.identity, // Z05-provets typ känner bara till personnummer (SE2). Värdet är kundens eget.
      qualifier: (s.qualifier ?? 'SE2') as 'SE2', agency: '260' as const }, requestedStartDate: s.startDate, brpEdielId: BRP_EDIEL, gridAreaCode: GRID_AREA, documentSha256, authorizationDocumentId: '', powerOfAttorneyId: '', caseReference, originalZ03 }
}
export type Supply = Awaited<ReturnType<typeof sendZ03>>

/** Ett PRODAT-meddelande från nätägaren genom brevlådan och den vanliga mottagningen. Bara telegrammet är konstgjort. */
async function receiveProdat(supply: Supply, raw: string, code: 'Z04' | 'Z05') {
  const { sql, literal } = await issuers.get(supply.companyId)!
  const { seedOriginalMailboxNative } = await import('@/scripts/helpers/originalMailboxNative')
  const { assertEdielSmtpReadiness } = await import('@/lib/ediel/mailReadiness')
  const { createInboundEdielMessage } = await import('@/lib/inbound-mail/inboundStatusUpdater')
  const { matchOutboundRequestForInbound, matchMeteringPointForInbound } = await import('@/lib/inbound-mail/inboundMatcher')
  const { processInboundEdielMessage } = await import('@/lib/ediel/flows/inboundProcessing')
  const { companyId, actorUserId } = supply, smtp = assertEdielSmtpReadiness()
  const mail = await seedOriginalMailboxNative(sql, literal, { companyId, reuseCompanyMailbox: true, environment: 'test', raw, receivedAt: new Date().toISOString(), smtpFrom: smtp.from })
  // Bolagets väg för kvittenser till nätägaren.
  const [route, profile] = [randomUUID(), randomUUID()]
  sql(`insert into public.communication_routes(id, company_id, route_name, route_scope, grid_owner_id, environment_type, is_active, target_email)
      select ${literal(route)}, ${literal(companyId)}, 'Mellansjö kvittenser', 'ediel_ack', ${literal(supply.gridId)}, 'bilateral_test', true, ${literal(GRID_MAIL)}
       where not exists (select from public.communication_routes where company_id = ${literal(companyId)} and grid_owner_id = ${literal(supply.gridId)} and route_scope = 'ediel_ack');
    insert into public.ediel_route_profiles(id, company_id, communication_route_id, route_name, environment, message_standard, payload_format, sender_ediel_id, receiver_ediel_id, application_reference, is_enabled, is_active, transport_security_mode, mailbox, smtp_host, smtp_port, smtp_to, receiver_email)
      select ${literal(profile)}, ${literal(companyId)}, id, 'Mellansjö kvittenser', 'test', 'edifact', 'edifact', ${literal(supply.sender)}, ${literal(supply.receiver)}, '23-DDQ-PRODAT', true, true, 'unencrypted', ${literal(smtp.from)}, ${literal(smtp.host)}, ${smtp.port}, ${literal(GRID_MAIL)}, ${literal(GRID_MAIL)}
        from public.communication_routes where id = ${literal(route)}`)
  const outboundMatch = await matchOutboundRequestForInbound({ companyId, environment: mail.environment, parsed: mail.parsed, inboundEmailMessageId: mail.inboundEmailMessageId, parseResultId: mail.parseResultId })
  const meteringPointMatch = await matchMeteringPointForInbound({ companyId, parsed: mail.parsed })
  const messageId = await createInboundEdielMessage({ companyId, actorUserId, environment: 'test', inboundEmailMessageId: mail.inboundEmailMessageId, parseResultId: mail.parseResultId, parsed: mail.parsed, outboundMatch, meteringPointMatch })
  if (!messageId) throw new Error(`${code} kopplades inte till bytet: ${JSON.stringify({ outboundMatch, meteringPointMatch })}`)
  return { messageId, outcome: await processInboundEdielMessage({ actorUserId, edielMessageId: messageId }) }
}

const stamp = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Etc/GMT-1', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date()).replace(/\D/g, '')

/** Nätägarens Z04: leveransen är bekräftad. Den blir aktiv först när den vanliga förfallokörningen gått på startdagen. */
export async function confirmByGridOwner(supply: Supply) {
  const { buildCancellationProspectiveZ04 } = await import('@/scripts/helpers/ediel-cancellation-prospective-source-2ea')
  return receiveProdat(supply, buildCancellationProspectiveZ04(supply).replace(/DTM\+137:\d{12}/, `DTM+137:${stamp()}`), 'Z04')
}

/** Nätägarens Z05: kunden byter leverantör och leveransen upphör `endDate`. */
export async function endByGridOwner(supply: Supply, endDate: string) {
  const { endSupplyBySwitchZ05 } = await import('@/scripts/helpers/invoice-chain-native-fixture')
  return endSupplyBySwitchZ05(supply, endDate)
}

/** Den dagliga förfallokörningen för leveranser (samma funktion som det schemalagda jobbet anropar). */
export async function runSupplyDeadlines(supply: Supply) {
  const { advanceSupplyMarketDeadlines } = await import('@/lib/ediel/flows/supplyMarketTransition')
  return advanceSupplyMarketDeadlines({ actorUserId: supply.actorUserId, companyId: supply.companyId, limit: 10 })
}
export async function supplyPeriods(j: Journey, supply: Pick<Supply, 'companyId' | 'contractId'>) {
  return j.stack.query<{ id: string; status: string; start_date: string; end_date: string | null }>(`select id, status, start_date::text, end_date::text from public.customer_supply_periods where company_id = $1 and contract_id = $2 order by start_date`, [supply.companyId, supply.contractId])
}

/** Nätägarens timvärden (E66), ett meddelande per dygn, genom den vanliga mätvärdesmottagningen. */
export async function receiveDays(supply: Supply, year: number, month: number, days: number[]) {
  const { receiveHourlyE66, ingest } = await import('@/scripts/helpers/invoice-chain-native-fixture')
  for (const day of days) {
    const stored = await ingest(supply, await receiveHourlyE66(supply, year, month, day))
    if (stored.error) throw new Error(`mätvärden ${year}-${month}-${day}: ${stored.error}`)
  }
}
