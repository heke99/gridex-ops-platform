import { readFileSync } from 'node:fs'
import * as entry from '@/app/admin/ediel/actors/reviewEntry'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ActorRegistryImportPanel from '@/components/admin/masterdata/ActorRegistryImportPanel'
import ReviewPage from '@/app/admin/ediel/actors/review/page'
import { importActorRegistryXmlAction } from '@/app/admin/network-owners/actions'
import { importSupplementaryActorFile } from '@/app/admin/ediel/actors/reviewEntry'

const isolated = vi.hoisted(() => ({
  roles: ['super_admin'],
  read: vi.fn(),
  rpc: vi.fn(),
  archive: vi.fn(),
  supplement: vi.fn(),
  previousImport: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: isolated.rpc } }))
vi.mock('@/lib/admin/guards', () => ({
  requirePlatformAdminAccess: async () => ({ userId: 'synthetic-admin', roles: isolated.roles }),
  requirePlatformAdminActionAccess: async () => ({ userId: 'synthetic-admin', roles: isolated.roles }),
}))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw new Error('redirect ' + url) },
  unstable_rethrow: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/actor-registry/registryReviewArchive', () => ({
  readReview: isolated.read, archiveReview: isolated.archive, maxReviewBytes: 512, approveReviewedFile: vi.fn(),
}))
vi.mock('@/app/admin/ediel/actors/actions', () => ({ importPlatformActorsAction: isolated.supplement, verifyImportedGridOwnersAction: isolated.previousImport }))
vi.mock('@/lib/supabase/server', () => ({}))
vi.mock('@/lib/masterdata/db', () => ({}))
vi.mock('@/lib/grid-owners/verification', () => ({}))
vi.mock('@/lib/ediel/certificates/actorCertificateRefresh', () => ({}))
vi.mock('@/lib/masterdata/validators', () => ({}))
const source = '<Companies/>'
function upload(name: string, value: string, key = 'actorImportFile') {
  const form = new FormData()
  form.set(key, new File([value], name))
  form.set('format', 'auto')
  form.set('confirmApply', 'IMPORTERA')
  form.set('importMode', 'apply')
  return form
}
afterEach(() => {
  isolated.roles = ['super_admin']
  vi.resetAllMocks()
})
describe('XML entry points', () => {
  it('keeps the legacy XML apply function out of the public Server Actions', () => {
    const source = readFileSync('app/admin/ediel/actors/actions.ts', 'utf8')
    expect(source).not.toMatch(/['"]use server['"]/)
    expect(source).toContain('export async function importPlatformActorsAction(')
    expect(Object.keys(entry).sort()).toEqual([
      'importSupplementaryActorFile', 'resolvePlatformActorImportIssueAction', 'saveEdielPartyRegistryEntryAction',
      'verifyImportedGridOwnersAction', 'verifyPlatformActorForCustomerFlowAction',
    ])
  })
  it.each(['platform_admin', 'company_admin', 'operations_agent'])('blocks %s before looking up a private preview', async role => {
    isolated.roles = [role]
    await expect(ReviewPage({ searchParams: Promise.resolve({ preview: 'private' }) })).rejects.toThrow('redirect /no-access?konto=superadmin')
    expect(isolated.read).not.toHaveBeenCalled()
    expect(isolated.rpc).not.toHaveBeenCalled()
  })
  it('lets a superadmin open the upload form without creating a copy or starting an import', async () => {
    const html = renderToStaticMarkup(await ReviewPage({ searchParams: Promise.resolve({}) }))
    expect(html).toContain('Spara och jämför')
    expect(isolated.read).not.toHaveBeenCalled()
    expect(isolated.rpc).not.toHaveBeenCalled()
    expect(isolated.archive).not.toHaveBeenCalled()
    expect(isolated.supplement).not.toHaveBeenCalled()
  })
  it.each([true, false])('keeps history and links only authorized readers to private review (%s)', canReview => {
    const run = { id: 'old', source_filename: 'history.xml', status: 'completed', total_records: 1,
      created_count: 1, updated_count: 0, unchanged_count: 0, conflict_count: 0, error_count: 0,
      started_at: null, finished_at: null }
    const html = renderToStaticMarkup(createElement(ActorRegistryImportPanel, { canReview, importRuns: [run] }))
    expect(html).toContain('history.xml')
    expect(html.includes('href="/admin/ediel/actors/review"')).toBe(canReview)
    expect(html).not.toContain('<form')
    expect(html).not.toContain('force_reprocess')
  })
  it('treats a replay of the former network owner form as a private preview only', async () => {
    const form = upload('companies.xml', source, 'actor_registry_xml')
    form.set('force_reprocess', 'on')
    form.set('actorUserId', 'other')
    isolated.archive.mockResolvedValueOnce('private-copy')
    await expect(importActorRegistryXmlAction(form)).rejects.toThrow('redirect /admin/ediel/actors/review?preview=private-copy')
    expect(isolated.archive).toHaveBeenCalledExactlyOnceWith('synthetic-admin', Buffer.from(source))
    expect(isolated.supplement).not.toHaveBeenCalled()
  })
  it('refuses two files submitted from an old page', async () => {
    const form = upload('one.xml', source, 'actor_registry_xml')
    form.append('actor_registry_xml', new File([source], 'two.xml'))
    await expect(importActorRegistryXmlAction(form)).rejects.toThrow('review?error=file')
    expect(isolated.archive).not.toHaveBeenCalled()
  })
  it('does not fall back to applying when archiving fails', async () => {
    isolated.archive.mockRejectedValueOnce(new Error('private'))
    await expect(importActorRegistryXmlAction(upload('file.xml', source, 'actor_registry_xml'))).rejects.toThrow('review?error=archive')
    expect(isolated.supplement).not.toHaveBeenCalled()
  })
  it.each(['company_admin', 'platform_admin'])('checks the actual role on both paths for %s', async role => {
    isolated.roles = [role]
    await expect(importActorRegistryXmlAction(upload('file.xml', source, 'actor_registry_xml'))).rejects.toThrow('redirect /admin/ediel/actors')
    await expect(importSupplementaryActorFile(upload('file.txt', 'data'))).rejects.toThrow('superadmin')
    expect(isolated.archive).not.toHaveBeenCalled()
    expect(isolated.supplement).not.toHaveBeenCalled()
  })
  it.each(['companies.xml', 'companies.txt', 'companies.csv'])('blocks XML disguised as %s', async name => {
    await expect(importSupplementaryActorFile(upload(name, '\uFEFF  \n' + source))).rejects.toThrow('XML')
    expect(isolated.supplement).not.toHaveBeenCalled()
  })
  it('rejects duplicate parameters and conflicting file types', async () => {
    for (const key of ['format', 'actorImportFile']) {
      const form = upload('supplement.txt', 'data')
      form.append(key, 'csv')
      await expect(importSupplementaryActorFile(form)).rejects.toThrow()
    }
    const form = upload('supplement.csv', 'data')
    form.set('format', 'xml')
    await expect(importSupplementaryActorFile(form)).rejects.toThrow('XML')
    expect(isolated.supplement).not.toHaveBeenCalled()
  })
  it.each(['txt', 'csv'])('keeps the existing %s parser and confirmation flow', async type => {
    const form = upload('file.' + type, 'synthetic')
    await importSupplementaryActorFile(form)
    expect(isolated.supplement).toHaveBeenCalledExactlyOnceWith(form)
    expect(isolated.archive).not.toHaveBeenCalled()
  })
})

describe('historical owner imports', () => {
  it.each([['apply'], ['preview', 'apply'], ['apply', 'preview'], []])('never delegates a historical decision (%s)', async (...modes: string[]) => {
    const form = new FormData()
    for (const mode of modes) form.append('mode', mode)
    form.set('uiRunId', '00000000-0000-4000-8000-000000000022')
    form.set('previewDigest', 'a'.repeat(64))
    form.set('confirmOwners', 'GODKÄNN')
    const state = await entry.verifyImportedGridOwnersAction({}, form)
    expect(state.error).toContain('historik')
    expect(isolated.previousImport).not.toHaveBeenCalled()
  })
  it('only delegates an explicit preview, without confirmations, prior client state or hidden fields', async () => {
    const form = new FormData()
    form.set('uiRunId', '00000000-0000-4000-8000-000000000022')
    form.set('mode', 'preview')
    form.set('actorUserId', 'other')
    isolated.previousImport.mockResolvedValueOnce({ error: 'historical read' })
    expect(await entry.verifyImportedGridOwnersAction({error:'client'}, form)).toEqual({error:'historical read'})
    expect(isolated.previousImport).toHaveBeenCalledTimes(1)
    const [state, safe] = isolated.previousImport.mock.calls[0]
    expect(state).toEqual({})
    expect(Object.fromEntries(safe)).toEqual({ mode:'preview', uiRunId:form.get('uiRunId') })
    for (const key of ['confirmOwners', 'previewDigest', 'uiRunId']) {
      const bad = new FormData()
      for (const [k,v] of form.entries()) bad.append(k,v)
      bad.append(key, 'extra')
      expect((await entry.verifyImportedGridOwnersAction({}, bad)).error).toContain('historik')
    }
    expect(isolated.previousImport).toHaveBeenCalledTimes(1)
  })
  it('marks the old source as history without a submit path for approval', async () => {
    const {default:History} = await import('@/app/admin/ediel/actors/ImportedGridOwners')
    const html = renderToStaticMarkup(createElement(History,{uiRunId:'run',filename:'old.xml',date:'2025-01-03'}))
    expect(html).toContain('Importhistorik')
    expect(html).toContain('old.xml')
    expect(html).toContain('kan inte godkännas')
    expect(html).not.toContain('value="apply"')
    expect(readFileSync('app/admin/ediel/actors/ImportedGridOwners.tsx','utf8')).not.toMatch(/confirmOwners|value="apply"/)
  })
})
