// R44.3 rad 256 (G03, P3/M09): egen DGI-läsning utan självgrant. Riktiga SQL-funktioner ur
// supabase/schema.sql (beneficiary_series_page_filtered_v2, ediel_beneficiary_series_page_v1,
// export-kön, ediel_service_assignment_assessment_v1, wire_tokens_v1, dygnsskiftet) och
// framåtmigreringen 20261221300000 körs i PGlite bakom de riktiga API-routerna och
// beneficiaryExport-adaptern. Syntetiska: medlemskap, lås, nativ bevisgranskning,
// inkommande kontext, källroll och Z14-källans aktualitet. Endast syntetiska data.
import { installBeneficiaryExports, installBeneficiaryPermissions, installSiteHistory, installSiteLockTrigger } from './helpers/beneficiaryPermissions'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GET as seriesGET } from '@/app/api/ediel/beneficiary/series/[seriesId]/route'
import { GET as exportGET } from '@/app/api/ediel/beneficiary/exports/[jobId]/route'
import { POST as exportPOST } from '@/app/api/ediel/beneficiary/series/[seriesId]/exports/route'
import { GET as attachmentGET } from '@/app/api/admin/mail-review/[id]/attachments/[part]/route'
import { runBeneficiaryExports } from '@/lib/ediel/services/beneficiaryExport'

type Guard = { companyId: string | null; userId: string; isPlatformAdmin: boolean }
const ports = vi.hoisted(() => ({ guard: null as null | Guard, db: null as null | import('@electric-sql/pglite').PGlite, errors: [] as string[] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/apiGuards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/apiGuards')>(),
  requireAdminApiAccess: async () => ({ guard: ports.guard }),
}))
const rpcArgs = new Map([
  ['ediel_beneficiary_series_page_v1', ['beneficiary_company_id', 'actor_user_id', 'grant_id', 'expected_grant_version',
    'purpose', 'series_id', 'fields', 'start', 'end', 'limit', 'after_at', 'after_id']],
  ['ediel_queue_beneficiary_export_v1', ['beneficiary_company_id', 'actor_user_id', 'idempotency_key', 'grant_id',
    'expected_grant_version', 'purpose', 'series_id', 'fields', 'start', 'end', 'limit', 'after_at', 'after_id']],
  ['ediel_read_beneficiary_export_v1', ['beneficiary_company_id', 'actor_user_id', 'job_id']],
  ['ediel_claim_beneficiary_exports_v1', ['beneficiary_company_id', 'actor_user_id', 'limit']],
  ['ediel_execute_beneficiary_export_v1', ['beneficiary_company_id', 'actor_user_id', 'job_id', 'lease_token']],
  ['gridex_manual_mail_original_part_v1', ['message_id', 'mime_part', 'company_id']],
])
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: async (name: string, args: Record<string, unknown>) => {
      const keys = rpcArgs.get(name)
      if (!keys || !ports.db) throw Error(name)
      try {
        const { rows } = await ports.db.query<{ result: unknown }>('SELECT public.' + name + '(' + keys.map((_, i) => '$' + (i + 1)).join(',') + ') AS result', keys.map(k => args['p_' + k]))
        return { data: rows[0].result, error: null }
      } catch (error) {
        ports.errors.push((error as Error).message)
        return { data: null, error }
      }
    },
    // Only the two statements of the mail-review attachment route are served.
    from: (table: string) => ({
      select: (columns: string) => ({
        eq: (column: string, value: unknown) => ({
          maybeSingle: async () => {
            if (table !== 'manual_inbound_messages' || columns !== 'id,company_id' || column !== 'id') throw Error(table)
            const { rows } = await ports.db!.query('SELECT id,company_id FROM manual_inbound_messages WHERE id=$1', [value])
            return { data: rows[0] ?? null, error: null }
          },
        }),
      }),
      insert: async (row: Record<string, unknown>) => {
        if (table !== 'audit_logs') throw Error(table)
        await ports.db!.query('INSERT INTO audit_logs SELECT * FROM jsonb_populate_record(NULL::audit_logs,$1::jsonb)', [JSON.stringify(row)])
        return { error: null }
      },
    }),
  },
}))

const uid = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
// provider = Gridex som DGI (källa, Z14-tillstånd och serier). beneficiary = separat mottagarbolag
// med extern grund. alfa = bolag ALFA utan egen rätt. operator är medlem i alla tre (delad operatör).
const provider = uid(1), beneficiary = uid(2), operator = uid(3), customer = uid(4), alfa = uid(33)
const alfaUser = uid(34), reviewer = uid(35)
const assignment = uid(5), grant = uid(6), seriesP = uid(7), permission = uid(8), link = uid(9), seriesQ = uid(19)
const z14 = uid(17), mail = uid(40)
const schema = readFileSync('supabase/schema.sql', 'utf8')
function routine(name: string, delimiter = '$$;') {
  const start = schema.indexOf('CREATE FUNCTION ' + name + '(')
  const end = schema.indexOf(delimiter, start)
  if (start < 0 || end < 0) throw Error(name)
  return schema.slice(start, end + delimiter.length).replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION')
}
function check(table: string, name: string) {
  const body = schema.slice(schema.indexOf('CREATE TABLE public.' + table + ' ('))
  const line = body.slice(0, body.indexOf('\n);')).split('\n').find(row => row.trim().startsWith('CONSTRAINT ' + name + ' CHECK'))
  if (!line) throw Error(name)
  return 'ALTER TABLE ' + table + ' ADD ' + line.trim().replace(/,$/, '') + ';'
}

async function setup() {
  const db = new PGlite()
  ports.db = db
  ports.errors = []
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA gridex_ediel_ack_replay; CREATE SCHEMA gridex_ediel_services;
    CREATE SCHEMA gridex_ediel_inbound_context; CREATE SCHEMA gridex_utilts_binding; CREATE SCHEMA gridex_service_administration;
    CREATE TABLE auth.users(id uuid PRIMARY KEY); INSERT INTO auth.users VALUES ('${operator}'),('${alfaUser}'),('${reviewer}');
    CREATE TABLE companies(id uuid PRIMARY KEY); INSERT INTO companies VALUES ('${provider}'),('${beneficiary}'),('${alfa}');
    CREATE TABLE user_profiles AS SELECT id,'active'::text user_status FROM auth.users;
    CREATE TABLE company_memberships(company_id uuid,user_id uuid,status text,is_active boolean,accepted_at timestamptz,PRIMARY KEY(company_id,user_id));
    INSERT INTO company_memberships VALUES ('${beneficiary}','${operator}','active',true,now()),('${provider}','${operator}','active',true,now()),
      ('${alfa}','${operator}','active',true,now()),('${alfa}','${alfaUser}','active',true,now());
    CREATE TABLE ediel_service_assignments AS SELECT '${assignment}'::uuid id,'${provider}'::uuid company_id,
      '${beneficiary}'::uuid beneficiary_company_id,'${customer}'::uuid customer_id,'analysis'::text purpose,
      ARRAY['point'] object_ids,ARRAY['product'] product_ids,ARRAY['quantity','reading_at'] field_sets,
      '2026-01-01'::timestamptz data_start,'2026-03-01'::timestamptz data_end,'2000-01-01'::timestamptz valid_from,
      NULL::timestamptz valid_to,'test'::text environment,'${uid(11)}'::uuid provider_actor_id,'V'::text mode,1::bigint version,
      '${uid(15)}'::uuid dso_actor_id;
    CREATE TABLE ediel_service_evidence AS SELECT company_id,id assignment_id,unnest(ARRAY['end_user_contract',
      'dso_contract','service_contract','downstream_use','privacy_roles']) kind,NULL::uuid transport_relation_id,
      NULL::uuid transport_actor_id FROM ediel_service_assignments;
    CREATE TABLE tenant_counterparty_relations(id uuid,company_id uuid,environment text,relation_type text,
      is_enabled boolean,counterparty_actor_id uuid,valid_from timestamptz,valid_to timestamptz);
    CREATE TABLE ediel_data_access_grants AS SELECT '${grant}'::uuid id,company_id,beneficiary_company_id,
      id assignment_id,'${link}'::uuid permission_link_id,2::bigint version,'active'::text status,
      NULL::timestamptz revoked_at,purpose,object_ids,product_ids,field_sets fields,data_start,'2026-02-01'::timestamptz data_end,
      valid_from,valid_to FROM ediel_service_assignments;
    ALTER TABLE ediel_data_access_grants ADD PRIMARY KEY(id);
    ${check('ediel_data_access_grants', 'ediel_data_access_grants_check')}
    ${check('ediel_data_access_grants', 'ediel_data_access_grants_check3')}
    ${check('ediel_service_assignments', 'ediel_service_assignments_check')}
    CREATE TABLE ediel_assignment_permission_links AS SELECT '${link}'::uuid id,company_id,id assignment_id,
      '${permission}'::uuid permission_id FROM ediel_service_assignments;
    CREATE TABLE metering_permissions(id uuid,company_id uuid,customer_id uuid,status text,source_z14_message_id uuid,inbound_z14_message_id uuid);
    INSERT INTO metering_permissions VALUES ('${permission}','${provider}','${customer}','approved',NULL,'${z14}');
    CREATE TABLE metering_permission_sites(id uuid,company_id uuid,metering_permission_id uuid,customer_id uuid,facility_id text,
      status text,start_at timestamptz,end_at timestamptz,permission_end_at timestamptz,metadata jsonb);
    INSERT INTO metering_permission_sites VALUES ('${uid(18)}','${provider}','${permission}','${customer}','point','approved',
      '2026-01-01',NULL,NULL,'{"source":"inbound_prodat_z14","edielMessageId":"${z14}","mode":"S17","product":"product"}');
    CREATE TABLE ediel_messages(id uuid,company_id uuid,environment text,direction text DEFAULT 'inbound',
      message_family text DEFAULT 'UTILTS',message_code text DEFAULT 'E66',raw_payload text);
    INSERT INTO ediel_messages VALUES ('${uid(12)}','${provider}','test','inbound','UTILTS','E66',
      $wire$UNB+UNOC:3+54321:ZZ+21660:ZZ+260930:1200+S++23-DGI-E66-T'NAD+MS+54321:160:SVK'$wire$),
      ('${z14}','${provider}','test','inbound','PRODAT','Z14',NULL);
    CREATE TABLE meter_reading_series(id uuid PRIMARY KEY,company_id uuid,source_ediel_message_id uuid,message_code text DEFAULT 'E66',
      series_kind text DEFAULT 'actual',external_metering_point_id text,product_id text DEFAULT 'product',
      period_start timestamptz DEFAULT '2026-01-01',period_end timestamptz DEFAULT '2026-03-01',registration_date date,resolution text);
    INSERT INTO meter_reading_series(id,company_id,source_ediel_message_id,external_metering_point_id)
      VALUES ('${seriesP}','${provider}','${uid(12)}','point'),('${seriesQ}','${provider}','${uid(12)}','pointQ');
    CREATE TABLE platform_actor_identifiers AS SELECT '${uid(15)}'::uuid actor_id,'ediel_id'::text identifier_type,
      '54321'::text identifier_value,true is_verified,NULL::date valid_from,NULL::date valid_to;
    CREATE TABLE meter_reading_values(id uuid,company_id uuid,series_id uuid,reading_at timestamptz,quantity numeric,unit text,quality text,qualifier text);
    INSERT INTO meter_reading_values VALUES
      ('${uid(21)}','${provider}','${seriesP}','2026-01-01T00:00:00Z',1.000,'kWh','56',NULL),
      ('${uid(22)}','${provider}','${seriesP}','2026-01-10T12:00:00Z',17.250,'kWh','56',NULL),
      ('${uid(23)}','${provider}','${seriesP}','2026-02-01T00:00:00Z',99.000,'kWh','56',NULL),
      ('${uid(24)}','${provider}','${seriesQ}','2026-01-10T12:00:00Z',42.000,'kWh','56',NULL);
    CREATE TABLE gridex_utilts_binding.contracts AS SELECT s.company_id,s.id series_id,s.source_ediel_message_id source_message_id,
      'tx-'||s.external_metering_point_id transaction_id,1 contract_version,c contract,encode(sha256(convert_to(c::text,'UTF8')),'hex') contract_hash
      FROM meter_reading_series s CROSS JOIN LATERAL (SELECT jsonb_build_object('version',1,'seriesKind','actual','messageCode','E66',
        'observations',jsonb_build_array(jsonb_build_object('externalPoint',s.external_metering_point_id,'productCode','product'))) c) x;
    CREATE TABLE gridex_ediel_services.projection_receipts(id uuid DEFAULT gen_random_uuid(),company_id uuid,
      beneficiary_company_id uuid,actor_user_id uuid,source_message_id uuid,series_id uuid,grant_id uuid,
      grant_version bigint,proof_hash text UNIQUE,proof jsonb);
    CREATE TABLE manual_inbound_messages(id uuid PRIMARY KEY,company_id uuid,attachments jsonb);
    CREATE TABLE audit_logs(id uuid DEFAULT gen_random_uuid(),company_id uuid,actor_user_id uuid,entity_type text,entity_id text,action text,metadata jsonb);
    CREATE FUNCTION gridex_utilts_binding.stored_contract_v1(uuid,uuid,text) RETURNS jsonb LANGUAGE sql AS $$
      SELECT contract FROM gridex_utilts_binding.contracts WHERE company_id=$1 AND source_message_id=$2 AND transaction_id=$3 $$;
    ${routine('gridex_utilts_binding.wire_tokens_by_split_v1')}
    ${routine('gridex_utilts_binding.wire_tokens_v1', '$_$;')}
    ${routine('public.gridex_stockholm_next_day_boundary_v1')}
    CREATE FUNCTION gridex_service_administration.permission_matches_assignment_v1(ediel_service_assignments,metering_permissions)
      RETURNS boolean LANGUAGE sql AS $$ SELECT ($1).customer_id=($2).customer_id AND ($1).company_id=($2).company_id $$;
    CREATE FUNCTION public.ediel_permission_source_is_current_v1(uuid,uuid,uuid) RETURNS boolean LANGUAGE sql AS $$
      SELECT $1='${provider}' AND $2='${permission}' AND $3='${z14}' $$;
    CREATE FUNCTION gridex_ediel_ack_replay.lock_current_graph_v2() RETURNS void LANGUAGE sql AS 'SELECT';
    CREATE FUNCTION gridex_ediel_services.lock_evidence_graph_v1() RETURNS void LANGUAGE sql AS 'SELECT';
    CREATE FUNCTION gridex_ediel_inbound_context.require_v1(uuid,uuid) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
    CREATE FUNCTION gridex_ediel_ack_replay.require_current_source_role_v2(uuid,text,uuid) RETURNS jsonb LANGUAGE sql AS $$
      SELECT '{"legalActorId":"${uid(11)}","actorRole":"energy_service_company","environment":"test","direction":"inbound",
        "family":"UTILTS","code":"E66","applicationReference":"23-DGI-E66-T"}'::jsonb $$;
    CREATE FUNCTION gridex_actor_has_company_permission(uuid,uuid,text) RETURNS boolean LANGUAGE sql AS $$ SELECT $3='metering.read' $$;
    CREATE FUNCTION gridex_ediel_services.assignment_assessment_basis_v1(uuid,uuid) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"status":"authorized"}'::jsonb $$;
    CREATE FUNCTION gridex_ediel_services.review_current_v1(ediel_service_evidence) RETURNS boolean LANGUAGE sql AS 'SELECT true';
    ${routine('public.ediel_service_assignment_assessment_v1')}
    ${routine('gridex_ediel_ack_replay.beneficiary_series_page_filtered_v2')}
    ${routine('public.ediel_beneficiary_series_page_v1')}
  `)
  await installBeneficiaryExports(db)
  await installBeneficiaryPermissions(db)
  await installSiteHistory(db)
  await applyForwardMigration(db, '20261221300000_ediel_g03_permission_end_read_fence')
  return db
}
afterEach(async () => { await ports.db?.close(); ports.db = null; ports.guard = null })

const as = (companyId: string | null, userId = operator, isPlatformAdmin = false) => { ports.guard = { companyId, userId, isPlatformAdmin } }
const window = { start: '2026-01-01T00:00:00Z', end: '2026-02-01T00:00:00Z' }
function query(over: Partial<Record<'start' | 'end' | 'purpose' | 'fields', string>> = {}) {
  return new URLSearchParams({ grantId: grant, grantVersion: '2', purpose: 'analysis', fields: 'quantity', ...window, ...over })
}
async function read(series = seriesP, over: Parameters<typeof query>[0] = {}) {
  return seriesGET(new NextRequest('https://example.invalid/series?' + query(over), { headers: { 'x-company-id': beneficiary } }),
    { params: Promise.resolve({ seriesId: series }) })
}
async function enqueue(key: string, series = seriesP, over: Parameters<typeof query>[0] = {}) {
  return exportPOST(new NextRequest('https://example.invalid/exports?' + query(over), {
    method: 'POST', headers: { 'x-company-id': beneficiary }, body: JSON.stringify({ idempotencyKey: key }),
  }), { params: Promise.resolve({ seriesId: series }) })
}
async function fetchJob(jobId: string) {
  return exportGET(new NextRequest('https://example.invalid/export', { headers: { 'x-company-id': beneficiary } }), { params: Promise.resolve({ jobId }) })
}
const denied = { error: 'Projekteringen kunde inte auktoriseras eller läsas.' }
const quantities = async (response: Response) => ((await response.json()) as { rows: { quantity: string }[] }).rows.map(row => row.quantity)
const count = async (sql: string) => Number((await ports.db!.query<{ n: number }>('SELECT count(*)::int n FROM ' + sql)).rows[0].n)
// Exakt 327 (Z15) och det dygnsskifte i svensk tid där rätten upphör enligt 20261211000500.
async function terminate(at: string) {
  await ports.db!.query(`UPDATE metering_permission_sites SET permission_end_at=$1::timestamptz,
    end_at=public.gridex_stockholm_next_day_boundary_v1($1::timestamptz)`, [at])
}

describe('G03 egen DGI-läsning kräver faktisk extern rätt, ingen självgrant', { timeout: 30000 }, () => {
  it('Gridex som DGI med eget Z14-tillstånd kan varken skapa självgrant eller läsa/exportera utan rätt', async () => {
    const db = await setup()
    await expect(db.query(`INSERT INTO ediel_data_access_grants SELECT '${uid(60)}',company_id,company_id,assignment_id,permission_link_id,1,
      'active',NULL,purpose,object_ids,product_ids,fields,data_start,data_end,valid_from,valid_to FROM ediel_data_access_grants`)).rejects.toThrow('ediel_data_access_grants_check')
    await expect(db.query('UPDATE ediel_data_access_grants SET beneficiary_company_id=company_id')).rejects.toThrow('ediel_data_access_grants_check')
    await expect(db.query('UPDATE ediel_service_assignments SET beneficiary_company_id=company_id')).rejects.toThrow('ediel_service_assignments_check')
    // Råfil, approved Z14, site och serie finns hos Gridex – men rätten är utfärdad till ett annat bolag.
    as(provider)
    const own = await read()
    expect(own.status).toBe(403)
    expect(await own.json()).toEqual(denied)
    expect((await enqueue(uid(41))).status).toBe(403)
    expect(await runBeneficiaryExports({ beneficiaryCompanyId: provider, actorUserId: operator })).toEqual({ claimed: 0, completed: 0, blocked: 0 })
    expect(ports.errors).toEqual(['query returned no rows', 'query returned no rows'])
    expect(await count('gridex_ediel_exports.jobs')).toBe(0)
    expect(await count('gridex_ediel_services.projection_receipts')).toBe(0)
    // Kontroll: samma operatör i det bolag som har den externa grunden får läsa.
    as(beneficiary)
    expect((await read()).status).toBe(200)
  })

  it('rätt för punkt P ger inte punkt Q, och Z14-site styr punkten även när grant och uppdrag breddas', async () => {
    const db = await setup()
    as(beneficiary)
    expect(await quantities(await read(seriesP))).toEqual(['1.000', '17.250'])
    expect((await read(seriesQ)).status).toBe(403)
    expect((await read(seriesP, { purpose: 'marketing' })).status).toBe(403)
    expect((await enqueue(uid(42), seriesQ)).status).toBe(403)
    expect(ports.errors.splice(0)).toEqual(['ediel_series_outside_grant', 'ediel_projection_outside_grant', 'ediel_series_outside_grant'])
    await db.exec(`UPDATE ediel_service_assignments SET object_ids=ARRAY['point','pointQ'];
      UPDATE ediel_data_access_grants SET object_ids=ARRAY['point','pointQ']`)
    const widened = await read(seriesQ)
    expect(widened.status).toBe(403)
    expect(await widened.json()).toEqual(denied)
    expect(ports.errors.splice(0)).toEqual(['ediel_permission_object_not_approved'])
    expect(await count('gridex_ediel_exports.jobs')).toBe(0)
  })

  it('intervallet är start inklusive och slut exklusive, både för grant och Z14-site', async () => {
    const db = await setup()
    as(beneficiary)
    expect(await quantities(await read())).toEqual(['1.000', '17.250'])
    for (const over of [{ end: '2026-02-01T00:00:00.001Z' }, { start: '2025-12-31T23:59:59.999Z' }, { start: '2026-02-01T00:00:00Z', end: '2026-02-02T00:00:00Z' }])
      expect((await read(seriesP, over)).status).toBe(403)
    expect(ports.errors.splice(0)).toEqual(['ediel_projection_outside_grant', 'ediel_projection_outside_grant', 'ediel_projection_outside_grant'])
    await db.exec(`UPDATE metering_permission_sites SET start_at='2026-01-10T12:00:00Z',end_at='2026-01-20T00:00:00Z'`)
    expect(await quantities(await read(seriesP, { start: '2026-01-10T12:00:00Z', end: '2026-01-20T00:00:00Z' }))).toEqual(['17.250'])
    expect((await read(seriesP, { start: '2026-01-10T11:59:59.999Z', end: '2026-01-20T00:00:00Z' })).status).toBe(403)
    expect((await read(seriesP, { start: '2026-01-10T12:00:00Z', end: '2026-01-20T00:00:00.001Z' })).status).toBe(403)
    expect(ports.errors.splice(0)).toEqual(['ediel_permission_object_not_approved', 'ediel_permission_object_not_approved'])
    // Grantens giltighet: valid_to = transaktionens now() är redan utgången, ett ögonblick senare är giltig.
    const call = `SELECT public.ediel_beneficiary_series_page_v1('${beneficiary}','${operator}','${grant}',2,'analysis','${seriesP}',
      ARRAY['quantity'],'2026-01-10T12:00:00Z','2026-01-20T00:00:00Z',100,NULL,NULL)`
    await db.exec('BEGIN')
    await db.exec(`UPDATE ediel_data_access_grants SET valid_to=now()`)
    await expect(db.query(call)).rejects.toThrow('ediel_grant_not_current')
    await db.exec('ROLLBACK; BEGIN')
    // 20270120170001 kontrollerar även satsens start. Sätt tiden och läs i samma sats.
    await db.exec(`CREATE FUNCTION pg_temp.just_valid() RETURNS jsonb LANGUAGE plpgsql AS $$
      BEGIN
        UPDATE ediel_data_access_grants SET valid_to=statement_timestamp()+interval '1 microsecond';
        RETURN (${call});
      END $$`)
    expect((await db.query('SELECT pg_temp.just_valid() AS page')).rows).toMatchObject([{page:{rows:[{quantity:'17.250'}]}}])
    await db.exec('ROLLBACK')
  })

  it('Z15-upphörande låser även ett framtida slut direkt utan dagligt stängningsjobb', async () => {
    const db = await setup()
    await installSiteLockTrigger(db)
    as(beneficiary)
    expect((await read()).status).toBe(200)
    await terminate(new Date(Date.now() + 2 * 86400000).toISOString())
    expect((await read()).status).toBe(403)
    expect(ports.errors.splice(0)).toEqual(['ediel_permission_object_not_approved'])
    expect(await count("gridex_ediel_ack_replay.metering_permission_data_locks WHERE reason='z15v' AND unlocked_at IS NULL")).toBe(1)
    await db.exec('UPDATE metering_permission_sites SET permission_end_at=NULL,end_at=NULL')
    expect((await read()).status).toBe(200)
    // Platsen står kvar som approved tills gridex_close_permissions_at_day_boundary_v1 har körts.
    await terminate(new Date(Date.now() - 2 * 86400000).toISOString())
    const ended = await read()
    expect(ended.status).toBe(403)
    expect(await ended.json()).toEqual(denied)
    expect((await enqueue(uid(43))).status).toBe(403)
    expect(ports.errors.splice(0)).toEqual(['ediel_permission_object_not_approved', 'ediel_permission_object_not_approved'])
  })

  it('återkallad eller upphörd rätt nekas även för redan köat och redan levererat exportjobb vid läsning', async () => {
    const db = await setup()
    as(beneficiary)
    const first = await enqueue(uid(44))
    expect(first.status).toBe(202)
    const { jobId: queuedJob } = await first.json() as { jobId: string }
    await db.exec(`UPDATE ediel_data_access_grants SET status='revoked',revoked_at=now()`)
    expect(await runBeneficiaryExports({ beneficiaryCompanyId: beneficiary, actorUserId: operator })).toEqual({ claimed: 1, completed: 0, blocked: 1 })
    expect((await fetchJob(queuedJob)).status).toBe(403)
    expect(await count('gridex_ediel_exports.results')).toBe(0)
    await db.exec(`UPDATE ediel_data_access_grants SET status='active',revoked_at=NULL`)
    ports.errors = []

    const second = await enqueue(uid(45))
    const { jobId } = await second.json() as { jobId: string }
    expect(await runBeneficiaryExports({ beneficiaryCompanyId: beneficiary, actorUserId: operator })).toEqual({ claimed: 1, completed: 1, blocked: 0 })
    const delivered = await fetchJob(jobId)
    expect(delivered.status).toBe(200)
    expect(await delivered.json()).toMatchObject({ status: 'completed', page: { rows: [{ quantity: '1.000' }, { quantity: '17.250' }] } })
    await installSiteLockTrigger(db)
    const revocations: [string, string, string][] = [
      [`UPDATE metering_permissions SET status='revoked'`, `UPDATE metering_permissions SET status='approved'`, 'ediel_market_permission_not_approved'],
      [`UPDATE metering_permission_sites SET status='ended'`, `UPDATE metering_permission_sites SET status='approved'`, 'ediel_permission_object_not_approved'],
      [`UPDATE ediel_data_access_grants SET valid_to=now()-interval '1 second',valid_from='2000-01-01'`, `UPDATE ediel_data_access_grants SET valid_to=NULL`, 'ediel_grant_not_current'],
      [`UPDATE metering_permission_sites SET permission_end_at=now()-interval '2 days',end_at=public.gridex_stockholm_next_day_boundary_v1(now()-interval '2 days')`,
        `UPDATE metering_permission_sites SET permission_end_at=NULL,end_at=NULL`, 'ediel_permission_object_not_approved'],
    ]
    for (const [revoke, restore, error] of revocations) {
      await db.exec(revoke)
      const result = await fetchJob(jobId)
      expect(result.status).toBe(403)
      expect(await result.json()).toEqual({ error: 'Exporten kunde inte auktoriseras eller läsas.' })
      expect(ports.errors.splice(0)).toEqual([error])
      await db.exec(restore)
      expect((await fetchJob(jobId)).status).toBe(200)
    }
  })

  it('ALFA utan egen rätt nekas via export och gemensam inkorg; plattformsgranskning ger ingen bolagsrätt', async () => {
    const db = await setup()
    const raw = Buffer.from(`UNB+UNOC:3+54321:ZZ+21660:ZZ+260930:1200+S++23-DGI-E66-T'LOC+172+point::9'QTY+220:17.250'`)
    const attachment = { mimePart: 2, filename: 'e66.edi', sizeBytes: raw.length, contentBase64: raw.toString('base64'), sha256: createHash('sha256').update(raw).digest('hex') }
    // Gridex hanterar den gemensamma kommunikationen som ombud; råfilen ligger i plattformens förvar.
    await db.exec(readFileSync('supabase/migrations/20270120679950_manual_mail_original_part.sql', 'utf8'))
    await db.query('INSERT INTO manual_inbound_messages VALUES ($1,NULL,$2::jsonb),($3,$4,$2::jsonb)', [mail, JSON.stringify([attachment]), uid(41), provider])
    as(beneficiary)
    const queued = await enqueue(uid(46))
    const { jobId } = await queued.json() as { jobId: string }
    expect(await runBeneficiaryExports({ beneficiaryCompanyId: beneficiary, actorUserId: operator })).toEqual({ claimed: 1, completed: 1, blocked: 0 })
    const grantsBefore = (await db.query('SELECT * FROM ediel_data_access_grants')).rows

    for (const user of [alfaUser, operator]) {
      as(alfa, user)
      expect((await read()).status).toBe(403)
      expect((await enqueue(uid(47))).status).toBe(403)
      expect((await fetchJob(jobId)).status).toBe(403)
      expect(await runBeneficiaryExports({ beneficiaryCompanyId: alfa, actorUserId: user })).toEqual({ claimed: 0, completed: 0, blocked: 0 })
      // Medlem i ALFA, men ingen grant är utfärdad till ALFA.
      expect(ports.errors.splice(0)).toEqual(['query returned no rows', 'query returned no rows', 'ediel_export_not_found'])
      for (const id of [mail, uid(41)]) {
        const blocked = await attachmentGET(new Request('https://example.invalid/a'), { params: Promise.resolve({ id, part: '2' }) })
        expect(blocked.status).toBe(403)
        expect(await blocked.json()).toEqual({ error: 'Endast plattformsadmin kan granska originalbilagor.' })
      }
    }
    // IN.16: varje nekande loggas med aktör, eget bolag, begärt objekt och skäl. Inget värde och inget ägarbolag.
    const denials = (await db.query<{ company_id: string; actor_user_id: string; entity_id: string; metadata: unknown }>(
      `SELECT company_id,actor_user_id,entity_id,metadata FROM audit_logs WHERE action='access_denied'`)).rows
    expect(denials).toHaveLength(await count('audit_logs'))
    for (const user of [alfaUser, operator]) {
      expect(denials.filter(row => row.actor_user_id === user).map(({ company_id, entity_id, metadata }) => [company_id, entity_id, metadata])).toEqual([
        [alfa, seriesP, { operation: 'read', reason: 'sqlstate_P0002' }], [alfa, seriesP, { operation: 'queue', reason: 'sqlstate_P0002' }],
        [alfa, jobId, { operation: 'read', reason: 'ediel_export_not_found' }],
        [alfa, mail, { operation: 'read', reason: 'platform_admin_required' }], [alfa, uid(41), { operation: 'read', reason: 'platform_admin_required' }],
      ])
    }
    await db.exec('DELETE FROM audit_logs')

    // Plattformsgranskaren ser originalet i plattformens förvar, loggat utan bolag ...
    as(null, reviewer, true)
    const original = await attachmentGET(new Request('https://example.invalid/a'), { params: Promise.resolve({ id: mail, part: '2' }) })
    expect(original.status).toBe(200)
    expect(Buffer.from(await original.arrayBuffer()).equals(raw)).toBe(true)
    expect((await db.query('SELECT company_id,actor_user_id,action FROM audit_logs')).rows).toEqual([
      { company_id: null, actor_user_id: reviewer, action: 'mail_review_attachment_access_authorized' }])
    // ... men får ingen mottagarrätt: varken i eget namn, i ALFA eller i mottagarbolaget utan medlemskap.
    for (const companyId of [null, alfa, beneficiary]) {
      as(companyId, reviewer, true)
      expect((await read()).status).toBe(403)
      expect((await fetchJob(jobId)).status).toBe(403)
    }
    expect(ports.errors.splice(0)).toEqual(['ediel_beneficiary_forbidden', 'ediel_export_not_found', 'ediel_beneficiary_forbidden', 'ediel_export_not_found'])
    expect((await db.query('SELECT * FROM ediel_data_access_grants')).rows).toEqual(grantsBefore)
    expect((await db.query('SELECT beneficiary_company_id FROM gridex_ediel_exports.jobs')).rows).toEqual([{ beneficiary_company_id: beneficiary }])
    expect((await db.query('SELECT DISTINCT beneficiary_company_id FROM gridex_ediel_services.projection_receipts')).rows).toEqual([{ beneficiary_company_id: beneficiary }])
  })

  // r443: IN.16
  it('fel ändamål, period, miljö och återkallat tillstånd nekas och loggas med skäl men utan innehåll', async () => {
    const db = await setup()
    as(beneficiary)
    const cases: Array<[string, () => Promise<Response>, string, string?, string?]> = [
      ['ändamål', () => read(seriesP, { purpose: 'marketing' }), 'ediel_projection_outside_grant'],
      ['period', () => enqueue(uid(48), seriesP, { end: '2026-02-01T00:00:00.001Z' }), 'ediel_projection_outside_grant'],
      ['miljö', () => read(), 'ediel_series_source_actor_not_qualified',
        `UPDATE ediel_messages SET environment='production' WHERE message_family='UTILTS'`, `UPDATE ediel_messages SET environment='test' WHERE message_family='UTILTS'`],
      ['återkallat', () => enqueue(uid(49)), 'ediel_grant_not_current',
        `UPDATE ediel_data_access_grants SET status='revoked',revoked_at=now()`, `UPDATE ediel_data_access_grants SET status='active',revoked_at=NULL`],
    ]
    for (const [name, call, reason, change, restore] of cases) {
      if (change) await db.exec(change)
      expect((await call()).status, name).toBe(403)
      if (restore) await db.exec(restore)
      const { rows } = await db.query<Record<string, unknown>>('DELETE FROM audit_logs RETURNING company_id,actor_user_id,entity_type,entity_id,action,metadata')
      expect(rows, name).toEqual([{ company_id: beneficiary, actor_user_id: operator, entity_type: 'ediel_meter_reading_series', entity_id: seriesP,
        action: 'access_denied', metadata: { operation: ['period', 'återkallat'].includes(name) ? 'queue' : 'read', reason } }])
    }
    // En tillåten läsning ger ingen rad om nekande.
    expect((await read()).status).toBe(200)
    expect(await count('audit_logs')).toBe(0)
  })
})
