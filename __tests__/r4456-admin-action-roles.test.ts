// r4456: 16.2
/// <reference types="vite/client" />
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { loadRetentionCatalogs } from './helpers/registeredSupplyBasisFixture'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'
import { callNative } from './helpers/twoTenantNativeSql'
import { CLIENT_A as A, CLIENT_B as B, GRIDEX, GRIDEX_ACTOR, seed, uid } from './helpers/newBusinessGateDatabase'
import * as agent from '@/app/admin/ediel/ombud/actions'
import { onboardSupplierAction, saveAgentSetting } from '@/app/admin/ediel/ny-elhandlare/actions'
import { saveAreasAction } from '@/app/admin/ediel/ny-elhandlare/area-actions'
import { transferAgent } from '@/app/admin/ediel/ny-elhandlare/transfer-action'
import { saveContact } from '@/app/admin/ediel/kontaktprofil/actions'
import { inspectBi } from '@/app/admin/ediel/bi-list/actions'
import { registerReview } from '@/app/admin/ediel/transportkontroller/actions'
import { interruptBrpLossAction } from '@/app/admin/ediel/brp-bortfall/actions'
import { setProducerHandlersAction } from '@/app/admin/ediel/producer-mandates/actions'
import { saveLastResortRoleAction } from '@/app/admin/ediel/last-resort/actions'
import { registerEarlyStartAction } from '@/app/admin/customers/[id]/contracts/[contractId]/signature/actions'
import * as reviews from '@/app/admin/ediel/rule-reviews/actions'

type Args = Record<string, unknown>
const session = vi.hoisted(() => ({
  user: '', company: '', commands: [] as { name: string, args: Args }[], writes: [] as string[],
}))
let db: PGlite
const local = pgliteServiceClient(() => db, { fault({ kind, target }) {
  if (kind !== 'select' && kind !== 'rpc') session.writes.push(target)
} })
const admin = uid(11), viewer = uid(12), paused = uid(13), other = uid(14)
const platform = uid(15), superAdmin = uid(16), customer = uid(31), contract = uid(32)

vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: session.company }) }) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect(path: string) { throw new Error(decodeURIComponent(path)) } }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: session.user ? { id: session.user } : null } }) },
    rpc: (name: string, args: Args) => callNative(db, { role: 'authenticated', userId: session.user }, name, args),
  }),
}))

// Den lokala PostgREST-hjälparen saknar inbäddade bolag på medlemskap.
function memberships() {
  const conditions = new Map<string, string>()
  return {
    select() { return this },
    eq(field: string, value: string) { conditions.set(field, value); return this },
    async then(resolve: (result: unknown) => void) {
      const { rows } = await db.query(`select m.company_id,m.membership_role,m.status,to_jsonb(c) companies
        from company_memberships m join companies c on c.id=m.company_id
        where m.user_id=$1 and m.status=$2`, [conditions.get('user_id'), conditions.get('status')])
      resolve({ data: rows, error: null })
    },
  }
}

// Ordinarie behörighetskontroller, även canonical_authenticated_tenant_context.
// Stanna vid verksamhetens kommando och kontrollera dess bolag och aktör.
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => table === 'company_memberships' ? memberships() : local.from(table),
  async rpc(name: string, args: Args) {
    if (name === 'gridex_get_user_roles' || name === 'gridex_protected_customer_access_v1') return local.rpc(name, args)
    if (name === 'gridex_last_resort_read_v1') {
      return { data: { company: { id: args.p_company_id, environment: 'test' } }, error: null }
    }
    session.commands.push({ name, args })
    return { data: null, error: { message: 'provslut' } }
  },
} }))
vi.mock('@/lib/ediel/db', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ediel/db')>(),
  getEdielMessageById: async (id: string) => id === uid(59) ? { id, company_id: A, message_standard: 'edifact' } : null,
  async updateEdielMessageStatus(args: Args) {
    session.commands.push({ name: 'updateEdielMessageStatus', args })
    throw new Error('provslut')
  },
}))
vi.mock('@/lib/customer-legal/earlyStartRequest', () => ({
  async recordEarlyStartRequest(args: Args) {
    session.commands.push({ name: 'recordEarlyStartRequest', args })
    return false
  },
}))

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await prepareServiceRole(db)
  await loadRetentionCatalogs(db)
  await db.exec(`insert into gridex_correction_process.epochs(table_name)
    select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid
    where t.tgname = 'e035_process_after_write' on conflict do nothing`)
  const grants = ['communication.write','communication.read','customers.read','contracts.write',
    'metering.read','metering.write','switching.read','switching.write']
  await seed(db, `
    insert into companies(id,name,status) values
      ('${A}','Uppdrag A','active'),('${B}','Uppdrag B','paused'),('${GRIDEX}','Gridex elhandel','active');
    insert into roles(key,name) values ('company_admin','Bolag'),('viewer','Läsare'),
      ('super_admin','Superadmin'),('platform_admin','Plattform');
    insert into permissions(key,name) select k,k from unnest(array['${grants.join("','")}']) k on conflict do nothing;
    insert into role_permissions(role_id,permission_id) select r.id,p.id from roles r cross join permissions p
      where (r.key='viewer' and p.key='customers.read') or (r.key='company_admin' and p.key in ('${grants.join("','")}'));
    ${[admin, viewer, paused, other, platform, superAdmin].map(user => `
      insert into auth.users(id,email_confirmed_at) values ('${user}',now());
      insert into user_profiles(id,user_status) values ('${user}','active');`).join('')}
    ${[[admin,A], [viewer,A], [paused,B], [other,GRIDEX]].map(([user,company]) => `
      insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
        values ('${company}','${user}','${user === viewer ? 'viewer' : 'admin'}','active',true,now());
      insert into user_roles(user_id,company_id,role_id)
        select '${user}','${company}',id from roles where key='${user === viewer ? 'viewer' : 'company_admin'}';`).join('')}
    insert into admin_users(user_id,role) values ('${platform}','platform_admin'),('${superAdmin}','super_admin');
    insert into user_roles(user_id,role_id) select u.user_id,r.id from admin_users u join roles r on r.key=u.role;
    insert into tenant_counterparty_relations(id,company_id,environment,counterparty_actor_id,relation_type,is_enabled,valid_from)
      values ('${uid(51)}','${A}','test','${GRIDEX_ACTOR}','ediel_transport_agent',false,'2026-01-01');
    insert into ediel_agent_handover_tasks(company_id,relation_id,environment,valid_to,open_case_ids)
      values ('${A}','${uid(51)}','test','2026-02-01',array['${uid(54)}'::uuid]);
    insert into ediel_producer_mandates(id,company_id,environment,producer_customer_id,metering_point_id,operations,
      scope_description,document_reference,valid_from,recorded_by)
      values ('${uid(55)}','${A}','test','${customer}','${uid(61)}',array['start'],'PROV','PROV','2026-01-01','${admin}');
    insert into customers(id,company_id) values ('${customer}','${A}');
    insert into customer_contracts(id,company_id,customer_id) values ('${contract}','${A}','${customer}');
  `)
}, 180000)
afterAll(async () => { await db?.close() })

function form(values: Record<string, string | File>) {
  const data = new FormData()
  for (const [name, value] of Object.entries(values)) data.set(name, value)
  return data
}

type Case = {
  command: string
  scope: 'platform' | 'shared' | 'company' | 'selected'
  run: (company: string) => Promise<unknown>
}
const relation = { relation_id: uid(51), processing_reference: 'PROV', mandate_functions: 'PROV' }
const supplier = { valid_from: '2026-01-19', roles: 'electricity_supplier', actor_id: uid(52), path: 'new', intent: 'prepare' }
function setup(command: string, action: (data: FormData) => Promise<unknown>, values: Record<string,string>): Case {
  return { command, scope: 'platform', run: company => action(form({ environment: 'test', company_id: company, ...values })) }
}
const cases: Case[] = [
  setup('gridex_admin_set_agent_mandate_v1', agent.saveAgentMandateAction, relation),
  setup('gridex_admin_set_agent_start_notice_v1', agent.saveStartNoticeAction, { ...relation, notice_on: '2026-01-05' }),
  setup('gridex_admin_set_agent_evidence_v1', agent.saveEvidenceAction, { ...relation, scope: 'company', notice_reference: 'PROV' }),
  setup('gridex_admin_close_agent_mandate_v1', agent.closeAgentMandateAction, {
    ...relation, agent_notice_on: '2026-02-02', last_day: '2026-02-15', agent_handover: 'Klar',
  }),
  setup('gridex_complete_agent_handover_v2', agent.completeHandoverAction, { ...relation, case_id: uid(54) }),
  setup('gridex_admin_set_agent_publication_v1', agent.savePublicationAction, { published_on: '2026-01-05' }),
  setup('gridex_admin_prepare_supplier_v2', onboardSupplierAction, supplier),
  setup('gridex_admin_set_supplier_areas_v1', saveAreasAction, { codes: 'ABC' }),
  setup('gridex_admin_transfer_agent_v1', data => transferAgent(null, data), { notice_on: '2026-01-05', change_on: '2026-02-15' }),
  { command: 'gridex_admin_save_ediel_contact_v2', scope: 'platform',
    run: company => saveContact(form({ company, environment: 'test', recipient: 'Kund' })) },
  { command: 'gridex_admin_save_network_contact_v1', scope: 'shared',
    run: company => saveContact(form({ company, environment: 'test', recipient: 'Nätföretag', actor: GRIDEX_ACTOR })) },
  { command: 'gridex_admin_set_platform_agent_v1', scope: 'shared',
    run: () => saveAgentSetting(form({ environment: 'test', ediel_id: '54321' })) },
  { command: 'gridex_set_producer_handlers_v1', scope: 'selected',
    run: company => setProducerHandlersAction(form({ company_id: company, mandate_id: uid(55), handlers: admin })) },
  { command: 'gridex_last_resort_set_role_v1', scope: 'selected',
    run: company => saveLastResortRoleAction(form({ company_id: company, mode: 'disabled', valid_from: '2027-07-01',
      grid_areas: 'ABC', grid_owner_id: uid(56), source_reference: 'PROV' })) },
  { command: 'ediel_interrupt_brp_loss_v1', scope: 'company',
    run: companyId => interruptBrpLossAction(form({ companyId, lossId: uid(57), reason: 'bankruptcy',
      occurredAt: '2026-02-03T14:00', evidenceReference: 'PROV' })) },
  { command: 'gridex_transport_review_v1', scope: 'company',
    run: company => registerReview(company, null, form({ rule: 'TR.05', spfPassed: 'on', reference: 'PROV', environment: 'test' })) },
  { command: 'gridex_bi_reconciliation_role_v2', scope: 'company',
    run: company => inspectBi(company, null, form({ environment: 'test', role: 'DGI', day: '2026-03-29',
      file: new File(['BI;12345;Nät;56789;Part;202603021100;20260330;;;Ver20140401;;\r\n',
        ['AAA','local-2','89','BBB',...Array(18).fill('')].join(';')], 'prov.csv') })) },
  { command: 'recordEarlyStartRequest', scope: 'company',
    run: () => registerEarlyStartAction(form({ customer_id: customer, customer_contract_id: contract,
      version: '1', requested_on: '2026-01-02', reference: 'PROV' })) },
]

// Egna grenar från omgång 31. Kör samma fem fall även här så snart åtgärderna ingår i samlingen.
const wrappers = import.meta.glob<{ cancelWithFeedback: (state: string, data: FormData) => Promise<string> }>(
  '/app/admin/ediel/messages/*/cancelWithFeedback.ts', { eager: true })
for (const { cancelWithFeedback } of Object.values(wrappers)) {
  cases.push({ command: 'updateEdielMessageStatus', scope: 'company',
    run: () => cancelWithFeedback('', form({ edielMessageId: uid(59) })) })
}
if ('reviewHeldEndingAction' in reviews && typeof reviews.reviewHeldEndingAction === 'function') {
  const review = reviews.reviewHeldEndingAction
  cases.push({ command: 'gridex_ediel_review_held_ending_v1', scope: 'selected',
    run: company => review(form({ company_id: company, review_id: uid(58), note: 'PROV' })) })
}

describe.each(cases)('$command', ({ command, scope, run }) => {
  const user = scope === 'shared' ? superAdmin : scope === 'platform' ? platform : admin
  async function invoke(actor: string, selected: string, target: string) {
    Object.assign(session, { user: actor, company: selected, commands: [], writes: [] })
    return run(target).then(result => JSON.stringify(result), error => error.message as string)
  }
  async function allowed(actor: string, selected: string, target: string, expected = target) {
    const outcome = await invoke(actor, selected, target)
    expect(session.commands, outcome).toHaveLength(1)
    const [{ name, args }] = session.commands
    expect(name).toBe(command)
    expect(args.p_actor_user_id ?? args.p_actor ?? args.actorUserId).toBe(actor)
    if (name === 'updateEdielMessageStatus') {
      expect(args).toMatchObject({ edielMessageId: uid(59), status: 'cancelled' })
      return
    }
    expect(args.p_company_id ?? args.p_company ?? args.companyId).toBe(scope === 'shared' ? undefined : expected)
  }
  async function blocked(actor: string, selected: string, target: string, reason: RegExp) {
    const outcome = await invoke(actor, selected, target)
    expect(session.commands).toEqual([])
    expect(session.writes).toEqual([])
    expect(outcome).toMatch(reason)
  }
  it('rätt roll', () => allowed(user, A, A))
  it('fel roll', () => scope === 'shared' ? blocked(platform, A, A, /^\/admin\/ediel\//)
    : blocked(scope === 'platform' ? admin : viewer, A, A, /Endast platform admin|Forbidden/))
  it('fel bolag', () => scope === 'selected' ? allowed(other, GRIDEX, A, GRIDEX)
    : blocked(other, GRIDEX, A, /Endast platform admin|behörighet|bolagskoppling/))
  if (scope === 'platform' || scope === 'shared') {
    it('ingen lokal behörighet vid paus', () => blocked(paused, B, B, /Endast platform admin/))
  }
  if (['gridex_admin_set_agent_mandate_v1', 'gridex_admin_set_agent_start_notice_v1', 'gridex_admin_set_agent_evidence_v1',
    'gridex_admin_close_agent_mandate_v1', 'gridex_complete_agent_handover_v2', 'gridex_set_producer_handlers_v1'].includes(command)) {
    it('databasen nekar en rad som tillhör bolag A när bolaget är Gridex', async () => {
      await allowed(user === platform ? platform : other, GRIDEX, GRIDEX)
      const result = await callNative(db, { role: 'service_role' }, command, session.commands[0].args)
      expect(result.error?.message).toBe(command === 'gridex_complete_agent_handover_v2' ? 'agent_handover_not_found'
        : command === 'gridex_set_producer_handlers_v1' ? 'producer_mandate_not_found' : 'agent_mandate_not_found')
    })
  }
  it('pausat bolag', () => scope === 'platform' || scope === 'shared' ? allowed(user, B, B)
    : blocked(paused, B, B, /Bolaget är pausat/))
  it('utloggad', () => blocked('', A, A, /\/login/))
})
