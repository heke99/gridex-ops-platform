// Two-tenant matrix ADM-09 / ADM-13 / INV-09 with the REAL SQL functions.
// The route handlers and lib code are real; the Supabase client boundary runs
// the captured schema's functions in PGlite with the identity PostgREST would
// use (authenticated JWT for the session client, service_role for
// supabaseService). Only the app session guard is stubbed.
// - ADM-09: gridex_whitelabel_portfolio_overview only lists companies of a
//   platform the caller is an active member of; a platform-B member gets no
//   CSV for company A, and the portfolio read itself refuses company A.
// - ADM-13: ediel_read/list_contract_original_source(s)_v1 resolve the artifact
//   and contract by (id, company_id) and check auth.uid() membership.
// - INV-09: gridex_read_consolidated_invoice_neutral_file_v1 checks
//   billing_underlay.export in p_company_id, then reads (company_id, file_id).
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { callNative, nativeClient, seedTwoTenants, type NativeCall } from './helpers/twoTenantNativeSql'

const id = (n: number) => `16000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(0xa), companyB = id(0xb), adminA = id(0xa1), adminB = id(0xb1)
const platformA = id(0xa0), platformB = id(0xb0), whiteLabelA = id(0xa2), whiteLabelB = id(0xb2)
const artifactA = id(0xc1), contractA = id(0xc2), fileA = id(0xf1), invoiceA = id(0xe1), customerA = id(0xd1)

const io = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  userId: '',
  companyId: null as string | null,
  calls: [] as NativeCall[],
}))

// No customer in this file is protected; that answer comes from the database (ediel-r443-protected-read-mask).
vi.mock('@/lib/customers/protectedIdentity', () => ({
  protectedCustomerAccess: async () => 'none', protectedExportAccess: async () => 'none', isBillingPartner: () => true, customerFileAccess: async () => 'none', requireCustomerFileAccess: async () => undefined, protectedCustomerIds: async () => new Set<string>(),
  maskProtectedCustomers: <T>(value: T) => value, RESTRICTED_CUSTOMER_MESSAGE: 'Kunden hanteras av behörig handläggare.',
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/gdpr/invoiceExportRestriction', async () => (await import('./helpers/invoiceExportRestrictionStub')).noInvoiceExportRestrictions())
vi.mock('@/lib/admin/guards', async importOriginal => {
  const actor = () => ({ userId: io.userId, companyId: io.companyId, roles: ['admin'], isPlatformAdmin: false,
    permissions: ['whitelabel.read', 'billing_underlay.export', 'communication.read', 'customers.read', 'contracts.read'] })
  return {
    ...await importOriginal<typeof import('@/lib/admin/guards')>(),
    requireAdminPageAccess: async () => actor(),
    requireAdminActionAccess: async () => actor(),
    requireAdminPageKeyAccess: async () => actor(),
  }
})
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: async () => ({ companyId: io.companyId }) }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: async () => undefined }))
vi.mock('@/lib/ediel/flows/prodatMeteringMethodChange', () => ({ prepareAndQueueMeteringMethodChangeZ09: vi.fn() }))
vi.mock('@/lib/ediel/flows/prodatProductionContract', () => ({ prepareAndQueueProductionContractZ09: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: nativeClient(() => io.db, () => ({ role: 'service_role' }), io.calls),
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => nativeClient(() => io.db, () => ({ role: 'authenticated', userId: io.userId }), io.calls),
}))

let whiteLabelExport: typeof import('@/app/admin/whitelabel/portfolio/export/route').GET
let contractOriginals: typeof import('@/app/api/admin/ediel/contract-originals/route').GET
let groupInvoiceFile: typeof import('@/app/admin/billing/group-invoice-files/[id]/route').GET

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  await seedTwoTenants(io.db, { companyA, companyB, adminA, adminB })
  await io.db.exec(`set session_replication_role = replica;
insert into auth.users(id, email_confirmed_at) values ('${whiteLabelA}', now()), ('${whiteLabelB}', now());
insert into public.user_profiles(id, user_status) values ('${whiteLabelA}', 'active'), ('${whiteLabelB}', 'active');
insert into public.white_label_platforms(id, name, status) values ('${platformA}', 'Platform A', 'active'), ('${platformB}', 'Platform B', 'active');
insert into public.white_label_platform_memberships(white_label_platform_id, user_id, membership_role, status)
  values ('${platformA}', '${whiteLabelA}', 'admin', 'active'), ('${platformB}', '${whiteLabelB}', 'admin', 'active');
update public.companies set white_label_platform_id = case id when '${companyA}'::uuid then '${platformA}'::uuid else '${platformB}'::uuid end;
-- Bolagen har hört till sin plattform sedan före den granskade månaden.
insert into public.white_label_company_periods(company_id, white_label_platform_id, valid_from, company_name, company_status)
  select id, white_label_platform_id, '2026-01-01', name, status from public.companies where id in ('${companyA}', '${companyB}');
insert into gridex_contract_source_intake.kinds(kind, source_schema, source_table, purpose)
  values ('masterdata_declaration', 'synthetic', 'masterdata', 'synthetic_masterdata'), ('metering_method_event', 'synthetic', 'method', 'synthetic_method');
-- The correction-process capture trigger fires even in replica mode; the fixture contract is not a process transition.
alter table public.customer_contracts disable trigger e035_process_after_write;
-- Ett avtal hör alltid till en kund i samma bolag (customer_id är NOT NULL i produktionen).
insert into public.customers(id, company_id, full_name, status) values ('${customerA}', '${companyA}', 'Synthetic A', 'active');
insert into public.customer_contracts(id, company_id, customer_id, status) values ('${contractA}', '${companyA}', '${customerA}', 'active');
alter table public.customer_contracts enable always trigger e035_process_after_write;
insert into gridex_contract_source_intake.artifacts(id, company_id, environment, kind, contract_id, contract_document_id, native_scope,
  claims, agreement_sha256, source_sha256, claims_hash, submitted_by, captured_at)
  values ('${artifactA}', '${companyA}', 'test', 'metering_method_event', '${contractA}', '${id(0xc3)}', '{}', '{}', '${'a'.repeat(64)}',
  '${'b'.repeat(64)}', encode(sha256(convert_to('{}'::jsonb::text, 'UTF8')), 'hex'), '${adminA}', '2026-10-01T00:00:00Z');
insert into gridex_invoice_groups.neutral_files(company_id, invoice_id, file_id, issue_hash, body_sha256, created_by)
  values ('${companyA}', '${invoiceA}', '${fileA}', '${'c'.repeat(64)}', '${'d'.repeat(64)}', '${adminA}');
set session_replication_role = origin;`)
  ;({ GET: whiteLabelExport } = await import('@/app/admin/whitelabel/portfolio/export/route'))
  ;({ GET: contractOriginals } = await import('@/app/api/admin/ediel/contract-originals/route'))
  ;({ GET: groupInvoiceFile } = await import('@/app/admin/billing/group-invoice-files/[id]/route'))
}, 300_000)

afterAll(async () => { await io.db?.close() })

beforeEach(() => { io.calls.length = 0 })
function actAs(userId: string, companyId: string | null) { io.userId = userId; io.companyId = companyId }
const callsTo = (prefix: string) => io.calls.filter(call => call.name.startsWith(prefix))

describe('ADM-09 white-label portfolio export (native SQL)', () => {
  const exportCsv = (platform: string, company: string) => whiteLabelExport(new NextRequest(
    `https://ops.example.test/admin/whitelabel/portfolio/export?platform=${platform}&company=${company}&month=2026-11`))

  it('returns 404 to a platform-B member naming its own platform and company A; no portfolio read runs', async () => {
    actAs(whiteLabelB, null)
    const response = await exportCsv(platformB, companyA)
    expect(response.status).toBe(404)
    expect(response.headers.get('content-disposition')).toBeNull()
    expect(callsTo('gridex_whitelabel_portfolio_overview')[0].result?.data).toEqual([expect.objectContaining({ company_id: companyB })])
    expect(callsTo('gridex_customer_portfolio_')).toEqual([])
  })

  it('refuses a platform-B member naming platform A in the overview SQL (42501), so no CSV', async () => {
    actAs(whiteLabelB, null)
    const response = await exportCsv(platformA, companyA)
    expect(response.status).toBe(404)
    expect(response.headers.get('content-disposition')).toBeNull()
    expect(callsTo('gridex_whitelabel_portfolio_overview')).toEqual([])
    const result = await callNative(io.db, { role: 'authenticated', userId: whiteLabelB },
      'gridex_whitelabel_portfolio_overview', { p_white_label_platform_id: platformA, p_month: '2026-11-01' })
    expect(result.data).toBeNull()
    expect(result.error).toMatchObject({ code: '42501' })
    expect(callsTo('gridex_customer_portfolio_')).toEqual([])
  })

  it('refuses the company A portfolio read itself to a platform-B member (defense in depth)', async () => {
    const result = await callNative(io.db, { role: 'authenticated', userId: whiteLabelB }, 'gridex_customer_portfolio_summary',
      { p_company_id: companyA, p_from: '2026-11-01', p_to: '2026-11-30' })
    expect(result.data).toBeNull()
    expect(result.error).toMatchObject({ code: '42501' })
  })

  it('exports the company A CSV to a platform-A member (positive control)', async () => {
    actAs(whiteLabelA, null)
    const response = await exportCsv(platformA, companyA)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-disposition')).toContain(`kundportfolj-${companyA}-2026-11.csv`)
    expect(callsTo('gridex_customer_portfolio_').map(call => [call.args.p_company_id, call.result?.error])).toEqual([[companyA, null], [companyA, null]])
  })
})

describe('ADM-13 contract-originals (native SQL)', () => {
  const get = (query: string) => contractOriginals(new Request(`https://ops.example.test/api/admin/ediel/contract-originals?${query}`))

  it('does not disclose the company A artifact to a company B admin', async () => {
    actAs(adminB, companyB)
    const response = await get(`artifactId=${artifactA}`)
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'contract_original_command_not_authorized_or_invalid' })
    expect(io.calls[0]).toMatchObject({ args: { p_company_id: companyB, p_actor_user_id: adminB, p_artifact_id: artifactA } })
    expect(io.calls[0].result?.error?.message).toBe('contract_intake_artifact_scope_required')
  })

  it('does not list the company A contract originals to a company B admin', async () => {
    actAs(adminB, companyB)
    const response = await get(`contractId=${contractA}`)
    expect(response.status).toBe(400)
    expect(JSON.stringify(await response.json())).not.toContain(artifactA)
    expect(io.calls[0].result?.error?.message).toBe('contract_intake_contract_scope_required')
  })

  it('refuses a company B admin in SQL when the session guard wrongly names company A', async () => {
    actAs(adminB, companyA)
    expect((await get(`artifactId=${artifactA}`)).status).toBe(400)
    expect((await get(`contractId=${contractA}`)).status).toBe(400)
    expect(io.calls.map(call => call.result?.error?.code)).toEqual(['42501', '42501'])
  })

  it('reads and lists the artifact for a company A admin (positive control)', async () => {
    actAs(adminA, companyA)
    const read = await get(`artifactId=${artifactA}`)
    expect(read.status).toBe(200)
    expect(await read.json()).toMatchObject({ artifactId: artifactA, contractId: contractA, status: 'archived' })
    const list = await get(`contractId=${contractA}`)
    expect(list.status).toBe(200)
    expect(await list.json()).toEqual([expect.objectContaining({ artifactId: artifactA })])
  })
})

describe('INV-09 admin group-invoice-files/[id] (native SQL)', () => {
  const download = () => groupInvoiceFile(new Request(`http://localhost/admin/billing/group-invoice-files/${fileA}`),
    { params: Promise.resolve({ id: fileA }) })

  it('returns 404 to a company B admin working in company B: the (company_id, file_id) read finds nothing', async () => {
    actAs(adminB, companyB)
    const response = await download()
    expect(response.status).toBe(404)
    expect(response.headers.get('content-disposition')).toBeNull()
    expect(io.calls).toEqual([expect.objectContaining({ args: { p_company_id: companyB, p_file_id: fileA, p_actor_user_id: adminB },
      result: { data: null, error: null } })])
  })

  it('returns 403 when a company B admin selects company A: no billing_underlay.export there', async () => {
    actAs(adminB, companyA)
    const response = await download()
    expect(response.status).toBe(403)
    expect(io.calls[0].result?.error).toMatchObject({ code: '42501', message: 'invoice_group_file_forbidden' })
  })

  it('locates the company A file for a company A admin (positive control: the row is reached and verified)', async () => {
    actAs(adminA, companyA)
    const response = await download()
    // The synthetic file has no issued invoice behind it, so the receipt check refuses it after the row is found.
    expect(response.status).not.toBe(404)
    expect(io.calls[0].result?.error?.message).toBe('invoice_group_file_not_issued')
  })
})
