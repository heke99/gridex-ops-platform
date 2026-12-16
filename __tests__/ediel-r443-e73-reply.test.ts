import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { buildUtiltsOutboundDraft } from '@/lib/ediel/utilts'
import { matchesSentE73Reply } from '@/lib/ediel/utilts/e73ReplyBinding'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'

// T §5.2.4, U F311 and F509. Exercise the SQL period read and the actual
// E73 renderer. Only the actor and accepted-owner stores are synthetic.
const db = new PGlite()
const company = '10000000-0000-4000-8000-000000000001'
const request = '20000000-0000-4000-8000-000000000002'
const actor = '30000000-0000-4000-8000-000000000003'
const source = '40000000-0000-4000-8000-000000000004'
const point = '735999260731000007'
const sql = (name: string) => readFileSync('supabase/migrations/' + name + '.sql', 'utf8')
function definition(name: string, start: string, end: string) {
  const script = sql(name)
  const i = script.indexOf(start), j = script.indexOf(end, i)
  if (i < 0 || j < 0) throw new Error('Missing fixture dependency ' + name)
  return script.slice(i, j + end.length)
}
beforeAll(async () => {
  await db.exec(`
    CREATE ROLE service_role;
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE SCHEMA gridex_utilts_binding;
    -- This isolated SQL fixture observes the required rebuild calls.
    -- The wire ledger itself is tested separately in the native suite.
    CREATE SCHEMA gridex_ediel_wire_namespace;
    CREATE TABLE gridex_ediel_wire_namespace.calls (id integer);
    CREATE FUNCTION gridex_ediel_wire_namespace.inspect_legacy_v1() RETURNS integer
      LANGUAGE sql AS $$ INSERT INTO gridex_ediel_wire_namespace.calls VALUES (1) RETURNING id $$;
    CREATE SCHEMA gridex_ack_authority;
    CREATE SCHEMA gridex_received_sources;
    CREATE SCHEMA gridex_ediel_outbound_owner;
    CREATE TABLE grid_owner_data_requests(id uuid,company_id uuid,metering_point_id uuid,customer_id uuid,request_scope text);
    CREATE TABLE metering_points(id uuid,company_id uuid,customer_id uuid,normalized_metering_point_id text);
    CREATE TABLE ediel_messages(id uuid,company_id uuid,grid_owner_data_request_id uuid,metering_point_id uuid,
      customer_id uuid,environment text,direction text,message_family text,message_standard text,message_code text,
      status text,message_sent_at timestamptz,raw_payload text,immutable_payload_hash text);
    INSERT INTO grid_owner_data_requests VALUES ('${request}','${company}','${pointId}',null,'meter_values');
    INSERT INTO metering_points VALUES ('${pointId}','${company}',null,'${point}');
    CREATE FUNCTION gridex_actor_has_company_permission(uuid,uuid,text) RETURNS boolean LANGUAGE sql AS
      $$ SELECT $1='${actor}' AND $2='${company}' AND $3='metering.write' $$;
    CREATE FUNCTION gridex_ediel_outbound_owner.require_v1(uuid,uuid) RETURNS jsonb LANGUAGE plpgsql AS
      $$ BEGIN IF $1<>'${company}' OR $2<>'${source}' THEN RAISE EXCEPTION 'fixture_owner'; END IF;
        RETURN jsonb_build_object('rulePackId',$1,'messageProfileId',$2,'version','fixture','sourceHash',repeat('1',64)); END $$;
    CREATE FUNCTION gridex_received_sources.sent_source_is_current_v1(ediel_messages) RETURNS boolean LANGUAGE sql AS
      $$ SELECT $1.immutable_payload_hash=encode(sha256(convert_to($1.raw_payload,'UTF8')),'hex') $$;
  `)
  await db.exec(definition('20261123204302_e66_accumulate_wire_segments_once',
    'CREATE OR REPLACE FUNCTION gridex_utilts_binding.wire_tokens_v1', 'END $_$;'))
  await db.exec(definition('20260930202616_ediel_native_aperak_own_erc_scope',
    'CREATE OR REPLACE FUNCTION gridex_ack_authority.wire_v1', 'END $$;'))
  await db.exec(definition('20260928215000_utilts_late_172_physical_ide_fence',
    'CREATE OR REPLACE FUNCTION gridex_utilts_binding.supported_point_v1', 'END $$;'))
  await db.exec(definition('20261123210700_register_ediel_e66_request_history',
    'CREATE FUNCTION gridex_utilts_binding.e73_request_wire_range_v1', 'REVOKE ALL ON FUNCTION gridex_utilts_binding.e73_sent_request_range_v1(uuid,uuid,text)\nFROM PUBLIC,anon,authenticated,service_role;'))
  await db.exec(sql('20261123215200_match_e66_to_sent_e73_period'))
  await db.exec(sql('20261216000714_ediel_e73_e66_role_proof'))
  await db.exec(sql('20261216000719_ediel_e73_interval_profile'))
}, 30000)
afterAll(async () => { await db.close() })
const pointId = '50000000-0000-4000-8000-000000000005'
const hash = (raw: string) => createHash('sha256').update(raw).digest('hex')
async function draft(environment: 'production' | 'test', applicationReference: string,halfHour=false) {
  const built = await buildUtiltsOutboundDraft({
    code:'E73', environment, applicationReference, senderEdielId:'11111', receiverEdielId:'22222',
    externalReference:'REQ', transactionReference:'REF',
    payload:{legalSenderEdielId:'21660',legalReceiverEdielId:'91100',meterPointId:point,gridAreaId:'TES',
      periodStart:'2026-07-01T00:00:00+01:00',periodEnd:halfHour?'2026-07-01T00:30:00+01:00':'2026-08-01T00:00:00+01:00',requestedMessageCode:'E66'},
  })
  return built.rawPayload!
}

async function insert(raw: string, env: string, digest = hash(raw)) {
  await db.exec('DELETE FROM ediel_messages')
  await db.query(`INSERT INTO ediel_messages VALUES ($1,$2,$3,$4,null,$5,'outbound','UTILTS','edifact','E73','sent',now(),$6,$7)`,
    [source, company, request, pointId, env, raw, digest])
}
async function period(env: string, who = actor, tenant = company) {
  await db.exec('SET ROLE service_role')
  try {
    const { rows } = await db.query<{proof: Record<string,unknown> | null}>(
      'SELECT public.gridex_read_sent_e73_period_v1($1,$2,$3,$4) AS proof', [tenant, request, env, who])
    return rows[0].proof
  } finally { await db.exec('RESET ROLE') }
}
for (const env of ['test','production'] as const) for (const role of ['DDQ','DGI']) for (const series of ['S','T']) {
  it('E73 period, parties and original for ' + env + ' ' + role + ' ' + series, async () => {
    const applicationReference = '23-' + role + '-E66-' + series
    const raw = await draft(env, applicationReference)
    await insert(raw, env)
    const parties = await db.query<{proof: unknown}>(
      'SELECT gridex_utilts_binding.e73_reply_parties_v1($1,$2) AS proof', [raw,env])
    expect(parties.rows[0].proof).toEqual({applicationReference,role,legalSender:'21660',legalReceiver:'91100'})
    const result = await period(env)
    expect(result?.replyBinding).toEqual({companyId:company, environment:env, requestId:request, sourceId:source,
      sourceHash:hash(raw), applicationReference, role, legalSender:'21660', legalReceiver:'91100'})
    expect(new Date(String(result?.requestedFrom)).toISOString()).toBe('2026-06-30T23:00:00.000Z')
    expect(new Date(String(result?.requestedUntil)).toISOString()).toBe('2026-07-31T23:00:00.000Z')
    expect(await period(env === 'test' ? 'production' : 'test')).toBeNull()
  })
}

for (const env of ['test','production'] as const) for (const role of ['DDQ','DGI']) {
  it('keeps UNB test indicator and legal role independent of the profile for '+env+' '+role, async()=>{
    const app='23-'+role+'-E66-'+(env==='test'?'S':'T')
    const raw=await draft(env,app)
    const range=async(wire:string,environment:string,object=point)=>(await db.query<{ok:boolean}>(
      'SELECT gridex_utilts_binding.e73_request_wire_range_v1($1,$2,$3) IS NOT NULL AS ok',
      [wire,environment,object])).rows[0].ok
    expect(await range(raw,env)).toBe(true)
    expect(await range(raw,env==='test'?'production':'test')).toBe(false)
    expect(await range(raw,env,'735999260731000014')).toBe(false)
    expect(await range(raw.replace('NAD+'+role,'NAD+'+(role==='DDQ'?'DGI':'DDQ')),env)).toBe(false)
    expect(await range(raw.replace(app,app.slice(0,-1)+'X'),env)).toBe(false)
    expect(await range(raw.replace('RFF+E66','RFF+S02'),env)).toBe(false)
  })
}

for(const [from,to] of [
  ['RFF+E66',"RFF+S02'RFF+E66"],['RFF+E66',"RFF+E66'RFF+S02"],['RFF+E66','RFF+E66+EXTRA'],
  [":719'",":719+EXTRA'"],[":406'",":406+EXTRA'"],
] as const) it('rejects ambiguous E73 interval evidence '+to,async()=>{
  const raw=await draft('production','23-DGI-E66-T')
  expect(raw).toContain(from)
  await insert(recountEdifactUnt(raw.replace(from,to)),'production')
  expect(await period('production')).toBeNull()
})

it('rejects ambiguous sent originals before picking a matching role or customer', async () => {
  const raw = await draft('test','23-DDQ-E66-T')
  await insert(raw,'test')
  await db.exec('INSERT INTO ediel_messages SELECT * FROM ediel_messages')
  expect(await period('test')).toBeNull()
  await insert(raw,'test',hash(raw+'changed'))
  expect(await period('test')).toBeNull()
  await insert(raw,'test')
  await db.exec("UPDATE ediel_messages SET status='queued'")
  expect(await period('test')).toBeNull()
})

it('preserves service, permission, tenant and request scope', async () => {
  await insert(await draft('test','23-DDQ-E66-T'),'test')
  await expect(period('test',source)).rejects.toThrow('ediel_sent_e73_period_forbidden')
  await expect(period('test',actor,source)).rejects.toThrow('ediel_sent_e73_period_forbidden')
  await expect(period('other')).rejects.toThrow('ediel_sent_e73_period_invalid_scope')
  await db.exec('SET ROLE authenticated')
  try {
    await expect(db.query('SELECT public.gridex_read_sent_e73_period_v1($1,$2,$3,$4)',
      [company, request, 'test', actor])).rejects.toThrow(/permission denied/)
  } finally { await db.exec('RESET ROLE') }
  await db.exec("UPDATE ediel_messages SET customer_id='"+actor+"'")
  expect(await period('test')).toBeNull()
})

for (const [from,to] of [
  ['NAD+DDQ','NAD+DGI'], ['NAD+DDQ','NAD+DDQ+21660:SVK:260'], ['NAD+DDQ',"NAD+DDQ'NAD+DDQ"],
  ['NAD+MS+21660:SVK:260','NAD+MS+21660:SVK:305'], ['NAD+MR+91100','NAD+MR+9110'],
  ['23-DDQ-E66-T','23-DDQ-E66-T:ALT'], ['RFF+E66','RFF+S02'],
]) it('refuses unsupported E73 header or type ' + to, async () => {
  const raw = await draft('test','23-DDQ-E66-T')
  const altered = recountEdifactUnt(raw.replace(from,to))
  expect(altered).not.toEqual(raw)
  await insert(altered,'test')
  expect(await period('test')).toBeNull()
})

for (const role of ['DDQ','DGI']) it('matches E66 to the SQL proof behind an agent for '+role, async () => {
  const app = '23-'+role+'-E66-T'
  await insert(await draft('test',app),'test')
  const proof = (await period('test'))?.replyBinding as Record<string,unknown>
  const message = energyHandoffMessage('2026-10-21',company)
  const raw = message.raw_payload!.replace('23-DDQ-E66-T++1\'',app+"++1++1'")
    .replace('NAD+DDQ','NAD+'+role).replace('91100:ZZ+21660:ZZ','22222:ZZ+11111:ZZ')
    .replace('E88::260',role==='DGI'?'E23::260':'E88::260')
  const reply = {...message,raw_payload:raw,application_reference:app}
  expect(matchesSentE73Reply(reply,request,proof)).toBe(true)
  expect(matchesSentE73Reply(reply,request,undefined)).toBe(false)
  expect(matchesSentE73Reply(reply,source,proof)).toBe(false)
  expect(matchesSentE73Reply({...reply,company_id:actor},request,proof)).toBe(false)
  expect(matchesSentE73Reply({...reply,environment:'production'},request,proof)).toBe(false)
  expect(matchesSentE73Reply({...reply,application_reference:app.slice(0,-1)+'S'},request,proof)).toBe(false)
  for (const change of [{sourceHash:'bad'}, {sourceId:''}, {applicationReference:app.slice(0,-1)+'S'},
    {role:role==='DDQ'?'DGI':'DDQ'}, {legalSender:'11111'}, {legalReceiver:'22222'}])
    expect(matchesSentE73Reply(reply,request,{...proof,...change})).toBe(false)

  for (const [from,to] of [
    ['NAD+'+role,"NAD+"+role+" "], ['NAD+MS+91100:SVK:260','NAD+MS+91100:SVK:260 '],
    ['NAD+MR+21660:SVK:260','NAD+MR+21660:SVK:260 '],
    ['NAD+MS+91100','NAD+MS+22222'], ['NAD+MR+21660','NAD+MR+11111'], ['NAD+MS+91100','NAD+MR+91100'],
    ['NAD+'+role,'NAD+'+(role==='DDQ'?'DGI':'DDQ')], ['NAD+'+role,'NAD+'+role+'+12345:SVK:260'],
    ['NAD+'+role,"NAD+DDQ'NAD+DGI"], [app,app.slice(0,-1)+'S'], ['BGM+E66','BGM+E73'],
    ['++1++1\'', "++1'"], ['SEQ++1',"NAD+"+role+"'SEQ++1"],
  ]) {
    const changed = recountEdifactUnt(raw.replace(from,to))
    expect(changed).not.toEqual(raw)
    expect(matchesSentE73Reply({...reply,raw_payload:changed},request,proof)).toBe(false)
  }
  expect(matchesSentE73Reply({...reply,raw_payload:raw+raw},request,proof)).toBe(false)
})

function indicator(raw: string, value: string) {
  return raw.replace(/UNB[^']+/, unb => {
    const fields = unb.split('+')
    expect(fields[7]).toContain('23-DDQ-E66-')
    while (fields.length < 11) fields.push('')
    return [...fields.slice(0, 11), value].join('+')
  })
}

for (const [env, flag] of [['test','1:ALT'], ['test','1 '], ['test','1+2'],
  ['production','2'], ['production','0'], ['production',':']] as const) {
  it('refuses E73 UNB/0035 ' + JSON.stringify(flag) + ' for ' + env, async () => {
    const raw = await draft(env,'23-DDQ-E66-'+(env === 'test' ? 'T' : 'S'))
    const altered = indicator(raw, flag)
    expect(altered).not.toEqual(raw)
    await insert(altered,env)
    expect(await period(env)).toBeNull()
  })
}

it('does not use E73 NAD before BGM as SG2', async () => {
  const raw = await draft('test','23-DDQ-E66-T')
  const nad = raw.match(/NAD[^']+'/g)!
  expect(nad).toHaveLength(3)
  const altered = raw.replace(/NAD[^']+'/g,'').replace('BGM+',nad.join('')+'BGM+')
  expect(altered).not.toEqual(raw)
  await insert(altered,'test')
  expect(await period('test')).toBeNull()
})

for (const env of ['test','production'] as const) it('checks original E66 UNB/0035 for '+env, async () => {
  const app = '23-DDQ-E66-'+(env === 'test' ? 'T' : 'S')
  await insert(await draft(env,app),env)
  const proof = (await period(env))?.replyBinding
  const msg = energyHandoffMessage('2026-10-21',company)
  const raw = msg.raw_payload!.replace("23-DDQ-E66-T++1'",app+"++1++1'")
  const accepts = (flag: string) => matchesSentE73Reply({...msg, environment:env,
    application_reference:app,raw_payload:indicator(raw, flag)},request,proof)
  expect(accepts(env === 'test' ? '1' : '')).toBe(true)
  for (const flag of ['0','2','1:ALT','1 ','1+2',':',env === 'test' ? '' : '1'])
    expect(accepts(flag), JSON.stringify(flag)).toBe(false)
})
