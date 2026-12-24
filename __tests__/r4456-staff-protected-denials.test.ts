// r4456: 11.2, R19, G2-SKYDDAD-ID
// Riktiga API-svar, dubblettsida, läsmask och databasfunktioner. Inloggning och API:ts separata anropslogg ersätts lokalt.
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { committedServiceFetch, type CommittedCall } from './helpers/committedServiceBridge'

const io = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://synthetic.example.test'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'synthetic-anon-key'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic-service-key'
  return { companyId: '', actorUserId: '', db: null as unknown as PGlite }
})
vi.mock('server-only', () => ({}))
vi.mock('@/lib/staff-api/context', () => ({
  requireStaffApiContext: async () => ({ companyId: io.companyId, actorUserId: io.actorUserId, client: {}, startedAt: Date.now() }),
}))
vi.mock('@/lib/integrations/apiAuth', () => ({ logIntegrationApiRequest: async () => {}, currentIntegrationApiResponseContext: () => undefined }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageKeyAccess: async () => ({ userId: io.actorUserId }) }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminTenantReadScope: async () => ({ companyId: io.companyId, isPlatformAdmin: false }) }))
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentCompanyOperationalAction: async () => false }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/app/admin/customers/duplicates/actions', () => ({ mergeCustomersAction: vi.fn() }))

import CustomerDuplicatesPage from '@/app/admin/customers/duplicates/page'
import { listDuplicateCustomerGroups } from '@/lib/customers/duplicates'
import { supabaseService } from '@/lib/supabase/service'
import { RESTRICTED_CUSTOMER_LABEL, withProtectedCustomerMask } from '@/lib/customers/protectedCustomerMask'
import { publicReference } from '@/lib/integrations/publicReferences'
import { getStaffCustomer } from '@/lib/staff-api/customerHandlers'
import { getStaffCase } from '@/lib/staff-api/caseHandlers'

function company(label: string, n: number) {
  const id = (i: number) => `61000000-0000-4000-8000-${String(10 * n + i).padStart(12, '0')}`
  return { label, companyId: id(0), manager: id(1), ordinary: id(2), old: id(3), customer: id(4), other: id(5), ticket: id(6), registration: id(7) }
}
const tenants = [company('Alfa', 1), company('Beta', 2), company('Gridex El', 3)]
const [alfa, beta] = tenants
const calls: CommittedCall[] = []
const sql = async (text: string, args: unknown[] = []) => (await io.db.query(text, args)).rows
const audit = () => sql(`select company_id, actor_user_id, entity_id, action from public.audit_logs
  where entity_type = 'customer_protected_identity' order by created_at, id`)

beforeAll(async () => {
  vi.stubGlobal('React', React)
  io.db = await createFullCanonicalDatabase()
  const db = io.db
  await db.exec(`alter role service_role with bypassrls;
    grant usage on schema extensions to service_role;
    grant execute on all functions in schema extensions to service_role;
    insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid where t.tgname='e035_process_after_write' on conflict do nothing;
    insert into gridex_ediel_retention.process_class_catalog values('correction_process_fact_body','facts','fixture') on conflict do nothing;
    set session_replication_role = replica;
    insert into public.permissions(key,name) values('customers.protected_identity.manage','Skydd') on conflict do nothing`)
  for (const t of tenants) {
    await sql(`insert into public.companies(id,name,status) values($1,$2,'active')`, [t.companyId, t.label])
    for (const user of [t.manager, t.ordinary]) {
      await sql('insert into auth.users(id,email_confirmed_at) values($1,now())', [user])
      await sql("insert into public.user_profiles(id,user_status) values($1,'active')", [user])
      await sql(`insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
        values($1,$2,'member','active',true,now())`, [t.companyId, user])
    }
    await sql(`insert into public.user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select $1,$2,p.id,p.key,'allow','active',true from public.permissions p where p.key='customers.protected_identity.manage'`, [t.manager, t.companyId])
    await sql(`insert into public.customers(id,company_id,customer_type,status,customer_number,full_name,email,merged_into_customer_id)
      values($2,$1,'private','inactive','K-1','Tidigare kort',null,$3),
        ($3,$1,'private','active','K-2',$5,'lika@example.test',null),($4,$1,'private','active','K-3','Granne','lika@example.test',null)`,
      [t.companyId, t.old, t.customer, t.other, 'Skyddad ' + t.label])
    await sql(`insert into public.customer_protected_identities(id,company_id,customer_id,evidence_reference,evidence_date,registered_by)
      values($1,$2,$3,'UNDERLAG','2026-12-01',$4)`, [t.registration, t.companyId, t.old, t.manager])
    await sql(`insert into public.customer_cases(id,company_id,customer_id,case_type,status,priority,title,source,metadata)
      values($1,$2,$3,'other','open','normal','Fråga','tenant_support_mail',$4)`,
      [t.ticket, t.companyId, t.customer, JSON.stringify({ support_case: true, support_public_reference: publicReference('support_case', t.companyId, t.ticket) })])
  }
  await db.exec('set session_replication_role = origin; set check_function_bodies = on')
  await applyForwardMigration(db, '20270120541200_staff_protected_customer_denied')
  const bridge = committedServiceFetch(() => db, calls)
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    // Bryggan saknar filter på metadata.
    if (url.pathname.endsWith('/customer_cases')) {
      const found = await sql(`select * from public.customer_cases where company_id::text=$1 and metadata->>'support_public_reference'=$2`,
        [url.searchParams.get('company_id')?.slice(3), url.searchParams.get('metadata->>support_public_reference')?.slice(3)])
      return Response.json(found[0] ?? null)
    }
    return bridge(input, init)
  })
}, 240_000)
afterAll(async () => { vi.unstubAllGlobals(); await io.db?.close() })

function request(t: typeof alfa, subject: 'card' | 'case') {
  const req = new NextRequest('https://synthetic.example.test/api/staff')
  return subject === 'card'
    ? getStaffCustomer(req, { params: Promise.resolve({ ref: publicReference('customer', t.companyId, t.customer)! }) })
    : getStaffCase(req, { params: Promise.resolve({ reference: publicReference('support_case', t.companyId, t.ticket)! }) })
}

for (const t of tenants) {
  for (const actor of ['manager', 'ordinary'] as const) {
    for (const subject of ['card', 'case'] as const) {
      it(`${t.label}, ${actor}, ${subject} – personal-API:t loggar bara nekad läsning på den sammanslagna personens skydd`, async () => {
        Object.assign(io, { companyId: t.companyId, actorUserId: t[actor] })
        const before = (await audit()).length
        calls.length = 0
        const response = await request(t, subject)
        expect(response.status, JSON.stringify(calls)).toBe(403)
        const body = await response.text()
        expect(body).toContain('customer_access_restricted')
        expect(body).not.toContain('Skyddad')
        expect(calls.map(call => call.name)).not.toContain('gridex_protected_customer_access_v1')
        expect((await audit()).slice(before)).toEqual([{
          company_id: t.companyId, actor_user_id: t[actor], entity_id: t.registration, action: 'protected_identity.' + subject + '_denied',
        }])
      })
    }
  }

  it(`${t.label} – enbart behörig handläggare ser skyddade dubbletter i sitt bolag`, async () => {
    const render = withProtectedCustomerMask(async (actorUserId: string) => {
      Object.assign(io, { companyId: t.companyId, actorUserId })
      return renderToStaticMarkup(await CustomerDuplicatesPage())
    })
    for (const user of [t.ordinary, tenants.find(other => other !== t)!.manager, '']) {
      const page = await render(user)
      expect(page).not.toContain('Skyddad')
      expect(page).not.toContain('Samma e-post')
    }
    const before = (await audit()).length
    const page = await render(t.manager)
    expect(page).toContain('Skyddad ' + t.label)
    expect(page).toContain('Samma e-post')
    for (const other of tenants.filter(other => other !== t)) expect(page).not.toContain(other.customer)
    expect((await audit()).slice(before)).toContainEqual({
      company_id: t.companyId, actor_user_id: t.manager, entity_id: t.registration, action: 'protected_identity.card_viewed',
    })
  })
}

it('plattformens lista prövar varje bolag för sig och öppnar inget utanför dubblettsökningen', withProtectedCustomerMask(async () => {
  const groups = await listDuplicateCustomerGroups(null, alfa.manager)
  expect(groups).toHaveLength(1)
  expect(groups[0].candidates.map(row => row.id).sort()).toEqual([alfa.customer, alfa.other])
  const result = await supabaseService.from('customers').select('id, full_name')
    .eq('company_id', alfa.companyId).eq('id', alfa.customer).single()
  expect(result.data?.full_name).toBe(RESTRICTED_CUSTOMER_LABEL)
}))

it('annat bolags referens och saknad aktör öppnar inget och loggar ingen läsning i fel namn', async () => {
  const before = await audit()
  for (const subject of ['card', 'case'] as const) {
    Object.assign(io, { companyId: alfa.companyId, actorUserId: alfa.manager })
    expect((await request(beta, subject)).status).toBe(404)
    io.actorUserId = ''
    expect((await request(alfa, subject)).status).toBe(403)
  }
  expect(await audit()).toEqual(before)
})

it('endast tjänsten får logga och loggningen kräver rätt bolag, aktör och ämne', async () => {
  const before = await audit()
  expect(await sql(`select rolname, has_function_privilege(rolname,
    'public.gridex_staff_protected_customer_denied_v1(uuid,uuid,uuid,text)','execute') as granted
    from pg_roles where rolname in ('service_role','authenticated','anon') order by rolname`)).toEqual([
    { rolname: 'anon', granted: false }, { rolname: 'authenticated', granted: false }, { rolname: 'service_role', granted: true },
  ])
  const log = (user: string | null, customer: string, subject = 'card') =>
    sql('select public.gridex_staff_protected_customer_denied_v1($1,$2,$3,$4) as logged', [alfa.companyId, user, customer, subject])
  await expect(log(null, alfa.customer)).rejects.toMatchObject({ code: '42501' })
  await expect(log(beta.manager, alfa.customer)).rejects.toMatchObject({ code: '42501' })
  await expect(log(alfa.manager, alfa.customer, 'card_viewed')).rejects.toMatchObject({ code: '22023' })
  expect(await log(alfa.manager, beta.customer)).toEqual([{ logged: false }])
  expect(await log(alfa.manager, alfa.other)).toEqual([{ logged: false }])
  expect(await audit()).toEqual(before)
})
