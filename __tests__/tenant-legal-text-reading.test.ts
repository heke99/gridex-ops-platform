// AVT-006, 007, 008, 036, 052: samma regel i förhandsvisningen, ärliga besked och inga lösa tillägg på delade länkar.
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>, missing: [] as string[], url: '',
  rpc: [] as Array<{ name: string; args: Row }>, rpcResult: null as { data: unknown; error: unknown } | null, inserts: 0,
}))
class Redirect extends Error { digest = 'NEXT_REDIRECT;replace' }
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { io.url = decodeURIComponent(url); throw new Redirect('redirect') } }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: 'admin' }) }))
vi.mock('@/lib/supabase/service', () => {
  const from = (table: string) => {
    let rows = [...(io.tables[table] ?? [])]
    const answer = () => io.missing.includes(table)
      ? { data: null, error: { code: '42P01', message: `relation "${table}" does not exist` } } : { data: rows, error: null }
    const builder = {
      select: () => builder, order: () => builder, limit: () => builder, or: () => builder, not: () => builder,
      eq: (column: string, value: unknown) => { rows = rows.filter((row) => row[column] === value); return builder },
      insert: () => { io.inserts += 1; return Promise.resolve({ data: null, error: null }) },
      maybeSingle: async () => { const result = answer(); return { data: result.data?.[0] ?? null, error: result.error } },
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(answer()).then(resolve),
    }
    return builder
  }
  return { supabaseService: { from, rpc: async (name: string, args: Row) => { io.rpc.push({ name, args }); return io.rpcResult ?? { data: 'version-1', error: null } } } }
})

import { createPlatformLegalTemplateAction, publishPlatformLegalTemplateAction } from '@/app/admin/platform/legal-templates/actions'
import { loadPublishedLegalVersion } from '@/lib/legal/publicLegalDocuments'
import { getTenantLegalDefaultStatus } from '@/lib/tenant/legalDefaults'

const COMPANY = '10000000-0000-4000-8000-000000000001'
const OVERRIDE = '10000000-0000-4000-8000-000000000002'
beforeEach(() => {
  Object.assign(io, { tables: {}, missing: [], url: '', rpc: [], rpcResult: null, inserts: 0 })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('AVT-006: reservläsningen följer samma regel som villkorspaketet', () => {
  it('ett tillägg utan standardtext räknas som saknat, inte som en egen hel text', async () => {
    io.missing = ['canonical_tenant_effective_legal_sources_v']
    io.tables.canonical_tenant_legal_overrides_v = [
      { id: OVERRIDE, company_id: COMPANY, type: 'billing_terms', version: '1', status: 'published', metadata: { legal_mode: 'addendum' } }]
    const status = await getTenantLegalDefaultStatus(COMPANY)
    expect(status.effectiveSources.find((row) => row.type === 'billing_terms')).toMatchObject({ effectiveSource: 'missing', available: false })
    expect(status.missingTypes).toContain('billing_terms')
  })
})

describe('AVT-052: en delad länk visar aldrig ett löst tillägg eller en ofärdig text', () => {
  const load = () => loadPublishedLegalVersion('bolag-a', 'terms', OVERRIDE)
  const override = (extra: Row): Row => ({
    id: OVERRIDE, company_id: COMPANY, type: 'terms', version: '1', title: 'Villkor', body: 'Bara tillägget',
    status: 'published', published_at: '2026-12-01T00:00:00Z', metadata: { legal_mode: 'replacement' }, ...extra })
  beforeEach(() => { io.tables.companies = [{ id: COMPANY, name: 'Bolag A', slug: 'bolag-a', company_slug: 'bolag-a', status: 'active', is_active: true }] })

  it('visar en hel egen text', async () => {
    io.tables.canonical_tenant_legal_overrides_v = [override({})]
    expect((await load())?.version.body).toBe('Bara tillägget')
  })
  it('visar inte ett tillägg utan sin standardtext', async () => {
    io.tables.canonical_tenant_legal_overrides_v = [override({ metadata: { legal_mode: 'addendum' } })]
    expect(await load()).toBeNull()
  })
  it('visar inte en text med fält som inte är ifyllda', async () => {
    io.tables.canonical_tenant_legal_overrides_v = [override({ body: 'Säljare är {{legal_name}}.' })]
    expect(await load()).toBeNull()
  })
})

describe('AVT-007 och 008: beskedet bygger på det som sparades', () => {
  const run = async (action: (form: FormData) => Promise<unknown>, fields: Record<string, string>) => {
    const form = new FormData()
    for (const [key, value] of Object.entries(fields)) form.set(key, value)
    await action(form).catch((error) => { if (!(error instanceof Redirect)) throw error })
    return io.url
  }
  const fields = { type: 'billing_terms', version: '4', title: 'Rubrik', body: 'Text', publish_now: 'on' }
  const stored = (status: string): Row => ({ id: 'version-1', type: 'billing_terms', version: '4', title: 'Rubrik', status })

  it('säger publicerad bara när den lagrade versionen är publicerad', async () => {
    io.tables.canonical_legal_template_versions_v = [stored('draft')]
    expect(await run(createPlatformLegalTemplateAction, fields)).toContain('error=')
    io.tables.canonical_legal_template_versions_v = [stored('published')]
    const url = await run(createPlatformLegalTemplateAction, fields)
    expect(url).toContain('success=')
    expect(url).toContain('version 4')
    expect(url).toContain('Kundernas erbjudanden får texten när de publiceras på nytt.')
  })
  it('förklarar en krock mellan två texter med samma versionsnamn', async () => {
    io.rpcResult = { data: null, error: { code: '23505', message: 'legal_template_version_conflict' } }
    expect(await run(createPlatformLegalTemplateAction, fields)).toContain('Versionen finns redan med en annan text. Ange ett nytt versionsnamn.')
  })
  it('skriver ingen egen revisionsrad vid sidan av databasens', async () => {
    io.tables.canonical_legal_template_versions_v = [stored('published')]
    await run(publishPlatformLegalTemplateAction, { id: 'version-1' })
    expect(io.url).toContain('success=')
    expect(io.inserts).toBe(0)
  })
})

describe('AVT-036: inget anrop väljer villkor utan exakt paket', () => {
  it('den gamla läsningen av senaste paketet finns inte kvar', () => {
    expect(readFileSync('lib/website/publicContracts.part-2.ts', 'utf8')).not.toContain('function listPublishedLegalVersions')
  })
})
