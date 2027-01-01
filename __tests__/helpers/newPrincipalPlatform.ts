import { vi } from 'vitest'
// r4456 24.2. Gemensam provplattform utan ett enda bolag. Endast referensdata,
// inloggningskonton, brevlåda och driftsförutsättningar före första användarsteget.
import type { PGlite } from '@electric-sql/pglite'
import { createSyntheticEdielRecipientFixture } from './syntheticEdielRecipientFixture'
import { parseActorRegistryXml } from '@/lib/actor-registry/parseActorRegistryXml'
import { applyActorImportRoleScope } from '@/lib/actor-registry/importRoleScope'
import { readdirSync, readFileSync } from 'node:fs'
import { REQUIRED_PLATFORM_SCHEMA_VERSION } from '@/lib/platform/schemaReadiness'
import { getRoleProfilePermissions } from '@/lib/admin/accessModel'
import { EDIEL_RULE_EDITION_PUBLISHED } from '@/lib/ediel/ruleEditionPublished.generated'
import { BUILD, FINGERPRINT } from './productionActivationDatabase'
import { APPROVER, GRIDEX_ACTOR, PLATFORM_ADMIN, REGISTRAR, SHARED_ADDRESS, seed, uid } from './newBusinessGateDatabase'
import { BRP, OTHER_BRP, GRID, OTHER_GRID, loadRetentionCatalogs } from './registeredSupplyBasisFixture'
import { applyForwardMigration, isCaptured, topLevelStatements } from './forwardMigration'
import { applyProductionOffset } from './productionOffsetMigrations'
import { insertMigrationReferenceRows } from './migrationReferenceRows'
import { installSendLockFunctions } from './pendingMigrations'
import { addProductionConstraints } from './r443ProductionForm'

export function acceptIncoming(_source: Buffer) {
  void _source
  throw new Error('Brevlådan är stängd utanför det lokala transportprovet')
}
export const useNativeTransportProof: boolean = false
export async function advancePrincipalClock(at: Date) {
  vi.setSystemTime(at)
}
export const transportId = '51001'
export const supplierId = '40003'
export const users = [
  { id: uid(1201), email: 'ansvarig@prov.example.invalid' },
  { id: uid(1202), email: 'registrator@prov.example.invalid' },
  { id: uid(1203), email: 'granskare@prov.example.invalid' },
]

// Lokal ersättning för Storage. Liksom tjänsten håller den filerna utanför SQL
// och registrerar metadata först vid en verklig uppladdning. Inga avtalsrader
// eller bevis skapas av lagringsadaptern.
function storageService(db: PGlite) {
  const files = new Map<string, Blob>()
  async function upload(bucket: string, path: string, file: Blob | Buffer) {
    const key = bucket + '/' + path
    if (files.has(key)) throw Error('Dokumentet finns redan')
    const bytes = file instanceof Blob ? file : new Blob([new Uint8Array(file)], { type: bucket === 'ediel-files' ? 'message/rfc822' : 'application/pdf' })
    const inserted = await db.query(`insert into storage.objects(bucket_id,name,metadata)
      select id,$2,jsonb_build_object('size',$3::bigint,'mimetype',$4::text)
      from storage.buckets where id=$1 and not public returning id`, [bucket, path, bytes.size, bytes.type])
    if (inserted.rows.length !== 1) throw Error('Okänd lagringsplats')
    files.set(key, bytes)
    return { data: { path }, error: null }
  }
  return { upload, get: (key: string) => files.get(key) }
}
export let customerFiles: ReturnType<typeof storageService>

function gridCertificate() {
  const fixture = createSyntheticEdielRecipientFixture({ commonName: 'Provnat ' + GRID.ediel, subjectEmail: 'nat@prov.example.invalid' })
  return { pem: fixture.leaf.toString(), fingerprint: fixture.fingerprint, anchor: fixture.anchorPem, crl: fixture.cleanCrl,
    openEnvelope: fixture.openEnvelope, dispose: fixture.dispose }
}

let recipient: ReturnType<typeof gridCertificate>
export function principalRecipient() { return recipient }

/** everyMigration: alla migreringar efter schemabilden, som i drift. Annars bara de som resan behöver. */
export async function platform(db: PGlite, everyMigration = false, beforeRoles: string[] = []) {
  await db.exec(`insert into storage.buckets(id,name,public) values
    ('ediel-files','ediel-files',false),
    ('customer-documents','customer-documents',false),
    ('customer-contract-documents','customer-contract-documents',false) on conflict do nothing`)
  customerFiles = storageService(db)
  await db.exec('grant usage on schema extensions to service_role')
  await loadRetentionCatalogs(db)
  await installSendLockFunctions(db)
  await db.exec(addProductionConstraints(false))
  for (const [file, table] of [
    ['20261021052940_ediel_swedish_utilts25a5_registry_and_source_editions', 'gridex_ediel_readiness.source_editions'],
    ['20261001070000_ediel_finance_copy_class_retention', 'gridex_ediel_retention.finance_class_catalog'],
    ['20261001071000_ediel_invoice_file_copy_class_retention', 'gridex_ediel_retention.invoice_file_catalog'],
    ['20261002160000_tenant_invoice_provider_selection', 'public.invoice_provider_catalog'],
    ['20261002180000_invoice_file_export', 'public.invoice_provider_catalog'],
  ]) {
    const sql = readFileSync('supabase/migrations/' + file + '.sql', 'utf8')
    await db.exec(topLevelStatements(sql).find(s => s.startsWith('INSERT INTO ' + table))!)
  }
  const needed = [
    '20261226400000_company_new_business_gate', '20261226410000_ediel_rule_edition_agt_retest_window',
    '20261231870000_ediel_portal_proof_super_admin_approval', '20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient',
    '20270120543000_brp_onboarding_register', '20270120543100_agent_activation', '20270120543200_onboarding_routes',
    '20270120543300_ediel_operations_contact',
    '20270120588001_inbound_claim_order', '20270120596000_planned_move_out_history_need',
    '20270120600000_former_customer_billing_period', '20270120600001_e66_supply_observation',
    '20270120600002_e66_ownership_review', '20270120600003_e66_resolve_period_review', '20270120601000_e66_unknown_point',
    '20270120602000_ediel_prodat_receive_every_subtype',
    '20270120631001_manual_underlay_meter_receipts',
    '20270120632001_sender_profile_approval', '20270120633001_imported_contract_pdf_archive',
    '20270120634001_customer_number_series',
    '20270120635001_catalog_intake_price_receipt',
    '20270120636001_bill_consumption_before_scheduled_end',
    '20270120637001_ack_shared_grid_owner',
    '20270120639001_imported_contract_price_hash',
    '20270120640001_shared_grid_owner_scope',
    '20270120655001_production_attestation',
    '20270120655701_attestation_lock_order',
    '20270120679083_shared_smime_recovery',
    '20270120679084_verified_grid_owner_routes',
    '20270120679085_optional_attested_system',
    '20270120679086_verified_grid_owner_source',
    '20270120679087_verified_grid_owner_link',
    '20270120679088_verified_grid_owner_switch',
    '20270120679089_verify_imported_grid_owners',
    '20270120679090_verified_intake_grid_owners',
    '20270120679092_verified_manual_contact',
    '20270120679093_platform_recipient_trust',
    '20270120679098_tenant_provisioning_manual_start_jobs',
    '20270120679500_ediel_test_case_register',
    '20270120679501_ediel_agt_test_run_lock',
    '20270120679502_ediel_test_settings_single_switch',
    '20270120679302_ediel_rule_edition_utilts_header',
    '20270120679503_ediel_company_readiness_repairs',
    '20270120679504_ediel_wizard_and_brp_single_switch',
    '20270120679505_ediel_test_and_route_references',
    '20270120679506_ediel_system_test_cleanup_and_settings',
    '20270120679507_registry_route_closure_keeps_company_live',
    '20270120680240_moved_grid_owner_route_opens',
    '20270120680241_grid_owner_send_approval',
    '20270120680242_reopened_route_keeps_registry_link',
    '20270120680243_approved_snapshot_reads_one_row',
    '20270120680634_first_switch_role_permissions',
    '20270120680635_automation_account_every_company',
    '20270120680636_chosen_balance_responsible',
  ]
  const later = everyMigration ? readdirSync('supabase/migrations')
    .filter(file => /^\d{14}_.*\.sql$/.test(file) && !isCaptured(file)).map(file => file.slice(0, -4)) : []
  for (const name of everyMigration ? [...new Set([...needed, ...later])].sort() : [...needed, ...beforeRoles]) await applyForwardMigration(db, name)
  if (!everyMigration) await applyProductionOffset(db)

  await insertMigrationReferenceRows(db, [
    'gridex_correction_process.epochs', 'gridex_contract_source_intake.kinds',
    'gridex_ediel_transport.technical_expectation_editions', 'gridex_ediel_ack_guide.editions',
    'gridex_ediel_ack_guide.edition_extensions', 'gridex_ediel_ack_guide.err_reason_source_editions',
  ])

  const mapping = readFileSync('supabase/migrations/20260802203000_canonical_runtime_consistency_hardening.sql', 'utf8')
  await db.exec(mapping.match(/^insert into public.canonical_tenant_access_role_mapping[\s\S]*?;/m)![0])
  // Schemaexporten saknar grunddata och den privata funktion som migreringarna
  // 20260810190410 och 20260810224500 har flyttat. Använd dess riktiga kropp.
  const statements = (migration: string) => topLevelStatements(readFileSync('supabase/migrations/' + migration + '.sql', 'utf8'))
  // Återskapa registrerade profiler och versioner från plattformens migreringar.
  await db.exec('set search_path=public,extensions')
  for (const sql of statements('20260713100000_ediel_completion_and_platform_contract')) {
    if (/^(?:insert into public.ediel_rule_pack|with prodat_pack as|with packs as)/i.test(sql) &&
      /insert into public.ediel_(rule_packs|rule_pack_sources|message_profiles|runtime_capabilities|ack_rules)\(/i.test(sql)) await db.exec(sql)
  }
  const profiles = statements('20260822010000_prodat_26a_semantic_hardening')
  const update = profiles.findIndex(s => s.startsWith('update public.ediel_message_profiles profile'))
  if (update < 0 || !profiles[update + 1]?.includes('profile hardening incomplete')) throw Error('Profilernas registrering saknas.')
  await db.exec(profiles.slice(0, update + 2).join('\n') + '\ncommit;')
  const utilts = statements('20261021052940_ediel_swedish_utilts25a5_registry_and_source_editions')
  await db.exec(utilts.find(s => s.startsWith('DO $register_swedish_utilts25a5$'))!)
  await db.exec('reset search_path')
  const auth = statements('20260809191057_authenticate_integration_request_route_cost')
    .find(s => s.startsWith('create or replace function public.authenticate_integration_request_v1('))!
  await db.exec(auth.replace('public.authenticate_integration_request_v1(', 'private.authenticate_integration_request_v1_secret_internal('))
  const hidden = statements('20260810224500_canonical_review_remediation_v1')
    .find(s => s.startsWith('revoke all on function private.authenticate_integration_request_v1_secret_internal('))!
  await db.exec(hidden)
  const pricing = readFileSync('supabase/migrations/20260819070622_pr164_review_remediation_v2.sql', 'utf8')
  await db.exec(pricing.match(/^create or replace function private\.gridex_normalize_fixed_area_snapshot_v1[\s\S]*?^\$\$;$/m)![0])
  await db.exec('set search_path=public,extensions')
  for (const migration of [
    '20260714160000_canonical_contract_runtime_completion', '20260716140000_contract_legal_publication_single_source_completion',
    '20260716183000_contract_canonical_finalization',
  ]) for (const sql of statements(migration)) {
    if (/^(?:insert into public.legal_(?:templates|requirement_rules)\(|with template_seed\()/i.test(sql)) await db.exec(sql)
  }
  await db.exec('reset search_path')
  const accounts = [REGISTRAR, APPROVER, PLATFORM_ADMIN].map((id, i) => ({ id, email: 'platform' + i + '@prov.example.invalid' })).concat(users)
  // Användarrollerna i den lokala plattformskatalogen är förberedda för en
  // registrator och en oberoende granskare. Ingen har bolagsmedlemskap ännu.
  const permissions = ['communication.read', 'communication.write', 'customers.read', 'customers.write', 'contracts.read', 'contracts.write']
  const roles: Record<string, string[]> = {
    super_admin: getRoleProfilePermissions('super_admin'),
    company_admin: getRoleProfilePermissions('company_admin'),
    operations_agent: [...getRoleProfilePermissions('operations_agent'), ...permissions],
    // Bara i den syntetiska katalogen har registratorn även rätt att ange individuellt pris.
    operations_manager: [...getRoleProfilePermissions('operations_manager'), 'contracts.create', 'pricing.write'],
  }
  const keys = (entries: string[]) => [...new Set(entries)].map(k => "'" + k + "'").join(',')
  // Syntetisk extern aktörskatalog. Ingen av aktörerna har ännu kopplats till ett bolag.
  const market = [
    [GRIDEX_ACTOR, transportId, 'electricity_supplier'], [uid(941), supplierId, 'electricity_supplier'],
    [GRID.actor, GRID.ediel, 'grid_owner'], [OTHER_GRID.actor, OTHER_GRID.ediel, 'grid_owner'],
    [BRP.actor, BRP.ediel, 'balance_responsible'], [OTHER_BRP.actor, OTHER_BRP.ediel, 'balance_responsible'],
  ]
  const certificate = gridCertificate()
  recipient = certificate
  // Provnät är redan verifierat på plattformen när den första huvudmannen
  // ansluter. Koppla båda vägarna till samma fil och juridiska identitet.
  const gridXml = `<CompanyListMessage><Market Code="EL" CountryCode="SE"><Company>
    <Name>Provnät</Name><Key Type="EdielId">${GRID.ediel}</Key><Key Type="OrgNo">5555554321</Key><Role>Netowner</Role>
    ${['PRODAT', 'UTILTS'].map(family => `<EDIFACTDetails Type="${family}"><PartyId>${GRID.ediel}</PartyId>
      <InterchangePartyId>${GRID.ediel}</InterchangePartyId>
      ${family === 'PRODAT' ? '<SubAddress>PRODAT</SubAddress><ApplicationReference>23-DDQ-PRODAT</ApplicationReference>' : ''}
      <CommunicationAddress Type="SMTP">nat@prov.example.invalid</CommunicationAddress></EDIFACTDetails>`).join('')}
  </Company></Market></CompanyListMessage>`
  const [gridRecord] = applyActorImportRoleScope(parseActorRegistryXml(gridXml)).actors
  if (gridRecord?.edielId !== GRID.ediel || !gridRecord.orgNumber || gridRecord.routes.length !== 2) throw Error('Ogiltig provfil för Provnät')
  const literal = (text: string) => "'" + text.replaceAll("'", "''") + "'"
  await seed(db, `
    ${accounts.map(({ id, email }) => `
      insert into auth.users(id,email,email_confirmed_at) values ('${id}','${email}',now());
      insert into public.user_profiles(id,user_status) values ('${id}','active')`).join(';')};
    insert into public.admin_users(user_id,role,is_active) values
      ('${REGISTRAR}','super_admin',true),('${APPROVER}','super_admin',true),('${PLATFORM_ADMIN}','platform_admin',true);
    insert into public.permissions(key,name,is_active) select k,k,true from unnest(array[${keys(Object.values(roles).flat())},
      'ediel_testing.write','ediel_testing.attest']) k on conflict do nothing;
    insert into public.roles(key,name,scope) values ('company_admin','Bolagsadministratör','company'),
      ('operations_agent','Handläggare drift','company'),('operations_manager','Driftchef','company'),
      ('super_admin','Superadministratör','platform') on conflict do nothing;
    insert into public.user_roles(user_id,role_id,role,status,is_active)
      select user_id,r.id,r.key,'active',true from public.admin_users a join public.roles r on r.key=a.role;
    ${Object.entries(roles).map(([role, entries]) => `insert into public.role_permissions(role_id,permission_id,permission_key)
      select r.id,p.id,p.key from public.roles r cross join public.permissions p
      where r.key='${role}' and p.key in (${keys(entries)}) and p.is_active on conflict do nothing`).join(';')};
    ${market.map(([actor, ediel, role]) => `
      insert into public.platform_market_actors(id,name,status,match_status) values ('${actor}','Aktör ${ediel}','active','verified');
      insert into public.platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values ('${actor}','EdielId','${ediel}',true);
      insert into public.platform_actor_roles(actor_id,actor_role,is_active) values ('${actor}','${role}',true)`).join(';')};
    insert into public.ediel_mailboxes(id,company_id,environment,mailbox_name,email_address,is_active,is_shared_platform_mailbox,secret_reference,last_successful_poll_at,imap_host,username)
      values ('${uid(41)}',null,'production','Delad','${SHARED_ADDRESS}',true,true,'vault://synthetic',now(),'imap.example.invalid','${SHARED_ADDRESS}');
    insert into public.platform_actor_routes(actor_id,message_family,environment,communication_address,is_verified,status)
      select '${GRIDEX_ACTOR}',family,'production','${SHARED_ADDRESS}',true,'active' from unnest(array['PRODAT','UTILTS']) family;
    insert into public.platform_actor_certificates(actor_id,environment,status) values ('${GRIDEX_ACTOR}','production','valid');
    insert into public.platform_release_receipts(release_sha,ci_run_id,deployment_id,environment,schema_migration_version,status,verified_at,capability_fingerprint,capability_components)
      values ('${'c'.repeat(40)}','1','1','production','${BUILD.EDIEL_CAPABILITY_MIGRATION_HEAD}','verified',now(),'${FINGERPRINT}',
      '{"editionHash":"${EDIEL_RULE_EDITION_PUBLISHED.dataHash}","migrationHead":"${BUILD.EDIEL_CAPABILITY_MIGRATION_HEAD}","bundleHash":"${BUILD.EDIEL_CAPABILITY_BUNDLE_HASH}"}');
    insert into public.platform_runtime_readiness(id,schema_version,schema_fingerprint,is_ready,verified_at,migration_version,blocking_issues)
      values (true,'${REQUIRED_PLATFORM_SCHEMA_VERSION}','${'d'.repeat(64)}',true,now(),'${BUILD.EDIEL_CAPABILITY_MIGRATION_HEAD}','[]');
    insert into public.price_areas(code,name) values ('SE3','SE3');
    update public.platform_market_actors set name='Provnät',org_number=${literal(gridRecord.orgNumber)},country_code='SE' where id='${GRID.actor}';
    insert into public.grid_owners(name,owner_code,ediel_id,platform_market_actor_id,communication_email,org_number)
      values ('Provnät','${GRID.area}','${GRID.ediel}','${GRID.actor}','nat@prov.example.invalid',${literal(gridRecord.orgNumber)});
    insert into public.platform_actor_routes(actor_id,message_family,environment,communication_address,is_verified,status,subaddress,
      party_id,interchange_party_id,communication_type,registry_market,auto_send_allowed,metadata,application_reference)
      select '${GRID.actor}',family,'production','nat@prov.example.invalid',true,'active',case when family='PRODAT' then family end,
        '${GRID.ediel}','${GRID.ediel}','smtp','EL',true,case when family='PRODAT' then '{"message_code":"Z03"}'::jsonb else '{"subaddress_status":"not_required_confirmed"}'::jsonb end,
        case when family='PRODAT' then '23-DDQ-PRODAT' end
      from unnest(array['PRODAT','UTILTS']) family;
    insert into public.ediel_certificates(certificate_fingerprint,fingerprint_sha256,secret_reference,public_certificate_pem,scope,environment,
      usage,purpose,owner_ediel_id,status,valid_from,valid_to,source)
      values ('${certificate.fingerprint}','${certificate.fingerprint}','',${literal(certificate.pem)},'platform_shared','production',
        'outbound_recipient','encryption','${GRID.ediel}','active',now()-interval '1 day',now()+interval '1 year','expisoft_ldap');
    insert into public.platform_actor_certificates(actor_id,environment,status,purpose,ediel_id,valid_from,valid_to,fingerprint_sha256,raw_certificate_pem)
      values ('${GRID.actor}','production','valid','encryption','${GRID.ediel}',now()-interval '1 day',now()+interval '1 year','${certificate.fingerprint}','${certificate.pem}')`)
  // Registret för nätägaren har sin egen inläsningshistorik, som i quarantinedUtiltsRoutes.
  await seed(db, `
    with rec as (select ${literal(JSON.stringify(gridRecord))}::jsonb as record, convert_to(${literal(gridXml)},'UTF8') as bytes),
      src as (select encode(sha256(bytes),'hex') as sha, encode(sha256(convert_to(record::text,'UTF8')),'hex') as record_sha,
        bytes,record,jsonb_build_array(record) as records from rec),
      b as (insert into gridex_registry_import.batches(source_sha256,normalized_sha256,source_bytes,source_kind,actor_user_id,import_run_id,ui_run_id,result)
        select sha,encode(sha256(convert_to(records::text,'UTF8')),'hex'),bytes,'companies_xml','${PLATFORM_ADMIN}','${uid(702)}','${uid(703)}','{}' from src),
      n as (insert into gridex_registry_import.normalized_batches(source_sha256,records) select sha,records from src),
      m as (insert into gridex_registry_import.market_records(actor_id,market,source_sha256,record_sha256,record)
        select '${GRID.actor}','EL',sha,record_sha,record from src),
      c as (insert into gridex_registry_import.market_current(actor_id,market,source_sha256) select '${GRID.actor}','EL',sha from src),
      s as (insert into gridex_registry_import.route_market_sources(route_id,actor_id,market,source_sha256,record_sha256,wire_tuple)
        select r.id,r.actor_id,'EL',sha,record_sha,gridex_registry_import.route_tuple_v1(r) from src,public.platform_actor_routes r
        where r.actor_id='${GRID.actor}' returning route_id,source_sha256)
    insert into gridex_registry_import.route_market_current(route_id,source_sha256) select route_id,source_sha256 from s`)
  await db.exec('select gridex_ediel_wire_namespace.inspect_legacy_v1()')
  const { registerUtiltsIssuer } = await import('@/scripts/helpers/utiltsConsumptionParties')
  const issuerStatements: string[] = []
  registerUtiltsIssuer(<T>(sql: string) => {
    issuerStatements.push(sql)
    return undefined as T
  }, value => "'" + String(value).replaceAll("'", "''") + "'", GRID.ediel, REGISTRAR)
  for (const sql of issuerStatements) await db.exec(sql)
  await db.exec('analyze')
}
