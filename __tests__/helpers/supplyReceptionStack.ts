// Provstack för mottagen Z04A/Z04D: hela supabase/schema.sql i PGlite, regelverkets egna rader ur
// migreringarna och tre bolag (Gridex egen elhandel och två uppdragsbolag) med var sitt Ediel-id.
// Det riktiga inkommande flödet körs mot stacken. Inget sänds: provet ersätter nodemailer.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { characteristic, line, qty, type Parts } from '../fixtures/prodat-register'
import { createFullCanonicalDatabase } from './fullCanonicalSchemaDatabase'
import { insertMigrationReferenceRows } from './migrationReferenceRows'
import { prepareServiceRole } from './pgliteServiceClient'
import { guideOrderedFixtureRaw } from './prodatGuideOrderedFixture'

export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export type Company = { key: string; id: string; actor: string; ediel: string; route: string; profile: string; grid: string }
const company = (n: number, key: string, ediel: string): Company =>
  ({ key, id: id(n), actor: id(n + 1), ediel, route: id(n + 2), profile: id(n + 3), grid: id(n + 4) })
export const gridex = company(100, 'Gridex elhandel', '41001')
export const clientA = company(200, 'Uppdragsbolag A', '41002')
export const clientB = company(300, 'Uppdragsbolag B', '41003')
export const companies = [gridex, clientA, clientB]
export const NETWORK = '61001'
const BRP = '99876'
export const MAILBOX = id(50), OPS_ADDRESS = 'configured@example.invalid'
/** Avsändarkontot som provet sätter i miljön. Det är samma konto som den gemensamma inkorgen. */
export const smtpEnvironment = { EDIEL_SMTP_FROM: OPS_ADDRESS, EDIEL_SMTP_HOST: 'smtp.example.invalid', EDIEL_SMTP_PORT: '465',
  EDIEL_SMTP_USER: 'synthetic-user', EDIEL_SMTP_PASS: 'synthetic-only', EDIEL_EMAIL_PROVIDER: 'strato', EMAIL_PROVIDER: 'resend' }

const q = (value: unknown) => value === null ? 'null' : `'${String(typeof value === 'object' ? JSON.stringify(value) : value).replaceAll("'", "''")}'`
/** Bolagets egen produktionsavtalsprodukt: 'active' är på, 'paused' är av. Prislistans revisionsräknare hör inte hit. */
export const productionProduct = (db: PGlite, c: Company, status: 'active' | 'paused') => quietly(db, `insert into contract_products(company_id,product_code,name,product_category,status,energy_direction)
  values (${q(c.id)},${q(`PROD-${c.ediel}`)},'Syntetisk produktion','production',${q(status)},'production')`)
export const quietly = (db: PGlite, sql: string) => db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)

async function seedCompany(db: PGlite, c: Company) {
  await quietly(db, `insert into auth.users(id,email,email_confirmed_at) values (${q(c.actor)},${q(`${c.actor}@example.invalid`)},now());
    insert into user_profiles(id,email,user_status) values (${q(c.actor)},${q(`${c.actor}@example.invalid`)},'active');
    insert into companies(id,name,status,is_active) values (${q(c.id)},${q(c.key)},'active',true);
    insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at,role_key) values (${q(c.id)},${q(c.actor)},'company_admin','active',true,now(),'company_admin');
    insert into permissions(key,name,is_active) select key,key,true from unnest(array['communication.read','communication.write','communication.send','ediel.read','ediel.send','metering.read','metering.write']) key on conflict do nothing;
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select ${q(c.actor)},${q(c.id)},p.id,p.key,'allow','active',true from permissions p where p.key in ('communication.read','communication.write','communication.send','ediel.read','ediel.send','metering.read','metering.write');
    insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from) values (${q(c.id)},'test',${q(c.actor)},'EdielId',${q(c.ediel)},now()-interval '1 day');
    insert into tenant_ediel_profiles(company_id,environment,market,is_enabled,valid_from) values (${q(c.id)},'test','electricity',true,now()-interval '1 day');
    insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from) values (${q(c.id)},'test',${q(c.actor)},'electricity_supplier',now()-interval '1 day');
    insert into ediel_actor_settings(company_id,environment,actor_name,actor_ediel_id,ediel_id) values (${q(c.id)},'test',${q(c.key)},${q(c.ediel)},${q(c.ediel)});
    insert into ediel_brp_settings(company_id,environment,brp_ediel_id,brp_name) values (${q(c.id)},'test',${q(BRP)},'Synthetic BRP');
    insert into grid_owners(id,company_id,name,ediel_id,environment,is_active,lifecycle_status,owner_code) values (${q(c.grid)},${q(c.id)},'Synthetic grid',${q(NETWORK)},'test',true,'active','TES');
    insert into communication_routes(id,company_id,route_name,route_scope,grid_owner_id,environment_type,target_system,is_active,target_email)
      values (${q(c.route)},${q(c.id)},'Synthetic ACK route','ediel_ack',${q(c.grid)},'bilateral_test','ediel',true,'recipient@example.invalid');
    insert into ediel_route_profiles(id,company_id,communication_route_id,route_name,environment,message_standard,payload_format,sender_ediel_id,receiver_ediel_id,application_reference,is_enabled,is_active,transport_security_mode,mailbox,smtp_host,smtp_port,smtp_to,receiver_email)
      values (${q(c.profile)},${q(c.id)},${q(c.route)},'Synthetic ACK profile','test','edifact','edifact',${q(c.ediel)},${q(NETWORK)},'23-DDQ-PRODAT',true,true,'unencrypted',${q(OPS_ADDRESS)},'smtp.example.invalid',465,'recipient@example.invalid','recipient@example.invalid')`)
}

export async function startSupplyReceptionStack(migration: (db: PGlite) => Promise<void>): Promise<PGlite> {
  const db = await createFullCanonicalDatabase()
  await prepareServiceRole(db)
  await migration(db)
  // Regelutgåvans rader ingår inte i schemaexporten. Svarstiden läses därifrån.
  await db.exec(readFileSync('supabase/migrations/20261223700300_ediel_rule_edition_z13s_repeat.sql', 'utf8'))
  const installed = (await db.query("select 1 from public.ediel_rule_packs limit 1")).rows.length > 0
  if (!installed) await insertMigrationReferenceRows(db, ['public.ediel_rule_packs', 'public.ediel_rule_pack_sources'])
  await insertMigrationReferenceRows(db, ['gridex_ediel_readiness.source_editions',
    'gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog', 'gridex_ediel_transport.technical_expectation_editions',
    'gridex_ediel_ack_guide.editions', 'gridex_ediel_ack_guide.edition_extensions', 'gridex_ediel_ack_guide.err_reason_source_editions'])
  // De två profilernas värden är de som regelverkets migreringar ger; de skrivs där i flera steg.
  for (const [subtype, reason, process, event] of [['A', 'Z26', 'assigned_supply', 'assigned_supply_notified'], ['D', 'Z70', 'mandatory_purchase', 'mandatory_purchase_notified']]) {
    await db.query(`insert into ediel_message_profiles(rule_pack_id,message_code,transaction_subtype,direction,business_process,profile_key,profile,is_enabled)
      select id,'Z04',$1,'inbound',$2,'PRODAT:Z04:'||$1||':26.A:r3',$3::jsonb,true from ediel_rule_packs where family='PRODAT' and guide_version='26.A'`,
    [subtype, process, JSON.stringify({ family: 'PRODAT', source: 'canonical-db-rule-pack', senderRole: 'grid_owner', messageCode: 'Z04', guideVersion: '26.A', receiverRole: 'supplier',
      businessEvent: event, guideRevision: '3', semanticSource: 'Swedish PRODAT 26.A', businessProcess: process, canonicalDirection: 'inbound', transactionSubtype: subtype,
      reasonForTransaction: reason, semanticHardeningVersion: '2026-08-22.prodat-26a.v1' })])
    await db.query(`insert into ediel_runtime_capabilities(rule_pack_id,message_code,transaction_subtype,direction,parser_ready,validator_ready,ack_ready,state_machine_ready)
      select id,'Z04',$1,'inbound',true,true,true,true from ediel_rule_packs where family='PRODAT' and guide_version='26.A'`, [subtype])
  }
  await db.exec('select gridex_ediel_wire_namespace.inspect_legacy_v1()')
  await quietly(db, `insert into ediel_mailboxes(id,environment,mailbox_name,email_address,smtp_from,smtp_host,smtp_port,is_shared_platform_mailbox)
    values (${q(MAILBOX)},'test','Synthetic shared mailbox',${q(OPS_ADDRESS)},${q(OPS_ADDRESS)},'smtp.example.invalid',465,true)`)
  for (const c of companies) await seedCompany(db, c)
  return db
}

export type Notice = { subtype: 'A' | 'D'; document: string; start: string; reference?: string; point?: string; consumptionPoint?: string; annualKwh?: string; reason?: string; count?: number }
const POINT = '735123456789012345', CONSUMPTION = '735123456789012352'

/** Anläggning nummer `own` (från 0) i ett meddelande: eget id och egen radreferens. */
export const ownPoint = (own: number, point = POINT) => String(BigInt(point) + BigInt(own * 100))
export const ownReference = (own: number, reference: string) => own ? `${reference}-${own + 1}` : reference

/** Fysiskt Z04 från nätet till bolaget. `count` anläggningar, var och en med egna uppgifter. `document` är fält 205 och `start` fält 210, båda i svensk normaltid. */
export function noticeWire(c: Company, n: Notice): string {
  const reference = n.reference ?? `R${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`
  const body: Parts[] = [
    ['NAD', 'FR', [NETWORK, '160', 'SVK'], '', '', '', '', '', '', 'SE'], ['NAD', 'DO', [c.ediel, '160', 'SVK'], '', '', '', '', '', '', 'SE'],
    ...Array.from({ length: n.count ?? 1 }, (_, own) => object(own)).flat(),
  ]
  function object(own: number): Parts[] { const point = ownPoint(own, n.point), li = ownReference(own, reference); return [
    line(String(own + 1), point, undefined, '9'), ['DTM', ['92', n.start, '203']], ['DTM', ['354', '15', '806']], qty(n.annualKwh ?? '1000'),
    ...characteristic('Z13', n.reason ?? (n.subtype === 'A' ? 'Z26' : 'Z70')), ...characteristic('Z04', 'Z04'), ...characteristic('Z07', 'Z12'),
    ...characteristic('Z12', 'D', 3), ...characteristic('Z15', 'Z32'), ['CCI', '', 'Z14'], ['CAV', ['', '', '', n.subtype === 'A' ? 'L639Q' : 'L641Q']],
    ...characteristic('Z02', '1', 3), ...characteristic('Z05', '6', 3), ...characteristic('Z16', '111', 3),
    ['RFF', ['MG', `METER-${point}`]], ['RFF', ['Z05', 'TES']], ['RFF', ['LI', li]],
    ...(n.subtype === 'D' ? [['RFF', ['Z07', n.consumptionPoint ?? CONSUMPTION]] as Parts] : []),
    ['NAD', 'UD', ['199001011234', 'SE2', '260'], '', 'Synthetic Customer', 'Street', 'City', '', '12345', 'SE'],
    ['NAD', 'IT', [point, '', '9'], '', '', 'Street', 'Town', '', '12345', 'SE'], ['NAD', 'Z02', [BRP, '160', 'SVK']],
  ] }
  return guideOrderedFixtureRaw(body, 'Z04')
    .replace('+S+R+260917:1200', `+${NETWORK}:14+${c.ediel}:14+${n.document.slice(2, 8)}:${n.document.slice(8)}`)
    .replace("+23-DDQ-PRODAT'", "+23-DDQ-PRODAT++1++1'").replace('+I++23-DDQ-PRODAT', `+${reference}++23-DDQ-PRODAT`).replace("UNZ+1+I'", `UNZ+1+${reference}'`)
    .replace('UNH+M+', `UNH+${reference}+`).replace(/UNT\+(\d+)\+M'/, `UNT+$1+${reference}'`).replace('BGM+Z04+D+', `BGM+Z04+${reference}+`)
    .replace('DTM+137:202609171200:203', `DTM+137:${n.document}:203`)
}

/** Lägger originalet i bolagets inkorg. Bolagets egna spärrar vid insättning körs. */
export async function receive(db: PGlite, c: Company, wire: string, receivedAt = new Date().toISOString(), subtype: 'A' | 'C' | 'D' | 'L' | 'LK' = wire.includes("CAV+Z70'") ? 'D' : 'A',
  edition: '26.A:r3' | '27.A:r1' = '26.A:r3'): Promise<string> {
  const messageId = randomUUID(), mail = randomUUID(), parsed = randomUUID()
  const reference = /UNB\+UNOC:3\+[^+]*\+[^+]*\+[^+]*\+([^+]+)/.exec(wire)![1]
  await quietly(db, `insert into inbound_email_messages(id,company_id,mailbox_id,environment,internet_message_id,received_at,from_address,to_address,raw_email,raw_edifact_payload,processing_status,match_status)
    values (${q(mail)},${q(c.id)},${q(MAILBOX)},'test',${q(`${mail}@example.invalid`)},${q(receivedAt)},'sender@example.invalid',${q(OPS_ADDRESS)},${q(wire)},${q(wire)},'received','matched');
    insert into inbound_ediel_parse_results(id,company_id,inbound_email_message_id,message_family,message_code,interchange_reference,sender_ediel_id,receiver_ediel_id,application_reference,parse_status,raw_payload)
    values (${q(parsed)},${q(c.id)},${q(mail)},'PRODAT','Z04',${q(reference)},${q(NETWORK)},${q(c.ediel)},'23-DDQ-PRODAT','parsed',${q(wire)})`)
  await db.query(`insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,parsed_payload,message_received_at,application_reference,
      sender_ediel_id,receiver_ediel_id,interchange_reference,inbound_email_message_id,mailbox_message_id,canonical_rule_pack_id,rule_profile_key,rule_profile_version_id,rule_profile_version,rule_pack_checksum,rule_pack_snapshot)
    select $1,$2,'test','inbound','edifact','PRODAT','Z04','received',$3,'{}'::jsonb,$4::timestamptz,'23-DDQ-PRODAT',$5,$6,$7,$8::uuid,$8::uuid::text,pack.id,profile.profile_key,profile.id,pack.guide_version||':r'||pack.guide_revision,pack.source_hash,profile.profile
    from ediel_message_profiles profile join ediel_rule_packs pack on pack.id=profile.rule_pack_id where profile.profile_key='PRODAT:Z04:'||$9||':'||$10`,
  [messageId, c.id, wire, receivedAt, NETWORK, c.ediel, reference, mail, subtype, edition])
  await db.query('select ediel_record_inbound_reception_v1($1,$2,$3,$4,$5)', [c.id, messageId, c.actor, mail, parsed])
  return messageId
}
