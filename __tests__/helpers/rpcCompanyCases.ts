// Fallen för provet av bolagsgränsen. Argument med samma namn betyder samma sak i nästan alla
// funktioner och får sitt värde ur ARGUMENTS. Avvikelser och JSON-kommandon står i CASES.
import { gridOwnerAnswerCompanyCases } from './gridOwnerAnswerCompanyCases'
import { annualProdatEvidence } from './annualProdatEvidence'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { firstZ03CompanyCases } from './firstZ03CompanyCases'
import { firstMailCompanyCases } from './firstMailCompanyCases'
import { mailReplyCompanyCases } from './mailReplyCompanyCases'
import { gridOwnerLinkCompanyCases } from './gridOwnerLinkCompanyCases'
import { answerAlarmCompanyCases } from './answerAlarmCompanyCases'
import { ARENDEN_CASES } from './rpcCompanyCasesArenden'
import { signedSourceCompanyCases } from './signedSourceCompanyCases'
import { COLLEAGUE, COMPANY, MEMBER, PLATFORM_ADMIN, type Row, type SeedGraph } from './twoCompanySeedGraph'
import { ACTOR_ARGUMENT, type Case, type Pick, type Signature } from './companyIsolationProbe'

// Skyddsreglernas katalog finns i drift men inte i schemafilen. Utan den stoppas även bolagets egen läsning av fakturahändelser.
const FINANCE_CATALOG = readFileSync('supabase/migrations/20261001070000_ediel_finance_copy_class_retention.sql', 'utf8')
  .match(/^INSERT INTO gridex_ediel_retention\.finance_class_catalog[\s\S]*?;/m)![0].replace(/;$/, ' ON CONFLICT DO NOTHING')

type Value = (pick: Pick, graph: SeedGraph) => unknown
const row = (table: string, column?: string): Value => pick => pick(table, column)
const rows = (table: string, column?: string): Value => pick => [pick(table, column)]
const fixed = (value: unknown): Value => () => value

export const ARGUMENTS: Record<string, Value> = {
  p_company_id: fixed(COMPANY.A), p_company: fixed(COMPANY.A), c: fixed(COMPANY.A), p_provider_company_id: fixed(COMPANY.A), p_outbox_company_id: fixed(COMPANY.A), p_company_ids: fixed([COMPANY.A]),
  p_customer_id: row('customers'), p_customer: row('customers'), customer: row('customers'), p_primary_customer_id: row('customers'), p_new_customer_id: row('customers'),
  p_customer_ids: rows('customers'), p_root_ids: rows('customers'), p_source_customer_ids: rows('customers'),
  p_source_message_id: row('ediel_messages'), p_message_id: row('ediel_messages'), p_message: row('ediel_messages'), p_answer: row('ediel_messages'), p_original: row('ediel_messages'),
  p_source_id: row('ediel_messages'), p_source_z14_message_id: row('ediel_messages'), p_message_ids: rows('ediel_messages'), p_source_ids: rows('ediel_messages'),
  p_metering_point_id: row('metering_points'), p_point: row('metering_points'),
  p_site_id: row('customer_sites'), p_site: row('customer_sites'), p_site_ids: rows('customer_sites'), p_new_customer_site_id: row('customer_sites'), p_after_site_id: row('customer_sites'),
  p_contract_id: row('customer_contracts'), p_contract: row('customer_contracts'), p_contract_ids: rows('customer_contracts'), p_contracts: rows('customer_contracts'),
  p_supply_period_id: row('customer_supply_periods'), p_period_id: row('customer_supply_periods'), p_period: row('customer_supply_periods'), p_period_ids: rows('customer_supply_periods'),
  p_inbound_email_message_id: row('inbound_email_messages'), p_parent_id: row('inbound_email_messages'), p_file_mail_ids: rows('inbound_email_messages'),
  p_parse_result_id: row('inbound_ediel_parse_results'), p_outbox_item_id: row('ediel_outbox'),
  p_grid_owner_id: row('grid_owners'), p_relation_id: row('tenant_counterparty_relations'), p_agreement_id: row('tenant_bilateral_agreements'),
  p_case_id: row('energy_sharing_cases'), p_case_ids: rows('energy_sharing_cases'), p_point_id: row('energy_sharing_case_points'),
  p_input_point_id: row('energy_sharing_case_points'), p_output_point_id: row('energy_sharing_case_points'), p_assignment_id: row('ediel_service_assignments'),
  p_switch_id: row('supplier_switch_requests'), p_request: row('supplier_switch_requests'),
  p_permission_id: row('metering_permissions'), p_expected_permission_id: row('metering_permissions'), p_mandate_id: row('ediel_producer_mandates'),
  p_task: row('customer_operation_tasks'), p_task_id: row('customer_operation_tasks'), p_item: row('ediel_unresolved_items'), p_review_id: row('ediel_rule_reviews'),
  p_underlay_id: row('billing_underlays'), p_underlay_ids: rows('billing_underlays'), p_billing_underlay_id: row('billing_underlays'),
  p_run_id: row('billing_automation_runs'), p_retry_id: row('billing_automation_runs'), p_invoice_id: row('customer_invoices'), p_original_invoice_id: row('customer_invoices'),
  p_mailbox: row('ediel_mailboxes'), p_mailboxes: rows('ediel_mailboxes'), p_source: row('ediel_messages'), p_sources: rows('ediel_messages'), p_done: rows('ediel_messages'),
  p_snapshot_id: row('contract_price_snapshots'), p_pricing_run_id: row('pricing_runs'), p_routes: rows('ediel_route_profiles'), p_series_id: row('normalized_metering_series'),
  p_metering_value_id: row('metering_values'), p_meter_value_ids: rows('metering_values'), p_normalized_value_id: row('normalized_metering_values'),
  p_loss_id: row('ediel_brp_loss_notices'), p_restored_event_id: row('gridex_brp_changes.events'), p_registration_id: row('gridex_brp_changes.registry_registrations'), p_event_id: row('gridex_brp_changes.events'), p_decision_id: row('gridex_ediel_retention.record_decisions'),
  p_user_id: row('company_memberships', 'user_id'), p_contact_user_id: row('company_memberships', 'user_id'), p_handlers: rows('company_memberships', 'user_id'),
}

const PLAIN: Record<string, unknown> = {
  p_environment: 'test', env: 'test', p_period_month: '2026-12', p_reason: 'Syntetiskt skäl för provet', p_note: 'Syntetisk anteckning för provet', p_idempotency_key: 'prov'.repeat(4), p_intent_key: 'prov-avsikt-0001',
  p_decision_ref: 'PROV-BESLUT', p_evidence_reference: 'PROV-UNDERLAG', p_source_reference: 'PROV-UNDERLAG', p_reference: 'PROV-UNDERLAG', p_limit: 10, p_ack_family: 'CONTRL', p_phase: 'read',
}
const LATER = /_to$|_end$|until|last_day/
function plain(name: string, type: string): unknown {
  if (name in PLAIN) return PLAIN[name]
  if (type === 'uuid') return null
  if (type.endsWith('[]')) return []
  if (type === 'jsonb' || type === 'json') return {}
  if (type === 'boolean') return false
  if (type === 'date') return LATER.test(name) ? '2026-12-31' : '2026-12-01'
  if (type.startsWith('timestamp')) return LATER.test(name) ? '2026-12-31T00:00:00Z' : '2026-12-01T00:00:00Z'
  if (type === 'interval') return '10 minutes'
  if (/^(integer|bigint|smallint|numeric)/.test(type)) return 1
  return 'PROV'
}
const ACTORS = { member: MEMBER.A, colleague: COLLEAGUE.A, platform: PLATFORM_ADMIN }
/** Tillfälliga lås som inte pekar ut någon rad. */
const TOKEN_ARGUMENT = /^(p_lock_token|p_lease|p_token|p_worker_lease|p_draft_lease|p_processing_token)$/

/** Alla argument för ett fall. Ett okänt id-argument är ett fel, aldrig ett tyst null. */
export function argumentsFor(signature: Signature, entry: Case) {
  return (pick: Pick, graph: SeedGraph): Row => {
    const chosen = entry.args?.(pick, graph) ?? {}
    return Object.fromEntries(signature.names.map((name, index) => {
      const type = signature.types[index]
      if (name in chosen) return [name, chosen[name]]
      if (ACTOR_ARGUMENT.test(name)) return [name, ACTORS[entry.actor ?? 'member']]
      if (type === 'text' && name === 'p_metering_point_id') return [name, pick('metering_points', 'metering_point_id')]
      if (name in ARGUMENTS && type.startsWith('uuid')) return [name, ARGUMENTS[name](pick, graph)]
      if (TOKEN_ARGUMENT.test(name)) return [name, '70000000-0000-4000-8000-000000000001']
      if (type.startsWith('uuid')) throw new Error(`${signature.name}: ${name} saknar provvärde`)
      return [name, plain(name, type)]
    }))
  }
}

const LOCK = '70000000-0000-4000-8000-000000000001'
/** Samma ändring på A:s och B:s rad, så att B:s rad hade gått att använda om gränsen brast. */
const both = (table: string, assignments: string) => `update ${table} set ${assignments}`
const message = (family: string, code: string, direction = 'inbound', more = '') =>
  both('public.ediel_messages', `message_family='${family}',message_code='${code}',direction='${direction}',environment='test',message_standard='edifact'${more ? ',' + more : ''}`)
const agent = both('public.tenant_counterparty_relations', "valid_to=null,agent_closed_at=null,is_enabled=false,mandate_roles='{}'")
const statement: Case = { args: pick => ({ p_statement_id: pick('gridex_production_settings.compensation_statements') }) }
const platform = (more: Case = {}): Case => ({ actor: 'platform', ...more })
const run = (key = 'billing-monthly-prepare:') => `delete from public.automation_locks;
  insert into public.automation_locks(lock_key,company_id,lock_token,expires_at) select '${key}'||id||':2026-12',id,'${LOCK}',now()+interval '1 hour' from public.companies;
  update public.billing_automation_runs set period_month='2026-12',status='running',lock_token='${LOCK}',lock_key='${key}'||company_id||':2026-12'`
const e66 = `${message('UTILTS', 'E66')}; update gridex_e66_intake.work set environment='test',phase='persistence',lease_actor='${MEMBER.A}',lease_token='${LOCK}',lease_until=now()+interval '1 hour'`

const estimateMonth = { p_start: '2026-10-31T23:00:00Z', p_end: '2026-11-30T23:00:00Z' }
/** Kunden har leverans på anläggningen, och påminnelsen om november är avslutad. */
const estimatePoint = `delete from gridex_billing_source.estimate_settings; ${both('public.customers', "customer_type='private',apartment_number=null")};
  update public.customer_supply_periods s set status='active',start_date='2026-01-01',end_date=null,customer_id=c.id,metering_point_id=m.id,contract_id=k.id
    from public.customers c,public.metering_points m,public.customer_contracts k where c.company_id=s.company_id and m.company_id=s.company_id and k.company_id=s.company_id;
  update public.ediel_messages e set customer_id=c.id,metering_point_id=m.id from public.customers c,public.metering_points m where c.company_id=e.company_id and m.company_id=e.company_id;
  update public.customer_operation_tasks t set customer_id=c.id,metering_point_id=m.id,task_type='metering_reminder_required',status='done',metadata='{"estimateKey":"2026-11"}'
    from public.customers c,public.metering_points m where c.company_id=t.company_id and m.company_id=t.company_id`
const annualSource = `${estimatePoint};
  delete from gridex_received_sources.prodat_application_facets;
  delete from gridex_received_sources.validation_assessments;
  delete from gridex_received_sources.sources;
  delete from gridex_ediel_inbound_receptions.receptions;
  update public.ediel_messages e set direction='inbound',message_family='PRODAT',message_standard='edifact',message_code='Z02',environment='production',
    raw_payload='UNB+UNOC:3+12345:14+54321:14+261201:1200+R1''UNH+1+PRODAT:D:97A:UN:E2SE6A''BGM+Z02+E1+9+AB''LIN+1++'||m.metering_point_id||':::9''QTY+31:9600:KWH''UNT+5+1''UNZ+1+R1''',
    inbound_email_message_id=gen_random_uuid(),message_received_at='2026-10-25',failure_reason=null
    from public.metering_points m where e.metering_point_id=m.id and e.company_id=m.company_id;
  ${annualProdatEvidence("e.message_code='Z02'")}`
/** Ett låst fakturaunderlag med uppskattad förbrukning i varje bolag. */
export const estimatedInvoice = `${both('public.billing_underlays', "status='validated',source_system='consumption_estimate',billing_block_reason=null,underlay_year=2026,underlay_month=11,payload='{}'")};
  delete from gridex_billing_source.underlay_bindings; insert into gridex_billing_source.underlay_bindings(underlay_id,company_id,source_basis,source_basis_hash,exact_total_kwh)
    select id,company_id,'{"estimate":{},"start":"2026-10-31T23:00:00Z","end":"2026-11-30T23:00:00Z"}',repeat('a',64),1 from public.billing_underlays;
  update public.pricing_runs r set status='locked',billing_underlay_id=u.id from public.billing_underlays u where u.company_id=r.company_id`

const HASH = "encode(sha256(convert_to('PROV','UTF8')),'hex')"
const qualification = `${e66.replace("phase='persistence'", "phase='qualification'")}; update public.ediel_messages set raw_payload='PROV';
  update gridex_e66_intake.work set payload_sha256=${HASH}; update public.ediel_messages m set inbound_email_message_id=w.mail_id from gridex_e66_intake.work w where w.source_id=m.id;
  update gridex_ediel_inbound_receptions.receptions r set classification='first_reception',canonical_payload_hash=${HASH},received_payload_hash=${HASH},environment='test',source_message_id=w.source_id,inbound_email_message_id=w.mail_id from gridex_e66_intake.work w where w.reception_id=r.id`
/** En fil utan arbetslås som väntar på en nyare fil. */
const receivedE66 = `${qualification}; update gridex_e66_intake.work set lease_actor=null,lease_token=null,lease_until=null;
  delete from gridex_e66_intake.reply_transport_start; insert into gridex_e66_intake.reply_transport_start(started_at) values ('2020-01-01'); update public.ediel_messages set message_received_at=now(),created_at=now()`
/** En serie i varje bolag som en handläggare har avgjort men som inte är besvarad. */
const waitingE66 = `${receivedE66}; delete from gridex_e66_intake.stopped_sources; update public.ediel_ack_transaction_results a set environment='test',source_message_id=w.source_id,source_transaction_id='PROV',
  disposition='processability_rejected',planned_response_type='utilts_err',persistence_status='not_applicable',persisted_series_id=null,final_response_type=null,finalized_at=null,response_message_id=null
  from gridex_e66_intake.work w where w.company_id=a.company_id;
  insert into gridex_e66_intake.delivery_decisions(company_id,source_id,transaction_id,series_id,decision,reply_code,note,actor_id)
  select company_id,source_id,'PROV',gen_random_uuid(),'reject','E14','PROV','${MEMBER.A}' from gridex_e66_intake.work`
/** En fil i varje bolag som väntar på ett beslut som nu är ändrat. */
const decidedE66 = `${receivedE66}; update gridex_e66_intake.work set ready_at='infinity';
  insert into gridex_e66_intake.decision_waits(source_id,company_id,waits_for,actor_id) select source_id,company_id,'[]','${MEMBER.A}' from gridex_e66_intake.work
    on conflict (source_id) do update set waits_for=excluded.waits_for`
const pendingReplies = `${receivedE66}; insert into public.ediel_messages select (jsonb_populate_record(m,jsonb_build_object('id',gen_random_uuid(),'direction','outbound',
  'message_family','CONTRL','message_code','CONTRL','related_message_id',m.id,'status','draft'))).* from public.ediel_messages m join gridex_e66_intake.work w on w.source_id=m.id`
// Raden är både filen och dess svar.
const ownReply = `${receivedE66}; update public.ediel_messages set direction='outbound',related_message_id=id`
const stuck = `${qualification}; update gridex_e66_intake.work set lease_actor=null,lease_token=null,lease_until=null;
  update gridex_e66_intake.point_delivery_holds set resolved_at=now(); update gridex_e66_intake.point_deliveries set completed_at=now();
  insert into gridex_e66_intake.delivery_failures(source_id,reason,actor_id) select source_id,'e66_newer_file_pending','${MEMBER.A}' from gridex_e66_intake.work
    on conflict (source_id) do update set reason=excluded.reason`
/** Lagen om energidelning träder i kraft senare. Klockan och versionsprovet ställs fram så att bolagskontrollen efter datumspärren prövas. */
const smode = `create or replace function public.gridex_ediel_smode_now_v1() returns timestamptz language sql stable set search_path to '' as $$ select timestamptz '2027-05-03 10:00:00+02' $$;
  create or replace function public.gridex_ediel_smode_version_tested_v1(p_code text, p_at timestamptz) returns boolean language sql stable set search_path to '' as $$ select true $$`
const smodeDecision = (decision: string): Case => ({ args: pick => ({ p_request_id: pick('ediel_energy_sharing_s_requests'), p_decision: decision }), prepare: () => smode })
/** En avslagen tidigare begäran hos samma motpart i båda bolagen. */
const prior = both('public.ediel_energy_sharing_s_requests', "environment='test',counterpart='PROV',status='denied',request_points=array['735999000000000101'],sent_at='2026-12-01T00:00:00Z',decided_at='2026-12-02T00:00:00Z',outbox_item_id=gen_random_uuid(),outbox_message_id=gen_random_uuid(),handed_off_at='2026-12-01T00:00:00Z',reserved_at='2026-12-01T00:00:00Z',hold_reason=null,hold_until=null,measurement_method='Z04',product='8716867000030',direction='E17',frequency='D',requested_start='202705010000',fixed_end=null,reference='PROV',queue_key='smode-z13s-'||repeat('a',64),retro_decision=null,retro_decision_ref=null,retro_decided_by=null,retro_decided_at=null,repeat_decision=null,repeat_decision_ref=null,repeat_decided_by=null,repeat_decided_at=null")
const priorRow = (pick: Pick) => ({ company_id: COMPANY.A, environment: 'test', counterpart: 'PROV', customer_id: pick('customers'), request_points: ['735999000000000101'] })
/** En begäran och ett tillstånd i bolagets eget läge: klar att lämna, eller lämnad med bolagets eget meddelande. */
const sharingRequest = (status: 'ready' | 'sent') => `${smode}; ${both('public.ediel_energy_sharing_s_requests r', `environment='test',status='${status}',measurement_method='Z04',product='8716867000030',direction='E17',frequency='D',requested_start='202705010000',fixed_end=null,reference='PROV',queue_key='smode-z13s-'||repeat('a',64),hold_reason=null,hold_until=null,retro_decision=null,retro_decision_ref=null,retro_decided_by=null,retro_decided_at=null,repeat_decision=null,repeat_decision_ref=null,repeat_decided_by=null,repeat_decided_at=null,decided_at=null,` + (status === 'sent'
  ? "outbox_message_id=(select m.id from public.ediel_messages m where m.company_id=r.company_id order by m.id limit 1),outbox_item_id=gen_random_uuid(),reserved_at='2027-05-02Z',handed_off_at='2027-05-02Z',sent_at='2027-05-02Z'"
  : 'outbox_message_id=null,outbox_item_id=null,reserved_at=null,handed_off_at=null,sent_at=null'))}`
const sharingCase = (table: string, key: string, status: 'ready' | 'sent' = 'ready'): Case => ({ args: pick => ({ [key]: pick(table) }), prepare: () => sharingRequest(status) })
const assignment = both('public.ediel_service_assignments', `environment='test',mode='V',field_sets='{PROV}',object_ids='{PROV}',product_ids='{PROV}',beneficiary_company_id=case company_id when '${COMPANY.A}'::uuid then '${COMPANY.B}'::uuid else '${COMPANY.A}'::uuid end`)
const sharingAssignment = `${smode}; ${assignment}`
const relationEnd = (end: string) => `${sharingRequest('ready')}; ${both('public.ediel_energy_sharing_s_relations', `environment='test',permission_ref='PROV',metering_point_id='735999000000000101',grid_area='TES',relation_start='202705010000',decision_time='202705010000',${end},end_confirmed_at=null,end_outbox_message_id=null,end_outbox_item_id=null,end_handed_off_at=null`)};
  delete from public.customer_protected_identities`
const sharingEnd = relationEnd('end_source=null,end_at=null,end_time=null,end_reason=null,end_reference=null,end_queue_key=null,end_requested_at=null')
/** Ett eget avslut som väntar på att lämnas, och bolagets eget förberedda Z18. */
const sharingEndPending = `${relationEnd("end_source='Z18S',end_at=greatest(start_at,'2027-05-03T00:00:00+02'),end_time='202705030000',end_reason='B80',end_reference='PROV',end_queue_key='smode-z18s-'||repeat('a',64),end_requested_at='2027-05-03T00:00:00+02'")};
  ${message('PRODAT', 'Z18', 'outbound', "status='prepared'")}`
const smodeRequest: Case = { args: pick => ({ p_request_id: pick('ediel_energy_sharing_s_requests') }), prepare: () => smode }
/** En andra kund i bolag A, för funktioner som tar två olika kunder. */
const SECOND = 'a2222222-2222-4222-8222-222222222222'
const secondCustomer = `insert into public.customers(id,company_id,customer_number,customer_type,name,status) values ('${SECOND}','${COMPANY.A}','ALFA-1002','private','ALFA Andra','active')`
const month = { billingMonth: '2026-12', customerId: null, meteringPointId: null }
const kinds = "insert into gridex_contract_source_intake.kinds(kind,source_schema,source_table,purpose) values ('contract_requested_method','PROV','PROV','PROV') on conflict do nothing"
const archive = `${both('public.company_memberships', "membership_role='owner'")}; update gridex_ediel_ack_replay.metering_archive_decisions d set enabled=true,user_id=m.user_id,membership_id=m.id,accepted_at=m.accepted_at from public.company_memberships m where m.company_id=d.company_id and m.user_id in ('${MEMBER.A}','${MEMBER.B}')`
/** Ett bekräftat byte som inte har börjat, hos båda bolagen. */
const confirmedAhead = both('public.supplier_switch_requests', "status='accepted',confirmed_start_date='2099-01-01'")
const ending = (mode: string, endedBy: string): Case => ({ args: () => ({ p_mode: mode, p_ended_by: endedBy, p_switch_reason: 'Syntetiskt skäl för provet' }), prepare: () => confirmedAhead })
const decision = (type: string, scope: string, table?: string): Case => ({ args: pick => ({ p_decision_type: type, p_scope_type: scope, p_scope_id: table ? pick(table) : null }), prepare: () => confirmedAhead })
const transition = (patch: (pick: Pick) => Row): Case => ({ args: pick => ({ p_request_id: pick('supplier_switch_requests'), p_patch: patch(pick), p_event: { event_type: 'status_changed', message: 'PROV' } }) })
const newSwitch = (pick: Pick) => ({ customer_id: pick('customers'), site_id: pick('customer_sites'), metering_point_id: pick('metering_points'), status: 'draft', request_type: 'switch', incoming_supplier_name: 'PROV' })
const intent = { p_intent_key: '60000000-0000-4000-8000-000000000001' }

/** Saldo och utbetalning för kundens produktion. Varje bokning har ett eget nytt begärans-id. */
const REQUEST = '60000000-0000-4000-8000-000000000025'
const credit = `delete from gridex_production_settings.credit_ledger; delete from gridex_production_settings.production_payouts;
  insert into gridex_production_settings.credit_ledger(company_id,customer_id,kind,amount_ore,reason,created_by)
  select company_id,id,'opening',50000,'PROV ingående',company_id from public.customers where company_id in ('${COMPANY.A}','${COMPANY.B}')`
const proposed = `${credit.replace(' delete from gridex_production_settings.production_payouts;', '')}; ${both('gridex_production_settings.production_payouts', "status='proposed',amount_ore=100,reason='final',due_on=null,account_last_digits=null,approved_by=null,approved_at=null,completed_by=null,completed_at=null,reference=null")}`
const handoffFile = `delete from gridex_invoice_file_archive.handoffs; delete from gridex_invoice_file_archive.legacy_projection_jobs; delete from gridex_invoice_file_archive.file_effect_members; delete from public.invoice_export_file_stops;
  update public.invoice_export_files f set handoff_phase='created',preparation_kind=null,provider='file_export',rows=(select jsonb_agg(jsonb_build_object('invoice_export_item_id',e.id,'invoice_date','2026-12-01','due_date','2026-12-31')) from public.invoice_export_items e where e.company_id=f.company_id);
  update public.invoice_export_file_transfers t set file_id=f.id from public.invoice_export_files f where f.company_id=t.company_id;
  update public.invoice_export_items e set status='pending',export_file_id=f.id from public.invoice_export_files f where f.company_id=e.company_id;
  update public.customer_invoices i set status='draft',paid_at=null,partner_invoice_reference=coalesce(i.partner_invoice_reference,'PROV-'||i.id),invoice_export_item_id=e.id from public.invoice_export_items e where e.company_id=i.company_id`
const handoffDone = `${handoffFile}; update public.invoice_export_items set status='sent',provider_status='exported_to_file'; update public.customer_invoices set status='sent';
  delete from gridex_invoice_groups.single_credit_notes; delete from gridex_invoice_file_archive.period_reconciliations;
  insert into gridex_invoice_file_archive.handoffs(company_id,file_id,confirmed_by,before_state) select f.company_id,f.id,f.created_by,jsonb_build_object('invoices',(select jsonb_agg(jsonb_build_object('id',i.id)) from public.customer_invoices i where i.company_id=f.company_id)) from public.invoice_export_files f;
  insert into public.domain_events(company_id,event_type,aggregate_type,aggregate_id,source,idempotency_key,payload) select h.company_id,'invoice.sent','invoice_export_item',e.id::text,'prov','invoice-sent:'||e.id||':handoff:'||h.id,'{}' from gridex_invoice_file_archive.handoffs h join public.invoice_export_items e on e.company_id=h.company_id;
  insert into public.event_outbox(company_id,domain_event_id,destination_type,destination_key,status,attempts,payload) select d.company_id,d.id,'webhook','prov','queued',0,'{}' from public.domain_events d where d.source='prov'`
const handoffArgs = (pick: Pick) => ({ p_file_id: pick('public.invoice_export_files') })
const exportCompany = (provider: string) => both('public.companies', `invoice_export_target_system='${provider}',billing_provider_environment='test',invoice_export_enabled=true,legal_company_id=null`)
/** Fakturan, posten och körningen i samma bolag hör ihop och väntar på granskning. */
const invoiceItem = `update public.invoice_export_items i set status='pending',environment='test',provider='capway_aptic',export_file_id=null,metadata='{}',export_run_id=(select r.id from public.invoice_export_runs r where r.company_id=i.company_id limit 1),
    billing_underlay_id=(select u.id from public.billing_underlays u where u.company_id=i.company_id limit 1);
  update public.invoice_export_runs set environment='test',provider='capway_aptic'; update public.customer_invoices v set status='draft',metadata='{}',partner_invoice_reference=v.id::text,invoice_export_item_id=(select i.id from public.invoice_export_items i where i.company_id=v.company_id limit 1)`
const capwayStamp = '2027-01-01T10:00:00Z'
const capwayCompany = `${exportCompany('capway_aptic')};
  update public.companies set is_active=true,status='active',outbound_frozen=false,outbound_frozen_channels='{}'`
/** Båda bolagen har ett godkänt men oskickat utkast med ett öppet ärende och ett giltigt lås. */
const capwayRetry = `${FINANCE_CATALOG}; ${capwayCompany}; ${invoiceItem};
  delete from gridex_invoice_groups.sources; delete from gridex_billing_source.price_series_reservation_members;
  delete from public.invoice_export_attempts; delete from gridex_capway_dispatch.entries;
  update public.invoice_export_items i set customer_id=(select c.id from public.customers c where c.company_id=i.company_id limit 1),
    status='needs_review',error_code='capway_codes_review',metadata='{"approval":{"status":"approved"}}',attempt_count=0,last_attempt_at=null,
    provider_delivery_uncertain=false,provider_request_id=null,provider_confirmed_at=null,provider_invoice_guid=null,provider_invoice_number=null,
    provider_invoice_id=null,provider_purchase_confirmed_at=null,response_payload='{}',sent_at=null,updated_at='${capwayStamp}';
  update public.customer_invoices v set customer_id=i.customer_id,metadata=i.metadata,invoice_number=null,issued_at=null,paid_at=null,
    partner_invoice_reference='pending:'||i.id::text,amount_to_pay=null from public.invoice_export_items i where v.company_id=i.company_id;
  update public.customer_operation_tasks t set task_type='capway_codes_review',status='action_required',resolved_at=null,customer_id=v.customer_id,
    metadata=jsonb_build_object('invoiceId',v.id,'invoiceExportItemId',v.invoice_export_item_id) from public.customer_invoices v where v.company_id=t.company_id;
  insert into public.automation_locks(company_id,lock_key,lock_token,expires_at)
    select company_id,'approved-invoice:'||company_id::text||':'||id::text,'${LOCK}',now()+interval '1 hour' from public.invoice_export_items`
const specification = `delete from public.customer_operation_tasks where task_type='production_specification';
  insert into public.customer_operation_tasks(company_id,customer_id,task_type,title,metadata) select distinct on (i.company_id) i.company_id,i.customer_id,'production_specification','Prov',jsonb_build_object('itemId',i.id,'invoiceId',i.id,'documentIds','[]'::jsonb,'billingMonth','2026-12') from public.customer_invoices i where i.customer_id is not null order by i.company_id,i.id`
/** Partnern har krediterat en faktura som produktionen hade höjt. Alla uppgifter i bolaget gäller den fakturan. */
const raisedCredit = `${invoiceItem}; update public.invoice_export_items set provider_status='credited'; update public.customer_invoices set status='credited';
  delete from gridex_production_settings.invoice_offsets o where o.invoice_id<>(select i.id from public.customer_invoices i where i.company_id=o.company_id and i.customer_id is not null order by i.id limit 1);
  update gridex_production_settings.invoice_offsets set mode='deduct',electricity_ore=0,production_ore=-100,fee_ore=0,carry_in_ore=0,carry_out_ore=0,applied_ore=-100,amount_to_pay_ore=100,frozen_by=company_id,frozen_at=now(),reversed_by=null,reversed_at=null,reversal_reason=null;
  delete from public.customer_operation_tasks where task_type='production_credit_review';
  update public.customer_operation_tasks t set task_type='production_credit_review',status='open',customer_id=o.customer_id,metadata=jsonb_build_object('invoiceId',o.invoice_id,'n',t.id) from gridex_production_settings.invoice_offsets o where o.company_id=t.company_id and t.id=(select x.id from public.customer_operation_tasks x where x.company_id=t.company_id order by x.id limit 1)`
/** Ett underlag för ersättning som inte är bokat och ingen faktura som väntar. */
const unbooked = `delete from gridex_production_settings.settled_invoices; delete from gridex_production_settings.credit_ledger; delete from gridex_production_settings.invoice_offsets;
  update public.customer_invoices set status='paid',partner_invoice_reference=id::text; update gridex_production_settings.compensation_statements set period_month='2026-11',supersedes_id=null,invoiceable=true,holds='[]',alert=null,amount_ore=100,result='{"amountSekIncVat":1,"feesSekIncVat":0,"lines":[{"vatStatus":"exempt"}]}'`

// Båda bolagen har ett mejl i sin egen brevlåda före ombudsavtalets start 2026-01-01.
// Den andra körningen ger A:s handläggare plattformsrollen men nekar metering.write i B.
const m08 = (admin: boolean): Case['prepare'] => () => `
  update public.ediel_rule_reviews set rule_id='M08',subject_type='metering_error',metering_point_id=null;
  update public.ediel_mailboxes set environment='test',is_active=true,is_shared_platform_mailbox=false,metadata='{}';
  update public.inbound_email_messages m set environment='test',mailbox_id=b.id,received_at='2025-12-31T12:00:00Z'
    from public.ediel_mailboxes b where b.company_id=m.company_id;
  update public.ediel_messages set inbound_email_message_id=null where inbound_email_message_id is not null;
  ${admin ? `insert into public.admin_users(user_id,role,is_active) values ('${MEMBER.A}','platform_admin',true);
  insert into public.user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
    select '${MEMBER.A}','${COMPANY.B}',id,key,'deny','active',true from public.permissions where key='metering.write';` : ''}`

// Varsitt signerat avtal per bolag. Länk och webb är två skilda bevis.
// Bara ett verkligt id från det egna bolaget ska ge ett nytt lås.
const signedSwitch = (link: boolean): Case => ({
  args: pick => ({
    p_request_id: link ? pick('customer_contract_signature_requests') : null,
    p_application_id: link ? null : pick('website_customer_applications'),
    p_worker_id: 'signed-switch-' + LOCK,
  }),
  prepare: () => `
    update public.companies set legal_company_id=null,status='active',is_active=true,operating_environment='test';
    update public.customer_contract_signature_requests r set customer_id=u.id,customer_contract_id=c.id,
      used_at=now(),revoked_at=null,created_at=now()-interval '1 hour',expires_at=now()+interval '1 hour'
      from public.customers u join public.customer_contracts c using(company_id) where r.company_id=u.company_id;
    update public.customer_contracts c set customer_id=u.id,customer_site_id=s.id,site_id=s.id,
      status='signed',energy_direction='consumption',signed_at=now(),locked_at=now(),document_sha256=repeat('a',64),
      signature_snapshot=jsonb_build_object('company_id',u.company_id,'customer_id',u.id,'contract_id',c.id,
        ${link ? "'schema','gridex_online_contract_signature_v2','signature_request_id',r.id"
          : "'schema','gridex_website_contract_signature_v2','application_id',w.id"})
      from public.customers u join public.customer_sites s using(company_id)
      join public.customer_contract_signature_requests r using(company_id) join public.website_customer_applications w using(company_id)
      where u.company_id=c.company_id;
    update public.customer_contracts set signature_snapshot_sha256=encode(sha256(convert_to(signature_snapshot::text,'UTF8')),'hex');
    update public.customer_operation_jobs j set customer_id=c.customer_id,customer_site_id=c.site_id,
      job_type='start_supplier_switch',idempotency_key='contract-signed:'||c.id,
      payload=jsonb_strip_nulls(jsonb_build_object('trigger','contract_signed','contract_id',c.id,
        'signature_request_id',c.signature_snapshot->>'signature_request_id')),
      status='queued',run_after=now(),attempts=0,max_attempts=3,lock_token=null,locked_at=null,locked_by=null,
      lifecycle_blocked_by_tenant=false,review_reason_code=null,last_error=null,last_error_code=null,
      last_error_message=null,completed_at=null,stale_reason=null
      from public.customer_contracts c where c.company_id=j.company_id;`,
})

const immediateZ03: Case = {
  args: pick => {
    const job = pick('customer_operation_jobs')
    return { p_job_id: job, p_lock_token: LOCK, p_worker_id: 'signed-z03-' + job }
  },
  prepare: () => `
    update public.companies set legal_company_id=null,status='active',is_active=true,operating_environment='test';
    update public.customer_operation_jobs j set customer_id=u.id,customer_site_id=s.id,metering_point_id=p.id,
      created_by=case j.company_id when '${COMPANY.A}'::uuid then '${MEMBER.A}'::uuid else '${MEMBER.B}'::uuid end,
      status='running',attempts=1,max_attempts=3,locked_by='signed-switch-${LOCK}',locked_at=now(),heartbeat_at=now(),
      lock_token='${LOCK}',job_type='start_supplier_switch',idempotency_key='contract-signed:'||c.id,
      payload=jsonb_build_object('trigger','contract_signed','contract_id',c.id),lifecycle_blocked_by_tenant=false,
      review_reason_code=null,last_error=null,last_error_code=null,last_error_message=null,completed_at=null,stale_reason=null
      from public.customers u join public.customer_sites s using(company_id) join public.metering_points p using(company_id)
      join public.customer_contracts c using(company_id) where j.company_id=c.company_id;
    update public.supplier_switch_requests s set customer_id=j.customer_id,site_id=j.customer_site_id,
      customer_site_id=j.customer_site_id,metering_point_id=j.metering_point_id,contract_id=(j.payload->>'contract_id')::uuid,
      customer_contract_id=(j.payload->>'contract_id')::uuid,status='prepared',lifecycle_blocked=false,lifecycle_block_id=null,
      paused_at=null,rejection_reason_code=null,rejection_reason_text=null,submitted_at=null,completed_at=null,
      inbound_z04_message_id=null,outbound_z03_message_id=m.id
      from public.customer_operation_jobs j join public.ediel_messages m using(company_id) where s.company_id=j.company_id;
    update public.ediel_messages m set switch_request_id=s.id,customer_id=s.customer_id,site_id=s.site_id,
      metering_point_id=s.metering_point_id,direction='outbound',status='queued',message_family='PRODAT',message_code='Z03',
      message_sent_at=null,environment='test',rule_profile_version_id=gen_random_uuid(),rule_pack_checksum=repeat('a',64),
      canonical_rule_pack_id=gen_random_uuid(),receiver_ediel_id='54321'
      from public.supplier_switch_requests s where s.company_id=m.company_id;
    -- Graph fixtures create a reserved outbox for each company. Supply two
    -- ordinary, unreserved Z03 rows here. Blocked rows have separate negative tests.
    delete from gridex_ediel_local_wait.policies_v1;
    delete from public.ediel_smtp_throttle_waits;
    update public.ediel_outbox o set ediel_message_id=m.id,environment='test',status='queued',attempts=0,
      send_attempt_count=0,current_send_attempt_id=null,locked_by=null,locked_at=null,blocked_at=null,blocked_reason=null,
      message_family='PRODAT',message_code='Z03',sent_at=null,last_error=null,source_message_id=null,
      rule_profile_version_id=m.rule_profile_version_id,rule_pack_checksum=m.rule_pack_checksum,receiver_ediel_id=m.receiver_ediel_id
      from public.ediel_messages m where o.company_id=m.company_id;`,
}

/** Bolagets handläggare får spara Ediel-profiler och sköta tester, genom en roll i det egna bolaget. */
const profileWriters = `insert into public.permissions(key,name,is_active) values ('ediel.profile.write','ediel.profile.write',true),('ediel_testing.write','ediel_testing.write',true) on conflict do nothing;
  insert into public.roles(id,key,name,is_active) values ('60000000-0000-4000-8000-0000000000a1','prov_ediel','Prov',true);
  insert into public.role_permissions(role_id,permission_id) select '60000000-0000-4000-8000-0000000000a1',id from public.permissions where key in ('ediel.profile.write','ediel_testing.write');
  insert into public.user_roles(user_id,company_id,role_id,status,is_active) select user_id,company_id,'60000000-0000-4000-8000-0000000000a1','active',true from public.company_memberships`
const testSettings = (pick: Pick) => ({ company_id: pick('companies'), updated_by: MEMBER.A, environment: 'test', is_active: false, test_suite: 'AGT', actor_role: 'supplier', message_family: 'PRODAT',
  setup_package: 'PROV', environment_type: 'agt_test', sender_actor_setting_id: pick('ediel_actor_settings'), route_profile_id: pick('ediel_route_profiles'), transport_profile_id: pick('ediel_transport_profiles'),
  test_portal_counterparty_id: pick('ediel_counterparties'), test_brp_counterparty_id: pick('ediel_counterparties') })
const testCommand = (pick: Pick) => ({ company_id: pick('companies'), actor_user_id: MEMBER.A, idempotency_key: 'prov-aktorstest' })
/** En pågående testkörning med en aktiv testkonfiguration i båda bolagen. */
const actorTest = `${both('public.ediel_actor_settings', "environment='test',is_active=true,actor_ediel_id='11001'")}; ${both('public.ediel_route_profiles', "environment='test',is_active=true,is_enabled=true,sender_ediel_id='11001'")};
  update public.ediel_test_runs r set environment='test',environment_type='agt_test',status='running',is_stale=false,completed_at=null,role_code='supplier',actor_role='supplier',test_suite='PRODAT',message_family='PRODAT',
    setup_package='PROV',test_case_code='PROV',rulebook_version='PROV',configuration_snapshot_id=s.id,configuration_hash=s.configuration_hash from public.ediel_configuration_snapshots s where s.company_id=r.company_id;
  update public.ediel_active_test_configurations c set environment='test',environment_type='agt_test',status='active',test_suite='PRODAT',actor_role='supplier',message_family='PRODAT',setup_package='PROV',
    configuration_snapshot_id=s.id,actor_profile_id=a.id,route_profile_id=p.id from public.ediel_configuration_snapshots s,public.ediel_actor_settings a,public.ediel_route_profiles p
    where s.company_id=c.company_id and a.company_id=c.company_id and p.company_id=c.company_id;
  delete from public.ediel_test_run_locks; delete from public.ediel_test_cases where test_case_code='PROV';
  insert into public.ediel_test_cases(suite_key,test_case_code,name,actor_role,message_family,message_code,direction,rule_version) values ('AGT_PROV','PROV','Prov','supplier','PRODAT','Z03','actor_to_portal','PROV')`
/** Mejlärenden om mätvärden. Båda bolagens ärende, begäran, förslag och leverans hör ihop, så att B:s rad hade gått att använda om gränsen brast. */
const meteringMail = `delete from public.metering_values; delete from public.metering_request_case_events;
  update public.metering_points set customer_id=c.id,grid_owner_id=g.id from public.customers c join public.grid_owners g on g.company_id=c.company_id where c.company_id=metering_points.company_id;
  update public.grid_owner_data_requests r set customer_id=p.customer_id,metering_point_id=p.id,grid_owner_id=p.grid_owner_id,request_scope='meter_values',status='sent',response_payload='{}' from public.metering_points p where p.company_id=r.company_id;
  update public.customer_supply_periods s set customer_id=p.customer_id,metering_point_id=p.id,status='active',market_start_at='2026-01-01T00:00:00Z',market_end_at=null,start_date='2026-01-01',end_date=null,actual_end_date=null from public.metering_points p where p.company_id=s.company_id;
  update public.metering_request_cases c set customer_id=r.customer_id,metering_point_id=r.metering_point_id,grid_owner_id=r.grid_owner_id,data_request_id=r.id,environment='test',
    period_start='2026-10-31T23:00:00Z',period_end='2026-11-30T23:00:00Z',resolution='month',status='behover_atgard',step='granska',information_request_id=null from public.grid_owner_data_requests r where r.company_id=c.company_id;
  update public.metering_mail_proposals p set case_id=c.id,status='forslag',rows_hash='PROV',issues='[]',value_rows='[{"start":"2026-10-31T23:00:00Z","end":"2026-11-30T23:00:00Z","kwh":"100"}]' from public.metering_request_cases c where c.company_id=p.company_id`
const meteringCase = (more: Case = {}): Case => ({ prepare: () => meteringMail, ...more, args: (pick, graph) => ({ p_case_id: pick('metering_request_cases'), ...more.args?.(pick, graph) }) })

/** Gallringens klasser och prisets avrundning ur migreringarna. Schemafångsten har varken rader eller schemat private. */
const fromMigration = (file: string, statement: RegExp) => readFileSync(`supabase/migrations/${file}.sql`, 'utf8').match(statement)![0]
const retentionClasses = () => fromMigration('20261001012305_ediel_customer_record_class_retention', /^INSERT INTO gridex_ediel_retention\.record_class_catalog[\s\S]*?;/m).replace(/;$/, ' on conflict do nothing')
const priceSnapshot = () => fromMigration('20260819070622_pr164_review_remediation_v2', /^create or replace function private\.gridex_normalize_fixed_area_snapshot_v1[\s\S]*?^\$\$(?=;$)/m)

/** Ett publicerat och låst webberbjudande i båda bolagen. */
const websiteOffer = (graph: SeedGraph) => (['A', 'B'] as const).map(side => {
  const id = (table: string) => graph.id(table, side)
  return `update public.public_contract_offers set publication_status='published',website_enabled=true,is_public=true,is_archived=false,energy_direction='consumption',customer_type='private',
      binding_months=null,notice_months=null,invoice_fee_sek=null,contract_publication_version_id='${id('contract_publication_versions')}' where id='${id('public_contract_offers')}';
    update public.contract_publication_versions set status='published',locked_at=now(),offer_reference='PROV-${side}',legacy_public_contract_offer_id='${id('public_contract_offers')}',energy_direction='consumption',
      contract_product_version_id='${id('contract_product_versions')}',price_plan_version_id='${id('price_plan_versions')}',price_plan_id='${id('price_plans')}',legal_bundle_version_id='${id('legal_bundle_versions')}'
      where id='${id('contract_publication_versions')}';
    update public.contract_product_versions set status='approved',locked_at=now(),contract_type='fixed',energy_direction='consumption' where id='${id('contract_product_versions')}';
    update public.price_plan_versions set status='published',locked_at=now(),snapshot_json='{"prov":1}' where id='${id('price_plan_versions')}';
    update public.contract_offers set lifecycle_status='published',is_active=true,valid_from=null,valid_to=null,max_customers=null,vat_rate=0.25,contract_product_version_id='${id('contract_product_versions')}' where id='${id('contract_offers')}';
    update public.tenant_contract_assignments set status='active',website_publication_allowed=true,contract_product_version_id='${id('contract_product_versions')}' where id='${id('tenant_contract_assignments')}';
    update public.tenant_contract_channels set assignment_id='${id('tenant_contract_assignments')}',channel='website',status='active',valid_from=null,valid_to=null where id='${id('tenant_contract_channels')}';
    update public.customers set customer_type='private',merged_into_customer_id=null,archived_at=null where id='${id('customers')}';
    update public.metering_points set site_id='${id('customer_sites')}',customer_site_id='${id('customer_sites')}',customer_id='${id('customers')}' where id='${id('metering_points')}'`
}).join(';')

export const CASES: Record<string, Case | Case[]> = {
  ediel_record_initial_meter_exchange_v1: {
    args: pick => ({ p_message_id: pick('ediel_messages'), p_case_id: pick('ediel_inbound_cases'), p_expected_hash: 'a'.repeat(64) }),
    prepare: () => `${message('PRODAT', 'Z10')};
      update public.ediel_inbound_cases c set ediel_message_id=m.id, message_family='PRODAT',message_code='Z10',status='pending_review',reviewed_at=null,reviewed_by=null
       from public.ediel_messages m where c.company_id=m.company_id`,
  },
  gridex_staff_customer_visible_addresses_v2: { args: () => ({ p_offset: 0, p_limit: 101 }) },
  ediel_register_ai_list_trial_v1: { args: pick => ({ p_legal_actor_id: pick('companies') }) },
  gridex_reserve_manual_capway_purchase_v1: {
    args: pick => ({
      p_invoice_export_item_id: pick('invoice_export_items'), p_export_run_id: pick('invoice_export_runs'),
      p_environment: 'test', p_invoice_guid: 'prov-123', p_financing_mode: 'factoring_with_recourse',
      p_expected_updated_at: capwayStamp, p_expected_provider_status: 'sent', p_expected_purchase_status: 'service',
    }),
    prepare: () => `${FINANCE_CATALOG}; ${capwayCompany}; ${invoiceItem};
      update public.invoice_export_items set status='sent',provider_invoice_guid='prov-123',provider_status='sent',
        purchase_status='service',provider_purchase_confirmed_at=null,response_payload='{}',updated_at='${capwayStamp}'`,
  },
  gridex_resume_capway_review_v1: {
    args: pick => ({ p_item_id: pick('invoice_export_items'), p_expected_at: capwayStamp }),
    prepare: () => capwayRetry,
  },
  gridex_save_capway_codes_v1: {
    args: pick => ({
      p_connection_id: pick('billing_provider_connections'), p_environment: 'test', p_expected_at: capwayStamp,
      p_codes: { default_service: 'F', default_preferred_channel: 'Email', default_payment_product_code: 'I',
        default_payment_code: null, default_form_code: null, default_print_code: null },
    }),
    prepare: () => `${capwayCompany};
      update public.billing_provider_connections set provider='capway_aptic',environment='test',settings='{}',updated_at='${capwayStamp}'`,
  },
  // Här är p_run_id ett eget kvittonummer, inte en rad i billing_automation_runs. Bolagen i listan styr åtkomsten.
  gridex_portal_retention_preview_batch_v1: {
    args: pick => ({ p_run_id: '54000000-0000-4000-8000-000000000001', p_company_ids: [pick('companies')] }),
  },
  gridex_close_marked_test_company_v1: { args: pick => ({ p_mark_id: pick('companies') }) },
  gridex_confirm_grid_owner_party_v1: {
    args: pick => ({ p_agreement_id: pick('grid_owners'), p_original_checked:true, p_kind:'party', p_name:'Provnät', p_revision:0 }),
    prepare: () => `insert into public.grid_owner_access_agreements(id,company_id,grid_owner_id,status,signed_at,external_agreement_number)
      select id,company_id,id,'active',now()-interval '1 day','Avtal' from public.grid_owners where company_id is not null`,
  },
  gridex_last_resort_read_v1: {
    args: pick => ({ p_case_id: pick('customer_cases'), p_point_reference: null }),
    prepare: () => `update public.customer_cases c set source_business_process='last_resort_supply',metering_point_id=p.id
      from public.metering_points p where p.company_id=c.company_id`,
  },
  gridex_read_billing_civil_month_authority_v1: {
    args: pick => ({ p_month: '2027-06-01', p_period_ids: [pick('customer_supply_periods')] }),
    // Båda bolagen har en bekräftad period och en skickad begäran. Ersätt bara de interna
    // bevisläsarna inom provets transaktion. Alla bolagsfilter i RPC:n körs som vanligt.
    prepare: () => `${message('PRODAT', 'Z04')};
      update public.customer_supply_periods s set source='ediel_qualified_source',status='active',end_date=null,
        actual_end_date=null,market_end_at=null,source_end_message_id=null,market_start_at='2027-05-01T00:00Z',source_message_id=m.id
        from public.ediel_messages m where s.company_id=m.company_id;
      update gridex_received_sources.normal_switch_confirmations n set period_id=s.id,source_message_id=s.source_message_id,
        market_start_at=s.market_start_at,confirmed_switch=jsonb_build_object('site_id',m.site_id),legal_context='{"legalEdielId":"A1"}'
        from public.customer_supply_periods s join public.ediel_messages m on s.company_id=m.company_id where n.company_id=s.company_id;
      update public.grid_owner_data_requests r set customer_id=s.customer_id,metering_point_id=s.metering_point_id,
        site_id=m.site_id,grid_owner_id=m.grid_owner_id,status='sent',request_scope='meter_values',automation_origin='staff_bulk_metering_v1',
        automation_key='meter-values:'||s.company_id||':'||s.metering_point_id||':2027-06',
        requested_period_start='2027-05-31',requested_period_end='2027-06-30',
        request_payload='{"billing_month":"2027-06","time_zone":"Europe/Stockholm","ediel_environment":"test","requested_period_start":"2027-05-31T22:00:00.000Z","requested_period_end":"2027-06-30T22:00:00.000Z"}'
        from public.customer_supply_periods s join public.ediel_messages m on s.company_id=m.company_id where r.company_id=s.company_id;
      create or replace function gridex_received_sources.supply_period_source_basis_v1(p_company_id uuid,p_period_id uuid,p_start timestamptz,p_end timestamptz)
        returns jsonb language sql as $$ select jsonb_build_object('qualified',true,'initialSourceMessageId',source_message_id,
        'marketStateVersion',market_state_version,'marketStartAt',market_start_at,'dsoEdielId','B1') from public.customer_supply_periods where company_id=$1 and id=$2 $$;
      create or replace function gridex_utilts_binding.e73_sent_request_range_v1(p_company_id uuid,p_request_id uuid,p_environment text)
        returns tstzrange language sql as $$ select tstzrange('2027-05-31T22:00Z','2027-06-30T22:00Z','[)') $$;
      create or replace function gridex_utilts_binding.e73_request_candidate_ids_v1(p_company_id uuid,p_request_id uuid,p_environment text)
        returns uuid[] language sql as $$ select array_agg(id) from public.ediel_messages where company_id=$1 $$;
      create or replace function gridex_ack_authority.wire_v1(p_raw text)
        returns jsonb language sql as $$ select '{"legalSender":"A1","legalReceiver":"B1"}'::jsonb $$`,
  },

  gridex_create_partner_contract_v1: {
    args: pick => ({ p_api_client_id: pick('integration_api_clients'), p_payload: { customer: { customer_type: 'private' } } }),
    prepare: () => both('public.integration_api_clients', "status='active'"),
  },
  gridex_publish_contract_channel: platform({ args: pick => ({ p_offer_id: pick('contract_offers'), p_channel: 'website' }) }),
  gridex_upsert_public_contract_offer: {
    args: pick => ({ p_offer_id: pick('public_contract_offers'), p_offer_code: 'prov', p_payload: { public_name: 'Prov', contract_type: 'variable_monthly', customer_type: 'private' } }),
  },
  gridex_apply_public_contract_backfill_v1: platform({
    args: pick => ({ p_offer_id: pick('contract_offers'), p_publication_version_id: pick('contract_publication_versions'), p_channel: 'website' }),
    prepare: graph => websiteOffer(graph) + ';' + (['A', 'B'] as const).map(side => `
      update public.contract_publications set assignment_id='${graph.id('tenant_contract_assignments', side)}',channel='website' where id='${graph.id('contract_publications', side)}';
      update public.contract_publication_versions set contract_publication_id='${graph.id('contract_publications', side)}' where id='${graph.id('contract_publication_versions', side)}'`).join(';'),
  }),
  gridex_legacy_internal_offer_pricing_snapshot: { args: pick => ({ p_offer_id: pick('contract_offers') }) },
  // Ofullständiga utkast får inte bli säljbara. Det interna saknar produkt och
  // juridikregel. Det publika saknar den exakta prisversionen.
  gridex_sync_internal_offer_to_canonical: {
    args: pick => ({ p_offer_id: pick('contract_offers') }),
    prepare: () => both('public.contract_offers', "contract_product_id=gen_random_uuid(),vat_rate=0.25,customer_type='private',contract_type='variable_monthly'"),
  },
  gridex_sync_public_offer_to_canonical: {
    args: pick => ({ p_offer_id: pick('public_contract_offers') }),
    prepare: () => both('public.public_contract_offers', 'price_plan_version_id=null,vat_rate=0.25'),
  },
  gridex_seed_publication_price_option_template_v2: { args: pick => ({ p_publication_version_id: pick('contract_publication_versions') }) },
  gridex_publication_price_options_json_v1: {
    args: pick => ({ p_publication_version_id: pick('contract_publication_versions') }),
    prepare: graph => (['A','B'] as const).map(side => `update public.contract_price_options set status='active',option_code='provpris',option_reference='provpris',customer_name='Avtalsprov-${side}',
      contract_publication_version_id='${graph.id('contract_publication_versions', side)}' where company_id='${COMPANY[side]}'`).join(';'),
  },
  // Id:t reserveras för ett framtida avtal. Befintliga A- och B-id är kontrollvärden
  // som inte får avslöja om avtalet finns eller vem som äger det.
  gridex_prepare_manual_contract_binding: {
    args: pick => ({
      p_payload: { intended_contract_id: pick('customer_contracts'), contract_type: 'variable_monthly', customer_type: 'both', invoice_fee_sek: 0 },
      p_pricing_snapshot: { price_area: 'SE3', vat_rate: 0.25, monthly_fee_sek: 59 },
    }),
    prepare: () => `${retentionClasses()}; ${priceSnapshot()};
      insert into public.legal_requirement_rules(customer_type,contract_type,channel,required_module_keys)
      values ('both','variable_monthly','all',array['terms']) on conflict do nothing`,
  },
  gridex_publish_tenant_legal_override: {
    actor: 'platform', args: pick => ({ p_override_id: pick('tenant_legal_overrides') }),
    prepare: () => "update public.tenant_legal_overrides set status='draft',locked_at=null",
  },
  ediel_record_capability_release_receipt_v1: {
    prepare: () => "insert into supabase_migrations.schema_migrations(version,name) values ('20270120680565','20270120680565_release_export_evidence')",
    args: () => {
      const components = { bundleHash: 'b'.repeat(64), editionHash: 'e'.repeat(64), migrationHead: '20270120680565' }
      return {
        p_release_sha: 'a'.repeat(40), p_ci_run_id: 'prov-ci', p_deployment_id: 'prov-deploy', p_environment: 'preview',
        p_capability_fingerprint: createHash('sha256').update(JSON.stringify(components)).digest('hex'),
        p_components: { ...components, releaseEvidence: {
          schema: '1'.repeat(64), types: '2'.repeat(64), openapi: '3'.repeat(64), version: '2027-01-01.1',
        } },
      }
    },
  },

  gridex_set_signer_authority_mode_v1: { prepare: () => 'update public.companies set legal_company_id=null', args: () => ({ p_mode: 'company_checks_first' }) },
  gridex_record_company_signer_v1: { args: () => ({ p_token_hash: 'syntetiskt-okant', p_name: 'Prov Person', p_role: 'VD', p_statement: 'Jag har rätt att skriva under för företaget' }) },
  gridex_refuse_company_signer_v1: {
    args: pick => ({ p_power_of_attorney_id: pick('powers_of_attorney') }),
    prepare: () => "update public.powers_of_attorney set source='ops_online_signature',status='pending_verification'",
  },
  gridex_archive_draft_tenant_legal_override_v2: {
    actor: 'platform', args: pick => ({ p_override_id: pick('tenant_legal_overrides') }),
    prepare: () => "update public.tenant_legal_overrides set status='draft'",
  },
  ...gridOwnerAnswerCompanyCases,
  gridex_finalize_supplier_switch_v1: { args: pick => ({ p_request_id: pick('supplier_switch_requests') }) },
  gridex_create_website_customer_contract: {
    args: (pick, graph) => ({ p_contract_payload: { public_contract_offer_id: pick('public_contract_offers'), offer_reference: 'PROV-A', customer_id: pick('customers'), site_id: pick('customer_sites'),
      customer_site_id: pick('customer_sites'), metering_point_id: pick('metering_points'), contract_offer_id: pick('contract_offers'), status: 'draft', contract_number: 'PROV-' + graph.id('customers', 'A').slice(0, 4) } }),
    prepare: graph => `${retentionClasses()}; ${priceSnapshot()}; ${websiteOffer(graph)}`,
  },
  gridex_create_legal_template_version: { args: () => ({ p_module_key: 'prov_modul' }), prepare: () => "insert into public.legal_templates(module_key,name,status) values ('prov_modul','Prov','active')" },
  gridex_create_tenant_legal_override: { actor: 'platform', args: () => ({ p_module_key: 'prov_modul', p_legal_mode: 'addendum' }),
    prepare: () => "insert into public.legal_templates(module_key,name,status) values ('prov_modul','Prov','active')" },
  gridex_review_company_legal_profile_v2: { actor: 'platform', args: () => ({ p_seen_sha256: null }), prepare: retentionClasses },
  gridex_retry_contract_confirmation_v1: { args: pick => ({ p_request_id: pick('customer_contract_signature_requests') }),
    prepare: () => `update public.customer_contract_signature_requests r set customer_contract_id=c.id,customer_id=c.customer_id from public.customer_contracts c where c.company_id=r.company_id;
      update public.customer_contract_confirmation_deliveries d set state='failed',queued_at=null,attempts=8,customer_contract_id=r.customer_contract_id,signature_request_id=r.id
      from public.customer_contract_signature_requests r where r.company_id=d.company_id` },
  ...ARENDEN_CASES,
  // Brev och modellkörningar. Raderna görs lika i båda bolagen, så att B:s brev hade gett ett svar om gränsen brast.
  gridex_manual_mail_original_part_v1: { args: pick => ({ p_message_id: pick('manual_inbound_messages'), p_mime_part: 1 }),
    prepare: () => both('public.manual_inbound_messages', `attachments='[{"mimePart":1,"filename":"prov.pdf"}]'`) },
  gridex_finish_manual_mail_model_run_v1: { args: pick => ({ p_message_id: pick('manual_inbound_messages'), p_attempt_id: pick('manual_mail_model_runs'), p_purpose: 'tolkning', p_result: { status: 'completed' } }),
    prepare: () => `update public.manual_mail_model_runs r set inbound_message_id=m.id,purpose='tolkning',status='startad',finished_at=null from public.manual_inbound_messages m where m.company_id=r.company_id;
      update public.manual_inbound_messages m set resolution_status='matched',extracted_payload=jsonb_build_object('sender_credible',true,'ai_read_only',jsonb_build_object('attempt_id',r.id,'status','processing',
        'context',jsonb_build_object('company_id',m.company_id,'customer_id',m.customer_id,'request_id',m.request_id))) from public.manual_mail_model_runs r where r.inbound_message_id=m.id` },
  // Aktörstest, testinställningar och bolagets startkontroll. Raderna görs lika i båda bolagen, så att B:s rad hade gått att använda om gränsen brast.
  activate_customer_supply_v1: { args: pick => ({ p_supplier_switch_request_id: pick('supplier_switch_requests') }),
    prepare: () => 'update gridex_received_sources.normal_switch_confirmations n set switch_id=s.id,source_message_id=m.id from public.supplier_switch_requests s,public.ediel_messages m where s.company_id=n.company_id and m.company_id=n.company_id' },
  canonical_record_actor_test_evidence: { args: pick => ({ p_command: { ...testCommand(pick), test_run_id: pick('ediel_test_runs'), test_case_code: 'PROV' } }), prepare: () => actorTest },
  canonical_request_actor_test_attestation: { args: pick => ({ p_command: { ...testCommand(pick), test_run_id: pick('ediel_test_runs'), test_case_code: 'PROV', reason: 'Prov', evidence_reference: 'PROV' } }),
    prepare: () => `${actorTest}; delete from public.actor_test_manual_attestations` },
  canonical_approve_actor_test_attestation: { args: pick => ({ p_command: { ...testCommand(pick), attestation_id: pick('actor_test_manual_attestations'), decision_reason: 'Prov' } }),
    prepare: () => `${actorTest}; update public.actor_test_manual_attestations a set status='requested',attempt_id=null,approved_by=null,approved_at=null,test_case_code='PROV',test_run_id=r.id from public.ediel_test_runs r where r.company_id=a.company_id` },
  canonical_replace_agt_test_run: { args: pick => ({ p_reason: 'Ny körning för samma testfall.', p_replaced: [{ id: pick('ediel_test_runs'), status: 'running', configuration_snapshot_id: pick('ediel_configuration_snapshots') }],
    p_run: { company_id: COMPANY.A, updated_by: MEMBER.A, status: 'running', environment: 'test', environment_type: 'agt_test', role_code: 'supplier', test_suite: 'PRODAT', message_family: 'PRODAT', test_case_code: 'PROV',
      customer_id: pick('customers'), site_id: pick('customer_sites'), metering_point_id: pick('metering_points'), grid_owner_id: pick('grid_owners'), certificate_id: pick('ediel_certificates'), route_profile_id: pick('ediel_route_profiles') } }), prepare: () => actorTest },
  // Aktiv testprofil och testväg i båda bolagen, så att bara bolagsgränsen kan stoppa ett främmande id.
  canonical_capture_ediel_test_configuration_snapshot: { args: pick => ({ p_actor_profile_id: pick('ediel_actor_settings'), p_route_profile_id: pick('ediel_route_profiles'), p_reason: 'Prov' }),
    prepare: () => `${profileWriters}; ${both('public.ediel_actor_settings', `environment='test',role='supplier',actor_role='supplier',is_active=true,actor_ediel_id='11001',ediel_id=case when company_id='${COMPANY.A}' then '11001' else '11003' end`)};
      ${both('public.communication_routes', "is_active=true,environment_type='agt_test'")};
      update public.ediel_route_profiles r set environment='test',is_active=true,is_enabled=true,sender_ediel_id='11001',receiver_ediel_id='22002',actor_setting_id=a.id,communication_route_id=c.id
      from public.ediel_actor_settings a,public.communication_routes c where a.company_id=r.company_id and c.company_id=r.company_id` },
  canonical_switch_ediel_test_settings: { args: pick => ({ p_configuration_role: 'supplier', p_settings: testSettings(pick) }), prepare: () => profileWriters },
  canonical_switch_ediel_test_settings_batch: { args: pick => ({ p_items: [{ configuration_role: 'supplier', reason: 'Prov', settings: testSettings(pick) }] }), prepare: () => profileWriters },
  canonical_cancel_and_clear_system_test_run: { args: pick => ({ p_test_run_id: pick('ediel_test_runs') }),
    prepare: () => `${profileWriters}; delete from public.actor_test_manual_attestations; delete from public.actor_test_attempts;
      ${both('public.ediel_test_runs', "environment='test',environment_type='tgt_test',status='running',is_stale=false,completed_at=null")}` },
  canonical_save_ediel_actor_profile: { args: pick => ({ p_command: { company_id: pick('companies'), actor_user_id: MEMBER.A, idempotency_key: 'prov-profil', actor_role: 'supplier', test_profile_id: pick('ediel_actor_settings') } }),
    prepare: () => `${profileWriters}; ${both('public.ediel_actor_settings', "environment='test',role='supplier',actor_role='supplier',is_active=true")};
      delete from public.canonical_ediel_profile_identities; insert into public.canonical_ediel_profile_identities(company_id,environment,actor_role,profile_id) select company_id,'test','supplier',id from public.ediel_actor_settings` },
  canonical_replace_wizard_routes: platform({ args: pick => ({ p_actor_setting_id: pick('ediel_actor_settings'), p_profile_ids: [pick('ediel_route_profiles')], p_route_ids: [pick('communication_routes')], p_scopes: ['supplier_switch'],
    p_rows: [{ family: 'PRODAT', route: { route_name: 'Ny', route_scope: 'supplier_switch', is_active: true, auth_config: {} },
      profile: { message_family: 'PRODAT', is_active: true, is_enabled: true, metadata: {}, mailbox_id: pick('ediel_mailboxes'), certificate_id: pick('ediel_certificates') } }] }),
    prepare: () => `delete from gridex_ediel_readiness.production_attestations; ${both('public.ediel_actor_settings', "environment='production'")}; ${both('public.communication_routes', "is_active=true,target_system='production_ediel',route_scope='supplier_switch',grid_owner_id=null,auth_config='{}'")};
      update public.ediel_route_profiles r set environment='production',production_mode='shadow',metadata='{"source":"platform_go_live_route_wizard"}',actor_setting_id=a.id,communication_route_id=c.id
      from public.ediel_actor_settings a,public.communication_routes c where a.company_id=r.company_id and c.company_id=r.company_id` }),
  canonical_save_ediel_brp_setting: platform({ args: () => ({ p_setting: { environment: 'production', brp_ediel_id: '30003', brp_name: 'Prov', is_default: true } }) }),
  canonical_company_readiness: { args: pick => ({ p_configuration_snapshot_id: pick('ediel_configuration_snapshots'), p_readiness_check_id: pick('ediel_production_readiness_checks'), p_dry_run_id: pick('ediel_go_live_events'), p_target_state: 'live' }),
    prepare: () => `${both('public.ediel_configuration_snapshots', `payload='{"active_rule_packs":[]}'`)};
      update public.ediel_production_readiness_checks c set status='ready',blocking_issues='[]',is_stale=false,configuration_snapshot_id=s.id from public.ediel_configuration_snapshots s where s.company_id=c.company_id;
      update public.ediel_go_live_events e set event_type='production_dry_run',to_status='allowed',is_stale=false,expires_at='2099-01-01',configuration_snapshot_id=s.id from public.ediel_configuration_snapshots s where s.company_id=e.company_id` },
  // Arbetslåset gäller bara A:s jobb. B:s jobb är också taget, men med ett annat lås.
  canonical_complete_company_readiness_job: { args: pick => ({ p_job_id: pick('company_provisioning_jobs'), p_lease_token: LOCK, p_snapshot_id: pick('ediel_configuration_snapshots') }),
    prepare: () => both('public.company_provisioning_jobs', `job_key='ediel_readiness_revalidate',status='processing',lease_token=case when company_id='${COMPANY.A}' then '${LOCK}'::uuid else gen_random_uuid() end`) },
  gridex_add_customer_support_message_v2: {
    args: pick => ({ p_case_id: pick('customer_cases'), p_api_client_id: pick('integration_api_clients'), p_portal_identity_id: null, p_message: 'Prov' }),
    prepare: () => `${both('public.customers', 'merged_into_customer_id=null')}; ${both('public.customer_cases', `status='open',source='tenant_support_customer_portal',metadata='{"support_case":true}'`)}`,
  },
  gridex_replace_failed_portal_access_closure_notice_v1: {
    args: pick => ({ p_failed_communication_log_id: pick('communication_logs'), p_communication_log_id: '70000000-0000-4000-8000-000000000096' }),
    prepare: () => `delete from public.customer_contracts; delete from public.customer_supply_periods; delete from public.website_customer_applications;
      delete from public.customer_onboarding_applications; delete from public.customer_invoices; delete from public.customer_cases;
      delete from public.customer_portal_access_closures; delete from public.customer_portal_access_closure_notices; delete from public.tenant_email_outbox;
      ${both('public.customers', "merged_into_customer_id=null,status='terminated',ended_at='2026-01-01',lifecycle_closed_at=null,moved_out_at=null,email='kund@example.invalid'")};
      ${both('public.customer_portal_accounts', "is_active=true,status='active'")};
      insert into public.communication_logs select n.* from public.communication_logs l
        cross join lateral jsonb_populate_record(l, '{"id":"70000000-0000-4000-8000-000000000096","idempotency_key":"prov-ny-avisering","provider_message_id":null}') n where l.company_id='${COMPANY.A}';
      insert into public.customer_portal_access_closure_notices(company_id,customer_id,grace_anchor_at,communication_log_id,recorded_by)
        select l.company_id,c.id,'2026-01-01',l.id,'${PLATFORM_ADMIN}' from public.communication_logs l join public.customers c on c.company_id=l.company_id where l.id<>'70000000-0000-4000-8000-000000000096';
      insert into public.tenant_email_outbox(company_id,customer_id,email_type,to_email,subject,html_body,status,communication_log_id)
        select l.company_id,c.id,'portal.access_closure_notice','kund@example.invalid','Prov','Prov',case when l.id='70000000-0000-4000-8000-000000000096' then 'queued' else 'failed' end,l.id
        from public.communication_logs l join public.customers c on c.company_id=l.company_id`,
  },
  ...firstZ03CompanyCases,
  ...signedSourceCompanyCases,
  ...firstMailCompanyCases,
  ...mailReplyCompanyCases,
  ...gridOwnerLinkCompanyCases,
  ...answerAlarmCompanyCases,
  // Eget erbjudande, kund och anläggning passerar bolagsprövningen och stannar först vid prisvalet.
  gridex_create_internal_customer_contract_v1: {
    args: pick => ({ p_contract_offer_id: pick('contract_offers'),
      p_selection: { snapshot_schema: 'gridex_contract_pricing_v6_selection', base_price_components_snapshot: [], price_option_reference: 'PROV-SAKNAS', invoice_delivery_method: 'email', price_components_snapshot: [] }, p_contract: {} }),
    prepare: () => both('public.contract_offers', "lifecycle_status='published',is_active=true,archived_at=null,vat_rate=0.25,energy_direction='production'"),
  },
  gridex_claim_signed_switch_job_v1: [signedSwitch(true), signedSwitch(false)],
  gridex_claim_signed_z03_v1: immediateZ03,
  gridex_complete_online_signature_poa_archive_v1: {
    args: (pick, graph) => {
      const customer = pick('customers'), poa = pick('powers_of_attorney')
      const company = customer === graph.value('customers', 'B', 'id') ? COMPANY.B : COMPANY.A
      const hash = 'c'.repeat(64)
      return {
        p_customer_id: customer, p_poa_id: poa, p_request_id: pick('customer_contract_signature_requests'),
        p_path: `companies/${company}/customers/${customer}/powers-of-attorney/${poa}/fullmakt-${hash}.pdf`,
        p_sha256: hash, p_evidence_sha256: 'd'.repeat(64), p_size_bytes: 128,
      }
    },
    // Båda bolagen har en använd signeringslänk, ett signerat original och en privat PDF.
    prepare: () => `set local time zone 'Europe/Stockholm';
      update public.legal_bundle_versions set locked_at=now();
      update public.legal_bundle_version_documents d set module_key='power_of_attorney',legacy_legal_text_version_id=p.legal_text_version_id
        from public.powers_of_attorney p where d.id=p.legal_bundle_version_document_id;
      update public.customer_contract_signature_requests set used_at=now(),revoked_at=null,created_at=now()-interval '1 hour',expires_at=now()+interval '1 day';
      update public.powers_of_attorney p set source='ops_online_signature',status='signed',revoked_at=null,accepted_at=now(),signed_at=now(),
        document_id=null,reference='PROV-'||p.id,valid_from=current_date,valid_to=current_date+30,valid_until=current_date+30,
        expires_at=(current_date+31)::timestamptz,signer_name=u.name,signer_identity_number=u.personal_number,accepted_ip='192.0.2.1',
        signed_scope_snapshot='["supplier_switch","facility_information_lookup"]',
        document_path='companies/'||p.company_id||'/customers/'||p.customer_id||'/powers-of-attorney/'||p.id||'/fullmakt-'||repeat('c',64)||'.pdf'
        from public.customers u where u.company_id=p.company_id and u.id=p.customer_id;
      update public.powers_of_attorney set fullmakt_snapshot=jsonb_build_object('power_of_attorney_id',id,
        'customer',jsonb_build_object('name',signer_name,'identity',signer_identity_number),'scopes',signed_scope_snapshot,
        'request_evidence',jsonb_build_object('ip_address',accepted_ip),'verification_reference',reference,
        'legal_bundle_version_document_id',legal_bundle_version_document_id,'valid_from',valid_from,'valid_to',valid_to),
        metadata=jsonb_build_object('document_archive',jsonb_build_object('path',document_path,
          'storage_bucket','customer-documents','sha256',repeat('c',64),'evidence_sha256',repeat('d',64)));
      update public.customer_contracts c set status='signed',signed_at=now(),signature_snapshot=jsonb_build_object('power_of_attorney_snapshot',p.fullmakt_snapshot)
        from public.powers_of_attorney p where c.company_id=p.company_id and c.id=p.customer_contract_id;
      update public.customer_contracts set signature_snapshot_sha256=encode(sha256(convert_to(signature_snapshot::text,'UTF8')),'hex');
      update public.powers_of_attorney p set evidence_payload=jsonb_build_object('signature_request_id',r.id,
        'signature_snapshot_sha256',c.signature_snapshot_sha256,'ip_address',p.accepted_ip,'verification_reference',p.reference)
        from public.customer_contracts c join public.customer_contract_signature_requests r on r.customer_contract_id=c.id and r.company_id=c.company_id
        where c.company_id=p.company_id and c.id=p.customer_contract_id;
      insert into storage.buckets(id,name,public) values ('customer-documents','customer-documents',false) on conflict do nothing;
      insert into storage.objects(bucket_id,name) select 'customer-documents',document_path from public.powers_of_attorney`,
  },
  // Handläggaren saknar rätt att ändra utkast. En behörig aktör når själva
  // offertuppslaget. Vid byte av bolag prövar testet handläggaren igen.
  gridex_upsert_internal_contract_offer_v3: {
    actor: 'platform',
    args: pick => ({
      p_offer_id: pick('contract_offers'),
      p_payload: { energy_direction: 'production' },
      p_pricing_snapshot: {
        snapshot_schema: 'gridex_contract_pricing_v6_selection', energy_direction: 'production',
        price_options: [{}], commercial_components: [], invoice_delivery_methods: ['email'],
      },
    }),
  },
  // The withdrawal intent is keyed by the customer case ID.
  // Both companies have publishable portal receipts. Only the case ID changes.
  gridex_publish_withdrawal_confirmation_v1: {
    args: (pick, graph) => ({
      p_case_id: pick('customer_cases'),
      p_payload: { toEmail: graph.value('customers', 'A', 'email'), from: 'sender@example.invalid',
        senderEmail: 'sender@example.invalid', subject: 'Prov', html: '<p>Prov</p>', text: 'Prov', branding: {} },
    }),
    prepare: () => `update public.customer_legal_records set kind='withdrawal_request', closed_at=null,
        details='{"channel":"portal","receiptReference":"ANGER-AABB0011"}'::jsonb;
      update public.customer_cases w set case_type='withdrawal', source='customer_portal_withdrawal_v1',
        customer_contract_id=r.contract_id, withdrawal_requested_at=r.created_at,
        metadata=jsonb_build_object('legalRecordId',r.id,'receiptReference',r.details->>'receiptReference')
        from public.customer_legal_records r where w.company_id=r.company_id and w.customer_id=r.customer_id;
      update gridex_case_confirmation.withdrawal_intents q set state='pending',completed_at=null,case_id=w.id
        from public.customer_cases w where q.company_id=w.company_id and q.customer_id=w.customer_id`,
  },
  gridex_queue_company_email_v1: {
    args: pick => {
      const id = pick('communication_logs')
      return {
        p_log: { id, company_id: COMPANY.A, status: 'queued', event_key: 'test_email', template_key: 'test_email',
          idempotency_key: 'prov-utskick', recipient_email: 'recipient@example.invalid', subject: 'Prov' },
        p_outbox: { id: '70000000-0000-4000-8000-000000000057', company_id: COMPANY.A, communication_log_id: id,
          email_type: 'test_email', to_email: 'recipient@example.invalid', from_email: 'sender@example.invalid',
          subject: 'Prov', html_body: 'Prov', status: 'queued' },
        p_expected_status: 'failed',
      }
    },
    prepare: () => `delete from public.tenant_email_outbox;
      update public.communication_logs set customer_id=null, status='failed', event_key='test_email', template_key='test_email',
        idempotency_key='prov-utskick', recipient_email='recipient@example.invalid', metadata='{}',
        provider_message_id=null, sent_at=null, delivered_at=null, bounced_at=null, complained_at=null, failed_at=null`,
  },
  gridex_read_invoice_file_handoffs_v1: { args: pick => ({ p_file_ids: [pick('public.invoice_export_files')] }), prepare: () => handoffDone },
  gridex_confirm_invoice_file_handoff_v1: { args: handoffArgs, prepare: () => handoffFile },
  gridex_reconcile_invoice_export_period_v1: { args: handoffArgs },
  gridex_read_invoice_export_effects_v1: { args: handoffArgs, prepare: () => `${handoffDone}; insert into gridex_invoice_file_archive.legacy_projection_jobs(company_id,file_id) select h.company_id,h.file_id from gridex_invoice_file_archive.handoffs h` },
  gridex_lock_pricing_run: { args: pick => ({ p_pricing_run_id: pick('pricing_runs') }) },
  gridex_undo_invoice_file_handoff_v1: { args: handoffArgs, prepare: () => handoffDone },
  gridex_close_customer_lifecycle_v1: [{ args: () => ({ p_mode: 'terminate' }) }, { args: () => ({ p_mode: 'move_out', p_create_follow_up_task: true }) }],
  gridex_confirmed_switch_ahead_v1: { prepare: () => confirmedAhead },
  ediel_scoped_capability_readiness_v1: {
    args: pick => ({ p_legal_actor_id: pick('companies'), p_actor_role: 'electricity_supplier', p_family: 'PRODAT', p_code: 'Z03',
      p_subtype: 'L', p_assignment_id: null, p_release_sha: 'a'.repeat(64), p_rulepack_hash: 'b'.repeat(64) }),
    prepare: () => "update public.ediel_messages set environment='production',direction='outbound',message_family='PRODAT',message_code='Z03'",
  },
  gridex_end_customer_on_request_v1: [
    { args: () => ({ p_mode: 'terminate', p_ended_by: 'customer' }) },
    { args: () => ({ p_mode: 'archive', p_ended_by: 'switch' }) },
  ],
  // Båda bolagen har ett öppet ärende om samma kund, som inte längre finns. Bara bolag A:s ärende får stängas.
  gridex_reconcile_data_quality_v1: {
    prepare: () => `update public.data_quality_issues set source='gridex_data_quality',status='open',issue_type='missing_customer_contract',
      entity_type='customer',entity_id='${REQUEST}',resolved_at=null`,
  },
  gridex_data_quality_source_exists_v1: [
    ['metering_point', 'metering_points'], ['customer', 'customers'], ['metering_value', 'metering_values'],
    ['ediel_message', 'ediel_messages'], ['grid_owner_data_request', 'grid_owner_data_requests'],
  ].map(([type, table]) => ({ args: pick => ({ p_entity_type: type, p_entity_id: pick(table) }) })),
  // Anläggningen har både förbrukning och produktion, så att kundens avtal avgör riktningen.
  gridex_metering_day_direction_v1: {
    args: () => ({ p_from: '2026-12-01T23:00:00Z', p_to: '2026-12-02T23:00:00Z' }),
    prepare: () => `${estimatePoint}; update public.metering_points set product_direction='mixed';
      update public.customer_supply_periods set customer_contract_id=null,market_start_at=null,market_end_at=null,actual_start_date=null,actual_end_date=null,source='manual';
      update public.customer_contracts k set customer_id=s.customer_id,metering_point_id=s.metering_point_id,status='active',energy_direction='consumption',
        actual_start_date='2026-01-01',ends_at=null from public.customer_supply_periods s where s.company_id=k.company_id and s.contract_id=k.id`,
  },
  // Kunden och avtalet hör ihop hos båda bolagen. En främmande rad ska nekas exakt som en okänd.
  gridex_queue_customer_contract_signature_command_v1: {
    actor: 'platform',
    args: () => ({ p_recipient_email: 'recipient@example.invalid', p_channel: 'internal', p_expires_in_hours: 24, p_command_id: null, p_expected_request_id: null }),
    prepare: () => `update public.customer_contracts k set customer_id=c.id from public.customers c where c.company_id=k.company_id`,
  },
  gridex_end_customer_keep_switch_v1: [ending('archive', 'company'), ending('terminate', 'customer'), ending('move_out', 'company')],
  gridex_register_customer_lifecycle_decision_v1: [decision('withdrawal', 'customer'), decision('withdrawal', 'contract', 'customer_contracts'), decision('cancelled', 'contract', 'customer_contracts'),
    decision('withdrawal', 'site', 'customer_sites'), decision('withdrawal', 'metering_point', 'metering_points')],
  gridex_save_company_invoice_reference_v1: { args: () => ({ p_expected_revision: 0, p_reference: { information_url: 'https://prov.example.invalid/kund', terms_url: 'https://prov.example.invalid/avtal', advice_contact: 'Prov rådgivning' } }), prepare: () => both('public.companies', 'legal_company_id=null') },
  // A:s offert når kontrollen av offertens innehåll. En främmande referens
  // måste ge exakt samma svar som en okänd, innan någon kund får kopplas.
  gridex_onboard_customer_graph: { args: (pick, graph) => {
    const id = graph.id('website_customer_applications', 'A')
    return { p_command: { company_id: COMPANY.A, channel: 'website', idempotency_key: 'website:' + id,
      quote: { application_id: id, quote_reference: pick('website_contract_quotes', 'quote_reference'), quote_hash: 'incorrect' },
      customer: {}, contract: {} } }
  } },
  gridex_commit_customer_application_provisioning: { args: pick => ({ p_customer_application_id: pick('website_customer_applications'), p_customer_site_id: pick('customer_sites'), p_metering_point_id: pick('metering_points'),
    p_power_of_attorney_id: pick('powers_of_attorney'), p_operation_id: '60000000-0000-4000-8000-000000000001', p_state: 'pending_review' }),
    prepare: () => both('public.powers_of_attorney', "status='signed',revoked_at=null,valid_from=null,valid_to=null") },
  gridex_create_supplier_switch_v1: [{ args: pick => ({ p_request: { ...newSwitch(pick), power_of_attorney_id: pick('powers_of_attorney') }, p_event: {} }) },
    { args: pick => ({ p_request: { ...newSwitch(pick), authorization_document_id: pick('customer_authorization_documents'), customer_contract_id: pick('customer_contracts') }, p_event: {} }) },
    { args: pick => ({ p_request: { ...newSwitch(pick), operation_id: pick('customer_operation_jobs', 'operation_id'), lifecycle_block_id: pick('customer_lifecycle_decisions') }, p_event: {} }) }],
  gridex_transition_supplier_switch_v1: [transition(() => ({ status: 'submitted' })),
    { ...transition(pick => ({ status: 'accepted', inbound_z04_message_id: pick('ediel_messages') })), prepare: () => message('PRODAT', 'Z04') },
    transition(pick => ({ power_of_attorney_id: pick('powers_of_attorney') })), transition(pick => ({ authorization_document_id: pick('customer_authorization_documents') })),
    transition(pick => ({ operation_id: pick('customer_operation_jobs', 'operation_id') })),
    ...[['customer_lifecycle_decision', 'customer_lifecycle_decisions'], ['customer_operation_task', 'customer_operation_tasks'], ['customer_case', 'customer_cases']]
      .map(([source, table]) => transition(pick => ({ lifecycle_block_source: source, lifecycle_block_id: pick(table) })))],
  gridex_z03l_reception_v1: { args: pick => ({ p_request_id: pick('outbound_requests') }), prepare: () => `${message('PRODAT', 'Z03', 'outbound', "transaction_reference='PROV-LI',message_sent_at='2026-12-01T00:00:00Z'")};
    ${both('public.outbound_requests', "message_code='Z03',request_type='supplier_switch',source_type='supplier_switch_request',sent_at='2026-12-01T00:00:00Z'")};
    update public.outbound_requests r set source_id=s.id from public.supplier_switch_requests s where s.company_id=r.company_id;
    update public.ediel_messages m set outbound_request_id=r.id from public.outbound_requests r where r.company_id=m.company_id` },
  ediel_book_production_balance_v1: { args: () => ({ p_request_id: REQUEST, p_kind: 'correction', p_amount_ore: 100 }), prepare: () => credit },
  ediel_propose_production_payout_v1: { args: () => ({ p_request_id: REQUEST, p_reason: 'manual', p_amount_ore: 100 }), prepare: () => credit },
  ediel_production_customer_balance_v1: { prepare: () => credit },
  ediel_approve_production_payout_v1: { args: pick => ({ p_payout_id: pick('gridex_production_settings.production_payouts'), p_account_last_digits: '1234' }), prepare: () => proposed },
  ediel_complete_production_payout_v1: { args: pick => ({ p_payout_id: pick('gridex_production_settings.production_payouts'), p_outcome: 'cancelled' }), prepare: () => proposed },
  canonical_approve_first_live_send: platform({ args: pick => ({ p_readiness_check_id: pick('ediel_production_readiness_checks') }) }),
  ediel_pending_production_attestations_v1: { prepare: () => both('gridex_ediel_readiness.production_attestations', "identity='{\"legalEdielId\":\"99001\"}'") },
  claim_ediel_outbox_item: { prepare: () => both('public.ediel_outbox', "status='queued',locked_at=null,locked_by=null,attempts=0,send_attempt_count=0,current_send_attempt_id=null,blocked_reason=null,blocked_at=null") },
  ediel_activate_company_production_v1: platform({ args: pick => ({ p_configuration_snapshot_id: pick('ediel_configuration_snapshots'), p_readiness_check_id: pick('ediel_production_readiness_checks'), p_dry_run_id: pick('ediel_go_live_events') }) }),
  ediel_correct_production_self_billing_v1: statement,
  ediel_issue_production_self_billing_v1: statement,
  ediel_read_production_self_billing_v1: statement,
  ediel_ensure_production_reference_task_v1: { prepare: () => message('PRODAT', 'Z04') },
  ediel_first_production_reference_v1: { prepare: () => message('PRODAT', 'Z04') },
  ediel_match_production_reference_v1: { prepare: () => message('PRODAT', 'Z04') },
  ediel_read_production_reference_decision_v1: { prepare: () => message('PRODAT', 'Z04') },
  ediel_note_waiting_production_v1: { args: () => ({ p_waiting: [{ facility: null, reason: 'prov' }] }), prepare: () => both('public.customer_operation_tasks', `status='open',metadata=jsonb_build_object('lastResortTaskKey','notice:'||(select m.id from public.ediel_messages m where m.company_id=customer_operation_tasks.company_id limit 1))`) + '; delete from gridex_received_sources.supply_object_partitions' },
  ediel_read_bi_network_registry_source_v1: { args: pick => ({ p_artifact_id: pick('gridex_network_registry_sources.artifacts'), p_include_bytes: true }), prepare: () => both('gridex_network_registry_sources.artifacts', `claims='{"purpose":"BI"}'`) },
  ediel_review_bi_network_registry_source_v1: { args: pick => ({ p_artifact_id: pick('gridex_network_registry_sources.artifacts') }) },
  ediel_review_contract_original_source_v1: { args: pick => ({ p_artifact_id: pick('gridex_contract_source_intake.artifacts') }), prepare: () => kinds },
  ediel_record_self_billing_response_v1: { args: pick => ({ p_document_id: pick('gridex_production_settings.self_billing_documents'), p_response: 'accepted', p_received_on: '2026-12-10' }) },
  ediel_record_supply_reception_v1: { prepare: () => message('PRODAT', 'Z04') },
  gridex_ediel_resend_evidence_v1: { args: pick => ({ p_outbox_id: pick('ediel_outbox') }) },
  gridex_ediel_outbox_possibly_delivered_v1: { args: pick => ({ p_outbox_ids: [pick('ediel_outbox')] }), prepare: () => both('public.ediel_outbox', `status='sent',sent_at=now(),current_send_attempt_id='${LOCK}'`) },
  gridex_ediel_accepted_transport_projection_v1: { args: () => ({ p_environment: 'test' }), prepare: () => message('PRODAT', 'Z09', 'outbound') },
  gridex_settle_ediel_requeue_v1: { args: pick => ({ p_outbox_id: pick('ediel_outbox'), p_send_attempt_id: LOCK, p_worker_id: 'prov' }),
    prepare: () => both('public.ediel_outbox', `status='sending',locked_by='prov',locked_at=now(),current_send_attempt_id='${LOCK}'`) },
  // Provets rad är både svaret och det omköade meddelandet.
  gridex_hold_contrl_after_resend_v1: { args: pick => ({ p_ack_message_id: pick('ediel_messages'), p_message_id: pick('ediel_messages'), p_outbound_request_id: null, p_context: {} }),
    prepare: () => `${message('CONTRL', 'CONTRL', 'inbound', "message_sent_at=now()+interval '1 hour'")};
      insert into gridex_ediel_transport.same_file_requeues_v1(company_id,message_id,outbox_id,may_have_left,actor_user_id) select company_id,ediel_message_id,id,true,'${LOCK}' from public.ediel_outbox` },
  gridex_decide_contrl_after_resend_v1: { args: pick => ({ p_ack_message_id: pick('ediel_messages'), p_outcome: 'first_received', p_note: 'Provets besked' }),
    prepare: () => `insert into public.ediel_manual_review_items(company_id,ediel_message_id,issue_type,title,status,payload) select company_id,id,'ediel_contrl_after_resend','Prov','open','{}' from public.ediel_messages` },
  gridex_apply_negative_ack_to_latest_send_v1: {
    args: pick => ({ p_outbound_request_id: pick('outbound_requests'), p_outbound_message_id: pick('ediel_messages'),
      p_status: 'syntax_rejected', p_allowed_statuses: ['sent'], p_response_payload: {} }),
    prepare: () => `${message('PRODAT', 'Z09', 'outbound', 'message_sent_at=now()')};
      update public.outbound_requests set status='sent';
      update public.ediel_messages m set outbound_request_id=r.id from public.outbound_requests r where r.company_id=m.company_id`,
  },
  ediel_z04_without_candidate_v1: {
    args: () => ({ p_point: '735999876543210123', p_li: 'OKAND-LI-97463', p_customer: '197511118888' }),
    // En kund utan uppgifter eller en okopplad inläsning ger alltid granskning. Här prövas bolagsgränsen.
    prepare: () => `${message('PRODAT', 'Z04', 'inbound', 'customer_id=null,site_id=null,metering_point_id=null,switch_request_id=null,outbound_request_id=null')};
      update public.customers set personal_number='196001011111';
      update public.tenant_customer_sync_requests set status='linked'`,
  },
  // Båda bolagen har en godkänd returväg. Utkorgens id används för svaret
  // så att original, svar, källkoppling och ruttprofil kan bytas oberoende.
  ediel_ack_mirrors_prodat_subaddress_v1: {
    args: pick => ({ p_message_id: pick('ediel_outbox'), p_source_id: pick('ediel_messages'), p_profile_id: pick('ediel_route_profiles'),
      p_address: 'PRODAT', p_operation: `ediel_ack:${pick('ediel_messages')}:CONTRL:message`, p_family: 'CONTRL' }),
    prepare: () => `${message('PRODAT', 'Z04')};
      update public.ediel_messages set raw_payload=$wire$UNB+UNOC:3+11111:ZZ:PRODAT+22222:ZZ+261222:0800+FIL1++23-DDQ-PRODAT++++1'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z04+DOK1+9'UNT+3+1'UNZ+1+FIL1'$wire$;
      update public.communication_routes set is_active=true,route_scope='ediel_ack',environment_type='bilateral_test',target_email='motpart@example.invalid',counterparty_ediel_id='11111';
      update public.ediel_route_profiles p set communication_route_id=r.id,environment='test',is_active=true,is_enabled=true,
        sender_ediel_id='22222',receiver_ediel_id='11111',counterparty_ediel_id='11111',application_reference='23-DDQ-PRODAT',mailbox='svar@example.invalid',
        message_family='CONTRL',message_standard='edifact',payload_format='edifact',direction='outbound',valid_from=null,valid_to=null,
        sender_subaddress=null,sender_sub_address=null,receiver_subaddress=null,receiver_sub_address=null,receiver_message_subaddress=null,counterparty_subaddress=null,subaddress_required=false
        from public.communication_routes r where r.company_id=p.company_id;
      insert into public.ediel_messages(id,company_id,direction,environment,message_family,message_code,related_message_id,source_operation_id,
        route_profile_id,communication_route_id,sender_ediel_id,receiver_ediel_id,receiver_sub_address,receiver_email,mailbox)
        select o.id,s.company_id,'outbound','test','CONTRL','CONTRL',s.id,'ediel_ack:'||s.id::text||':CONTRL:message',
          p.id,p.communication_route_id,p.sender_ediel_id,p.receiver_ediel_id,'PRODAT','motpart@example.invalid',p.mailbox
        from public.ediel_messages s join public.ediel_outbox o using(company_id) join public.ediel_route_profiles p using(company_id)`,
  },
  // Skapa ett eget svar per bolag med utkorgsradens id så att provet kan byta svaret och originalet var för sig.
  // De egna id:na når fram till kontrollen av ett föråldrat sändningsförsök.
  gridex_apply_decided_contrl_v1: {
    args: pick => ({ p_ack_message_id: pick('ediel_outbox'), p_source_message_id: pick('ediel_messages') }),
    prepare: () => `${message('PRODAT', 'Z09', 'outbound', 'message_sent_at=now()')};
      update public.ediel_outbox set environment='test',current_send_attempt_id=null;
      insert into public.ediel_messages(id,company_id,direction,environment,message_family,message_code)
        select id,company_id,'inbound','test','CONTRL','CONTRL' from public.ediel_outbox;
      insert into public.ediel_manual_review_items(company_id,ediel_message_id,issue_type,title,status,payload)
        select company_id,id,'ediel_contrl_after_resend','Prov','resolved',
          jsonb_build_object('originalMessageId',ediel_message_id,'outboxId',id,'sendAttemptId','${LOCK}',
            'context','{}'::jsonb,'decision',jsonb_build_object('outcome','rejected')) from public.ediel_outbox`,
  },
  ediel_requeue_bound_outbound_v1: { args: pick => ({ p_outbox_id: pick('ediel_outbox') }) },
  ediel_requeue_outbound_new_interchange_v1: { args: pick => ({ p_outbox_id: pick('ediel_outbox'), p_owner_witness_id: null }) },
  ediel_open_test_system_reply_routes_v1: platform(), ediel_production_activation_options_v1: platform(), ediel_save_compensation_settings_v1: platform(),
  gridex_ediel_platform_recipient_trust_propose_v1: { args: () => ({ p_scope: {}, p_original_register: new TextEncoder().encode('prov'), p_materials: {} }) },
  gridex_ediel_platform_recipient_trust_review_v1: { args: () => ({ p_proposal_id: LOCK }) },
  gridex_ediel_platform_recipient_trust_decide_v1: { args: () => ({ p_proposal_id: LOCK, p_decision: 'approve', p_review_sha256: '0'.repeat(64) }) },
  ediel_release_utilts_route_v1: platform({
    prepare: () => both('public.ediel_route_profiles', `environment='production',message_family='UTILTS',is_enabled=false,
      route_version=2,metadata='{"quarantineReason":"legacy_utilts_route_contains_prodat_application_reference"}'`),
    // A changed version distinguishes the company's own quarantined route from an unknown one without releasing it.
    args: pick => ({ p_route_profile_id: pick('ediel_route_profiles'), p_route_version: 1, p_certificate_id: null, p_certificate_problem: null }),
  }),
  ediel_verified_permission_route_v1: {
    args: pick => ({ p_assignment_id: pick('ediel_service_assignments'), p_permission_id: pick('metering_permissions'), p_expected_version: 1, p_code: 'Z18' }),
    prepare: () => `${assignment};
      update public.ediel_service_assignments a set version=1, scope_basis_version=1, actor_profile_id=p.id
        from public.tenant_ediel_profiles p where p.company_id=a.company_id;
      update gridex_service_administration.scope_versions s set assignment_id=a.id, scope_basis_version=1, scope=gridex_service_administration.scope_v1(a)
        from public.ediel_service_assignments a where a.company_id=s.company_id;
      update public.tenant_ediel_profiles set environment='test', market='electricity', is_enabled=true, valid_from=now(), valid_to=null;
      update public.tenant_actor_roles r set actor_id=a.provider_actor_id, environment='test', role_code='energy_service_company', valid_from=now(), valid_to=null
        from public.ediel_service_assignments a where a.company_id=r.company_id;
      update public.tenant_counterparty_relations set is_enabled=false;
      update public.metering_permissions p set customer_id=a.customer_id from public.ediel_service_assignments a where a.company_id=p.company_id;
      update public.ediel_assignment_permission_links l set assignment_id=a.id, permission_id=p.id
        from public.ediel_service_assignments a join public.metering_permissions p on p.company_id=a.company_id where l.company_id=a.company_id`,
  },
  ediel_verified_grid_owner_routes_v1: platform(),
  ediel_read_registry_preview_v1: { args: () => ({ p_preview_id: LOCK }) },
  ediel_registry_review_source_v1: { args: () => ({ p_preview_id: LOCK }) },
  ediel_registry_file_decision_v1: { args: () => ({ p_preview_id: LOCK }) },
  ediel_approve_registry_preview_v1: { args: () => ({ p_preview_id: LOCK }) },
  ediel_confirm_registry_changes_v1: { args: () => ({ p_preview_id: LOCK, p_recomputed_plan: {}, p_records: [], p_binding: 'a'.repeat(64) }) },
  ediel_commit_registry_changes_v1: { args: () => ({ p_preview_id: LOCK, p_recomputed_plan: {}, p_records: [], p_binding: 'a'.repeat(64) }) },
  ediel_registry_route_sources_v1: { args: () => ({ p_route_ids: [LOCK] }) },
  ediel_registry_recipient_comparison_v1: { args: () => ({ p_route_id: LOCK, p_receiver: '70101', p_family: 'PRODAT', p_snapshot: null, p_expected: null }) },
  ediel_registry_recipient_candidates_v1: { args: () => ({ p_route_id: LOCK, p_receiver: '70101', p_family: 'PRODAT', p_snapshot: null, p_expected: null }) },
  ediel_preview_registry_changes_v1: { args: () => ({ p_preview_id: LOCK, p_recomputed_plan: {}, p_records: [] }) },
  ediel_revoke_ca_root_decision_v1: { args: () => ({ p_decision_id: LOCK, p_environment: 'test', p_version: 'v3' }) },
  ediel_verify_registry_el_actor_v1: {
    args: () => ({ p_actor_id: '80000000-0000-4000-8000-000000000002', p_route_id: null }),
  },
  ediel_verify_registry_grid_owner_v1: {
    args: () => ({ p_actor_id: '80000000-0000-4000-8000-000000000002' }),
  },
  ediel_verify_imported_grid_owners_v1: [false, true].map(apply => ({
    args: () => ({ p_ui_run_id: '80000000-0000-4000-8000-000000000003', p_apply: apply, p_preview_digest: apply ? '1'.repeat(64) : null }),
  })),
  gridex_recalculate_actor_readiness: { args: () => ({ p_platform_market_actor_id: '80000000-0000-4000-8000-000000000002' }) },
  gridex_actor_readiness_backfill: { args: () => ({ p_run_type: 'nightly_backfill' }) },
  gridex_apply_actor_auto_send_readiness: { args: () => ({ p_existing_run_id: null }) },
  gridex_backfill_grid_owner_verification: { args: () => ({ p_source: 'manual' }) },
  gridex_complete_grid_owner_readiness: { args: () => ({ p_source: 'manual' }) },
  gridex_confirm_safe_blank_route_subaddresses: {
    args: () => ({ p_source: 'manual_actor_check', p_actor_id: '80000000-0000-4000-8000-000000000002', p_apply_auto_send: false }),
  },
  ediel_open_verified_grid_owner_route_v1: platform({
    args: pick => ({
      p_candidate: {
        company: COMPANY.A, registry: '80000000-0000-4000-8000-000000000001',
        owner: pick('grid_owners'), setting: pick('ediel_actor_settings'), prepared: pick('ediel_route_profiles'),
        family: 'PRODAT', role: 'supplier', live: false,
      },
      p_certificate_id: pick('ediel_certificates'),
      p_projection: { scope: 'supplier_switch', ack: 'contrl_only', application: '23-DDQ-PRODAT' },
    }),
  }),
  ediel_save_production_terms_v1: platform(), ediel_save_self_billing_settings_v1: platform(), ediel_set_production_offer_v1: platform(), ediel_test_system_reply_routes_v1: platform(),
  gridex_admin_save_network_contact_v1: platform(), gridex_admin_set_agent_publication_v1: platform(), gridex_admin_set_platform_agent_v1: platform(),
  gridex_admin_set_supplier_areas_v1: platform({ args: () => ({ p_codes: [] }) }), gridex_admin_transfer_agent_v1: platform(),
  gridex_admin_set_agent_evidence_v1: platform({ prepare: () => agent, args: () => ({ p_evidence: { notice_reference: 'PROV' } }) }),
  gridex_admin_agent_evidence_v1: { prepare: () => agent },
  gridex_admin_close_agent_mandate_v1: { prepare: () => agent }, gridex_admin_set_agent_mandate_v1: { prepare: () => agent }, gridex_admin_set_agent_start_notice_v1: { prepare: () => agent },
  gridex_admin_set_ediel_transport_agent_agreement_v1: platform({ prepare: () => agent }),
  gridex_admin_set_ediel_transport_agent_status_v1: platform({ prepare: () => agent.replace('is_enabled=false', 'is_enabled=true') }),
  gridex_admin_set_ediel_transport_agent_agreement_v2: platform({ prepare: () => agent }),
  gridex_admin_set_operations_contact_v1: platform(),
  gridex_admin_internal_job_status_v1: platform(), gridex_admin_operations_contacts_v1: platform(),
  gridex_agent_handover_followup_v1: platform({ prepare: () => `${agent.replace('valid_to=null', "valid_to='2026-12-02'")}; ${both('public.ediel_agent_handover_tasks', "environment='test',valid_to='2026-12-02'")}` }),
  gridex_prepare_onboarding_routes_v1: platform(),
  gridex_complete_agent_handover_v2: platform({ args: pick => ({ p_open_case_ids: [pick('customer_cases')] }), prepare: () => `${agent.replace('valid_to=null', "valid_to='2026-12-02'")}; ${both('public.ediel_agent_handover_tasks', "status='open',environment='test',valid_to='2026-12-02',completed_at=null")}; ${both('public.customer_cases', "status='open',source_ediel_message_id=null")}` }),
  gridex_current_agent_handover_v1: { prepare: () => `${agent.replace('valid_to=null', "valid_to='2026-12-02'")}; ${both('public.ediel_agent_handover_tasks', "status='open',environment='test',valid_to='2026-12-02',completed_at=null")}; ${both('public.customer_cases', "status='open',source_ediel_message_id=null")}` },
  gridex_approve_bilateral_prodat_agreement_v1: platform({ prepare: () => both('public.tenant_bilateral_agreements', "capability_code='PRODAT:BILATERAL:normal_start_h'") + '; delete from gridex_bilateral_prodat.start_h_decisions' }),
  gridex_withdraw_bilateral_prodat_agreement_v1: { prepare: () => both('public.tenant_bilateral_agreements', "capability_code='PRODAT:BILATERAL:normal_start_h'") + '; delete from gridex_bilateral_prodat.start_h_decisions' },
  gridex_approve_utilts_area_series_v1: { prepare: () => message('UTILTS', 'S05') + '; delete from gridex_utilts_binding.area_series_approvals' },
  gridex_read_utilts_area_series_v1: { prepare: () => message('UTILTS', 'S05') },
  gridex_apply_exact_z02_core: { args: pick => ({ p_request_id: pick('customer_info_requests'), p_operation_id: null }) },
  gridex_hold_z02_after_refusal_v1: { args: pick => ({ p_request_id: pick('customer_info_requests') }), prepare: () => message('PRODAT', 'Z02') },
  gridex_billing_month_ready_v1: { args: () => ({ p_lock_token: LOCK }), prepare: () => run() },
  gridex_renew_monthly_billing_run_v1: { prepare: () => run() },
  gridex_choose_bilateral_switch_h_v1: { prepare: () => both('public.supplier_switch_requests', "request_type='switch',outbound_z03_message_id=null,inbound_z04_message_id=null,status='draft',lifecycle_blocked=false,paused_at=null") },
  gridex_claim_ops_alarm_mail_v1: { args: pick => ({ p_outbox_id: pick('tenant_email_outbox'), p_expected_status: 'queued' }), prepare: () => both('public.tenant_email_outbox', "email_type='ops.alarm',status='queued',provider_message_id=null,sent_at=null,delivery_uncertain_at=null,lock_token=null,locked_at=null") },
  gridex_retry_unsent_ediel_outbox_v1: { args: pick => ({ p_outbox_id: pick('ediel_outbox'), p_send_attempt_id: '70000000-0000-4000-8000-000000000001' }), prepare: () => both('public.ediel_outbox', "status='sending',sent_at=null,locked_by='PROV',locked_at=now(),current_send_attempt_id='70000000-0000-4000-8000-000000000001'") },
  gridex_commit_e66_e10_rejection_v1: { prepare: () => qualification }, gridex_commit_e66_registration_rejection_v1: { prepare: () => qualification },
  gridex_finish_e66_e10_rejection_v1: { prepare: () => qualification }, gridex_finish_e66_registration_rejection_v1: { prepare: () => qualification }, gridex_review_e66_points_v1: { prepare: () => qualification },
  gridex_commit_e66_unassigned_rejection_v1: { prepare: () => qualification }, gridex_finish_e66_unassigned_rejection_v1: { prepare: () => qualification },
  gridex_commit_e66_series_rejection_v1: { prepare: () => qualification }, gridex_finish_e66_series_rejection_v1: { prepare: () => qualification },
  gridex_read_e66_series_basis_v1: { prepare: () => qualification },
  gridex_hold_e66_basis_review_v1: { args: () => ({ p_cause: 'e66_sender_unclear' }), prepare: () => qualification },
  gridex_seal_e66_completion_v1: { prepare: () => `${e66.replace("phase='persistence'", "phase='readiness'")}; delete from gridex_e66_intake.completions` },
  gridex_release_decided_e66_v1: { prepare: () => decidedE66 },
  gridex_hold_e66_service_decision_v1: { prepare: () => qualification },
  gridex_commit_e66_point_delivery_v1: { args: pick => ({ p_assessment: pick('gridex_received_sources.validation_assessments') }), prepare: () => qualification },
  gridex_read_e66_point_delivery_v1: { prepare: () => qualification },
  // Serieläsaren kräver minst en transaktionsreferens. En tom lista är alltid ett argumentfel.
  gridex_read_outbound_acks_for_series_v1: { args: () => ({ p_ack_family: 'APERAK', p_references: ['PROV'] }) },
  gridex_commit_e66_matched_qualification_v1: { args: () => ({ p_transactions: [{ transactionId: 'PROV' }] }), prepare: () => qualification },
  gridex_record_e66_failure_v1: { args: () => ({ p_reason: 'e66_prov_unsupported' }), prepare: () => qualification },
  gridex_finish_replaced_e66_v1: { prepare: () => qualification.replace("phase='qualification'", "phase='normalization'") },
  gridex_note_e66_request_deviation_v1: { args: () => ({ p_reason: 'unknown_reference' }), prepare: () => qualification },
  gridex_e66_without_contrl_v1: { prepare: () => receivedE66 }, gridex_set_e66_stop_v1: { args: () => ({ p_stopped: true }), prepare: () => `${receivedE66}; delete from gridex_e66_intake.stopped_sources` },
  gridex_hold_e66_outside_steps_v1: { prepare: () => receivedE66 },
  gridex_open_e66_not_stored_case_v1: { prepare: () => receivedE66 },
  gridex_hold_e66_request_correlation_v1: { args: () => ({ p_hold: { reason: 'missing_reference' } }), prepare: () => qualification },
  gridex_finish_e66_technical_rejection_v1: { args: pick => ({ p_ack: pick('ediel_messages') }), prepare: () => qualification },
  gridex_e66_reply_may_queue_v1: { prepare: () => receivedE66 },
  gridex_pending_e66_replies_v1: { prepare: () => pendingReplies },
  gridex_record_e66_reply_transport_v1: { args: pick => ({ p_reply: pick('ediel_messages') }), prepare: () => ownReply },
  gridex_list_stuck_e66_v1: { actor: 'platform', prepare: () => stuck },
  gridex_reject_stuck_e66_v1: { actor: 'platform', args: () => ({ p_transaction: null, p_code: 'E10' }), prepare: () => stuck },
  gridex_e66_waiting_replies_v1: { prepare: () => waitingE66 },
  gridex_decide_stuck_e66_v1: { actor: 'platform', args: () => ({ p_transaction: null, p_decision: 'close' }), prepare: () => stuck },
  gridex_yield_e66_point_delivery_v1: { prepare: () => `${qualification}; update gridex_e66_intake.point_deliveries set source_sha256=${HASH},completed_at=null,completed_by=null` },
  gridex_step_e66_point_delivery_v1: { prepare: () => qualification }, gridex_finish_e66_point_delivery_v1: { prepare: () => qualification },
  // Arbetaren har låst bolagets egen brevlåda. Ett annat bolags brevlåda ska nekas som en okänd.
  ediel_wrong_recipient_mail_due_v1: { args: pick => ({ p_mailbox: pick('ediel_mailboxes'), p_worker: 'PROV', p_claimed_at: '2027-01-02T10:00:00Z' }),
    prepare: () => `update public.ediel_mailboxes set locked_by='PROV',locked_at='2027-01-02T10:00:00Z' where company_id='${COMPANY.A}'` },
  gridex_can_acknowledge_verified_imap_source_v1: { args: pick => ({ p_mail: pick('inbound_email_messages') }) },
  gridex_consume_dispatched_e66_metering_v1: { args: () => ({ p_next: 0, p_limit: 8 }), prepare: () => e66.replace("phase='persistence'", "phase='normalization'") },
  gridex_read_e66_readiness_batch_v1: { args: () => ({ p_limit: 8 }), prepare: () => e66.replace("phase='persistence'", "phase='readiness'") },
  gridex_commit_e66_readiness_batch_v1: { args: () => ({ p_next: 0, p_values: [{ gate: {} }] }), prepare: () => e66.replace("phase='persistence'", "phase='readiness'") },
  gridex_set_metering_billing_gates_v1: { args: pick => ({ p_values: [{ meteringId: pick('metering_values'), normalizedId: pick('normalized_metering_values'), gate: { billing_status: 'blocked', billing_gate_status: 'blocked' } }] }),
    prepare: () => "update public.normalized_metering_values n set source_metering_value_id=m.id,revision_status='current' from public.metering_values m where m.company_id=n.company_id" },
  gridex_normalize_e66_with_customer_outcome_v1: { prepare: () => e66.replace("phase='persistence'", "phase='normalization'") },
  gridex_persist_utilts_consumption_v1: { args: () => ({ p_message_code: 'E31', p_raw_payload: 'PROV' }), prepare: () => message('UTILTS', 'E31', 'inbound', "raw_payload='PROV'") },
  gridex_consume_utilts_metering_v1: { prepare: () => e66 },
  gridex_decide_billing_underlay_correction_v1: { args: () => ({ p_decision: 'invoice_stands' }), prepare: () => "update public.customer_operation_tasks t set task_type='billing_underlay_correction_review',metadata=jsonb_build_object('billingUnderlayId',u.id) from public.billing_underlays u where u.company_id=t.company_id" },
  gridex_ediel_held_supply_deviations_v1: { args: pick => ({ p_object: { objectId: pick('metering_points', 'metering_point_id') } }), prepare: () => message('PRODAT', 'Z05') },
  gridex_ediel_review_held_ending_v1: { prepare: () => both('public.ediel_rule_reviews', "status='action_required'") },
  gridex_ediel_sharing_prior_v1: [{ args: () => ({ dso: 'PROV', exclude_s: null, exclude_v: null }), prepare: () => prior }, { args: pick => ({ dso: 'PROV', exclude_s: pick('ediel_energy_sharing_s_requests'), exclude_v: null }), prepare: () => prior }],
  gridex_ediel_smode_repeat_blockers_v1: [{ args: () => ({ p_counterpart: 'PROV', p_points: ['735999000000000101'], p_exclude: null }), prepare: () => prior }, { args: pick => ({ p_counterpart: 'PROV', p_points: ['735999000000000101'], p_exclude: pick('ediel_energy_sharing_s_requests') }), prepare: () => prior }],
  gridex_ediel_smode_decide_repeat_hold_v1: smodeDecision('release'),
  gridex_ediel_smode_decide_retroactive_v1: smodeDecision('approved'),
  gridex_ediel_smode_outbox_claim_v1: smodeRequest,
  gridex_energy_sharing_z13s_draft_v1: { args: pick => ({ p_assignment_id: pick('ediel_service_assignments') }), prepare: () => sharingAssignment },
  gridex_energy_sharing_z13s_handoff_v1: sharingCase('ediel_energy_sharing_s_requests', 'p_request_id'),
  gridex_energy_sharing_z13s_withdraw_v1: sharingCase('ediel_energy_sharing_s_requests', 'p_request_id'),
  gridex_energy_sharing_z13s_message_source_v1: sharingCase('ediel_messages', 'p_message_id', 'sent'),
  gridex_ediel_smode_z18s_outbox_claim_v1: { args: pick => ({ p_relation_id: pick('ediel_energy_sharing_s_relations'), p_message_id: pick('ediel_messages') }), prepare: () => sharingEndPending },
  gridex_energy_sharing_z18s_draft_v1: { args: pick => ({ p_relation_id: pick('ediel_energy_sharing_s_relations'), p_reason: 'B80' }), prepare: () => sharingEnd },
  gridex_ediel_smode_duplicate_v1: { args: pick => ({ p_row: priorRow(pick) }), prepare: () => prior.replace("status='denied'", "status='sent'").replace("decided_at='2026-12-02T00:00:00Z'", 'decided_at=null') },
  gridex_ediel_smode_repeat_hold_v1: { args: pick => ({ p_row: priorRow(pick) }), prepare: () => prior },
  gridex_require_outbound_reply_basis_v1: { args: pick => ({ m: { id: null, company_id: COMPANY.A, related_message_id: pick('ediel_messages'), direction: 'outbound', message_family: 'APERAK', environment: 'test' } }) },
  gridex_energy_sharing_add_point_v1: { as: 'authenticated', args: () => ({ p_point_type: 'uttag', p_share: 0.5 }), prepare: () => both('public.energy_sharing_cases', "status='anmald'") + '; delete from public.energy_sharing_case_points' },
  gridex_energy_sharing_add_external_v1: { args: () => ({ p_metering_point_id: '735999000000000999', p_share: 0.5 }), prepare: () => both('public.energy_sharing_cases', "status='anmald'") + '; delete from public.energy_sharing_case_points' },
  gridex_energy_sharing_register_v1: { as: 'authenticated', args: () => ({ p_metering_point_id: '735999000000000999' }) },
  gridex_energy_sharing_transition_v1: { as: 'authenticated', args: () => ({ p_to_status: 'granskning' }), prepare: () => both('public.energy_sharing_cases', "status='anmald'") },
  gridex_energy_sharing_pair_overview_v1: { prepare: () => both('public.energy_sharing_cases', "status='bekraftad',confirmed_at='2026-12-01T00:00:00Z'") },
  gridex_record_energy_sharing_pair_v1: { prepare: () => both('public.energy_sharing_cases', "status='bekraftad',confirmed_at='2026-12-01T00:00:00Z'") },
  gridex_sharing_point_test_v1: { args: () => ({ p_evidence: { participant: true, scopeDecision: 'PROV' } }), prepare: () => both('public.energy_sharing_cases', "status='bekraftad',confirmed_at='2026-12-01T00:00:00Z'") },
  gridex_last_resort_area_hold_v1: { prepare: () => message('PRODAT', 'Z04') },
  gridex_link_received_supply_ground_v1: { args: pick => ({ p_artifact_id: pick('gridex_contract_source_intake.artifacts') }) },
  gridex_list_customer_operation_events: { args: pick => ({ p_cursor_id: pick('customer_operation_events'), p_cursor: null, p_search: null, p_status: null, p_event_group: null, p_action_required: null, p_date_from: null, p_date_to: null }) },
  gridex_materialize_company_operational_routes: { args: () => ({ p_platform_actor_route_id: null }) },
  gridex_read_bulk_metering_coverage_v1: { args: pick => ({ p_point_ids: [pick('metering_points')], p_month: '2027-07-01', p_environment: 'test' }) },
  gridex_metering_series_candidates_v1: { args: pick => ({ p_series_id: pick('meter_reading_series'), p_now: '2027-01-15T00:00:00Z' }), prepare: () => both('public.meter_reading_series', "message_code='S03',supersedes_series_id=null") + '; ' + message('UTILTS', 'S03', 'inbound', "message_received_at='2026-12-01T00:00:00Z'") + '; delete from public.ediel_rule_reviews' },
  gridex_production_proposal_v1: { args: pick => ({ p_case: pick('customer_cases'), p_expected: null, p_digest: null, p_writer: null, p_choice: { kind: 'PROV' } }), as: 'authenticated', prepare: () => both('public.metering_points', "product_direction='production',customer_site_id=site_id") },
  gridex_read_e66_request_response_history_v1: { args: pick => ({ p_request_id: pick('grid_owner_data_requests') }), prepare: () => both('public.grid_owner_data_requests', "request_scope='meter_values'") },
  gridex_sync_current_e66_request_v1: { args: pick => {
    const value = pick('metering_values'), source = pick('ediel_messages')
    return { p_request_id: pick('grid_owner_data_requests'), p_source_message_id: source, p_meter_value_ids: [value], p_response_patch: { edielMessageId: source, ingestedMeterValueId: value, ingestedMeterValueIds: [value] } }
  }, prepare: () => e66 },
  gridex_read_protected_identities_v1: { prepare: () => both('public.customer_protected_identities', 'revoked_at=null') },
  gridex_staff_protected_customer_denied_v1: { args: () => ({ p_subject: 'card' }), prepare: () => both('public.customer_protected_identities', 'revoked_at=null') },
  gridex_release_consumption_day_v1: { args: () => ({ p_version: 'v1' }), prepare: () => both('gridex_billing_source.consumption_reviews', "version='v1',released_at=null,reason='annual_limit'") },
  gridex_resolve_ediel_review_v1: { actor: 'platform', args: pick => ({ p_item: pick('ediel_manual_review_items'), p_version: '2026-12-01T00:00:00Z' }), prepare: () => "update public.ediel_manual_review_items i set status='open',updated_at='2026-12-01T00:00:00Z',ediel_message_id=m.id from public.ediel_messages m where m.company_id=i.company_id" },
  gridex_resolve_expired_prodat_task_v1: { args: () => ({ p_version: '2026-12-01T00:00:00Z' }), prepare: () => both('public.customer_operation_tasks', `status='open',updated_at='2026-12-01T00:00:00Z',task_type='ediel_prodat_edition_expired',metadata=jsonb_build_object('edielMessageId',(select m.id from public.ediel_messages m where m.company_id=customer_operation_tasks.company_id limit 1))`) + '; ' + message('PRODAT', 'Z03', 'outbound') },
  gridex_set_metering_archive_access_v1: { args: pick => ({ p_user_id: pick('gridex_ediel_ack_replay.metering_archive_decisions', 'user_id') }), prepare: () => both('public.company_memberships', "membership_role='owner'") + `; update gridex_ediel_ack_replay.metering_archive_decisions set user_id=case company_id when '${COMPANY.A}'::uuid then '${COLLEAGUE.A}'::uuid else '${COLLEAGUE.B}'::uuid end` },
  gridex_list_metering_archive_v1: { prepare: () => archive },
  gridex_read_metering_archive_v1: { prepare: () => archive },
  gridex_metering_archive_members_v1: { prepare: () => both('public.company_memberships', "membership_role='owner'") },
  gridex_set_metering_billing_gate: { args: () => ({ p_gate: { billing_status: 'blocked', billing_gate_status: 'blocked' } }), prepare: () => 'update public.normalized_metering_values n set source_metering_value_id=v.id from public.metering_values v where v.company_id=n.company_id' },
  gridex_switch_follow_up_v1: { args: () => ({ p_kind: 'obstacle' }), prepare: () => `${message('PRODAT', 'Z03', 'outbound', "message_sent_at='2026-12-01T00:00:00Z'")}; update public.supplier_switch_requests s set outbound_z03_message_id=m.id,z03_variant='L',status='submitted',paused_at=null from public.ediel_messages m where m.company_id=s.company_id` },
  gridex_transport_review_v1: { args: pick => ({ p_data: { prior: pick('gridex_transport_reviews.observations'), environment: 'test', rule: 'TR.05', reference: 'PROV-nytt', facts: { prov: true }, warning: null } }) },
  ediel_production_compensation_inputs_v1: { args: () => ({ p_run_id: null, p_lock_token: null }) },
  ediel_production_compensation_periods_v1: { args: () => ({ p_run_id: null, p_lock_token: null }) },
  ediel_save_production_compensation_v1: { args: () => ({ p_run_id: null, p_lock_token: null }) },
  ediel_create_outbound_ack_atomic_v1: { args: () => ({ p_sequence_field: null, p_sequence_value: null }) },
  ediel_read_outbound_ack_replay_v1: { args: () => ({ p_sequence_field: null, p_sequence_value: null }) },
  ediel_create_outbound_ack_scope_atomic_v2: { args: () => ({ p_sequence_field: null, p_sequence_value: null }) },
  gridex_ediel_smode_prepare_z13s_v1: { prepare: () => smode },
  gridex_ediel_smode_release_holds_v1: { prepare: () => smode },
  gridex_merge_customers_v1: [{ args: pick => ({ p_primary_customer_id: pick('customers'), p_source_customer_ids: [SECOND] }), prepare: () => secondCustomer },
    { args: pick => ({ p_primary_customer_id: SECOND, p_source_customer_ids: [pick('customers')] }), prepare: () => secondCustomer }],
  gridex_read_interval_pricing_snapshot_v1: { args: () => ({ p_price_area: 'SE3', p_required_resolution: 'hourly' }) },
  gridex_issue_single_invoice_credit_v1: [{ args: () => ({ p_lines: null }) }, { args: pick => ({ p_lines: [{ line_id: pick('customer_invoice_lines') }] }) }],
  gridex_reconcile_brp_days_v1: { prepare: () => run() },
  gridex_register_e66_av10_terms_v1: { args: () => ({ p_role: 'DDQ', p_product: 'E66-peak' }) },
  gridex_retry_switch_start_v1: { args: () => ({ p_previous: '2026-12-01', p_new: '2027-01-15', p_first: '2027-01-15', p_confirmed_by: null }), prepare: () => `${both('public.supplier_switch_requests', "request_type='switch',prodat_variant='L',z03_variant='L',status='queued',requested_start_date='2026-12-01',outbound_z03_message_id=null,submitted_at=null,completed_at=null,confirmed_start_date=null")};
    ${both('public.customer_contracts', "status='signed',requested_start_mode='earliest_possible',requested_start_date='2026-12-01',calculated_earliest_start_date='2026-12-01'")}; ${message('UTILTS', 'E66')}` },
  gridex_store_missing_forecast_batch_v1: {
    args: pick => ({ p_run_id: pick('forecast_runs'), p_point_ids: [pick('metering_points')],
      p_period_start: '2026-12-01', p_period_end: '2027-01-01' }),
    prepare: () => `delete from public.forecast_run_items;
      update public.forecast_runs set forecast_type='consumption', status='running', period_start='2026-12-01', period_end='2027-01-01';
      update public.metering_points set status='active', estimated_annual_consumption_kwh=null;
      update public.customer_sites set annual_consumption_kwh=null;
      update public.metering_values set period_start='2024-01-01',period_end='2024-01-02'`,
  },
  gridex_forecast_metering_period_totals_v1: { args: () => ({ p_period_start: '2026-12-01T00:00:00Z', p_period_end: '2026-12-31T00:00:00Z' }), prepare: () => both('public.metering_values', "period_start='2026-12-05T00:00:00Z',period_end='2026-12-05T01:00:00Z',value_kwh=3,permission_id=null,source_ediel_message_id=null,source_message_id=null") + '; delete from public.metering_value_sources' },
  gridex_forecast_metering_history_v1: { args: () => ({ p_from: '2026-12-01', p_to: '2026-12-01' }), prepare: () => both('public.metering_values', "period_start='2026-12-05T00:00:00Z',period_end='2026-12-05T01:00:00Z',value_kwh=3,is_current=true,reading_type='consumption',permission_id=null,source_ediel_message_id=null,source_message_id=null") + '; delete from public.metering_value_sources' },
  gridex_publish_market_price_preview_v2: { args: () => ({ p_price_area: 'SE3', p_reference_period: 'latest_complete_day', p_stale_after: '2026-12-02T00:00:00Z', p_source_summary_ids: [] }) },
  gridex_ediel_split_interchange_child_v1: { args: () => ({ p_raw_payload: 'UNH+1', p_unh_message: 'UNH+1' }), prepare: () => both('public.inbound_email_messages', 'split_parent_id=null,ai_processing_decision_id=null') },
  gridex_record_early_start_v1: { args: () => ({ p_source: 'operator', p_version: 900, p_requested_on: '2026-12-01' }), prepare: () => `insert into gridex_contract_notice_receipts.early_start_texts values (900,'PROV'); ${both('public.customer_contracts', 'is_distance_agreement=true')}; ${both('public.customers', "customer_type='private'")}; delete from gridex_contract_notice_receipts.early_start_requests` },
  gridex_read_sent_e73_period_v1: { args: pick => ({ p_request_id: pick('grid_owner_data_requests') }) },
  gridex_z13_prior_purposes_v1: { args: () => ({ p_receiver_ediel_id: '40001' }), prepare: () => `${message('PRODAT', 'Z13', 'outbound', "receiver_ediel_id='40001'")}; ${both('public.ediel_service_assignments', `environment='test',mode='V',field_sets='{PROV}',object_ids='{PROV}',product_ids='{PROV}',beneficiary_company_id=case company_id when '${COMPANY.A}'::uuid then '${COMPANY.B}'::uuid else '${COMPANY.A}'::uuid end`)};
    update public.metering_permissions q set outbound_z13_message_id=m.id from public.ediel_messages m where m.company_id=q.company_id;
    update gridex_service_permission.origins o set message_id=m.id,message_code='Z13',permission_id=q.id,assignment_id=a.id,basis=jsonb_build_object('companyId',m.company_id,'customerId',m.customer_id,'permissionId',q.id,'assignmentId',a.id,'mode','V','environment','test','legalReceiverId','40001')
      from public.ediel_messages m join public.metering_permissions q on q.company_id=m.company_id join public.ediel_service_assignments a on a.company_id=m.company_id where m.company_id=o.company_id` },
  gridex_invoice_has_metering_credit_v1: { prepare: () => `${message('UTILTS', 'E66')}; ${both('public.customer_invoices', "status='credited',currency='SEK',amount_inc_vat=100,invoice_number='PROV-1',partner_invoice_reference='PROV-'||company_id")};
    update public.customer_invoices i set billing_underlay_id=u.id,customer_id=u.customer_id from public.billing_underlays u where u.company_id=i.company_id;
    update gridex_invoice_groups.single_credit_notes n set credit_number='KR-000001',currency='SEK',original_invoice_id=i.id,original_invoice_number=i.invoice_number,mode='full',issued_at='2026-12-01T10:00:00Z',amount_ex_vat=-80,vat_amount=-20,amount_inc_vat=-100 from public.customer_invoices i where i.company_id=n.company_id;
    update gridex_billing_source.correction_decisions d set decision='credited',decided_at='2026-12-01T10:01:00Z',underlay_id=u.id from public.billing_underlays u where u.company_id=d.company_id;
    update gridex_billing_source.correction_journal j set underlay_id=u.id,new_source_message_id=m.id from public.billing_underlays u join public.ediel_messages m on m.company_id=u.company_id where u.company_id=j.company_id;
    insert into public.audit_logs(company_id,actor_type,actor_user_id,entity_type,entity_id,action,request_id,correlation_id,resource_type,resource_id,new_values,metadata) select d.company_id,'user',d.actor_user_id,'billing_underlay',d.underlay_id::text,'billing_underlay_correction.credited','PROV','PROV','billing_underlay',d.underlay_id::text,jsonb_build_object('creditReference',n.credit_number),jsonb_build_object('taskId',d.task_id) from gridex_billing_source.correction_decisions d join gridex_invoice_groups.single_credit_notes n on n.company_id=d.company_id` },
  gridex_register_bilateral_prodat_agreement_v1: { args: () => ({ p_first_day: '2027-02-01', p_last_day: '2027-02-28' }), prepare: () => `update public.platform_actor_identifiers set identifier_type='EdielId',identifier_value=left(id::text,8),is_verified=true,valid_from=null,valid_to=null;
    update public.grid_owners g set environment='test',is_active=true,ediel_id=i.identifier_value,platform_market_actor_id=i.actor_id from (select * from public.platform_actor_identifiers order by id limit 1) i` },
  gridex_release_held_packaging_contrl_v1: { args: () => ({ p_decision_note: 'Syntetiskt beslut', p_parse: { raw_payload: 'PROV' } }) },
  ediel_list_file_part_mails_v1: { prepare: () => `insert into public.inbound_email_messages(company_id,environment,split_parent_id,split_unh_sha256,mailbox_id,dedupe_key) select company_id,environment,id,repeat('a',64),mailbox_id,'del-'||company_id from public.inbound_email_messages` },
  gridex_record_brp_loss_outcome_v1: { args: () => ({ p_outcome: 'restored', p_restored_at: '2026-12-02T10:00:00Z', p_edition_hash: 'b'.repeat(64) }),
    prepare: () => `update gridex_brp_changes.events e set environment=l.environment,metering_point_id=l.metering_point_id from public.ediel_brp_loss_notices l where l.company_id=e.company_id;
      update public.ediel_brp_loss_notices set status='open',notified_at='2026-12-01T10:00:00Z',restore_due_at='2026-12-20T10:00:00Z',restored_at=null,restored_event_id=null,restored_effective_from=null,rule_id='BRP-BORTFALL-FRIST',period_mode='manuell',edition_hash=repeat('b',64),source_sha256=repeat('a',64),source_reference='PROV',obstacle_reason=null,obstacle_at=null,obstacle_reference=null,obstacle_by=null` },
  ediel_register_brp_loss_v2: { args: () => ({ p_reason: null, p_occurred_at: null, p_evidence_reference: null, p_source_sha256: 'a'.repeat(64), p_edition_hash: 'b'.repeat(64), p_rule_id: 'BRP-BORTFALL-FRIST', p_period_mode: 'manuell', p_notified_at: '2026-12-01T10:00:00Z', p_due_at: '2026-12-20T10:00:00Z' }) },
  ediel_archive_contract_original_source_v1: { args: () => ({ p_kind: 'contract_requested_method' }), prepare: () => kinds },
  gridex_store_billing_underlay: { prepare: () => FINANCE_CATALOG, args: pick => ({ p_underlay: { customer_id: pick('customers'), metering_point_id: pick('metering_points'), billing_period_start: '2026-11-30T23:00:00Z', billing_period_end: '2026-12-31T23:00:00Z', underlay_year: 2026, underlay_month: 12, energy_direction: 'consumption', status: 'pending', readiness_status: 'blocked' }, p_items: [] }) },
  gridex_edit_unsigned_customer_contract_v1: { args: () => ({ p_edit_id: LOCK }) },
  gridex_read_billing_month_edges_v1: {
    args: pick => ({ p_month: '2027-06-01', p_period_ids: [pick('customer_supply_periods')] }),
    prepare: () => `update public.billing_underlays u set supply_period_id=s.id,underlay_year=2027,underlay_month=6,
      status='validated',energy_direction='consumption',billing_block_reason=null,
      payload='{"billing_period_start_instant":"2027-05-31T22:00:00Z","billing_period_end_instant":"2027-06-30T22:00:00Z"}'
      from public.customer_supply_periods s where u.company_id=s.company_id`,
  },
  gridex_save_estimate_settings_v1: { prepare: () => 'delete from gridex_billing_source.estimate_settings', args: () => ({ p_expected_revision: 0, p_settings: { privateAnnualKwh: 6000, privateApartmentAnnualKwh: 2000, businessAnnualKwh: 20000, maxConsecutiveMonths: 2, waitDays: 10 } }) },
  gridex_save_annual_consumption_v1: { prepare: () => annualSource, args: pick => ({ p_source: 'grid_owner', p_annual_kwh: 9600, p_source_message_id: pick('ediel_messages') }) },
  gridex_read_estimate_basis_v1: { prepare: () => estimatePoint, args: () => estimateMonth },
  gridex_request_annual_consumption_v1: { prepare: () => estimatePoint, args: () => ({ p_billing_month: '2026-11' }) },
  gridex_save_consumption_estimate_v1: { prepare: () => estimatePoint, args: pick => ({ p_estimate: { customerId: pick('customers'), meteringPointId: pick('metering_points'), supplyPeriodId: pick('customer_supply_periods'), contractId: pick('customer_contracts'),
    periodStart: estimateMonth.p_start, periodEnd: estimateMonth.p_end, method: 'annual_consumption_profile', source: 'template', settingsRevision: 0, basis: { annualKwh: 5000 },
    intervals: [{ period_start: estimateMonth.p_start, period_end: '2026-11-01T00:00:00Z', quantity_kwh: 1 }] } }) },
  gridex_read_correctable_estimates_v1: { prepare: () => estimatedInvoice, args: () => ({ p_before_month: '2027-01', p_after_id: null }) },
  gridex_save_estimate_correction_v1: { prepare: () => estimatedInvoice, args: pick => ({ p_original_underlay_id: pick('billing_underlays'), p_value_ids: [LOCK], p_value_key: 'a'.repeat(64), p_actual_kwh: 1, p_amounts: [] }) },
  gridex_list_consumption_estimates_v1: { prepare: () => both('public.customer_operation_tasks', "task_type='metering_reminder_required',status='open'") },
  gridex_ingest_metering_value_atomic: { args: pick => ({ p_payload: { company_id: COMPANY.A, customer_id: pick('customers'), metering_point_id: pick('metering_points'), site_id: pick('customer_sites'), source_ediel_message_id: pick('ediel_messages'), canonical_dedupe_key: 'prov', period_start: '2026-12-01T00:00:00Z', period_end: '2026-12-01T01:00:00Z', value_kwh: 1, quantity_kwh: 1, resolution: 'PT1H', reading_type: 'consumption', source_system: 'manual' } }) },
  gridex_manual_underlay_run_v1: { args: () => ({ ...intent, p_scope: month }) },
  gridex_check_underlay_history_needs_v1: { args: pick => ({ ...intent, p_scope: { ...month, customerId: pick('customers'), meteringPointId: pick('metering_points') }, p_results: [{ historyNeed: { supplyPeriodId: pick('customer_supply_periods') } }] }) },
  gridex_store_underlay_generation_receipt_v1: { args: pick => { const customer = pick('customers'), point = pick('metering_points'); return { ...intent, p_scope: { ...month, customerId: customer, meteringPointId: point }, p_before: [], p_after: [], p_command_results: [{}], p_commands: [{ underlay: { customer_id: customer, metering_point_id: point, underlay_year: 2026, underlay_month: 12, billing_period_start: '2026-11-30T23:00:00Z', billing_period_end: '2026-12-31T23:00:00Z', energy_direction: 'consumption', status: 'pending', readiness_status: 'blocked' }, items: [] }] } } },
  gridex_m08_report_options_v1: [false, true].map<Case>(admin => ({
    prepare: m08(admin), args: pick => ({ p_company_id: pick('companies') }),
  })),
  gridex_ediel_rule_review_act_v1: [false, true].map<Case>(admin => ({
    prepare: m08(admin), args: pick => ({
      p_action: 'document', p_input: { documentation: { reportMessageId: pick('inbound_email_messages') } },
    }),
  })),
  gridex_ediel_rule_review_record_v1: { args: pick => ({ p_review: { environment: 'test', ruleId: 'KQ7', subjectType: 'prov_rad', subjectKey: 'PROV', meteringPointId: pick('metering_points'), status: 'watch', inputRefs: {}, outcome: {}, ruleEdition: 'PROV-1' } }) },
  gridex_ediel_rule_review_editions_v1: { args: pick => ({ p_subject_type: 'prov_rad', p_subject_key: pick('ediel_rule_reviews', 'subject_key') }) },
  gridex_ediel_rule_review_open_v1: { args: () => ({ p_rule_ids: ['KQ7'], p_subject_types: ['prov_rad'] }) },
  gridex_record_customer_disconnection_review_v1: { args: pick => ({ p_review: { customerId: pick('customers'), contractId: pick('customer_contracts'), meteringPointId: pick('metering_points'), matter: 'disconnection', cause: 'payment', assessedOn: '2026-12-10', actionOn: '2026-12-20', source: 'PROV', applicableLawReviewed: true, decision: 'blocked' } }) },
  ediel_create_bilateral_prodat_original_v1: { args: pick => ({ p_draft: { companyId: COMPANY.A, environment: 'test', direction: 'outbound', messageStandard: 'edifact', messageFamily: 'PRODAT', messageCode: 'Z03', status: 'draft', rawPayload: 'PROV', sourceOperationId: pick('supplier_switch_requests'), intentId: pick('ediel_message_intents') } }) },
  ediel_service_administration_command_v1: { args: pick => ({ p_input: { action: 'approve_assignment', commandId: '60000000-0000-4000-8000-000000000001', assignmentId: pick('ediel_service_assignments'), expectedVersion: 1 } }) },
  ediel_archive_bi_network_registry_source_v1: { args: pick => ({ p_submission: { environment: 'test', networkActorId: pick('gridex_network_registry_sources.artifacts', 'network_actor_id'), validFrom: '2026-12-01', validUntil: null, source: { bytesBase64: 'JVBERi0xLjQK', mimeType: 'application/pdf', reference: 'PROV', version: '1' } } }) },
  gridex_last_resort_set_role_v1: { args: pick => ({ p_role: { id: null, gridOwnerId: pick('grid_owners'), publicationId: null, validFrom: '2027-07-01', validUntil: null, mode: 'disabled', channel: null, sourceReference: 'PROV', gridAreas: ['TST'] } }) },
  gridex_store_verified_imap_intake_v1: { args: pick => ({ p_message: { mailbox_id: pick('ediel_mailboxes'), company_id: COMPANY.A, observed_mailbox_company_id: COMPANY.A, environment: 'test', imap_uid: 7, imap_uid_validity: 1, imap_folder: 'INBOX', imap_account_scope: 'prov', raw_mailbox_bytes_sha256: 'a'.repeat(64), dedupe_key: 'prov-imap' }, p_attachments: [] }), prepare: () => both('public.ediel_mailboxes', "environment='test'") },
  gridex_admin_agent_activation_actor_v1: platform(),
  gridex_admin_supplier_areas_v1: platform(),
  gridex_producer_candidates_v1: { as: 'authenticated' },
  gridex_producer_handlers_v1: { as: 'authenticated' },
  gridex_last_resort_takeover_v1: { args: () => ({ p_grid_area: 'TST', p_day: '2027-07-02' }), prepare: () => message('PRODAT', 'Z04') },
  last_resort_request_role_v1: { args: () => ({ p_grid_area: 'TST', p_day: '2027-07-02' }) },
  // Avdrag för produktion på elfakturan. Provbolagens rader kopplas ihop, så att B:s rad hade gått att använda om gränsen brast.
  ediel_settle_zero_invoice_v1: { args: pick => ({ p_export_item_id: pick('invoice_export_items') }), prepare: () => invoiceItem },
  ediel_save_settled_invoice_delivery_v1: { args: () => ({ p_method: 'paper', p_status: 'task' }), prepare: () => both('gridex_production_settings.settled_invoices', "delivery_status='waiting',delivery_method=null,delivery_reference=null") },
  ediel_plan_production_offsets_v1: { args: () => ({ p_billing_month: '2026-12' }), prepare: () => `${run()}; ${unbooked}` },
  ediel_production_without_invoice_v1: { args: () => ({ p_billing_month: '2026-12', p_approve_sha256: null }), prepare: () => unbooked },
  ediel_production_month_report_v1: { args: () => ({ p_month: '2026-12' }) },
  // Uppgiften om specifikationen finns för fakturan i båda bolagen.
  ediel_production_approved_payouts_v1: { args: () => ({ p_after_id: null, p_limit: 500 }), prepare: () => proposed },
  ediel_production_specifications_v1: { args: pick => ({ p_item_id: pick('customer_invoices'), p_write: false }), prepare: () => specification },
  ediel_mark_production_specification_v1: { args: pick => ({ p_item_id: pick('customer_invoices'), p_method: 'paper', p_email_log_id: null }), prepare: () => specification },
  gridex_read_portal_production_day_v1: statement,
  ediel_stale_production_periods_v1: { args: () => ({ p_run_month: '2026-12' }), prepare: () => run() },
  gridex_read_manual_mail_v1: {
    args: pick => ({ p_message_id: pick('manual_inbound_messages'), p_part: null }),
    prepare: () => [
      both('public.manual_inbound_messages', "body_text='Provbrev '||id::text,attachments='[]'::jsonb"),
      both('public.manual_inbound_attachment_decisions', 'superseded_at=now(),superseded_by=decided_by'),
    ].join('; '),
  },
  gridex_read_invoice_production_offsets_v1: { args: pick => ({ p_invoice_ids: [pick('customer_invoices')] }) },
  ediel_decide_production_credit_v1: { args: () => ({ p_decision: 'own', p_reason: 'Kontrollerat' }), prepare: () => raisedCredit },
  gridex_invoice_credit_totals_v1: { args: pick => ({ p_invoice_ids: [pick('customer_invoices')] }) },
  gridex_approve_consolidated_invoice_draft_v1: { args: () => ({ p_review_hash: 'a'.repeat(64) }), prepare: () => 'delete from gridex_billing_source.price_series_invoice_drafts' },
  gridex_lock_invoice_group_pricing_v1: { args: pick => ({ p_billing_month: '2026-12', p_pricing_run_ids: [pick('pricing_runs')] }),
    // Provraderna i båda bolagen är ett räknat underlag med samlingsfaktura för månaden.
    prepare: () => `set local session_replication_role=replica; update public.customer_contracts set consolidated_invoice=true;
      update public.billing_underlays set underlay_year=2026,underlay_month=12,energy_direction='consumption',settlement_type='invoice';
      update public.pricing_runs set status='success'; set local session_replication_role=origin;` },
  // Uppgiften gäller underlaget i båda bolagen. Egna id når kontrollen av rättelsen, andras stannar på att de saknas.
  gridex_release_corrected_underlay_v1: { args: () => ({ p_action: 'void_draft' }), prepare: () => `update public.customer_operation_tasks t set task_type='billing_underlay_correction_review',status='open',
    customer_id=u.customer_id,metering_point_id=u.metering_point_id,metadata=jsonb_build_object('billingUnderlayId',u.id) from public.billing_underlays u where u.company_id=t.company_id` },
  gridex_void_invoice_draft_v1: { prepare: () => invoiceItem },
  gridex_void_rejected_invoice_v1: { args: pick => ({ p_item_id: pick('invoice_export_items'), p_partner_checked: true }), prepare: () => invoiceItem },
  gridex_void_invoice_fee_group_draft_v1: { args: () => ({ p_review_hash: 'a'.repeat(64) }) },
  gridex_list_consolidated_invoice_reviews_v1: { args: () => ({ p_billing_month: '2026-12', p_after_invoice_id: null }), prepare: () => both('gridex_invoice_groups.drafts', "billing_month='2026-12'") },
  gridex_preview_mixed_invoice_group_selection_v1: { args: () => ({ p_billing_month: '2026-12', p_environment: 'test' }),
    prepare: () => `delete from gridex_invoice_file_archive.mixed_members; ${exportCompany('file_export')}; ${both('gridex_invoice_groups.drafts', "billing_month='2026-12',environment='test',provider='file_export'")}` },
  ediel_settle_registry_grid_owners_v1: { args: () => ({ p_person: null }) },
  ediel_recheck_registry_grid_owners_v1: { args: () => ({ p_person: null }) },
  ediel_settle_registry_grid_areas_v1: { args: () => ({ p_person: null }) },
  // Kundens eget konto, avtal och anläggning. Båda bolagen har rader som går att säga upp.
  gridex_portal_termination_v1: {
    args: pick => ({ p_api_client_id: pick('integration_api_clients'), p_identity_id: pick('customer_portal_accounts'), p_user_ref: pick('customer_portal_accounts'),
      p_account: true, p_contract_reference: pick('customer_contracts', 'customer_contract_reference'), p_facility_reference: pick('customer_sites', 'facility_reference'),
      p_action: 'preview', p_expected_end: null }),
    prepare: graph => (['A', 'B'] as const).map(side => `update public.customer_portal_accounts set customer_id='${graph.value('customers', side)}',is_active=true,status='active',role='owner',external_account_id=id::text where id='${graph.value('customer_portal_accounts', side)}';
      update public.customer_sites set customer_id='${graph.value('customers', side)}' where id='${graph.value('customer_sites', side)}';
      update public.customer_contracts set customer_id='${graph.value('customers', side)}',customer_site_id='${graph.value('customer_sites', side)}',site_id=null where id='${graph.value('customer_contracts', side)}'`).join(';'),
  },
  ediel_plan_grid_owner_address_v1: { args: () => ({ p_grid_owner_id: '60000000-0000-4000-8000-000000000004', p_valid_from: '2099-01-01', p_changes: { phone: '08-100 00' } }) },
  ediel_undo_grid_owner_address_v1: { args: () => ({ p_change_id: '60000000-0000-4000-8000-000000000005' }) },
  ediel_grid_owner_address_view_v1: { args: () => ({ p_grid_owner_id: null }) },
  ediel_grid_owner_address_checked_v1: { args: () => ({ p_change_id: '60000000-0000-4000-8000-000000000005', p_result: 'unavailable' }) },
  ediel_recipient_check_next_v1: { args: () => ({ p_person: null }) },
  ediel_recipient_check_scope_v1: { args: () => ({ p_check: '60000000-0000-4000-8000-000000000003' }) },
  ediel_recipient_check_finish_v1: { args: () => ({ p_check: '60000000-0000-4000-8000-000000000003', p_outcome: 'unclear', p_reason: null }) },
  gridex_prepare_mixed_invoice_month_file_v1: { args: pick => ({ p_billing_month: '2026-12', p_intent_id: '60000000-0000-4000-8000-000000000002', p_selection: [{ kind: 'group', invoiceId: pick('customer_invoices'), reviewHash: 'a'.repeat(64) }] }),
    prepare: () => `delete from gridex_invoice_file_archive.mixed_members; ${exportCompany('file_export')}; ${both('gridex_invoice_groups.drafts', "billing_month='2026-12',environment='test',provider='file_export'")}` },
  gridex_approve_invoice_export_item_v1: { args: pick => ({ p_export_item_id: pick('invoice_export_items'), p_expected_context: { item: {}, invoice: {}, underlay: {}, pricing_run: {} }, p_review_hash: 'a'.repeat(64) }), prepare: () => `${exportCompany('nordfin')}; ${invoiceItem}` },
  gridex_approve_invoice_test_item_v1: { args: pick => ({ p_invoice_export_item_id: pick('invoice_export_items'), p_approval: { status: 'approved', approval_source: 'invoice_test_center', review_hash: 'a'.repeat(64), calculation_snapshot_sha256: 'b'.repeat(64), approved_by: PLATFORM_ADMIN } }),
    prepare: () => `${exportCompany('capway_aptic')}; ${invoiceItem}` },
  gridex_reserve_capway_dispatch_entry_v1: { args: pick => ({ p_item: pick('invoice_export_items'), p_invoice: pick('customer_invoices'), p_run: pick('invoice_export_runs'), p_phase: 'create', p_review_hash: 'a'.repeat(64), p_request_hash: 'b'.repeat(64), p_target_guid: null }),
    prepare: () => `${exportCompany('capway_aptic')}; ${invoiceItem}` },
  // Båda bolagen har ett jobb i samma läge. Bara det egna får tas eller köas om.
  gridex_claim_customer_operation_job_v1: { args: pick => ({ p_worker_id: 'prov', p_job_id: pick('customer_operation_jobs') }),
    prepare: () => both('public.customer_operation_jobs', "status='queued',attempts=0,max_attempts=3,run_after='2026-01-01T00:00:00Z',locked_at=null,lock_token=null,lifecycle_blocked_by_tenant=false") },
  gridex_requeue_company_provisioning_job_v1: { actor: 'platform', args: pick => ({ p_job_id: pick('company_provisioning_jobs') }),
    prepare: () => both('public.company_provisioning_jobs', "status='dead_letter',attempt_count=5,dead_letter_at='2026-12-01T00:00:00Z'") },
  // Handläggaren hör till bolag A:s plattform. Tjänsten får läsa alla plattformar och provas därför inte här.
  gridex_whitelabel_portfolio_overview: { as: 'authenticated', args: pick => ({ p_white_label_platform_id: pick('white_label_platforms') }),
    prepare: () => both('public.white_label_company_periods', "valid_from='2026-01-01T00:00:00Z',valid_to=null") },
  gridex_assign_company_to_whitelabel_checked_v1: { args: pick => ({ p_white_label_platform_id: pick('white_label_platforms'), p_expected_white_label_platform_id: pick('white_label_platforms') }) },
  // Spår F och V. Tjänsten är bunden till bolaget, och raden hos bolag B har samma läge.
  gridex_claim_invoice_provider_events: { args: () => ({ p_statuses: ['received'], p_max_age_days: 3650 }),
    prepare: () => `${FINANCE_CATALOG}; ${both('public.invoice_provider_events', "status='received',received_at=now()")}` },
  gridex_claim_invoice_provider_events_for_operator_v1: { args: () => ({ p_max_age_days: 3650 }),
    prepare: () => `${FINANCE_CATALOG}; ${both('public.invoice_provider_events', "status='needs_review',received_at=now()")}` },
  gridex_mirror_invoice_provider_portal_status: { args: pick => ({ p_export_item_id: pick('invoice_export_items'), p_provider_event_id: 'prov-1',
    p_row: { customer_id: pick('customers'), partner_invoice_reference: 'PROV-FAKTURA', status: 'sent', invoice_reference: 'PROV-FAKTURA' } }),
    prepare: () => `${invoiceItem}; ${both('public.invoice_export_items', `status_payload='{"last_provider_event_id":"prov-1"}'`)}` },
  gridex_create_portfolio_settlement_correction: { args: pick => ({ p_settlement_id: pick('portfolio_monthly_settlements') }),
    prepare: () => `${both('public.portfolio_monthly_settlements', "status='final',is_current=true,delivery_month='2026-11-01',superseded_by_settlement_id=null")};
      insert into public.portfolio_settlement_permission_grants(user_id,permission,company_id,granted_by,reason,valid_from)
        values ('${MEMBER.A}','portfolio_settlement.correct','${COMPANY.A}','${PLATFORM_ADMIN}','Prov','2026-01-01')` },
  gridex_materialize_publication_price_options_v1: { args: pick => ({ p_publication_version_id: pick('contract_publication_versions') }) },
  gridex_update_company_and_rebuild_legal_profile: { args: pick => ({ p_company_id: pick('companies'), p_input: { org_number: '5560360793' }, p_mark_reviewed: false }) },
  gridex_platform_company_counts_v1: { args: () => ({ p_view: 'usage', p_excluded_user_ids: [] }) },
  ediel_read_company_brp_original_v1: { prepare: () => both('gridex_brp_changes.registry_registrations', `brp_ediel_id='11111',direction='both',grid_area_code=null,dso_actor_id=null,dso_ediel_id=null,valid_from='2026-01-01',valid_to=null,source_reference='Prov',source_version='1',source_sha256='4bf5122f344554c53bde2ebb8cd2b7e3d1600ad631c385a5d7cce23c7785459a',basis='document',choice=null,source_original='\\x01',source_mime_type='text/plain'`) },
  gridex_metering_mail_superadmin_v1: platform(),
  gridex_metering_mail_can_handle_v1: platform(),
  gridex_metering_mail_set_sending_v1: platform({ args: () => ({ p_enabled: true }) }),
  gridex_metering_mail_decide_v1: [
    ...['los', 'oppna'].map<Case>(decision => meteringCase({ actor: 'platform', args: () => ({ p_decision: decision, p_note: 'Syntetisk anteckning', p_proposal_id: null }),
      ...(decision === 'oppna' ? { prepare: () => `${meteringMail}; update public.metering_request_cases set status='lost',step='klart',resolved_at=now()` } : {}) })),
    meteringCase({ actor: 'platform', args: pick => ({ p_decision: 'avvisa', p_note: 'Syntetisk anteckning', p_proposal_id: pick('metering_mail_proposals') }) }),
  ],
  gridex_metering_mail_value_sources_v1: { prepare: () => both('public.metering_values', "is_current=true,revision_status='current',status='validated',period_start=now()-interval '2 days',period_end=now()-interval '1 day',value_kwh=100") },
  gridex_metering_mail_coverage_v1: meteringCase(),
  gridex_metering_mail_block_v1: meteringCase(),
  gridex_metering_mail_open_case_v1: { prepare: () => `${meteringMail}; delete from public.metering_mail_proposals; delete from public.metering_request_cases`,
    args: pick => ({ p_data_request_id: pick('grid_owner_data_requests'), p_start: '2026-10-31T23:00:00Z', p_end: '2026-11-30T23:00:00Z', p_resolution: 'month', p_decision: 'mejla' }) },
  gridex_metering_mail_defer_v1: { prepare: () => `${meteringMail}; delete from public.metering_mail_deferrals`, args: pick => ({ p_data_request_id: pick('grid_owner_data_requests'), p_source_key: 'tyst', p_unreadable: false }) },
  gridex_metering_mail_mark_refused_v1: meteringCase({ args: pick => ({ p_data_request_id: pick('grid_owner_data_requests') }) }),
  gridex_metering_mail_auto_approve_v1: { prepare: () => meteringMail, args: pick => ({ p_proposal_id: pick('metering_mail_proposals'), p_rows_hash: 'PROV' }) },
  gridex_metering_mail_annual_v1: { prepare: () => `${meteringMail}; update public.metering_points set estimated_annual_consumption_kwh=9600`, args: pick => ({ p_customer_id: pick('customers'), p_metering_point_id: pick('metering_points') }) },
  gridex_metering_mail_set_billing_gates_v1: {
    prepare: () => `${meteringMail.replace('delete from public.metering_values; ', '')}; update public.normalized_metering_values n set source_metering_value_id=v.id from public.metering_values v where v.company_id=n.company_id;
      insert into gridex_billing_source.mail_source_receipts(proposal_id,company_id,case_id,inbound_message_id,file_sha256,rows_sha256,automatic,final) select p.id,p.company_id,p.case_id,gen_random_uuid(),repeat('a',64),repeat('b',64),true,true from public.metering_mail_proposals p on conflict do nothing;
      insert into gridex_billing_source.mail_value_receipts(metering_value_id,company_id,proposal_id,ordinal,customer_id,metering_point_id,direction,period_start,period_end,kwh) select v.id,v.company_id,p.id,0,gen_random_uuid(),gen_random_uuid(),'consumption',now()-interval '1 day',now(),1 from public.metering_values v join public.metering_mail_proposals p on p.company_id=v.company_id on conflict do nothing`,
    args: pick => ({ p_commands: [{ p_metering_value_id: pick('metering_values'), p_normalized_value_id: pick('normalized_metering_values'), p_gate: { billing_status: 'blocked', billing_gate_status: 'blocked' } }] }),
  },
  gridex_approve_metering_mail_proposal_v1: { actor: 'platform', prepare: () => meteringMail, args: pick => ({ p_proposal_id: pick('metering_mail_proposals'), p_rows_hash: 'PROV' }) },
}
