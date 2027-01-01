// PROD-176, AVT-061, PROD-159, PROD-183, AVT-032, AVT-033, AVT-054, AVT-020 mot hela schemat.
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createDatabaseBefore } from './helpers/signingChainDatabase'

let db: Awaited<ReturnType<typeof createDatabaseBefore>>
const company = randomUUID(), publication = randomUUID(), version = randomUUID(), plan = randomUUID(), bundle = randomUUID(), assignment = randomUUID(), catalog = randomUUID()
const ask = async (sql: string, args: unknown[] = []) => (await db.query<Record<string, unknown>>(sql, args).catch((e) => { e.message += ' ## ' + e.where; throw e })).rows
const one = async <T>(sql: string, args: unknown[] = []) => Object.values((await ask(sql, args))[0] ?? {})[0] as T
async function seed(sql: string, args: unknown[] = []) {
  await db.exec('set session_replication_role=replica')
  try { await ask(sql, args) } finally { await db.exec('set session_replication_role=origin') }
}
const hex = () => (randomUUID() + randomUUID()).replaceAll('-', '')

let facilities = 0
async function agreement(status = 'pending_signature', endsOn: string | null = null) {
  const facility = `735999${String(++facilities).padStart(12, '0')}`
  const customer = randomUUID(), site = randomUUID(), contract = randomUUID(), request = randomUUID(), price = randomUUID(), token = hex()
  await seed(`insert into customers(id,company_id,customer_type,full_name,personal_number,email) values($1,$2,'private','Prov Person',$3,'prov@example.invalid')`, [customer, company, `prov-${customer}`])
  await seed(`insert into customer_sites(id,company_id,customer_id,site_name,status,street,postal_code,city,facility_id) values($1,$2,$3,'Prov','draft','Gamla gatan 1','11122','Provstad',$4)`, [site, company, customer, facility])
  await seed(`insert into contract_price_snapshots(id,company_id,contract_id,snapshot_json,snapshot_hash) values($1,$2,$3,'{"binding_months":12}',repeat('a',64))`, [price, company, contract])
  await seed(`insert into customer_contracts(id,company_id,customer_id,customer_site_id,site_id,status,source_type,contract_name,contract_type,ends_at,contract_price_snapshot_id,
      contract_publication_version_id,contract_product_version_id,price_plan_version_id,legal_bundle_version_id)
    values($1,$2,$3,$4,$4,$5,'catalog','Prov','fixed',$6,$7,$8,$9,$10,$11)`, [contract, company, customer, site, status, endsOn, price, publication, version, plan, bundle])
  await seed(`insert into customer_contract_signature_requests(id,company_id,customer_id,customer_contract_id,token_hash,expires_at,channel,recipient_email)
    values($1,$2,$3,$4,$5,now()+interval '1 day','internal','prov@example.invalid')`, [request, company, customer, contract, token])
  return { customer, site, facility, contract, request, token }
}
const receipt = (token: string) => one<Record<string, unknown>>('select gridex_get_customer_contract_signature_receipt_v1($1)', [token])
const consent = (a: { customer: string; contract: string }, details: Record<string, unknown>) => ask(`select gridex_record_customer_legal_event_v1($1,'dynamic_price_consent',$2,null)`,
  [company, { customerId: a.customer, contractId: a.contract, occurredOn: '2027-01-02', legalBasis: 'prov', details }])
const sign = (token: string) => ask(`select gridex_finalize_signature_before_new_business_v1($1,$2,'prov','192.0.2.8',true,array['supplier_switch'],'ops_online_poa_v1')`, [token, hex()])
const evidence = async (contract: string) => (await ask(`select signature_snapshot->>'tenant_communication_snapshot_sha256' bevis,tenant_communication_snapshot_sha256 avtal,
  signature_snapshot->'power_of_attorney_snapshot' fullmakt from customer_contracts where id=$1`, [contract]))[0]

beforeAll(async () => {
  db = await createDatabaseBefore('20270120679703')
  await db.exec(`select set_config('request.jwt.claims','{"role":"service_role"}',false),set_config('request.jwt.claim.role','service_role',false)`)
  await seed(`insert into companies(id,name,legal_name,org_number,status,is_active,lifecycle_status) values($1,'Prov','Prov El AB','5560000001','active',true,'active')`, [company])
  await seed(`insert into tenant_contract_assignments(id,company_id,contract_product_version_id) values($1,$2,gen_random_uuid())`, [assignment, company])
  await seed(`insert into contract_publications(id,assignment_id,channel) values($1,$2,'internal')`, [catalog, assignment])
  await seed(`insert into contract_product_versions(id,contract_product_id,version_number,customer_type,contract_type,pricing_model,status,locked_at,content_sha256,energy_direction)
    values($1,gen_random_uuid(),1,'private','fixed','fixed','approved',now(),'a','consumption')`, [version])
  await seed(`insert into price_plan_versions(id,company_id,price_plan_id,version_number,status,locked_at,snapshot_json,content_sha256) values($1,$2,gen_random_uuid(),1,'published',now(),'{"a":1}','a')`, [plan, company])
  await seed(`insert into legal_bundle_versions(id,company_id,contract_product_version_id,legal_mode,status,locked_at,unresolved_variables,rendered_snapshot,version_number,content_sha256) values($1,$2,$3,'ops_standard','published',now(),'{}','{"schema":"gridex_legal_bundle_v5"}',1,'a')`, [bundle, company, version])
  await seed(`insert into legal_bundle_version_documents(legal_bundle_version_id,module_key,title,rendered_body,content_sha256,template_version,unresolved_variables)
    values($1,'power_of_attorney','Fullmakt','Provtext',encode(sha256(convert_to('Fullmakt'||chr(10)||'Provtext','UTF8')),'hex'),'1','{}')`, [bundle])
  await seed(`insert into contract_publication_versions(customer_type,channel,energy_direction,id,contract_publication_id,contract_product_version_id,price_plan_version_id,legal_bundle_version_id,offer_reference,status,locked_at,publication_snapshot,content_sha256,version_number)
    values('private','internal','consumption',$1,$2,$3,$4,$5,'prov','published',now(),'{}','a',1)`, [publication, catalog, version, plan, bundle])
  // Provet gäller signeringens bevis. Övriga kopplingar (jobb, händelser) har egna prov.
  await db.exec(`do $$ declare t record; begin for t in select tgname from pg_trigger where tgrelid='public.customer_contracts'::regclass and not tgisinternal
    and tgname<>'customer_contracts_lock_tenant_snapshot' loop execute format('alter table public.customer_contracts disable trigger %I',t.tgname); end loop; end $$`)
}, 180000)
afterAll(async () => { await db?.close() })

let before: Awaited<ReturnType<typeof agreement>>
it('visar felen före rättningen', async () => {
  before = await agreement()
  await sign(before.token)
  const row = await evidence(before.contract)
  expect(row.bevis).not.toBe(row.avtal)
  expect(row.fullmakt).not.toHaveProperty('representative')
  expect(await receipt((await agreement()).token)).not.toHaveProperty('can_be_signed')
  await db.exec(readFileSync('supabase/migrations/20270120679703_signing_evidence_and_legal_records.sql', 'utf8'))
})

it('PROD-176 och AVT-061: beviset och avtalet har samma underlag om bolaget, och fullmakten fryser bolag och anläggning', async () => {
  const a = await agreement()
  await sign(a.token)
  const row = await evidence(a.contract)
  expect(row.bevis).toMatch(/^[0-9a-f]{64}$/)
  expect(row.bevis).toBe(row.avtal)
  expect(row.fullmakt).toMatchObject({ representative: { name: 'Prov El AB', organization_number: '5560000001' },
    site: { street: 'Gamla gatan 1', city: 'Provstad', facility_id: a.facility } })
  expect(await one('select fullmakt_snapshot from powers_of_attorney where customer_contract_id=$1', [a.contract])).toEqual(row.fullmakt)
  // Äldre signerade avtal behåller sitt bevis oförändrat.
  expect((await evidence(before.contract)).fullmakt).not.toHaveProperty('representative')
})

it('PROD-159: kvittot säger om avtalet kan signeras', async () => {
  const a = await agreement()
  expect(await receipt(a.token)).toMatchObject({ can_be_signed: true })
  await seed(`update contract_publication_versions set status='archived' where id=$1`, [publication])
  expect(await receipt(a.token)).toMatchObject({ can_be_signed: false })
  await expect(sign(a.token)).rejects.toThrow()
  await seed(`update contract_publication_versions set status='published' where id=$1`, [publication])
  await seed(`update companies set suspended_at=now() where id=$1`, [company])
  expect(await receipt(a.token)).toMatchObject({ can_be_signed: false })
  await seed(`update companies set suspended_at=null where id=$1`, [company])
})

it('den personliga länken visar bara kundens eget avtal och slutar gälla när den återkallas, även efter signering', async () => {
  const mine = await agreement(), neighbour = await agreement()
  await sign(mine.token)
  expect(await receipt(mine.token)).toMatchObject({ company_id: company, customer_id: mine.customer, contract_id: mine.contract, signed_at: expect.anything() })
  expect(JSON.stringify(await receipt(mine.token))).not.toContain(neighbour.contract)
  await expect(receipt(hex())).rejects.toThrow('signature_link_not_found')
  await seed('update customer_contract_signature_requests set customer_contract_id=$2 where id=$1', [mine.request, neighbour.contract])
  await expect(receipt(mine.token)).rejects.toThrow('signature_exact_locked_chain_invalid')
  await seed('update customer_contract_signature_requests set customer_contract_id=$2,revoked_at=now() where id=$1', [mine.request, mine.contract])
  await expect(receipt(mine.token)).rejects.toThrow('signature_link_revoked')
})

it('PROD-183: jobbet släpps först när fullmakt och avtal är arkiverade', async () => {
  const a = await agreement()
  await sign(a.token)
  const poa = await one<string>('select id from powers_of_attorney where customer_contract_id=$1', [a.contract]), sha = hex()
  await seed(`insert into customer_operation_jobs(company_id,customer_id,customer_site_id,job_type,status,review_reason_code,idempotency_key,payload) values($1,$2,$3,'start_supplier_switch','blocked','poa_archive_pending',$4,$5)`,
    [company, a.customer, a.site, `contract-signed:${a.contract}`, { contract_id: a.contract, online_poa_id: poa, signature_request_id: a.request }])
  const job = () => one('select status from customer_operation_jobs where customer_id=$1', [a.customer])
  await seed(`insert into customer_contract_documents(company_id,customer_contract_id,document_type,storage_path,document_sha256,archived_at,verified_at) values($1,$2,'signed_contract_pdf','prov.pdf',$3,now(),now())`, [company, a.contract, sha])
  await ask('update customer_contracts set document_sha256=$2 where id=$1', [a.contract, hex()])
  expect(await job()).toBe('blocked')
  await ask('update customer_contracts set document_sha256=$2 where id=$1', [a.contract, sha])
  expect(await job()).toBe('blocked')
  await seed(`update powers_of_attorney set document_id=gen_random_uuid(),metadata=metadata||'{"online_signature_archive_pending":false}' where id=$1`, [poa])
  await ask('update customer_contracts set document_sha256=null where id=$1', [a.contract])
  await ask('update customer_contracts set document_sha256=$2 where id=$1', [a.contract, sha])
  expect(await job()).toBe('queued')
  expect(await one(`select pg_get_functiondef('gridex_complete_online_signature_poa_archive_v1(uuid,uuid,uuid,uuid,uuid,text,text,text,bigint)'::regprocedure)`)).toContain('signed_contract_pdf')
})

it('AVT-032 och AVT-033: samtycket hör till sin begäran och stängs när länken återkallas', async () => {
  const a = await agreement(), basis = { riskInformationVersion: 'v1', channel: 'online_signing', signatureRequestId: a.request, pricingSnapshotSha256: 'p1' }
  await consent(a, basis)
  await consent(a, { ...basis, pricingSnapshotSha256: 'p2' })
  await consent(a, { ...basis, signatureRequestId: randomUUID() })
  await expect(consent(a, basis)).rejects.toThrow('customer_legal_records_identity_uidx')
  await expect(consent(a, { ...basis, personnummer: 'x' })).rejects.toThrow('customer_legal_details_not_minimal')
  await ask('update customer_contract_signature_requests set revoked_at=now() where id=$1', [a.request])
  expect(await one('select count(*)::int from customer_legal_records where contract_id=$1 and closed_at is null', [a.contract])).toBe(1)
})

it('AVT-054: ett nytt slutdatum ger en ny avisering, samma datum ger ingen', async () => {
  const a = await agreement('signed', '2027-04-11T10:00:00Z')
  const due = async () => (await one<Array<{ contract_id: string; ends_on: string }>>(`select gridex_list_due_contract_end_notices_v1('2027-01-20',50)`)).filter(row => row.contract_id === a.contract).map(row => row.ends_on)
  const record = (endsOn: string) => ask(`select gridex_record_customer_legal_event_v1($1,'contract_end_notice',$2,null)`,
    [company, { customerId: a.customer, contractId: a.contract, occurredOn: '2027-01-20', legalBasis: 'prov', details: { contractEndsOn: endsOn } }])
  expect(await due()).toEqual(['2027-04-11'])
  await record('2027-04-11')
  expect(await due()).toEqual([])
  await seed(`update customer_contracts set ends_at='2027-04-15T10:00:00Z' where id=$1`, [a.contract])
  expect(await due()).toEqual(['2027-04-15'])
  await record('2027-04-15')
  expect(await due()).toEqual([])
})
