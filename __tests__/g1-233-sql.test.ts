// r4456: NY.44
// Larm till handläggare när nätföretagets avslut (Z15V, Z15VH) avviker. Mejlet tas emot och
// tillståndet stängs på samma sätt i alla fall. Hela kedjan körs mot databasens egna funktioner i
// PGlite med hela exportschemat. Bara tre portar mot andra ägare är fixturer: transportjournalens
// kvitto, godkännandet av ansökan och mottagarens juridiska sammanhang. Påhittade parter, inget sänds.
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { RULE_REVIEW_RESULTS } from '@/lib/ediel/reviews/ruleReviewText'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const Z15C_MIGRATION = 'supabase/migrations/20261226200000_ediel_z15c_keep_closed_permission.sql'
const MIGRATION = 'supabase/migrations/20261227900000_ediel_z15_ending_review.sql'
const id = (n: number) => `d2330000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), ACTOR_A = id(3), ACTOR_B = id(4), CUSTOMER_A = id(5), CUSTOMER_B = id(6), OTHER_CUSTOMER = id(7)
const ESCO: Record<string, string> = { [A]: '12345', [B]: '67890' }
const ACTOR: Record<string, string> = { [A]: ACTOR_A, [B]: ACTOR_B }
const CUSTOMER: Record<string, string> = { [A]: CUSTOMER_A, [B]: CUSTOMER_B }
const DSO = '54321', PRODUCT = '8716867000030', ENDING = '202701200000'
const hash = (value: string) => createHash('sha256').update(value).digest('hex')

type Own = { point: string, end?: string, status?: string, reason?: string, permissionEnd?: string, endReason?: string }
type Permission = { id: string, li: string, company: string, mode: string, points: string[], ends: string[] }
type Result = { applied: boolean, idempotent?: boolean, status: string | null, manifest?: { status: string, reason?: string | null }[] }
type Review = { id: string, company_id: string, environment: string, status: string, subject_type: string, subject_key: string, rule_edition: string, metering_point_id: string | null, input_refs: Record<string, unknown>, outcome: { result: string } }

vi.setConfig({ testTimeout: 120_000 })

let db: PGlite, serial = 0
const query = async <T>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows
const at = (iso: string) => { vi.setSystemTime(new Date(iso)) }
/** Bara fixturrader: utan främmande nycklar och triggrar. Koden som prövas körs alltid med dem på. */
async function seed(sql: string, args: unknown[] = []) {
  await db.exec('set session_replication_role = replica')
  try { return await db.query(sql, args) } finally { await db.exec('set session_replication_role = origin') }
}
async function asService<T>(sql: string, args: unknown[]) {
  await db.exec('set role service_role')
  try { return (await db.query<T>(sql, args)).rows } finally { await db.exec('reset role') }
}

function wire(code: string, li: string, company: string, objects: Own[]) {
  const outbound = code === 'Z13' || code === 'Z18', sender = outbound ? ESCO[company] : DSO, receiver = outbound ? DSO : ESCO[company]
  const segments = [`UNB+UNOC:3+${sender}:14+${receiver}:14+270110:1200+I++23-DGI-PRODAT`, 'UNH+M+PRODAT:D:97A:UN:E2SE6A', `BGM+${code}+DOC${++serial}+9`,
    `NAD+FR+${sender}:160:SVK`, `NAD+DO+${receiver}:160:SVK`, ...objects.flatMap((own, i) => [
      `LIN+${i + 1}++${own.point}:::9`, `RFF+LI:${li}`, 'RFF+Z05:TES', `RFF+Z09:PERM-${own.point.slice(-5)}`, 'NAD+UD+PERSON-A:SE1:260', 'CCI++Z13', `CAV+${own.reason ?? 'S17'}`,
      ...(own.status ? ['CCI++Z23', `CAV+${own.status}`] : []), 'DTM+90:202601010000:203', ...(own.end === '' ? [] : [`DTM+91:${own.end ?? '202801010000'}:203`]),
      ...(own.permissionEnd ? [`DTM+164:${own.permissionEnd}:203`] : []), ...(own.endReason ? ['CCI++Z25', `CAV+${own.endReason}`] : []), 'CCI++Z14', `CAV+::::${PRODUCT}`]), 'UNT', 'UNZ+1+I']
  segments[segments.length - 2] = `UNT+${segments.length - 2}+M`
  return `${segments.join("'")}'`
}

type Sent = { status?: string, environment?: string, customer?: string, link?: Permission, receipt?: 'ambiguous' | 'missing', purged?: boolean }
async function outbound(code: string, permission: Pick<Permission, 'li' | 'company'>, objects: Own[], own: Sent = {}) {
  const message = randomUUID(), raw = wire(code, permission.li, permission.company, objects), status = own.status ?? 'sent'
  await seed(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,status,message_sent_at,immutable_rendered_at,immutable_payload_hash,customer_id,file_name)
    values($1,$2,$3,'outbound','PRODAT',$4,$5,$6,case when $6 in ('sent','acknowledged') then now() end,now(),$7,$8,$9)`,
  [message, permission.company, own.environment ?? 'test', code, raw, status, hash(raw), own.customer ?? CUSTOMER[permission.company], own.receipt ?? null])
  if (own.purged) await seed('update ediel_messages set raw_payload=null where id=$1', [message])
  if (own.link) await seed('update metering_permissions set outbound_z18_message_id=$1 where id=$2', [message, own.link.id])
  return message
}
/** Vår uppsägning. Den ordinarie vägen kopplar den också till tillståndet. */
const terminate = (permission: Permission, points = permission.points, own: Sent = {}) => outbound('Z18', permission,
  points.map(point => ({ point, permissionEnd: ENDING, endReason: 'B80' })), { link: permission, ...own })

async function inbound(code: string, permission: Pick<Permission, 'li' | 'company'>, objects: Own[]) {
  const message = randomUUID(), assessment = randomUUID(), raw = wire(code, permission.li, permission.company, objects), company = permission.company
  const [{ w }] = await query<{ w: { objects: { firstLineIndex: number, point: string, identityAgency: string }[] } }>('select gridex_received_sources.permission_partition_wire_v1($1) w', [raw])
  const scopes = w.objects.map((o, i) => ({ messageIndex: 0, messageReference: 'M', objectId: o.point, identityAgency: o.identityAgency,
    registers: [{ lineIndex: i, lineNumber: String(i + 1), registerIndex: null, registerPosition: 0, segmentIndex: o.firstLineIndex }] }))
  const facts = JSON.stringify({ syntaxDecision: 'accepted', functionalDecision: 'accepted', applicationDecision: 'accepted', rulePackEvidence: { declared: 'fixture' },
    registerValidation: { owner: 'validateProdatRegisterPolicy', coverage: 'canonical_register_only', objects: scopes.map(scope => ({ ...scope, disposition: 'accepted', reasons: [] })) } })
  const application = JSON.stringify({ version: 1, owner: 'canonical-prodat-application-all-v1', coverage: 'canonical_own_application_only', sourcePayloadHash: hash(raw), headerDecision: 'accepted',
    objects: scopes.map(scope => ({ ...scope, applicationDecision: 'accepted', reasonCodes: [] })) })
  const responses = JSON.stringify({ responses: scopes.map(scope => ({ scope: 'object', lineIndex: scope.registers[0].segmentIndex, ercCode: '100' })) })
  await seed(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,status,customer_id,message_received_at) values($1,$2,'test','inbound','PRODAT',$3,$4,'received',$5,now())`,
    [message, company, code, raw, CUSTOMER[company]])
  await seed(`insert into gridex_received_sources.validation_assessments(id,source_message_id,company_id,environment,source_payload_hash,facts_text,facts_hash) values($1,$2,$3,'test',$4,$5,$6)`,
    [assessment, message, company, hash(raw), facts, hash(facts)])
  await seed(`insert into gridex_received_sources.prodat_application_facets(assessment_id,source_message_id,company_id,environment,source_payload_hash,application_facts_text,application_facts_hash)
    values($1,$2,$3,'test',$4,$5,$6)`, [assessment, message, company, hash(raw), application, hash(application)])
  await seed(`insert into gridex_received_sources.prodat_response_facets(assessment_id,source_message_id,company_id,environment,source_payload_hash,response_facts_text,response_facts_hash)
    values($1,$2,$3,'test',$4,$5,$6)`, [assessment, message, company, hash(raw), responses, hash(responses)])
  return message
}
/** Den verkliga inkommande vägen: samma funktion som permissionMarketTransition.ts anropar. */
const apply = async (message: string, company = A) => (await asService<{ r: Result }>('select public.ediel_apply_permission_source_v1($1,$2,$3) r', [company, message, ACTOR[company]]))[0].r
async function receive(code: string, permission: Permission, objects: Own[]) {
  const message = await inbound(code, permission, objects)
  return { message, result: await apply(message, permission.company) }
}

/** Z13 som vi sände och nätföretagets Z14 som öppnade tillståndet. */
async function openPermission(input: { mode?: string, ends?: string[], company?: string } = {}): Promise<Permission> {
  const mode = input.mode ?? 'S17', company = input.company ?? A, ends = input.ends ?? [mode === 'S18' ? '202612010000' : '202801010000']
  const permission: Permission = { id: randomUUID(), li: `LI-${++serial}`, company, mode, ends, points: ends.map(() => `7359990000${String(++serial).padStart(8, '0')}`) }
  const requested = permission.points.map((point, i) => ({ point, reason: mode, end: ends[i] }))
  const z13 = await outbound('Z13', permission, requested)
  await seed(`insert into metering_permissions(id,company_id,customer_id,status,source_z13_message_id,outbound_z13_message_id,rff_li_reference,grid_owner_ediel_id) values($1,$2,$3,'z13_sent',$4,$4,$5,$6)`,
    [permission.id, company, CUSTOMER[company], z13, permission.li, DSO])
  for (const point of permission.points) await seed(`insert into metering_points(id,company_id,customer_id,site_id,metering_point_id) values(gen_random_uuid(),$1,$2,$3,$4)`, [company, CUSTOMER[company], id(9), point])
  expect((await receive('Z14', permission, requested.map(own => ({ ...own, status: 'A74' })))).result).toMatchObject({ applied: true, status: 'active' })
  return permission
}
type Ending = { status?: string, endReason?: string, permissionEnd?: string }
/** Nätföretagets avslut. Z15VH har normalt det slutdatum som vi begärde i Z13VH. */
const ends = (permission: Permission, own: Ending | Ending[] = {}, points = permission.points) => receive('Z15', permission, points.map((point, i) => {
  const given = Array.isArray(own) ? own[i] : own, end = permission.ends[permission.points.indexOf(point)], history = permission.mode === 'S18'
  return { point, reason: permission.mode, end, status: given.status ?? 'A75', permissionEnd: given.permissionEnd ?? (history ? end : ENDING), endReason: given.endReason ?? (history ? 'B77' : 'B80') }
}))
const withdraws = (permission: Permission, endReason = 'B80', status = 'A74') => receive('Z15', permission,
  permission.points.map((point, i) => ({ point, reason: 'Z24', end: permission.ends[i], status, permissionEnd: ENDING, endReason })))

const status = async (permission: Permission) => (await query<{ status: string, sites: string[] }>(`select p.status,(select jsonb_agg(s.status order by s.facility_id) from metering_permission_sites s where s.metering_permission_id=p.id) sites from metering_permissions p where p.id=$1`, [permission.id]))[0]
const reviews = (message: string) => query<Review>(`select id,company_id,environment,status,subject_type,subject_key,rule_edition,metering_point_id,input_refs,outcome from ediel_rule_reviews where rule_id='NY.44' and input_refs->>'edielMessageId'=$1 order by (input_refs->>'segmentIndex')::int`, [message])
const alarms = async (message: string) => (await reviews(message)).map(review => review.outcome.result)
/** Underlaget för positiv APERAK: skrivarens eget, beständiga kvitto per anläggning. */
const answerBasis = async (message: string, company = A) => (await query<{ r: unknown[] }>('select gridex_received_sources.committed_permission_effects_v1($1,$2,null) r', [company, message]))[0].r
/** Mottaget, besvarat och stängt som vanligt. Svaret är larmen. */
async function closedWith(permission: Permission, received: { message: string, result: Result }) {
  expect(received.result).toMatchObject({ applied: true, status: 'ended', manifest: permission.points.map(() => ({ status: 'applied' })) })
  expect(await status(permission)).toEqual({ status: 'ended', sites: permission.points.map(() => 'ended') })
  expect(await answerBasis(received.message, permission.company)).toHaveLength(permission.points.length)
  return alarms(received.message)
}

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  // Seedrader som inte ingår i schemaexporten: revisionsjournalen för tillståndstabellerna.
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_proc p on p.oid=t.tgfoid
      join pg_namespace n on n.oid=p.pronamespace where n.nspname='gridex_correction_process' on conflict do nothing;
    insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body','facts','fixture') on conflict do nothing`)
  await db.exec(`alter role service_role with bypassrls;
    create or replace function gridex_ediel_transport.accepted_source_basis_v1(p_message public.ediel_messages) returns jsonb language plpgsql as
      -- Flertydigt kvitto kastar bara fel för larmets fråga, så att provet inte beror på hur skrivaren läser andra meddelanden.
      $$ declare v_context text; begin get diagnostics v_context = pg_context;
        if p_message.file_name='ambiguous' and v_context like '%z15_ending_deviation_v1%' then raise exception 'ediel_accepted_projection_ambiguous'; end if;
        return case when p_message.file_name='missing' then null else '{"fixture":"provider journal"}'::jsonb end; end $$;
    create or replace function gridex_received_sources.require_prodat_application_objects_v1(c uuid, source_id uuid) returns jsonb language sql as
      $$ select f.application_facts_text::jsonb||jsonb_build_object('assessmentId',f.assessment_id) from gridex_received_sources.prodat_application_facets f where f.company_id=c and f.source_message_id=source_id $$;
    create or replace function gridex_ediel_inbound_context.require_v1(p_company_id uuid, p_message_id uuid) returns jsonb language sql as
      $$ select jsonb_build_object('actorRole','energy_service_company','legalEdielId',case p_company_id when '${A}' then '${ESCO[A]}' else '${ESCO[B]}' end,'environment',m.environment,'family',m.message_family,'code',m.message_code)
         from public.ediel_messages m where m.id=p_message_id and m.company_id=p_company_id $$`)
  await seed(`insert into auth.users(id,email_confirmed_at) select unnest($1::uuid[]),now()`, [[ACTOR_A, ACTOR_B]])
  await seed(`insert into user_profiles(id,user_status) select unnest($1::uuid[]),'active'`, [[ACTOR_A, ACTOR_B]])
  await seed(`insert into companies(id,name,status) values($1,'ALFA','active'),($2,'BETA','active')`, [A, B])
  await seed(`insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values($1,$2,'member','active',true,now()),($3,$4,'member','active',true,now())`, [A, ACTOR_A, B, ACTOR_B])
  await seed(`insert into permissions(key,name,is_active) values('metering.write','metering.write',true) on conflict do nothing`)
  await seed(`insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active) select m.u,m.c,p.id,p.key,'allow','active',true
    from (values($1::uuid,$2::uuid),($3,$4)) m(u,c) join permissions p on p.key='metering.write'`, [ACTOR_A, A, ACTOR_B, B])
  await seed(`insert into customers(id,company_id,customer_type,status,customer_number,full_name) values($1,$2,'private','active','K-1','Testkund A'),($3,$4,'private','active','K-2','Testkund B')`, [CUSTOMER_A, A, CUSTOMER_B, B])
  await db.exec(readFileSync(Z15C_MIGRATION, 'utf8'))
  await db.exec(readFileSync(MIGRATION, 'utf8'))
}, 120_000)
afterAll(async () => { await db?.close() })
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-21T09:00:00Z') }) })
afterEach(() => { vi.useRealTimers() })

const COMBINATION = 'z15_unexpected_combination', END_DATE = 'z15_vh_end_date_differs', NO_TERMINATION = 'z15_no_own_termination', NO_NEW_TERMINATION = 'z15_no_new_termination', NOT_CHECKED = 'z15_not_checked'

const seen: Record<string, unknown> = {}
const step = (minutes: number) => at(new Date(Date.parse('2027-01-21T09:00:00Z') + minutes * 60_000).toISOString())
const run = (name: string, own: () => Promise<unknown>) => it(name, async () => {
  try { seen[name] = await own() } catch (cause) { seen[name] = `FEL ${String((cause as Error).message).slice(0, 300)}` }
})
/** Sent Z18V, whose status then changes. */
async function outcome(prepare: (permission: Permission) => Promise<unknown>, own: Ending = {}) {
  const permission = await openPermission(); await prepare(permission)
  const received = await ends(permission, own)
  return { applied: received.result.applied, state: await status(permission), alarms: await alarms(received.message) }
}

describe('granskare', () => {
  run('01 avvisad pa objektniva, laget sent', () => outcome(async p => {
    const m = await terminate(p)
    await seed(`insert into gridex_ack_authority.scope_outcomes values($1,'APERAK','object','x',$2,'negative')`, [m, randomUUID()])
    await seed(`update ediel_messages set aperak_status='received' where id=$1`, [m])
  }))
  run('02 avvisad hela meddelandet (failed med sandtid)', () => outcome(async p => {
    const m = await terminate(p); await seed(`update ediel_messages set status='failed',aperak_status='failed',failed_at=now() where id=$1`, [m]) }))
  run('03 provider_accepted med tid', () => outcome(async p => {
    const m = await terminate(p); await seed(`update ediel_messages set status='provider_accepted' where id=$1`, [m]) }))
  run('04 dispatching med tid', () => outcome(async p => {
    const m = await terminate(p); await seed(`update ediel_messages set status='dispatching' where id=$1`, [m]) }))
  run('05 kobad utan tid', () => outcome(p => terminate(p, p.points, { status: 'queued' })))
  run('06 andrad efter forsegling', () => outcome(async p => {
    const m = await terminate(p); await seed(`update ediel_messages set immutable_payload_hash=repeat('0',64) where id=$1`, [m]) }))
  run('07 samma anlaggning, aldre tillstand med annan referens', () => outcome(async p => { await terminate({ ...p, li: 'LI-OLD' }, p.points, { link: undefined }) }))
  run('08 kopplad men annat bolags meddelande', () => outcome(async p => { await terminate({ ...p, company: B }, p.points, { link: p, customer: CUSTOMER_A }) }))
  run('09 Z18V utan kund och utan koppling', () => outcome(async p => {
    const m = await terminate(p, p.points, { link: undefined }); await seed('update ediel_messages set customer_id=null where id=$1', [m]) }))
  run('10 Z18V skickad efter att Z15 kom men fore behandling', async () => {
    const p = await openPermission(); step(1)
    const m = await inbound('Z15', p, [{ point: p.points[0], end: p.ends[0], status: 'A75', permissionEnd: ENDING, endReason: 'B80' }])
    step(30); await terminate(p); step(40); const r = await apply(m)
    return { applied: r.applied, alarms: await alarms(m) }
  })
  run('11 tva tillstand i samma meddelande, Z18V for ett, Z15C for det andra', async () => {
    const p = await openPermission(), q = await openPermission(), r = await openPermission()
    await terminate(p); await terminate(q); step(1); await ends(q); step(2)
    // One interchange, own reference per line.
    const raw = wire('Z15', 'LI-X', A, [
      { point: p.points[0], end: p.ends[0], status: 'A75', permissionEnd: ENDING, endReason: 'B80' },
      { point: q.points[0], reason: 'Z24', end: q.ends[0], status: 'A74', permissionEnd: ENDING, endReason: 'B80' },
      { point: r.points[0], end: r.ends[0], status: 'A75', permissionEnd: ENDING, endReason: 'B80' }])
    let i = 0; const lis = [p.li, q.li, r.li], fixed = raw.replace(/LI:LI-X/g, () => `LI:${lis[i++]}`)
    const message = await inboundRaw(fixed); const result = await apply(message)
    const rows = await query('select subject_type,outcome->>\'result\' r,input_refs->>\'caseReference\' li, status from ediel_rule_reviews where input_refs->>\'edielMessageId\'=$1 order by 1,3', [message])
    return { manifest: result.manifest?.map(x => [x.status, x.reason]), rows, li: lis, idem: (await apply(message)).idempotent, n: (await reviews(message)).length }
  })
  run('12 Z24 och S17 blandat for samma tillstand', async () => {
    const p = await openPermission({ ends: ['202801010000', '202801010000'] })
    await ends(p, {}, [p.points[0]]); step(1)
    const { message, result } = await receive('Z15', p, [
      { point: p.points[0], reason: 'Z24', end: p.ends[0], status: 'A74', permissionEnd: ENDING, endReason: 'B80' },
      { point: p.points[1], end: p.ends[1], status: 'A75', permissionEnd: ENDING, endReason: 'B80' }])
    return { applied: result.applied, manifest: result.manifest?.map(x => [x.status, x.reason]), state: await status(p),
      rows: await query('select subject_type,outcome->>\'result\' r from ediel_rule_reviews where input_refs->>\'edielMessageId\'=$1 order by 1', [message]) }
  })
  run('13 samma avslut i ett nytt meddelande', async () => {
    const p = await openPermission(), one = await ends(p); step(1); const two = await ends(p)
    return { first: await alarms(one.message), applied: two.result.applied, manifest: two.result.manifest?.map(x => [x.status, x.reason]), second: await alarms(two.message) }
  })
  run('14 Z15VH-kod pa ett Z15V-tillstand', async () => {
    const p = await openPermission(), { message, result } = await receive('Z15', p, [{ point: p.points[0], reason: 'S18', end: p.ends[0], status: 'A75', permissionEnd: ENDING, endReason: 'B77' }])
    return { applied: result.applied, manifest: result.manifest?.map(x => [x.status, x.reason]), state: await status(p), alarms: await alarms(message) }
  })
  run('15 Z14 och okand kod ger inget', async () => {
    const p = await openPermission(), { message, result } = await ends(p, { endReason: 'B99' })
    const z14 = await query("select count(*)::int n from ediel_rule_reviews r join ediel_messages m on m.id::text=r.input_refs->>'edielMessageId' where m.message_code<>'Z15'")
    return { applied: result.applied, alarms: await alarms(message), z14 }
  })
  run('16 dubbla matpunkter i bolaget', async () => {
    const p = await openPermission()
    await seed(`insert into metering_points(id,company_id,customer_id,site_id,metering_point_id) values(gen_random_uuid(),$1,$2,$3,$4)`, [A, CUSTOMER_A, id(10), p.points[0]]).catch(() => null)
    const n = await query('select count(*)::int n from metering_points where metering_point_id=$1', [p.points[0]])
    const e = await ends(p); return { n, alarms: await alarms(e.message), point: (await reviews(e.message))[0]?.metering_point_id }
  })
  run('17 matpunkt bara i annat bolag', async () => {
    const p = await openPermission(); await seed('update metering_points set company_id=$1 where metering_point_id=$2', [B, p.points[0]])
    const e = await ends(p); return { alarms: await alarms(e.message), point: (await reviews(e.message))[0]?.metering_point_id }
  })
  run('18 Z15C for ett annat tillstand pa samma anlaggning paverkar inte', async () => {
    const p = await openPermission(), q = await openPermission()
    await terminate(p); step(1); await terminate(q); await ends(q); step(2); await withdraws(q); step(3)
    return alarms((await ends(p)).message)
  })
  run('19 Z15C for en av tva anlaggningar', async () => {
    const p = await openPermission({ ends: ['202801010000', '202801010000'] }); await terminate(p); step(1); await ends(p); step(2)
    const w = await receive('Z15', p, [{ point: p.points[0], reason: 'Z24', end: p.ends[0], status: 'A74', permissionEnd: ENDING, endReason: 'B80' }]); step(3)
    const e = await ends(p); return { w: w.result.applied, r: e.result.manifest?.map(x => [x.status, x.reason]), alarms: await alarms(e.message) }
  })
  run('20 kontrollens laslas i misslyckad gren slapps och bada larm star kvar', async () => {
    const p = await openPermission(); await terminate(p, p.points, { receipt: 'ambiguous' }); await terminate(p, p.points, { link: undefined })
    return alarms((await ends(p)).message)
  })
  run('21 backning', async () => {
    const p = await openPermission(), before = await ends(p)
    await db.exec(`begin; drop trigger z15_ending_review_tg on gridex_received_sources.permission_partition_receipts;
      drop function gridex_received_sources.z15_ending_review_v1(); drop function gridex_received_sources.z15_ending_deviation_v1(public.ediel_messages,uuid,jsonb); commit;`)
    const q = await openPermission(), after = await ends(q), kept = await alarms(before.message)
    await db.exec(readFileSync(MIGRATION, 'utf8'))
    const r = await openPermission()
    return { applied: after.result.applied, none: await alarms(after.message), kept, again: await alarms((await ends(r)).message) }
  })
  run('22 rattigheter', async () => ({
    acl: await query(`select p.proname,p.proacl::text,p.prosecdef,p.proconfig,p.provolatile from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.proname like 'z15%' order by 1`),
    tg: await query(`select tgname,tgenabled,pg_get_triggerdef(oid) d from pg_trigger where tgrelid='gridex_received_sources.permission_partition_receipts'::regclass and not tgisinternal order by 1`),
    pub: await query(`select p.proname from pg_proc p where p.proname like 'z15\\_%' and has_function_privilege('public',p.oid,'execute')`).catch(e => String(e)),
  }))
  run('23 lika svar med och utan utlosare', async () => {
    const strip = (r: Result) => JSON.stringify(r).replace(/[0-9a-f]{8}-[0-9a-f-]{27}|[0-9a-f]{64}|73599900\d+/g, '#')
    const p = await openPermission(), one = strip((await ends(p, { endReason: 'B77' })).result)
    await db.exec('alter table gridex_received_sources.permission_partition_receipts disable trigger z15_ending_review_tg')
    const q = await openPermission(), two = strip((await ends(q, { endReason: 'B77' })).result)
    await db.exec('alter table gridex_received_sources.permission_partition_receipts enable trigger z15_ending_review_tg')
    return { same: one === two }
  })
  run('24 larmtabellen last ur bruk (check bryts)', async () => {
    await db.exec(`alter table ediel_rule_reviews add constraint g1_break check (subject_type<>'permission_ending') not valid`)
    try { const p = await openPermission({ ends: ['202801010000', '202801010000'] }), e = await ends(p); return { applied: e.result.applied, state: await status(p), alarms: await alarms(e.message) } }
    finally { await db.exec('alter table ediel_rule_reviews drop constraint g1_break') }
  })
  run('25 egen Z18V fran kund i samma bolag, produktionsmiljo och koppling', () => outcome(p => terminate(p, p.points, { environment: 'production' })))
  it('utfall', () => { throw new Error('UTFALL ' + JSON.stringify(seen, null, 1)) })
})

async function inboundRaw(raw: string) {
  const message = randomUUID(), assessment = randomUUID()
  const [{ w }] = await query<{ w: { objects: { firstLineIndex: number, point: string, identityAgency: string }[] } }>('select gridex_received_sources.permission_partition_wire_v1($1) w', [raw])
  const scopes = w.objects.map((o, i) => ({ messageIndex: 0, messageReference: 'M', objectId: o.point, identityAgency: o.identityAgency,
    registers: [{ lineIndex: i, lineNumber: String(i + 1), registerIndex: null, registerPosition: 0, segmentIndex: o.firstLineIndex }] }))
  const facts = JSON.stringify({ syntaxDecision: 'accepted', functionalDecision: 'accepted', applicationDecision: 'accepted', rulePackEvidence: { declared: 'fixture' },
    registerValidation: { owner: 'validateProdatRegisterPolicy', coverage: 'canonical_register_only', objects: scopes.map(scope => ({ ...scope, disposition: 'accepted', reasons: [] })) } })
  const application = JSON.stringify({ version: 1, owner: 'canonical-prodat-application-all-v1', coverage: 'canonical_own_application_only', sourcePayloadHash: hash(raw), headerDecision: 'accepted',
    objects: scopes.map(scope => ({ ...scope, applicationDecision: 'accepted', reasonCodes: [] })) })
  await seed(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,status,customer_id,message_received_at) values($1,$2,'test','inbound','PRODAT','Z15',$3,'received',$4,now())`, [message, A, raw, CUSTOMER_A])
  await seed(`insert into gridex_received_sources.validation_assessments(id,source_message_id,company_id,environment,source_payload_hash,facts_text,facts_hash) values($1,$2,$3,'test',$4,$5,$6)`, [assessment, message, A, hash(raw), facts, hash(facts)])
  await seed(`insert into gridex_received_sources.prodat_application_facets(assessment_id,source_message_id,company_id,environment,source_payload_hash,application_facts_text,application_facts_hash) values($1,$2,$3,'test',$4,$5,$6)`, [assessment, message, A, hash(raw), application, hash(application)])
  return message
}
