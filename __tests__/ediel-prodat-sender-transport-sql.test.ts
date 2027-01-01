// krav utanför masterplanens register: ID-03, AT-12
// SIM-02: registerposten för ombudet prövas i databasen, på samma sätt som i receivedSenderTransport.ts.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

let db: PGlite
const raw = (transport: string, kind = 'ZZ', legal = '80001') => ["UNA:+.? '", `UNB+UNOC:3+${transport}:${kind}+70001:ZZ+261231:1000+R1++23-DDQ-PRODAT++1'`, "UNH+1+PRODAT:D:97A:UN:E2SE6A'", "BGM+Z04+D1+9+AB'",
  "DTM+137:202612311000:203'", `NAD+FR+${legal}:160:SVK'`, "NAD+DO+70001:160:SVK'", "LIN+1++735999888000000116:::9'", "UNT+7+1'", "UNZ+1+R1'"].join('')
const outcome = async (wire: string, environment = 'production', at = '2026-12-31T09:00:00Z') =>
  (await db.query<{ value: string }>('select gridex_received_sources.prodat_sender_transport_v1($1,$2,$3) value', [environment, wire, at])).rows[0].value
const row = async (values: Record<string, unknown> = {}) => {
  const all = { message_family: 'PRODAT', environment: 'production', party_id: '80001', interchange_party_id: '88001', is_verified: true, status: 'active', registry_market: 'EL', ...values }
  await db.exec('begin; set local session_replication_role=replica; delete from platform_actor_routes')
  await db.query(`insert into platform_actor_routes(actor_id,${Object.keys(all).join()}) values(gen_random_uuid(),${Object.keys(all).map((_, i) => `$${i + 1}`).join()})`, Object.values(all))
  await db.exec('commit')
}
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  for (const name of ['20270120679360_prodat_sender_transport_mandate', '20270120679364_prodat_sender_kind_and_closed_permission', '20270120679365_prodat_sender_transport_reader']) await applyForwardMigration(db, name)
}, 300000)
afterAll(async () => { await db?.close() })

it('samma part behöver inget uppdrag, ett ombud utan rad är inte godkänt', async () => {
  expect([await outcome(raw('80001')), await outcome(raw('80001', '14')), await outcome(raw('88001'))]).toEqual(['own', 'own', 'missing'])
})
it.each<[string, Record<string, unknown>, string]>([
  ['giltigt', {}, 'registered'], ['giltigt till och med i dag', { valid_to: '2026-12-31' }, 'registered'], ['utgånget', { valid_to: '2026-12-30' }, 'missing'], ['inte börjat', { valid_from: '2027-01-01' }, 'missing'],
  ['fel miljö', { environment: 'test' }, 'missing'], ['väntar på granskning', { is_verified: false, status: 'needs_review' }, 'missing'], ['spärrat', { status: 'blocked' }, 'missing'],
  ['annan familj', { message_family: 'UTILTS' }, 'missing'], ['annan applikation', { application_reference: '23-DGI-PRODAT' }, 'missing'], ['gas', { registry_market: 'GAS' }, 'missing'], ['annan part', { party_id: '80002' }, 'missing'],
])('uppdraget är %s', async (_, values, expected) => { await row(values); expect(await outcome(raw('88001'))).toBe(expected) })
it('samma id är samma aktör med 14, ZZ och tom kvalificerare. Ett GLN mot ett Ediel-id och två olika Ediel-id kräver uppdrag', async () => {
  await row({ party_id: '80002' })
  for (const id of ['80001', '7350000000011']) for (const kind of ['14', 'ZZ', '']) expect([id, kind, await outcome(raw(id, kind, id))]).toEqual([id, kind, 'own'])
  for (const id of ['88001', '7350000000011']) for (const kind of ['14', 'ZZ', '']) expect([id, kind, await outcome(raw(id, kind))]).toEqual([id, kind, 'missing'])
})
it('GLN jämförs bara med ett GLN', async () => {
  const gln = '7350000000011'
  await row({ interchange_party_id: gln }); expect(await outcome(raw(gln, '14'))).toBe('missing')
  await row({ interchange_party_id: gln, interchange_id_qualifier: '14' }); expect([await outcome(raw(gln, '14')), await outcome(raw(gln))]).toEqual(['registered', 'missing'])
})
// Funktionerna som ändrar leveransen (Z04 i ett byte, och övriga Z04 och Z05) prövar kravet före första ändringen.
const [company, actor, letter] = ['1', '2', '3'].map(n => `00000000-0000-4000-8000-00000000000${n}`)
const effect = async (fn: string) => {
  const wire = JSON.stringify({ code: 'Z04', objects: [{ reason: 'Z26', point: '735999888000000116', li: 'L1' }] })
  try {
    return (await db.query<{ value: { applied: boolean; reason?: string } }>(`select gridex_received_sources.${fn}($1,$2,$3,'{}'::jsonb,'{}'::uuid[],$4,$5::jsonb,1) value`, [company, letter, actor, letter, wire])).rows[0].value.reason ?? 'effekt'
  } catch (error) { return (error as Error).message }
}
it.each(['normal_switch_scope_effect_read_v1', 'other_supply_scope_effect_read_v1'])('%s: utan giltigt uppdrag ändras inget, med uppdrag prövas nästa krav', async fn => {
  await db.exec(`begin; set local session_replication_role=replica; delete from ediel_messages; delete from user_profiles; delete from company_memberships; delete from gridex_received_sources.validation_assessments;
    insert into user_profiles(id,email,user_status) values('${actor}','a@example.invalid','active');
    insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values('${company}','${actor}','operations','active',true,now());
    insert into ediel_messages(id,company_id,direction,message_standard,message_family,message_code,environment,status,raw_payload,message_received_at) values('${letter}','${company}','inbound','edifact','PRODAT','Z04','production','received','${raw('88001').replaceAll("'", "''")}','2026-12-31T09:00:00Z');
    insert into gridex_received_sources.validation_assessments(id,source_message_id,company_id,environment,source_payload_hash,facts_text,facts_hash) values('${letter}','${letter}','${company}','production','${'0'.repeat(64)}','{}',encode(sha256('{}'),'hex')); commit`)
  const required = 'sender_transport_mandate_required'
  for (const values of [{ party_id: '80002' }, { valid_to: '2026-12-30' }, { environment: 'test' }, { is_verified: false, status: 'needs_review' }]) { await row(values); expect([values, await effect(fn)]).toEqual([values, required]) }
  await row(); const next = await effect(fn); expect(next).not.toBe(required); expect(next).toMatch(/^[a-z0-9_:]+$/)
})
it('svaret läser samma kontroll, bara för bolagets eget meddelande', async () => {
  const read = (id: string) => db.transaction(async tx => {
    await tx.exec('set local role service_role')
    return (await tx.query<{ value: unknown }>('select public.ediel_received_sender_transport_v1($1,$2) value', [id, letter])).rows[0].value
  })
  await row(); expect(await read(company)).toEqual({ relation: 'registered', known: false })
  await row({ valid_to: '2026-12-30' }); expect(await read(company)).toEqual({ relation: 'missing', known: false })
  await db.exec(`begin; set local session_replication_role=replica; insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value) values(gen_random_uuid(),'EdielId','80001'); commit`)
  expect(await read(company)).toEqual({ relation: 'missing', known: true })
  await expect(read(actor)).rejects.toThrow('received_sender_transport_message_required')
  for (const role of ['anon', 'authenticated']) await expect(db.transaction(async tx => {
    await tx.exec(`set local role ${role}`); await tx.query('select public.ediel_received_sender_transport_v1($1,$2)', [company, letter])
  })).rejects.toThrow(/permission denied/)
})
it('kontrollen kan bara läsas av databasens egna funktioner', async () => {
  for (const role of ['anon', 'authenticated', 'service_role']) await expect(db.transaction(async tx => {
    await tx.exec(`set local role ${role}`); await tx.query(`select gridex_received_sources.prodat_sender_transport_v1('test','x',now())`)
  })).rejects.toThrow(/permission denied/)
})
