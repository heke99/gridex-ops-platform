// Ett bolag som har varit godkänt i produktion och är spärrat, i hela databasschemat (1.16e).
// Bygger på bolagen i newBusinessGateDatabase. Alla namn, id och adresser är påhittade. Inga meddelanden finns.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { computeEdielCapabilityFingerprint } from '@/lib/ediel/capabilityFingerprint'
import { EDIEL_RULE_EDITION_PUBLISHED } from '@/lib/ediel/ruleEditionPublished.generated'
import { applyForwardMigration, topLevelStatements } from './forwardMigration'
import { loadRetentionCatalogs } from './registeredSupplyBasisFixture'
import { APPROVER, GRIDEX, GRIDEX_ACTOR, CLIENT_A, createNewBusinessDatabase, seed, uid } from './newBusinessGateDatabase'

export const BUILD = { EDIEL_CAPABILITY_MIGRATION_HEAD: '20261231883000', EDIEL_CAPABILITY_BUNDLE_HASH: 'b'.repeat(64) }
export const FINGERPRINT = computeEdielCapabilityFingerprint({ editionHash: EDIEL_RULE_EDITION_PUBLISHED.dataHash, migrationHead: BUILD.EDIEL_CAPABILITY_MIGRATION_HEAD, bundleHash: BUILD.EDIEL_CAPABILITY_BUNDLE_HASH })
export const ACTOR_SETTING = uid(201), PRODAT_ROUTE = uid(211), UTILTS_ROUTE = uid(212), TEST_ROUTE = uid(213), OTHER_ROUTE = uid(214)
export const PACK = uid(221), MAILBOX = uid(41)

const routes = (company: string, setting: string, sender: string, rows: Array<[string, string, string]>) => rows.map(([route, family, env], n) => `
  insert into communication_routes(id,company_id,route_name,route_scope,route_type,target_system,is_active,environment_type) values ('${route.replace(/^0{8}/, '00000001')}','${company}','${family} ${env}','${family === 'UTILTS' ? 'meter_values' : 'supplier_switch'}','ediel_partner','ediel',true,'${env === 'production' ? 'production' : 'bilateral_test'}');
  insert into ediel_route_profiles(id,company_id,actor_setting_id,communication_route_id,route_name,environment,message_standard,message_family,application_reference,sender_ediel_id,is_enabled,is_active,is_production_route,is_test_route,production_mode,
    encryption_mode,tls_required,mailbox_id,receiver_source,dynamic_receiver_strategy,transport_type,metadata)
  values ('${route}','${company}','${env === 'production' ? setting : uid(202)}','${route.replace(/^0{8}/, '00000001')}','${family} ${env} ${n}','${env}','edifact','${family}','${family}','${sender}',true,true,${env === 'production'},${env !== 'production'},'${env === 'production' ? 'shadow' : 'disabled'}',
    '${family === 'PRODAT' ? 'smime' : 'none'}',true,${env === 'production' ? `'${MAILBOX}'` : 'null'},'selected_metering_point_grid_owner','resolve_from_selected_metering_point_grid_owner','smtp','{}')`).join(';')

export async function createProductionActivationDatabase(): Promise<PGlite> {
  const db = await createNewBusinessDatabase()
  await loadRetentionCatalogs(db)
  // Schemat private saknas i fångsten. Sändlåsets riktiga funktioner behövs, för de köar om stoppade meddelanden.
  for (const [file, name] of [['20260903160000_ediel_send_lock_state_convergence', 'ediel_send_lock_state_convergence_trigger'], ['20260903161000_ediel_send_lock_release_requeues_outbox', 'ediel_requeue_outbox_after_send_lock_release_trigger']]) {
    await db.exec(readFileSync(`supabase/migrations/${file}.sql`, 'utf8').match(new RegExp(`^create or replace function private\\.${name}[\\s\\S]*?^\\$\\$;`, 'm'))![0])
  }
  await applyForwardMigration(db, '20261231880000_ediel_own_changes_block_production')
  await applyForwardMigration(db, '20261231881000_ediel_production_activation_options')
  await applyForwardMigration(db, '20261231882000_ediel_actor_test_opens_send_gate')
  await applyForwardMigration(db, '20261231883000_ediel_production_one_way_live')
  // Regelutgåvans riktiga förteckning över koder och roller.
  await db.exec(topLevelStatements(readFileSync('supabase/migrations/20261021052940_ediel_swedish_utilts25a5_registry_and_source_editions.sql', 'utf8'))
    .find(statement => statement.startsWith('INSERT INTO gridex_ediel_readiness.source_editions'))!)
  const capability = (code: string, family: string) => `insert into tenant_message_capabilities(company_id,environment,message_family,message_code,direction,is_enabled,valid_from) values ('${GRIDEX}','production','${family}','${code}','outbound',true,'2026-01-01')`
  await seed(db, `
    update companies set org_number='556000-0000',operating_environment='production',production_ediel_id='54321',esett_status='ready',primary_contact_email='kontakt@bolag.test',live_ediel_enabled=false,ediel_production_enabled=false,
      ediel_production_status='blocked',production_status='blocked',live_blocked_reason='configuration_changed',live_approved_at='2026-09-01',ediel_primary_production_route_profile_id='${PRODAT_ROUTE}' where id='${GRIDEX}';
    update ediel_mailboxes set secret_reference='vault://brevlada',last_successful_poll_at=now() where id='${MAILBOX}';
    insert into ediel_actor_settings(id,company_id,environment,actor_name,role,actor_role,ediel_id,actor_ediel_id,is_active) values
      ('${ACTOR_SETTING}','${GRIDEX}','production','Elhandel','supplier','supplier','54321','54321',true),('${uid(202)}','${GRIDEX}','test','Elhandel','supplier','supplier','54321','54321',true),
      ('${uid(203)}','${CLIENT_A}','production','Bolag A','supplier','supplier','11001','11001',true);
    insert into canonical_ediel_profile_identities(company_id,environment,actor_role,profile_id,bound_by) values ('${GRIDEX}','production','supplier','${ACTOR_SETTING}','${APPROVER}');
    insert into ediel_brp_settings(company_id,environment,brp_ediel_id,brp_name,is_default,is_active) values ('${GRIDEX}','production','55555','Balansansvarig',true,true);
    insert into tenant_ediel_profiles(company_id,environment,market,is_enabled,valid_from) values ('${GRIDEX}','production','electricity',true,'2026-01-01'),('${CLIENT_A}','production','electricity',true,'2026-01-01');
    insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from) values ('${GRIDEX}','production','${GRIDEX_ACTOR}','electricity_supplier','2026-01-01'),('${GRIDEX}','production','${GRIDEX_ACTOR}','energy_service_company','2026-01-01');
    ${capability('Z03', 'PRODAT')};${capability('Z13', 'PRODAT')};${capability('E73', 'UTILTS')};
    ${routes(GRIDEX, ACTOR_SETTING, '54321', [[PRODAT_ROUTE, 'PRODAT', 'production'], [UTILTS_ROUTE, 'UTILTS', 'production'], [TEST_ROUTE, 'PRODAT', 'test']])};
    ${routes(CLIENT_A, uid(203), '11001', [[OTHER_ROUTE, 'PRODAT', 'production']])};
    insert into ediel_rule_packs(id,market,family,guide_version,guide_revision,unh_association_code,valid_from,status,source_document,source_hash) values
      ('${PACK}','electricity','PRODAT','1','1','X','2026-01-01','active','prov','${'1'.repeat(64)}'),('${uid(222)}','electricity','UTILTS','1','1','X','2026-01-01','active','prov','${'2'.repeat(64)}');
    insert into ediel_message_profiles(id,rule_pack_id,message_code,transaction_subtype,direction,business_process,profile_key,profile,is_enabled) values
      ('${uid(223)}','${PACK}','Z03','L','outbound','x','a','{"reasonForTransaction":"Z22"}',true),('${uid(226)}','${PACK}','Z03','H','outbound','x','d','{"reasonForTransaction":"Z25"}',true),('${uid(224)}','${PACK}','Z13','V','outbound','x','b','{"reasonForTransaction":"S17"}',true),('${uid(225)}','${uid(222)}','E73','','outbound','x','c','{}',true);
    insert into platform_release_receipts(release_sha,ci_run_id,deployment_id,environment,schema_migration_version,status,verified_at,capability_fingerprint,capability_components)
      values ('${'c'.repeat(40)}','1','1','production','20261231883000','verified',now(),'${FINGERPRINT}','{"editionHash":"${EDIEL_RULE_EDITION_PUBLISHED.dataHash}","migrationHead":"${BUILD.EDIEL_CAPABILITY_MIGRATION_HEAD}","bundleHash":"${BUILD.EDIEL_CAPABILITY_BUNDLE_HASH}"}');
    insert into platform_runtime_readiness(id,schema_version,schema_fingerprint,is_ready,verified_at,migration_version) values (true,'1','${'d'.repeat(64)}',true,now(),'20261231883000') on conflict (id) do update set is_ready=true;
    insert into ediel_certification_evidence(company_id,environment,evidence_type,status,engine_schema_version,external_reference,evidence_document_reference,tested_at,approved_by,approved_at)
      select '${GRIDEX}','production',t,'passed',public.canonical_current_ediel_engine_schema_version(),'ref','dok','2026-09-01','${APPROVER}','2026-09-02' from unnest(array['TGT','AGT','SHADOW_PRODUCTION','LIVE_TENANT_INTEGRITY','RESTORE_REPLAY']) t;
    insert into ediel_production_state(company_id,state,state_version,blocked_reason,approved_at) values ('${GRIDEX}','blocked',7,'configuration_changed','2026-09-01');
    insert into ediel_send_locks(company_id,environment,lock_key,locked,locked_reason) values ('${GRIDEX}','production','a',true,'configuration_changed')`)
  return db
}

/** Ett färdigt meddelande för bolaget, med regelpaket och rutt som en riktig sändning har. Inget sänds. */
export async function outboundMessage(db: PGlite, id: number, input: { family: 'PRODAT' | 'UTILTS'; code: string; reason?: string; raw?: string; company?: string; environment?: string; sender?: string }) {
  const utilts = input.family === 'UTILTS'
  const profile = utilts ? uid(225) : input.code === 'Z13' ? uid(224) : input.reason === 'Z25' ? uid(226) : uid(223)
  const application = utilts ? '23-DDQ-E66-T' : '23-DDQ-PRODAT'
  const raw = input.raw ?? `UNB+UNOC:3+${input.sender ?? '54321'}:ZZ+91101:ZZ+261224:1200+I${id}++${application}'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+${input.code}+DOC${id}+9'CCI++Z13'CAV+${input.reason ?? 'Z22'}'UNT+5+1'UNZ+1+I${id}'`
  await seed(db, `insert into ediel_messages(id,company_id,environment,direction,status,message_standard,message_family,message_code,sender_ediel_id,receiver_ediel_id,application_reference,raw_payload,immutable_payload_hash,
      canonical_rule_pack_id,rule_profile_version_id,rule_pack_checksum,route_profile_id,communication_route_id,parsed_payload)
    values ('${uid(id)}','${input.company ?? GRIDEX}','${input.environment ?? 'production'}','outbound','prepared','edifact','${input.family}','${input.code}','${input.sender ?? '54321'}','91101','${application}',$wire$${raw}$wire$,'${'a'.repeat(64)}',
      '${utilts ? uid(222) : PACK}','${profile}','${(utilts ? '2' : '1').repeat(64)}','${utilts ? UTILTS_ROUTE : PRODAT_ROUTE}','${(utilts ? UTILTS_ROUTE : PRODAT_ROUTE).replace(/^0{8}/, '00000001')}','{}')`)
  return uid(id)
}
