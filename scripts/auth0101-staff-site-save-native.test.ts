// scenario: AUTH01.01
// Owned native stack only (scripts/native-stack/run-native.sh with scripts/native-proofs.config.ts).
// A company handler with an operations membership, a company role holding customers.read + sites.write
// and no global role signs in through GoTrue and saves a site name through the product's own writer
// (lib/masterdata/db.ts saveCustomerSite) with the handler's own session. The writer always sends
// `status`, so the AFTER UPDATE summary trigger on customer_sites runs in the same statement.
import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { expect, it } from 'vitest'
import { saveCustomerSite } from '@/lib/masterdata/db'
import { supabaseService } from '@/lib/supabase/service'

const API = 'http://127.0.0.1:54321'
const DB = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
function sql<T = unknown>(command: string): T {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL !== API) throw new Error('local_only')
  const output = execFileSync('psql', [DB, '-XAtq', '-v', 'ON_ERROR_STOP=1'], { input: command, encoding: 'utf8', timeout: 30_000 }).trim()
  return output ? JSON.parse(output) as T : undefined as T
}

async function handler(company: string, tag: string) {
  const email = `auth0101-${tag}-${randomUUID()}@example.invalid`
  const password = randomBytes(18).toString('base64url')
  const { data, error } = await supabaseService.auth.admin.createUser({ email, password, email_confirm: true })
  if (error || !data.user) throw error ?? new Error('gotrue_user_missing')
  const user = data.user.id
  const role = randomUUID()
  const roleKey = `auth0101_operator_${tag}_${role.slice(0, 8)}`
  sql(`
    INSERT INTO public.user_profiles(id,email,full_name,user_status) VALUES(${q(user)},${q(email)},'Synthetic handler','active') ON CONFLICT(id) DO UPDATE SET user_status='active';
    INSERT INTO public.roles(id,key,name,scope) VALUES(${q(role)},${q(roleKey)},'Synthetic site operator','company');
    INSERT INTO public.company_memberships(company_id,user_id,membership_role,status,accepted_at) VALUES(${q(company)},${q(user)},'operations','active',now());
    INSERT INTO public.user_roles(user_id,company_id,role_id,role,status,is_active) VALUES(${q(user)},${q(company)},${q(role)},${q(roleKey)},'active',true);
    INSERT INTO public.permissions(key,name,description,category)
      SELECT k,k,'Synthetic site permission','test' FROM unnest(ARRAY['customers.read','sites.write']) k ON CONFLICT(key) DO NOTHING;
    INSERT INTO public.role_permissions(role_id,role_key,permission_id,permission_key)
      SELECT ${q(role)},${q(roleKey)},id,key FROM public.permissions WHERE key IN ('customers.read','sites.write');
  `)
  const client = createClient(API, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } })
  const login = await client.auth.signInWithPassword({ email, password })
  expect(login.error).toBeNull()
  const context = await client.rpc('canonical_authenticated_tenant_context', { p_selected_company_id: company })
  expect(context.error).toBeNull()
  expect(context.data).toMatchObject({ authorized: true, selected_company_id: company, is_platform_admin: false })
  expect((context.data as { permissions: string[] }).permissions).toEqual(expect.arrayContaining(['customers.read', 'sites.write']))
  expect(sql<number>(`SELECT to_jsonb(count(*)) FROM public.user_roles WHERE user_id=${q(user)} AND company_id IS NULL`)).toBe(0)
  return { user, client }
}

it('AUTH01.01 company handler saves a site name with own session; summary refreshes; other tenant untouched', async () => {
  const company = randomUUID(), foreign = randomUUID(), customer = randomUUID(), foreignCustomer = randomUUID(), site = randomUUID(), foreignSite = randomUUID()
  sql(`
    INSERT INTO public.companies(id,name,status) VALUES(${q(company)},'AUTH01 Alfa','active'),(${q(foreign)},'AUTH01 Beta','active');
    INSERT INTO public.customers(id,company_id,full_name,status,email) VALUES
      (${q(customer)},${q(company)},'AUTH01 Kund','active',${q(`${customer}@example.invalid`)}),
      (${q(foreignCustomer)},${q(foreign)},'AUTH01 Främmande kund','active',${q(`${foreignCustomer}@example.invalid`)});
    INSERT INTO public.customer_sites(id,company_id,customer_id,site_name,site_type,status,country) VALUES
      (${q(site)},${q(company)},${q(customer)},'AUTH01 Ursprung','consumption','draft','SE'),
      (${q(foreignSite)},${q(foreign)},${q(foreignCustomer)},'AUTH01 Främmande','consumption','draft','SE');
  `)
  const { user, client } = await handler(company, 'a')
  const before = await client.from('customer_sites').select('id,site_name').eq('id', site).single()
  expect(before.error).toBeNull()
  expect(before.data).toEqual({ id: site, site_name: 'AUTH01 Ursprung' })

  const saved = await saveCustomerSite(client, {
    id: site, company_id: company, customer_id: customer, site_name: 'AUTH01 Kontrollerad anläggning',
    site_type: 'consumption', status: 'draft', grid_owner_id: null, price_area_code: null, country: 'SE',
  } as Parameters<typeof saveCustomerSite>[1])
  expect(saved).toMatchObject({ id: site, company_id: company, site_name: 'AUTH01 Kontrollerad anläggning', updated_by: user })

  const reread = await client.from('customer_sites').select('id,site_name,updated_by').eq('id', site).single()
  expect(reread.data).toEqual({ id: site, site_name: 'AUTH01 Kontrollerad anläggning', updated_by: user })
  // The summary trigger ran for the handler's own customer in the same statement.
  expect(sql<{ total: number }>(`SELECT jsonb_build_object('total',(process_summary->>'total_sites')::int) FROM public.customers WHERE id=${q(customer)}`)).toEqual({ total: 1 })

  // Negative: the same session cannot write the foreign tenant's site, and its summary/state stays unchanged.
  const foreignSummaryBefore = sql<unknown>(`SELECT to_jsonb(process_summary) FROM public.customers WHERE id=${q(foreignCustomer)}`)
  await expect(saveCustomerSite(client, {
    id: foreignSite, company_id: foreign, customer_id: foreignCustomer, site_name: 'AUTH01 Intrång',
    site_type: 'consumption', status: 'draft', grid_owner_id: null, price_area_code: null, country: 'SE',
  } as Parameters<typeof saveCustomerSite>[1])).rejects.toBeTruthy()
  expect(sql<{ name: string; by: string | null }>(`SELECT jsonb_build_object('name',site_name,'by',updated_by) FROM public.customer_sites WHERE id=${q(foreignSite)}`)).toEqual({ name: 'AUTH01 Främmande', by: null })
  expect(sql<unknown>(`SELECT to_jsonb(process_summary) FROM public.customers WHERE id=${q(foreignCustomer)}`)).toEqual(foreignSummaryBefore)

  // The privileged summary function itself stays closed to the session roles.
  expect(sql<boolean[]>(`SELECT jsonb_build_array(
    has_function_privilege('authenticated','public.gridex_refresh_customer_process_summary(uuid,uuid,text)','EXECUTE'),
    has_function_privilege('anon','public.gridex_refresh_customer_process_summary(uuid,uuid,text)','EXECUTE'))`)).toEqual([false, false])
  const direct = await client.rpc('gridex_refresh_customer_process_summary', { p_company_id: foreign, p_customer_id: foreignCustomer })
  expect(direct.error).not.toBeNull()
})
