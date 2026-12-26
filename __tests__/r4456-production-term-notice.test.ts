// r4456: PB.06
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ProductionSettingsSection from '@/app/admin/companies/[id]/ProductionSettingsSection'
import { saveProductionTermsAction } from '@/app/admin/companies/[id]/production-actions'
import type { ProductionSettings } from '@/lib/production/companySettings'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { seedTwoTenants } from './helpers/twoTenantNativeSql'

const id = (n: number) => `31000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const a = id(1), b = id(2), own = id(3), admin = id(4), member = id(5)
const service = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(url) } }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: admin }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: service }))
let db: PGlite
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await seedTwoTenants(db, { companyA: a, companyB: b, adminA: member, adminB: id(6) })
  await db.exec(`set session_replication_role=replica;
    insert into companies(id,name,status) values ('${own}','Egen elhandel','active');
    insert into auth.users(id,email_confirmed_at) values ('${admin}',now());
    insert into user_profiles(id,user_status) values ('${admin}','active');
    insert into admin_users(user_id,role,is_active) values ('${admin}','super_admin',true);
    set session_replication_role=origin;`)
  await applyForwardMigration(db, '20261229100000_ediel_production_company_settings')
  await applyForwardMigration(db, '20270120390001_production_term_notice')
}, 300_000)
afterAll(async () => db?.close())

async function save(company: string, kind: string, terms: Record<string, unknown>, actor = admin) {
  const values = { validFrom: '2026-01-01', termsText: 'Syntetiska villkor', ...terms }
  return (await db.query<{ id: string }>(`select ediel_save_production_terms_v1($1,$2,$3,$4)->>'id' id`,
    [company, actor, kind, JSON.stringify(values)])).rows[0].id
}

it.each(['receipt_terms', 'production_contract'])('kräver besked för ändrade tillsvidarevillkor per bolag och version av %s', async kind => {
  const version = (company: string, data: Record<string, unknown>) => save(company, kind, data)
  for (const company of [a, b, own]) expect(await version(company, {})).toBeTruthy()
  await expect(version(a, { termsText: 'Ny version' })).rejects.toThrow('production_notice_scope_required')
  await expect(version(a, { noticeScope: 'business' })).rejects.toThrow('production_notice_date_required')
  const business = { noticeScope: 'business', notifiedOn: '2026-01-20' }
  await expect(version(a, { ...business, validFrom: '2026-02-02' })).rejects.toThrow('production_notice_too_short')
  const first = await version(a, { ...business, validFrom: '2026-02-03' })
  const consumer = { noticeScope: 'consumer', notifiedOn: '2026-01-31' }
  await expect(version(b, { ...consumer, validFrom: '2026-03-30' })).rejects.toThrow('production_notice_too_short')
  const second = await version(b, { ...consumer, validFrom: '2026-03-31', selfBillingTerms: 'Villkor B' })
  await expect(version(own, { noticeScope: 'none', notifiedOn: '2026-01-01' })).rejects.toThrow('production_notice_date_unexpected')
  await expect(version(own, { ...consumer, notifiedOn: '2099-01-01', validFrom: '2099-06-30' })).rejects.toThrow('production_notice_date_required')
  await expect(save(own, kind, { noticeScope: 'none' }, member)).rejects.toThrow('production_settings_forbidden')
  const third = await version(own, { noticeScope: 'none' })
  expect((await db.query(`select company_id, notice_scope, notified_on::text, self_billing_terms from gridex_production_settings.term_versions
    where id in ($1,$2,$3) order by company_id`, [first, second, third])).rows).toEqual([
    { company_id: a, notice_scope: 'business', notified_on: '2026-01-20', self_billing_terms: null },
    { company_id: b, notice_scope: 'consumer', notified_on: '2026-01-31', self_billing_terms: 'Villkor B' },
    { company_id: own, notice_scope: 'none', notified_on: null, self_billing_terms: null },
  ])
}, 60_000)

it('visar båda formulären och skickar mottagningsvillkor med dag, målgrupp och självfakturering', async () => {
  const settings: ProductionSettings = { today: '2026-03-01', open: false, decisions: [], terms: { receipt_terms: null, production_contract: null },
    offerGaps: [], supplyStartGaps: [], shutdown: { counts: {}, missingFlows: [] } }
  vi.stubGlobal('React', React)
  try {
    const html = renderToStaticMarkup(React.createElement(ProductionSettingsSection, { companyId: a, settings }))
    for (const field of ['notice_scope', 'notified_on']) expect(html.split(`name="${field}"`)).toHaveLength(3)
    // Texten för självfakturering har ett eget formulär och skrivs bara där.
    expect(html).not.toContain('name="self_billing_terms"')
  } finally { vi.unstubAllGlobals() }
  const form = new FormData()
  for (const [key, value] of Object.entries({ company_id: a, kind: 'receipt_terms', notice_scope: 'consumer',
    notified_on: '2026-02-01', valid_from: '2026-04-01', self_billing_terms: 'Test A' })) form.set(key, value)
  service.rpc.mockResolvedValueOnce({ data: settings }).mockResolvedValueOnce({ error: null })
  await expect(saveProductionTermsAction(form)).rejects.toThrow('success=')
  expect(service.rpc).toHaveBeenLastCalledWith('ediel_save_production_terms_v1', expect.objectContaining({
    p_company_id: a, p_actor_user_id: admin, p_kind: 'receipt_terms',
    p_terms: expect.objectContaining({ noticeScope: 'consumer', notifiedOn: '2026-02-01', selfBillingTerms: 'Test A' }),
  }))
})
