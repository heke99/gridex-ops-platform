// Vad som skiljer ett verkligt bolag från ett testbolag, för proven av NY.68. Alla id är påhittade.
import { APPROVER, uid } from './newBusinessGateDatabase'

type Kind = [name: string, sql: (company: string) => string]
export const actorSettings = (id: string, environment: string, role = 'electricity_supplier', active = true) =>
  `insert into ediel_actor_settings(company_id,actor_name,actor_role,role,actor_ediel_id,ediel_id,environment,is_active) values('${id}','Bolag','${role}','${role}','99${id.slice(-3)}','99${id.slice(-3)}','${environment}',${active})`
export const actorRole = (id: string, code = 'electricity_supplier', to = 'null', environment = 'production') =>
  `insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from,valid_to) values('${id}','${environment}','${uid(900)}','${code}','2026-01-01',${to})`
const profile = (id: string, enabled: boolean, to = 'null') => `insert into tenant_ediel_profiles(company_id,environment,is_enabled,valid_from,valid_to) values('${id}','production',${enabled},'2026-01-01',${to})`
const state = (id: string, name: string, approved = 'null') => `insert into ediel_production_state(company_id,state,approved_at) values('${id}','${name}',${approved})`
const portal = (id: string, status: string) => `insert into ediel_agt_readiness(company_id,actor_role,message_family,portal_status,portal_status_at,evidence_registered_by,evidence_registered_at) values('${id}','supplier','PRODAT','${status}',now(),'${uid(11)}',now())`

/** Markeringen som en superadmin gör, skriven direkt så att den kan finnas även på ett bolag med spår av produktion. */
export const testMark = (id: string) => `insert into gridex_ediel_readiness.company_test_marks(company_id,reason,marked_by) values('${id}','Påhittat testbolag','${APPROVER}')`

/** Så kan ett nytt riktigt bolag se ut. Utan markering stoppas det. */
export const UNMARKED: Kind[] = [
  ['inga Ediel-uppgifter alls', () => 'select 1'],
  ['bara Ediel-id i testmiljön', id => actorSettings(id, 'test')],
  ['Ediel-id i testmiljön och på bolaget', id => `${actorSettings(id, 'test')}; update companies set ediel_id='99${id.slice(-3)}' where id='${id}'`],
  ['produktionen har påbörjats och stängts av', id => `${actorSettings(id, 'test')}; ${state(id, 'configuring')}; update ediel_production_state set state='disabled' where company_id='${id}'`],
]
/** Ett enda av de här spåren räcker för att bolaget ska stoppas, även om det är markerat som testbolag. */
export const PRODUCTION_TRACES: Kind[] = [
  ['skarpt Ediel-id på bolagskortet', id => actorSettings(id, 'production')],
  ['skarpt Ediel-id på bolagskortet som är avstängt', id => actorSettings(id, 'production', 'electricity_supplier', false)],
  ['skarpt Ediel-id i registret över aktörer', id => `insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value) values('${id}','production','${uid(900)}','EdielId','99${id.slice(-3)}')`],
  ['skarpt Ediel-id på bolaget', id => `update companies set production_ediel_id='99${id.slice(-3)}' where id='${id}'`],
  ['Ediel-id på bolaget utan miljö', id => `update companies set ediel_id='99${id.slice(-3)}' where id='${id}'`],
  ...['under_test', 'not_approved'].map((status): Kind => [`portalstatus ${status}`, id => portal(id, status)]),
  ...['configuring', 'prepared', 'blocked', 'paused', 'live', 'retired'].map((name): Kind => [`läget ${name}`, id => state(id, name)]),
  ['avstängt efter ett godkännande', id => state(id, 'disabled', 'now()')],
  ['skarp miljö i registret', id => `update companies set operating_environment='production' where id='${id}'`],
  ['utgången produktionsroll', id => actorRole(id, 'electricity_supplier', `'2026-06-01'`)],
  ['utgången produktionsprofil', id => profile(id, true, `'2026-06-01'`)],
]
/** Rader som finns utan att någon har börjat med produktion. Ett markerat testbolag är kvar som testbolag. */
export const DEFAULT_ROWS: Kind[] = [
  ['läget disabled', id => state(id, 'disabled')],
  ['testverktygens rad utan portalstatus', id => `insert into ediel_agt_readiness(company_id,actor_role,message_family,readiness_status,needs_retest) values('${id}','supplier','PRODAT','approved',true)`],
  ['en produktionsprofil som aldrig har slagits på', id => profile(id, false)],
  ['en testroll', id => actorRole(id, 'electricity_supplier', 'null', 'test')],
]
