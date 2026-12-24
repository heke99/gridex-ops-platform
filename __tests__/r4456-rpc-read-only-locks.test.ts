// r4456: NY.58 (tillägg till steget)
// PostgREST kör en STABLE eller IMMUTABLE funktion i en skrivskyddad transaktion. Når den en radlåsning eller en
// skrivning faller anropet. Provet kör de två anropen som PostgREST gör, i hela schemat, och läser schema.sql efter fler.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { CLIENT_A, createNewBusinessDatabase, OUTSIDER, seed, uid } from './helpers/newBusinessGateDatabase'
import { readOnlyWriters } from './helpers/readOnlyWriters'

const POINT = '735999100000000017', PERMISSION = uid(700), Z14 = uid(701), ASSESSMENT = uid(702), SITE = uid(703), CUSTOMER = uid(704)
const MAILBOX = uid(710)
const RAW = [`UNB+UNOC:3+54321:14+11001:14+261001:1200+1++23-DDQ-PRODAT`, 'UNH+1+PRODAT:D:97A:UN:E2SE6A', 'BGM+Z14+DOK+9', 'NAD+FR+54321:160:SVK', 'NAD+DO+11001:160:SVK',
  `LIN+1++${POINT}:::9`, 'RFF+LI:LI-A', 'RFF+Z05:TES', 'RFF+Z09:MEDGIVANDE-1', 'DTM+90:202610010000:203', 'CCI++Z13', 'CAV+S17', 'CCI++Z23', 'CAV+A74', 'CCI++Z14', 'CAV+::::8716867000030',
  'UNT+15+1', 'UNZ+1+1'].join("'") + "'"
let db: PGlite

beforeAll(async () => {
  db = await createNewBusinessDatabase()
  await applyForwardMigration(db, '20270103130000_rpc_lock_volatility')
  await seed(db, `
    insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,status) values ('${Z14}','${CLIENT_A}','production','inbound','PRODAT','Z14',$raw$${RAW}$raw$,'received');
    insert into gridex_received_sources.validation_assessments(id,source_message_id,company_id,environment,source_payload_hash,facts_text,facts_hash)
      select '${ASSESSMENT}','${Z14}','${CLIENT_A}','production',encode(sha256(convert_to($raw$${RAW}$raw$,'UTF8')),'hex'),f,encode(sha256(convert_to(f,'UTF8')),'hex')
      from (values ('{"syntaxDecision":"accepted","functionalDecision":"accepted"}')) v(f);
    insert into metering_permissions(id,company_id,customer_id,status,source_z14_message_id,inbound_z14_message_id,rff_li_reference,market_state_version) values ('${PERMISSION}','${CLIENT_A}','${CUSTOMER}','approved','${Z14}','${Z14}','LI-A',1);
    insert into metering_permission_sites(id,company_id,metering_permission_id,customer_id,facility_id,grid_area_code,status,start_at,start_date,metadata)
      select '${SITE}','${CLIENT_A}','${PERMISSION}','${CUSTOMER}','${POINT}','TES','approved',gridex_received_sources.permission_time_v1(own->>'reportStart'),gridex_received_sources.permission_date_v1(own->>'reportStart'),
        jsonb_build_object('source','inbound_prodat_z14','edielMessageId','${Z14}','permissionId',own->>'permissionId','mode',own->>'reason','product',own->>'product')
      from (select gridex_received_sources.permission_partition_wire_v1($raw$${RAW}$raw$)#>'{objects,0}' own) w;
    insert into gridex_received_sources.permission_effect_receipts(source_message_id,company_id,permission_id,payload_hash,canonical_assessment_id,object_scopes,previous_state,previous_sites,resulting_state,resulting_sites,qualified_original_message_id,qualified_expected_message_code,actor_user_id)
      select '${Z14}','${CLIENT_A}',p.id,encode(sha256(convert_to($raw$${RAW}$raw$,'UTF8')),'hex'),'${ASSESSMENT}','[{"objectId":"${POINT}","identityAgency":"9"}]','{}','[]',to_jsonb(p),jsonb_build_array(to_jsonb(s)),'${uid(705)}','Z14','${OUTSIDER}'
      from metering_permissions p join metering_permission_sites s on s.metering_permission_id=p.id where p.id='${PERMISSION}';
    update auth.users set email_confirmed_at=now() where id='${OUTSIDER}';
    insert into permissions(key,name,is_active) values ('communication.send','x',true),('metering.write','x',true) on conflict (key) do update set is_active=true;
    insert into company_memberships(company_id,user_id,status,is_active,accepted_at) values ('${CLIENT_A}','${OUTSIDER}','active',true,now());
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active) select '${OUTSIDER}','${CLIENT_A}',id,key,'allow','active',true from permissions where key in ('communication.send','metering.write');
    insert into ediel_mailboxes(id,company_id,environment,mailbox_name,email_address,is_active) values ('${MAILBOX}','${CLIENT_A}','production','Egen','a@plattform.test',true);
    insert into gridex_e66_request_retry.commands(source_id,reception_id,company_id,request_id,actor_id,environment,mailbox_id,meter_ids,response_patch,response_digest,response_shape_digest)
      values ('${uid(711)}','${uid(712)}','${CLIENT_A}','${uid(713)}','${OUTSIDER}','production','${MAILBOX}','{}','{}','x','x')`)
}, 240_000)
afterAll(() => db?.close())

/** Som PostgREST: märkningen avgör om transaktionen är skrivskyddad. */
async function rpc(name: string, args: string, params: unknown[]) {
  const [{ volatility }] = (await db.query<{ volatility: string }>('select provolatile as volatility from pg_proc where oid = $1::regprocedure', [`public.${name}(${args})`])).rows
  return call(name, args, params, volatility === 'v' ? 'read write' : 'read only')
}
async function call(name: string, args: string, params: unknown[], mode: 'read write' | 'read only') {
  await db.exec(`begin; set transaction ${mode}; set local role service_role`)
  try { return (await db.query<{ value: unknown }>(`select public.${name}(${args.split(',').map((type, n) => `$${n + 1}::${type}`).join(',')}) as value`, params)).rows[0].value }
  catch (error) { return { code: (error as { code: string }).code, message: (error as Error).message } }
  finally { await db.exec('rollback') }
}
const CURRENT = ['ediel_permission_source_is_current_v1', 'uuid,uuid,uuid', [CLIENT_A, PERMISSION, Z14]] as const
const RETRY = ['gridex_find_scheduled_e66_request_retry_v1', 'text,uuid[],uuid,uuid', ['production', `{${MAILBOX}}`, OUTSIDER, null]] as const
const READ_ONLY = { code: '25006', message: 'cannot execute SELECT FOR SHARE in a read-only transaction' }

describe('anropen når låsningen', () => {
  it.each([CURRENT, RETRY])('%s faller i en skrivskyddad transaktion', async (name, args, params) => {
    expect(await call(name, args, [...params], 'read only')).toEqual(READ_ONLY)
  })
})
describe('som PostgREST kör dem', () => {
  it('hittar det schemalagda E66-försöket', async () => {
    expect(await rpc(RETRY[0], RETRY[1], [...RETRY[2]])).toEqual({ companyId: CLIENT_A, mailboxId: MAILBOX })
  })
  it('kommer medgivandets kontroll förbi låsningen till den egna prövningen av originalet', async () => {
    // Provets original saknar motorns sparade delbeslut. Det är den prövningen som ska svara, inte transaktionen.
    expect(await rpc(CURRENT[0], CURRENT[1], [...CURRENT[2]])).toMatchObject({ message: 'prodat_application_original_owner_unavailable' })
  })
  it('rättigheterna och search_path är som förut', async () => {
    const { rows } = await db.query(`select proname, prosecdef, proconfig, has_function_privilege('service_role',oid,'execute') service, has_function_privilege('authenticated',oid,'execute') person, has_function_privilege('anon',oid,'execute') anon
      from pg_proc where proname in ('${CURRENT[0]}','${RETRY[0]}') order by 1`)
    expect(rows).toEqual([
      { proname: CURRENT[0], prosecdef: true, proconfig: ['search_path=pg_catalog', 'TimeZone=UTC'], service: true, person: false, anon: false },
      { proname: RETRY[0], prosecdef: true, proconfig: ['search_path=pg_catalog'], service: true, person: false, anon: false },
    ])
  })
})

describe('schema.sql', () => {
  const fn = (name: string, body: string, volatility = '') => `CREATE FUNCTION ${name}(p uuid) RETURNS boolean\n    LANGUAGE plpgsql${volatility}\n    AS $$${body}$$;\n`
  it.each([
    ['en egen radlåsning', fn('public.a', 'SELECT 1 FROM t FOR SHARE;', ' STABLE'), ['public.a']],
    ['en skrivning två steg bort', fn('public.a', 'SELECT x.b(p);', ' STABLE') + fn('x.b', 'PERFORM x.c(p);') + fn('x.c', 'UPDATE x.t SET a=1;'), ['public.a <- x.b <- x.c']],
    ['en funktion som får skriva', fn('public.a', 'SELECT 1 FROM t FOR UPDATE;'), []],
    ['en läsning', fn('public.a', 'SELECT x.b(p);', ' STABLE') + fn('x.b', 'SELECT 1; -- FOR SHARE'), []],
    ['ett funktionsnamn i en sträng', fn('public.a', "SELECT to_regprocedure('x.b(uuid)');", ' STABLE') + fn('x.b', 'update x.t set a=1;'), []],
    ['en funktion som PostgREST inte når', fn('x.a', 'SELECT 1 FROM t FOR SHARE;', ' STABLE'), []],
  ])('läsaren känner igen %s', (_name, sql, found) => { expect(readOnlyWriters(sql).map(item => item.path)).toEqual(found) })

  it('har ingen ny public-funktion som är märkt skrivskyddad men når en radlåsning eller skrivning', () => {
    const schema = readFileSync('supabase/schema.sql', 'utf8')
    // De två väljer själva väg: bara utanför en skrivskyddad transaktion tar de radlåsningen, annars läser de utan lås.
    // Lägg inte till fler: märk funktionen VOLATILE.
    const choosing = ['gridex_production_settings.production_brp_gaps_v1', 'public.gridex_last_resort_lookup_v1']
    for (const name of choosing) {
      const body = schema.slice(schema.indexOf(`CREATE FUNCTION ${name}(`)).split('\n$$;')[0]
      expect(body, name).toContain(`current_setting('transaction_read_only')`)
      expect(body, name).toContain('gridex_production_settings.read_registered_brp_v1(')
    }
    const locking = 'gridex_brp_changes.registered_brp_v1 <- gridex_brp_sources.registry_basis_v1'
    expect(readOnlyWriters(schema).map(item => item.path)
      .filter(path => !choosing.some(name => path.endsWith(`${name} <- ${locking}`)))).toEqual([])
  })
})
