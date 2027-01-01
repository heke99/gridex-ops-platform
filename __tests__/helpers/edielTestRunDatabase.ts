// Testmiljö för Ediel-tester i hela databasschemat: två bolag med egna testinställningar, påhittade id och adresser.
// Inget sänds. Körningar skapas genom de vanliga triggrarna, meddelanden läggs in som färdiga rader.
import type { PGlite } from '@electric-sql/pglite'
import { CLIENT_A, CLIENT_B, createNewBusinessDatabase, REGISTRAR, seed, uid } from './newBusinessGateDatabase'

export { APPROVER, begin, CLIENT_A, CLIENT_B, OUTSIDER, refusal, REGISTRAR, rollback, seed, uid } from './newBusinessGateDatabase'
export const PORTAL = '91100'
export const TEST_ID: Record<string, string> = { [CLIENT_A]: '11001', [CLIENT_B]: '11002' }
export type Setup = { role: 'supplier' | 'energy_service_company'; family: 'PRODAT' | 'UTILTS'; environment: 'agt_test' | 'tgt_test'; package?: string }

let serial = 7000
export const nextId = () => uid(++serial)

export async function createEdielTestDatabase(captureRef?: string): Promise<PGlite> {
  const db = await createNewBusinessDatabase(captureRef)
  // Schemafilen saknar rader. Gallringens klass behövs för att händelserna ska kunna sparas.
  await db.exec(`insert into gridex_ediel_retention.record_class_catalog values ('portal_domain_event_history','domain_events','ediel.retention.portal_history','redact_portal_domain_event_personal','{}') on conflict do nothing`)
  return db
}

/** En aktiv testinställning med aktör, rutt och sparad bild. */
export async function configure(db: PGlite, company: string, setup: Setup): Promise<{ snapshot: string; actor: string; route: string; config: string }> {
  const actor = nextId(), route = nextId(), snapshot = nextId(), config = nextId(), hash = `hash-${snapshot}`
  const payload = { routes: [{ id: route, environment: 'test', receiver_ediel_id: PORTAL, is_active: true, is_enabled: true }] }
  await seed(db, `
    insert into ediel_actor_settings(id,company_id,actor_name,actor_ediel_id,actor_role,environment) values ('${actor}','${company}','Testaktör','${TEST_ID[company]}','${setup.role}','test');
    insert into ediel_route_profiles(id,company_id,environment,sender_ediel_id,receiver_ediel_id,message_family,actor_setting_id) values ('${route}','${company}','test','${TEST_ID[company]}','${PORTAL}','${setup.family}','${actor}');
    insert into ediel_configuration_snapshots(id,company_id,snapshot_version,actor_role,test_ediel_id,primary_test_route_id,payload,configuration_hash,reason)
      values ('${snapshot}','${company}',${serial},'${setup.role}','${TEST_ID[company]}','${route}','${JSON.stringify(payload)}','${hash}','prov');
    insert into ediel_active_test_configurations(id,company_id,environment,test_suite,actor_role,message_family,setup_package,configuration_snapshot_id,status,environment_type,actor_profile_id,route_profile_id)
      values ('${config}','${company}','test','${setup.family}','${setup.role}','${setup.family}','${setup.package ?? `${setup.environment}-${setup.role}-${setup.family}`}','${snapshot}','active','${setup.environment}','${actor}','${route}')`)
  return { snapshot, actor, route, config }
}

export async function startRun(db: PGlite, company: string, code: string, setup: Setup, change: Record<string, string | null> = {}): Promise<string> {
  const id = nextId()
  const row: Record<string, string | null> = {
    id, company_id: company, role_code: setup.role === 'supplier' ? 'supplier' : 'esco', test_suite: setup.family, test_case_code: code, status: 'running',
    environment: 'test', environment_type: setup.environment, message_family: setup.family, rulebook_version: 'AGT / Edielportalen aktörstest',
    started_at: '2026-12-01T10:00:00Z', created_at: '2026-12-01T10:00:00Z', ...change,
  }
  const keys = Object.keys(row)
  await db.query(`insert into ediel_test_runs(${keys.join(',')}) values (${keys.map((_, n) => `$${n + 1}`).join(',')})`, Object.values(row))
  return id
}

const KIND: Record<string, string> = { L: 'Z22', LK: 'Z23', D: 'Z70', E: 'E34', F: 'E64', G: 'E32', V: 'S17', VH: 'S18', N: 'Z96' }
export const wire = (company: string, input: { family: string; code: string; variant?: string; inbound?: boolean }) => {
  const [from, to] = input.inbound ? [PORTAL, TEST_ID[company]] : [TEST_ID[company], PORTAL]
  const quarter = input.variant === 'KVART'
  const application = input.family === 'UTILTS' ? `23-DDQ-${input.code}-${quarter ? 'T' : 'S'}` : '23-DDQ-PRODAT'
  const body = input.family === 'UTILTS' ? (quarter ? `DTM+354:15:806'` : `DTM+354:1:802'`) : input.variant ? `CCI++Z13'CAV+${KIND[input.variant]}'` : ''
  return `UNB+UNOC:3+${from}:14+${to}:14+261201:1100+I1++${application}'UNH+1+${input.family}:D:97A:UN:E2SE6A'BGM+${input.code}+DOC1+9'${body}UNT+4+1'UNZ+1+I1'`
}

let clock = 0
/** Ett meddelande som är kopplat till körningen. */
export async function linkMessage(db: PGlite, company: string, run: string, input: {
  family: string; code?: string; direction: 'inbound' | 'outbound'; variant?: string; related?: string; outcome?: string; status?: string; journal?: 'accepted' | 'explicit_negative' | null; raw?: string
}): Promise<string> {
  const id = nextId(), inbound = input.direction === 'inbound', code = input.code ?? input.family
  const [from, to] = inbound ? [PORTAL, TEST_ID[company]] : [TEST_ID[company], PORTAL]
  const at = new Date(Date.parse('2026-12-01T11:00:00Z') + ++clock * 1000).toISOString()
  await seed(db, `insert into ediel_messages(id,company_id,environment,test_flag,direction,message_standard,message_family,message_code,sender_ediel_id,receiver_ediel_id,status,ack_outcome,related_message_id,raw_payload,created_at)
    values ('${id}','${company}','test',1,'${input.direction}','edifact','${input.family}','${code}','${from}','${to}','${input.status ?? (inbound ? 'received' : 'sent')}',${input.outcome ? `'${input.outcome}'` : 'null'},
      ${input.related ? `'${input.related}'` : 'null'},$wire$${input.raw ?? wire(company, { family: input.family, code, variant: input.variant, inbound })}$wire$,'${at}');
    insert into ediel_test_run_messages(company_id,test_run_id,ediel_message_id) values ('${company}','${run}','${id}')`)
  if (!inbound && input.journal !== null) await seed(db, `insert into gridex_ediel_transport.attempts(id,message_id,company_id,environment,actor_user_id,owner,binding,entered_at,observed_at,classification)
    values ('${nextId()}','${id}','${company}','test','${REGISTRAR}','{}','{}','${at}','${at}','${input.journal ?? 'accepted'}')`)
  return id
}

export const record = async (db: PGlite, company: string, run: string, code: string, by = REGISTRAR) => (await db.query<{ value: { attempt_id: string; status: string } }>(
  'select public.canonical_record_actor_test_evidence($1) as value',
  [JSON.stringify({ company_id: company, test_run_id: run, test_case_code: code, actor_user_id: by, idempotency_key: `prov:${run}:${nextId()}` })])).rows[0].value
