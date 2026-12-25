// Gridex egen elhandel och två uppdragsbolag i hela databasschemat, för proven av NY.68.
// Alla namn, id och adresser är påhittade. Uppdragsbolagen sänder genom Gridex, med Gridex id och adress.
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './forwardMigration'
import { prepareServiceRole } from './pgliteServiceClient'

export const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const GRIDEX = uid(1), CLIENT_A = uid(2), CLIENT_B = uid(3)
export const REGISTRAR = uid(11), APPROVER = uid(12), PLATFORM_ADMIN = uid(13), OUTSIDER = uid(14)
export const GRIDEX_ACTOR = uid(21)
export const SHARED_ADDRESS = 'ediel@plattform.test'
export const EDIEL_ID: Record<string, string> = { [GRIDEX]: '54321', [CLIENT_A]: '11001', [CLIENT_B]: '11002' }

export const seed = (db: PGlite, sql: string) => db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)

export async function createNewBusinessDatabase(captureRef?: string): Promise<PGlite> {
  const db = await createFullCanonicalDatabase(captureRef)
  await prepareServiceRole(db)
  await applyForwardMigration(db, '20261226400000_company_new_business_gate')
  await applyForwardMigration(db, '20261226410000_ediel_rule_edition_agt_retest_window')
  await applyForwardMigration(db, '20261231870000_ediel_portal_proof_super_admin_approval')
  const people = [[REGISTRAR, 'ett'], [APPROVER, 'tva'], [PLATFORM_ADMIN, 'plattform'], [OUTSIDER, 'annan']]
  await seed(db, `
    ${people.map(([id, name]) => `insert into auth.users(id,email) values ('${id}','${name}@person.test'); insert into user_profiles(id,email,full_name,user_status) values ('${id}','${name}@person.test','Person ${name}','active')`).join(';')};
    insert into admin_users(user_id,role,is_active) values ('${REGISTRAR}','super_admin',true),('${APPROVER}','super_admin',true),('${PLATFORM_ADMIN}','platform_admin',true);
    insert into permissions(key,name,is_active) values ('ediel_testing.write','x',true),('ediel_testing.attest','x',true) on conflict do nothing;
    insert into companies(id,name,status,is_active) values ('${GRIDEX}','Gridex elhandel','active',true),('${CLIENT_A}','Bolag A','active',true),('${CLIENT_B}','Bolag B','active',true);
    insert into platform_actor_identifiers(id,actor_id,identifier_type,identifier_value,is_verified) values ('${uid(31)}','${GRIDEX_ACTOR}','EdielId','54321',true);
    insert into ediel_mailboxes(id,company_id,environment,mailbox_name,email_address,is_active,is_shared_platform_mailbox) values ('${uid(41)}',null,'production','Delad','${SHARED_ADDRESS}',true,true);
    ${[GRIDEX, CLIENT_A, CLIENT_B].map((company, n) => `
      insert into tenant_actor_identifiers(id,company_id,environment,actor_id,identifier_type,identifier_value,valid_from) values ('${uid(51 + n)}','${company}','production','${company === GRIDEX ? GRIDEX_ACTOR : uid(22 + n)}','EdielId','${EDIEL_ID[company]}','2026-01-01');
      insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from) values ('${company}','production','${uid(22 + n)}','electricity_supplier','2026-01-01')`).join(';')};
    ${[CLIENT_A, CLIENT_B].map((company, n) => `
      insert into tenant_counterparty_relations(id,company_id,environment,counterparty_actor_id,relation_type,is_enabled,valid_from,mandate_roles,edi_agreement_reference,edi_agreement_signed_on,svk_approved_on)
      values ('${uid(61 + n)}','${company}','production','${GRIDEX_ACTOR}','ediel_transport_agent',true,'2026-01-01',array['electricity_supplier'],'avtal','2026-01-01','2026-01-01')`).join(';')}`)
  return db
}

/** Kör ett prov i en transaktion som alltid rullas tillbaka. */
export const begin = (db: PGlite) => db.exec('begin')
export const rollback = (db: PGlite) => db.exec('rollback')

/** Feltexten när databasen nekar. Transaktionen går att använda efteråt. */
export async function refusal(db: PGlite, run: () => Promise<unknown>): Promise<{ code?: string; message: string; detail?: string; hint?: string } | null> {
  await db.exec('savepoint prov')
  try { await run(); await db.exec('release savepoint prov'); return null } catch (error) {
    await db.exec('rollback to savepoint prov; release savepoint prov')
    return error as { code?: string; message: string; detail?: string; hint?: string }
  }
}

export type Decision = {
  outcome: string; proceed: boolean; enforced: boolean; status: string | null; reasonCode: string; message: string; missing: string[]; differs: string[]
  approvedAt: string | null; lapsedAt: string | null; deadlineAt: string | null; evidenceAfter: string | null; evidenceReference: string | null
}
const one = async <T>(db: PGlite, sql: string, params: unknown[]) => (await db.query<{ value: T }>(sql, params)).rows[0].value

/** Frågan som kanalerna ställer. Med family läses i stället registrets svar för den meddelandetypen, som adminsidan gör. */
export const decide = (db: PGlite, company: string, options: { role?: string; family?: string; message?: Record<string, unknown> } = {}) => options.family
  ? one<Decision>(db, 'select gridex_ediel_readiness.new_business_status_v1($1,$2,$3) as value', [company, options.role ?? 'supplier', options.family])
  : one<Decision>(db, 'select public.company_new_business_decision_v1($1,$2,$3,$4) as value',
    [company, options.role ?? 'supplier', options.message ? 'ediel_send' : 'contract_sign', options.message ? JSON.stringify(options.message) : null])

/** Beviset så som det ser ut i portalen för bolaget. */
export function evidence(company: string, change: Record<string, unknown> = {}) {
  return {
    portalStatus: 'approved', evidenceReference: `bevis/${company}/${String(change.evidenceReference ?? 'prodat')}`, legalEdielId: EDIEL_ID[company], unbEdielId: '54321',
    transportAgentEdielId: company === GRIDEX ? null : '54321', edielAddress: SHARED_ADDRESS, systemName: 'Gridex OPS', systemVersion: '1.0', ...change,
  }
}
export async function register(db: PGlite, company: string, options: { by?: string; role?: string; family?: string; at?: string; change?: Record<string, unknown> } = {}) {
  const at = options.at ?? await one<string>(db, 'select clock_timestamp()::text as value', [])
  return one<Decision>(db, 'select public.ediel_register_portal_status_v1($1,$2,$3,$4,$5) as value', [company, options.by ?? REGISTRAR, options.role ?? 'supplier', options.family ?? 'PRODAT',
    JSON.stringify({ portalStatusAt: at, ...evidence(company, options.change) })])
}
export async function approve(db: PGlite, company: string, options: { by?: string; role?: string; family?: string } = {}) {
  return one<Decision>(db, `select public.ediel_approve_portal_status_v1($1,$2,$3,$4,(select evidence_registered_at from public.ediel_agt_readiness
    where company_id=$1 and message_family=$4 and actor_role=$3)) as value`, [company, options.by ?? APPROVER, options.role ?? 'supplier', options.family ?? 'PRODAT'])
}
export async function saveSystem(db: PGlite, family = 'PRODAT', name = 'Gridex OPS', version = '1.0') {
  return one<number>(db, 'select public.ediel_save_portal_system_v1($1,$2,$3,$4) as value', [PLATFORM_ADMIN, family, name, version])
}
export async function approveFully(db: PGlite, companies: string[], family = 'PRODAT') {
  await saveSystem(db, family)
  for (const company of companies) { await register(db, company, { family, change: { evidenceReference: `bevis/${company}/${family}` } }); await approve(db, company, { family }) }
}
export const setGate = (db: PGlite, enabled: boolean, acknowledged: string[] = [], by = PLATFORM_ADMIN) => one<{ enforcementEnabled: boolean; stopped: Array<{ companyId: string }> }>(db,
  'select public.ediel_set_new_business_gate_v1($1,$2,$3::uuid[],$4) as value', [by, enabled, acknowledged, 'Prov av spärren'])

const REASON: Record<string, string> = { L: 'Z22', LK: 'Z23', C: 'Z24', H: 'Z25', B: 'Z27', D: 'Z70', E: 'E34', F: 'E64', G: 'E32', V: 'S17', VH: 'S18', S: 'S19' }
/** Ett meddelande i kön. Filen är förkortad: bara de segment som spärren läser. */
export async function message(db: PGlite, id: number, company: string, input: {
  family?: string; code: string; variant?: string; receiver?: string; environment?: string; direction?: string; application?: string; point?: string; subaddress?: string; row?: Record<string, string>
}) {
  const family = input.family ?? 'PRODAT', receiver = input.receiver ?? '91101', application = input.application ?? '23-DDQ-PRODAT'
  const reason = input.variant ? `CCI++Z13'CAV+${REASON[input.variant] ?? input.variant}'` : ''
  const wire = `UNB+UNOC:3+54321:14${input.subaddress ? `:${input.subaddress}` : ''}+${receiver}:14+261222:1200+I${id}++${application}'UNH+1+${family}:D:97A:UN:E2SE6A'BGM+${input.code}+DOC${id}+9'${reason}UNT+4+1'UNZ+1+I${id}'`
  await seed(db, `insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,receiver_ediel_id,application_reference,raw_payload,metering_point_id)
    values ('${uid(id)}','${company}','${input.environment ?? 'production'}','${input.direction ?? 'outbound'}','edifact','${family}','${input.row?.code ?? input.code}','${input.row?.receiver ?? receiver}','${application}',
    $wire$${wire}$wire$,${input.point ? `'${input.point}'` : 'null'})`)
  return uid(id)
}
export const decideMessage = (db: PGlite, company: string, messageId: string) => one<Decision & { messageCode: string; variant: string | null }>(db,
  'select public.ediel_new_business_message_decision_v1($1,$2) as value', [company, messageId])
