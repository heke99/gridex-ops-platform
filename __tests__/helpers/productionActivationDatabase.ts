// Ett bolag som har varit godkänt i produktion och är spärrat, i hela databasschemat (1.16e).
// Bygger på bolagen i newBusinessGateDatabase. Alla namn, id och adresser är påhittade. Inga meddelanden finns.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { computeEdielCapabilityFingerprint } from '@/lib/ediel/capabilityFingerprint'
import { EDIEL_RULE_EDITION_PUBLISHED } from '@/lib/ediel/ruleEditionPublished.generated'
import { applyForwardMigration, topLevelStatements } from './forwardMigration'
import { loadRetentionCatalogs } from './registeredSupplyBasisFixture'
import { APPROVER, CLIENT_B, GRIDEX, GRIDEX_ACTOR, CLIENT_A, approve, createNewBusinessDatabase, register, saveSystem, seed, uid } from './newBusinessGateDatabase'

export const BUILD = { EDIEL_CAPABILITY_MIGRATION_HEAD: '20261231887000', EDIEL_CAPABILITY_BUNDLE_HASH: 'b'.repeat(64) }
export const FINGERPRINT = computeEdielCapabilityFingerprint({ editionHash: EDIEL_RULE_EDITION_PUBLISHED.dataHash, migrationHead: BUILD.EDIEL_CAPABILITY_MIGRATION_HEAD, bundleHash: BUILD.EDIEL_CAPABILITY_BUNDLE_HASH })
export const ACTOR_SETTING = uid(201), PRODAT_ROUTE = uid(211), UTILTS_ROUTE = uid(212), TEST_ROUTE = uid(213), OTHER_ROUTE = uid(214)
export const PACK = uid(221), MAILBOX = uid(41)

const routes = (company: string, setting: string, sender: string, rows: Array<[string, string, string]>) => rows.map(([route, family, env], n) => `
  insert into communication_routes(id,company_id,route_name,route_scope,route_type,target_system,is_active,environment_type) values ('${route.replace(/^0{8}/, '00000001')}','${company}','${family} ${env}','${family === 'UTILTS' ? 'meter_values' : 'supplier_switch'}','ediel_partner','ediel',true,'${env === 'production' ? 'production' : 'bilateral_test'}');
  insert into ediel_route_profiles(id,company_id,actor_setting_id,communication_route_id,route_name,environment,message_standard,message_family,application_reference,sender_ediel_id,is_enabled,is_active,is_production_route,is_test_route,production_mode,
    encryption_mode,tls_required,mailbox_id,receiver_source,dynamic_receiver_strategy,transport_type,metadata)
  values ('${route}','${company}','${env === 'production' ? setting : uid(202)}','${route.replace(/^0{8}/, '00000001')}','${family} ${env} ${n}','${env}','edifact','${family}','${family}','${sender}',true,true,${env === 'production'},${env !== 'production'},'${env === 'production' ? 'shadow' : 'disabled'}',
    '${family === 'PRODAT' ? 'smime' : 'none'}',true,${env === 'production' ? `'${MAILBOX}'` : 'null'},'selected_metering_point_grid_owner','resolve_from_selected_metering_point_grid_owner','smtp','{}')`).join(';')

// Avsändarprofilen och nödpausen prövas mot var sin äldre schemafångst.
// Dagens godkännandeflöde läser intyg även när inga har utfärdats. Ta med
// läsdelen från 25.14 utan att ersätta det äldre beslutet eller dess spärrar.
export async function installHistoricalAttestationReader(db: PGlite) {
  const sql = topLevelStatements(readFileSync('supabase/migrations/20270120655001_production_attestation.sql', 'utf8'))
  const statements = [
    'CREATE TABLE gridex_ediel_readiness.production_attestations (',
    'CREATE UNIQUE INDEX production_attestations_one_active_uidx ',
    'CREATE INDEX production_attestations_company_idx ',
    'ALTER TABLE gridex_ediel_readiness.production_attestations ENABLE ROW LEVEL SECURITY',
    'ALTER TABLE gridex_ediel_readiness.production_attestations FORCE ROW LEVEL SECURITY',
    'REVOKE ALL ON TABLE gridex_ediel_readiness.production_attestations ',
    'CREATE FUNCTION gridex_ediel_readiness.has_production_role_v1(',
    'CREATE FUNCTION gridex_ediel_readiness.attestable_identity_v1(',
    'CREATE FUNCTION gridex_ediel_readiness.platform_proof_v1(',
    'CREATE FUNCTION gridex_ediel_readiness.attestation_digest_v1(',
    'CREATE FUNCTION public.ediel_production_attestation_view_v1(',
    'DO $grants$',
  ].map(prefix => {
    const matches = sql.filter(statement => statement.startsWith(prefix))
    if (matches.length !== 1) throw Error(`Förväntade en sats i intygsmigreringen för ${prefix}`)
    return matches[0]
  })
  await db.exec(statements.join('\n'))
}

export async function createProductionActivationDatabase(captureRef?: string): Promise<PGlite> {
  const db = await createNewBusinessDatabase(captureRef)
  await loadRetentionCatalogs(db)
  // Schemat private saknas i fångsten. Sändlåsets riktiga funktioner behövs, för de köar om stoppade meddelanden.
  for (const [file, name] of [['20260903160000_ediel_send_lock_state_convergence', 'ediel_send_lock_state_convergence_trigger'], ['20260903161000_ediel_send_lock_release_requeues_outbox', 'ediel_requeue_outbox_after_send_lock_release_trigger']]) {
    await db.exec(readFileSync(`supabase/migrations/${file}.sql`, 'utf8').match(new RegExp(`^create or replace function private\\.${name}[\\s\\S]*?^\\$\\$;`, 'm'))![0])
  }
  // schema.sql stänger av kontrollen av funktionernas innehåll för hela sessionen. I drift är den på när migreringarna körs.
  await db.exec('set check_function_bodies = on')
  await applyForwardMigration(db, '20261231880000_ediel_own_changes_block_production')
  await applyForwardMigration(db, '20261231881000_ediel_production_activation_options')
  await applyForwardMigration(db, '20261231882000_ediel_actor_test_opens_send_gate')
  await applyForwardMigration(db, '20261231883000_ediel_production_one_way_live')
  // Fångsten visar inte att schemat private har ändrats, så den nya funktionen läggs på här även när fångsten går förbi migreringen.
  await db.exec(topLevelStatements(readFileSync('supabase/migrations/20261231883000_ediel_production_one_way_live.sql', 'utf8'))
    .find(statement => statement.startsWith('CREATE OR REPLACE FUNCTION private.ediel_requeue_outbox_after_send_lock_release_trigger'))!)
  await applyForwardMigration(db, '20261231884000_ediel_production_evidence_sources')
  await applyForwardMigration(db, '20261231885000_ediel_message_own_sender')
  await applyForwardMigration(db, '20261231886000_ediel_tenant_tables_forced_row_security')
  await applyForwardMigration(db, '20261231887000_ediel_energy_service_only_production')
  // Spärrarna ovan prövas med undantaget för kvittenser på mottagna original (NY.53, NY.58, NY.68).
  await applyForwardMigration(db, '20270103100000_ediel_responses_any_company_status')
  await applyForwardMigration(db, '20270103110000_ediel_shared_address_file_contrl')
  await applyForwardMigration(db, '20270103120000_ediel_answers_after_agent_end')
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
      values ('${'c'.repeat(40)}','1','1','production','20261231887000','verified',now(),'${FINGERPRINT}','{"editionHash":"${EDIEL_RULE_EDITION_PUBLISHED.dataHash}","migrationHead":"${BUILD.EDIEL_CAPABILITY_MIGRATION_HEAD}","bundleHash":"${BUILD.EDIEL_CAPABILITY_BUNDLE_HASH}"}');
    insert into platform_runtime_readiness(id,schema_version,schema_fingerprint,is_ready,verified_at,migration_version) values (true,'1','${'d'.repeat(64)}',true,now(),'20261231887000') on conflict (id) do update set is_ready=true;
    ${platformEvidence('TGT')};${platformEvidence('RESTORE_REPLAY')};
    insert into gridex_production_settings.term_versions(company_id,kind,terms_text,price_model,valid_from,created_by)
      select id,'receipt_terms','Påhittade villkor','{"model":"prov"}','2026-01-01','${APPROVER}' from companies where id in ('${GRIDEX}','${CLIENT_A}','${CLIENT_B}');
    insert into ediel_production_state(company_id,state,state_version,blocked_reason,approved_at) values ('${GRIDEX}','blocked',7,'configuration_changed','2026-09-01');
    insert into ediel_send_locks(company_id,environment,lock_key,locked,locked_reason) values ('${GRIDEX}','production','a',true,'configuration_changed')`)
  return db
}

/** Ett plattformsbevis som en superadmin har godkänt. */
export const platformEvidence = (type: string, validUntil = 'null', decision = 'approved') => `insert into gridex_ediel_readiness.platform_evidence(evidence_type,decision,engine_schema_version,external_reference,document_reference,tested_at,valid_until,reason,decided_by,decided_at)
  values ('${type}','${decision}',public.canonical_current_ediel_engine_schema_version(),'ref','dok','2026-09-01',${validUntil},'prov','${APPROVER}','2026-09-02')`

/** Ett färdigt meddelande för bolaget, med regelpaket och rutt som en riktig sändning har. Inget sänds. */
export async function outboundMessage(db: PGlite, id: number, input: { family: 'PRODAT' | 'UTILTS'; code: string; reason?: string; raw?: string; company?: string; environment?: string; sender?: string; route?: string }) {
  const utilts = input.family === 'UTILTS'
  const profile = utilts ? uid(225) : input.code === 'Z13' ? uid(224) : input.reason === 'Z25' ? uid(226) : uid(223)
  const route = input.route ?? (utilts ? UTILTS_ROUTE : PRODAT_ROUTE)
  const application = utilts ? '23-DDQ-E66-T' : '23-DDQ-PRODAT'
  const raw = input.raw ?? `UNB+UNOC:3+${input.sender ?? '54321'}:ZZ+91101:ZZ+261224:1200+I${id}++${application}'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+${input.code}+DOC${id}+9'CCI++Z13'CAV+${input.reason ?? 'Z22'}'UNT+5+1'UNZ+1+I${id}'`
  await seed(db, `insert into ediel_messages(id,company_id,environment,direction,status,message_standard,message_family,message_code,sender_ediel_id,receiver_ediel_id,application_reference,raw_payload,immutable_payload_hash,
      canonical_rule_pack_id,rule_profile_version_id,rule_pack_checksum,route_profile_id,communication_route_id,parsed_payload)
    values ('${uid(id)}','${input.company ?? GRIDEX}','${input.environment ?? 'production'}','outbound','prepared','edifact','${input.family}','${input.code}','${input.sender ?? '54321'}','91101','${application}',$wire$${raw}$wire$,'${'a'.repeat(64)}',
      '${utilts ? uid(222) : PACK}','${profile}','${(utilts ? '2' : '1').repeat(64)}','${route}','${route.replace(/^0{8}/, '00000001')}','{}')`)
  return uid(id)
}

export const HANDLER_A = uid(15), HANDLER_B = uid(16)
export const AGENT_CLIENTS = [
  { company: CLIENT_A, ediel: '11001', actor: uid(23), relation: uid(61), setting: uid(203), route: uid(231), testRoute: uid(233), handler: HANDLER_A },
  { company: CLIENT_B, ediel: '11002', actor: uid(24), relation: uid(62), setting: uid(204), route: uid(232), testRoute: uid(234), handler: HANDLER_B },
]

/** Bolagets egna uppgifter inför produktion. Inget här är ett godkännande av någon nätägare. */
export const clientSetup = (c: (typeof AGENT_CLIENTS)[number], n: number) => `
    update companies set org_number='55601${n}-0000',operating_environment='production',production_ediel_id='${c.ediel}',esett_status='ready',primary_contact_email='kontakt${n}@bolag.test',ediel_production_status='blocked',production_status='blocked',
      live_blocked_reason='configuration_changed',ediel_primary_production_route_profile_id='${c.route}' where id='${c.company}';
    insert into ediel_actor_settings(id,company_id,environment,actor_name,role,actor_role,ediel_id,actor_ediel_id,is_active) values ('${c.setting}','${c.company}','production','Bolag','supplier','supplier','${c.ediel}','${c.ediel}',true) on conflict do nothing;
    insert into ediel_actor_settings(id,company_id,environment,actor_name,role,actor_role,ediel_id,actor_ediel_id,is_active) values ('${uid(205 + n)}','${c.company}','test','Bolag','supplier','supplier','${c.ediel}','${c.ediel}',true);
    insert into canonical_ediel_profile_identities(company_id,environment,actor_role,profile_id,bound_by) values ('${c.company}','production','supplier','${c.setting}','${APPROVER}');
    insert into ediel_brp_settings(company_id,environment,brp_ediel_id,brp_name,is_default,is_active) values ('${c.company}','production','55555','Balansansvarig',true,true);
    insert into tenant_ediel_profiles(company_id,environment,market,is_enabled,valid_from) values ('${c.company}','production','electricity',true,'2026-01-01') on conflict do nothing;
    insert into tenant_message_capabilities(company_id,environment,message_family,message_code,direction,is_enabled,valid_from) values ('${c.company}','production','PRODAT','Z03','outbound',true,'2026-01-01');
    ${routes(c.company, c.setting, c.ediel, [[c.route, 'PRODAT', 'production'], [c.testRoute, 'PRODAT', 'test']])};
    update ediel_route_profiles set actor_setting_id='${uid(205 + n)}' where id='${c.testRoute}';
    delete from ediel_route_profiles where id='${OTHER_ROUTE}'; delete from communication_routes where id='${OTHER_ROUTE.replace(/^0{8}/, '00000001')}';
    insert into ediel_production_state(company_id,state,state_version,blocked_reason,approved_at) values ('${c.company}','blocked',7,'configuration_changed','2026-09-01');
    insert into ediel_send_locks(company_id,environment,lock_key,locked,locked_reason) values ('${c.company}','production','${n}',true,'configuration_changed');
    insert into auth.users(id,email,email_confirmed_at) values ('${c.handler}','handlaggare${n}@person.test',now());
    insert into user_profiles(id,email,full_name,user_status) values ('${c.handler}','handlaggare${n}@person.test','Handläggare','active');
    insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values ('${c.company}','${c.handler}','admin','active',true,now());
    insert into roles(id,key,name,is_active) values ('${uid(241 + n)}','ediel_prov_${n}','Edielhandläggare ${n}',true);
    insert into user_roles(user_id,role_id,company_id,status,is_active) values ('${c.handler}','${uid(241 + n)}','${c.company}','active',true);
    insert into role_permissions(role_id,permission_id) select '${uid(241 + n)}',id from permissions where key in ('ediel.production.pause','ediel.production.activate','ediel.send','communication.read','ediel_testing.write','ediel_testing.attest')`

/** Bolag A och B med samma ombud, färdiga att sättas i drift. Var sin handläggare har alla Edielrättigheter, men bara i sitt bolag. */
export async function prepareAgentClients(db: PGlite) {
  await db.exec(`insert into permissions(key,name,is_active) select k,'x',true from unnest(array['ediel.production.pause','ediel.production.activate','ediel.send','communication.read']) k on conflict do nothing`)
  await seed(db, AGENT_CLIENTS.map(clientSetup).join(';'))
  await saveSystem(db)
  for (const { company } of AGENT_CLIENTS) { await register(db, company); await approve(db, company) }
}
