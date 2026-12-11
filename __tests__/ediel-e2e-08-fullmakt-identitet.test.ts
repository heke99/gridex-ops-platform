// ediel-defect: D-ID-DUBBLETT, D-FULLMAKT-UNDERTECKNARE (steg 9, E2E-fall 8)
// E2E-fall 8 i rättningsplanen: fullmakt där undertecknaren inte är kunden spärrar
// Z03, och personnummer med 10 siffror, med bindestreck och med 12 siffror räknas
// som en identitet. Migreringen 20261211000200 körs i PGlite med de befintliga
// normaliseringsfunktionerna (20261208560000) och Z03-kontrollen (20261208550000).
// Alla personnummer är syntetiska.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { assessWebsitePoaVerification } from '@/lib/website/customerApplicationSchemas'

const root = path.resolve(import.meta.dirname, '..')
const read = (file: string) => fs.readFileSync(path.join(root, 'supabase/migrations', file), 'utf8')
const normalisation = (() => {
  const source = read('20261208560000_swedish_identity_normalisation_and_web_poa_provisioning.sql')
  const start = source.indexOf('create or replace function public.gridex_normalize_swedish_identity(')
  const end = source.indexOf('revoke all on function public.gridex_normalize_swedish_identity(')
  return source.slice(start, end)
})()
const z03Gate = (() => {
  const source = read('20261208550000_supplier_switch_power_of_attorney_send_gate.sql')
  return source.slice(source.indexOf('create or replace function public.gridex_supplier_switch_power_of_attorney_v1('),
    source.indexOf('comment on function public.gridex_supplier_switch_power_of_attorney_v1'))
})()
const poaMigration = read('20261211000100_data_attribution_poa_company_point.sql')
const identityMigration = read('20261211000200_customer_legal_identity_key.sql')

// Syntetiska personnummer (giltig kontrollsiffra, födda 1990 och 1985).
const PERSON = { ten: '9001011239', hyphen: '900101-1239', twelve: '199001011239', canonical: '199001011239' }
const OTHER_PERSON = '198506159873'

const id = (n: number) => `e2e80000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const X = id(1), Y = id(2)

const fixture = `
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
CREATE FUNCTION public.gridex_can_read_company(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE TABLE public.platform_table_classification (table_name text PRIMARY KEY, kind text NOT NULL, rationale text NOT NULL, null_company_meaning text, classified_by text);
CREATE TABLE public.companies (id uuid PRIMARY KEY);
CREATE TABLE public.customers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, personal_number text, org_number text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE public.customer_sites (id uuid PRIMARY KEY, company_id uuid, customer_id uuid);
CREATE TABLE public.metering_points (id uuid PRIMARY KEY, company_id uuid, customer_id uuid, site_id uuid, customer_site_id uuid);
CREATE UNIQUE INDEX metering_points_company_id_id_uidx ON public.metering_points (company_id, id);
CREATE TABLE public.customer_contracts (id uuid PRIMARY KEY, company_id uuid, customer_id uuid, metering_point_id uuid, customer_site_id uuid, site_id uuid);
CREATE TABLE public.powers_of_attorney (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, customer_id uuid,
  site_id uuid, customer_site_id uuid, metering_point_id uuid, contract_id uuid, customer_contract_id uuid,
  scope text NOT NULL DEFAULT 'supplier_switch', status text NOT NULL DEFAULT 'draft', revoked_at timestamptz,
  signed_scope_snapshot jsonb NOT NULL DEFAULT '["supplier_switch"]', accepted_at timestamptz, signed_at timestamptz,
  valid_from date, valid_to date, valid_until date, expires_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.authorization_scopes (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, customer_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'active', revoked_at timestamptz, metadata jsonb NOT NULL DEFAULT '{}', updated_at timestamptz);
INSERT INTO public.companies VALUES ('${X}'), ('${Y}');
`

let db: PGlite
beforeEach(async () => {
  db = new PGlite()
  await db.exec(fixture)
  await db.exec(normalisation)
  await db.exec(z03Gate)
  await db.exec(poaMigration)
})
afterEach(async () => { await db.close() })

const insertCustomer = (company: string, personal: string, customerId?: string) =>
  db.query(`INSERT INTO public.customers (id, company_id, personal_number) VALUES (coalesce($1::uuid, gen_random_uuid()), $2, $3)`, [customerId ?? null, company, personal])

describe('E2E-fall 8: personnummer i tre former är en identitet', () => {
  it('backfillen ger samma nyckel och listar dubbletterna för manuell sammanslagning utan att ändra något', async () => {
    await insertCustomer(X, PERSON.hyphen, id(11))
    await insertCustomer(X, PERSON.ten, id(12))
    await insertCustomer(X, PERSON.twelve, id(13))
    await insertCustomer(X, 'inte-ett-nummer', id(14))
    await insertCustomer(Y, PERSON.ten, id(21))
    await db.exec(identityMigration)
    const keys = (await db.query<{ id: string; personal_number: string; legal_identity_key: string | null }>(
      `SELECT id, personal_number, legal_identity_key FROM public.customers ORDER BY id`)).rows
    expect(keys).toEqual([
      { id: id(11), personal_number: PERSON.hyphen, legal_identity_key: PERSON.canonical },
      { id: id(12), personal_number: PERSON.ten, legal_identity_key: null },
      { id: id(13), personal_number: PERSON.twelve, legal_identity_key: null },
      { id: id(14), personal_number: 'inte-ett-nummer', legal_identity_key: null },
      // Samma person hos ett annat bolag är en egen kund.
      { id: id(21), personal_number: PERSON.ten, legal_identity_key: PERSON.canonical },
    ])
    const listed = (await db.query<{ customer_id: string; duplicate_of_customer_id: string }>(
      `SELECT customer_id, duplicate_of_customer_id FROM public.gridex_customer_legal_identity_duplicates_v ORDER BY customer_id`)).rows
    expect(listed).toEqual([
      { customer_id: id(12), duplicate_of_customer_id: id(11) },
      { customer_id: id(13), duplicate_of_customer_id: id(11) },
    ])
    const invalid = (await db.query<{ source_row_id: string }>(
      `SELECT source_row_id FROM public.data_attribution_anomalies WHERE anomaly_kind = 'customer_identity_invalid'`)).rows
    expect(invalid).toEqual([{ source_row_id: id(14) }])
    // Ingen rad är sammanslagen eller borttagen.
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.customers`)).rows[0].n).toBe(5)
  })

  it('är idempotent', async () => {
    await insertCustomer(X, PERSON.hyphen, id(11))
    await insertCustomer(X, PERSON.ten, id(12))
    await db.exec(identityMigration)
    await db.exec(identityMigration)
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.data_attribution_anomalies`)).rows[0].n).toBe(1)
  })

  it('efter migreringen spärras en ny kund med samma person i en annan form i samma bolag', async () => {
    await db.exec(identityMigration)
    await insertCustomer(X, PERSON.twelve)
    await expect(insertCustomer(X, PERSON.ten)).rejects.toThrow(/customers_company_legal_identity_uidx/)
    await expect(insertCustomer(X, PERSON.hyphen)).rejects.toThrow(/customers_company_legal_identity_uidx/)
    await insertCustomer(Y, PERSON.hyphen)
    await insertCustomer(X, OTHER_PERSON)
    const keys = (await db.query<{ k: string }>(`SELECT legal_identity_key AS k FROM public.customers ORDER BY k`)).rows.map(r => r.k)
    expect(keys).toEqual([OTHER_PERSON, PERSON.canonical, PERSON.canonical])
  })
})

describe('E2E-fall 8: fullmakt där undertecknaren inte är kunden spärrar Z03', () => {
  it('bedömningen räknar tre former som kunden och en annan person som avvikande undertecknare', () => {
    const customer = { customer_type: 'private', personal_number: PERSON.hyphen }
    const today = new Date('2026-12-10T12:00:00Z')
    for (const signer of [PERSON.ten, PERSON.hyphen, PERSON.twelve]) {
      const result = assessWebsitePoaVerification({ signerIdentityNumber: signer, customer, today })
      expect(result.signerMatchesCustomer).toBe(true)
      expect(result.reasons).not.toContain('signer_identity_mismatch')
    }
    const other = assessWebsitePoaVerification({ signerIdentityNumber: OTHER_PERSON, customer, today })
    expect(other.signerMatchesCustomer).toBe(false)
    expect(other.reasons).toContain('signer_identity_mismatch')
    expect(other.status).toBe('pending_verification')
  })

  it('Z03-kontrollen i databasen ger ingen fullmakt så länge den väntar på verifiering', async () => {
    const customer = id(31), site = id(32), point = id(33), contract = id(34), poa = id(35)
    await db.exec(`INSERT INTO public.customers (id, company_id, personal_number) VALUES ('${customer}', '${X}', '${PERSON.twelve}');
      INSERT INTO public.customer_sites VALUES ('${site}', '${X}', '${customer}');
      INSERT INTO public.metering_points VALUES ('${point}', '${X}', '${customer}', '${site}', '${site}');
      INSERT INTO public.customer_contracts VALUES ('${contract}', '${X}', '${customer}', '${point}', '${site}', '${site}');
      INSERT INTO public.powers_of_attorney (id, company_id, customer_id, customer_site_id, metering_point_id, contract_id, status, accepted_at)
        VALUES ('${poa}', '${X}', '${customer}', '${site}', '${point}', '${contract}', 'pending_verification', now() - interval '1 day');`)
    const gate = async () => (await db.query<{ id: string | null }>(
      `SELECT public.gridex_supplier_switch_power_of_attorney_v1($1, $2, now()) AS id`, [X, contract])).rows[0].id
    expect(await gate()).toBeNull()
    await db.exec(`UPDATE public.powers_of_attorney SET status = 'signed' WHERE id = '${poa}'`)
    expect(await gate()).toBe(poa)
    // Återkallelse sätter revoked_at, och Z03 spärras igen.
    await db.exec(`UPDATE public.powers_of_attorney SET status = 'revoked' WHERE id = '${poa}'`)
    expect(await gate()).toBeNull()
    // Ett annat bolag når aldrig fullmakten.
    expect((await db.query<{ id: string | null }>(`SELECT public.gridex_supplier_switch_power_of_attorney_v1($1, $2, now()) AS id`, [Y, contract])).rows[0].id).toBeNull()
  })
})
