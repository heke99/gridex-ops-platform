// r4456: NY.54, NY.63, PM.10. One in-memory database for the agent and three principals.
import { uninterrupted, type RunStage } from './restartAfterCommit'
import { setupMeters, meterDay, type MeterOptions } from './agentMeterDay'
import { selectedAddressFact, selectedInvoiceeFact } from '../fixtures/prodat-ud'
import { readFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { expect } from 'vitest'
import type { NativeRestStack } from './nativeRestStack'
import { applyPendingMigrations } from './pendingMigrations'
import { applyForwardMigration, isCaptured } from './forwardMigration'
import { applyProductionOffset } from './productionOffsetMigrations'
import { ruleEditionBlock } from './smodeDb'
import { insertMigrationReferenceRows } from './migrationReferenceRows'
import { id, gridex, clientA, clientB, NETWORK, type Company } from './supplyReceptionStack'
import { resolveCanonicalTenantEdielIdentity } from '@/lib/ediel/tenant/tenantEdielIdentity'
import { selectRulebookVersion } from '@/lib/ediel/rulebook/versionSelector'
import { renderProdat } from '@/lib/ediel/prodat/engine'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { buildCancellationProspectiveZ04 } from '@/scripts/helpers/ediel-cancellation-prospective-source-2ea'
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { advanceSupplyMarketDeadlines } from '@/lib/ediel/flows/supplyMarketTransition'

const MAILBOX = id(50), OPS_ADDRESS = 'configured@example.invalid'
const clientC = { id: id(400), actor: id(401), route: id(402), profile: id(403), grid: id(404), ediel: '41004', key: 'Uppdragsbolag C' }
export const principals = [gridex, clientA, clientB, clientC].map((c, i) => ({ ...c, brp: String(51001 + i), n: i + 1 }))
type Principal = typeof principals[number]
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
const q = (value: unknown) => value === null ? 'null' : `'${String(typeof value === 'object' ? JSON.stringify(value) : value).replaceAll("'", "''")}'`
const quietly = (db: PGlite, sql: string) => db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)

type BillingMode = 'file_export' | 'internal_drafts'

async function seedCompany(db: PGlite, c: Principal, billing: BillingMode) {
  await quietly(db, `insert into auth.users(id,email,email_confirmed_at) values (${q(c.actor)},${q(`${c.actor}@example.invalid`)},now());
    insert into user_profiles(id,email,user_status) values (${q(c.actor)},${q(`${c.actor}@example.invalid`)},'active');
    insert into companies(id,name,status,is_active) values (${q(c.id)},${q(c.key)},'active',true);
    insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at,role_key) values (${q(c.id)},${q(c.actor)},'company_admin','active',true,now(),'company_admin');
    insert into permissions(key,name,is_active) select key,key,true from unnest(array['communication.read','communication.write','communication.send','ediel.read','ediel.send','metering.read','metering.write','billing.settings.manage','billing_underlay.read','billing_underlay.write','customers.read','customers.write','contracts.write','contracts.read','billing.write','invoices.write']) key on conflict do nothing;
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select ${q(c.actor)},${q(c.id)},p.id,p.key,'allow','active',true from permissions p where p.key in ('communication.read','communication.write','communication.send','ediel.read','ediel.send','metering.read','metering.write','billing.settings.manage','billing_underlay.read','billing_underlay.write','customers.read','customers.write','contracts.write','contracts.read','billing.write','invoices.write');`)
  await configureSupplyFixture(db, c, billing)
}

// Configure only the simulated test market for an existing company. No role,
// permission, membership or personal grant is installed by this helper.
export async function configureSupplyFixture(db: PGlite, c: Principal, billing: BillingMode) {
  const invoicing = billing === 'internal_drafts'
    ? `update companies set billing_automation_enabled=false, invoice_export_enabled=false, billing_provider_environment=null,
        invoice_export_target_system=null, operating_environment='test', is_paused=false, lifecycle_status='active' where id='${c.id}';`
    : `insert into billing_provider_connections(company_id,provider,environment,status) values ('${c.id}','file_export','test','active');`
  await quietly(db, `update companies set billing_settings=${q({ payment_terms_due_days: 20 + c.n, invoice_profile: { id: c.ediel, distribution_method: 'email', ocr_policy: 'invoice_number', payment_reference_policy: 'ocr' } })}, legal_name=name,org_number=coalesce(org_number,organization_number,'556000-000${c.n}') where id='${c.id}';
    ${invoicing}
    insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from) values (${q(c.id)},'test',${q(c.actor)},'EdielId',${q(c.ediel)},'2025-01-01');
    insert into tenant_ediel_profiles(company_id,environment,market,is_enabled,valid_from) values (${q(c.id)},'test','electricity',true,'2025-01-01');
    insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from) values (${q(c.id)},'test',${q(c.actor)},'electricity_supplier','2025-01-01');
    insert into ediel_actor_settings(company_id,environment,actor_name,actor_ediel_id,ediel_id) values (${q(c.id)},'test',${q(c.key)},${q(c.ediel)},${q(c.ediel)});
    insert into ediel_brp_settings(company_id,environment,brp_ediel_id,brp_name) values (${q(c.id)},'test',${q(c.brp)},'Synthetic BRP');
    insert into grid_owners(id,company_id,name,ediel_id,environment,is_active,lifecycle_status,owner_code) values (${q(c.grid)},${q(c.id)},'Synthetic grid',${q(NETWORK)},'test',true,'active','TES');
    insert into communication_routes(id,company_id,route_name,route_scope,grid_owner_id,environment_type,target_system,is_active,target_email)
      values (${q(c.route)},${q(c.id)},'Synthetic ACK route','ediel_ack',${q(c.grid)},'bilateral_test','ediel',true,'recipient@example.invalid');
    insert into ediel_route_profiles(id,company_id,communication_route_id,route_name,environment,message_standard,payload_format,sender_ediel_id,receiver_ediel_id,application_reference,is_enabled,is_active,transport_security_mode,mailbox,smtp_host,smtp_port,smtp_to,receiver_email)
      values (${q(c.profile)},${q(c.id)},${q(c.route)},'Synthetic ACK profile','test','edifact','edifact',${q(gridex.ediel)},${q(NETWORK)},'23-DDQ-PRODAT',true,true,'unencrypted',${q(OPS_ADDRESS)},'smtp.example.invalid',465,'recipient@example.invalid','recipient@example.invalid')`)
}

async function prepare(db: PGlite, billing: BillingMode, journey: boolean) {
  // Som i drift: regelutgåvan finns när migreringarna körs. Schemaexporten saknar dess rader.
  await db.exec(ruleEditionBlock(readFileSync('supabase/migrations/20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient.sql', 'utf8')))
  // Samma gäller regelpaketen från redan fångade migreringar. De väntande migreringarna lägger in sina egna.
  await insertMigrationReferenceRows(db, ['public.ediel_rule_packs', 'public.ediel_rule_pack_sources'], isCaptured)
  await applyPendingMigrations(db, '20270120580000')
  // Activation also records any interrupted reply. The receipt belongs to 21.0.
  await applyForwardMigration(db, '20270120602000_ediel_prodat_receive_every_subtype')
  await applyProductionOffset(db)
  // Fakturaunderlaget och kundavtalet läser uppskattningar och uppsägningstid i dagar.
  // installJourneyMigrations lägger in samma filer i nummerordning tillsammans med de övriga.
  if (!journey) for (const file of ['20270120679285_correction_full_credit', '20270120679400_correction_task_on_finalized_underlay',
    '20270120680500_billing_month_same_clock_after_end', '20270120680501_portal_month_same_clock_after_end',
    '20270120680510_estimated_consumption_billing', '20270120680511_contract_notice_days',
    '20270120680562_confirmed_move_out_billing', '20270120680600_ended_supply_contract_utc',
    '20270120680640_e66_metering_read_plans', '20270120680641_e66_period_read_plans',
    '20270120680643_e66_locked_billing_reads']) await applyForwardMigration(db, file)
  for (const file of ['20261001012305_ediel_customer_record_class_retention.sql', '20261001070000_ediel_finance_copy_class_retention.sql'])
    await db.exec(readFileSync('supabase/migrations/' + file, 'utf8').match(/^INSERT INTO gridex_ediel_retention\.\w+_class_catalog[\s\S]*?;/m)![0].replace(/;$/, ' on conflict do nothing;'))
  await insertMigrationReferenceRows(db, ['gridex_ediel_retention.invoice_file_catalog', 'gridex_ediel_readiness.source_editions',
    'gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog', 'gridex_ediel_transport.technical_expectation_editions',
    'gridex_ediel_ack_guide.editions', 'gridex_ediel_ack_guide.edition_extensions', 'gridex_ediel_ack_guide.err_reason_source_editions'])
  // Profilernas värden är de som regelverkets migreringar ger; de skrivs där i flera steg.
  for (const [code, subtype, reason, process, event] of [['Z04', 'A', 'Z26', 'assigned_supply', 'assigned_supply_notified'], ['Z04', 'L', 'Z22', 'supplier_switch_confirmation', 'confirm_supplier_change'], ['Z05', 'LK', 'Z23', 'existing_supply_end_customer_change', 'end_existing_supply']]) {
    await db.query(`insert into ediel_message_profiles(rule_pack_id,message_code,transaction_subtype,direction,business_process,profile_key,profile,is_enabled)
      select id,'${code}',$1,'inbound',$2,'PRODAT:${code}:'||$1||':26.A:r3',$3::jsonb,true from ediel_rule_packs where family='PRODAT' and guide_version='26.A'`,
      [subtype, process, JSON.stringify({
        family: 'PRODAT', source: 'canonical-db-rule-pack', senderRole: 'grid_owner', messageCode: code, guideVersion: '26.A', receiverRole: 'supplier',
        businessEvent: event, guideRevision: '3', semanticSource: 'Swedish PRODAT 26.A', businessProcess: process, canonicalDirection: 'inbound', transactionSubtype: subtype,
        reasonForTransaction: reason, semanticHardeningVersion: '2026-08-22.prodat-26a.v1'
      })])
    await db.query(`insert into ediel_runtime_capabilities(rule_pack_id,message_code,transaction_subtype,direction,parser_ready,validator_ready,ack_ready,state_machine_ready)
      select id,'${code}',$1,'inbound',true,true,true,true from ediel_rule_packs where family='PRODAT' and guide_version='26.A'`, [subtype])
  }
  await setupMeters(db)
  await db.exec('select gridex_ediel_wire_namespace.inspect_legacy_v1()')
  await quietly(db, `insert into ediel_mailboxes(id,environment,mailbox_name,email_address,smtp_from,smtp_host,smtp_port,is_shared_platform_mailbox)
    values (${q(MAILBOX)},'test','Synthetic shared mailbox',${q(OPS_ADDRESS)},${q(OPS_ADDRESS)},'smtp.example.invalid',465,true)`)
  await seedCompany(db, principals[0], billing)

  await quietly(db, `insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,source,is_verified,valid_from)
    values ('${gridex.actor}','EdielId','${gridex.ediel}','manual',true,'2025-01-01');`)
  for (const c of principals.slice(1)) await seedAgentPrincipal(db, c, billing)
}

export async function seedAgentPrincipal(db: PGlite, c: Principal, billing: BillingMode) {
  await seedCompany(db, c, billing)
  await quietly(db, `insert into tenant_counterparty_relations(company_id,environment,counterparty_actor_id,relation_type,is_enabled,valid_from,edi_agreement_reference,edi_agreement_signed_on,mandate_roles,svk_approved_on)
    values ('${c.id}','test','${gridex.actor}','ediel_transport_agent',true,'2025-01-01','EDI-${c.ediel}','2025-01-01','{electricity_supplier}','2025-01-01');`)
}
export async function receive(db: PGlite, c: Company, wire: string, code: 'Z04' | 'Z05', receivedAt = new Date().toISOString(), edition: '26.A:r3' | '27.A:r1' = '26.A:r3'): Promise<string> {
  const messageId = randomUUID(), mail = randomUUID(), parsed = randomUUID()
  const reference = /UNB\+UNOC:3\+[^+]*\+[^+]*\+[^+]*\+([^+]+)/.exec(wire)![1]
  await quietly(db, `insert into inbound_email_messages(id,company_id,mailbox_id,environment,internet_message_id,received_at,from_address,to_address,raw_email,raw_edifact_payload,processing_status,match_status)
    values (${q(mail)},${q(c.id)},${q(MAILBOX)},'test',${q(`${mail}@example.invalid`)},${q(receivedAt)},'sender@example.invalid',${q(OPS_ADDRESS)},${q(wire)},${q(wire)},'received','matched');
    insert into inbound_ediel_parse_results(id,company_id,inbound_email_message_id,message_family,message_code,interchange_reference,sender_ediel_id,receiver_ediel_id,application_reference,parse_status,raw_payload)
    values (${q(parsed)},${q(c.id)},${q(mail)},'PRODAT','${code}',${q(reference)},${q(NETWORK)},${q(gridex.ediel)},'23-DDQ-PRODAT','parsed',${q(wire)})`)
  await db.query(`insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,parsed_payload,message_received_at,application_reference,
      sender_ediel_id,receiver_ediel_id,interchange_reference,inbound_email_message_id,mailbox_message_id,canonical_rule_pack_id,rule_profile_key,rule_profile_version_id,rule_profile_version,rule_pack_checksum,rule_pack_snapshot)
    select $1,$2,'test','inbound','edifact','PRODAT','${code}','received',$3,'{}'::jsonb,$4::timestamptz,'23-DDQ-PRODAT',$5,$6,$7,$8::uuid,$8::uuid::text,pack.id,profile.profile_key,profile.id,pack.guide_version||':r'||pack.guide_revision,pack.source_hash,profile.profile
    from ediel_message_profiles profile join ediel_rule_packs pack on pack.id=profile.rule_pack_id where profile.profile_key='PRODAT:${code}:'||$9||':'||$10`,
    [messageId, c.id, wire, receivedAt, NETWORK, gridex.ediel, reference, mail, code === 'Z04' ? wire.includes("CAV+Z26'") ? 'A' : wire.includes("CAV+Z70'") ? 'D' : 'L' : 'LK', edition])
  await db.query('select ediel_record_inbound_reception_v1($1,$2,$3,$4,$5)', [c.id, messageId, c.actor, mail, parsed])
  return messageId
}

export function agentChain(stack: NativeRestStack, days: { start: string; end: string; settlement?: 'Z31' | 'Z32'; guide27?: boolean }, billing: BillingMode = 'file_export') {
  // Befintliga prov följer 26.A. Senare leveranser väljer meddelandeversion efter provklockan.
  const edition = days.guide27 ? '27.A:r1' : '26.A:r3'
  const guideVersionFor = (code: 'Z03' | 'Z05') => days.guide27
    ? selectRulebookVersion({ family: 'PRODAT', code, asOf: new Date() })
    : { selectedVersion: 'E2SE6A', messageTypeToken: 'PRODAT:D:97A:UN:E2SE6A' }
  const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await stack.db().query<T>(sql, params)).rows
  const seed = async (sql: string, params: unknown[]) => {
    const db = stack.db()
    await db.exec('set session_replication_role=replica')
    try { await db.query(sql, params) } finally { await db.exec('set session_replication_role=origin') }
  }
  async function switchIn(c: Principal, mode: 'regular' | 'withdrawal' | 'unplanned' | 'extra' = 'regular',
    existing?: { customer: string; site: string; pointId: string; identity: string } & (
      { contract: string; point: string; reference: string; customerType?: 'private' | 'business'; signSaved?: (legal: string) => Promise<void>; website?: { version: string; business: boolean } } | { transferred: true }
    )) {
    const intake = existing && 'contract' in existing ? existing : undefined
    const web = intake?.website
    const business = web?.business ?? (intake?.customerType === 'business')
    const kind = business ? 'business' : 'private'
    const qualifier = business ? 'SE1' : 'SE2'
    const transferred = existing && 'transferred' in existing
    const cancelled = mode === 'withdrawal'
    const start = cancelled ? new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10) : days.start
    const identity = existing?.identity ?? (cancelled ? '199001011235' : mode === 'unplanned' ? '199001011236' : mode === 'extra' ? '199001011237' : '199001011234')
    const { customer, site, pointId } = existing ?? { customer: randomUUID(), site: randomUUID(), pointId: randomUUID() }
    const contract = intake?.contract ?? randomUUID()
    const [switchId, z03, request] = Array.from({ length: 3 }, () => randomUUID())
    const version = web?.version ?? randomUUID()
    const drafts = intake ? await rows<{ id: string }>(
      `select id from contract_price_snapshots
        where company_id=$1 and customer_id=$2 and contract_id=$3 and valid_from=$4 and source=$5`,
      [c.id, customer, contract, start, web ? 'website_customer_applications' : 'pricing_engine'],
    ) : []
    // A handwritten draft can keep the price on the contract until signature
    // preparation. Verify the saved terms before constructing the same fixture
    // receipt. Never substitute a missing catalog or website receipt.
    const deferred = intake?.signSaved && !web && drafts.length === 0
    if (deferred) {
      expect(await rows(`select (price_snapshot->>'fixedPriceOrePerKwh')::int as rate
        from customer_contracts where company_id=$1 and customer_id=$2 and id=$3
          and status='draft' and contract_price_snapshot_id is null and contract_offer_id is null
          and source_type='manual_override' and contract_type='fixed' and requested_start_date=$4
          and not exists (select 1 from contract_price_snapshots where company_id=$1 and contract_id=$3)`,
        [c.id,customer,contract,start])).toEqual([{ rate: 100 + c.n * 20 }])
    } else if (intake) expect(drafts).toHaveLength(1)
    const price = intake && !deferred ? drafts[0].id : randomUUID()
    const point = intake?.point ?? (mode === 'unplanned' ? '735999888000000093' : mode === 'extra' ? '735999888000000109' : cancelled ? ['735999888000000055', '735999888000000062', '735999888000000079', '735999888000000086'][c.n - 1] : ['735999888000000017', '735999888000000024', '735999888000000031', '735999888000000048'][c.n - 1])
    const li = 'LI' + randomUUID().replaceAll('-', '').slice(0, 20)
    const sender = await resolveCanonicalTenantEdielIdentity({ companyId: c.id, environment: 'test' })
    expect(sender).toMatchObject({ legalEdielId: c.ediel, transportEdielId: gridex.ediel, representedByTransportAgent: c.id !== gridex.id })
    const [{ brp }] = await rows<{ brp: string }>("select brp_ediel_id brp from ediel_brp_settings where company_id=$1 and environment='test'", [c.id])
    const rendered = renderProdat({
      code: 'Z03', mode: 'test', variant: 'L', portalSnapshot: { reasonForTransaction: 'Z22', meteringMethod: 'Z03' },
      actor: { senderEdielId: sender.transportEdielId, receiverEdielId: NETWORK }, route: { applicationReference: '23-DDQ-PRODAT' },
      version: guideVersionFor('Z03'),
      context: {
        code: 'Z03', bgmReference: 'DOC' + c.n, transactionReference: li, senderEdielId: sender.transportEdielId, receiverEdielId: NETWORK,
        legalSenderId: sender.legalEdielId, legalReceiverId: NETWORK, customerName: 'Syntetisk Kund', customerId: identity, customerIdCodeListQualifier: qualifier,
        customerIdAgency: '260', meterPointId: point, meterPointIdAgency: '9', gridAreaId: 'TES', startDate: start, customerAddress: 'Street', customerCity: 'Town', customerPostalCode: '12345', customerCountry: 'SE',
        siteAddress: 'Street', siteCity: 'Town', sitePostalCode: '12345', siteCountry: 'SE', reasonForTransaction: 'Z22', meteringMethod: 'Z03', powerOfAttorneyReference: intake?.reference ?? 'POA', balanceResponsibleId: brp, dependentConditionFacts: { market: 'electricity', endUserAddressObjects: [selectedAddressFact(point, c.id, '9', identity, ['Street'], qualifier)], invoiceeObjects: [selectedInvoiceeFact(point, c.id, '9', identity, ['Street'], qualifier, '12345', 'Town')] }
      }
    })
    const raw = EdifactEnvelopeCodec.encode({
      sender: sender.transportEdielId, receiver: NETWORK, senderQualifier: '14', receiverQualifier: '14', applicationReference: '23-DDQ-PRODAT',
      acknowledgementRequest: true, environment: 'test', interchangeReference: (transferred ? 'NEW' : cancelled ? 'BACK' : mode === 'unplanned' ? 'FREE' : mode === 'extra' ? 'MORE' : 'IN') + c.n, messages: [{ messageReference: 'M' + c.n, messageTypeToken: guideVersionFor('Z03').messageTypeToken, businessSegments: rendered.segments }]
    })
    expect(raw).toContain('NAD+FR+' + c.ediel + ':160:SVK+++++++SE')
    expect(raw).toContain('NAD+Z02+' + c.brp)
    expect(rendered.issues.filter(i => i.severity === 'error')).toEqual([])
    if (intake) {
      // Simulated network verification and Z03 transport. A saved contract can run its own signing step.
      // Keep the actual customer graph produced by admin or website intake.
      await seed('update customer_sites set grid_owner_id=$3 where company_id=$1 and id=$2 and customer_id=$4', [c.id,site,c.grid,customer])
      await seed(`update metering_points set grid_owner_id=$3,grid_owner_ediel_id=$4,ediel_metering_point_id=$5,grid_area_code='TES'
        where company_id=$1 and id=$2 and customer_id=$6 and site_id=$7`, [c.id,pointId,c.grid,NETWORK,point,customer,site])
      if (!intake.signSaved) await seed(`update customer_contracts set status='signed',contract_version='v1',signed_version='v1'
        where company_id=$1 and id=$2 and customer_id=$3 and metering_point_id=$4`, [c.id,contract,customer,pointId])
    } else {
      if (!transferred) {
        await seed(`insert into customers(id,company_id,customer_type,full_name,personal_number) values ($1,$2,'private','Syntetisk Kund',$3)`, [customer, c.id, identity])
        await seed(`insert into customer_sites(id,company_id,customer_id,facility_id,grid_owner_id) values ($1,$2,$3,$4,$5)`, [site, c.id, customer, point, c.grid])
        await seed(`insert into metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,ediel_metering_point_id,meter_point_id,grid_owner_id,grid_owner_ediel_id,grid_area_code)
        values ($1,$2,$3,$4,$4,$5,$5,$5,$6,$7,'TES')`, [pointId, c.id, customer, site, point, c.grid, NETWORK])
      }
      await seed(`insert into customer_contracts(id,company_id,customer_id,site_id,metering_point_id,status,signed_at,contract_version,signed_version,requested_start_date) values ($1,$2,$3,$4,$5,'signed',now()-interval '1 day','v1','v1',$6)`, [contract, c.id, customer, site, pointId, start])
    }
    if (web) {
      // The website transaction has already locked the price and the publication.
      // Add only the simulated signature, leaving the offer and its price untouched.
      await seed(`update customer_contracts set signed_at='2026-11-01T10:00:00Z',
        commercial_snapshot=jsonb_build_object('price',price_plan_version_id), legal_snapshot=jsonb_build_object('legal',legal_bundle_version_id),
        snapshot_hash=(select snapshot_hash from contract_price_snapshots where id=$4),
        signature_snapshot=jsonb_build_object('contractId',id),
        signature_snapshot_sha256=encode(sha256(convert_to(jsonb_build_object('contractId',id)::text,'UTF8')),'hex')
        where company_id=$1 and customer_id=$2 and id=$3 and contract_price_snapshot_id=$4`, [c.id, customer, contract, price])
    } else {
      const rate = 100 + c.n * 20
      const [assignment, pub, product, legal, publication] = Array.from({ length: 5 }, () => randomUUID())
      await quietly(stack.db(), `
        insert into tenant_contract_assignments(id,company_id,contract_product_version_id,status,website_publication_allowed) values('${assignment}','${c.id}','${product}','active',true);
        insert into contract_publications(id,assignment_id,channel) values('${pub}','${assignment}','website');
        insert into contract_product_versions(id,contract_product_id,version_number,status,locked_at,power_of_attorney_required,customer_type,contract_type,pricing_model,content_sha256,energy_direction)
          values('${product}',gen_random_uuid(),1,'approved',now(),false,'${kind}','fixed','fixed',encode(sha256('1-${product}'),'hex'),'consumption');
        insert into tenant_contract_channels(assignment_id,channel,status) values('${assignment}','website','active');
        insert into contract_offers(company_id,name,slug,offer_version,contract_product_id,contract_product_version_id,lifecycle_status,is_active,status,vat_rate)
          select '${c.id}','Fast','fast-${product}','v1',contract_product_id,id,'published',true,'active',0.25 from contract_product_versions where id='${product}';
        insert into legal_bundle_versions(id,company_id,contract_product_version_id,version_number,legal_mode,content_sha256,status,locked_at,unresolved_variables,rendered_snapshot)
          values('${legal}','${c.id}','${product}',1,'ops_standard',encode(sha256('3-${legal}'),'hex'),'published',now(),'{}','{"schema":"gridex_legal_bundle_v5"}');
        insert into contract_publication_versions(id,contract_publication_id,version_number,contract_product_version_id,price_plan_version_id,legal_bundle_version_id,status,locked_at,offer_reference,legacy_public_contract_offer_id,customer_type,channel,content_sha256,energy_direction)
          values('${publication}','${pub}',1,'${product}','${version}','${legal}','published',now(),'PROV-${publication}',gen_random_uuid(),'${kind}','website',encode(sha256('4-${publication}'),'hex'),'consumption');
        update customer_contracts set contract_product_version_id='${product}',contract_publication_version_id='${publication}',price_plan_version_id='${version}',legal_bundle_version_id='${legal}',
          commercial_snapshot=jsonb_build_object('price','${version}'),legal_snapshot=jsonb_build_object('legal','${legal}') where id='${contract}';`)
      const bases = [{ source_type: 'fixed', weight_percent: 100, fixed_price_sek_per_kwh: rate / 100, price_area: 'SE3', label: 'Fast pris' }]
      const snapshot = {
        snapshot_schema: 'gridex_contract_pricing_v7_signed_receipt', pricing_model: 'fixed', price_area: 'SE3', energy_direction: 'consumption',
        fixed_price_ore_per_kwh: rate, base_price_components: bases, interval_resolution: 'monthly', vat_rate: 25
      }
      if (!intake) await seed(`update customers set customer_number=$2,email=$3,invoice_email=$3,billing_street='Street',billing_postal_code='12345',billing_city='Town' where id=$1`, [customer, transferred ? identity : point, (transferred ? identity : point) + '@example.invalid'])
      if (intake?.signSaved) {
        await seed(`update customer_contracts set snapshot_hash=$2,contract_price_snapshot_id=$3,price_area_used='SE3'
          where id=$1 and company_id=$4`, [contract,sha256(JSON.stringify(snapshot)),price,c.id])
      } else await seed(`update customer_contracts set snapshot_hash=$6,signature_snapshot=jsonb_build_object('contractId',id),signature_snapshot_sha256=encode(sha256(convert_to(jsonb_build_object('contractId',id)::text,'UTF8')),'hex'),contract_price_snapshot_id=$2,price_area_used='SE3',contract_type='fixed',fixed_price_ore_per_kwh=$3,invoice_email=$4,
        starts_at=$5::date,signed_at=$5::date-interval '31 days' where id=$1`, [contract, price, rate, point + '@example.invalid', start, sha256(JSON.stringify(snapshot))])
      await seed(`insert into price_plan_versions(id,company_id,price_plan_id,version_number,status,locked_at,content_sha256) values($1,$2,gen_random_uuid(),1,'active',now(),repeat('a',64))`, [version, c.id])
      if (intake && !deferred) {
        // A real unsigned draft already owns this price date. Attach the prepared price to it.
        await seed(`update contract_price_snapshots set price_plan_version_id=$5,snapshot_json=$6,snapshot_hash=$7,
          source='signature_prepare',pricing_model='fixed',snapshot_schema_version='gridex_contract_pricing_v7_signed_receipt',
          base_price_components_snapshot=$9 where id=$1 and company_id=$2 and customer_id=$3 and contract_id=$4 and valid_from=$8 and source='pricing_engine'`,
          [price,c.id,customer,contract,version,JSON.stringify(snapshot),sha256(JSON.stringify(snapshot)),start,JSON.stringify(bases)])
      } else await seed(`insert into contract_price_snapshots(id,company_id,customer_id,contract_id,price_plan_version_id,snapshot_json,snapshot_hash,valid_from,source,pricing_model,snapshot_schema_version,base_price_components_snapshot)
        values ($1,$2,$3,$4,$5,$6,$7,$8,'signature_prepare','fixed','gridex_contract_pricing_v7_signed_receipt',$9)`, [price, c.id, customer, contract, version, JSON.stringify(snapshot), sha256(JSON.stringify(snapshot)), start, JSON.stringify(bases)])
    }
    if (intake?.signSaved) {
      const [{legal}] = await rows<{legal:string}>('select legal_bundle_version_id as legal from customer_contracts where id=$1 and company_id=$2',[contract,c.id])
      await intake.signSaved(legal)
    }
    await seed(`insert into supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,customer_contract_id,contract_id,grid_owner_id,request_type,incoming_supplier_name,status,outbound_z03_message_id,rff_li_reference,requested_start_date,prodat_variant,prodat_reason)
    values ($1,$2,$3,$4,$5,$6,$6,$7,$8,'Syntetisk leverantör','submitted',$9,$10,$11,$12,$13)`, [switchId, c.id, customer, site, pointId, contract, c.grid, 'switch', z03, li, start, 'L', 'Z22'])
    await seed(`insert into outbound_requests(id,company_id,customer_id,request_type,source_type,source_id,status,payload) values ($1,$2,$3,'supplier_switch','supplier_switch_request',$4,'sent','{"environment":"test"}')`, [request, c.id, customer, switchId])
    await seed(`insert into ediel_messages(id,company_id,direction,message_standard,message_family,message_code,environment,customer_id,site_id,metering_point_id,switch_request_id,source_operation_id,intent_id,outbound_request_id,status,raw_payload,immutable_payload_hash,immutable_rendered_at,created_by,sender_ediel_id,receiver_ediel_id,application_reference,communication_route_id,route_profile_id,canonical_rule_pack_id,rule_profile_version_id,rule_pack_checksum)
      select $1,$2,'outbound','edifact','PRODAT','Z03','test',$3,$4,$5,$6::uuid,$6::uuid::text,$7,$8,$9,$10,$11,now(),$12,$13,$14,'23-DDQ-PRODAT',$15,$16,id,gen_random_uuid(),source_hash from ediel_rule_packs where family='PRODAT' and guide_version=$17`, [z03, c.id, customer, site, pointId, switchId, randomUUID(), request, 'sent', raw, sha256(raw), c.actor, gridex.ediel, NETWORK, c.route, c.profile, days.guide27 ? '27.A' : '26.A'])
    await seed(`update ediel_messages set status='sent',message_sent_at=now(),process_type='supplier_switch',transaction_reference=$2 where id=$1`, [z03, li])
    if (billing === 'internal_drafts') {
      // Only the external send is simulated. A negative acknowledgement must
      // resolve the original document reference through the normal matcher.
      const { parseEdifactPayload } = await import('@/lib/inbound-mail/edielEmailParser')
      const { bgmReference } = parseEdifactPayload(raw)
      expect(bgmReference).toBeTruthy()
      await seed('update ediel_messages set bgm_reference=$3, external_reference=$3 where company_id=$1 and id=$2',
        [c.id, z03, bgmReference])
    }
    await seed(`insert into gridex_ediel_transport.attempts(id,message_id,company_id,environment,actor_user_id,owner,binding,entered_at,observed_at,classification,provider_result)
    values (gen_random_uuid(),$1,$2,'test',$3,'{}',$4::jsonb,now(),now(),'accepted','{"accepted":["recipient@example.invalid"],"rejected":[]}')`, [z03, c.id, c.actor, JSON.stringify({ originalHash: sha256(raw), to: 'recipient@example.invalid' })])
    return { c, start, li, identity, customer, site, pointId, point, contract, switchId, z03, request, price, version, qualifier }
  }
  async function withdraw(c: Principal, existing?: Awaited<ReturnType<typeof switchIn>>) {
    const a = existing ?? await switchIn(c, 'withdrawal')
    const signedAt = new Date(Date.now() - 86400_000).toISOString()
    const { createCustomerCase } = await import('@/lib/customer-cases/db')
    const row = await createCustomerCase({
      companyId: c.id, customerId: a.customer, siteId: a.site, meteringPointId: a.pointId, customerContractId: a.contract, supplierSwitchRequestId: a.switchId,
      outboundRequestId: a.request, caseType: 'withdrawal', title: 'Ångrat byte', agreementChannel: 'web', isDistanceAgreement: true, agreementCreatedAt: signedAt,
      withdrawalInformationSentAt: signedAt, deliveryStartAt: a.start + 'T00:00:00+01:00', prodatSentAt: new Date().toISOString(), switchSubtype: 'L', actorUserId: c.actor
    })
    expect(row).toMatchObject({ withdrawal_possible: true, cancellation_required: true, billing_blocked: true, cancellation_status: 'manual_review', cancellation_ediel_message_id: null, next_action: expect.stringContaining('leverantörsbytet') })
    expect(await rows('select id from customer_supply_periods where company_id=$1 and contract_id=$2', [c.id, a.contract])).toEqual([])
  }
  type Account = Awaited<ReturnType<typeof switchIn>>
  async function gridRefusal(a: Account) {
    const { parseEdifactPayload } = await import('@/lib/inbound-mail/edielEmailParser')
    const { matchOutboundRequestForInbound } = await import('@/lib/inbound-mail/inboundMatcher')
    const { applyCanonicalInboundAckStatusUpdate } = await import('@/lib/inbound-mail/canonicalInboundAckStatusUpdater')
    const companyId = a.c.id
    const [m] = await rows<{ raw_payload: string }>(
      'select raw_payload from ediel_messages where id=$1 and company_id=$2', [a.z03, companyId])
    const original = parseEdifactPayload(m.raw_payload)
    expect(original.bgmReference).toBeTruthy()
    expect(original.senderEdielId).toBe(gridex.ediel)
    expect(original.receiverEdielId).toBe(NETWORK)
    const mail = crypto.randomUUID()
    const raw = `UNA:+.? 'UNB+UNOC:3+${NETWORK}:14+${gridex.ediel}:14+261102:1020+I++23-DDQ-PRODAT++++1'` +
      `UNH+1+APERAK:D:96A:UN:E2SE6A'BGM+++27'RFF+ACW:${original.bgmReference}'ERC+42::260'` +
      "FTX+AAO++314::260+Felaktigt Sekvensnummer 4'UNT+6+1'UNZ+1+I'"
    await rows(`insert into inbound_email_messages(id,company_id,mailbox_id,environment,internet_message_id,received_at,
      from_address,to_address,raw_email,raw_edifact_payload,processing_status,match_status)
      values ($1,$2,$3,'test','refusal@example.invalid','2026-11-02T09:20:00Z','sender@example.invalid',
        'configured@example.invalid',$4,$4,'received','matched')`, [mail, companyId, id(50), raw])
    const input = { companyId, environment: 'test', parsed: parseEdifactPayload(raw), inboundEmailMessageId: mail } as const
    expect(input.parsed.references.ACW).toEqual([original.bgmReference])
    const outboundMatch = await matchOutboundRequestForInbound(input)
    expect(outboundMatch).toMatchObject({
      status: 'matched', entityType: 'outbound_request', entityId: a.request, correlatedOutboundMessageId: a.z03,
    })
    const result = await applyCanonicalInboundAckStatusUpdate({
      ...input, outboundMatch,
      meteringPointMatch: { status: 'missing', entityType: null, entityId: null, confidence: 0, reasons: [], candidates: [] },
    })
    expect(result).toMatchObject({ status: 'manual_review', matchStatus: 'negative_aperak' })
    expect(await rows(`select priority,status from customer_operation_tasks where company_id=$1 and customer_id=$2
        and task_type='ediel_negative_aperak'`, [companyId, a.customer])).toEqual([{ priority: 'urgent', status: 'open' }])
    expect(await rows('select status from supplier_switch_requests where id=$1 and company_id=$2',
      [a.switchId, companyId])).toEqual([{ status: 'rejected' }])
  }

  async function planMove(a: Account, day: string) {
    const { supabaseService } = await import('@/lib/supabase/service')
    const { error } = await supabaseService.rpc('gridex_close_customer_lifecycle_v1', { p_company_id: a.c.id, p_customer_id: a.customer, p_actor_user_id: a.c.actor, p_mode: 'move_out', p_move_out_date: day, p_reason: 'Utflytt', p_note: 'Anmäld utflytt', p_create_follow_up_task: false })
    if (error) throw error
  }
  async function invoice(a: Account, month: string, period: string, hours: number, stage: RunStage = uninterrupted) {
    const { c } = a
    const input = { companyId: c.id, billingMonth: month }
    const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
    const { calculatePricingPreviewForBillingMonth } = await import('@/lib/pricing/engine')
    const { prepareInvoiceDraftsForReview } = await import('@/lib/billing/invoiceReviewPrepare')
    const result = await stage('underlays', () => generateBillingUnderlaysForMonth({ ...input, createdBy: c.actor }))
    expect(result.readyForPricing, JSON.stringify(result)).toBe(1)
    const priced = await stage('pricing', () => calculatePricingPreviewForBillingMonth({ ...input, persist: true }))
    expect(priced, JSON.stringify(priced.errors)).toMatchObject({ priced: 1, errors: [] })
    const drafts = await stage('invoice', () => prepareInvoiceDraftsForReview({ ...input, environment: 'test', provider: 'file_export', actorUserId: c.actor }))
    if (stage === uninterrupted) expect(drafts, JSON.stringify(drafts)).toMatchObject({ created: 1, errors: [], failed: 0 })
    else {
      expect(drafts, JSON.stringify(drafts)).toMatchObject({ errors: [], failed: 0 })
      expect(drafts.created + drafts.alreadyPrepared).toBe(1)
    }
    const generated = await rows(`select i.customer_id,i.customer_contract_id,i.total_kwh::float8 kwh,i.amount_inc_vat::float8 amount,u.supply_period_id,p.status,(p.calculation_snapshot#>>'{payment_terms,due_days}')::int due_days
      from invoice_export_items i join billing_underlays u on u.company_id=i.company_id and u.id=i.billing_underlay_id
      join customer_invoices p on p.company_id=i.company_id and p.invoice_export_item_id=i.id
      where i.company_id=$1 and u.underlay_year=$2 and u.underlay_month=$3`, [c.id, ...month.split('-').map(Number)])
    expect(generated).toEqual([{ customer_id: a.customer, customer_contract_id: a.contract, kwh: hours * c.n, amount: hours * c.n * (100 + 20 * c.n) / 80, supply_period_id: period, status: 'draft', due_days: 20 + c.n }])
  }
  async function readings(a: Account, day: string, hours = 24, options: MeterOptions = {}) {
    const { c } = a
    const saved = await meterDay(stack.db(), {
      companyId: c.id, actorUserId: c.actor, pointId: a.pointId, external: a.point, customerId: a.customer,
      siteId: a.site, gridId: c.grid, sender: c.ediel, agent: gridex.ediel, receiver: NETWORK
    }, day, options.quarter ? c.n / 4 : c.n, options)
    expect(saved.count).toBe(hours)
    return saved.source
  }
  async function stageActivation(a: Account, stage: RunStage = uninterrupted) {
    const { c } = a
    const raw = buildCancellationProspectiveZ04({ external: a.point, receiver: NETWORK, sender: c.ediel, brpEdielId: c.brp, customerIdentity: { id: a.identity }, gridAreaCode: 'TES', caseReference: a.li, requestedStartDate: days.start, settlementMethod: days.settlement }, days.guide27 ? new Date() : undefined)
      .replace('+' + c.ediel + ':14+', '+' + gridex.ediel + ':14+')
    const source = await receive(stack.db(), c, raw.replaceAll(a.identity + ':SE2:260', a.identity + ':' + a.qualifier + ':260'), 'Z04', undefined, edition)
    await stage('Z04', () => processInboundEdielMessage({ actorUserId: c.actor, edielMessageId: source }))
    const events = await rows('select message,payload from ediel_message_events where ediel_message_id=$1 order by created_at desc limit 2', [source])
    const periods = await rows<{ id: string }>(`select id from customer_supply_periods where company_id=$1 and contract_id=$2 and source_message_id=$3 and source_switch_request_id=$4`, [c.id, a.contract, source, a.switchId])
    expect(periods, JSON.stringify(events)).toHaveLength(1)
    return periods[0].id
  }
  async function activate(a: Account, stage: RunStage = uninterrupted) {
    const { c } = a
    const period = await stageActivation(a, stage)
    await stage('activation', () => advanceSupplyMarketDeadlines({ actorUserId: c.actor, companyId: c.id, limit: 10 }))
    expect(await rows('select status from customer_supply_periods where id=$1', [period])).toEqual([{ status: 'active' }])
    return period
  }
  async function stageMoveOut(a: Account) {
    const { c } = a
    const endRef = 'END' + a.point.slice(-4)
    const raw = EdifactEnvelopeCodec.encode({
      sender: NETWORK, receiver: gridex.ediel, senderQualifier: '14', receiverQualifier: '14', applicationReference: '23-DDQ-PRODAT',
      acknowledgementRequest: true, environment: 'test', interchangeReference: endRef, messages: [{
        messageReference: 'Z' + c.n, messageTypeToken: guideVersionFor('Z05').messageTypeToken, businessSegments: [
          'BGM+Z05+' + endRef + '+9+AB', 'DTM+137:' + days.start.replaceAll('-', '') + '0600:203', 'DTM+ZZZ:1:805', 'NAD+FR+' + NETWORK + ':160:SVK+++++++SE', 'NAD+DO+' + c.ediel + ':160:SVK+++++++SE',
          'LIN+1++' + a.point + ':::9', 'DTM+93:' + days.end.replaceAll('-', '') + '0000:203', 'CCI++Z13', 'CAV+Z23', 'RFF+LI:' + endRef, 'RFF+Z05:TES',
          'NAD+UD+' + a.identity + ':' + a.qualifier + ':260++Syntetisk Kund+Street+Town++12345+SE', 'NAD+IT+' + a.point + '::9+++Street+Town++12345+SE', 'NAD+Z02+' + c.brp + ':160:SVK'
        ]
      }]
    })
    const source = await receive(stack.db(), c, raw, 'Z05', undefined, edition)
    await processInboundEdielMessage({ actorUserId: c.actor, edielMessageId: source })
    return source
  }
  async function moveOut(a: Account, period: string, waitForMarketEnd?: () => Promise<void>) {
    const { c } = a
    const source = await stageMoveOut(a)
    await advanceSupplyMarketDeadlines({ actorUserId: c.actor, companyId: c.id, limit: 10 })
    if (waitForMarketEnd) {
      expect(await rows('select status,source_end_message_id from customer_supply_periods where company_id=$1 and id=$2', [c.id, period]))
        .toEqual([{ status: 'ending', source_end_message_id: source }])
      await waitForMarketEnd()
      await advanceSupplyMarketDeadlines({ actorUserId: c.actor, companyId: c.id, limit: 10 })
    }
    expect(await rows('select status,source_end_message_id from customer_supply_periods where company_id=$1 and id=$2', [c.id, period]),
      JSON.stringify(await rows('select message,payload from ediel_message_events where ediel_message_id=$1 order by created_at desc limit 2', [source]))).toEqual([{ status: 'ended', source_end_message_id: source }])
  }
  return { start: ({ journey = false } = {}) => stack.start(db => prepare(db, billing, journey)), switchIn, gridRefusal, stageActivation, activate, stageMoveOut, moveOut, readings, withdraw, invoice, planMove }
}
