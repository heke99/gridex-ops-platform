// r4456: D27, D43.1, D43.5 (25.21 G1)
// Registret har en profil för Z13S och Z18S från den 1 april 2027, svensk tid, och aldrig före.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { seedProdatRegistry } from './helpers/prodat27Registry'
import { ruleEditionBlock } from './helpers/smodeDb'
import { canonicalProdat26AFieldRules } from '@/lib/ediel/prodat/prodatFaltPlacering'

const migration = readFileSync('supabase/migrations/20270120659401_sharing_send_profiles.sql', 'utf8')
const lookup = (db: PGlite, code: string, subtype: string, direction: string, at: string) => db.query(`select public.resolve_canonical_ediel_rule_pack_with_witness_v1(
  'electricity','PRODAT',$1,$2,$3,($4::timestamptz at time zone 'Europe/Stockholm')::date) evidence`, [code, subtype, direction, at])
const BEFORE = '2027-03-31T21:59:59Z', FROM = '2027-03-31T22:00:00Z', AFTER = '2027-04-02T10:00:00Z'
let db: PGlite
const profiles = () => db.query("select to_jsonb(p) row from public.ediel_message_profiles p where transaction_subtype<>'S' order by id")
let earlier: unknown

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec(ruleEditionBlock(readFileSync('supabase/migrations/20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient.sql', 'utf8')))
  await seedProdatRegistry(db)
  earlier = (await profiles()).rows
}, 180_000)
afterAll(async () => { await db?.close() })

it.each(['Z13', 'Z18'])('%sS finns från midnatt svensk tid, bara för det vi sänder', async code => {
  await expect(lookup(db, code, 'S', 'outbound', BEFORE)).rejects.toThrow('canonical_rule_pack_resolution_count:0')
  for (const at of [FROM, AFTER]) {
    expect((await lookup(db, code, 'S', 'outbound', at)).rows).toMatchObject([{ evidence: { profile_key: `PRODAT:${code}:S:27.A:r1`, original_version: '27.A:r1', unh_association_code: 'E2SE7A',
      profile: { transactionSubtype: 'S', reasonForTransaction: 'S19', canonicalDirection: 'outbound', senderRole: 'esco', receiverRole: 'grid_owner' },
      parser_ready: true, builder_ready: true, validator_ready: true, ack_ready: true, state_machine_ready: true } }])
    await expect(lookup(db, code, 'S', 'inbound', at)).rejects.toThrow('canonical_rule_pack_resolution_count:0')
  }
}, 120_000)

it.each(['Z13', 'Z18'])('%sS har samma krav på alla 77 fält som regelregistret', async code => {
  const rows = (await db.query<{ number: string, requirement: string, values: string[] }>(`select field_number as number,requirement,allowed_values as values
    from public.ediel_field_rules where version='27A' and message_code=$1 and subtype='S' and direction='outbound' and valid_from='2027-04-01'`, [code])).rows
  const expected = canonicalProdat26AFieldRules(code, { at: '2027-04-01', variant: `${code}S` })
  expect(rows).toHaveLength(77)
  expect(Object.fromEntries(rows.map(row => [row.number, row.requirement])))
    .toEqual(Object.fromEntries(expected.map(field => [field.fieldNumber, ({ required: 'R', dependent: 'D', optional: 'O', forbidden: 'X', not_used: 'X' })[field.requirement]])))
  expect(rows.filter(row => ['202', '223', '312'].includes(row.number)).map(row => [row.number, row.values]).sort()).toEqual([['202', [code]], ['223', ['S19']], ['312', ['E2SE7A']]])
}, 120_000)

it('inga mottagna S-profiler läggs till, inget annat ändras och en andra körning stoppas', async () => {
  expect((await db.query("select message_code||direction own from public.ediel_message_profiles where transaction_subtype='S' order by 1")).rows).toEqual([{ own: 'Z13outbound' }, { own: 'Z18outbound' }])
  await expect(db.exec(migration)).rejects.toThrow(/duplicate key/)
  await db.exec('rollback')
  expect((await profiles()).rows).toEqual(earlier)
  expect((await db.query("select count(*)::int n from public.ediel_message_profiles where transaction_subtype='S'")).rows).toEqual([{ n: 2 }])
}, 120_000)

it('utan föregångaren stoppas migreringen i stället för att gissa', async () => {
  await db.exec(`begin; delete from public.ediel_field_rules where subtype='S'; delete from public.ediel_ack_rules where transaction_subtype='S';
    delete from public.ediel_runtime_capabilities where transaction_subtype='S'; delete from public.ediel_message_profiles where transaction_subtype='S';
    update public.ediel_message_profiles set is_enabled=false where profile_key='PRODAT:Z18:V:27.A:r1'`)
  try { await expect(db.exec(migration.slice(migration.indexOf('DO $profiles$'), migration.lastIndexOf('COMMIT;')))).rejects.toThrow('sharing_send_profile_predecessor_missing:Z18') } finally { await db.exec('rollback') }
}, 120_000)
