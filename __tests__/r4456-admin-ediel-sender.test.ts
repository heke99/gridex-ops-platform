// r4456: 11.9, NY.68
// Riktig adminvy, portalbevis, produktionsbrevlådor och val av avsändare i PGlite.
// Inloggningen ersätts lokalt. Inget skickas och spärren slås aldrig på.
import type { PGlite } from '@electric-sql/pglite'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import {
  CLIENT_A, CLIENT_B, GRIDEX, PLATFORM_ADMIN, SHARED_ADDRESS, createNewBusinessDatabase,
  approve, register, saveSystem, seed,
} from './helpers/newBusinessGateDatabase'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, guard: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db) }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: io.guard }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

import Page from '@/app/admin/ediel/readiness/page'
import { edielSmtpConfig } from '@/lib/ediel/mailReadiness'
import { resolveEdielSmtpFrom } from '@/lib/ediel/transport/smtpFromMailbox'
import { readNewBusinessOverview } from '@/lib/tenant/edielPortalStatus'

const own = 'egen@alfa.example.test'
const second = 'extra@alfa.example.test'
const mismatch = 'Avsändaradressen skiljer sig från den som Edielportalen har godkänt.'
const unknown = 'Det går inte att avgöra avsändaradressen i drift.'
const render = async () => renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }))
const article = (html: string, company: string) => {
  const part = html.split('<article').slice(1).find(item => item.split('</article>')[0].includes('>' + company + ' · elhandlare<'))
  expect(part).toBeDefined()
  return part!.split('</article>')[0]
}
const current = (company_id: string) => {
  const { from, user } = edielSmtpConfig()
  return resolveEdielSmtpFrom({ company_id, environment: 'production' }, from, user)
}
const configure = (from: string, user = from) => {
  vi.stubEnv('EDIEL_SMTP_FROM', from)
  vi.stubEnv('EDIEL_SMTP_USER', user)
  vi.stubEnv('EDIEL_SMTP_PASS', 'synthetic-private-value')
}

beforeAll(async () => {
  vi.stubGlobal('React', React)
  io.db = await createNewBusinessDatabase()
}, 240_000)
beforeEach(async () => {
  configure(SHARED_ADDRESS)
  io.guard.mockReset().mockResolvedValue({ userId: PLATFORM_ADMIN })
  await seed(io.db, `delete from ediel_agt_readiness; delete from ediel_retest_invalidations; delete from audit_logs;
    delete from ediel_mailboxes where company_id is not null;
    update ediel_new_business_gate_settings set prodat_system_name=null,prodat_system_version=null,utilts_system_name=null,utilts_system_version=null;
    insert into public.ediel_mailboxes(company_id,environment,mailbox_name,email_address,is_active)
    values ('${CLIENT_A}','production','Egen','${own}',true),
           ('${CLIENT_B}','test','Test','test@beta.example.test',true),
           ('${GRIDEX}','production','Avslutad','gammal@gridex.example.test',false)`)
  await saveSystem(io.db)
  for (const company of [CLIENT_A, CLIENT_B, GRIDEX]) {
    await register(io.db, company, { change: { edielAddress: company === CLIENT_A ? own : SHARED_ADDRESS } })
    await approve(io.db, company)
  }
})
afterEach(() => { vi.unstubAllEnvs() })
afterAll(async () => { await io.db.close(); vi.unstubAllGlobals() })

it('visar reservadressen och bevisets adress bara på det avvikande bolagets godkända familj', async () => {
  const prior = await readNewBusinessOverview(PLATFORM_ADMIN)
  expect(prior?.settings.enforcementEnabled).toBe(false)
  expect(await current(CLIENT_A)).toEqual({ from: SHARED_ADDRESS, source: 'configured_default' })
  for (const company of [CLIENT_B, GRIDEX]) expect(await current(company)).toEqual({ from: SHARED_ADDRESS, source: 'shared_mailbox' })
  const html = await render()
  const a = article(html, 'Bolag A')
  expect(a).toContain('Avtalsärenden (nya affärer): Godkänd')
  expect(a.split('Mätvärden E66')[0]).toContain(mismatch)
  expect(a.split('Mätvärden E66')[1]).not.toContain(mismatch)
  expect(a).toContain(SHARED_ADDRESS)
  expect(a).toContain(own)
  for (const name of ['Bolag B', 'Gridex elhandel']) {
    const row = article(html, name)
    expect(row).not.toContain(mismatch)
    expect(row).not.toContain(own)
  }
  expect(html).not.toContain('test@beta.example.test')
  expect(html).not.toContain('gammal@gridex.example.test')
  expect(html).not.toContain('synthetic-private-value')
  expect(await readNewBusinessOverview(PLATFORM_ADMIN)).toEqual(prior)
  expect(html).not.toContain('name="acknowledgedCompanyIds"')
})

it('kontots godkända bolagsbrevlåda går före standardadressen', async () => {
  configure(SHARED_ADDRESS, own.toUpperCase())
  expect(await current(CLIENT_A)).toEqual({ from: own, source: 'company_mailbox' })
  expect(await render()).not.toContain(mismatch)
})

it('vid flera aktiva brevlådor visas bara avvikelsen för den familj vars bevis har annan adress', async () => {
  await io.db.query(`insert into ediel_mailboxes(company_id,environment,mailbox_name,email_address,is_active)
    values ($1,'production','Andra',$2,true)`, [CLIENT_A, second])
  await saveSystem(io.db, 'UTILTS')
  await register(io.db, CLIENT_A, { family: 'UTILTS', change: { edielAddress: second, evidenceReference: 'extra' } })
  await approve(io.db, CLIENT_A, { family: 'UTILTS' })
  configure('  "Annan, visning" <' + second.toUpperCase() + '>  ', 'privat-inloggning@example.test')
  expect((await current(CLIENT_A)).source).toBe('configured_default')
  const html = await render()
  const [prodat, utilts] = article(html, 'Bolag A').split('Mätvärden E66')
  expect(prodat).toContain(mismatch)
  expect(utilts).not.toContain(mismatch)
  expect(html).not.toContain('Annan, visning')
  expect(html).not.toContain('privat-inloggning')
})

it('en saknad avsändare ger ingen påhittad avvikelse eller bekräftelse', async () => {
  configure('')
  const section = article(await render(), 'Bolag A')
  expect(section).toContain(unknown)
  expect(section).not.toContain(mismatch)
})

it('statusen Under test används inte som en godkänd portaladress', async () => {
  await seed(io.db, `update ediel_agt_readiness set portal_status='under_test',evidence_approved_by=null,evidence_approved_at=null where company_id='${CLIENT_A}'`)
  expect(article(await render(), 'Bolag A')).not.toContain(mismatch)
})

it('kräver fortfarande plattformsbehörighet', async () => {
  io.guard.mockRejectedValueOnce(new Error('platform_required'))
  await expect(render()).rejects.toThrow('platform_required')
})
