import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { findActiveSwitchLifecycleBlock } from '@/lib/operations/switchLifecycleBlocks'
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { beforeAll, afterAll, expect, it } from 'vitest'
import { PREVIOUS_CAPTURE, schemaBefore } from './helpers/forwardMigration'

const db = new PGlite()
const a = randomUUID(),
  b = randomUUID(),
  owner = randomUUID(),
  actor = randomUUID(),
  meter = randomUUID(),
  site = randomUUID()
const current = randomUUID(),
  old = randomUUID(),
  closed = randomUUID()
const query = async (sql: string, params: unknown[] = []) =>
  (await db.query<Record<string, unknown>>(sql, params)).rows

const submit = (contract: string, company = a, customer = owner, done = false) =>
  query(
    `
  INSERT INTO customer_legal_records(company_id,customer_id,contract_id,created_by,kind,legal_basis,occurred_on,created_at,closed_at,details)
  VALUES ($1,$2,$3,$4,'withdrawal_request','Test','2026-12-01','2026-12-01 09:11:12+00',
    CASE WHEN $5 THEN now() END,'{"receiptReference":"ANGER-AABB0011","channel":"portal"}')`,
    [company, customer, contract, actor, done],
  )

beforeAll(async () => {
  const schema = schemaBefore('20270120679283_portal_withdrawal_hold.sql', PREVIOUS_CAPTURE.ref)
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$SELECT 'service_role'::text$$;
    CREATE SCHEMA gridex_correction_process;
    CREATE FUNCTION gridex_correction_process.customer_retention_tombstoned_v1(uuid,uuid) RETURNS boolean LANGUAGE sql AS $$SELECT false$$;
    CREATE TABLE customers(id uuid,company_id uuid,email text,merged_into_customer_id uuid,merge_status text,merged_at timestamptz);
    CREATE TABLE customer_merge_events(company_id uuid,primary_customer_id uuid,merged_customer_id uuid);
    CREATE TABLE supplier_switch_requests(company_id uuid, customer_id uuid,customer_contract_id uuid,contract_id uuid,status text,metadata jsonb);
    CREATE TABLE customer_contracts(id uuid,company_id uuid,customer_id uuid,site_id uuid,customer_site_id uuid,
      metering_point_id uuid,actual_start_at timestamptz,actual_start_date date,withdrawal_deadline_at timestamptz);
    CREATE TABLE customer_sites(id uuid,company_id uuid,customer_id uuid);
    CREATE TABLE metering_points(id uuid, company_id uuid,customer_id uuid,site_id uuid,customer_site_id uuid);
    CREATE TABLE communication_logs(id uuid DEFAULT gen_random_uuid(),company_id uuid,customer_id uuid,contract_id uuid,
      channel text,template_key text,recipient_email text,sender_email text,reply_to_email text,subject text,
      status text,created_by uuid,metadata jsonb,sender_mode text,idempotency_key text);
    CREATE TABLE tenant_email_outbox(id uuid,company_id uuid,customer_id uuid,customer_case_id uuid,communication_log_id uuid,
      email_type text,to_email text,from_email text,reply_to_email text,subject text,html_body text,text_body text,status text,
      attempts int,max_attempts int,next_attempt_at timestamptz,branding_snapshot jsonb,redirect_url text,provider_idempotency_key text,created_by uuid);`)
  for (const name of [
    'customer_legal_records',
    'customer_cases',
    'customer_operation_tasks',
    'customer_case_events',
    'customer_lifecycle_decisions',
  ]) {
    const ddl = schema.match(new RegExp(String.raw`CREATE TABLE public\.${name} \(.*?\n\);`, 's'))
    if (!ddl) throw Error(name)
    await db.exec(ddl[0])
  }
  await db.exec('GRANT SELECT ON customer_operation_tasks,customer_lifecycle_decisions,customer_legal_records TO service_role')
  for (const fn of ['gridex_guard_merged_portal_customer_write', 'gridex_merged_read_ids_v1']) {
    const start = schema.indexOf('CREATE FUNCTION public.' + fn + '(')
    await db.exec(schema.slice(start, schema.indexOf('$$;', start) + 3))
  }
  await db.exec(
    'CREATE TRIGGER merge_guard BEFORE INSERT ON customer_cases FOR EACH ROW EXECUTE FUNCTION public.gridex_guard_merged_portal_customer_write()',
  )
  await db.exec('ALTER TABLE customer_cases ADD UNIQUE(id,company_id,customer_id)')
  await db.exec(
    readFileSync('supabase/migrations/20261123211900_prepare_contract_withdrawal_confirmation.sql', 'utf8'),
  )
  await query("INSERT INTO customers VALUES ($1,$2,'test@example.invalid')", [owner, a])
  await query('INSERT INTO customer_sites VALUES($1,$2,$3)', [site, a, owner])
  await query('INSERT INTO metering_points VALUES($1,$2,$3,$4,$4)', [meter, a, owner, site])
  for (const id of [old, current, closed])
    await query('INSERT INTO customer_contracts VALUES ($1,$2,$3,$4,$4,$5)', [id, a, owner, site, meter])
  await submit(old)
  await submit(closed, a, owner, true)
  const migration = readFileSync('supabase/migrations/20270120679283_portal_withdrawal_hold.sql', 'utf8')
  const stopped = async (reason: string) => {
    await expect(db.exec(migration)).rejects.toThrow(reason)
    await db.exec('ROLLBACK')
    expect(await query('SELECT 1 FROM customer_cases')).toEqual([])
    expect(await query('SELECT 1 FROM gridex_case_confirmation.withdrawal_intents')).toEqual([])
    expect(await query('SELECT 1 FROM tenant_email_outbox')).toEqual([])
  }
  await stopped('portal_withdrawal_backfill_review_required')
  await db.exec(`CREATE TEMP VIEW gridex_79168_reviewed AS
    SELECT id,xmin AS revision,ctid AS location FROM customer_legal_records WHERE closed_at IS NULL`)
  await stopped('portal_withdrawal_snapshot_unverified')
  await db.exec(`DROP VIEW pg_temp.gridex_79168_reviewed;
    CREATE TEMP TABLE gridex_79168_reviewed AS
    SELECT id,xmin AS revision,ctid AS location FROM customer_legal_records
    WHERE kind='withdrawal_request' AND closed_at IS NULL AND details->>'channel'='portal'`)
  await query('UPDATE customer_legal_records SET details=details WHERE contract_id=$1', [old])
  await stopped('portal_withdrawal_backfill_changed')
  await db.exec(`TRUNCATE pg_temp.gridex_79168_reviewed;
    INSERT INTO pg_temp.gridex_79168_reviewed SELECT id,xmin,ctid FROM customer_legal_records
    WHERE kind='withdrawal_request' AND closed_at IS NULL AND details->>'channel'='portal'`)
  await db.exec(migration)
  expect(await query('SELECT 1 FROM tenant_email_outbox')).toEqual([])
}, 30000)
afterAll(async () => {
  await db.close()
})

const cases = (contract: string) =>
  query(
    `SELECT c.id,c.customer_contract_id,t.metering_point_id,t.task_type,t.status,i.state
  FROM customer_cases c JOIN customer_operation_tasks t ON t.company_id=c.company_id AND t.customer_id=c.customer_id
    AND t.metadata->>'customerCaseId'=c.id::text
  JOIN gridex_case_confirmation.withdrawal_intents i ON i.case_id=c.id AND i.company_id=c.company_id
  WHERE c.customer_contract_id=$1 AND c.company_id=$2 AND c.customer_id=$3`,
    [contract, a, owner],
  )

it('links old open portal records and leaves closed records alone', async () => {
  expect(await cases(old)).toEqual([
    expect.objectContaining({
      task_type: 'portal_contract_withdrawal_review',
      status: 'open',
      metering_point_id: meter,
      state: 'pending',
    }),
  ])
  expect(await cases(closed)).toEqual([])
})
it('saves the switch hold and timestamped receipt together, keeping the recipient check', async () => {
  await submit(current)
  const rows = await cases(current)
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ metering_point_id: meter, status: 'open', state: 'pending' })
  const queue = (toEmail: string) =>
    query('SELECT gridex_publish_withdrawal_confirmation_v1($1,$2,$3::jsonb) AS result', [
      a,
      rows[0].id,
      JSON.stringify({
        toEmail,
        from: 'info@example.invalid',
        senderEmail: 'info@example.invalid',
        subject: 'Kvitto',
        html: '<p>Hej</p>',
        text: 'Hej',
        branding: {},
      }),
    ])
  await expect(queue('other@example.invalid')).rejects.toThrow('withdrawal_confirmation_recipient_changed')
  await queue('test@example.invalid')
  await queue('test@example.invalid')
  const mail = await query('SELECT html_body,text_body FROM tenant_email_outbox WHERE customer_case_id=$1', [
    rows[0].id,
  ])
  expect(mail).toHaveLength(1)
  for (const body of [mail[0].text_body, mail[0].html_body]) {
    expect(body).toContain('2026-12-01 10:11:12')
    expect(body).toContain('ANGER-AABB0011')
  }
})
it('does not attach the request to another customer or company', async () => {
  await query('INSERT INTO customers VALUES ($1,$2,NULL)', [owner, b])
  await expect(submit(current, b)).rejects.toThrow('portal_withdrawal_contract_not_found')
  await query('INSERT INTO customers VALUES ($1,$2,NULL)', [old, a])
  await expect(submit(closed, a, old)).rejects.toThrow('portal_withdrawal_contract_not_found')
  expect(await query('SELECT id FROM customer_cases WHERE company_id=$1', [b])).toEqual([])
})
it('stops preparation of an open withdrawal, permits another contract and rejects a duplicate', async () => {
  const prepare = (contract: string) =>
    query("INSERT INTO supplier_switch_requests VALUES ($1,$2,$3,$3,'prepared','{}')", [a, owner, contract])
  await prepare(closed)
  await expect(prepare(old)).rejects.toThrow('portal_withdrawal_switch_on_hold')
  await expect(submit(old)).rejects.toThrow('customer_legal_records_open_withdrawal_uidx')
  expect(await cases(old)).toHaveLength(1)
})
it('uses the verified primary card for an old merged contract with no meter or site', async () => {
  const former = randomUUID(),
    contract = randomUUID()
  await query("INSERT INTO customers VALUES($1,$2,NULL,$3,'merged',now())", [former, a, owner])
  await query('INSERT INTO customer_contracts VALUES($1,$2,$3)', [contract, a, former])
  await expect(submit(contract, a, former)).rejects.toThrow('portal_withdrawal_customer_unverified')
  await query('INSERT INTO customer_merge_events VALUES($1,$2,$3)', [a, owner, former])
  await submit(contract, a, former)
  const client = pgliteServiceClient(() => db) as unknown as Parameters<typeof findActiveSwitchLifecycleBlock>[0]
  expect(await findActiveSwitchLifecycleBlock(client, { companyId: a, customerId: owner, contractId: contract }))
    .toMatchObject({ decisionType: 'withdrawal', contractId: contract, customerId: owner, siteId: null, meteringPointId: null })
  expect(await findActiveSwitchLifecycleBlock(client, { companyId: a, customerId: former, contractId: contract })).toBeNull()
  expect(await cases(contract)).toEqual([
    expect.objectContaining({ task_type: 'portal_contract_withdrawal_review', state: 'pending' }),
  ])
})

it('holds only the requested contract in the real switch preflight even at a shared metering point', async () => {
  const client = pgliteServiceClient(() => db) as unknown as Parameters<typeof findActiveSwitchLifecycleBlock>[0]
  const read = (contractId: string, companyId = a) =>
    findActiveSwitchLifecycleBlock(client, {
      companyId,
      customerId: owner,
      siteId: site,
      meteringPointId: meter,
      contractId,
    })
  expect(await read(closed)).toBeNull()
  expect(await read(old)).toMatchObject({ decisionType: 'withdrawal', contractId: old })
  expect(await read(old, b)).toBeNull()
})

it('selects by contract before the row limit and never turns a portal task into a customer-wide hold', async () => {
  const agreement = randomUUID()
  await query('INSERT INTO customer_contracts VALUES($1,$2,$3)', [agreement, a, owner])
  await submit(agreement)
  await query(`INSERT INTO customer_operation_tasks(company_id,customer_id,task_type,status,priority,title,metadata,created_at)
    SELECT $1,$2,'portal_contract_withdrawal_review','open','high','Prov',
      jsonb_build_object('contractId',gen_random_uuid(),'legalRecordId',gen_random_uuid()),now()+interval '1 day'
    FROM generate_series(1,24)`, [a,owner])
  const client = pgliteServiceClient(() => db) as unknown as Parameters<typeof findActiveSwitchLifecycleBlock>[0]
  const read = (contractId?: string, companyId: string | null = a, customerId = owner) =>
    findActiveSwitchLifecycleBlock(client, { companyId, customerId, contractId })
  expect(await read(agreement.toUpperCase())).toMatchObject({
    source: 'customer_operation_task', decisionType: 'withdrawal', contractId: agreement, customerId: owner,
  })
  expect(await read()).toBeNull()
  expect(await read(closed)).toBeNull()
  expect(await read(agreement, b)).toBeNull()
  expect(await read(agreement, null)).toBeNull()
  expect(await read(agreement, a, randomUUID())).toBeNull()
  await query(`UPDATE customer_operation_tasks SET status='done',resolved_at=now()
    WHERE company_id=$1 AND customer_id=$2 AND metadata->>'contractId'=$3`, [a,owner,agreement])
  expect(await read(agreement)).toMatchObject({ contractId: agreement, decisionType: 'withdrawal' })
  await expect(query("INSERT INTO supplier_switch_requests VALUES ($1,$2,$3,$3,'prepared','{}')", [a,owner,agreement]))
    .rejects.toThrow('portal_withdrawal_switch_on_hold')
  await query('UPDATE customer_legal_records SET closed_at=now() WHERE company_id=$1 AND contract_id=$2', [a,agreement])
  expect(await read(agreement)).toBeNull()
  expect(await read(old)).toMatchObject({ contractId: old, decisionType: 'withdrawal' })
})
