// Review 2026-12-16 round 2, step 8 of the serial plan: the public intake form
// has no login, so it sends matching_policy create_only and never links to an
// existing customer. This runs the actual onboarding core SQL in PGlite and
// proves the database side of that contract: an identity match becomes a
// review case and nothing is written to the matched customer.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

type Row = Record<string, unknown>

const migrationDirectory = path.join(process.cwd(), 'supabase', 'migrations')

function fixtureSql(schema: string): string {
  const statements: string[] = [`CREATE SCHEMA IF NOT EXISTS extensions;
CREATE FUNCTION extensions.gen_random_bytes(n int) RETURNS bytea LANGUAGE sql VOLATILE AS
 $$ SELECT substring(decode(md5(random()::text) || md5(random()::text), 'hex') from 1 for n) $$;`]
  for (const name of ['gridex_new_external_tenant_reference', 'gridex_new_public_resource_reference', 'gridex_normalize_org_number', 'gridex_normalize_personal_number', 'gridex_normalize_email', 'gridex_normalize_phone', 'gridex_normalize_facility_id', 'gridex_normalize_metering_point_id', 'gridex_update_jsonb_row', 'gridex_insert_jsonb_row', 'gridex_normalize_audit_context_v1']) {
    const found = schema.match(new RegExp(String.raw`CREATE FUNCTION public\.${name}\(.*?\n(\$[^\n]*?\$);`, 's'))
    assert.ok(found, `Missing real SQL helper ${name}`)
    statements.push(found[0])
  }
  for (const name of ['companies', 'customer_onboarding_operations', 'customer_match_review_cases', 'customers', 'customer_sites', 'metering_points', 'customer_onboarding_applications', 'domain_events', 'event_outbox', 'audit_logs']) {
    const found = schema.match(new RegExp(String.raw`CREATE TABLE public\.${name} \(.*?\n\);`, 's'))
    assert.ok(found, `Missing real table DDL ${name}`)
    statements.push(found[0])
  }
  const outboxIndex = schema.match(/CREATE UNIQUE INDEX event_outbox_unique_named_destination_idx .*?;/)
  const auditTrigger = schema.match(/CREATE TRIGGER audit_logs_normalize_context_v1 .*?;/)
  assert.ok(outboxIndex); assert.ok(auditTrigger)
  return statements.join('\n\n') + '\n' + outboxIndex[0] + '\n' + auditTrigger[0] + '\nALTER TABLE public.customer_match_review_cases ADD UNIQUE (onboarding_operation_id);'
}

// The CAS migration only replaces a qualified predecessor body, so install the
// captured core first (the same qualification as ediel-inbound-existing-graph-cas-sql).
function qualifiedLegacyCoreDefinition(schema: string): string {
  const captured = schema.match(/CREATE FUNCTION public\.gridex_onboard_customer_graph_core\(p_command jsonb\)[\s\S]*?\n\$\$;/)
  assert.ok(captured, 'Missing captured onboarding core')
  const capturedBody = /AS \$\$([\s\S]*)\$\$;/.exec(captured[0])?.[1]
  assert.ok(capturedBody)
  const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
  const legacyHash = '1610d0a87a9eeae06e593b9465cc675a63abb403092241ce76dc5c2dc2db637f'
  const original = fs.readFileSync(path.join(migrationDirectory, '20260720110000_canonical_customer_onboarding_transaction.sql'), 'utf8')
  const originalBody = /create or replace function public\.gridex_onboard_customer_graph\([\s\S]*?\bas \$\$([\s\S]*?)\$\$;/i.exec(original)?.[1]
  assert.ok(originalBody)
  const repair = fs.readFileSync(path.join(migrationDirectory, '20260727010000_contract_flow_integrity_completion.sql'), 'utf8')
  const literal = (name: string) => {
    const found = repair.match(new RegExp(String.raw`${name} text:=\$needle\$([\s\S]*?)\$needle\$;`))
    assert.ok(found, `Missing canonical onboarding repair ${name}`)
    return found[1]
  }
  let legacy = originalBody
  for (const [before, after] of [[literal('v_delivery_candidates'), ''], [literal('v_selected_guard'), literal('v_selected_guard_replacement')]]) {
    assert.equal(legacy.split(before).length, 2, 'Historical repair must match exactly once')
    legacy = legacy.replace(before, () => after)
  }
  assert.equal(sha256(legacy), legacyHash, 'Legacy core fixture hash changed')
  return captured[0].replace(capturedBody, () => legacy).replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION')
}

const company = '00000000-0000-4000-8000-0000000003a0'
const otherCompany = '00000000-0000-4000-8000-0000000003b0'
const existingCustomer = '00000000-0000-4000-8000-0000000003c1'
const foreignCustomer = '00000000-0000-4000-8000-0000000003c2'

let db: PGlite
let sequence = 0

// The same shape lib/external-contracts/intake.ts sends for a public form.
function intakeCommand(customer: Row, facilityId = '735999000000000006'): Row {
  sequence += 1
  return {
    company_id: company,
    channel: 'external_contract',
    idempotency_key: `public-intake-create-only-${sequence}`,
    matching_policy: 'create_only',
    existing_customer_id: null,
    customer: { customer_type: 'private', status: 'draft', full_name: 'Formulär Person', email: 'formular@example.invalid', source: 'external_contract_intake', ...customer },
    site: { facility_id: facilityId, status: 'draft', street: 'Formulärgatan 1' },
    metering_point: { meter_point_id: facilityId, metering_point_id: facilityId, status: 'draft' },
    application: { source_record_type: 'external_contract_intake', source_record_id: `intake-${sequence}` },
  }
}

const execute = async (command: Row) =>
  (await db.query<{ result: Row }>('SELECT public.gridex_onboard_customer_graph_core($1::jsonb) result', [JSON.stringify(command)])).rows[0].result

const counts = async () => (await db.query<Row>(`SELECT
  (SELECT count(*) FROM public.customers)::int customers,
  (SELECT count(*) FROM public.customer_sites)::int sites,
  (SELECT count(*) FROM public.metering_points)::int points,
  (SELECT count(*) FROM public.customer_onboarding_applications)::int applications,
  (SELECT count(*) FROM public.customer_match_review_cases)::int review_cases`)).rows[0]

const customerRow = async (id: string) =>
  (await db.query<{ row: Row }>('SELECT to_jsonb(c) row FROM public.customers c WHERE id = $1', [id])).rows[0].row

beforeAll(async () => {
  const schema = fs.readFileSync(path.join(process.cwd(), 'supabase', 'schema.sql'), 'utf8')
  db = new PGlite()
  await db.exec('CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;')
  await db.exec(fixtureSql(schema))
  await db.exec(qualifiedLegacyCoreDefinition(schema))
  await db.exec(fs.readFileSync(path.join(migrationDirectory, '20261023232109_ediel_inbound_existing_graph_cas.sql'), 'utf8'))
  // Test-only stand-in for customers_assign_customer_number, whose company
  // number series is not under test here. The core requires a number on create.
  await db.exec(`CREATE SEQUENCE test_customer_number_seq;
CREATE FUNCTION test_assign_customer_number() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF nullif(btrim(NEW.customer_number), '') IS NULL THEN NEW.customer_number := 'T-' || nextval('test_customer_number_seq'); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER test_customers_assign_customer_number BEFORE INSERT ON public.customers FOR EACH ROW EXECUTE FUNCTION test_assign_customer_number();`)
  await db.query("INSERT INTO public.companies(id,name) VALUES ($1,'Synthetic tenant'),($2,'Other tenant')", [company, otherCompany])
  await db.query("INSERT INTO public.customers(id,company_id,status,customer_type,full_name,email,personal_number,customer_number) VALUES ($1,$2,'active','private','Befintlig Kund','befintlig@example.invalid','199001011234','C-001')", [existingCustomer, company])
  await db.query("INSERT INTO public.customers(id,company_id,status,customer_type,full_name,personal_number,customer_number) VALUES ($1,$2,'active','private','Annat Bolags Kund','198502029876','C-900')", [foreignCustomer, otherCompany])
}, 30000)

afterAll(async () => { await db?.close() })

describe('public intake create_only against the actual onboarding core', () => {
  it('turns a personnummer match into an open review case and writes nothing to the matched customer', async () => {
    const before = await customerRow(existingCustomer)
    const countsBefore = await counts()
    const command = intakeCommand({ personal_number: '19900101-1234', full_name: 'Någon Annan', email: 'angripare@example.invalid' })

    const result = await execute(command)

    expect(result).toMatchObject({ ok: false, code: 'ambiguous_customer_match', candidate_customer_ids: [existingCustomer] })
    expect(await customerRow(existingCustomer)).toEqual(before)
    expect(await counts()).toEqual({ ...countsBefore, review_cases: Number(countsBefore.review_cases) + 1 })
    const review = (await db.query<Row>('SELECT company_id, status, candidate_customer_ids, match_evidence FROM public.customer_match_review_cases WHERE onboarding_operation_id = $1', [result.operation_id])).rows
    expect(review).toEqual([expect.objectContaining({ company_id: company, status: 'open', candidate_customer_ids: [existingCustomer] })])
    const operation = (await db.query<Row>('SELECT status, error_code FROM public.customer_onboarding_operations WHERE id = $1', [result.operation_id])).rows[0]
    expect(operation).toEqual({ status: 'ambiguous_customer_match', error_code: 'ambiguous_customer_match' })

    // A retried submission returns the same receipt and adds nothing.
    const countsAfter = await counts()
    expect(await execute(command)).toEqual(result)
    expect(await counts()).toEqual(countsAfter)
  })

  it('treats an organisationsnummer match the same way', async () => {
    await db.query("UPDATE public.customers SET org_number = '556000-0002', customer_type = 'business' WHERE id = $1", [existingCustomer])
    try {
      const before = await customerRow(existingCustomer)
      const result = await execute(intakeCommand({ customer_type: 'business', org_number: '5560000002', company_name: 'Formulär AB' }))
      expect(result).toMatchObject({ ok: false, code: 'ambiguous_customer_match', candidate_customer_ids: [existingCustomer] })
      expect(await customerRow(existingCustomer)).toEqual(before)
    } finally {
      await db.query("UPDATE public.customers SET org_number = NULL, customer_type = 'private' WHERE id = $1", [existingCustomer])
    }
  })

  it('ignores a customer with the same identity in another company and creates a new customer in its own', async () => {
    const foreignBefore = await customerRow(foreignCustomer)
    const result = await execute(intakeCommand({ personal_number: '198502029876', full_name: 'Ny Kund' }, '735999888000000017'))

    expect(result.ok).toBe(true)
    const created = (await db.query<Row>("SELECT id, company_id FROM public.customers WHERE company_id = $1 AND normalized_personal_number = public.gridex_normalize_personal_number('198502029876')", [company])).rows
    expect(created).toHaveLength(1)
    expect(created[0].id).not.toBe(foreignCustomer)
    expect(await customerRow(foreignCustomer)).toEqual(foreignBefore)
  })

  it('creates a new customer when nothing matches', async () => {
    const countsBefore = await counts()
    const result = await execute(intakeCommand({ personal_number: '197003033333', full_name: 'Helt Ny' }, '735999888000000208'))
    expect(result.ok).toBe(true)
    expect(await counts()).toMatchObject({ customers: Number(countsBefore.customers) + 1, review_cases: countsBefore.review_cases })
  })
})
