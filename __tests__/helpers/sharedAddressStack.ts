// Ett ombud, två uppdragsbolag och en gemensam Ediel-adress, för proven av NY.54. Riktig jobbrutt, motor, processor,
// klienter, RLS och databas (supabase/schema.sql i PGlite med alla väntande migreringar). Alla uppgifter är påhittade.
import { readFileSync } from 'node:fs'
import { NextRequest } from 'next/server'
import type { PGlite } from '@electric-sql/pglite'
import { expect } from 'vitest'
import { insertMigrationReferenceRows } from './migrationReferenceRows'
import type { createNativeRestStack } from './nativeRestStack'
import { applyPendingMigrations } from './pendingMigrations'
import { applyForwardMigration } from './forwardMigration'
import { ruleEditionBlock } from './smodeDb'

// Hela läsytan för inloggade i 79164–65. Extra läsbara kolumner måste också fälla provet.
const sessionColumns = new Map([
  ['ediel_messages', [
    'id', 'company_id', 'customer_id', 'site_id', 'metering_point_id', 'switch_request_id',
    'grid_owner_data_request_id', 'grid_owner_information_request_id', 'outbound_request_id',
    'communication_route_id', 'related_message_id', 'direction', 'message_family', 'message_code',
    'message_version', 'environment', 'process_type', 'test_flag', 'status',
    'sender_ediel_id', 'receiver_ediel_id', 'sender_sub_address', 'receiver_sub_address',
    'receiver_email', 'subject', 'file_name', 'external_reference', 'transaction_reference',
    'correlation_reference', 'interchange_reference', 'contrl_status', 'aperak_status',
    'ack_outcome', 'ack_due_at', 'created_at', 'updated_at', 'message_received_at',
    'message_sent_at', 'acknowledged_at', 'failed_at',
  ]],
  ['ediel_unresolved_items', [
    'id', 'company_id', 'status', 'environment', 'issue_type', 'reason', 'message_code',
    'inbound_email_message_id', 'source_message_id', 'ediel_message_id',
    'created_at', 'updated_at', 'extracted_identifiers',
  ]],
])

export async function visibleSessionRows(db: PGlite, user: string, table: string): Promise<string> {
  return db.transaction(async tx => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role: 'authenticated', sub: user, aud: 'authenticated' })])
    await tx.exec('set local role authenticated; set local row_security = on')
    const columns = sessionColumns.get(table)
    if (columns) {
      const readable = await tx.query<{ attname: string }>(`
        select attname from pg_attribute
        where attrelid = $1::regclass and attnum > 0 and not attisdropped
          and has_column_privilege(attrelid, attnum, 'SELECT')`, [table])
      expect(readable.rows.map(row => row.attname).sort()).toEqual([...columns].sort())
      await tx.exec('savepoint full_read')
      await expect(tx.query(`select * from ${table}`)).rejects.toMatchObject({ code: '42501' })
      await tx.exec('rollback to savepoint full_read')
    }
    return JSON.stringify((await tx.query(`select ${columns?.join(',') ?? '*'} from ${table}`)).rows)
  })
}

export const id = (n: number) => `a2210000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const AGENT = id(3), A = id(1), B = id(2)
export const ACTOR = id(13), MEMBER_AGENT = id(10), MEMBER_A = id(12), MEMBER_B = id(15), OPERATOR = id(14)
export const MAILBOX = id(20), AGENT_ACTOR = id(50)
export const ADDRESS = '22222', ID_A = '33333', ID_B = '44444', UNKNOWN = '55555', SENDER = '11111'
const MAIL = 'ediel@example.invalid'
export const SMTP_ENV = { CRON_SECRET: 'prov', EDIEL_EMAIL_PROVIDER: 'strato', EMAIL_PROVIDER: 'resend', EDIEL_SMTP_FROM: MAIL, EDIEL_SMTP_HOST: 'smtp.example.invalid', EDIEL_SMTP_PORT: '465', EDIEL_SMTP_USER: 'prov', EDIEL_SMTP_PASS: 'prov' }

const people = { [ACTOR]: [AGENT, A, B], [MEMBER_AGENT]: [AGENT], [MEMBER_A]: [A], [MEMBER_B]: [B], [OPERATOR]: [AGENT] }
const company = (key: string, name: string, legal: string, actor: string) => `
  insert into companies(id,name,status,lifecycle_status,is_active) values ('${key}','${name}','active','active',true);
  insert into tenant_ediel_profiles(company_id,environment,market,is_enabled,valid_from) values ('${key}','production','electricity',true,now()-interval '2 days');
  insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from) values ('${key}','production','${actor}','EdielId','${legal}',now()-interval '2 days');
  insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from) values ('${key}','production','${actor}','electricity_supplier',now()-interval '2 days');
  insert into ediel_actor_settings(company_id,actor_name,actor_ediel_id,ediel_id,environment,is_active) values ('${key}','${name}','${legal}','${legal}','production',true);`
const relation = (key: string, n: number) => `insert into tenant_counterparty_relations(id,company_id,environment,counterparty_actor_id,relation_type,is_enabled,valid_from,edi_agreement_reference,edi_agreement_signed_on,mandate_roles,svk_approved_on)
  values ('${id(n)}','${key}','production','${AGENT_ACTOR}','ediel_transport_agent',true,now()-interval '2 days','EDI-1','2020-01-01','{electricity_supplier}','2020-01-01');`
/** En rutt för alla bolagets svar. */
const route = (key: string, n: number) => `
  insert into communication_routes(id,company_id,route_name,route_scope,environment_type,target_email,is_active,target_system) values ('${id(n)}','${key}','Svar','ediel_ack','production','motpart@example.invalid',true,'production_ediel');
  insert into ediel_route_profiles(id,company_id,communication_route_id,environment,is_active,is_enabled,sender_ediel_id,receiver_ediel_id,application_reference,mailbox,smtp_host,smtp_port)
    values ('${id(n + 50)}','${key}','${id(n)}','production',true,true,'${ADDRESS}','${SENDER}','23-DDQ-PRODAT','${MAIL}','smtp.example.invalid',465);`

/** Inloggade läser bara de kolumner som står i sessionColumns. Migreringarna är nyare än schemafångsten. */
export async function applySessionColumns(db: PGlite): Promise<void> {
  await applyForwardMigration(db, '20270120679279_ediel_message_session_metadata')
  await applyForwardMigration(db, '20270120679280_ediel_unresolved_notice_columns')
}

export async function prepareSharedAddress(db: PGlite, before = '20270104'): Promise<void> {
  // Som i drift: regelutgåvan finns när migreringarna körs. Schemaexporten saknar dess rader.
  await db.exec(ruleEditionBlock(readFileSync('supabase/migrations/20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient.sql', 'utf8')))
  await applyPendingMigrations(db, before)
  await applySessionColumns(db)
  // Även äldre kuvert prövas för avbrutna svar efter mottagningen.
  await applyForwardMigration(db, '20270120602000_ediel_prodat_receive_every_subtype')
  await insertMigrationReferenceRows(db, ['public.ediel_rule_packs', 'public.ediel_rule_pack_sources', 'gridex_ediel_readiness.source_editions', 'gridex_ediel_transport.technical_expectation_editions', 'gridex_ediel_ack_guide.editions', 'gridex_ediel_ack_guide.edition_extensions', 'gridex_ediel_ack_guide.err_reason_source_editions'])
  await db.exec('select gridex_ediel_wire_namespace.inspect_legacy_v1(); grant usage on schema extensions to anon, authenticated, service_role')
  await db.exec(`set session_replication_role = replica;
    ${company(AGENT, 'Bolag Ombud', ADDRESS, id(42))}${company(A, 'Bolag Alfa', ID_A, id(40))}${company(B, 'Bolag Beta', ID_B, id(41))}${relation(A, 60)}${relation(B, 61)}
    insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,source) values ('${AGENT_ACTOR}','EdielId','${ADDRESS}','manual');
    ${route(AGENT, 100)}${route(A, 101)}${route(B, 102)}
    insert into roles(id,key,name,scope) values ('${id(30)}','company_admin','Bolagsadmin','company');
    insert into permissions(key,name) select k,k from unnest(array['ediel.read','ediel.write','ediel.send','communication.read','communication.write','communication.send','metering.read','metering.write','customers.write']) k on conflict do nothing;
    insert into role_permissions(role_id,role_key,permission_id,permission_key) select '${id(30)}','company_admin',p.id,p.key from permissions p where p.key ~ '^(ediel|communication|metering|customers)[.]';
    ${Object.entries(people).map(([user, companies]) => `insert into auth.users(id,email_confirmed_at) values ('${user}',now()); insert into user_profiles(id,user_status) values ('${user}','active');
      ${companies.map(key => `insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values ('${key}','${user}','admin','active',true,now());
        insert into user_roles(company_id,user_id,role,role_id) values ('${key}','${user}','company_admin','${id(30)}');`).join('')}`).join('')}
    insert into admin_users(user_id,role,is_active) values ('${ACTOR}','super_admin',true),('${OPERATOR}','platform_admin',true);
    insert into ediel_mailboxes(id,environment,mailbox_name,email_address,is_active,is_shared_platform_mailbox,poll_interval_minutes,imap_host,username,metadata)
      values ('${MAILBOX}','production','Gemensam','${MAIL}',true,true,1,'imap.example.invalid','${MAIL}','{"scope":"platform_shared"}');
    insert into ediel_message_profiles(rule_pack_id,message_code,transaction_subtype,direction,business_process,profile_key,profile,is_enabled)
      select id,'Z04','L','inbound','supplier_switch','PRODAT:Z04:L:26.A:r3','{"family":"PRODAT","messageCode":"Z04","transactionSubtype":"L","guideVersion":"26.A","guideRevision":"3","senderRole":"grid_owner","receiverRole":"supplier","canonicalDirection":"inbound","reasonForTransaction":"Z22","source":"canonical-db-rule-pack"}',true from ediel_rule_packs where family='PRODAT' and guide_version='26.A';
    insert into ediel_runtime_capabilities(rule_pack_id,message_code,transaction_subtype,direction,parser_ready,validator_ready,ack_ready,state_machine_ready)
      select id,'Z04','L','inbound',true,true,true,true from ediel_rule_packs where family='PRODAT' and guide_version='26.A';
    set session_replication_role = origin;`)
}

/** Ett fullständigt Z04 till en juridisk mottagare. */
export function prodat(reference: string, receiver: string): string {
  const point = `73599910000000000${reference}`
  const body = [`UNH+${reference}+PRODAT:D:97A:UN:E2SE6A`, `BGM+Z04+DOK${reference}+9+AB`, 'DTM+137:202612220800:203', 'DTM+ZZZ:1:805', `NAD+FR+${SENDER}:160:SVK+++++++SE`,
    `NAD+DO+${receiver}:160:SVK+++++++SE`, `LIN+1++${point}:::9`, 'DTM+92:202702010000:203', 'DTM+354:15:806', 'QTY+31:1000:KWH', 'CCI++Z13', 'CAV+Z22', 'CCI++Z04', 'CAV+Z03', 'CCI++Z07', 'CAV+E22',
    'CCI++Z12', 'CAV+:::D', 'CCI++Z15', 'CAV+D', 'CCI++Z14', 'CAV+:::L917:8716867000030', `RFF+MG:MATARE-${reference}`, 'RFF+Z05:TES', `RFF+LI:ARENDE-${reference}`,
    `NAD+UD+KUND-${reference}::89++Provnamn+Provgatan+Provstad++12345+SE`, `NAD+IT+${point}::9+++Provgatan+Provstad++12345+SE`, 'NAD+Z02+66666:160:SVK']
  return [...body, `UNT+${body.length + 1}+${reference}`, ''].join("'")
}
export const file = (messages: string[], reference = 'FIL1') =>
  `UNA:+.? 'UNB+UNOC:3+${SENDER}:ZZ+${ADDRESS}:ZZ+261222:0800+${reference}++23-DDQ-PRODAT'${messages.join('')}UNZ+${messages.length}+${reference}'`

export type Inbox = { sources: Array<{ uid: number; source: Buffer }> }
export type Message = { id: string; company_id: string | null; message_family: string; ack_outcome: string | null; related_message_id: string | null; interchange_reference: string | null; raw_payload: string; mail: string | null }
export type Mail = { id: string; company_id: string | null; split_parent_id: string | null; processing_status: string; match_status: string }

export function sharedAddress(stack: ReturnType<typeof createNativeRestStack>, inbox: Inbox, post: (request: NextRequest) => Promise<Response>) {
  const rows = async <T,>(sql: string, params: unknown[] = []) => (await stack.db().query<T>(sql, params)).rows
  const seed = (sql: string) => stack.db().exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)
  const messages = (direction: string) => rows<Message>(`select id,company_id,message_family,ack_outcome,related_message_id,interchange_reference,raw_payload,inbound_email_message_id mail from ediel_messages where direction=$1 order by created_at,id`, [direction])
  let serial = 0
  return {
    rows, seed,
    inbound: () => messages('inbound'), outbound: () => messages('outbound'),
    contrl: async () => (await messages('outbound')).filter(row => row.message_family === 'CONTRL'),
    mails: () => rows<Mail>('select id,company_id,split_parent_id,processing_status,match_status from inbound_email_messages order by created_at,id'),
    cases: () => rows<{ company_id: string | null; status: string; issue_type: string; reason: string; cause: string | null; everything: string }>(`select company_id,status,issue_type,reason,extracted_identifiers#>>'{responseRisk,cause}' cause,to_jsonb(i)::text everything from ediel_unresolved_items i order by created_at,id`),
    blocked: () => rows<{ company_id: string | null; reason: string }>(`select m.company_id, e.payload->>'reason' reason from ediel_message_events e join ediel_messages m on m.id=e.ediel_message_id where e.payload->>'ackFamily' is not null and e.payload->>'reason' is not null`),
    deliver(payload: string) {
      serial += 1
      inbox.sources.push({ uid: serial, source: Buffer.from(['From: avsandare@example.invalid', `To: ${MAIL}`, 'Subject: Prov', `Message-ID: <delad-${serial}@example.invalid>`, 'Content-Type: text/plain; charset=utf-8', '', payload].join('\r\n')) })
    },
    async runJob() {
      await seed('update ediel_mailboxes set last_polled_at = null, locked_at = null, locked_by = null')
      const response = await post(new NextRequest('https://ops.example.invalid/api/internal/inbound-mail/cron?environment=production', { method: 'POST', headers: { authorization: 'Bearer prov' } }))
      const body = await response.json() as { result: { edielMessageIds: string[]; debug: { autoProcessErrors: string[] } } }
      expect(response.status, JSON.stringify(body)).toBe(200)
      return body.result
    },
    /** Vad en inloggad användare ser genom RLS, med användarens egen session. */
    async visibleTo(user: string, table: string): Promise<string> {
      return visibleSessionRows(stack.db(), user, table)
    },
    async clear() {
      inbox.sources = []
      await seed(`delete from ediel_unresolved_items; delete from ediel_outbox; delete from ediel_message_events; delete from ediel_messages; delete from inbound_ediel_parse_results; delete from inbound_processing_jobs;
        delete from inbound_email_attachments; delete from inbound_email_messages; delete from audit_logs; delete from gridex_unattributed_intake.physical_claims; delete from gridex_unattributed_intake.technical_births;
        delete from gridex_unattributed_intake.parse_births; delete from gridex_unattributed_intake.raw_births; delete from gridex_ediel_technical_ack.sources; delete from gridex_ediel_technical_ack.replies; delete from gridex_ediel_technical_ack.syntax_facets;
        delete from gridex_ediel_inbound_receptions.technical_mailbox_births; delete from gridex_ediel_inbound_receptions.receptions; delete from gridex_ediel_wire_namespace.reservations; delete from gridex_ediel_wire_namespace.coverage`)
    },
  }
}
