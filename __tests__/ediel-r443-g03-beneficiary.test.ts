// r4456: NY.42
// G03. Adapted from G05 at d6d112c84. Gridex is source owner. BETA holds a distinct grant, ALFA does not. In-memory evidence only. Real export route, adapter, RPC, grant,
// assignment review loop and market permission filter. Synthetic membership,
// locks, native evidence review, inbound context and signature record.
import { isCaptured, topLevelStatements } from './helpers/forwardMigration'
import { functionDdl, readMigration } from './helpers/canonicalPgliteSchema'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { expect, it, vi } from 'vitest'
import { GET as seriesGET } from '@/app/api/ediel/beneficiary/series/[seriesId]/route'
import { GET as exportGET } from '@/app/api/ediel/beneficiary/exports/[jobId]/route'
import { POST } from '@/app/api/ediel/beneficiary/series/[seriesId]/exports/route'
import { runBeneficiaryExports } from '@/lib/ediel/services/beneficiaryExport'

const ports = vi.hoisted(() => ({ auth: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/admin/apiGuards', () => ({ requireAdminApiAccess: ports.auth }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: ports.rpc } }))
const uid = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const provider = uid(1), beneficiary = uid(2), userId = uid(3), customer = uid(4)
const assignment = uid(5), grant = uid(6), series = uid(7), permission = uid(8), link = uid(9)
const schema = readFileSync('supabase/schema.sql', 'utf8')
function routine(name: string, delimiter = '$$;') {
  const start = schema.indexOf('CREATE FUNCTION ' + name + '(')
  const end = schema.indexOf(delimiter, start)
  if (start < 0 || end < 0) throw Error(name)
  return schema.slice(start, end + delimiter.length)
}

async function setup(db: PGlite) {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA gridex_ediel_ack_replay; CREATE SCHEMA gridex_ediel_services;
    CREATE SCHEMA gridex_ediel_inbound_context; CREATE SCHEMA gridex_utilts_binding;
    CREATE TABLE auth.users(id uuid PRIMARY KEY); INSERT INTO auth.users VALUES ('${userId}');
    CREATE TABLE companies(id uuid PRIMARY KEY); INSERT INTO companies VALUES ('${provider}'), ('${beneficiary}');
    CREATE TABLE user_profiles AS SELECT id,'active'::text user_status FROM auth.users;
    CREATE TABLE company_memberships AS SELECT '${beneficiary}'::uuid company_id,'${userId}'::uuid user_id,
      'active'::text status,true is_active,now() accepted_at;
    ALTER TABLE company_memberships ADD PRIMARY KEY(company_id,user_id);
    CREATE TABLE powers_of_attorney(id uuid PRIMARY KEY,company_id uuid,customer_id uuid,status text,signed_at timestamptz,document_path text);
    INSERT INTO powers_of_attorney VALUES ('${uid(10)}','${provider}','${customer}','signed',now(),'synthetic/poa.pdf');
    CREATE TABLE ediel_service_assignments AS SELECT '${assignment}'::uuid id,'${provider}'::uuid company_id,
      '${beneficiary}'::uuid beneficiary_company_id,'${customer}'::uuid customer_id,'analysis'::text purpose,
      ARRAY['point'] object_ids,ARRAY['product'] product_ids,ARRAY['quantity'] field_sets,
      '2026-01-01'::timestamptz data_start,'2026-03-01'::timestamptz data_end,'2000-01-01'::timestamptz valid_from,
      NULL::timestamptz valid_to,'test'::text environment,'${uid(11)}'::uuid provider_actor_id;
    CREATE TABLE ediel_service_evidence AS SELECT company_id,id assignment_id,unnest(ARRAY['end_user_contract',
      'dso_contract','service_contract','downstream_use','privacy_roles']) kind,NULL::uuid transport_relation_id,
      NULL::uuid transport_actor_id FROM ediel_service_assignments;
    CREATE TABLE tenant_counterparty_relations(id uuid,company_id uuid,environment text,relation_type text,
      is_enabled boolean,counterparty_actor_id uuid,valid_from timestamptz,valid_to timestamptz);
    CREATE TABLE ediel_data_access_grants AS SELECT '${grant}'::uuid id,company_id,beneficiary_company_id,
      id assignment_id,'${link}'::uuid permission_link_id,2::bigint version,'active'::text status,
      NULL::timestamptz revoked_at,purpose,object_ids,product_ids,field_sets fields,data_start,data_end,
      valid_from,valid_to FROM ediel_service_assignments;
    ALTER TABLE ediel_data_access_grants ADD PRIMARY KEY(id);
    CREATE TABLE ediel_assignment_permission_links AS SELECT '${link}'::uuid id,company_id,id assignment_id,
      '${permission}'::uuid permission_id FROM ediel_service_assignments;
    CREATE TABLE metering_permissions(id uuid,company_id uuid,customer_id uuid,status text,
      source_z14_message_id uuid,inbound_z14_message_id uuid);
    CREATE TABLE meter_reading_series(id uuid PRIMARY KEY,company_id uuid,source_ediel_message_id uuid);
    INSERT INTO meter_reading_series VALUES ('${series}','${provider}','${uid(12)}');
    CREATE TABLE ediel_messages(id uuid,company_id uuid,environment text);
    INSERT INTO ediel_messages VALUES ('${uid(12)}','${provider}','test');
    ALTER TABLE ediel_service_assignments ADD mode text DEFAULT 'V', ADD version bigint DEFAULT 1,
      ADD dso_actor_id uuid DEFAULT '${uid(15)}';
    ALTER TABLE meter_reading_series ADD message_code text DEFAULT 'E66', ADD series_kind text DEFAULT 'actual',
      ADD external_metering_point_id text DEFAULT 'point', ADD product_id text DEFAULT 'product',
      ADD period_start timestamptz DEFAULT '2026-01-01', ADD period_end timestamptz DEFAULT '2026-03-01',
      ADD registration_date date, ADD resolution text;
    ALTER TABLE ediel_messages ADD direction text DEFAULT 'inbound', ADD message_family text DEFAULT 'UTILTS',
      ADD message_code text DEFAULT 'E66', ADD raw_payload text;
    UPDATE ediel_messages SET raw_payload=$wire$UNB+UNOC:3+54321:ZZ+21660:ZZ+260930:1200+S++23-DGI-E66-T'NAD+MS+54321:160:SVK'$wire$;
    CREATE TABLE platform_actor_identifiers AS SELECT '${uid(15)}'::uuid actor_id,'ediel_id'::text identifier_type,
      '54321'::text identifier_value,true is_verified,NULL::date valid_from,NULL::date valid_to;
    CREATE TABLE meter_reading_values AS SELECT '${uid(16)}'::uuid id,company_id,id series_id,
      '2026-01-10T12:00:00Z'::timestamptz reading_at,17.250::numeric quantity,'kWh'::text unit,
      '56'::text quality,NULL::text qualifier FROM meter_reading_series;
    CREATE TABLE gridex_utilts_binding.contracts AS SELECT company_id,id series_id,source_ediel_message_id source_message_id,
      'tx'::text transaction_id,1 contract_version,contract,encode(sha256(convert_to(contract::text,'UTF8')),'hex') contract_hash
      FROM meter_reading_series CROSS JOIN (SELECT '{"version":1,"seriesKind":"actual","messageCode":"E66",
        "observations":[{"externalPoint":"point","productCode":"product"}]}'::jsonb AS contract) c;
    CREATE TABLE gridex_ediel_services.projection_receipts(id uuid DEFAULT gen_random_uuid(),company_id uuid,
      beneficiary_company_id uuid,actor_user_id uuid,source_message_id uuid,series_id uuid,grant_id uuid,
      grant_version bigint,proof_hash text UNIQUE,proof jsonb);
    CREATE FUNCTION gridex_utilts_binding.stored_contract_v1(uuid,uuid,text) RETURNS jsonb LANGUAGE sql AS $$
      SELECT contract FROM gridex_utilts_binding.contracts WHERE company_id=$1 AND source_message_id=$2 AND transaction_id=$3 $$;
    ${routine('gridex_utilts_binding.wire_tokens_v1', '$_$;')}
    ${routine('public.gridex_stockholm_next_day_boundary_v1')}
    CREATE SCHEMA gridex_service_administration;
    CREATE FUNCTION gridex_service_administration.permission_matches_assignment_v1(ediel_service_assignments,metering_permissions)
      RETURNS boolean LANGUAGE sql AS $$ SELECT ($1).customer_id=($2).customer_id AND ($1).company_id=($2).company_id $$;
    CREATE FUNCTION public.ediel_permission_source_is_current_v1(uuid,uuid,uuid) RETURNS boolean LANGUAGE sql AS $$
      SELECT $1='${provider}' AND $2='${permission}' AND $3='${uid(17)}' $$;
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
  await db.exec(readFileSync('supabase/migrations/20261005101500_ediel_beneficiary_export_jobs.sql', 'utf8'))
  await db.exec(routine('public.ediel_read_beneficiary_export_v1').replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION'))
}

it('G03 one owner series never grants a second tenant read or export via a shared operator', async () => {
  const db = new PGlite(),alfa=uid(33)
  try {
    await setup(db)
    await db.exec(`
      INSERT INTO companies VALUES ('${alfa}');
      INSERT INTO company_memberships VALUES ('${alfa}','${userId}','active',true,now()),
        ('${provider}','${userId}','active',true,now());
      ALTER TABLE ediel_service_assignments ADD CONSTRAINT ediel_service_assignments_check CHECK (company_id<>beneficiary_company_id);
      ALTER TABLE ediel_data_access_grants ADD CONSTRAINT ediel_data_access_grants_check CHECK (company_id<>beneficiary_company_id);
      INSERT INTO metering_permissions VALUES ('${permission}','${provider}','${customer}','approved',null,'${uid(17)}');
    `)
    await expect(db.query('UPDATE ediel_data_access_grants SET beneficiary_company_id=company_id')).rejects.toThrow('ediel_data_access_grants_check')
    await expect(db.query('UPDATE ediel_service_assignments SET beneficiary_company_id=company_id')).rejects.toThrow('ediel_service_assignments_check')
    const errors: string[] = []
    ports.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      const keys = new Map([
        ['ediel_beneficiary_series_page_v1', ['beneficiary_company_id','actor_user_id','grant_id','expected_grant_version',
          'purpose','series_id','fields','start','end','limit','after_at','after_id']],
        ['ediel_queue_beneficiary_export_v1', ['beneficiary_company_id','actor_user_id','idempotency_key','grant_id',
          'expected_grant_version','purpose','series_id','fields','start','end','limit','after_at','after_id']],
        ['ediel_read_beneficiary_export_v1', ['beneficiary_company_id','actor_user_id','job_id']],
        ['ediel_claim_beneficiary_exports_v1', ['beneficiary_company_id','actor_user_id','limit']],
        ['ediel_execute_beneficiary_export_v1', ['beneficiary_company_id','actor_user_id','job_id','lease_token']],
      ]).get(name)
      if (!keys) throw Error(name)
      const sql = 'SELECT public.' + name + '(' + keys.map((_, i) => '$' + (i + 1)).join(',') + ') AS result'
      try {
        const { rows } = await db.query<{ result: unknown }>(sql, keys.map(k => args['p_' + k]))
        return { data: rows[0].result, error: null }
      } catch (error) {
        errors.push((error as Error).message)
        return { data: null, error }
      }
    })
    async function enqueue(companyId: string, idempotencyKey: string) {
      ports.auth.mockResolvedValue({ guard: { companyId, userId } })
      const query = new URLSearchParams({ grantId: grant, grantVersion: '2', purpose: 'analysis', fields: 'quantity',
        start: '2026-01-01T00:00:00Z', end: '2026-02-01T00:00:00Z' })
      return POST(new NextRequest('https://example.invalid/exports?' + query, {
        method: 'POST', headers: { 'x-company-id': beneficiary }, body: JSON.stringify({ idempotencyKey }),
      }), { params: Promise.resolve({ seriesId: series }) })
    }
    await db.exec(`
      INSERT INTO ediel_messages(id,company_id,environment,message_family,message_code)
        VALUES ('${uid(17)}','${provider}','test','PRODAT','Z14');
      UPDATE metering_permissions SET status='approved',inbound_z14_message_id='${uid(17)}';
      CREATE TABLE metering_permission_sites AS SELECT '${uid(18)}'::uuid id,company_id,id metering_permission_id,
        customer_id,'point'::text facility_id,'approved'::text status,'2026-01-01'::timestamptz start_at,
        NULL::timestamptz end_at,NULL::timestamptz permission_end_at,'{"source":"inbound_prodat_z14","edielMessageId":"${uid(17)}","mode":"S17","product":"product"}'::jsonb metadata
        FROM metering_permissions;
    `)
    // Production clock check and projection, with a synthetic expiry.
    const locks=readMigration('20270120170000_metering_permission_locks.sql')
    await db.exec(`
      ALTER TABLE ediel_service_assignments ADD scope_basis_version bigint DEFAULT 1;
      ALTER TABLE ediel_service_evidence ADD approved_assignment_version bigint DEFAULT 1,
        ADD status text DEFAULT 'verified', ADD permission_termination_reason text, ADD permission_termination_at timestamptz;
      CREATE TABLE gridex_ediel_ack_replay.metering_permission_limits(
        company_id uuid,permission_site_id uuid,lifetime_end_at timestamptz,received_data_until timestamptz,assignment_until timestamptz);
      INSERT INTO gridex_ediel_ack_replay.metering_permission_limits
        SELECT company_id,id,now()+interval '1 day',now()+interval '2 days',null FROM metering_permission_sites;
      CREATE TABLE gridex_ediel_ack_replay.metering_permission_data_locks(
        company_id uuid,permission_site_id uuid,unlocked_at timestamptz);
      ${functionDdl('gridex_ediel_ack_replay.permission_site_locked_v1',locks)}`)
    const filename='20270120170001_metering_locked_reads.sql'
    if (!isCaptured(filename)) {
      const guard = topLevelStatements(readMigration(filename)).find(sql => sql.startsWith('DO $beneficiary$'))
      if (!guard) throw Error('missing beneficiary migration')
      await db.exec(guard)
    }
    async function read(companyId:string,start='2026-01-01T00:00:00Z',end='2026-02-01T00:00:00Z') {
      ports.auth.mockResolvedValue({ guard: { companyId, userId } })
      const query = new URLSearchParams({ grantId:grant,grantVersion:'2',purpose:'analysis',fields:'quantity',start,end })
      return seriesGET(new NextRequest('https://example.invalid/series?'+query,{headers:{'x-company-id':beneficiary}}),
        {params:Promise.resolve({seriesId:series})})
    }
    const positive=await read(beneficiary)
    expect(errors).toEqual([])
    expect(positive.status).toBe(200)
    expect(await positive.json()).toMatchObject({seriesId:series,grantId:grant,rows:[{quantity:'17.250'}],
      provenance:{sourceRole:'DGI',sourceMessageId:uid(12),sourceCode:'E66',purpose:'analysis',fields:['quantity']}})
    expect((await read(beneficiary,'2026-01-11T00:00:00Z')).status).toBe(200)
    expect(await (await read(beneficiary,'2026-01-11T00:00:00Z')).json()).toMatchObject({rows:[]})
    expect((await read(beneficiary,'2025-12-31T23:59:59Z')).status).toBe(403)
    expect(errors.splice(0)).toEqual(['ediel_projection_outside_grant'])
    const queued=await enqueue(beneficiary,uid(41))
    expect(queued.status).toBe(202)
    const {jobId}=await queued.json()
    expect(await runBeneficiaryExports({beneficiaryCompanyId:beneficiary,actorUserId:userId})).toEqual({claimed:1,completed:1,blocked:0})
    const delivered = await exportGET(new NextRequest('https://example.invalid/export', { headers: { 'x-company-id': alfa } }),
      { params: Promise.resolve({ jobId }) })
    expect(delivered.status).toBe(200)
    expect(await delivered.json()).toMatchObject({
      status: 'completed', page: { seriesId: series, grantId: grant, rows: [{ quantity: '17.250' }] },
    })
    const before=(await db.query('SELECT id FROM gridex_ediel_services.projection_receipts')).rows
    for (const companyId of [alfa,provider]) {
      const wrong=await read(companyId)
      expect(wrong.status).toBe(403)
      expect(await wrong.json()).toEqual({error:'Projekteringen kunde inte auktoriseras eller läsas.'})
      expect((await enqueue(companyId,uid(42))).status).toBe(403)
      const result=await exportGET(new NextRequest('https://example.invalid/export',{headers:{'x-company-id':beneficiary}}),
        {params:Promise.resolve({jobId})})
      expect(result.status).toBe(403)
      expect(await result.json()).toEqual({error:'Exporten kunde inte auktoriseras eller läsas.'})
      expect(errors.splice(0)).toEqual(['query returned no rows','query returned no rows','ediel_export_not_found'])
      expect(await runBeneficiaryExports({beneficiaryCompanyId:companyId,actorUserId:userId})).toEqual({claimed:0,completed:0,blocked:0})
    }
    expect((await db.query('SELECT id FROM gridex_ediel_services.projection_receipts')).rows).toEqual(before)
    expect((await db.query('SELECT id,beneficiary_company_id FROM gridex_ediel_exports.jobs')).rows).toEqual([{id:jobId,beneficiary_company_id:beneficiary}])
    expect((await db.query('SELECT job_id,beneficiary_company_id FROM gridex_ediel_exports.results')).rows).toEqual([{job_id:jobId,beneficiary_company_id:beneficiary}])
    expect((await enqueue(beneficiary,uid(44))).status).toBe(202)
    await db.exec('update gridex_ediel_ack_replay.metering_permission_limits set received_data_until=clock_timestamp()')
    expect(await runBeneficiaryExports({beneficiaryCompanyId:beneficiary,actorUserId:userId})).toEqual({claimed:1,completed:0,blocked:1})
    expect((await read(beneficiary)).status).toBe(403)
    expect((await enqueue(beneficiary,uid(45))).status).toBe(403)
    ports.auth.mockResolvedValue({ guard: { companyId:beneficiary,userId } })
    const blocked=await exportGET(new NextRequest('https://example.invalid/export'),
      {params:Promise.resolve({jobId})})
    expect(blocked.status).toBe(403)
    expect(JSON.stringify(await blocked.json())).not.toContain('17.250')
    expect(errors.splice(0)).toEqual(Array(3).fill('ediel_permission_object_not_approved'))
    await db.exec('update gridex_ediel_ack_replay.metering_permission_limits set received_data_until=null')
    expect((await read(beneficiary)).status).toBe(200)
    await db.exec(`insert into gridex_ediel_ack_replay.metering_permission_data_locks
      select company_id,id,null from metering_permission_sites`)
    expect((await read(beneficiary)).status).toBe(403)
    await db.exec('update gridex_ediel_ack_replay.metering_permission_data_locks set unlocked_at=clock_timestamp()')
    expect((await read(beneficiary)).status).toBe(200)
    // The site can stay open for a different assignment after this one ends.
    await db.exec(`update ediel_service_evidence set permission_termination_reason='B80',
      permission_termination_at=clock_timestamp(),approved_assignment_version=2 where kind='service_contract'`)
    expect((await read(beneficiary)).status).toBe(200)
    await db.exec('update ediel_service_assignments set scope_basis_version=2')
    expect((await read(beneficiary)).status).toBe(403)
    expect((await enqueue(beneficiary,uid(46))).status).toBe(403)
  } finally { await db.close() }
},30000)
