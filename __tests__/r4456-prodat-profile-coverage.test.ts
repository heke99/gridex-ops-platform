// r4456: 4.2b, J10, J11, V03, AV05
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { isCaptured } from './helpers/forwardMigration'
import { ruleEditionBlock } from './helpers/smodeDb'
import { canonicalProdat26AFieldRules } from '@/lib/ediel/prodat/prodatFaltPlacering'

const sql = (name: string) => readFileSync('supabase/migrations/' + name + '.sql','utf8')
const lookup = `select public.resolve_canonical_ediel_rule_pack_with_witness_v1(
 'electricity','PRODAT',$1,$2,$3,($4::timestamptz at time zone 'Europe/Stockholm')::date) evidence`
const old = '2027-03-31T21:59:59.999Z', current = '2027-03-31T22:00:00Z'
type Profile = { code:string, subtype:string, direction:string, reason:string }
let db:PGlite
let profiles:Profile[]
const migration = '20270120574201_prodat_profile_coverage'

beforeAll(async () => {
  db = await createFullCanonicalDatabase(isCaptured(migration) ? '00a013831' : undefined)
  const base = sql('20260713100000_ediel_completion_and_platform_contract')
  const semantics = sql('20260822010000_prodat_26a_semantic_hardening')
  const bilateral = sql('20261002233600_ediel_bilateral_prodat_carrier_profiles')
  // Load the historical registry inserts, including the original 'both' capabilities.
  const statements = base.match(/with prodat_pack as \([\s\S]*?;/gi)!
  expect(statements).toHaveLength(2)
  await db.exec(`begin;
    insert into public.ediel_rule_packs(market,family,guide_version,guide_revision,unh_association_code,
      valid_from,status,source_document,source_hash,field_matrix_version)
    values('electricity','PRODAT','26.A','3','E2SE6A','2026-04-01','active','Prov',repeat('a',64),'26A-r3');
    insert into public.ediel_rule_pack_sources(rule_pack_id,source_type,priority,title,revision,valid_from,source_hash)
      select id,'technical_guide',3,source_document,guide_revision,valid_from,source_hash from public.ediel_rule_packs;
    ${base.slice(base.indexOf('with packs as (\n  select id,family'),base.indexOf('-- Canonical message profiles'))}
    ${statements.join('\n')}
    ${semantics.slice(semantics.indexOf('create temporary table'), semantics.indexOf('update public.ediel_message_semantics'))}
    ${bilateral.slice(bilateral.indexOf('INSERT INTO public.ediel_message_profiles'),bilateral.indexOf('DO $scope$'))}
    create temp table original as select to_jsonb(p) row from public.ediel_message_profiles p;
    commit;`)
  profiles = (await db.query<Profile>(`select message_code code, transaction_subtype subtype, direction,
    profile->>'reasonForTransaction' reason from ediel_message_profiles where is_enabled order by 1,2`)).rows
  expect(profiles).toHaveLength(38)
  await db.exec(ruleEditionBlock(sql('20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient')))
  await db.exec(sql('20270120510000_prodat_27a_registry'))
  await db.exec(sql(migration))
},180_000)
afterAll(async () => { await db?.close() })

it('selects every active profile in its legal direction before and after Swedish midnight',async () => {
  for (const {code,subtype,direction,reason} of profiles) {
    for (const [at,version,association] of [[old,'26.A:r3','E2SE6A'],[current,'27.A:r1','E2SE7A']]) {
      const result = await db.query(lookup,[code,subtype,direction,at])
      expect(result.rows).toMatchObject([{evidence:{original_version:version,unh_association_code:association,
        profile_key:`PRODAT:${code}:${subtype}:${version}`, profile:{canonicalDirection:direction,reasonForTransaction:reason},
        parser_ready:true,validator_ready:true,ack_ready:true,state_machine_ready:true}}])
      const reverse = direction === 'outbound' ? 'inbound' : 'outbound'
      await expect(db.query(lookup,[code,subtype,reverse,at])).rejects.toThrow('canonical_rule_pack_resolution_count:0')
    }
  }
  expect((await db.query('select * from original except select to_jsonb(p) from ediel_message_profiles p')).rows).toEqual([])
},120_000)

it('binds every field to the effective variant, including exclusions and conditional fields',async () => {
  for (const {code,subtype,direction} of profiles) {
    const variant = subtype === 'H' && code !== 'Z08' ? code+'-Z25' : code+subtype
    const rows = (await db.query<{number:string,requirement:string}>(`select field_number as number, requirement
      from ediel_field_rules where version='27A' and message_family='PRODAT' and message_code=$1 and subtype=$2
      and direction=$3 and enabled and is_active and valid_from='2027-04-01'`,[code,subtype,direction])).rows
    const expected = canonicalProdat26AFieldRules(code,{at:'2027-04-01',variant})
    expect(rows.length,variant).toBe(expected.length)
    expect(Object.fromEntries(rows.map(row=>[row.number,row.requirement])),variant)
      .toEqual(Object.fromEntries(expected.map(f=>[f.fieldNumber,({required:'R',dependent:'D',optional:'O',forbidden:'X',not_used:'X'})[f.requirement]])))
  }
},120_000)

it('does not silently reuse the March edition when the April profile is absent',async () => {
  await db.exec('begin')
  try {
    expect((await db.query(`update ediel_message_profiles set is_enabled=false
      where profile_key='PRODAT:Z04:A:27.A:r1' returning id`)).rows).toHaveLength(1)
    await expect(db.query(lookup,['Z04','A','inbound',current])).rejects.toThrow('canonical_rule_pack_resolution_count:0')
  } finally { await db.exec('rollback') }
})

it('keeps the active acknowledgements specific to each registered profile',async () => {
  const policies = await db.query(`select a.message_code code,a.transaction_subtype subtype,
    a.syntax_response syntax,a.application_response application,a.deadline_minutes minutes
    from ediel_ack_rules a join ediel_rule_packs p on a.rule_pack_id=p.id
    where p.guide_version='27.A' and a.is_active and a.status='active' order by 1,2`)
  expect(policies.rows).toEqual(profiles.map(({code,subtype})=>({code,subtype,syntax:'CONTRL',application:'APERAK',minutes:30})))
})
