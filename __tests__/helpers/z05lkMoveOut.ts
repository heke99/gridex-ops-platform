// r4456: PM.10, NY.63
import { createHash, randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll } from 'vitest'
import { createFullCanonicalDatabase } from './fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './forwardMigration'
import { seedTwoTenants } from './twoTenantNativeSql'
import { addProductionConstraints } from './r443ProductionForm'

export let db: PGlite
const id = (n: number) => '22500000-0000-4000-8000-' + String(n).padStart(12, '0')
export const parties = ['12345', '23456', '34567'].map((supplier, i) => ({
  company: id(i + 1), actor: id(i + 11), supplier, customer: id(i + 21),
}))
type Party = typeof parties[number]
type Entry = { point: string; li?: string; end?: string; area?: string; identity?: string }
type Result = { applied: boolean; reason?: string; idempotent?: boolean; partition?: Record<string, unknown>[]; effectReceiptIds?: string[] }

export async function query<T>(sql: string, args: unknown[] = []) {
  return (await db.query<T>(sql, args)).rows
}

export async function seed(sql: string, args: unknown[] = []) {
  await db.exec('set session_replication_role = replica')
  try { await db.query(sql, args) } finally { await db.exec('reset session_replication_role') }
}

export function setupMoveOut(extraMigrations: string[] = ['20270120250000_z05lk_independent_end']) {
  beforeAll(async () => {
    db = await createFullCanonicalDatabase()
    await db.exec(addProductionConstraints(false))
    for (const migration of extraMigrations) await applyForwardMigration(db, migration)
    await db.exec(`
      alter role service_role with bypassrls;
      insert into gridex_correction_process.epochs(table_name)
        select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
        join pg_proc p on p.oid=t.tgfoid join pg_namespace n on n.oid=p.pronamespace
        where n.nspname='gridex_correction_process' on conflict do nothing;
      insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body','facts','fixture') on conflict do nothing;
      -- Supply the decisions of the upstream validation and inbound context ports.
      -- Parsing, comparison with the original supply, receipts and effects are real SQL.
      create or replace function gridex_ediel_inbound_context.require_v1(p_company_id uuid,p_message_id uuid)
      returns jsonb language sql as $$select jsonb_build_object('actorRole','electricity_supplier','legalEdielId',m.receiver_ediel_id,
        'environment',m.environment,'family',m.message_family,'code',m.message_code)
        from public.ediel_messages m where m.company_id=$1 and m.id=$2 $$;
      create or replace function gridex_ediel_source_rules.require_v1(p_company_id uuid,p_message_id uuid)
      returns jsonb language sql as $$select '{}'::jsonb$$;`)
    for (const n of [1, 3]) await seedTwoTenants(db, {
      companyA: id(n), companyB: id(n + 1), adminA: id(n + 10), adminB: id(n + 11),
    }, ['metering.write', 'customers.write', 'contracts.write', 'communication.write'])
    for (const { company, actor, supplier, customer } of parties) {
      await seed("insert into public.tenant_ediel_profiles(company_id,environment,is_enabled,valid_from) values($1,'test',true,'2026-01-01Z')", [company])
      await seed(`insert into public.tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from)
        values($1,'test',$2,'EdielId',$3,'2026-01-01Z')`, [company, actor, supplier])
      await seed(`insert into public.tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from)
        values($1,'test',$2,'electricity_supplier','2026-01-01Z')`, [company, actor])
      await seed(`insert into public.customers(id,company_id,customer_type,status,customer_number,full_name)
        values($1,$2,'private','active','SYNTH','Testkund')`, [customer, company])
    }
  }, 120000)
  afterAll(async () => { await db?.close() })
}

async function sourceMessage(p: Party, objects: Entry[], sender: string, reason: string, code: 'Z04' | 'Z05') {
  const source = randomUUID()
  const segments = ['UNH+M+PRODAT:D:97A:UN:E2SE6A', 'BGM+' + code + '+DOC+9', 'NAD+FR+' + sender + ':160:SVK',
    'NAD+DO+' + p.supplier + ':160:SVK', ...objects.flatMap((o, i) => [
      'LIN+' + (i + 1) + '++' + o.point + ':::9',
      code === 'Z04' ? 'DTM+92:202601010000:203' : 'DTM+93:' + (o.end ?? '202706302300') + ':203',
      'CCI++Z13', 'CAV+' + reason, 'RFF+LI:' + (o.li ?? 'LI-' + o.point), 'RFF+Z05:' + (o.area ?? 'TES'),
      'NAD+UD+' + (o.identity ?? 'PERSON-A') + ':SE1:260', 'NAD+IT+' + o.point + '::9', 'NAD+Z02+55555:160:SVK',
    ])]
  const raw = ['UNB+UNOC:3+' + sender + ':14+' + p.supplier + ':14+270701:1200+I++23-DDQ-PRODAT++1++1',
    ...segments, 'UNT+' + (segments.length + 1) + '+M', 'UNZ+1+I', ''].join("'")
  await seed(`insert into public.ediel_messages(id,company_id,environment,direction,message_family,message_code,status,raw_payload,
    message_received_at,application_reference,sender_ediel_id,receiver_ediel_id)
    values ($1,$2,'test','inbound','PRODAT',$3,'received',$4,'2027-07-01T10:00Z','23-DDQ-PRODAT',$5,$6)`, [source, p.company, code, raw, sender, p.supplier])
  await seed(`insert into gridex_received_sources.sources(source_message_id,company_id,environment,origin,message_code,raw_payload,payload_hash)
    values($1,$2,'test','database_insert',$3,$4,encode(sha256(convert_to($4,'UTF8')),'hex'))`, [source, p.company, code, raw])
  const sourcePayloadHash = createHash('sha256').update(raw).digest('hex')
  const scopes = (await query<{point: string; segment: number}>(`select x#>>'{elements,3,0}' point,(x->>'index')::int segment
    from jsonb_array_elements(gridex_received_sources.closure_wire_tokens_v2($1))x where x->>'tag'='LIN' order by segment`, [raw]))
    .map(({ point, segment }, i) => ({
      objectId: point, identityAgency: '9', messageIndex: 0, messageReference: 'M',
      registers: [{ segmentIndex: segment, lineIndex: i, lineNumber: String(i + 1), registerIndex: null, registerPosition: 1 }],
    }))
  const facts = JSON.stringify({ syntaxDecision: 'accepted', functionalDecision: 'accepted', applicationDecision: 'accepted',
    rulePackEvidence: { profileKey: null, messageProfileId: null, rulePackId: null, sourceHash: null, version: null,
      snapshot: { rulePack: null, messageProfile: null, guideSources: null } },
    registerValidation: { owner: 'validateProdatRegisterPolicy', coverage: 'canonical_register_only',
      objects: scopes.map(scope => ({ ...scope, disposition: 'accepted', reasons: [] })) } })
  await seed(`insert into gridex_received_sources.validation_assessments(id,source_message_id,company_id,environment,source_payload_hash,facts_text,facts_hash)
    values(gen_random_uuid(),$1,$2,'test',encode(sha256(convert_to($3,'UTF8')),'hex'),$4,encode(sha256(convert_to($4,'UTF8')),'hex'))`,
  [source, p.company, raw, facts])
  const application = JSON.stringify({ version: 1, owner: 'canonical-prodat-application-all-v1', coverage: 'canonical_own_application_only',
    sourcePayloadHash, headerDecision: 'accepted', objects: scopes.map(scope => ({ ...scope, applicationDecision: 'accepted', reasonCodes: [] })) })
  await seed(`insert into gridex_received_sources.prodat_application_facets
    select id,source_message_id,company_id,environment,source_payload_hash,$2,encode(sha256(convert_to($2,'UTF8')),'hex')
    from gridex_received_sources.validation_assessments where source_message_id=$1`, [source, application])
  await seed(`insert into gridex_received_sources.prodat_response_facets
    select id,source_message_id,company_id,environment,source_payload_hash,$2,encode(sha256(convert_to($2,'UTF8')),'hex')
    from gridex_received_sources.validation_assessments where source_message_id=$1`, [source, JSON.stringify({ responses: [] })])
  return source
}

export async function start(p: Party, point: string, direction = 'consumption') {
  const source = await sourceMessage(p, [{ point }], '54321', 'Z26', 'Z04')
  const meter = randomUUID(), period = randomUUID()
  await seed(`insert into public.metering_points(id,company_id,customer_id,site_id,ediel_metering_point_id,metering_point_id,
    grid_area_code,grid_owner_ediel_id,measurement_type,product_direction)
    values($1,$2,$3,gen_random_uuid(),$4,$4,'TES','54321',$5,$5)`, [meter, p.company, p.customer, point, direction])
  await seed(`insert into public.customer_supply_periods(id,company_id,customer_id,metering_point_id,start_date,market_start_at,status,source_message_id,metadata)
    values($1,$2,$3,$4,'2026-01-01','2026-01-01 00:00+01','active',$5,$6)`,
  [period, p.company, p.customer, meter, source, { sourceObject: { point } }])
  await seed(`insert into gridex_received_sources.supply_source_transitions(source_message_id,company_id,payload_hash,source_code,
    source_objects,previous_states,resulting_states,qualified_switch_ids,actor_user_id)
    select m.id,m.company_id,encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex'),'Z04',
    gridex_received_sources.normal_switch_wire_v1(m.raw_payload)->'objects','[]',jsonb_build_array(to_jsonb(p)), '{}',$3
    from public.ediel_messages m join public.customer_supply_periods p on p.source_message_id=m.id
    where m.id=$1 and p.id=$2`, [source, period, p.actor])
  return { source, period, customer: p.customer, meter, point }
}

export function end(p: Party, objects: Entry[], sender = '54321', reason = 'Z23') {
  return sourceMessage(p, objects, sender, reason, 'Z05')
}

export async function apply(p: Party, source: string) {
  await db.exec('set role service_role')
  try {
    return (await query<{r: Result}>('select public.ediel_apply_supply_source_v1($1,$2,$3) r', [p.company, source, p.actor]))[0].r
  } finally { await db.exec('reset role') }
}
