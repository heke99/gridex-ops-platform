import { readFileSync } from 'node:fs'
// krav utanför masterplanens register: EL-06
// AT-60 (SIM-13): en granskad nätägarkälla gäller så länge nätägarens innehåll är oförändrat, inte bara märkningen.
import type { PGlite } from '@electric-sql/pglite'
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { captureBefore } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

let db: PGlite
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const network = randomUUID(), key = randomUUID(), representation = randomUUID(), secret = randomBytes(32)
const company = randomUUID(), actor = randomUUID(), reviewer = randomUUID()
const scope = { environment: 'test', networkActorId: network, validFrom: '2020-01-01T00:00:00Z', validUntil: '2098-01-01T00:00:00Z' }
const change = (sql: string) => db.exec(`begin; set local session_replication_role=replica; ${sql.replaceAll(':n', `'${network}'`)}; commit;`)
const service = <T>(sql: string, args: unknown[]) => db.transaction(async tx => {
  await tx.exec('set local role service_role')
  return (await tx.query<{ value: T }>(sql, args)).rows[0].value
})
type Source = { artifactId: string; claimsHash: string; missing: string[]; sourceHash: string; clause: object; bi: string }

async function archive(version: string, bi = ''): Promise<Source> {
  const clause = { locator: '1', quote: 'Synthetic network record ' + version }, bytes = Buffer.from('%PDF-1.7\n' + bi + clause.quote + '\n%%EOF'), sourceHash = digest(bytes)
  const claims = (await db.query<{ value: unknown }>(`select gridex_network_registry_sources.${bi}claims_v1($1,$2::jsonb) value`, [company, JSON.stringify(scope)])).rows[0].value
  const payload = Buffer.from(JSON.stringify({ format: 'ediel_network_registry_receipt_v1', receiptId: randomUUID(), claims, sourceHash, sourceReference: 'Test',
    sourceVersion: version, registryVersion: 'TEST-1', clause, issuedAt: '2020-01-02T00:00:00Z', expiresAt: '2098-06-01T00:00:00Z' }))
  const stored = await service<Source>(`select public.ediel_archive_${bi}network_registry_source_v1($1,$2,$3::jsonb) value`, [company, actor, JSON.stringify({
    ...scope, source: { bytesBase64: bytes.toString('base64'), mimeType: 'application/pdf', reference: 'Test', version },
    issuerReceipt: { keyId: key, representationId: representation, payloadBase64: payload.toString('base64'), signatureHex: createHmac('sha256', secret).update(payload).digest('hex') } })])
  expect(stored.missing).toEqual([])
  return { ...stored, sourceHash, clause, bi }
}
const review = async (s: Source, decision: 'approve' | 'reject') => (await service<{ status: string }>(`select public.ediel_review_${s.bi}network_registry_source_v1($1,$2,$3,$4::jsonb) value`,
  [company, reviewer, s.artifactId, JSON.stringify({ sourceHash: s.sourceHash, claimsHash: s.claimsHash, decision, reason: 'Synthetic separate review', clause: s.clause })])).status
const revoke = (s: Source) => service(`select public.ediel_revoke_network_registry_source_v1($1,$2,$3,$4::jsonb) value`,
  [company, reviewer, s.artifactId, JSON.stringify({ sourceHash: s.sourceHash, claimsHash: s.claimsHash, reason: 'Synthetic withdrawal' })])
const status = async (s: Source) => (await service<{ status: string }>(`select public.ediel_read_${s.bi}network_registry_source_v1($1,$2,$3,false) value`, [company, actor, s.artifactId])).status
const approved = async (version: string, bi = '') => { const s = await archive(version, bi); expect(await review(s, 'approve')).toBe('authorized'); return s }
// Samma som ediel_apply_actor_registry_v1 skriver för en oförändrad nätägare.
let run = 0
const reimport = () => change(`update platform_actor_identifiers set source='xml_import',metadata=metadata||'{"importRunId":"${++run}","sourceSha256":"${run}"}',updated_at=now() where actor_id=:n;
  update platform_actor_roles set role_source='xml_import',metadata=metadata||'{"importRunId":"${run}","market":"EL"}',updated_at=now() where actor_id=:n;
  update platform_market_actors set legal_name=coalesce(legal_name,name),source_reference='${run}',registry_import_status='updated',last_seen_in_import_at=now(),updated_at=now() where id=:n`)
const publish = async (reasons: string[]) => {
  const plan = randomUUID(), publication = { version: 1, entries: [{ edielId: '54321', role: 'grid_owner', status: reasons.length ? 'held' : 'candidate', reasons }], routes: [] }
  await change(`insert into gridex_registry_import.publication_plans(id,decision_id,publication,publication_sha256)
     select '${plan}',gen_random_uuid(),p,encode(sha256(convert_to(p::text,'UTF8')),'hex') from (select '${JSON.stringify(publication)}'::jsonb p) x;
    insert into gridex_registry_import.electricity_sources(plan_id,file_time,installed_by) values('${plan}',clock_timestamp()-interval '1 millisecond','${actor}')`)
}

const seen: string[] = []
let legacy: Source, current: Source, bi: Source
beforeAll(async () => {
  db = await createFullCanonicalDatabase(captureBefore('20270120679361_network_registry_reimport_keeps_source'))
  const keys = ['communication.read','communication.write','customers.read','customers.write','contracts.read','contracts.write','ediel.network_registry.review'].map(k => `'${k}'`).join(',')
  await change(`insert into platform_market_actors(id,name,status,org_number) values (:n,'Synthetic grid','active','556677-1234');
    insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values (:n,'EdielId','54321',true),(:n,'OrgNo','5566771234',true);
    insert into platform_actor_roles(actor_id,actor_role,is_active) values (:n,'grid_owner',true);
    insert into companies(id,name,status,is_active,legal_name,org_number) values ('${company}','Test','active',true,'Test','5566779999');
    insert into permissions(key,name,is_active) select k,k,true from unnest(array[${keys}]) k on conflict do nothing;
    insert into auth.users(id,email,email_confirmed_at) select u,u::text||'@example.invalid',now() from unnest(array['${actor}'::uuid,'${reviewer}'::uuid]) u;
    insert into user_profiles(id,email,user_status) select id,email,'active' from auth.users;
    insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at,role_key) select '${company}',id,'company_admin','active',true,now(),'company_admin' from auth.users;
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active) select u.id,'${company}',p.id,p.key,'allow','active',true from permissions p cross join auth.users u where p.key in (${keys});
    insert into tenant_ediel_profiles(company_id,environment,is_enabled,valid_from) values ('${company}','test',true,'2020-01-01');
    insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from) values ('${company}','test','${actor}','EdielId','41001','2020-01-01');
    insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from) values ('${company}','test','${actor}','electricity_supplier','2020-01-01');
    insert into gridex_network_registry_sources.issuer_keys(id,company_id,environment,network_actor_id,registry_version,legal_authority_reference,legal_authority_hash,receipt_signing_key,valid_from,valid_to) values ('${key}','${company}','test',:n,'TEST-1','Synthetic authority','${digest(key)}',decode('${secret.toString('hex')}','hex'),'2020-01-01','2099-01-01');
    insert into gridex_network_registry_sources.representations(id,company_id,environment,issuer_key_id,network_actor_id,legal_authority_reference,legal_authority_hash,valid_from,valid_to) values ('${representation}','${company}','test','${key}',:n,'Synthetic representation','${digest(representation)}','2020-01-01','2099-01-01')`)
  legacy = await approved('1')
  await db.exec(readFileSync('supabase/migrations/20270120679361_network_registry_reimport_keeps_source.sql', 'utf8'))
  seen.push(await status(legacy)); await reimport(); seen.push(await status(legacy))
  current = await approved('2'); bi = await approved('1', 'bi_')
}, 300000)
afterAll(async () => { await db?.close() })

it('en källa från före rättningen gäller tills raderna märks om, sedan krävs en ny granskning', async () => {
  expect(seen).toEqual(['authorized', 'held'])
})

it('en ny inläsning av samma nätägare behåller källan', async () => {
  await reimport(); await reimport()
  expect([await status(current), await status(bi)]).toEqual(['authorized', 'authorized'])
})

const ID = `update platform_actor_identifiers set`, EDIEL = `where actor_id=:n and identifier_type='EdielId'`, ORG = `where actor_id=:n and identifier_type='OrgNo'`
const ACTOR = (v: string) => `update platform_market_actors set ${v} where id=:n`, ROLE = (v: string) => `update platform_actor_roles set ${v} where actor_id=:n`
describe('en verklig ändring gör källan ogiltig, även efter en ny inläsning', () => {
  it.each([
    ['Ediel-id', `${ID} identifier_value='54322' ${EDIEL}`, `${ID} identifier_value='54321' ${EDIEL}`],
    ['Ediel-id utan verifiering', `${ID} is_verified=false ${EDIEL}`, `${ID} is_verified=true ${EDIEL}`],
    ['Ediel-id saknas', `${ID} identifier_type='borttaget' ${EDIEL}`, `${ID} identifier_type='EdielId' where actor_id=:n and identifier_type='borttaget'`],
    ['namn', ACTOR(`name='Annan grid'`), ACTOR(`name='Synthetic grid'`)],
    ['juridiskt namn', ACTOR(`legal_name='Annan grid'`), ACTOR(`legal_name='Synthetic grid'`)],
    ['organisationsnummer', `${ACTOR(`org_number='5566770000'`)}; ${ID} identifier_value='5566770000' ${ORG}`, `${ACTOR(`org_number='556677-1234'`)}; ${ID} identifier_value='5566771234' ${ORG}`],
    ['organisationsnummer saknas', `${ACTOR('org_number=null')}; ${ID} identifier_type='borttaget' ${ORG}`, `${ACTOR(`org_number='556677-1234'`)}; ${ID} identifier_type='OrgNo' where actor_id=:n and identifier_type='borttaget'`],
    ['två organisationsnummer', ACTOR(`org_number='5566770000'`), ACTOR(`org_number='556677-1234'`)],
    ['land', ACTOR(`country_code='NO'`), ACTOR(`country_code='SE'`)],
    ['roll stängd', ROLE('is_active=false'), ROLE('is_active=true')],
    ['annan roll', ROLE(`actor_role='electricity_supplier'`), ROLE(`actor_role='grid_owner'`)],
    ['giltig från ändrad', `${ID} valid_from='2021-01-01' ${EDIEL}`, `${ID} valid_from=null ${EDIEL}`],
    ['giltig till ändrad', `${ID} valid_to='2090-01-01' ${EDIEL}`, `${ID} valid_to=null ${EDIEL}`],
    ['giltighet slut', `${ID} valid_to=current_date-1 ${EDIEL}`, `${ID} valid_to=null ${EDIEL}`],
    ['livscykelstatus', ACTOR(`status='inactive'`), ACTOR(`status='active'`)],
    ['inte med i senaste inläsningen', ACTOR('not_seen_in_latest_import=true'), ACTOR('not_seen_in_latest_import=false')],
    ['två Ediel-id på nätägaren', `insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values(:n,'ediel_id','54329',true)`, `delete from platform_actor_identifiers where actor_id=:n and identifier_type='ediel_id'`],
    ['samma Ediel-id på två aktörer', `insert into platform_market_actors(id,name) values('${actor}','Dubblett'); insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value) values('${actor}','ediel_id','54321')`, `delete from platform_actor_identifiers where actor_id='${actor}'; delete from platform_market_actors where id='${actor}'`],
  ])('%s', async (_, broken, restored) => {
    await change(broken)
    if (!_.includes('juridiskt')) await reimport()
    expect([await status(current), await status(bi)]).toEqual(['held', 'held'])
    await change(restored)
    expect([await status(current), await status(bi)]).toEqual(['authorized', 'authorized'])
  })
  it('miljö: källan gäller bara sin egen', async () => {
    const basis = async (environment: string) => (await db.query<{ value: { status: string } }>(`select gridex_network_registry_sources.network_for_company_v1($1,'54321',$2) value`, [company, environment])).rows[0].value.status
    expect([await basis('test'), await basis('production')]).toEqual(['authorized', 'held'])
  })
})

it('nätägaren saknas eller är tvetydig i den senast godkända filen: källan gäller inte', async () => {
  await publish([]); expect(await status(current)).toBe('authorized')
  for (const why of ['missing_actor', 'ambiguous_actor', 'role_missing', 'legal_identity_changed']) {
    await publish([why]); await reimport()
    expect([why, await status(current), await status(bi)]).toEqual([why, 'held', 'held'])
  }
  await publish(['test_actor']); expect(await status(current)).toBe('authorized')
  await publish([]); expect(await status(current)).toBe('authorized')
})

it('BI: en nekad källa, och en vars utfärdare återkallats, blir aldrig gällande av en ny inläsning', async () => {
  const rejected = await archive('2', 'bi_')
  expect(await review(rejected, 'reject')).toBe('rejected')
  await reimport(); await publish([]); expect([await status(rejected), await status(bi)]).toEqual(['rejected', 'authorized'])
  await change(`create table spara as select valid_to from gridex_network_registry_sources.representations; update gridex_network_registry_sources.representations set valid_to=now()-interval '1 day'`)
  expect(await status(bi)).toBe('held')
  await reimport(); await publish([]); await reimport()
  expect([await status(bi), await status(rejected)]).toEqual(['held', 'rejected'])
  await change(`update gridex_network_registry_sources.representations set valid_to=(select valid_to from spara); drop table spara`)
  expect(await status(current)).toBe('authorized')
})

it('en nekad eller återkallad källa blir aldrig gällande av en ny inläsning', async () => {
  const rejected = await archive('3')
  expect(await review(rejected, 'reject')).toBe('rejected')
  await reimport(); expect(await status(rejected)).toBe('rejected')
  expect(await status(current)).toBe('authorized')
  await revoke(current); expect(await status(current)).toBe('held')
  await reimport(); await publish([]); await reimport()
  expect([await status(current), await status(rejected)]).toEqual(['held', 'rejected'])
  // Även ett nytt försök att godkänna samma återkallade original stoppas.
  expect(await review(current, 'approve')).toBe('held')
  expect(await status(current)).toBe('held')
})
