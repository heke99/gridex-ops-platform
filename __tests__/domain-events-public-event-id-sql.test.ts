// masterplan: none (PR #950 port: T5/003 random stored public event reference)
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const forward = readFileSync('supabase/migrations/20261202060600_domain_events_public_event_id.sql', 'utf8')
const company = '10000000-0000-4000-8000-000000000001'
const customer = '20000000-0000-4000-8000-000000000001'
let db: PGlite

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA extensions; CREATE SCHEMA private;
    CREATE FUNCTION extensions.gen_random_bytes(n int) RETURNS bytea LANGUAGE sql VOLATILE AS
      $$ SELECT substring(decode(md5(random()::text) || md5(random()::text), 'hex') from 1 for n) $$;
    CREATE FUNCTION extensions.digest(value bytea, algorithm text) RETURNS bytea LANGUAGE sql IMMUTABLE AS $$ SELECT sha256(value) $$;
    CREATE TABLE public.companies(id uuid PRIMARY KEY, external_tenant_reference text);
    CREATE TABLE public.customers(id uuid PRIMARY KEY, company_id uuid, customer_reference text, customer_number text);
    CREATE TABLE public.domain_events(id uuid DEFAULT gen_random_uuid() PRIMARY KEY, company_id uuid, event_type text NOT NULL,
      aggregate_type text NOT NULL, aggregate_id text NOT NULL, subject_customer_id uuid, source text NOT NULL DEFAULT 'application',
      idempotency_key text, payload jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now());
    CREATE UNIQUE INDEX ON public.domain_events(company_id, idempotency_key);
    CREATE TABLE public.webhook_subscriptions(id uuid PRIMARY KEY, company_id uuid, status text, event_types text[], max_attempts int, endpoint_url text);
    CREATE TABLE public.webhook_deliveries(id uuid DEFAULT gen_random_uuid() PRIMARY KEY, company_id uuid, webhook_subscription_id uuid,
      domain_event_id uuid, event_type text, status text, attempts int, max_attempts int, next_attempt_at timestamptz, target_url text,
      idempotency_key text UNIQUE, payload jsonb);
    INSERT INTO public.companies VALUES ('${company}', 'tenant_ref');
    INSERT INTO public.customers VALUES ('${customer}', '${company}', 'cust_ref', '1001');
    INSERT INTO public.webhook_subscriptions VALUES ('30000000-0000-4000-8000-000000000001', '${company}', 'active', ARRAY['*'], 8, 'https://x.example');
    INSERT INTO public.domain_events(id, company_id, event_type, aggregate_type, aggregate_id)
      VALUES ('40000000-0000-4000-8000-000000000001', '${company}', 'customers.updated', 'customer', 'old');`)
  await db.exec(forward)
})
afterAll(async () => { await db.close() })

const emit = (key: string) => db.query(`SELECT private.gridex_emit_partner_resource_event_v2($1,$2,'customers.updated','customer','cust_ref','{}'::jsonb,$3)`,
  [company, customer, key])
const derived = (eventId: string) => `event_${createHash('sha256').update(`${company}:${eventId}`).digest('hex').slice(0, 32)}`

describe('stored random public event reference', () => {
  it('assigns a random, non-derivable reference to each new event and delivers it', async () => {
    await emit('k1')
    const row = (await db.query<{ id: string; public_event_id: string; payload_event_id: string }>(`SELECT e.id, e.public_event_id,
      d.payload->>'event_id' payload_event_id FROM public.domain_events e JOIN public.webhook_deliveries d ON d.domain_event_id=e.id
      WHERE e.idempotency_key='k1'`)).rows[0]
    expect(row.public_event_id).toMatch(/^event_[a-f0-9]{32}$/)
    expect(row.public_event_id).not.toBe(derived(row.id))
    expect(row.payload_event_id).toBe(row.public_event_id)
  })

  it('keeps one reference for a repeated emit of the same event', async () => {
    await emit('k2')
    await emit('k2')
    const ids = (await db.query<{ p: string }>(`SELECT DISTINCT e.public_event_id p FROM public.domain_events e WHERE e.idempotency_key='k2'`)).rows
    expect(ids).toHaveLength(1)
  })

  it('does not backfill events that already exist', async () => {
    const old = (await db.query<{ p: string | null }>(`SELECT public_event_id p FROM public.domain_events WHERE aggregate_id='old'`)).rows[0]
    expect(old.p).toBeNull()
  })

  it('rejects a malformed stored reference', async () => {
    await expect(db.exec(`INSERT INTO public.domain_events(company_id, event_type, aggregate_type, aggregate_id, public_event_id)
      VALUES ('${company}', 'customers.updated', 'customer', 'x', 'event_guess')`)).rejects.toThrow(/domain_events_public_event_id_format_check/)
  })
})
