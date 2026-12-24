// r4456: F02, PV.02, PV.03, NY.02
// Väntan på Z02 avslutas av ett negativt APERAK. Provet kör den nya migreringen i PGlite
// ovanpå de verkliga funktionerna ur schemafångsten (kvittensernas trådläsning, väntan och
// dess upplösning). Bara tabellerna och behörighetsfrågan är förenklade. All data är påhittad.
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const MIGRATION = 'supabase/migrations/20261230400000_z01_negative_aperak_ends_z02_wait.sql'
const NEXT_STEP = 'Kontakta kunden, rätta uppgifterna och sänd en ny Z01.'
const schema = readFileSync('supabase/schema.sql', 'utf8')
function captured(signature: string) {
  const start = schema.indexOf(`CREATE FUNCTION ${signature}(`)
  if (start < 0) throw new Error(`schema function missing: ${signature}`)
  return schema.slice(start, schema.indexOf('\n--\n-- Name: ', start))
}
const REAL_FUNCTIONS = [
  'gridex_received_sources.wire_tokens_bounded_v1', 'gridex_received_sources.closure_wire_tokens_v2',
  'gridex_received_sources.z02_core_wire_v1', 'gridex_utilts_binding.wire_tokens_v1', 'gridex_ack_authority.wire_v1',
  'gridex_ack_authority.source_match_v1', 'gridex_ack_authority.prodat_physical_scope_key_v1',
  'gridex_ack_authority.prodat_physical_source_objects_v1', 'gridex_ack_authority.prodat_physical_scoped_outcomes_v1',
  'gridex_ack_authority.prodat_physical_outcomes_v1', 'gridex_business_expectations.applied_source_v1',
  'gridex_business_expectations.mutate_v1', 'gridex_business_expectations.reconcile_v1',
  'gridex_business_expectations.reconcile_before_supply_rescission_v1',
]
const sha = (value: string) => createHash('sha256').update(value).digest('hex')
const actor = randomUUID()
let db: PGlite

beforeEach(async () => {
  db = new PGlite()
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA gridex_ack_authority; CREATE SCHEMA gridex_business_expectations; CREATE SCHEMA gridex_received_sources;
    CREATE SCHEMA gridex_utilts_binding; CREATE SCHEMA gridex_supply_rescission; CREATE SCHEMA gridex_ediel_transport;
    CREATE TABLE public.ediel_messages(id uuid PRIMARY KEY,company_id uuid,environment text,direction text,message_standard text DEFAULT 'edifact',
      message_family text,message_code text,raw_payload text,immutable_payload_hash text,immutable_rendered_at timestamptz,source_operation_id text,operation_id uuid);
    CREATE TABLE public.user_profiles(id uuid PRIMARY KEY,user_status text);
    CREATE TABLE public.company_memberships(company_id uuid,user_id uuid,status text,is_active boolean,accepted_at timestamptz);
    CREATE FUNCTION public.gridex_actor_has_company_permission(uuid,uuid,text) RETURNS boolean LANGUAGE sql AS 'SELECT true';
    CREATE TABLE gridex_ediel_transport.attempts(id uuid,message_id uuid,company_id uuid,environment text,classification text,observed_at timestamptz,entered_at timestamptz,binding jsonb);
    CREATE TABLE gridex_supply_rescission.end_receipts(source_message_id uuid);
    CREATE TABLE gridex_ack_authority.source_correlations(ack_message_id uuid PRIMARY KEY,source_message_id uuid,company_id uuid,environment text,
      ack_payload_hash text,source_payload_hash text,ack_family text,ack_outcome text,ack_scope text,correlated_at timestamptz DEFAULT clock_timestamp(),actor_user_id uuid);
    CREATE TABLE gridex_ack_authority.scope_outcomes(source_message_id uuid,ack_family text,ack_scope text,source_reference text,ack_message_id uuid,outcome text,
      PRIMARY KEY(source_message_id,ack_family,ack_scope,source_reference));
    CREATE TABLE public.ediel_business_expectations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),company_id uuid,environment text,source_message_id uuid,source_operation_id text,
      expected_family text,expected_code text,expected_subtype text,due_at timestamptz,status text DEFAULT 'pending'
        CHECK(status IN ('pending','fulfilled','rejected','timeout','manual_review','cancelled')),
      fulfilled_by_message_id uuid,metadata jsonb DEFAULT '{}',created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
    CREATE TABLE gridex_business_expectations.bindings(expectation_id uuid,company_id uuid,environment text,source_message_id uuid,transport_attempt_id uuid,
      dispatch_attempt_id uuid,source_payload_hash text,observed_at timestamptz,plan jsonb);
    CREATE TABLE gridex_received_sources.z02_core_applications(source_message_id uuid,company_id uuid,environment text,source_payload_hash text,
      originating_z01_message_id uuid,request_id uuid,object_id text,identity_agency text,applied_at timestamptz DEFAULT clock_timestamp());
    CREATE TABLE gridex_received_sources.permission_transitions(source_message_id uuid,company_id uuid,qualified_original_message_id uuid,
      qualified_expected_message_code text,resulting_state jsonb,payload_hash text,applied_at timestamptz);
    CREATE TABLE public.customer_info_requests(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),company_id uuid,customer_id uuid,site_id uuid,metering_point_id uuid,ediel_message_id uuid,status text,
      blocker_code text,blocker_reason text,blocker_details jsonb DEFAULT '{}',next_required_action text,response_ediel_message_id uuid,updated_by uuid,updated_at timestamptz DEFAULT now());
    CREATE TABLE public.customer_info_request_events(id uuid DEFAULT gen_random_uuid(),company_id uuid,customer_info_request_id uuid,customer_id uuid,event_type text,
      message text,payload jsonb,created_by uuid,created_at timestamptz DEFAULT now());
    CREATE TABLE public.customer_operation_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),company_id uuid,customer_id uuid,job_type text,status text,payload jsonb DEFAULT '{}',request_snapshot jsonb,
      result jsonb,last_error text,created_by uuid,updated_at timestamptz);
    CREATE TABLE public.customer_sites(id uuid PRIMARY KEY,company_id uuid,customer_id uuid,facility_id text,normalized_facility_id text);
    CREATE TABLE public.customer_operation_tasks(id uuid DEFAULT gen_random_uuid(),company_id uuid,customer_id uuid,site_id uuid,metering_point_id uuid,task_type text,status text,
      priority text,title text,description text,metadata jsonb,created_by uuid,updated_by uuid);
    ALTER TABLE gridex_received_sources.z02_core_applications ADD COLUMN customer_id uuid,ADD COLUMN site_id uuid,ADD COLUMN result jsonb;
    CREATE TABLE gridex_received_sources.sources(source_message_id uuid,company_id uuid,environment text,message_code text,raw_payload text,payload_hash text);
    CREATE SCHEMA gridex_ediel_inbound_context; CREATE SCHEMA gridex_ediel_source_rules;
    CREATE FUNCTION gridex_ediel_inbound_context.require_v1(uuid,uuid) RETURNS jsonb LANGUAGE sql AS 'SELECT ''{}''::jsonb';
    CREATE FUNCTION gridex_ediel_source_rules.require_v1(uuid,uuid) RETURNS jsonb LANGUAGE sql AS 'SELECT ''{}''::jsonb';
    CREATE FUNCTION gridex_received_sources.require_prodat_application_objects_v1(uuid,uuid) RETURNS jsonb LANGUAGE sql AS 'SELECT ''{"headerDecision":"accepted","objects":[{}]}''::jsonb';
    CREATE FUNCTION gridex_received_sources.prodat_application_object_accepted_v1(uuid,uuid,uuid,jsonb) RETURNS boolean LANGUAGE sql AS 'SELECT true';
    -- Den ersätter själva införandet: svaret visar bara att spärren släppte igenom Z02.
    CREATE FUNCTION gridex_received_sources.gridex_apply_exact_z02_core_before_current_source_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid) RETURNS jsonb LANGUAGE sql AS 'SELECT ''{"ok":true}''::jsonb';
    -- Den ersätter de senare kontrollerna i jobbet, som flyttar ärendet till granskning när de faller.
    CREATE FUNCTION public.later_z02_gate() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN
      IF NEW.job_type=''apply_inbound_grid_owner_response'' AND NEW.status IN (''queued'',''running'') THEN
       UPDATE public.customer_info_requests SET status=''manual_review_required'' WHERE id=(NEW.payload->>''customer_info_request_id'')::uuid AND company_id=NEW.company_id; END IF;
      RETURN NEW; END';
    CREATE TRIGGER trg_customer_operation_job_z02_correlation BEFORE INSERT OR UPDATE ON public.customer_operation_jobs FOR EACH ROW EXECUTE FUNCTION public.later_z02_gate();
    SET check_function_bodies=off;
    -- Z08-grenens funktioner måste finnas för att Z01-grenen ska kunna planeras, men får aldrig anropas här.
    CREATE FUNCTION gridex_supply_rescission.sender_v1(uuid,uuid) RETURNS boolean LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''z08_only''; END';
    CREATE FUNCTION gridex_supply_rescission.outbound_required_v1(text) RETURNS boolean LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''z08_only''; END';
    CREATE FUNCTION gridex_supply_rescission.require_recorded_outbound_source_current_v1(public.ediel_messages) RETURNS void LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''z08_only''; END';
    CREATE FUNCTION gridex_supply_rescission.recorded_end_current_v1(uuid,uuid) RETURNS boolean LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''z08_only''; END';
    CREATE FUNCTION gridex_ediel_transport.accepted_source_basis_v1(public.ediel_messages) RETURNS jsonb LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''z08_only''; END';
    ${REAL_FUNCTIONS.map(captured).join('\n')}
    CREATE TRIGGER expectation_z02_applied AFTER INSERT ON gridex_received_sources.z02_core_applications FOR EACH ROW EXECUTE FUNCTION gridex_business_expectations.applied_source_v1();
    SET check_function_bodies=on;`)
  await db.query('INSERT INTO public.user_profiles VALUES($1,$2)', [actor, 'active'])
  await db.exec(readFileSync(MIGRATION, 'utf8'))
}, 60_000)
afterEach(async () => { await db.close() })

type Point = { id: string; li: string }
type Sent = { company: string; environment: string; id: string; request: string; customer: string; document: string; raw: string; points: Point[] }
const ONE: Point = { id: '735000000000000011', li: 'LI-1' }, TWO: Point = { id: '735000000000000028', li: 'LI-2' }

function z01Wire(document: string, points: Point[]) {
  const body = [`BGM+Z01+${document}+9+AB`, 'DTM+137:202610011000:203', 'NAD+FR+11111:160:SVK', 'NAD+DO+22222:160:SVK',
    ...points.flatMap((point, index) => [`LIN+${index + 1}++${point.id}:::9`, `RFF+LI:${point.li}`])]
  return `UNA:+.? 'UNB+UNOC:3+11111:14+22222:14+261001:1000+I${document}++23-DDQ-PRODAT'UNH+1+PRODAT:D:96A:UN:E2SE6B'${body.join("'")}'UNT+${body.length + 2}+1'UNZ+1+I${document}'`
}
type Answer = Point & { code: string; field?: string }
function aperakWire(sent: Pick<Sent, 'document'>, answers: Answer[], options: { whole?: boolean; acw?: string[] } = {}) {
  const body = [`BGM+++${options.whole ? '27' : '34'}`, 'DTM+137:202610011012:203', ...(options.acw ?? [sent.document]).map(acw => `RFF+ACW:${acw}`),
    'NAD+FR+22222:160:SVK', 'NAD+DO+11111:160:SVK',
    ...answers.flatMap(answer => [`ERC+${answer.code}::260`, answer.field ? `FTX+AAO++${answer.field}::260+text` : 'FTX+AAO+++OK', ...(options.whole ? [] : [`RFF+Z07:${answer.id}`, `RFF+LI:${answer.li}`])])]
  const reference = randomUUID().replaceAll('-', '').slice(0, 12)
  return `UNA:+.? 'UNB+UNOC:3+22222:14+11111:14+261001:1012+${reference}++23-DDQ-PRODAT'UNH+1+APERAK:D:96A:UN:E2SE6A'${body.join("'")}'UNT+${body.length + 2}+1'UNZ+1+${reference}'`
}

/** En Z01 som nätföretagets server tog emot för 12 minuter sedan, registrerad med den verkliga funktionen. */
async function sentZ01(input: { company?: string; environment?: string; points?: Point[]; status?: string; blocker?: string; document?: string } = {}): Promise<Sent> {
  const company = input.company ?? randomUUID(), environment = input.environment ?? 'production', id = randomUUID(), customer = randomUUID()
  const document = input.document ?? `DOC${id.slice(0, 8)}`, points = input.points ?? [ONE], raw = z01Wire(document, points)
  await db.query(`INSERT INTO public.company_memberships SELECT $1,$2,'active',true,now() WHERE NOT EXISTS(SELECT FROM public.company_memberships WHERE company_id=$1)`, [company, actor])
  await db.query(`INSERT INTO public.ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,immutable_payload_hash,immutable_rendered_at)
    VALUES($1,$2,$3,'outbound','PRODAT','Z01',$4,$5,now())`, [id, company, environment, raw, sha(raw)])
  const plan = { version: 1, sourceCode: 'Z01', expectedFamily: 'PRODAT', expectedCode: 'Z02', anchor: 'actual_accepted_smtp_observed_at', remoteReceiptKnown: false,
    timerKind: 'internal_sender_watch', timerRuleId: 'test', offset: 30, unit: 'minutes', deadlineSource: {}, policy: { sourceTrace: [], guideRevision: 'test', referenceDate: '2026-10-01' } }
  await db.query(`INSERT INTO gridex_ediel_transport.attempts VALUES(gen_random_uuid(),$1,$2,$3,'accepted',now()-interval '12 minutes',now()-interval '12 minutes',$4::jsonb)`,
    [id, company, environment, JSON.stringify({ originalHash: sha(raw), businessExpectationPlan: plan })])
  const request = (await db.query<{ id: string }>(`INSERT INTO public.customer_info_requests(company_id,customer_id,ediel_message_id,status,blocker_code) VALUES($1,$2,$3,$4,$5) RETURNING id`,
    [company, customer, id, input.status ?? 'waiting_for_z02', input.blocker ?? null])).rows[0].id
  const sent = { company, environment, id, request, customer, document, raw, points }
  await mutate(sent, 'register')
  return sent
}
async function mutate(sent: Sent, action: 'register' | 'read' | 'expire') {
  return (await db.query<{ r: { status: string }[] }>('SELECT gridex_business_expectations.mutate_v1($1::jsonb) r',
    [JSON.stringify({ companyId: sent.company, environment: sent.environment, actorUserId: actor, action, messageId: sent.id })])).rows[0].r
}
/** Kvittot skrivs i samma ordning som kvittensernas ägare: först kopplingen, sedan utfallet per anläggning. */
async function receiveAperak(sent: Sent, wire: string, options: { company?: string; environment?: string; storedHash?: string } = {}) {
  const id = randomUUID(), company = options.company ?? sent.company, environment = options.environment ?? sent.environment
  const outcomes = (await db.query<{ r: { reference: string; outcome: string; scope?: string }[] }>(wire.includes('BGM+++27')
    ? `SELECT gridex_ack_authority.prodat_physical_scoped_outcomes_v1($1,$2) r` : `SELECT gridex_ack_authority.prodat_physical_outcomes_v1($1,$2,$3::uuid) r`,
  wire.includes('BGM+++27') ? [wire, sent.raw] : [wire, sent.raw, sent.id])).rows[0].r
  await db.exec('BEGIN')
  await db.query(`INSERT INTO public.ediel_messages(id,company_id,environment,direction,message_family,raw_payload) VALUES($1,$2,$3,'inbound','APERAK',$4)`, [id, company, environment, wire])
  await db.query(`INSERT INTO gridex_ack_authority.source_correlations(ack_message_id,source_message_id,company_id,environment,ack_payload_hash,source_payload_hash,ack_family,ack_outcome,ack_scope,actor_user_id)
    VALUES($1,$2,$3,$4,$5,$6,'APERAK',$7,$8,$9)`, [id, sent.id, company, environment, options.storedHash ?? sha(wire), sha(sent.raw),
    outcomes.some(x => x.outcome === 'negative') ? 'negative' : 'positive', wire.includes('BGM+++27') ? 'message' : 'object', actor])
  for (const outcome of outcomes) await db.query(`INSERT INTO gridex_ack_authority.scope_outcomes VALUES($1,'APERAK',$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
    [sent.id, wire.includes('BGM+++27') ? 'message' : 'object', outcome.reference, id, outcome.outcome])
  await db.exec('COMMIT')
  return id
}
async function receiveZ02(sent: Sent, point: Point) {
  const id = randomUUID(), raw = `Z02-${id}`
  await db.query(`INSERT INTO public.ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload) VALUES($1,$2,$3,'inbound','PRODAT','Z02',$4)`, [id, sent.company, sent.environment, raw])
  await db.query(`INSERT INTO gridex_received_sources.z02_core_applications(source_message_id,company_id,environment,source_payload_hash,originating_z01_message_id,object_id,identity_agency) VALUES($1,$2,$3,$4,$5,$6,'9')`,
    [id, sent.company, sent.environment, sha(raw), sent.id, point.id])
  return id
}
type Watch = { status: string; fulfilled_by_message_id: string | null; metadata: Record<string, unknown> }
type Request = { status: string; blocker_code: string | null; blocker_reason: string | null; next_required_action: string | null; response_ediel_message_id: string | null; blocker_details: Record<string, unknown> }
const watch = async (sent: Sent) => (await db.query<Watch>('SELECT status,fulfilled_by_message_id,metadata FROM public.ediel_business_expectations WHERE source_message_id=$1', [sent.id])).rows[0]
const request = async (sent: Sent) => (await db.query<Request>('SELECT * FROM public.customer_info_requests WHERE id=$1', [sent.request])).rows[0]
const events = async (sent: Sent) => (await db.query<{ event_type: string; message: string; payload: Record<string, unknown>; company_id: string }>(
  'SELECT event_type,message,payload,company_id FROM public.customer_info_request_events WHERE customer_info_request_id=$1', [sent.request])).rows

describe('Z01 besvaras med negativt APERAK (F02, PV.02)', () => {
  it('ett negativt APERAK efter 12 minuter avslutar väntan och skickar ärendet till rättning, utan larm efter 30 minuter', async () => {
    const sent = await sentZ01()
    expect((await watch(sent)).status).toBe('pending')
    const ack = await receiveAperak(sent, aperakWire(sent, [{ ...ONE, code: '40', field: '209' }]))
    expect(await watch(sent)).toMatchObject({ status: 'rejected', fulfilled_by_message_id: ack, metadata: { resolvedBy: 'negative_aperak', automaticResendAllowed: false,
      rejectedObjects: [{ objectId: ONE.id, identityAgency: '9', lineReference: 'LI-1', ackMessageId: ack }] } })
    expect(await request(sent)).toMatchObject({ status: 'negative_aperak', blocker_code: 'negative_aperak', next_required_action: NEXT_STEP, response_ediel_message_id: null,
      blocker_reason: 'Nätföretaget avvisade begäran med negativt APERAK (felkod 40, fält 209).',
      blocker_details: { errors: [{ code: '40', field: '209' }], ackMessageId: ack, automaticResendAllowed: false } })
    expect(await events(sent)).toEqual([expect.objectContaining({ event_type: 'z01_negative_aperak', company_id: sent.company,
      payload: expect.objectContaining({ ackMessageId: ack, previousStatus: 'waiting_for_z02' }) })])
    await db.query(`UPDATE public.ediel_business_expectations SET due_at=now()-interval '1 minute'`)
    await mutate(sent, 'expire')
    expect((await watch(sent)).status).toBe('rejected')
    expect((await watch(sent)).metadata).not.toHaveProperty('expiredAt')
  })

  it('en avvisning av hela meddelandet avslutar väntan för varje anläggning', async () => {
    const sent = await sentZ01({ points: [ONE, TWO] })
    const ack = await receiveAperak(sent, aperakWire(sent, [{ ...ONE, code: '42', field: '205' }], { whole: true }))
    expect(await watch(sent)).toMatchObject({ status: 'rejected', fulfilled_by_message_id: ack })
    expect((await watch(sent)).metadata.rejectedObjects).toHaveLength(2)
    expect((await request(sent)).blocker_reason).toContain('felkod 42, fält 205')
  })

  it('utan svar larmar bevakningen som i dag', async () => {
    const sent = await sentZ01()
    await db.query(`UPDATE public.ediel_business_expectations SET due_at=now()-interval '1 minute'`)
    await mutate(sent, 'expire')
    expect((await watch(sent)).status).toBe('manual_review')
    expect((await request(sent)).status).toBe('waiting_for_z02')
  })

  it('Z02 utan APERAK uppfyller väntan som i dag', async () => {
    const sent = await sentZ01(), z02 = await receiveZ02(sent, ONE)
    expect(await watch(sent)).toMatchObject({ status: 'fulfilled', fulfilled_by_message_id: z02, metadata: { resolvedBy: 'immutable_applied_business_source' } })
    expect((await watch(sent)).metadata).not.toHaveProperty('rejectedObjects')
    expect(await events(sent)).toEqual([])
  })

  it('stoppas: ett positivt APERAK avslutar inte väntan på Z02 (PV.03)', async () => {
    const sent = await sentZ01()
    await receiveAperak(sent, aperakWire(sent, [{ ...ONE, code: '100' }]))
    await mutate(sent, 'read')
    expect((await watch(sent)).status).toBe('pending')
    expect(await request(sent)).toMatchObject({ status: 'waiting_for_z02', blocker_code: null })
    expect(await events(sent)).toEqual([])
  })

  it('samma avvisning två gånger ger en ändring och en händelse', async () => {
    const sent = await sentZ01(), wire = aperakWire(sent, [{ ...ONE, code: '40', field: '209' }])
    const first = await receiveAperak(sent, wire), before = [await watch(sent), await request(sent)]
    await receiveAperak(sent, wire)
    await mutate(sent, 'read'); await mutate(sent, 'register')
    expect([await watch(sent), await request(sent)]).toEqual(before)
    expect((await watch(sent)).fulfilled_by_message_id).toBe(first)
    expect(await events(sent)).toHaveLength(1)
  })

  it('en avvisning som hann före registreringen, och ett gammalt fall i handläggning, avslutas vid nästa läsning', async () => {
    const sent = await sentZ01({ status: 'manual_review_required', blocker: 'response_overdue' })
    await db.exec('ALTER TABLE gridex_ack_authority.source_correlations DISABLE TRIGGER USER')
    await receiveAperak(sent, aperakWire(sent, [{ ...ONE, code: '40', field: '209' }]))
    await db.query(`UPDATE public.ediel_business_expectations SET status='manual_review'`)
    await mutate(sent, 'read')
    expect((await watch(sent)).status).toBe('rejected')
    expect((await request(sent)).status).toBe('negative_aperak')
  })
})

describe('en anläggning avvisas ensam (NY.02)', () => {
  it('väntan består tills den andra anläggningen har fått sitt svar', async () => {
    const sent = await sentZ01({ points: [ONE, TWO] })
    const ack = await receiveAperak(sent, aperakWire(sent, [{ ...ONE, code: '40', field: '209' }]))
    expect((await watch(sent)).status).toBe('pending')
    expect((await request(sent)).status).toBe('waiting_for_z02')
    const z02 = await receiveZ02(sent, TWO)
    expect(await watch(sent)).toMatchObject({ status: 'fulfilled', fulfilled_by_message_id: z02,
      metadata: { rejectedObjects: [{ objectId: ONE.id, lineReference: 'LI-1', ackMessageId: ack }] } })
    expect(await events(sent)).toEqual([])
  })

  it('Z02 för den ena först och avvisning av den andra sist ger samma utfall', async () => {
    const sent = await sentZ01({ points: [ONE, TWO] }), z02 = await receiveZ02(sent, TWO)
    expect((await watch(sent)).status).toBe('pending')
    await receiveAperak(sent, aperakWire(sent, [{ ...ONE, code: '40', field: '209' }]))
    expect(await watch(sent)).toMatchObject({ status: 'fulfilled', fulfilled_by_message_id: z02 })
    expect((await watch(sent)).metadata.rejectedObjects).toHaveLength(1)
  })

  it('två APERAK som avvisar var sin anläggning avslutar väntan tillsammans, med båda felkoderna', async () => {
    const sent = await sentZ01({ points: [ONE, TWO] })
    await receiveAperak(sent, aperakWire(sent, [{ ...ONE, code: '40', field: '209' }]))
    const last = await receiveAperak(sent, aperakWire(sent, [{ ...TWO, code: '42', field: '223' }]))
    expect(await watch(sent)).toMatchObject({ status: 'rejected', fulfilled_by_message_id: last })
    expect((await request(sent)).blocker_reason).toBe('Nätföretaget avvisade begäran med negativt APERAK (felkod 40, fält 209; felkod 42, fält 223).')
    expect(await events(sent)).toHaveLength(1)
  })

  it('stoppas: ett APERAK som pekar på två PRODAT binds inte till något av dem', async () => {
    const sent = await sentZ01()
    const match = async (acw: string[]) => (await db.query<{ r: boolean }>(`SELECT gridex_ack_authority.source_match_v1(gridex_ack_authority.wire_v1($1),gridex_ack_authority.wire_v1($2)) r`,
      [aperakWire(sent, [{ ...ONE, code: '40', field: '209' }], { acw }), sent.raw])).rows[0].r
    expect(await match([sent.document])).toBe(true)
    expect(await match([sent.document, 'ANNAT-DOKUMENT'])).toBe(false)
  })
})

describe('avgränsning', () => {
  it('ett annat bolags likadana Z01 och testmiljöns Z01 påverkas inte', async () => {
    const mine = await sentZ01({ document: 'SAMMA' }), other = await sentZ01({ document: 'SAMMA' })
    const test = await sentZ01({ document: 'SAMMA', company: mine.company, environment: 'test' })
    const untouched = async () => [await watch(other), await request(other), await watch(test), await request(test)]
    const before = await untouched()
    await receiveAperak(mine, aperakWire(mine, [{ ...ONE, code: '40', field: '209' }]))
    for (const sent of [other, test]) await mutate(sent, 'read')
    expect((await watch(mine)).status).toBe('rejected')
    expect(await untouched()).toEqual(before)
    expect([...await events(other), ...await events(test)]).toEqual([])
  })

  it.each([['annat bolag', { company: randomUUID() }], ['annan miljö', { environment: 'test' }], ['ändrat original', { storedHash: 'f'.repeat(64) }]] as const)(
    'stoppas: ett kvitto från %s avslutar inte väntan', async (_label, options) => {
      const sent = await sentZ01()
      await receiveAperak(sent, aperakWire(sent, [{ ...ONE, code: '40', field: '209' }]), options)
      await mutate(sent, 'read')
      expect((await watch(sent)).status).toBe('pending')
      expect((await request(sent)).status).toBe('waiting_for_z02')
    })

  it.each(['cancelled', 'completed', 'ready_for_switch', 'manual_review_required'])('stoppas: ett kundärende som är %s skrivs inte tillbaka, men avvisningen sparas i historiken', async status => {
    const sent = await sentZ01({ status })
    await receiveAperak(sent, aperakWire(sent, [{ ...ONE, code: '40', field: '209' }]))
    expect((await watch(sent)).status).toBe('rejected')
    expect((await request(sent)).status).toBe(status)
    expect(await events(sent)).toEqual([expect.objectContaining({ event_type: 'z01_negative_aperak', company_id: sent.company, payload: expect.objectContaining({ previousStatus: status }) })])
  })
  it('ett APERAK som avvisar en anläggning och godkänner en annan avslutar bara den avvisades väntan', async () => {
    const sent = await sentZ01({ points: [ONE, TWO] }); await atSite(sent, TWO.id)
    await receiveAperak(sent, aperakWire(sent, [{ ...ONE, code: '40', field: '209' }, { ...TWO, code: '100' }]))
    expect((await watch(sent)).status).toBe('pending')
    expect((await request(sent)).status).toBe('waiting_for_z02'); expect(await events(sent)).toEqual([])
    expect((await lateZ02(sent)).job.status).toBe('queued')
    await db.query('UPDATE public.customer_sites SET facility_id=$1,normalized_facility_id=$1', [ONE.id])
    expect((await lateZ02(sent)).job.status).toBe('needs_review')
  })

  it('bara det egna väntande automationssteget släpps till granskning', async () => {
    const sent = await sentZ01(), foreign = randomUUID()
    const job = async (company: string, type: string, status: string, requestId: string) => (await db.query<{ id: string }>(
      `INSERT INTO public.customer_operation_jobs(company_id,customer_id,job_type,status,result) VALUES($1,$2,$3,$4,$5::jsonb) RETURNING id`,
      [company, sent.customer, type, status, JSON.stringify({ customer_info_request_id: requestId })])).rows[0].id
    const own = await job(sent.company, 'request_customer_data', 'waiting_response', sent.request)
    const others = [await job(foreign, 'request_customer_data', 'waiting_response', sent.request), await job(sent.company, 'request_customer_data', 'waiting_response', randomUUID()),
      await job(sent.company, 'start_supplier_switch', 'waiting_response', sent.request), await job(sent.company, 'request_customer_data', 'completed', sent.request)]
    await receiveAperak(sent, aperakWire(sent, [{ ...ONE, code: '40', field: '209' }]))
    const rows = Object.fromEntries((await db.query<{ id: string; status: string }>('SELECT id,status FROM public.customer_operation_jobs')).rows.map(row => [row.id, row.status]))
    expect(rows[own]).toBe('needs_review')
    expect(others.map(id => rows[id])).toEqual(['waiting_response', 'waiting_response', 'waiting_response', 'completed'])
  })

  it('ingen klientroll får köra de nya funktionerna', async () => {
    const rows = (await db.query<{ callable: boolean }>(`SELECT has_function_privilege(role.name,p.oid,'EXECUTE') callable FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      CROSS JOIN (VALUES('anon'),('authenticated'),('service_role')) role(name) WHERE n.nspname='gridex_business_expectations'
      AND p.proname IN ('z01_object_refusal_v1','close_rejected_z01_request_v1','reconcile_on_negative_aperak_v1','reconcile_before_supply_rescission_v1',
        'z01_request_refused_v1','hold_z02_after_refusal_v1','hold_refused_z02_job_v1')`)).rows
    expect(rows).toHaveLength(21)
    expect(rows.every(row => !row.callable)).toBe(true)
  })
})

/** Ett sent Z02 på kundärendet, köat som appen gör det. Returnerar jobbet efter databasens spärrar. */
async function lateZ02(sent: Sent, options: { company?: string; request?: string; message?: string } = {}) {
  const company = options.company ?? sent.company, message = options.message ?? randomUUID(), raw = `Z02-${message}`
  if (!options.message) {
    await db.query(`INSERT INTO public.ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,immutable_payload_hash) VALUES($1,$2,$3,'inbound','PRODAT','Z02',$4,$5)`, [message, company, sent.environment, raw, sha(raw)])
    await db.query(`INSERT INTO gridex_received_sources.sources VALUES($1,$2,$3,'Z02',$4,$5)`, [message, company, sent.environment, raw, sha(raw)])
  }
  const job = (await db.query<{ id: string; status: string; last_error: string | null; result: Record<string, unknown> | null }>(`INSERT INTO public.customer_operation_jobs(company_id,customer_id,job_type,status,payload,created_by)
    VALUES($1,$2,'apply_inbound_grid_owner_response','queued',$3::jsonb,$4) RETURNING *`, [company, sent.customer, JSON.stringify({ customer_info_request_id: options.request ?? sent.request, ediel_message_id: message }), actor])).rows[0]
  return { message, job }
}
async function atSite(sent: Sent, facility: string) {
  const site = randomUUID()
  await db.query('INSERT INTO public.customer_sites VALUES($1,$2,$3,$4,$4)', [site, sent.company, sent.customer, facility])
  await db.query('UPDATE public.customer_info_requests SET site_id=$1 WHERE id=$2', [site, sent.request])
  return site
}
const tasks = async () => (await db.query<{ company_id: string; customer_id: string; status: string; title: string; description: string; metadata: Record<string, unknown> }>('SELECT * FROM public.customer_operation_tasks')).rows
const refuse = (sent: Sent, point = ONE) => receiveAperak(sent, aperakWire(sent, [{ ...point, code: '40', field: '209' }]))

describe('ett sent Z02 häver inte avvisningen (F02)', () => {
  it('stoppas: ärendet förblir avvisat, inget införs och en person får ett ärende', async () => {
    const sent = await sentZ01(); await atSite(sent, ONE.id); await refuse(sent)
    const before = await request(sent), { message, job } = await lateZ02(sent)
    expect(job).toMatchObject({ status: 'needs_review', result: { reason_code: 'z02_original_refused', z02_atomic_core_applied: false } })
    expect(await request(sent)).toEqual(before)
    expect((await watch(sent)).status).toBe('rejected')
    expect(await tasks()).toEqual([expect.objectContaining({ company_id: sent.company, customer_id: sent.customer, status: 'open', title: 'Z02 kom efter avvisad Z01',
      metadata: expect.objectContaining({ edielMessageId: message, customerInfoRequestId: sent.request, automaticResendAllowed: false }) })])
    // Jobbet körs igen, och samma Z02 köas en gång till.
    await db.query(`UPDATE public.customer_operation_jobs SET status='queued' WHERE id=$1`, [job.id])
    expect((await lateZ02(sent, { message })).job.status).toBe('needs_review')
    expect(await request(sent)).toEqual(before); expect(await tasks()).toHaveLength(1)
  })
  it.each(['waiting_for_z02', 'cancelled'])('stoppas: kvittot avgör även när ärendet står i %s', async status => {
    const sent = await sentZ01(); await atSite(sent, ONE.id); await refuse(sent)
    await db.query('UPDATE public.customer_info_requests SET status=$1 WHERE id=$2', [status, sent.request])
    expect((await lateZ02(sent)).job.status).toBe('needs_review')
    expect((await request(sent)).status).toBe(status); expect(await tasks()).toHaveLength(1)
  })
  it('en rättad Z01 som redan väntar påverkas inte av det gamla svaret, och får sitt eget', async () => {
    const old = await sentZ01(); await atSite(old, ONE.id); await refuse(old)
    const corrected = { ...await sentZ01({ company: old.company }), customer: old.customer }; await atSite(corrected, ONE.id)
    const before = [await request(corrected), await watch(corrected)]
    expect((await lateZ02(old)).job.status).toBe('needs_review')
    expect([await request(corrected), await watch(corrected)]).toEqual(before)
    expect((await lateZ02(corrected)).job.status).toBe('queued')
    expect(await tasks()).toHaveLength(1); expect((await request(old)).status).toBe('negative_aperak')
  })
  it('bara den egna anläggningens avvisning stoppar', async () => {
    const mixed = await sentZ01({ points: [ONE, TWO] }); await atSite(mixed, ONE.id); await refuse(mixed, TWO)
    expect((await lateZ02(mixed)).job.status).toBe('queued')
    const own = await sentZ01({ points: [ONE, TWO] }); await atSite(own, TWO.id); await refuse(own, TWO)
    expect((await lateZ02(own)).job.status).toBe('needs_review')
    // Anläggningen har bytt identitet sedan Z01: då avgör en person.
    const changed = await sentZ01({ points: [ONE, TWO] }); await atSite(changed, '735000000000000035'); await refuse(changed, TWO)
    expect((await lateZ02(changed)).job.status).toBe('needs_review')
  })
  it('positivt APERAK, eller ett Z02 som infördes före avvisningen, stoppas inte', async () => {
    const positive = await sentZ01(); await atSite(positive, ONE.id)
    await receiveAperak(positive, aperakWire(positive, [{ ...ONE, code: '100' }]))
    expect((await lateZ02(positive)).job.status).toBe('queued')
    const applied = await sentZ01(); await atSite(applied, ONE.id)
    const message = await receiveZ02(applied, ONE)
    await db.query('UPDATE gridex_received_sources.z02_core_applications SET request_id=$1 WHERE source_message_id=$2', [applied.request, message])
    await refuse(applied)
    expect((await lateZ02(applied, { message })).job.status).toBe('queued')
    expect(await tasks()).toEqual([])
  })
  it('stoppas: ett annat bolag varken håller, läser eller får ärende på begäran', async () => {
    const sent = await sentZ01(); await atSite(sent, ONE.id); await refuse(sent)
    const before = await request(sent)
    expect((await lateZ02(sent, { company: randomUUID() })).job).toMatchObject({ status: 'queued', result: null })
    expect(await request(sent)).toEqual(before); expect(await tasks()).toEqual([])
    const other = await sentZ01({ document: sent.document }); await atSite(other, ONE.id)
    expect((await lateZ02(other)).job.status).toBe('queued')
  })
  it('stoppas i själva införandet, även utan jobbets spärr', async () => {
    const refused = await sentZ01(), open = await sentZ01()
    const apply = async (sent: Sent) => {
      const site = await atSite(sent, ONE.id), { message } = await lateZ02(sent)
      await db.exec('SET ROLE service_role')
      try { return (await db.query<{ r: unknown }>('SELECT public.gridex_apply_exact_z02_core($1,$2,$3,$4,$5,NULL,$6) r', [sent.company, sent.customer, site, sent.request, message, actor])).rows[0].r }
      finally { await db.exec('RESET ROLE') }
    }
    await refuse(refused)
    expect(await apply(refused)).toEqual({ ok: false, code: 'z02_original_refused' })
    expect(await apply(open)).toEqual({ ok: true })
  })
  it('appens fråga kräver tjänsterollen och behörighet, och ger ett ärende', async () => {
    const sent = await sentZ01(); await refuse(sent)
    const { message } = await lateZ02({ ...sent, request: randomUUID() })
    const ask = async () => (await db.query<{ r: unknown }>('SELECT public.gridex_hold_z02_after_refusal_v1($1,$2,$3,$4) r', [sent.company, sent.request, message, actor])).rows[0].r
    await expect(ask()).rejects.toThrow('z02_source_service_required')
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`SET ROLE ${role}`); await expect(ask()).rejects.toThrow('permission denied'); await db.exec('RESET ROLE')
    }
    await db.exec('SET ROLE service_role')
    expect(await ask()).toMatchObject({ code: 'z02_original_refused', created: true })
    expect(await ask()).toMatchObject({ code: 'z02_original_refused', created: false })
    await db.exec('RESET ROLE')
    await db.exec(`CREATE OR REPLACE FUNCTION public.gridex_actor_has_company_permission(uuid,uuid,text) RETURNS boolean LANGUAGE sql AS 'SELECT false'; SET ROLE service_role`)
    await expect(ask()).rejects.toThrow('z02_execution_actor_required')
    await db.exec('RESET ROLE'); expect(await tasks()).toHaveLength(1)
  })
})

describe('avvisat Z03 och bytets status i samma uppdatering', () => {
  const OPEN = ['draft', 'prepared', 'queued', 'submitted']
  const company = randomUUID(), z03 = randomUUID()
  async function refuseSwitch(status: string, options: { open?: string[] | null; z03?: string | null; company?: string; to?: string } = {}) {
    const id = randomUUID()
    await db.query('INSERT INTO public.supplier_switch_requests(id,company_id,customer_id,status,outbound_z03_message_id) VALUES($1,$2,$3,$4,$5)', [id, company, randomUUID(), status, z03])
    const run = () => db.query<{ r: { applied: boolean } }>('SELECT public.gridex_refuse_supplier_switch_v1($1,$2,$3::jsonb,$4::jsonb,$5::text[],$6) r',
      [options.company ?? company, id, JSON.stringify({ status: options.to ?? 'failed', failure_reason: 'avvisat' }), JSON.stringify({ event_type: 'status_updated' }), options.open === undefined ? OPEN : options.open, options.z03 === undefined ? z03 : options.z03])
    const read = async () => (await db.query<{ status: string; failure_reason: string | null; events: number }>('SELECT status,failure_reason,(SELECT count(*)::int FROM public.supplier_switch_events WHERE switch_request_id=$1) events FROM public.supplier_switch_requests WHERE id=$1', [id])).rows[0]
    return { run, read }
  }
  beforeEach(async () => {
    await db.exec(`CREATE SCHEMA IF NOT EXISTS auth; CREATE OR REPLACE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$SELECT nullif(current_setting('test.role',true),'')$$;
      SELECT set_config('test.role','service_role',false);
      CREATE SCHEMA gridex_protected_customers; CREATE FUNCTION gridex_protected_customers.assert_caller_v1(uuid,uuid) RETURNS void LANGUAGE sql AS '';
      CREATE FUNCTION public.gridex_can_write_company(uuid) RETURNS boolean LANGUAGE sql AS 'SELECT false';
      CREATE TABLE public.supplier_switch_requests(id uuid PRIMARY KEY,company_id uuid,customer_id uuid,status text,outbound_z03_message_id uuid,failure_reason text,updated_at timestamptz);
      CREATE TABLE public.supplier_switch_events(switch_request_id uuid,event_type text,event_status text,message text,payload jsonb,company_id uuid,created_by uuid);`)
    for (const name of ['public.gridex_assert_switch_writer_v1', 'public.gridex_transition_supplier_switch_v1']) await db.exec(captured(name))
  })
  it.each(OPEN)('ett byte som är %s avslutas, med en händelse', async status => {
    const own = await refuseSwitch(status)
    expect((await own.run()).rows[0].r.applied).toBe(true)
    expect(await own.read()).toEqual({ status: 'failed', failure_reason: 'avvisat', events: 1 })
  })
  it.each([['accepted', OPEN], ['completed', OPEN], ['accepted', null], ['completed', null], ['accepted', ['accepted']], ['cancelled', OPEN]] as const)('stoppas: ett byte som är %s ändras inte (öppna statusar: %s)', async (status, open) => {
    const own = await refuseSwitch(status, { open: open && [...open] })
    expect((await own.run()).rows[0].r.applied).toBe(false)
    expect(await own.read()).toEqual({ status, failure_reason: null, events: 0 })
  })
  it('stoppas: en annan Z03, ett annat bolag, en annan status och en annan roll', async () => {
    const resent = await refuseSwitch('submitted', { z03: randomUUID() })
    expect((await resent.run()).rows[0].r.applied).toBe(false)
    const foreign = await refuseSwitch('submitted', { company: randomUUID() }), other = await refuseSwitch('submitted', { to: 'accepted' })
    await expect(foreign.run()).rejects.toThrow('supplier_switch_not_found_for_tenant')
    await expect(other.run()).rejects.toThrow('supplier_switch_refusal_status_invalid')
    await db.exec("SELECT set_config('test.role','authenticated',false)")
    const denied = await refuseSwitch('submitted')
    await expect(denied.run()).rejects.toThrow('supplier_switch_refusal_service_role_required')
    for (const own of [resent, foreign, other, denied]) expect(await own.read()).toMatchObject({ status: 'submitted', events: 0 })
    expect((await db.query<{ callable: boolean }>(`SELECT has_function_privilege(role.name,'public.gridex_refuse_supplier_switch_v1(uuid,uuid,jsonb,jsonb,text[],uuid)','EXECUTE') callable
      FROM (VALUES('anon'),('authenticated'),('service_role')) role(name)`)).rows.map(row => row.callable)).toEqual([false, false, true])
  })
})
