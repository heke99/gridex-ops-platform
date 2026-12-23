// ediel-rule: UPPSAGNING-ANMALAN-FRIST
// ediel-defect: G2-UPPSAGNING-2027
// Elmarknadslagen 12 kap. 12 § (FT-04, Svk37; R44.3 J03, T26, B.Q28): en
// elleverantör som säger upp ett avtal om leverans i en uttagspunkt ska anmäla
// uppsägningen till den systemansvariga samma dag. Kör de riktiga
// applikationsfunktionerna, regelregistret och SQL-migreringarna i PGlite med
// syntetiska data; bara Supabase-transporten och den generiska avtalshändelsens
// RPC (egen svit) är ersatta.
// r443: C01, C05 (uppsägningen kräver omständighet och aktuell prövning av klagomål och tvist).
// Prov: J03, PROV.A24, R10, R20. Här prövas annan uppsägning än hävning. SV.07 och NY.47: den anmäls
// skriftligt, på en kontaktväg som godkänts för just det nätföretaget. Ediel är därför ingen kontaktväg.
// Hävning med Z08H har egen svit (r4456-supplier-termination-same-day.test.ts).
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { DISCONNECTION_FRESHNESS_TABLES_SQL } from './helpers/disconnectionFreshnessTables'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const port = vi.hoisted(() => ({ db: null as unknown, calls: [] as string[], genericEvents: [] as Row[] }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: (name: string, args: Row) => rpc(name, args), from: (table: string) => query(table) } }))
vi.mock('@/lib/supabase/tenantDb', () => ({ tenantDb: () => { throw Error('tenantDb not expected') } }))

import { addCustomerContractEvent } from '@/lib/customer-contracts/db'
import {
  approveGridOwnerTerminationNoticeChannel,
  completeGridTerminationNotice,
  listTerminationNoticeChannels,
  revokeGridOwnerTerminationNoticeChannel,
  evaluateGridTerminationNotice,
  planGridTerminationNotice,
  registerSupplierTerminationWithdrawal,
  watchGridTerminationNotices,
} from '@/lib/customer-contracts/terminationGridNotice'
import { param } from '@/lib/ediel/rules/registry'

const db = () => port.db as PGlite
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = uid(1), companyB = uid(2), customerA = uid(11), customerB = uid(12)
const contractA = uid(21), contractB = uid(22), contractProduction = uid(23), contractNoPoint = uid(24), contractForeignOwner = uid(25)
const contractOther = uid(26)
const pointA = uid(31), pointB = uid(32), pointProduction = uid(33), pointForeignOwner = uid(35), pointOther = uid(36)
const ownerA = uid(41), ownerOther = uid(42), ownerPrivateB = uid(43)
const siteA = uid(51)
const actor = uid(5), platformAdmin = uid(6)
const OWNER_A_EDIEL = '10001', OTHER_EDIEL = '20002', PRIVATE_B_EDIEL = '30003'
/** Godkänd kontaktväg för nätägare A från före uppsägningen. */
const channelA = uid(61), NOTICE_CONTENT = 'Syntetisk anmälan av uppsägningen'

async function rpc(name: string, args: Row) {
  port.calls.push(name)
  if (name === 'gridex_record_customer_contract_event_v1') {
    // Den generiska händelsevägen har en egen svit; här räcker ett kanoniskt kvitto.
    const event = { id: uid(900 + port.genericEvents.length), company_id: args.p_company_id, event_type: args.p_event_type, created_at: '2027-01-04T09:15:00+01:00' }
    port.genericEvents.push(event)
    return { data: { event }, error: null }
  }
  const keys = Object.keys(args)
  if (!/^gridex_[a-z0-9_]+$/.test(name) || keys.some((key) => !/^p_[a-z_]+$/.test(key))) throw Error(`Unexpected RPC ${name}`)
  await db().exec('BEGIN;SET LOCAL ROLE service_role')
  try {
    const result = await db().query<{ result: unknown }>(`SELECT public.${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(',')}) result`, keys.map((key) => args[key]))
    await db().exec('COMMIT')
    return { data: JSON.parse(JSON.stringify(result.rows[0].result ?? null)), error: null }
  } catch (error) {
    await db().exec('ROLLBACK')
    return { data: null, error: { message: error instanceof Error ? error.message : String(error) } }
  }
}

function query(table: string) {
  if (!['customer_operation_tasks', 'customer_contracts', 'grid_owner_termination_notice_channels'].includes(table)) throw Error(`Unexpected table ${table}`)
  const values: unknown[] = [], where: string[] = []
  const p = (value: unknown) => { values.push(value); return `$${values.length}` }
  let selection = '*', maximum = 1000
  const run = async () => JSON.parse(JSON.stringify((await db().query<Row>(
    `SELECT ${selection} FROM ${table} WHERE ${where.join(' AND ') || 'true'} LIMIT ${maximum}`, values)).rows)) as Row[]
  const q = {
    select(columns: string) { selection = columns; return q },
    eq(c: string, v: unknown) { where.push(`${c}=${p(v)}`); return q },
    in(c: string, list: unknown[]) { where.push(`${c} IN (${list.map(p).join(',')})`); return q },
    is(c: string, v: null) { expect(v).toBeNull(); where.push(`${c} IS NULL`); return q },
    lt(c: string, v: unknown) { where.push(`${c}<${p(v)}`); return q },
    or(filter: string) {
      expect(filter).toBe('metadata->>overdue.is.null,metadata->>overdue.eq.false')
      where.push("(metadata->>'overdue' IS NULL OR metadata->>'overdue' = 'false')")
      return q
    },
    order() { return q },
    limit(n: number) { maximum = n; return q },
    async maybeSingle() { return { data: (await run())[0] ?? null, error: null } },
    async then<T>(resolve: (value: { data: Row[]; error: null }) => T) { return resolve({ data: await run(), error: null }) },
  }
  return q
}

const tasks = async () => (await db().query<Row>(`SELECT * FROM customer_operation_tasks ORDER BY created_at, id`)).rows
const events = async () => (await db().query<Row>(`SELECT * FROM customer_contract_events ORDER BY created_at, id`)).rows
const iso = (value: unknown) => new Date(value as string).toISOString()

beforeAll(async () => {
  port.db = new PGlite()
  await db().exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE TABLE public.grid_owners (id uuid PRIMARY KEY, company_id uuid, name text NOT NULL, ediel_id text);
    CREATE TABLE public.platform_table_classification (table_name text PRIMARY KEY, kind text NOT NULL, rationale text NOT NULL, null_company_meaning text, classified_by text NOT NULL DEFAULT 'migration');
    -- Ersätter plattformens behörighetsfunktion: bara rader här är plattformsadministratörer.
    CREATE TABLE public.test_platform_admins (user_id uuid PRIMARY KEY);
    CREATE FUNCTION public.canonical_actor_is_platform_admin(p_user_id uuid) RETURNS boolean LANGUAGE sql STABLE
      AS 'SELECT EXISTS (SELECT 1 FROM public.test_platform_admins WHERE user_id = p_user_id)';
    CREATE FUNCTION public.gridex_user_is_platform_admin() RETURNS boolean LANGUAGE sql STABLE AS 'SELECT false';
    CREATE TABLE public.metering_points (id uuid PRIMARY KEY, company_id uuid, customer_id uuid, site_id uuid,
      grid_owner_id uuid, grid_owner_ediel_id text, grid_owner_name text, meter_point_id text, metering_point_id text, UNIQUE (company_id, id));
    CREATE TABLE public.customer_contracts (id uuid PRIMARY KEY, company_id uuid NOT NULL, customer_id uuid NOT NULL,
      site_id uuid, customer_site_id uuid, metering_point_id uuid,
      energy_direction text DEFAULT 'consumption' NOT NULL CHECK (energy_direction = ANY (ARRAY['consumption','production'])),
      binding_months integer, notice_months integer, actual_start_date date, actual_start_at timestamptz, ends_at date,
      status text NOT NULL DEFAULT 'active', auto_renew_enabled boolean, auto_renew_term_months integer, termination_reason text,
      FOREIGN KEY (company_id, metering_point_id) REFERENCES public.metering_points(company_id, id));
    CREATE TABLE public.customer_contract_events (
      id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY, company_id uuid, customer_contract_id uuid, customer_id uuid,
      event_type text NOT NULL, happened_at timestamptz DEFAULT now() NOT NULL, note text, metadata jsonb DEFAULT '{}'::jsonb,
      actor_user_id uuid, created_at timestamptz DEFAULT clock_timestamp() NOT NULL,
      CONSTRAINT customer_contract_events_event_type_check CHECK ((event_type = ANY (ARRAY['created'::text, 'signature_requested'::text, 'signature_failed'::text, 'signature_retry_requested'::text, 'signed'::text, 'activated'::text, 'updated'::text, 'termination_notice_received'::text, 'terminated'::text, 'cancelled'::text, 'note'::text]))));
    CREATE TABLE public.customer_operation_tasks (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, customer_id uuid, site_id uuid, metering_point_id uuid,
      task_type text NOT NULL, status text NOT NULL DEFAULT 'open', priority text NOT NULL DEFAULT 'normal', title text NOT NULL,
      description text, assigned_to uuid, due_at timestamptz, resolved_at timestamptz, metadata jsonb NOT NULL DEFAULT '{}',
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT now(), created_by uuid, updated_by uuid);
    CREATE FUNCTION public.gridex_can_read_company(uuid) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT false';
    CREATE TABLE public.companies (id uuid PRIMARY KEY, archived_at timestamptz);
    CREATE TABLE public.customers (id uuid PRIMARY KEY, company_id uuid NOT NULL, customer_type text DEFAULT 'private', email text, full_name text, company_name text);
    CREATE TABLE public.audit_logs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, actor_user_id uuid, entity_type text NOT NULL,
      entity_id text NOT NULL, action text NOT NULL, old_values jsonb, new_values jsonb, metadata jsonb);
    ${DISCONNECTION_FRESHNESS_TABLES_SQL}
    GRANT USAGE ON SCHEMA public TO service_role;
  `)
  for (const file of [
    '20261208720000_ediel_termination_grid_notice_task.sql',
    '20261221000001_ediel_notice_precision.sql',
    '20261221200000_ediel_t26_supplier_termination_anchor.sql',
    '20261212510000_customer_legal_records.sql',
    '20261222200000_customer_disconnection_reviews.sql',
    '20261222200100_customer_disconnection_review_rule.sql',
    '20261222200400_customer_disconnection_assessment.sql',
    '20261223800000_complaint_block_review_all_users.sql',
    '20261223800100_supplier_termination_complaint_block.sql',
    '20261223810000_contract_terminated_initiator.sql',
    '20261227600000_complaint_block_same_instant.sql',
  ]) await db().exec(readFileSync(`supabase/migrations/${file}`, 'utf8'))
  // De nya framåtmigreringarna är omkörbara mot redan tillämpat läge.
  for (const file of ['20261223800000_complaint_block_review_all_users.sql', '20261223800100_supplier_termination_complaint_block.sql',
    '20261223810000_contract_terminated_initiator.sql', '20261227600000_complaint_block_same_instant.sql'])
    await db().exec(readFileSync(`supabase/migrations/${file}`, 'utf8'))
  // Uppsägningens slag och den skriftliga anmälan. Bevis för sänd Z08H finns inte i det här lilla schemat.
  const sameDay = readFileSync('supabase/migrations/20261227100000_supplier_termination_same_day.sql', 'utf8')
  for (const name of ['gridex_complaint_block_gaps_v2', 'gridex_complaint_block_gaps_v1', 'gridex_termination_notice_text_v1', 'gridex_apply_termination_kind_v1', 'gridex_record_supplier_termination_withdrawal_v3',
    'gridex_set_termination_notice_responsible_v1', 'gridex_mark_termination_grid_notice_overdue_v1', 'gridex_complete_termination_grid_notice_v3']) {
    const from = sameDay.search(new RegExp(`CREATE (?:OR REPLACE )?FUNCTION public\\.${name}\\(`))
    if (from < 0) throw Error(name)
    const quote = /AS (\$_?\$)/.exec(sameDay.slice(from))![1]
    await db().exec(sameDay.slice(from, sameDay.indexOf(`\n${quote};`, from) + quote.length + 2))
    await db().exec(`REVOKE ALL ON FUNCTION public.${name} FROM PUBLIC; GRANT EXECUTE ON FUNCTION public.${name} TO service_role`)
  }
  await db().exec(`${sameDay.match(/^REVOKE EXECUTE ON FUNCTION public\.gridex_(?:record_supplier_termination_withdrawal|complete_termination_grid_notice)_v2.*;$/gm)!.join('\n')}
    CREATE FUNCTION public.gridex_settle_rescission_notices_v1(p_checked_at timestamptz, p_limit integer) RETURNS jsonb LANGUAGE sql AS 'SELECT ''{"completed":0,"failed":0}''::jsonb'`)
  await db().query(`INSERT INTO grid_owners VALUES ($1,NULL,'Nätägare A',$2),($3,NULL,'Annan nätägare',$4),($5,$6,'Privat nätägare B',$7)`,
    [ownerA, OWNER_A_EDIEL, ownerOther, OTHER_EDIEL, ownerPrivateB, companyB, PRIVATE_B_EDIEL])
  await db().query(`INSERT INTO metering_points VALUES
    ($1,$2,$3,$4,$5,NULL,NULL,'735999999999990001',NULL),($6,$7,$8,NULL,$9,NULL,NULL,NULL,NULL),
    ($10,$2,$3,NULL,$5,NULL,NULL,NULL,NULL),($11,$2,$3,NULL,$9,NULL,NULL,NULL,NULL),($12,$2,$3,NULL,$13,NULL,NULL,NULL,NULL)`,
  [pointA, companyA, customerA, siteA, ownerA, pointB, companyB, customerB, ownerPrivateB, pointProduction, pointForeignOwner, pointOther, ownerOther])
  await db().query(`INSERT INTO customer_contracts (id, company_id, customer_id, metering_point_id, energy_direction) VALUES
    ($1,$2,$3,$4,'consumption'),($5,$6,$7,$8,'consumption'),($9,$2,$3,$10,'production'),($11,$2,$3,NULL,'consumption'),($12,$2,$3,$13,'consumption'),
    ($14,$2,$3,$15,'consumption')`,
  [contractA, companyA, customerA, pointA, contractB, companyB, customerB, pointB, contractProduction, pointProduction, contractNoPoint, contractForeignOwner, pointForeignOwner,
    contractOther, pointOther])
  await db().query(`INSERT INTO test_platform_admins VALUES ($1)`, [platformAdmin])
  await db().query(`INSERT INTO companies VALUES ($1,NULL),($2,NULL)`, [companyA, companyB])
  // Företagskund: C01/C05 gäller varje elanvändare.
  await db().query(`INSERT INTO customers (id, company_id, customer_type) VALUES ($1,$2,'business'),($3,$4,'private')`, [customerA, companyA, customerB, companyB])
}, 60_000)

afterAll(async () => { await db().close() })
beforeEach(async () => {
  await db().exec('DELETE FROM customer_operation_tasks; DELETE FROM customer_contract_events; DELETE FROM grid_owner_termination_notice_channels; DELETE FROM customer_disconnection_reviews')
  await db().query(`INSERT INTO grid_owner_termination_notice_channels (id, grid_owner_id, channel_type, address, evidence_reference, approved_by, approved_at)
    VALUES ($1,$2,'email','anmalan@natagare-a.example.test','Avtal NA-2026-1',$3,'2026-12-01T10:00:00Z')`, [channelA, ownerA, platformAdmin])
  port.calls.length = 0
  port.genericEvents.length = 0
})
afterEach(() => { vi.useRealTimers() })

const GROUND = 'Flytt FL-3'
const stockholmDay = (at: string) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(new Date(at))
/** Dagens prövning (C01/C05) av omständigheten för avtalets mätpunkt, som den sparas av prövningsfunktionen. */
async function complaintReview(contractId: string, day: string, patch: Row = {}) {
  const row: Row = { matter: GROUND, complaint: 'none', resolution: 'none', complaint_abuse_established: false,
    resolution_abuse_established: false, decision: 'proceed', assessed_on: day, ...patch }
  await db().query(`UPDATE customer_disconnection_reviews SET superseded_at = now(), superseded_by = id
    WHERE customer_id = (SELECT customer_id FROM customer_contracts WHERE id=$1) AND contract_id=$1 AND superseded_at IS NULL`, [contractId])
  const result = await db().query<{ id: string }>(`INSERT INTO customer_disconnection_reviews (company_id, customer_id, contract_id, metering_point_id, matter,
    action_on, assessed_on, source, applicable_law_reviewed, complaint, resolution, complaint_abuse_established, resolution_abuse_established, decision, created_by)
    SELECT c.company_id, c.customer_id, c.id, c.metering_point_id, $2, $3, $4, 'klagomalsregister KL-1', true, $5, $6, $7, $8, $9, $10
    FROM customer_contracts c WHERE c.id=$1 AND c.metering_point_id IS NOT NULL RETURNING id`, [contractId, row.matter, day, row.assessed_on, row.complaint, row.resolution,
    row.complaint_abuse_established, row.resolution_abuse_established, row.decision, actor])
  return result.rows[0]?.id
}
type RegisterInput = Partial<Parameters<typeof registerSupplierTerminationWithdrawal>[0]> & { terminatedAt: string; registeredAt: string }
/** Registrerar uppsägningen; utan `review: false` görs först en fri prövning av omständigheten samma dag. */
const register = async (input: RegisterInput, options: { review?: boolean } = {}) => {
  const customerContractId = input.customerContractId ?? contractA
  if (options.review !== false && Number.isFinite(Date.parse(input.terminatedAt)) && /T/.test(input.terminatedAt)) {
    await complaintReview(customerContractId, stockholmDay(input.terminatedAt))
  }
  return registerSupplierTerminationWithdrawal({ companyId: companyA, customerContractId, customerId: customerA, actorUserId: actor, ground: GROUND, kind: 'other', ...input })
}

// R10: lördag 2 januari 2027 kl. 23.50 svensk tid, registrerad 00.10 på söndagen.
const R10 = { terminatedAt: '2027-01-02T23:50:00+01:00', registeredAt: '2027-01-03T00:10:00+01:00' }
const receiptFor = (taskId: string, overrides: Partial<Parameters<typeof completeGridTerminationNotice>[0]> = {}) => ({
  companyId: companyA, taskId, notifiedAt: '2027-01-02T23:59:00+01:00', recordedAt: '2027-01-03T00:20:00+01:00',
  channelId: channelA, content: NOTICE_CONTENT, receiptReference: 'R10-kvitto', recipientEdielId: OWNER_A_EDIEL, actorUserId: actor, ...overrides,
})

describe('T26-fristen ankras i den faktiska uppsägningen', () => {
  it('gäller från svensk midnatt 1 januari 2027 och är samma dag i Stockholm, utan helgflytt', () => {
    expect(param('UPPSAGNING-ANMALAN-FRIST', 'ankare', '2027-01-02T12:00:00Z')).toBe('UPPSAGNING_GJORD')
    // A24: sekunden före svensk midnatt ligger utanför regeln.
    expect(planGridTerminationNotice('2026-12-31T23:59:59+01:00')).toBeNull()
    expect(planGridTerminationNotice('2027-01-01T00:00:00+01:00')).toMatchObject({ dueAt: '2027-01-01T22:59:59.999Z', lage: 'manuell', periodFrom: '2027-01-01' })
    // R10: lördag; lagen säger samma dag, så fristen flyttas inte till måndag.
    expect(planGridTerminationNotice(R10.terminatedAt)?.dueAt).toBe('2027-01-02T22:59:59.999Z')
    expect(planGridTerminationNotice('2027-06-15T08:00:00+02:00')?.dueAt).toBe('2027-06-15T21:59:59.999Z')
  })

  it('bevakningen prövar anmälan mot uppsägningsdagen, inte registreringsdagen', () => {
    const at = { terminatedAt: R10.terminatedAt, checkedAt: '2027-01-03T08:00:00+01:00' }
    expect(evaluateGridTerminationNotice({ ...at, notifiedAt: '2027-01-02T23:59:00+01:00' }).utfall.status).toBe('pass')
    expect(evaluateGridTerminationNotice({ ...at, notifiedAt: '2027-01-03T00:00:00+01:00' }).utfall.status).toBe('fail')
    expect(evaluateGridTerminationNotice({ ...at, notifiedAt: null, checkedAt: '2027-01-03T00:00:00+01:00' }).utfall.status).toBe('fail')
  })
})

describe('F-6: kanaltabellen är klassificerad', () => {
  it('registreras som platform_shared utan company_id', async () => {
    expect((await db().query(`SELECT kind, null_company_meaning FROM public.platform_table_classification
      WHERE table_name = 'grid_owner_termination_notice_channels'`)).rows).toEqual([{ kind: 'platform_shared', null_company_meaning: null }])
  })
})

describe('J03: bara leverantörens egen uppsägning i en uttagspunkt startar T26', () => {
  it('kundens uppsägning och enbart avslut eller slutdag skapar ingen uppgift', async () => {
    const base = { companyId: companyA, customerContractId: contractA, customerId: customerA, actorUserId: actor }
    await addCustomerContractEvent({ ...base, eventType: 'termination_notice_received', happenedAt: '2027-01-04T09:00:00+01:00' })
    await addCustomerContractEvent({ ...base, eventType: 'terminated', happenedAt: '2027-02-28' })
    expect(port.genericEvents.map((event) => event.event_type)).toEqual(['termination_notice_received', 'terminated'])
    expect(await tasks()).toEqual([])
  })

  it('kräver uttagsavtal, mätpunkt, klockslag och avtal i samma bolag; inget skrivs vid avslag', async () => {
    const at = { terminatedAt: '2027-01-04T09:00:00+01:00', registeredAt: '2027-01-04T09:05:00+01:00' }
    await expect(register({ ...at, customerContractId: contractProduction })).rejects.toThrow(/supplier_termination_requires_withdrawal_contract/)
    await expect(register({ ...at, customerContractId: contractNoPoint })).rejects.toThrow(/supplier_termination_metering_point_required/)
    await expect(register({ ...at, customerContractId: contractB })).rejects.toThrow(/supplier_termination_contract_not_in_company/)
    await expect(register({ ...at, customerContractId: contractA, customerId: customerB })).rejects.toThrow(/supplier_termination_contract_not_in_company/)
    await expect(register({ ...at, companyId: '' })).rejects.toThrow(/supplier_termination_company_required/)
    const calls = port.calls.length
    await expect(register({ ...at, terminatedAt: '2027-01-04' })).rejects.toThrow(/supplier_termination_time_required/)
    await expect(register({ ...at, terminatedAt: '2027-01-04T09:10:00+01:00' })).rejects.toThrow(/supplier_termination_after_registration/)
    expect(port.calls.length).toBe(calls)
    expect(await tasks()).toEqual([])
    expect(await events()).toEqual([])
  })
})

describe('R10: uppsägning lördag 23.50 som registreras efter midnatt', () => {
  it('behåller uppsägningsdagens frist och registreringstiden separat, med mätpunkt och systemansvarig', async () => {
    const result = await register(R10)
    expect(result.result).toBe('created')
    const [task] = await tasks()
    expect(iso(task.due_at)).toBe('2027-01-02T22:59:59.999Z')
    expect(task).toMatchObject({ company_id: companyA, customer_id: customerA, metering_point_id: pointA, site_id: siteA, task_type: 'grid_termination_notice' })
    const metadata = task.metadata as Row
    expect(metadata).toMatchObject({
      contractId: contractA, eventId: result.event.id, sourceEvent: 'supplier_termination_withdrawal', anchor: 'UPPSAGNING_GJORD',
      meteringPointId: pointA, meteringPointReference: '735999999999990001', gridOwnerId: ownerA, gridOwnerEdielId: OWNER_A_EDIEL, gridOwnerName: 'Nätägare A', ruleId: 'UPPSAGNING-ANMALAN-FRIST',
    })
    expect(iso(metadata.terminatedAt)).toBe('2027-01-02T22:50:00.000Z')
    expect(iso(metadata.anchorAt)).toBe('2027-01-02T22:50:00.000Z')
    expect(iso(metadata.registeredAt)).toBe('2027-01-02T23:10:00.000Z')
    const [event] = await events()
    expect(event).toMatchObject({ id: result.event.id, company_id: companyA, customer_contract_id: contractA, event_type: 'supplier_termination_withdrawal' })
    expect(iso(event.happened_at)).toBe('2027-01-02T22:50:00.000Z')
    expect(result.taskId).toBe(task.id)
  })

  it('databasen avvisar en frist som ankrats i registreringsdagen', async () => {
    const plan = planGridTerminationNotice(R10.registeredAt)!
    await complaintReview(contractA, '2027-01-02')
    const result = await rpc('gridex_record_supplier_termination_withdrawal_v3', {
      p_company_id: companyA, p_customer_contract_id: contractA, p_customer_id: customerA,
      p_terminated_at: R10.terminatedAt, p_registered_at: R10.registeredAt, p_due_at: plan.dueAt, p_rule_id: plan.ruleId,
      p_edition_hash: plan.editionHash, p_period_from: plan.periodFrom, p_period_mode: plan.lage,
      p_supply_end_on: null, p_note: null, p_ground: GROUND, p_actor_user_id: actor,
      p_kind: 'other', p_disconnection_requested: null, p_disconnected_on: null, p_disconnection_source: null,
    })
    expect(result.error?.message).toMatch(/supplier_termination_invalid_input/)
    expect(await tasks()).toEqual([])
    expect(await events()).toEqual([])
  })

  it('godtar anmälan 23.59 som i tid trots senare registrering och kvitto efter midnatt', async () => {
    const { taskId } = await register(R10)
    await expect(completeGridTerminationNotice(receiptFor(taskId!))).resolves.toEqual({ taskId, contractId: contractA, onTime: true })
    const [closed] = await tasks()
    expect(closed).toMatchObject({ status: 'completed', metadata: { onTime: true, recipientEdielId: OWNER_A_EDIEL, channel: 'email', channelId: channelA, noticeContent: NOTICE_CONTENT, recordedBy: actor } })
    expect(iso((closed.metadata as Row).notifiedAt)).toBe('2027-01-02T22:59:00.000Z')
    expect(iso((closed.metadata as Row).terminatedAt)).toBe('2027-01-02T22:50:00.000Z')
  })

  it('markerar anmälan 00.00 nästa dag som sen', async () => {
    const { taskId } = await register(R10)
    await expect(completeGridTerminationNotice(receiptFor(taskId!, { notifiedAt: '2027-01-03T00:00:00+01:00' })))
      .resolves.toMatchObject({ onTime: false })
  })

  it('avvisar fel mottagare och anmälan före uppsägningen utan att stänga uppgiften', async () => {
    const { taskId } = await register(R10)
    await expect(completeGridTerminationNotice(receiptFor(taskId!, { recipientEdielId: OTHER_EDIEL })))
      .rejects.toThrow(/termination_notice_wrong_recipient/)
    await expect(completeGridTerminationNotice(receiptFor(taskId!, { recipientEdielId: ' ' })))
      .rejects.toThrow(/termination_notice_receipt_invalid/)
    await expect(completeGridTerminationNotice(receiptFor(taskId!, { notifiedAt: '2027-01-02T23:49:59+01:00' })))
      .rejects.toThrow(/termination_notice_before_termination/)
    const [task] = await tasks()
    expect(task).toMatchObject({ status: 'open', priority: 'urgent' })
    expect(task.metadata).not.toHaveProperty('notifiedAt')
  })

  it('väljer aldrig Z08H och anropar bara uppsägningens egna funktioner', async () => {
    const { taskId } = await register(R10)
    await completeGridTerminationNotice(receiptFor(taskId!))
    expect(new Set(port.calls)).toEqual(new Set(['gridex_record_supplier_termination_withdrawal_v3', 'gridex_complete_termination_grid_notice_v3']))
    expect(JSON.stringify([await tasks(), await events()])).not.toContain('Z08H')
    expect((await tasks())[0].metadata).toMatchObject({ externalCode: null })
  })
})

describe('R20: oklar kanal ger omedelbar och beständig eskalering', () => {
  it('skapar uppgiften brådskande och eskalerad direkt, utan anmälningstid', async () => {
    await db().exec('DELETE FROM grid_owner_termination_notice_channels')
    await register(R10)
    const [task] = await tasks()
    expect(task).toMatchObject({ status: 'open', priority: 'urgent', resolved_at: null })
    const metadata = task.metadata as Row
    expect(metadata).toMatchObject({ channelStatus: 'unverified', escalationReasons: ['channel_unverified'] })
    expect(iso(metadata.escalatedAt)).toBe('2027-01-02T23:10:00.000Z')
    expect(metadata).not.toHaveProperty('notifiedAt')
    expect(metadata).not.toHaveProperty('overdue')
  })

  it.each([
    ['Anmälan ligger i intern kö', 'R20-1'],
    ['internal queue', 'R20-2'],
    [NOTICE_CONTENT, 'Internt köbesked 17'],
    [NOTICE_CONTENT, 'Anmälan köad'],
  ])('avvisar internt köbesked som innehåll eller kvitto (%s / %s)', async (content, receiptReference) => {
    const { taskId } = await register(R10)
    await expect(completeGridTerminationNotice(receiptFor(taskId!, { content, receiptReference })))
      .rejects.toThrow(/termination_notice_internal_queue/)
    const [task] = await tasks()
    expect(task).toMatchObject({ status: 'open', priority: 'urgent' })
    expect(task.metadata).not.toHaveProperty('notifiedAt')
  })

  it('avvisar kvitto från annat bolag', async () => {
    const { taskId } = await register(R10)
    await expect(completeGridTerminationNotice(receiptFor(taskId!, { companyId: companyB })))
      .rejects.toThrow(/termination_notice_task_not_in_company/)
    expect((await tasks())[0]).toMatchObject({ status: 'open', company_id: companyA })
  })

  it('bevakningen räknar från uppsägningen och lyfter uppgiften en gång', async () => {
    await register(R10)
    expect(await watchGridTerminationNotices({ checkedAt: '2027-01-02T23:59:59+01:00' })).toEqual({ settled: 0, scanned: 0, overdue: 0, failed: 0 })
    expect(await watchGridTerminationNotices({ checkedAt: '2027-01-03T00:20:00+01:00' })).toEqual({ settled: 0, scanned: 1, overdue: 1, failed: 0 })
    expect(await watchGridTerminationNotices({ checkedAt: '2027-01-03T01:00:00+01:00' })).toEqual({ settled: 0, scanned: 0, overdue: 0, failed: 0 })
    expect((await tasks())[0]).toMatchObject({ status: 'open', priority: 'urgent', metadata: { overdue: true } })
  })

  it('stänger inte en äldre uppgift som ankrades i registreringen utan uppsägningstid', async () => {
    const { rows: [legacy] } = await db().query<Row>(`INSERT INTO customer_operation_tasks (company_id, task_type, title, due_at, priority, metadata)
      VALUES ($1,'grid_termination_notice','Äldre',$2,'high',$3) RETURNING id`, [companyA, '2027-01-04T22:59:59.999Z',
      { contractId: contractA, sourceEvent: 'terminated', anchor: 'UPPSAGNING_REGISTRERAD', registeredAt: '2027-01-04T09:15:00+01:00', gridOwnerEdielId: OWNER_A_EDIEL }])
    await expect(completeGridTerminationNotice(receiptFor(String(legacy.id), { notifiedAt: '2027-01-04T10:00:00+01:00', recordedAt: '2027-01-04T10:05:00+01:00' })))
      .rejects.toThrow(/termination_notice_kind_missing/)
    expect((await tasks())[0]).toMatchObject({ status: 'open' })
  })

  it('kräver känd systemansvarig i samma bolag innan kvittot godtas', async () => {
    const { taskId } = await register({ ...R10, customerContractId: contractForeignOwner })
    const [task] = await tasks()
    expect(task.metadata).toMatchObject({ gridOwnerId: null, gridOwnerEdielId: null, escalationReasons: ['channel_unverified', 'system_operator_unknown'] })
    await expect(completeGridTerminationNotice(receiptFor(taskId!, { recipientEdielId: PRIVATE_B_EDIEL })))
      .rejects.toThrow(/termination_notice_recipient_unknown/)
  })
})

describe('PROV.A24: årsgränsen och upprepad registrering', () => {
  it('sekunden före svensk midnatt registrerad efter midnatt ger händelse men ingen T26-uppgift', async () => {
    const result = await register({ terminatedAt: '2026-12-31T23:59:59+01:00', registeredAt: '2027-01-01T00:00:01+01:00' })
    expect(result).toMatchObject({ result: 'not_applicable', taskId: null })
    expect(await tasks()).toEqual([])
    const [event] = await events()
    expect(event).toMatchObject({ event_type: 'supplier_termination_withdrawal', company_id: companyA })
    expect(iso(event.happened_at)).toBe('2026-12-31T22:59:59.000Z')
  })

  it('registrering två gånger 5 januari kl. 16.20 ger exakt en öppen eskalerad uppgift före nattkörningen', async () => {
    await db().exec('DELETE FROM grid_owner_termination_notice_channels')
    vi.useFakeTimers({ toFake: ['Date'] })
    const input = { companyId: companyA, customerContractId: contractA, customerId: customerA, actorUserId: actor,
      eventType: 'supplier_termination_withdrawal' as const, happenedAt: '2027-01-05T16:20:00+01:00', metadata: { termination_ground: GROUND, termination_kind: 'other' } }
    await complaintReview(contractA, '2027-01-05')
    vi.setSystemTime(new Date('2027-01-05T16:21:00+01:00'))
    const first = await addCustomerContractEvent(input)
    vi.setSystemTime(new Date('2027-01-05T16:25:00+01:00'))
    const second = await addCustomerContractEvent(input)
    expect(second.id).toBe(first.id)
    const rows = await tasks()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ status: 'open', priority: 'urgent', metadata: { eventId: first.id, channelStatus: 'unverified' } })
    expect(iso(rows[0].due_at)).toBe('2027-01-05T22:59:59.999Z')
    expect(iso((rows[0].metadata as Row).escalatedAt)).toBe('2027-01-05T15:21:00.000Z')
    expect(rows[0].metadata).not.toHaveProperty('notifiedAt')
    expect(await events()).toHaveLength(1)
    await expect(register({ terminatedAt: '2027-01-05T16:30:00+01:00', registeredAt: '2027-01-05T16:31:00+01:00' }))
      .rejects.toThrow(/supplier_termination_already_recorded/)
    expect(await tasks()).toHaveLength(1)
  })
})

describe('C01/C05: leverantören säger inte upp på en omständighet med obesvarat klagomål eller pågående tvist', () => {
  // EL 9 kap. 23 c § (till 2026-12-31) och L 12 kap. 25 § (från 2027-01-01) gäller varje elanvändare; kunden här är ett företag.
  const C05_AT = { terminatedAt: '2027-01-04T09:00:00+01:00', registeredAt: '2027-01-04T09:05:00+01:00' }
  const blocked = (gaps: string) => new RegExp(`supplier_termination_blocked:${gaps}`)
  const nothingWritten = async () => { expect(await events()).toEqual([]); expect(await tasks()).toEqual([]) }

  it('kräver omständigheten och en prövning av den samma dag; inget skrivs vid avslag', async () => {
    await expect(register({ ...C05_AT, ground: '' }, { review: false })).rejects.toThrow(/supplier_termination_ground_required/)
    await expect(register({ ...C05_AT, ground: 'x'.repeat(65) }, { review: false })).rejects.toThrow(/supplier_termination_ground_required/)
    await expect(register(C05_AT, { review: false })).rejects.toThrow(blocked('C05_provning_saknas'))
    await complaintReview(contractA, '2027-01-03')
    await expect(register(C05_AT, { review: false })).rejects.toThrow(blocked('C05_provning_avser_annan_atgardsdag'))
    await complaintReview(contractA, '2027-01-04', { assessed_on: '2027-01-03' })
    await expect(register(C05_AT, { review: false })).rejects.toThrow(blocked('C05_provning_inaktuell'))
    await complaintReview(contractA, '2027-01-04', { decision: 'hold' })
    await expect(register(C05_AT, { review: false })).rejects.toThrow(blocked('manuellt_beslut_saknas'))
    await nothingWritten()
  }, 30_000)

  it('obesvarat klagomål och pågående tvistlösning spärrar var för sig; otillbörligt syfte bara för det styrkta hindret', async () => {
    for (const [patch, gaps] of [
      [{ complaint: 'unanswered' }, 'C05_klagomal_obesvarat'],
      [{ resolution: 'pending' }, 'C05_tvistlosning_pagar'],
      [{ complaint: 'unanswered', resolution: 'pending' }, 'C05_klagomal_obesvarat,C05_tvistlosning_pagar'],
      [{ complaint: 'unanswered', resolution: 'pending', complaint_abuse_established: true }, 'C05_tvistlosning_pagar'],
      [{ complaint: 'unanswered', resolution: 'pending', resolution_abuse_established: true }, 'C05_klagomal_obesvarat'],
    ] as const) {
      await complaintReview(contractA, '2027-01-04', patch)
      await expect(register(C05_AT, { review: false })).rejects.toThrow(blocked(gaps))
      await nothingWritten()
    }
    const reviewId = await complaintReview(contractA, '2027-01-04', { complaint: 'unanswered', resolution: 'pending',
      complaint_abuse_established: true, resolution_abuse_established: true })
    const result = await register(C05_AT, { review: false })
    expect(result.event).toMatchObject({ event_type: 'supplier_termination_withdrawal',
      metadata: { ground: GROUND, complaintReviewId: reviewId, complaintRule: 'C05' } })
    const [event] = await events()
    expect(event.metadata).toMatchObject({ ground: GROUND, complaintReviewId: reviewId, complaintRule: 'C05' })
  }, 30_000)

  it('en omständighet utan samband med klagomålet spärras inte; prövningen ska gälla just den omständigheten', async () => {
    // Prövningen gäller klagomålet om fakturan, inte flytten som uppsägningen grundas på.
    await complaintReview(contractA, '2027-01-04', { matter: 'Faktura F-9', complaint: 'unanswered' })
    await expect(register(C05_AT, { review: false })).rejects.toThrow(blocked('C05_provning_avser_annan_omstandighet'))
    await expect(register({ ...C05_AT, ground: 'Faktura F-9' }, { review: false })).rejects.toThrow(blocked('C05_klagomal_obesvarat'))
    await nothingWritten()
    // Prövning av flytten: inget klagomål eller tvist om den omständigheten.
    await complaintReview(contractA, '2027-01-04')
    await expect(register(C05_AT, { review: false })).resolves.toMatchObject({ result: 'created' })
  }, 30_000)

  it('som för Z08H: fordran eller kundärende som ändrats efter prövningen spärrar tills en ny prövning gjorts', async () => {
    const clean = 'DELETE FROM invoice_export_items; DELETE FROM customer_invoices; DELETE FROM customer_case_events; DELETE FROM customer_cases'
    const caseId = (await db().query<{ id: string }>(`INSERT INTO customer_cases (company_id, customer_id, created_at, updated_at)
      VALUES ($1,$2,now() - interval '1 day',now() - interval '1 day') RETURNING id`, [companyA, customerA])).rows[0].id
    try {
      for (const [change, gap] of [
        [`INSERT INTO invoice_export_items (company_id, customer_id, customer_contract_id, status, provider_status) VALUES ('${companyA}','${customerA}','${contractA}','sent','cancelled')`, 'betalningsstatus_andrad_efter_provning'],
        [`INSERT INTO customer_invoices (company_id, customer_id, contract_id, status) VALUES ('${companyA}','${customerA}','${contractA}','paid')`, 'betalningsstatus_andrad_efter_provning'],
        [`INSERT INTO customer_cases (company_id, customer_id) VALUES ('${companyA}','${customerA}')`, 'kundarende_efter_provning'],
        [`UPDATE customer_cases SET updated_at = clock_timestamp() WHERE id = '${caseId}'`, 'kundarende_efter_provning'],
        [`INSERT INTO customer_case_events (company_id, customer_case_id, customer_id, message) VALUES ('${companyA}','${caseId}','${customerA}','nytt klagomål')`, 'kundarende_efter_provning'],
        [`INSERT INTO audit_logs (company_id, entity_type, entity_id, action) VALUES ('${companyA}','customer_cases','${caseId}','customer_cases_update')`, 'kundarende_efter_provning'],
      ] as const) {
        await complaintReview(contractA, '2027-01-04')
        await db().exec(change)
        await expect(register(C05_AT, { review: false })).rejects.toThrow(blocked(gap))
        await nothingWritten()
        await new Promise(resolve => setTimeout(resolve, 5))
        await db().exec(`UPDATE customer_cases SET updated_at = now() - interval '1 day', created_at = now() - interval '1 day'`)
        await db().exec(`DELETE FROM audit_logs WHERE entity_type = 'customer_cases'`)
      }
      // Annat avtals eller annat bolags fordran räknas inte; en ny prövning efter ändringarna släpper.
      await db().exec(`DELETE FROM invoice_export_items; DELETE FROM customer_invoices; DELETE FROM customer_case_events;
        INSERT INTO invoice_export_items (company_id, customer_id, customer_contract_id, status, provider_status) VALUES
          ('${companyA}','${customerA}','${contractOther}','sent','paid'), ('${companyB}','${customerA}','${contractA}','sent','paid')`)
      await new Promise(resolve => setTimeout(resolve, 5))
      await complaintReview(contractA, '2027-01-04')
      await expect(register(C05_AT, { review: false })).resolves.toMatchObject({ result: 'created' })
    } finally { await db().exec(clean); await db().exec(`DELETE FROM audit_logs WHERE entity_type = 'customer_cases'`) }
  }, 30_000)

  it('en ändring med exakt samma tidpunkt som prövningen spärrar tills en ny prövning gjorts', async () => {
    const clean = `DELETE FROM invoice_export_items; DELETE FROM customer_invoices; DELETE FROM customer_case_events; DELETE FROM customer_cases;
      DELETE FROM audit_logs WHERE entity_type = 'customer_cases'`
    const same = `(SELECT created_at FROM customer_disconnection_reviews WHERE superseded_at IS NULL AND contract_id = '${contractA}')`
    const caseId = '00000000-0000-4000-8000-000000000077'
    const oldCase = `INSERT INTO customer_cases (id, company_id, customer_id, created_at, updated_at) VALUES ('${caseId}','${companyA}','${customerA}',now() - interval '1 day',now() - interval '1 day')`
    try {
      for (const [change, gap] of [
        [`INSERT INTO invoice_export_items (company_id, customer_id, customer_contract_id, status, provider_status, updated_at) VALUES ('${companyA}','${customerA}','${contractA}','sent','cancelled',${same})`, 'betalningsstatus_andrad_efter_provning'],
        [`INSERT INTO customer_invoices (company_id, customer_id, contract_id, status, updated_at) VALUES ('${companyA}','${customerA}','${contractA}','paid',${same})`, 'betalningsstatus_andrad_efter_provning'],
        [`INSERT INTO customer_cases (company_id, customer_id, created_at, updated_at) VALUES ('${companyA}','${customerA}',${same},now() - interval '1 day')`, 'kundarende_efter_provning'],
        [`INSERT INTO customer_cases (company_id, customer_id, created_at, updated_at) VALUES ('${companyA}','${customerA}',now() - interval '1 day',${same})`, 'kundarende_efter_provning'],
        [`${oldCase}; INSERT INTO customer_case_events (company_id, customer_case_id, customer_id, message, created_at) VALUES ('${companyA}','${caseId}','${customerA}','nytt klagomål',${same})`, 'kundarende_efter_provning'],
        [`${oldCase}; INSERT INTO audit_logs (company_id, entity_type, entity_id, action, created_at) VALUES ('${companyA}','customer_cases','${caseId}','customer_cases_update',${same})`, 'kundarende_efter_provning'],
      ] as const) {
        await complaintReview(contractA, '2027-01-04')
        await db().exec(change)
        await expect(register(C05_AT, { review: false }), change).rejects.toThrow(blocked(gap))
        await nothingWritten()
        await db().exec(clean)
      }
      await db().exec(`INSERT INTO customer_invoices (company_id, customer_id, contract_id, status, updated_at) VALUES ('${companyA}','${customerA}','${contractA}','paid',clock_timestamp())`)
      await new Promise(resolve => setTimeout(resolve, 5))
      await complaintReview(contractA, '2027-01-04')
      await expect(register(C05_AT, { review: false })).resolves.toMatchObject({ result: 'created' })
    } finally { await db().exec(clean) }
  }, 30_000)

  it('avslut med leverantören som initiativtagare kräver registrerad leverantörsuppsägning; kund och byte spärras inte', async () => {
    const terminated = (contract: string, company: string, endedBy: unknown) => db().query(`INSERT INTO customer_contract_events
      (company_id, customer_contract_id, customer_id, event_type, metadata) VALUES ($1,$2,$3,'terminated',$4)`,
      [company, contract, customerA, endedBy === undefined ? {} : { ended_by: endedBy }])
    await expect(terminated(contractA, companyA, 'supplier')).rejects.toThrow('contract_terminated_by_supplier_requires_termination')
    for (const value of ['Supplier', '', null, 'grid_owner']) {
      await expect(terminated(contractA, companyA, value)).rejects.toThrow('contract_terminated_initiator_invalid')
    }
    expect(await events()).toEqual([])
    await terminated(contractA, companyA, 'customer')
    await terminated(contractA, companyA, 'switch')
    await terminated(contractA, companyA, undefined)
    // En registrerad uppsägning i ett annat avtal räcker inte.
    await register({ ...R10, customerContractId: contractOther })
    await expect(terminated(contractA, companyA, 'supplier')).rejects.toThrow('contract_terminated_by_supplier_requires_termination')
    // En senare ändring till leverantör prövas på samma sätt.
    await expect(db().query(`UPDATE customer_contract_events SET metadata = '{"ended_by":"supplier"}' WHERE customer_contract_id=$1
      AND metadata->>'ended_by' = 'customer'`, [contractA])).rejects.toThrow('contract_terminated_by_supplier_requires_termination')
    await register(R10)
    await terminated(contractA, companyA, 'supplier')
    expect((await events()).filter(e => e.event_type === 'terminated').map(e => String((e.metadata as Row).ended_by ?? '-')).sort())
      .toEqual(['-', 'customer', 'supplier', 'switch'])
  }, 30_000)

  it('en användares egen session kan inte skapa eller ändra den registrerade uppsägningen', async () => {
    const event = 'supplier_termination_withdrawal'
    // Tabellens verkliga skrivregel för bolagets personal, här öppen för alla så att bara spärren svarar.
    await db().exec(`ALTER TABLE customer_contract_events ENABLE ROW LEVEL SECURITY; GRANT USAGE ON SCHEMA public TO authenticated; GRANT SELECT, INSERT, UPDATE ON customer_contract_events TO authenticated;
      CREATE POLICY test_open ON customer_contract_events TO authenticated USING (true) WITH CHECK (true)`)
    const own = async (sql: string, args: unknown[]) => {
      await db().exec('SET ROLE authenticated')
      try { return (await db().query(sql, args)).affectedRows } finally { await db().exec('RESET ROLE') }
    }
    try {
      const insert = (type: string) => own(`INSERT INTO customer_contract_events (company_id, customer_contract_id, customer_id, event_type) VALUES ($1,$2,$3,$4)`, [companyA, contractA, customerA, type])
      await expect(insert(event)).rejects.toThrow('row-level security policy')
      expect(await insert('note')).toBe(1)
      await expect(own(`UPDATE customer_contract_events SET event_type = $1`, [event])).rejects.toThrow('row-level security policy')
      await register(R10)
      expect(await own(`UPDATE customer_contract_events SET customer_contract_id = $1 WHERE event_type = $2`, [contractOther, event])).toBe(0)
      expect((await events()).filter(row => row.event_type === event)).toMatchObject([{ customer_contract_id: contractA }])
    } finally {
      await db().exec(`DROP POLICY test_open ON customer_contract_events; ALTER TABLE customer_contract_events DISABLE ROW LEVEL SECURITY; REVOKE ALL ON customer_contract_events FROM authenticated`)
    }
  }, 30_000)

  it('årsgränsen: C01 för uppsägning 31 december, C05 från svensk midnatt', async () => {
    await complaintReview(contractA, '2026-12-31', { resolution: 'pending' })
    const lastC01 = { terminatedAt: '2026-12-31T23:59:59+01:00', registeredAt: '2027-01-01T00:00:01+01:00' }
    await expect(register(lastC01, { review: false })).rejects.toThrow(blocked('C01_tvistlosning_pagar'))
    // Samma prövning gäller inte uppsägning 1 januari: annan dag och regel.
    await expect(register({ terminatedAt: '2027-01-01T00:00:00+01:00', registeredAt: '2027-01-01T00:00:01+01:00' }, { review: false }))
      .rejects.toThrow(blocked('C05_provning_avser_annan_atgardsdag'))
    await complaintReview(contractA, '2026-12-31')
    await register(lastC01, { review: false })
    expect((await events())[0].metadata).toMatchObject({ complaintRule: 'C01', ground: GROUND })
  }, 30_000)

  it('formulärvägen skickar omständigheten; utan den eller med spärr skrivs inget', async () => {
    const base = { companyId: companyA, customerContractId: contractA, customerId: customerA, actorUserId: actor,
      eventType: 'supplier_termination_withdrawal' as const, happenedAt: '2027-01-04T09:00:00+01:00' }
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-04T09:05:00+01:00') })
    await expect(addCustomerContractEvent({ ...base, metadata: { termination_kind: 'other' } })).rejects.toThrow(/supplier_termination_ground_required/)
    await complaintReview(contractA, '2027-01-04', { complaint: 'unanswered' })
    await expect(addCustomerContractEvent({ ...base, metadata: { termination_ground: GROUND, termination_kind: 'other' } })).rejects.toThrow(blocked('C05_klagomal_obesvarat'))
    await nothingWritten()
    await complaintReview(contractA, '2027-01-04', { complaint: 'answered' })
    await expect(addCustomerContractEvent({ ...base, metadata: { termination_ground: GROUND, termination_kind: 'other' } }))
      .resolves.toMatchObject({ event_type: 'supplier_termination_withdrawal' })
  }, 30_000)

  it('service_role når inte längre uppsägningen utan spärr', async () => {
    const result = await rpc('gridex_record_supplier_termination_withdrawal_v1', {
      p_company_id: companyA, p_customer_contract_id: contractA, p_customer_id: customerA,
      p_terminated_at: C05_AT.terminatedAt, p_registered_at: C05_AT.registeredAt, p_due_at: null, p_rule_id: null,
      p_edition_hash: null, p_period_from: null, p_period_mode: null, p_supply_end_on: null, p_note: null, p_actor_user_id: actor,
    })
    expect(result.error?.message).toMatch(/permission denied/)
    // SV.07: v2 frågade inte efter slaget av uppsägning.
    const v2 = await rpc('gridex_record_supplier_termination_withdrawal_v2', {
      p_company_id: companyA, p_customer_contract_id: contractA, p_customer_id: customerA,
      p_terminated_at: C05_AT.terminatedAt, p_registered_at: C05_AT.registeredAt, p_due_at: null, p_rule_id: null,
      p_edition_hash: null, p_period_from: null, p_period_mode: null, p_supply_end_on: null, p_note: null, p_ground: GROUND, p_actor_user_id: actor,
    })
    expect(v2.error?.message).toMatch(/permission denied/)
    await nothingWritten()
  }, 30_000)
})

describe('behörighet', () => {
  it('funktionerna kan inte anropas av authenticated eller anon', async () => {
    for (const role of ['authenticated', 'anon']) {
      for (const statement of [
        `SELECT public.gridex_record_supplier_termination_withdrawal_v1($1,$2,$1,now(),now(),NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)`,
        `SELECT public.gridex_record_supplier_termination_withdrawal_v2($1,$2,$1,now(),now(),NULL,NULL,NULL,NULL,NULL,NULL,NULL,'x',NULL)`,
        `SELECT public.gridex_complaint_block_gaps_v1($1,$2,$2,$2,current_date,'x')`,
        `SELECT public.gridex_complete_termination_grid_notice_v2($1,$2,now(),'x','y','1',NULL,now())`,
        `SELECT public.gridex_approve_grid_owner_termination_notice_channel_v1($1,'email','natagare@example.test','bevis',$2)`,
        `SELECT public.gridex_revoke_grid_owner_termination_notice_channel_v1($1,$2,$2)`,
        `INSERT INTO public.grid_owner_termination_notice_channels (grid_owner_id, channel_type, address, evidence_reference, approved_by, approved_at)
          VALUES ($1,'email','natagare@example.test','bevis',$2,now())`,
      ]) {
        await db().exec(`BEGIN;SET LOCAL ROLE ${role}`)
        await expect(db().query(statement, [companyA, contractA])).rejects.toThrow(/permission denied/)
        await db().exec('ROLLBACK')
      }
    }
  })

  it('stänger de gamla registrerings- och kvittovägarna som ankrade i registreringen', async () => {
    await db().exec('BEGIN;SET LOCAL ROLE service_role')
    await expect(db().query(`SELECT public.gridex_record_termination_grid_notice_task_v1($1,$2,now(),now(),'UPPSAGNING-ANMALAN-FRIST',repeat('a',64),'2027-01-01','manuell','terminated')`, [companyA, contractA]))
      .rejects.toThrow(/permission denied/)
    await db().exec('ROLLBACK')
    expect(await tasks()).toEqual([])
  })
})

describe('T26-kanal: bara en kontaktväg som godkänts för nätägaren', () => {
  beforeEach(async () => { await db().exec('DELETE FROM grid_owner_termination_notice_channels') })
  const approve = (overrides: Partial<Parameters<typeof approveGridOwnerTerminationNoticeChannel>[0]> = {}) =>
    approveGridOwnerTerminationNoticeChannel({
      gridOwnerId: ownerA, channelType: 'email', address: 'anmalan@natagare-a.example.test',
      evidenceReference: 'Avtal NA-2026-17 bilaga 3', actorUserId: platformAdmin, ...overrides,
    })
  const openTask = async () => (await tasks())[0]

  // SV.07, NY.47: annan uppsägning anmäls skriftligt, så Ediel är ingen kontaktväg. Kontaktvägen är ett id, aldrig fri text.
  it.each(['Ediel', 'E-post', 'anmalan@natagare-a.example.test', 'Portal', uid(999)])('avvisar kanal %s som inte är godkänd', async (channelId) => {
    const { taskId } = await register(R10)
    await expect(completeGridTerminationNotice(receiptFor(taskId!, { channelId })))
      .rejects.toThrow(/termination_notice_channel_not_approved|invalid input syntax for type uuid/)
    expect(await openTask()).toMatchObject({ status: 'open', priority: 'urgent' })
    expect((await openTask()).metadata).not.toHaveProperty('notifiedAt')
  })

  it('godtar en godkänd e-postkanal för nätägare A, men inte för en annan nätägare', async () => {
    const approved = await approve()
    expect(approved).toMatchObject({ result: 'created', channel: { grid_owner_id: ownerA, channel_type: 'email', approved_by: platformAdmin, revoked_at: null } })
    // Godkännandets tid sätts av databasen, inte av anroparen.
    expect(Date.parse(approved.channel.approved_at)).toBeLessThanOrEqual(Date.now() + 1000)
    // Upprepat godkännande ger samma kanal.
    await expect(approve()).resolves.toMatchObject({ result: 'existing', channel: { id: approved.channel.id } })

    const other = await register({ ...R10, customerContractId: contractOther })
    await expect(completeGridTerminationNotice(receiptFor(other.taskId!, { channelId: approved.channel.id, recipientEdielId: OTHER_EDIEL })))
      .rejects.toThrow(/termination_notice_channel_not_approved/)

    const own = await register(R10)
    await expect(completeGridTerminationNotice(receiptFor(own.taskId!, { channelId: approved.channel.id }))).resolves.toMatchObject({ onTime: true })
    const closed = (await tasks()).find((task) => task.id === own.taskId)!
    expect(closed).toMatchObject({ status: 'completed', metadata: {
      channel: 'email', channelId: approved.channel.id, channelAddress: 'anmalan@natagare-a.example.test',
      channelEvidenceReference: 'Avtal NA-2026-17 bilaga 3', channelApprovedBy: platformAdmin, recipientEdielId: OWNER_A_EDIEL,
    } })
    expect((await tasks()).find((task) => task.id === other.taskId)).toMatchObject({ status: 'open' })
    // Sidan erbjuder bara nätägarens egna, gällande kanaler.
    expect((await listTerminationNoticeChannels([ownerA, ownerOther])).map((row) => [row.grid_owner_id, row.id]))
      .toEqual([[ownerA, approved.channel.id]])
  })

  it('godtar inte en kanal som godkändes efter anmälningstiden eller återkallades före den', async () => {
    const { rows: [late] } = await db().query<Row>(`INSERT INTO grid_owner_termination_notice_channels
      (grid_owner_id, channel_type, address, evidence_reference, approved_by, approved_at)
      VALUES ($1,'portal','https://portal.natagare-a.example.test','Beslut 2027-01-03',$2,'2027-01-03T00:00:00+01:00') RETURNING id`, [ownerA, platformAdmin])
    const { taskId } = await register(R10)
    // Anmälan 23.59 lördag; godkännandet kom 00.00 söndag.
    await expect(completeGridTerminationNotice(receiptFor(taskId!, { channelId: String(late.id) })))
      .rejects.toThrow(/termination_notice_channel_not_approved/)
    // Samma kanal godtas för en anmälan efter godkännandet (registrerad som sen).
    await expect(completeGridTerminationNotice(receiptFor(taskId!, {
      channelId: String(late.id), notifiedAt: '2027-01-03T00:05:00+01:00', recordedAt: '2027-01-03T00:20:00+01:00',
    }))).resolves.toMatchObject({ onTime: false })

    await db().exec('DELETE FROM customer_operation_tasks; DELETE FROM customer_contract_events')
    const revoked = await approve({ address: 'gammal@natagare-a.example.test' })
    // Återkallelsen är bunden till nätägaren: fel nätägare ändrar ingenting.
    await expect(revokeGridOwnerTerminationNoticeChannel({ gridOwnerId: ownerOther, channelId: revoked.channel.id, actorUserId: platformAdmin }))
      .rejects.toThrow(/termination_notice_channel_not_found/)
    await expect(revokeGridOwnerTerminationNoticeChannel({ gridOwnerId: ownerA, channelId: revoked.channel.id, actorUserId: platformAdmin }))
      .resolves.toMatchObject({ id: revoked.channel.id, revoked_by: platformAdmin })
    const again = await register(R10)
    await expect(completeGridTerminationNotice(receiptFor(again.taskId!, { channelId: revoked.channel.id })))
      .rejects.toThrow(/termination_notice_channel_not_approved/)
    expect(await listTerminationNoticeChannels([ownerA])).toEqual([expect.objectContaining({ id: String(late.id) })])
  })

  it('avvisar fortfarande interna köbesked, även med en godkänd kanal', async () => {
    const approved = await approve()
    const { taskId } = await register(R10)
    await expect(completeGridTerminationNotice(receiptFor(taskId!, { channelId: approved.channel.id, receiptReference: 'Anmälan köad i utkorgen' })))
      .rejects.toThrow(/termination_notice_internal_queue/)
    // Ett internt köbesked kan inte heller godkännas som kanal.
    await expect(approve({ channelType: 'other', address: 'Intern kö för nätanmälan' })).rejects.toThrow(/termination_notice_channel_invalid/)
    expect(await openTask()).toMatchObject({ status: 'open' })
  })

  it('avvisar annat bolag och en kanal som godkänts för ett annat bolags nätägare', async () => {
    const privateB = await approve({ gridOwnerId: ownerPrivateB, address: 'anmalan@natagare-b.example.test' })
    const { taskId } = await register(R10)
    await expect(completeGridTerminationNotice(receiptFor(taskId!, { channelId: privateB.channel.id })))
      .rejects.toThrow(/termination_notice_channel_not_approved/)
    const ownA = await approve()
    await expect(completeGridTerminationNotice(receiptFor(taskId!, { companyId: companyB, channelId: ownA.channel.id })))
      .rejects.toThrow(/termination_notice_task_not_in_company/)
    expect(await openTask()).toMatchObject({ status: 'open', company_id: companyA })
  })

  it('kräver plattformsadministratör, känd nätägare, kontrollerad typ, adress och bevis för godkännande', async () => {
    await expect(approve({ actorUserId: actor })).rejects.toThrow(/termination_notice_channel_approval_forbidden/)
    await expect(approve({ actorUserId: null as unknown as string })).rejects.toThrow(/termination_notice_channel_approval_forbidden/)
    await expect(approve({ gridOwnerId: uid(998) })).rejects.toThrow(/termination_notice_channel_grid_owner_unknown/)
    await expect(approve({ channelType: 'ediel' as 'email' })).rejects.toThrow(/termination_notice_channel_invalid/)
    await expect(approve({ address: 'inte en adress' })).rejects.toThrow(/termination_notice_channel_invalid/)
    await expect(approve({ evidenceReference: '  ' })).rejects.toThrow(/termination_notice_channel_invalid/)
    const approved = await approve()
    await expect(revokeGridOwnerTerminationNoticeChannel({ gridOwnerId: ownerA, channelId: approved.channel.id, actorUserId: actor }))
      .rejects.toThrow(/termination_notice_channel_approval_forbidden/)
    expect((await db().query(`SELECT count(*)::int n FROM grid_owner_termination_notice_channels`)).rows).toEqual([{ n: 1 }])
  })

  it('service_role kan inte skriva eller ändra godkännanden direkt, bara via funktionerna', async () => {
    const approved = await approve()
    for (const statement of [
      `INSERT INTO public.grid_owner_termination_notice_channels (grid_owner_id, channel_type, address, evidence_reference, approved_by, approved_at)
        VALUES ($1,'email','x@natagare.example.test','bevis',$2,'2020-01-01')`,
      `UPDATE public.grid_owner_termination_notice_channels SET approved_at = '2020-01-01' WHERE grid_owner_id = $1 AND approved_by = $2`,
      `DELETE FROM public.grid_owner_termination_notice_channels WHERE grid_owner_id = $1 AND approved_by = $2`,
    ]) {
      await db().exec('BEGIN;SET LOCAL ROLE service_role')
      await expect(db().query(statement, [ownerA, platformAdmin])).rejects.toThrow(/permission denied/)
      await db().exec('ROLLBACK')
    }
    expect((await listTerminationNoticeChannels([ownerA])).map((row) => row.id)).toEqual([approved.channel.id])
  })
})
