// masterplan: none (PR #944 port: tenant-composite webhook subscription API client FK)
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const forward = readFileSync('supabase/migrations/20261202060300_webhook_subscriptions_tenant_api_client_fkey.sql', 'utf8')
const a = '10000000-0000-4000-8000-000000000001'
const b = '10000000-0000-4000-8000-000000000002'
const clientA = '30000000-0000-4000-8000-000000000001'
const clientB = '30000000-0000-4000-8000-000000000002'
let db: PGlite

beforeEach(async () => {
  db = new PGlite()
  // Mirrors supabase/schema.sql: global FK webhook_subscriptions_api_client_id_fkey
  // and integration_api_clients_company_id_id_uidx.
  await db.exec(`
    CREATE TABLE public.integration_api_clients(id uuid PRIMARY KEY, company_id uuid NOT NULL);
    CREATE UNIQUE INDEX integration_api_clients_company_id_id_uidx ON public.integration_api_clients(company_id, id);
    CREATE TABLE public.webhook_subscriptions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, api_client_id uuid,
      endpoint_url text NOT NULL DEFAULT 'https://x.example');
    ALTER TABLE public.webhook_subscriptions ADD CONSTRAINT webhook_subscriptions_api_client_id_fkey
      FOREIGN KEY (api_client_id) REFERENCES public.integration_api_clients(id) ON DELETE SET NULL;
    INSERT INTO public.integration_api_clients VALUES ('${clientA}', '${a}'), ('${clientB}', '${b}');`)
})
afterEach(async () => { await db.close() })

const link = (company: string, client: string) =>
  db.query('INSERT INTO public.webhook_subscriptions(company_id, api_client_id) VALUES ($1, $2)', [company, client])

describe('webhook subscription API client stays in the subscription tenant', () => {
  it('rejects a subscription linked to another tenant API client', async () => {
    await db.exec(forward)
    await expect(link(a, clientB)).rejects.toThrow(/webhook_subscriptions_company_api_client_fkey/)
  })

  it('accepts a same-tenant client and clears only api_client_id on client delete', async () => {
    await db.exec(forward)
    await link(a, clientA)
    await db.exec(`DELETE FROM public.integration_api_clients WHERE id='${clientA}'`)
    expect((await db.query('SELECT company_id::text c, api_client_id FROM public.webhook_subscriptions')).rows)
      .toEqual([{ c: a, api_client_id: null }])
  })

  it('refuses to install over an existing cross-tenant link', async () => {
    await link(a, clientB)
    await expect(db.exec(forward)).rejects.toThrow(/webhook_subscriptions_company_api_client_fkey/)
  })

  it('replaces the global FK and is idempotent', async () => {
    await db.exec(forward)
    await db.exec(forward)
    const fks = (await db.query<{ conname: string }>(`SELECT conname FROM pg_constraint
      WHERE conrelid='public.webhook_subscriptions'::regclass AND contype='f' ORDER BY 1`)).rows.map((r) => r.conname)
    expect(fks).toEqual(['webhook_subscriptions_company_api_client_fkey'])
  })
})
