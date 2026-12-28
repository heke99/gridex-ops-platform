// This fixture runs the production preparation fence with synthetic rows.
// Directory and source qualification are inputs, not evidence of live approval.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { topLevelStatements } from './helpers/forwardMigration'

const schema = readFileSync('supabase/schema.sql', 'utf8')
const predicate = readFileSync('supabase/migrations/20270120679094_grid_owner_transport.sql', 'utf8')
const opening = readFileSync('supabase/migrations/20270120679095_utilts_release_tls.sql', 'utf8')
const migration = readFileSync('supabase/migrations/20270120679097_grid_owner_stage.sql', 'utf8')
const agreement = readFileSync('supabase/migrations/20270120679142_grid_owner_utilts_agreement.sql', 'utf8')
const stage = routine('gridex_transport_exception.stage_v1')
const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
let db: PGlite

function routine(name: string) {
  const pos = schema.indexOf('CREATE FUNCTION ' + name + '(')
  if (pos === -1) throw Error('Missing function ' + name)
  const sql = schema.slice(pos).match(/^[\s\S]*?\bAS\s+(\$\w*\$)[\s\S]*?\1;/)?.[0]
  if (!sql) throw Error('Incomplete function ' + name)
  return sql
}

// Use actual column names and scalar types. Omit defaults, indexes and
// unrelated business triggers so an invalid combination can reach the fence.
function rowType(name: string) {
  const block = schema.split('CREATE TABLE public.' + name + ' (\n')[1].split('\n);')[0]
  const columns = block.replaceAll('public.ediel_environment_type', 'text').split('\n').flatMap(line => {
    const m = line.trim().match(/^([a-z_0-9]+) (timestamp with time zone|text|date|uuid|bigint|integer|boolean|jsonb)\b(\[\])?/)
    return m ? [m[1] + ' ' + m[2] + (m[3] ?? '')] : []
  })
  return 'CREATE TABLE public.' + name + ' (' + columns.join(',') + ');'
}

const tables = ['ediel_messages', 'ediel_route_profiles', 'ediel_certificates', 'communication_routes', 'company_market_party_routes',
  'tenant_actor_identifiers', 'tenant_actor_roles', 'tenant_counterparty_relations', 'platform_actor_identifiers',
  'platform_actor_routes']
const insert = (table: string, value: Record<string, unknown>) => {
  if (!tables.includes(table)) throw Error('Unknown fixture table')
  return db.query('INSERT INTO public.' + table + ' SELECT * FROM jsonb_populate_record(null::public.' + table + ', $1::jsonb)',
    [JSON.stringify(value)])
}

async function installThrough79097() {
  const change = migration.split('$checks$')[1]
  // Undo the exact 79142 edit first. 79097 itself checks its prerequisite hash.
  const sections = agreement.split("('gridex_transport_exception.stage_v1(jsonb,jsonb)',")
  expect(sections).toHaveLength(2)
  const delta = sections[1].split(']),')[0]
  const oldBlock = delta.split('$old$'), newBlock = delta.split('$new$')
  expect(oldBlock).toHaveLength(3)
  expect(newBlock).toHaveLength(3)
  expect(stage.split(newBlock[1])).toHaveLength(2)
  const prior = stage.replace(newBlock[1], oldBlock[1])
  expect(prior.split(change)).toHaveLength(2)
  const before = prior.replace(change, '')
  const pair = topLevelStatements(opening).find(s => s.startsWith('CREATE FUNCTION gridex_ediel_readiness.legacy_utilts_pair_v1('))
  if (!pair) throw Error('Missing route association check')
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA gridex_ediel_readiness; CREATE SCHEMA gridex_registry_import; CREATE SCHEMA gridex_transport_exception;
    CREATE TABLE gridex_transport_exception.operations(attempt_id uuid);
    ${tables.map(rowType).join('\n')}
    ${routine('gridex_registry_import.utilts_request_application_v1')}
    CREATE TABLE source_result(company_id uuid, channel uuid, profile uuid, registry uuid, actor uuid, owner uuid, receiver text,
      address text, qualified boolean);
    CREATE FUNCTION gridex_registry_import.dispatch_source_v1(uuid,uuid,uuid,text,text,text)
    RETURNS jsonb LANGUAGE sql AS $$
      SELECT jsonb_build_object('routeId', registry, 'actorId', actor, 'ok', qualified)
      FROM public.source_result WHERE company_id=$1 AND channel=$2 AND profile=$3 AND $4='production' AND $5='UTILTS'
    $$;
    CREATE FUNCTION gridex_ediel_readiness.legacy_grid_owner_utilts_source_v1(uuid,uuid,uuid,text,text,jsonb)
    RETURNS boolean LANGUAGE sql AS $$
      SELECT EXISTS(SELECT FROM public.source_result WHERE company_id=$1 AND owner=$2 AND registry=$3
        AND receiver=$4 AND address=$5 AND qualified AND $6->>'ok'='true')
    $$;
    CREATE FUNCTION gridex_ediel_readiness.legacy_utilts_setting_v1(uuid,text)
    RETURNS uuid LANGUAGE sql AS $$ SELECT '${id(30)}'::uuid WHERE $1='${id(2)}'::uuid $$;
    CREATE FUNCTION gridex_ediel_readiness.grid_owner_utilts_mailbox_v1(uuid,uuid)
    RETURNS TABLE(mailbox_id uuid, mailbox text) LANGUAGE sql AS $$
      SELECT '${id(31)}'::uuid, 'sender@example.invalid'::text WHERE $1='${id(2)}'::uuid AND $2='${id(30)}'::uuid
    $$;
    CREATE FUNCTION gridex_transport_exception.prodat_plaintext_without_certificate_v1(uuid,public.ediel_messages)
    RETURNS boolean LANGUAGE sql AS 'SELECT false';
    ${before}
    ${predicate}
    ${pair}
    ${migration}
  `)
}

const common = { company_id: id(2), environment: 'production' }
const valid = { ...common, valid_from: '2021-01-01T00:00:00Z' }
const address = 'grid@example.invalid'
const channel = {
  id: id(3), company_id: id(2), grid_owner_id: id(4), environment_type: 'production',
  route_scope: 'meter_values', route_type: 'ediel_partner', target_system: 'production_ediel',
  market_party_role: 'grid_owner', counterparty_ediel_id: '99002', target_email: address, endpoint: address,
  route_group: 'grid_owner', is_active: true,
}
const profile = {
  id: id(1), company_id: id(2), communication_route_id: id(3), environment: 'production',
  environment_type: 'production', is_active: true, is_enabled: true, default_test_flag: 0, is_test_route: false,
  message_family: 'UTILTS', transport_type: 'smtp', message_standard: 'edifact', payload_format: 'edifact',
  direction: 'outbound', sender_ediel_id: '99001', receiver_ediel_id: '99002', receiver_email: address,
  smtp_to: address, security_policy_status: 'approved', tls_required: true,
  transport_security_mode: 'unencrypted', encryption_mode: 'none', certificate_required: false,
  signing_mode: 'none', allow_unencrypted_production: false, application_reference: null,
  production_mode: 'live', is_production_ready: true,
  mailbox: 'sender@example.invalid', mailbox_id: id(31), actor_setting_id: id(30),
}
const message = {
  ...common, id: id(5), message_family: 'UTILTS', message_standard: 'edifact', message_code: 'E73',
  direction: 'outbound', grid_owner_data_request_id: id(6), grid_owner_id: id(4), route_profile_id: id(1),
  communication_route_id: id(3), test_flag: 0, application_reference: '23-DDQ-E66-S',
  receiver_email: address, receiver_ediel_id: '99002', sender_ediel_id: '99001',
}
const mapping = { ...common, id: id(7), communication_route_id: id(3), route_profile_id: id(1),
  market_party_id: id(8), platform_actor_route_id: id(9), message_family: 'UTILTS', active: true }

beforeEach(async () => {
  await db.exec('TRUNCATE ' + tables.join(',') + ',source_result')
  await insert('ediel_route_profiles', profile)
  await insert('communication_routes', channel)
  await insert('platform_actor_routes', { id: id(9), actor_id: id(8), environment: 'production', message_family: 'UTILTS', metadata: {} })
  await insert('company_market_party_routes', mapping)
  await insert('ediel_messages', message)
  await insert('tenant_actor_identifiers', { ...valid, id: id(11), actor_id: id(10), identifier_type: 'EdielId', identifier_value: '99001' })
  await insert('tenant_actor_roles', { ...valid, id: id(12), actor_id: id(10), role_code: 'electricity_supplier' })
  await db.query('INSERT INTO source_result VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true)',
    [id(2),id(3),id(1),id(9),id(8),id(4),'99002',address])
})

function prepare(mimeMode = 'ediel-singlepart-base64', transportException: unknown = null, from: string | null = profile.mailbox) {
  return db.query(`SELECT gridex_transport_exception.stage_v1($1::jsonb,'{"proceed":true}'::jsonb)`,
    [JSON.stringify({ action: 'prepare', companyId: id(2), messageId: id(5), actorUserId: id(13),
      attemptId: id(14), binding: { mimeMode, transportException, from: from ?? undefined } })])
}

const refusal = 'grid_owner_utilts_tls_required'
const ackRefusal = 'ediel_ack_plaintext_verified_tls_route_required'

describe.sequential.each(['79097', '79142'])('Förberedelse av produktionsförsök till nätägare i %s', version => {
  beforeAll(async () => {
    db = new PGlite()
    await installThrough79097()
    if (version === '79142') {
      await db.exec(`
        ${routine('gridex_registry_import.grid_owner_utilts_tls_v1')}
        ${routine('gridex_ediel_readiness.grid_owner_e73_smime_v1')}
        ${routine('gridex_ediel_readiness.grid_owner_utilts_tls_v1').replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION')}
        ${stage.replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION')}
      `)
    }
    const result = await db.query<{ sha: string }>(`SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') sha
      FROM pg_proc WHERE oid='gridex_transport_exception.stage_v1(jsonb,jsonb)'::regprocedure`)
    expect(result.rows[0].sha).toBe(version === '79097'
      ? '976c1573cc0053dc1e2ea4c6a822555fa92e491249db2f7deadca370e8e285bc'
      : 'cfdb3a841a6da01cbc4535567336ab30dbcfd4e4e3ea1cafb5699e693170b73d')
  }, 120_000)
  afterAll(async () => { await db.close() })

  if (version === '79142') {
    it('stoppar ett angivet avtal när profilen fortfarande saknar S/MIME', async () => {
      await db.exec(`UPDATE ediel_route_profiles SET metadata='{"bilateral_utilts_smime":{}}'`)
      await expect(prepare()).rejects.toThrow(refusal)
      await expect(prepare('ediel-smime-enveloped')).rejects.toThrow(refusal)
    })
  }

  it('accepterar egen E73 över TLS och bevarar kontrollen för PRODAT', async () => {
    await prepare()
    await expect(prepare('ediel-smime-enveloped')).rejects.toThrow(refusal)
    await expect(prepare('ediel-singlepart-base64', { mode: 'plaintext' })).rejects.toThrow(refusal)
    await db.exec("UPDATE ediel_messages SET message_family='PRODAT',message_code='Z03'")
    await expect(prepare()).rejects.toThrow('transport_exception_actual_approved_plaintext_source_required')
    await prepare('ediel-smime-enveloped')
    expect((await db.query('SELECT * FROM gridex_transport_exception.operations')).rows).toEqual([])
  })

  it('binder E73 till den faktiska avsändaren även när meddelandets adress är korrekt', async () => {
    await db.exec("UPDATE ediel_messages SET sender_email='sender@example.invalid'")
    await prepare(undefined, null, 'SENDER@example.invalid')
    await expect(prepare(undefined, null, 'shared@example.invalid')).rejects.toThrow(refusal)
    await expect(prepare(undefined, null, null)).rejects.toThrow(refusal)
    await expect(prepare(undefined, null, '')).rejects.toThrow(refusal)
    await db.exec('UPDATE ediel_messages SET sender_email=NULL')
    await prepare()
    await expect(prepare(undefined, null, 'shared@example.invalid')).rejects.toThrow(refusal)
  })

  it('tillåter en uttrycklig E73 när kopplingen stämmer med registervägen', async () => {
    await db.exec("UPDATE platform_actor_routes SET metadata=jsonb_build_object('message_code','E73'); UPDATE company_market_party_routes SET message_code='E73'")
    await prepare()
    await db.exec("UPDATE platform_actor_routes SET metadata='{}'::jsonb")
    await expect(prepare()).rejects.toThrow(refusal)
  })

  it('skiljer på bolag och ombud och kräver en enda giltig identitet', async () => {
    await db.exec("UPDATE ediel_messages SET sender_ediel_id='99003',unb_sender_id='99003'")
    await expect(prepare()).rejects.toThrow(refusal)
    await insert('tenant_counterparty_relations', { ...valid, id: id(15), relation_type: 'ediel_transport_agent',
      is_enabled: true, counterparty_actor_id: id(16), mandate_roles: ['electricity_supplier'],
      edi_agreement_reference: 'test', edi_agreement_signed_on: '2021-01-02', svk_approved_on: '2021-02-02' })
    const agent = { id: id(17), actor_id: id(16), identifier_type: 'EdielId', identifier_value: '99003', is_verified: true }
    await insert('platform_actor_identifiers', agent)
    await prepare()
    await insert('platform_actor_identifiers', { ...agent, id: id(18), identifier_type: 'ediel_id' })
    await expect(prepare()).rejects.toThrow(refusal)
    await db.exec("UPDATE platform_actor_identifiers SET valid_to='2021-01-01' WHERE identifier_type='ediel_id'")
    await prepare()
    await db.exec("UPDATE tenant_counterparty_relations SET svk_approved_on=NULL")
    await expect(prepare()).rejects.toThrow(refusal)
  })

  it.each([
    "UPDATE source_result SET qualified=false",
    "UPDATE source_result SET receiver='99003'",
    "UPDATE communication_routes SET endpoint='wrong@example.invalid'",
    "UPDATE communication_routes SET is_active=false",
    "UPDATE ediel_messages SET message_code='E74'",
    "UPDATE ediel_messages SET unb_receiver_id='99003'",
    "UPDATE ediel_messages SET test_flag=1",
    "UPDATE ediel_messages SET grid_owner_id=NULL",
    "UPDATE ediel_messages SET application_reference='23-DGI-E66-S'",
    "UPDATE ediel_messages SET unb_sender_subaddress='X'",
    "UPDATE ediel_route_profiles SET production_mode='disabled'",
    "UPDATE ediel_route_profiles SET is_production_route=false",
    "UPDATE ediel_route_profiles SET mailbox=NULL",
    "UPDATE ediel_route_profiles SET mailbox_id=gen_random_uuid()",
    "UPDATE ediel_route_profiles SET actor_setting_id=gen_random_uuid()",
    "UPDATE ediel_route_profiles SET metadata=jsonb_build_object('sender_settings_id',gen_random_uuid())",
    "UPDATE ediel_messages SET sender_email='other@example.invalid'",
    "UPDATE ediel_route_profiles SET is_production_ready=false",
    "UPDATE ediel_route_profiles SET receiver_subaddress='X'",
    "UPDATE ediel_route_profiles SET subaddress_required=true",
    "UPDATE ediel_route_profiles SET own_ediel_id='99003'",
    "UPDATE ediel_route_profiles SET counterparty_ediel_id='99003'",
    "UPDATE ediel_route_profiles SET receiver_email='wrong@example.invalid'",
    "UPDATE ediel_route_profiles SET receiver_certificate_id=gen_random_uuid()",
    "UPDATE ediel_route_profiles SET tls_required=NULL",
    "UPDATE ediel_route_profiles SET encryption_mode='smime'",
    "UPDATE tenant_actor_roles SET role_code='energy_service_company'",
    "DELETE FROM platform_actor_routes",
    "UPDATE platform_actor_routes SET actor_id=gen_random_uuid()",
    "UPDATE platform_actor_routes SET environment='test'",
    "UPDATE platform_actor_routes SET message_family='PRODAT'",
    "UPDATE platform_actor_routes SET metadata=jsonb_build_object('message_code','E73')",
    "UPDATE company_market_party_routes SET metadata=jsonb_build_object('message_code','E73')",
    "UPDATE company_market_party_routes SET active=false",
    "UPDATE company_market_party_routes SET market_party_id=gen_random_uuid()",
    "INSERT INTO company_market_party_routes SELECT * FROM company_market_party_routes",
  ])('stoppar efter ändring av underlaget, %s', async sql => {
    await prepare()
    await db.exec(sql)
    await expect(prepare()).rejects.toThrow(refusal)
  })

  it('godtar en brevlåda utan lagrat id bara vid exakt träff på aktiv adress och rätt inställning', async () => {
    await db.query("UPDATE ediel_route_profiles SET actor_setting_id=NULL,mailbox_id=NULL,metadata=jsonb_build_object('sender_settings_id',$1::text)",[id(30)])
    await prepare()
    await db.exec("UPDATE ediel_route_profiles SET mailbox='other@example.invalid'")
    await expect(prepare()).rejects.toThrow(refusal)
  })

  it('lämnar annan äldre parts kanal till den ordinarie kvittensprövningen', async () => {
    await db.exec(`
      UPDATE ediel_messages SET message_family='CONTRL',message_code='CONTRL',grid_owner_id=NULL,route_profile_id=NULL;
      UPDATE communication_routes SET grid_owner_id=NULL,market_party_role=NULL,route_group=NULL,route_scope='ediel_ack';
      UPDATE ediel_route_profiles SET message_family='CONTRL',production_mode='disabled',is_production_ready=false;
    `)
    await prepare()
    await db.exec('UPDATE ediel_route_profiles SET tls_required=false')
    await expect(prepare()).rejects.toThrow('transport_exception_actual_approved_plaintext_source_required')
    await db.exec("UPDATE ediel_route_profiles SET tls_required=true,message_family='EDIEL_ACK'")
    await expect(prepare()).rejects.toThrow(ackRefusal)
  })

  it.each(['UTILTS_ERR', 'UTILTS'])('kontrollerar även andra profiler för %s med ERR', async family => {
    await db.query("UPDATE ediel_messages SET message_family=$1,message_code='ERR'", [family])
    await db.exec("UPDATE ediel_route_profiles SET message_family='EDIEL_ACK'")
    await prepare()
    await insert('ediel_route_profiles', { ...profile, id: id(33), tls_required: false })
    await expect(prepare()).rejects.toThrow('transport_exception_actual_approved_plaintext_source_required')
  })

  it.each(['CONTRL', 'APERAK', 'UTILTS_ERR', 'UTILTS'])('kontrollerar kvittens över TLS även utan nätägar-id, %s', async family => {
    await db.query("UPDATE ediel_messages SET message_family=$1,message_code=$2,grid_owner_id=NULL",
      [family, family.startsWith('UTILTS') ? 'ERR' : family])
    await db.exec(`
      UPDATE communication_routes SET grid_owner_id=NULL,market_party_role=NULL,route_group=NULL,route_scope='ediel_ack';
      UPDATE ediel_route_profiles SET message_family='EDIEL_ACK';
    `)
    await prepare()
    await expect(prepare('ediel-smime-enveloped')).rejects.toThrow(ackRefusal)
    await db.exec('UPDATE ediel_route_profiles SET tls_required=false')
    await expect(prepare()).rejects.toThrow(ackRefusal)
  })
})
