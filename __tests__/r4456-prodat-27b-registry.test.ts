// r4456: J10, J11, V03 (4.2b).
// Testa de registrerade funktionerna och den del av ångerrättens
// underlag som väljer och binder grammatik. Ingen kö eller transport används.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { ruleEditionBlock } from './helpers/smodeDb'
import { isCaptured } from './helpers/forwardMigration'

let db: PGlite
const march = '2027-03-31T21:59:59.999Z'
const april = '2027-03-31T22:00:00Z'
const profiles = [
  ['Z03', 'H', 'outbound', 'Z25', 'normal_start_h'],
  ['Z04', 'H', 'inbound', 'Z25', 'normal_start_h'],
  ['Z05', 'H', 'inbound', 'Z25', 'own_end_h'],
  ['Z08', 'H', 'outbound', 'Z25'],
  ['Z05', 'L', 'inbound', 'Z22'],
  ['Z08', 'LK', 'outbound', 'Z23', 'closure_request_lk'],
  ['Z05', 'LK', 'inbound', 'Z23'],
]
const resolve = `select public.resolve_canonical_ediel_rule_pack_with_witness_v1(
  'electricity','PRODAT',$1,$2,$3,($4::timestamptz at time zone 'Europe/Stockholm')::date) as evidence`

// Kör samma urval och hash som i scope_v1, med fryst klocka och utan de
// separata kontrollerna av kund, fullmakt och leverans före och efter urvalet.
async function installProbe() {
  const { rows: [{ body }] } = await db.query<{ body: string }>(`select prosrc as body from pg_proc
    where oid='gridex_supply_rescission.scope_v1(uuid,jsonb)'::regprocedure`)
  const selection = body.slice(body.indexOf('send_day:='), body.indexOf('identity:=public.'))
  expect(selection).toContain('grammar:=jsonb_build_object')
  const hash = body.match(/'sourceGrammarHash',(encode\(sha256\(convert_to\(grammar::text,'UTF8'\)\),'hex'\))/)?.[1]
  expect(hash).toBeTruthy()
  await db.exec(`create or replace function pg_temp.probe(selector jsonb,instant timestamptz) returns jsonb
    language plpgsql set timezone='UTC' as $probe$
    declare send_day date; send_edition text; pack public.ediel_rule_packs%rowtype; profiles jsonb; grammar jsonb;
    begin
    ${selection.replace('clock_timestamp()', 'instant')}
    return jsonb_build_object('hash',${hash},'fields',grammar->'fields');
    end $probe$`)
}

const probe = async (version: string, at: string) => (await db.query<{
  company: string, proof: { hash: string, fields: { version: string | null, rule_key: string | null }[] } | null
}>(`select company,pg_temp.probe(jsonb_build_object('rulePackId',p.id),$2) proof
 from originals cross join public.ediel_rule_packs p
 where p.family='PRODAT' and p.guide_version=$1 order by company`, [version, at])).rows
let before: Awaited<ReturnType<typeof probe>>

beforeAll(async () => {
  const migration = '20270120510000_prodat_27a_registry'
  // Registreringen ligger i ett DO-block. Kör hela migreringen på föregående
  // schema även när det nuvarande schemat redan innehåller funktionsändringarna.
  db = await createFullCanonicalDatabase(isCaptured(migration) ? '7975a8a6a1ee5d7997866085d0352767cb5a51fa' : undefined)
  await db.exec(`
    insert into public.ediel_rule_packs(market,family,guide_version,guide_revision,unh_association_code,
      valid_from,status,source_document,source_hash,field_matrix_version)
    values('electricity','PRODAT','26.A','3','E2SE6A','2026-04-01','active','Prov',repeat('a',64),'26A-r3');
    insert into public.ediel_rule_pack_sources(rule_pack_id,source_type,priority,title,revision,valid_from,source_hash)
      select id,'technical_guide',3,source_document,guide_revision,valid_from,source_hash from public.ediel_rule_packs;
    insert into public.ediel_field_rules(message_family,message_code,field_key,field_label,segment_path,requirement,version)
      values('PRODAT','Z08','version','Version','UNH','R','26A'),
            ('PRODAT','Z05','version','Version','UNH','R',null);
    insert into public.ediel_field_rules(message_family,message_code,field_key,field_label,segment_path,requirement,
      version,valid_from,rule_key)
      values('PRODAT','Z08','existing','Prov','LIN','R','26A','2027-04-01','existing_april'),
            ('PRODAT','Z05','independent','Prov','LIN','R','27A','2027-04-01','independent_april');
    create temp table originals as
      select gen_random_uuid() company,id pack_id,to_jsonb(p) original from public.ediel_rule_packs p,generate_series(1,3);
    set session_replication_role=replica;
    insert into public.companies(id,name,status) select company,company::text,'active' from originals;
    reset session_replication_role;
  `)
  for (const [code, subtype, direction] of profiles) {
    await db.query(`insert into public.ediel_message_profiles(rule_pack_id,message_code,transaction_subtype,direction,
      business_process,profile_key,profile) select id,$1,$2,$3,'test',$4,'{}' from public.ediel_rule_packs`,
    [code, subtype, direction, `PRODAT:${code}:${subtype}:26.A:r3`])
  }
  await db.exec(`insert into public.ediel_runtime_capabilities(rule_pack_id,message_code,transaction_subtype,direction,
    parser_ready,builder_ready,validator_ready,ack_ready,state_machine_ready)
    select rule_pack_id,message_code,transaction_subtype,direction,true,direction='outbound',true,true,true
    from public.ediel_message_profiles`)
  await installProbe()
  before = await probe('26.A', march)
  const sql = readFileSync(`supabase/migrations/${migration}.sql`, 'utf8')
  // Schemat innehåller regelfunktionerna men inga publicerade regler.
  try {
    await expect(db.exec(sql)).rejects.toThrow('ediel_rule_edition_missing')
  } finally { await db.exec('rollback') }
  await db.exec(ruleEditionBlock(readFileSync(
    'supabase/migrations/20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient.sql', 'utf8')))
  // Ersätt param endast inom det misslyckade försöket, före första skrivning.
  for (const versions of [[], [null], [''], ['FIRST', 'SECOND']]) {
    const ambiguous = sql.replace('BEGIN;', () => `BEGIN;
      create or replace function gridex_ediel_rules.param(p_rule_id text,p_key text,p_at timestamptz)
      returns jsonb language sql stable as $$
        select case p_key when 'versioner' then '${JSON.stringify(versions)}'::jsonb
          when 'anvisning' then '"27-A"'::jsonb when 'revision' then '1'::jsonb end
      $$;`)
    try {
      await expect(db.exec(ambiguous)).rejects.toThrow('prodat_27a_edition_invalid')
    } finally { await db.exec('rollback') }
  }
  expect((await db.query("select id from public.ediel_rule_packs where guide_version='27.A'")).rows).toEqual([])
  await db.exec(sql)
  await installProbe()
}, 180_000)
afterAll(async () => { await db?.close() })

it('keeps three March originals and their grammar byte-stable, then refuses reuse at Stockholm midnight', async () => {
  expect(before).toHaveLength(3)
  expect(before[0].proof?.fields).toHaveLength(4)
  expect(before[0].proof?.fields).toEqual(expect.arrayContaining([
    expect.objectContaining({ rule_key: 'existing_april' }),
    expect.objectContaining({ rule_key: 'independent_april' }),
  ]))
  expect(await probe('26.A', march)).toEqual(before)
  expect((await probe('26.A', april)).map(r => r.proof)).toEqual([null, null, null])
  expect((await probe('27.A', march)).map(r => r.proof)).toEqual([null, null, null])
  const after = await probe('27.A', april)
  expect(after).toHaveLength(3)
  for (const { proof } of after) {
    expect(proof?.hash).not.toEqual(before[0].proof?.hash)
    expect(proof?.fields.length).toBeGreaterThan(0)
    expect(proof?.fields.every(f => f.version === '27A' && f.rule_key?.startsWith('prodat_27a_'))).toBe(true)
  }
  expect((await db.query(`select company from originals join public.ediel_rule_packs p on p.id=pack_id
    where to_jsonb(p)=original`)).rows).toHaveLength(3)
})

it.each(profiles)('selects one witnessed edition of %s:%s in the correct direction', async (code, subtype, direction, reason, bilateralKind) => {
  const read = async (day: string) => (await db.query<{ evidence: Record<string, unknown> }>(resolve,
    [code, subtype, direction, day])).rows.map(r => r.evidence)
  expect(await read(march)).toMatchObject([{ original_version: '26.A:r3', unh_association_code: 'E2SE6A' }])
  expect(await read(april)).toMatchObject([{
    original_version: '27.A:r1', unh_association_code: 'E2SE7A', valid_from: '2027-04-01',
    profile_key: `PRODAT:${code}:${subtype}:27.A:r1`, profile: { reasonForTransaction: reason,
      ...(bilateralKind ? { bilateralCarrierOnly: true, bilateralKind } : {}) },
    parser_ready: true, builder_ready: direction === 'outbound', ack_ready: true, validator_ready: true, state_machine_ready: true,
    original_snapshot: { guideSources: [{ revision: '1', source_hash: 'ef2e066f307bce0ece2190cade990ea19bacb2f58b56f0cf8071edceebd4376e' }] },
  }])
  await expect(db.query(resolve, [code, subtype, direction === 'inbound' ? 'outbound' : 'inbound', april]))
    .rejects.toThrow('canonical_rule_pack_resolution_count:0')
})

it('allows old inbound evidence for two weeks only and no old outgoing evidence in April', async () => {
  const { rows } = await db.query(`select distinct
    gridex_ediel_source_rules.pack_effective_v1(pack_id,'outbound','2027-03-31') march,
    gridex_ediel_source_rules.pack_effective_v1(pack_id,'outbound','2027-04-01') april,
    gridex_ediel_source_rules.pack_effective_v1(pack_id,'inbound','2027-04-14') last_day,
    gridex_ediel_source_rules.pack_effective_v1(pack_id,'inbound','2027-04-15') expired from originals`)
  expect(rows).toEqual([{ march: true, april: false, last_day: true, expired: false }])
})

it('binds reasons and installation requirements to the intended profile and isolates LK from national proof', async () => {
  const { rows } = await db.query(`select message_code,subtype,
    max(allowed_values[1]) filter(where field_number='223') reason,
    max(requirement) filter(where field_number='233') installation
    from public.ediel_field_rules where version='27A' and starts_with(rule_key,'prodat_27a_') group by message_code,subtype order by message_code,subtype`)
  expect(rows).toEqual([
    { message_code: 'Z03', subtype: 'H', reason: 'Z25', installation: 'D' },
    { message_code: 'Z04', subtype: 'H', reason: 'Z25', installation: 'R' },
    { message_code: 'Z05', subtype: 'H', reason: 'Z25', installation: 'R' },
    { message_code: 'Z05', subtype: 'L', reason: 'Z22', installation: 'R' },
    { message_code: 'Z05', subtype: 'LK', reason: 'Z23', installation: 'R' },
    { message_code: 'Z08', subtype: 'H', reason: 'Z25', installation: 'D' },
    { message_code: 'Z08', subtype: 'LK', reason: 'Z23', installation: 'D' },
  ])
  expect((await db.query(`select allowed_values from public.ediel_field_rules
    where version='27A' and field_number='312' and starts_with(rule_key,'prodat_27a_')`)).rows)
    .toEqual(Array(profiles.length).fill({ allowed_values: ['E2SE7A'] }))
  const previous = await probe('27.A', april)
  await db.exec('begin')
  try {
    await db.exec("update public.ediel_field_rules set enabled=false where version='27A' and subtype='LK'")
    expect(await probe('27.A', april)).toEqual(previous)
    await db.exec("update public.ediel_field_rules set enabled=false where version='27A' and subtype='H'")
    expect((await probe('27.A', april))[0].proof?.hash).not.toEqual(previous[0].proof?.hash)
    expect(await probe('26.A', march)).toEqual(before)
  } finally { await db.exec('rollback') }
})

it('does not fall back to March when runtime support or the new profile is missing', async () => {
  await db.exec('begin')
  try {
    await db.exec(`delete from public.ediel_runtime_capabilities c using public.ediel_rule_packs p
      where c.rule_pack_id=p.id and p.guide_version='27.A' and c.message_code='Z08'`)
    const args = ['Z08', 'H', 'outbound', april]
    expect((await db.query(resolve, args)).rows).toMatchObject([{ evidence: {
      original_version: '27.A:r1', parser_ready: false, builder_ready: false, validator_ready: false, ack_ready: false,
    } }])
    await db.exec("update public.ediel_message_profiles set is_enabled=false where profile_key='PRODAT:Z08:H:27.A:r1'")
    expect((await probe('27.A', april)).map(r => r.proof)).toEqual([null, null, null])
    await expect(db.query(resolve, args)).rejects.toThrow('canonical_rule_pack_resolution_count:0')
  } finally { await db.exec('rollback') }
})

it('keeps bilateral start, response and end requirements separate without creating a tenant agreement', async () => {
  const { rows } = await db.query(`select message_code, array_agg(field_number order by field_number) required
    from public.ediel_field_rules where version='27A' and subtype='H' and requirement='R'
      and field_number in ('210','211','213','217','222','224','233','234','242','254','261','306','508')
    group by message_code order by message_code`)
  expect(rows).toEqual([
    { message_code: 'Z03', required: ['210','217','261'] },
    { message_code: 'Z04', required: ['210','213','217','222','224','233','234','242','254','306','508'] },
    { message_code: 'Z05', required: ['211','233','234'] },
    { message_code: 'Z08', required: ['211'] },
  ])
  expect((await db.query('select id from public.tenant_bilateral_agreements')).rows).toEqual([])
  expect((await db.query('select id from gridex_bilateral_prodat.profile_versions')).rows).toEqual([])
})
