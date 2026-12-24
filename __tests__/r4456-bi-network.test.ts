// r4456: NY.32, R5.25
import type { PGlite } from '@electric-sql/pglite'
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { approve } from './helpers/biPointFixture'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

let db: PGlite
const network = randomUUID()
const makeCompany = (ediel: string, role: string) => ({
  id: randomUUID(), actor: randomUUID(), reviewer: randomUUID(), key: randomUUID(),
  representation: randomUUID(), signingKey: randomBytes(32), ediel, role,
})
const supplier = makeCompany('41001', 'electricity_supplier')
const serviceCompany = makeCompany('41002', 'energy_service_company')
type Company = typeof supplier
const scope = { environment: 'test', networkActorId: network, validFrom: '2020-01-01T00:00:00Z', validUntil: '2098-01-01T00:00:00Z' }
const day = '2027-01-01T00:00:00+01:00'
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')

async function seed(c: Company) {
  const grant = ['communication.read','communication.write','customers.read','customers.write','contracts.read','contracts.write','ediel.network_registry.review']
  const keys = grant.map(key => `'${key}'`).join(',')
  await db.exec(`begin; set local session_replication_role=replica;
    insert into companies(id,name,status,is_active,legal_name,org_number)
      values ('${c.id}','Test ${c.ediel}','active',true,'Test ${c.ediel}','55667${c.ediel}');
    insert into permissions(key,name,is_active) select k,k,true from unnest(array[${keys}]) k on conflict do nothing;
    insert into auth.users(id,email,email_confirmed_at) select uid,uid::text||'@example.invalid',now()
      from unnest(array['${c.actor}'::uuid,'${c.reviewer}'::uuid]) uid;
    insert into user_profiles(id,email,user_status) select id,email,'active' from auth.users where id in ('${c.actor}','${c.reviewer}');
    insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at,role_key)
      select '${c.id}',id,'company_admin','active',true,now(),'company_admin' from auth.users where id in ('${c.actor}','${c.reviewer}');
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select u.id,'${c.id}',p.id,p.key,'allow','active',true from permissions p cross join auth.users u
      where p.key in (${keys}) and u.id in ('${c.actor}','${c.reviewer}');
    insert into tenant_ediel_profiles(company_id,environment,is_enabled,valid_from) values ('${c.id}','test',true,'2020-01-01');
    insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from)
      values ('${c.id}','test','${c.actor}','EdielId','${c.ediel}','2020-01-01');
    insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from)
      values ('${c.id}','test','${c.actor}','${c.role}','2020-01-01');
    insert into gridex_network_registry_sources.issuer_keys(id,company_id,environment,network_actor_id,registry_version,legal_authority_reference,legal_authority_hash,receipt_signing_key,valid_from,valid_to)
      values ('${c.key}','${c.id}','test','${network}','TEST-1','Synthetic authority','${digest(c.key)}',decode('${c.signingKey.toString('hex')}','hex'),'2020-01-01','2099-01-01');
    insert into gridex_network_registry_sources.representations(id,company_id,environment,issuer_key_id,network_actor_id,legal_authority_reference,legal_authority_hash,valid_from,valid_to)
      values ('${c.representation}','${c.id}','test','${c.key}','${network}','Synthetic representation','${digest(c.representation)}','2020-01-01','2099-01-01');
    commit;`)
}

const service = <T>(sql: string, args: unknown[]) => db.transaction(async tx => {
  await tx.exec('set local role service_role')
  return (await tx.query<{ value: T }>(sql, args)).rows[0].value
})

async function archive(c: Company, bi: boolean) {
  const prefix = bi ? 'bi_' : ''
  const clause = { locator: '1', quote: 'Synthetic network record ' + c.ediel }
  const bytes = Buffer.from('%PDF-1.7\n' + clause.quote + '\n%%EOF')
  const sourceHash = digest(bytes)
  const claims = (await db.query<{ value: unknown }>(
    `select gridex_network_registry_sources.${prefix}claims_v1($1,$2::jsonb) value`, [c.id, JSON.stringify(scope)])).rows[0].value
  const payload = Buffer.from(JSON.stringify({
    format: 'ediel_network_registry_receipt_v1', receiptId: randomUUID(), claims, sourceHash, sourceReference: 'Test',
    sourceVersion: '1', registryVersion: 'TEST-1', clause, issuedAt: '2020-01-02T00:00:00Z', expiresAt: '2098-06-01T00:00:00Z',
  }))
  const submission = {
    ...scope, source: { bytesBase64: bytes.toString('base64'), mimeType: 'application/pdf', reference: 'Test', version: '1' },
    issuerReceipt: { keyId: c.key, representationId: c.representation, payloadBase64: payload.toString('base64'),
      signatureHex: createHmac('sha256', c.signingKey).update(payload).digest('hex') },
  }
  const artifact = await service<{ artifactId: string; claimsHash: string; missing: string[] }>(
    `select public.ediel_archive_${prefix}network_registry_source_v1($1,$2,$3::jsonb) value`, [c.id, c.actor, JSON.stringify(submission)])
  expect(artifact.missing).toEqual([])
  const decision = { sourceHash, claimsHash: artifact.claimsHash, decision: 'approve', reason: 'Reviewed test record', clause }
  const review = (reviewer: string, purpose = prefix) => service<{status: string; registryVersionId: string}>(
    `select public.ediel_review_${purpose}network_registry_source_v1($1,$2,$3,$4::jsonb) value`,
    [c.id, reviewer, artifact.artifactId, JSON.stringify(decision)])
  return { artifact, review }
}

const requestedPoints = ['OTHER', 'LOCAL-55'].map(point => ({ point, agency: '89', area: 'TES' }))
const biRead = (c: Company, at = day, recipient = c.ediel, role = c === supplier ? 'DDQ' : 'DGI') => service<unknown>(
  "select public.gridex_bi_reconciliation_role_v2($1,$2,'test',$3,'54321',$4,$5,$6::jsonb) value",
  [c.id, c.actor, recipient, at, role, JSON.stringify(requestedPoints)])
const ordinary = async (c: Company) => (await db.query<{ value: unknown }>(
  "select gridex_network_registry_sources.network_for_company_v1($1,'54321','test') value", [c.id])).rows[0].value
const sharedHashes = async () => (await db.query(`select oid::regprocedure::text as fn,encode(sha256(convert_to(pg_get_functiondef(oid),'UTF8')),'hex') as hash
  from pg_proc where oid in ('gridex_network_registry_sources.claims_v1(uuid,jsonb)'::regprocedure,
    'gridex_network_registry_sources.current_v1(gridex_network_registry_sources.artifacts)'::regprocedure,
    'gridex_network_registry_sources.network_for_company_v1(uuid,text,text)'::regprocedure,
    'gridex_ai_purpose_sources.legal_scope_v1(uuid,text)'::regprocedure) order by 1`)).rows

let hashes: unknown, original: unknown
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec(`begin; set local session_replication_role=replica;
    insert into platform_market_actors(id,name,status) values ('${network}','Synthetic grid','active');
    insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values ('${network}','EdielId','54321',true);
    insert into platform_actor_roles(actor_id,actor_role,is_active) values ('${network}','grid_owner',true);
    commit;`)
  await seed(supplier)
  await seed(serviceCompany)
  const { review } = await archive(supplier, false)
  expect((await review(supplier.reviewer)).status).toBe('authorized')
  original = await ordinary(supplier)
  expect(original).toMatchObject({ status: 'authorized' })
  hashes = await sharedHashes()
  for (const migration of ['20270110174000_bi_roles', '20270110174500_bi_points', '20270110175500_bi_network', '20270110176000_bi_supplier_point_identity']) {
    await db.exec(readFileSync('supabase/migrations/' + migration + '.sql', 'utf8'))
  }
}, 300000)
afterAll(async () => { await db?.close() })

it('keeps the existing signed DDQ path and its four shared function bodies intact', async () => {
  const after = await sharedHashes()
  expect(after).toEqual(hashes)
  process.stdout.write(`Registry functions before and after: ${digest(JSON.stringify(hashes))} ${digest(JSON.stringify(after))}\n`)
  expect(await ordinary(supplier)).toEqual(original)
  expect(await biRead(supplier)).toMatchObject({ companyId: supplier.id, roles: [supplier.role], allowed: [] })
})

it('qualifies a DGI only for BI after independent review of its own signed source', async () => {
  const c = serviceCompany
  expect(await biRead(c)).toBeNull()
  const { review, artifact } = await archive(c, true)
  const registry = (company: Company) => service<unknown>(
    'select public.ediel_read_bi_network_registry_source_v1($1,$2,$3,false) value',
    [company.id, company.actor, artifact.artifactId])
  expect(await registry(c)).toMatchObject({ status: 'archived', purpose: 'BI' })
  await expect(review(c.actor)).rejects.toThrow('network_registry_separate_reviewer_required')
  expect(await biRead(c)).toBeNull()
  expect(await review(c.reviewer)).toMatchObject({ status: 'authorized' })
  const approved = await registry(c)
  expect(approved).toMatchObject({ status: 'authorized', purpose: 'BI', artifactId: artifact.artifactId })
  expect(approved).not.toHaveProperty('bytesBase64')
  await expect(registry(supplier)).rejects.toThrow('network_registry_artifact_unavailable')
  expect(await biRead(c)).toMatchObject({ companyId: c.id, recipient: c.ediel, roles: [c.role], network: '54321', allowed: [] })
  await db.exec("begin; set local session_replication_role=replica; set local timezone to 'UTC'")
  await approve({ company: c.id, customer: randomUUID(), permission: randomUUID(), msg: randomUUID(),
    actor: c.actor, recipient: c.ediel }, db)
  await db.exec('commit')
  expect(await biRead(c)).toMatchObject({ allowed: [1] })
  expect(await biRead(c, '2027-02-01T00:00:00+01:00')).toMatchObject({ allowed: [] })
  expect(await biRead(c, day, supplier.ediel)).toBeNull()
  expect(await biRead(c, day, c.ediel, 'DDQ')).toBeNull()
  expect(await biRead(supplier, day, supplier.ediel, 'DGI')).toBeNull()
  expect(await ordinary(c)).toMatchObject({ status: 'held' })
  await expect(db.query("select gridex_ai_processing.header_tenant_basis_v1($1,'test',$2)", [c.id,c.ediel])).rejects.toThrow('ai_bi_header_supplier_tenant_mismatch')
  await expect(db.query("select gridex_network_registry_sources.claims_v1($1,$2::jsonb)", [c.id,JSON.stringify(scope)])).rejects.toThrow('ai_purpose_current_own_supplier_required')
  // A second role on the same actor cannot authorize supplier access via the BI source.
  await db.exec(`begin; set local session_replication_role=replica;
    update tenant_actor_roles set valid_from='${day}',valid_to='2027-01-03T00:00:00+01:00' where company_id='${c.id}';
    insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from)
      values ('${c.id}','test','${c.actor}','electricity_supplier','2020-01-01');
    commit;`)
  expect(await review(c.reviewer, '')).toMatchObject({ status: 'held' })
  expect(await ordinary(c)).toMatchObject({ status: 'held' })
  expect(await biRead(c,'2026-12-31T00:00:00+01:00')).toBeNull()
  expect(await biRead(c)).toMatchObject({ roles: ['electricity_supplier', 'energy_service_company'], allowed: [1] })
  expect(await biRead(c,'2027-01-03T00:00:00+01:00')).toBeNull()
  expect(await biRead(c, day, c.ediel, 'DDQ')).toBeNull()
  expect(await ordinary(supplier)).toEqual(original)
})
