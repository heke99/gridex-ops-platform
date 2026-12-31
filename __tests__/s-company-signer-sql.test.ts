// Ägarbeslut 2026-12-31: ett företag lämnar fullmakt via signeringslänken. Bolagets eget val styr om intyget räcker. Mot hela schemat.
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createDatabaseBefore } from './helpers/signingChainDatabase'

let db: Awaited<ReturnType<typeof createDatabaseBefore>>
const MIGRATION = '20270120679706_company_power_of_attorney_signer.sql'
const STATEMENT = 'Jag har rätt att skriva under för företaget'
const company = randomUUID(), publication = randomUUID(), version = randomUUID(), plan = randomUUID(), bundle = randomUUID(), assignment = randomUUID(), catalog = randomUUID(), actor = randomUUID()
const ask = async (sql: string, args: unknown[] = []) => (await db.query<Record<string, unknown>>(sql, args).catch((e) => { e.message += ' ## ' + e.where; throw e })).rows
const one = async <T>(sql: string, args: unknown[] = []) => Object.values((await ask(sql, args))[0] ?? {})[0] as T
async function seed(sql: string, args: unknown[] = []) {
  await db.exec('set session_replication_role=replica')
  try { await ask(sql, args) } finally { await db.exec('set session_replication_role=origin') }
}
const hex = () => (randomUUID() + randomUUID()).replaceAll('-', '')
const claims = (value: object) => db.exec(`select set_config('request.jwt.claims','${JSON.stringify(value)}',false),set_config('request.jwt.claim.role','${(value as { role: string }).role}',false),set_config('request.jwt.claim.sub','${(value as { sub?: string }).sub ?? ''}',false)`)

let orgSequence = 1000
async function agreement(type: 'private' | 'business' = 'business') {
  const customer = randomUUID(), site = randomUUID(), contract = randomUUID(), request = randomUUID(), price = randomUUID(), token = hex(), org = `556000${++orgSequence}`
  await seed(`insert into customers(id,company_id,customer_type,full_name,company_name,personal_number,org_number,email) values($1,$2,$3,'Prov Person',$4,$5,$6,'prov@example.invalid')`,
    [customer, company, type, type === 'business' ? 'Provkunden AB' : null, type === 'private' ? `prov-${customer}` : null, type === 'business' ? org : null])
  await seed(`insert into customer_sites(id,company_id,customer_id,site_name,status,street,postal_code,city) values($1,$2,$3,'Prov','draft','Gatan 1','11122','Provstad')`, [site, company, customer])
  await seed(`insert into contract_price_snapshots(id,company_id,contract_id,snapshot_json,snapshot_hash) values($1,$2,$3,'{}',repeat('a',64))`, [price, company, contract])
  await seed(`insert into customer_contracts(id,company_id,customer_id,customer_site_id,site_id,status,source_type,contract_name,contract_type,contract_price_snapshot_id,
      contract_publication_version_id,contract_product_version_id,price_plan_version_id,legal_bundle_version_id)
    values($1,$2,$3,$4,$4,'pending_signature','catalog','Prov','fixed',$5,$6,$7,$8,$9)`, [contract, company, customer, site, price, publication, version, plan, bundle])
  await seed(`insert into customer_contract_signature_requests(id,company_id,customer_id,customer_contract_id,token_hash,expires_at,channel,recipient_email)
    values($1,$2,$3,$4,$5,now()+interval '1 day','internal','prov@example.invalid')`, [request, company, customer, contract, token])
  await seed(`insert into customer_operation_jobs(company_id,customer_id,customer_site_id,job_type,status,idempotency_key,payload) values($1,$2,$3,'start_supplier_switch','queued',$4,$5)`,
    [company, customer, site, `contract-signed:${contract}`, { contract_id: contract }])
  return { customer, site, contract, request, token, org }
}
type Agreement = Awaited<ReturnType<typeof agreement>>
const sign = (a: Agreement) => ask(`select gridex_finalize_signature_before_new_business_v1($1,$2,'prov','192.0.2.8',true,array['supplier_switch'],'ops_online_poa_v1')`, [a.token, hex()])
const state = (a: Agreement, name = 'Prov Tecknare', role = 'Vd', statement = STATEMENT) => ask('select gridex_record_company_signer_v1($1,$2,$3,$4)', [a.token, name, role, statement])
const poaOf = async (a: Agreement) => (await ask('select id,status,signer_name,signer_identity_number,metadata,fullmakt_snapshot from powers_of_attorney where customer_contract_id=$1', [a.contract]))[0]
const job = async (a: Agreement) => (await ask('select status,review_reason_code,last_error,payload from customer_operation_jobs where customer_id=$1', [a.customer]))[0]
const scope = async (a: Agreement) => (await ask('select status,is_active from power_of_attorney_scopes where customer_contract_id=$1', [a.contract]))[0]
const task = async (a: Agreement) => (await ask(`select status,description from customer_operation_tasks where customer_id=$1 and task_type='poa_signer_authority'`, [a.customer]))[0]
const mode = (value: string) => seed('update companies set signer_authority_mode=$2 where id=$1', [company, value])

beforeAll(async () => {
  db = await createDatabaseBefore(MIGRATION)
  await claims({ role: 'service_role' })
  await seed(`insert into companies(id,name,legal_name,org_number,status,is_active,lifecycle_status) values($1,'Prov','Prov El AB','5560000001','active',true,'active')`, [company])
  await seed(`insert into tenant_contract_assignments(id,company_id,contract_product_version_id) values($1,$2,gen_random_uuid())`, [assignment, company])
  await seed(`insert into contract_publications(id,assignment_id,channel) values($1,$2,'internal')`, [catalog, assignment])
  await seed(`insert into contract_product_versions(id,contract_product_id,version_number,customer_type,contract_type,pricing_model,status,locked_at,content_sha256,energy_direction)
    values($1,gen_random_uuid(),1,'business','fixed','fixed','approved',now(),'a','consumption')`, [version])
  await seed(`insert into price_plan_versions(id,company_id,price_plan_id,version_number,status,locked_at,snapshot_json,content_sha256) values($1,$2,gen_random_uuid(),1,'published',now(),'{"a":1}','a')`, [plan, company])
  await seed(`insert into legal_bundle_versions(id,company_id,contract_product_version_id,legal_mode,status,locked_at,unresolved_variables,rendered_snapshot,version_number,content_sha256) values($1,$2,$3,'ops_standard','published',now(),'{}','{"schema":"gridex_legal_bundle_v5"}',1,'a')`, [bundle, company, version])
  await seed(`insert into legal_bundle_version_documents(legal_bundle_version_id,module_key,title,rendered_body,content_sha256,template_version,unresolved_variables)
    values($1,'power_of_attorney','Fullmakt','Provtext',encode(sha256(convert_to('Fullmakt'||chr(10)||'Provtext','UTF8')),'hex'),'1','{}')`, [bundle])
  await seed(`insert into contract_publication_versions(customer_type,channel,energy_direction,id,contract_publication_id,contract_product_version_id,price_plan_version_id,legal_bundle_version_id,offer_reference,status,locked_at,publication_snapshot,content_sha256,version_number)
    values('business','internal','consumption',$1,$2,$3,$4,$5,'prov','published',now(),'{}','a',1)`, [publication, catalog, version, plan, bundle])
  await db.exec(`do $$ declare t record; begin for t in select tgname from pg_trigger where tgrelid='public.customer_contracts'::regclass and not tgisinternal
    and tgname<>'customer_contracts_lock_tenant_snapshot' loop execute format('alter table public.customer_contracts disable trigger %I',t.tgname); end loop; end $$`)
}, 180000)
afterAll(async () => { await db?.close() })

it('före ändringen kan ett företag inte lämna fullmakt via länken', async () => {
  await expect(sign(await agreement())).rejects.toThrow('poa_authorized_business_signer_required')
  await db.exec(readFileSync(`supabase/migrations/${MIGRATION}`, 'utf8'))
})

it('intyget räcker som förval och fryses i det signerade paketet', async () => {
  const a = await agreement()
  await state(a)
  await sign(a)
  const poa = await poaOf(a)
  expect(poa).toMatchObject({ status: 'signed', signer_name: 'Provkunden AB', signer_identity_number: a.org })
  expect(poa.fullmakt_snapshot).toMatchObject({ customer: { name: 'Provkunden AB', identity: a.org },
    company_signer: { name: 'Prov Tecknare', role: 'Vd', statement: STATEMENT, authority_mode: 'accept_statement' } })
  expect(await one(`select signature_snapshot->'power_of_attorney_snapshot' from customer_contracts where id=$1`, [a.contract])).toEqual(poa.fullmakt_snapshot)
  expect(await scope(a)).toEqual({ status: 'active', is_active: true })
  expect(await job(a)).toMatchObject({ status: 'blocked', review_reason_code: 'poa_archive_pending' })
  expect(await task(a)).toBeUndefined()
})

it('utan intyg, namn eller roll nekas signeringen fortfarande', async () => {
  const a = await agreement()
  await expect(sign(a)).rejects.toThrow('poa_authorized_business_signer_required')
  await expect(state(a, 'Prov Tecknare', '')).rejects.toThrow('poa_authorized_business_signer_required')
  await expect(state(a, '', 'Vd')).rejects.toThrow('poa_authorized_business_signer_required')
  await expect(state(a, 'Prov Tecknare', 'Vd', 'Något annat')).rejects.toThrow('poa_authorized_business_signer_required')
  await expect(sign(a)).rejects.toThrow('poa_authorized_business_signer_required')
  expect(await one('select status from customer_contracts where id=$1', [a.contract])).toBe('pending_signature')
})

it('ett signerat eller återkallat avtal får inget nytt intyg', async () => {
  const signed = await agreement()
  await state(signed); await sign(signed); await state(signed, 'Någon Annan')
  expect(await one(`select metadata#>>'{company_signer,name}' from customer_contract_signature_requests where id=$1`, [signed.request])).toBe('Prov Tecknare')
  const revoked = await agreement()
  await seed('update customer_contract_signature_requests set revoked_at=now() where id=$1', [revoked.request])
  await expect(state(revoked)).rejects.toThrow('signature_link_revoked')
  await expect(ask('select gridex_record_company_signer_v1($1,$2,$3,$4)', [hex(), 'Prov Tecknare', 'Vd', STATEMENT])).rejects.toThrow('signature_link_not_found')
})

it('privatpersoner signerar som förut och kan inte lämna ett företagsintyg', async () => {
  await mode('company_checks_first')
  const a = await agreement('private')
  await expect(state(a)).rejects.toThrow('company_signer_private_customer')
  await sign(a)
  const poa = await poaOf(a)
  expect(poa).toMatchObject({ status: 'signed', signer_name: 'Prov Person' })
  expect(poa.fullmakt_snapshot).not.toHaveProperty('company_signer')
})

it('när bolaget kontrollerar själva väntar fullmakt och byte på personalens besked', async () => {
  const a = await agreement(), refused = await agreement()
  for (const x of [a, refused]) { await state(x); await sign(x) }
  const poa = await poaOf(a)
  expect(poa.status).toBe('pending_verification')
  expect(poa.metadata).toMatchObject({ poa_verification: { status: 'pending_verification', reasons: ['signer_authority_unverified'] } })
  expect(await scope(a)).toMatchObject({ is_active: false })
  expect(await job(a)).toMatchObject({ status: 'blocked', last_error: expect.stringContaining('Kontrollera att undertecknaren') })
  expect(await task(a)).toMatchObject({ status: 'open', description: expect.stringContaining('Prov Tecknare (Vd)') })
  // Ingen kan göra den gällande utan kontrollen.
  await expect(ask(`update powers_of_attorney set status='signed' where id=$1`, [poa.id])).rejects.toThrow()

  await seed(`create or replace function public.gridex_can_write_company(uuid) returns boolean language sql stable as 'select $1=''${company}''::uuid'`).catch(async () => {
    const args = await one<string>(`select pg_get_function_arguments(p.oid) from pg_proc p where p.proname='gridex_can_write_company' limit 1`)
    await seed(`create or replace function public.gridex_can_write_company(${args}) returns boolean language sql stable as 'select $1=''${company}''::uuid'`)
  })
  await seed(`insert into auth.users(id) values($1) on conflict do nothing`, [actor])
  await claims({ role: 'authenticated', sub: actor })
  await ask('select gridex_verify_power_of_attorney_v1($1,null)', [poa.id])
  await claims({ role: 'service_role' })
  expect((await poaOf(a)).status).toBe('signed')
  expect(await scope(a)).toEqual({ status: 'active', is_active: true })
  expect(await job(a)).toMatchObject({ status: 'blocked', review_reason_code: 'poa_archive_pending', last_error: expect.stringContaining('Behörigheten är kontrollerad') })
  expect(await task(a)).toMatchObject({ status: 'done' })

  // Den andra kundens ärende rörs inte av beskedet, och ett nej stoppar bytet.
  expect(await task(refused)).toMatchObject({ status: 'open' })
  const refuse = (id: unknown, inCompany = company) => ask('select gridex_refuse_company_signer_v1($1,$2,$3)', [inCompany, actor, id]), waiting = (await poaOf(refused)).id
  await expect(refuse(waiting)).rejects.toThrow('company_signer_forbidden')
  await seed(`create or replace function public.gridex_actor_has_company_permission(${await one<string>(`select pg_get_function_arguments(p.oid) from pg_proc p where p.proname='gridex_actor_has_company_permission' limit 1`)})
    returns boolean language sql stable as 'select $1=''${actor}''::uuid and $3=''customers.write'''`)
  await expect(refuse(waiting, randomUUID())).rejects.toThrow('company_signer_not_waiting')
  await expect(refuse(poa.id)).rejects.toThrow('company_signer_not_waiting')
  await refuse(waiting)
  expect((await poaOf(refused)).status).toBe('revoked')
  expect(await job(refused)).toMatchObject({ status: 'needs_review', review_reason_code: 'poa_not_granted' })
  expect(await scope(refused)).toMatchObject({ is_active: false })
  expect(await task(refused)).toMatchObject({ status: 'done' })
  await mode('accept_statement')
})

it('bara behörig personal i bolaget ändrar valet, och ändringen loggas', async () => {
  const set = (value: string, who = actor) => one<boolean>('select gridex_set_signer_authority_mode_v1($1,$2,$3)', [company, who, value])
  await expect(set('company_checks_first')).rejects.toThrow('signer_authority_forbidden')
  await seed(`create or replace function public.gridex_actor_has_company_permission(${await one<string>(`select pg_get_function_arguments(p.oid) from pg_proc p where p.proname='gridex_actor_has_company_permission' limit 1`)})
    returns boolean language sql stable as 'select $1=''${actor}''::uuid and $2=''${company}''::uuid and $3=''contracts.write'''`)
  await mode('accept_statement')
  await expect(set('fel')).rejects.toThrow('signer_authority_mode_invalid')
  await expect(set('company_checks_first', randomUUID())).rejects.toThrow('signer_authority_forbidden')
  expect(await set('company_checks_first')).toBe(true)
  expect(await set('company_checks_first')).toBe(false)
  expect(await one('select signer_authority_mode from companies where id=$1', [company])).toBe('company_checks_first')
  expect(await one<number>(`select count(*)::int from audit_logs where action='signer_authority_mode_changed' and company_id=$1`, [company])).toBe(1)
  await claims({ role: 'authenticated', sub: actor })
  await expect(set('accept_statement')).rejects.toThrow('signer_authority_service_role_required')
  await claims({ role: 'service_role' })
})
