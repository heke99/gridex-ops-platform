import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import PreviewConflicts from '@/app/admin/ediel/actors/PreviewConflicts'

// Real admin action, XML parser, preview diff and owner planner. All I/O is local.
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  rpc: vi.fn(), run: vi.fn(), issue: vi.fn(), owners: vi.fn(),
  updateOwner: vi.fn(), insertOwner: vi.fn(),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: io.rpc,
    from(table: string) {
      if (table === 'platform_actor_import_runs') return { insert: io.run }
      if (table === 'platform_actor_import_issues') return { insert: io.issue }
      throw Error('Unexpected table: ' + table)
    },
  },
}))
vi.mock('@/lib/actor-registry/gridOwnerSupabasePort', () => ({
  createSupabaseGridOwnerPort: () => ({
    listGridOwners: io.owners, updateGridOwner: io.updateOwner, insertGridOwner: io.insertOwner,
  }),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({
  requirePlatformAdminActionAccess: async () => ({ userId: '00000000-0000-4000-8000-000000000001' }),
}))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: vi.fn() }))
vi.mock('@/lib/ediel/security/expisoftCertificateDirectory', () => ({}))

// Same registry shape as ediel-r443-xml-org-identity.test.ts. No real identifiers.
const conflicts = ['11111', '22222']
function company(id: string, routeCount = 0, owner = false) {
  const routes = ['PRODAT', 'UTILTS'].slice(0, routeCount).map(family =>
    `<EDIFACTDetails Type="${family}"><PartyId>${id}</PartyId><InterchangePartyId>${id}</InterchangePartyId>` +
    '<CommunicationAddress Type="SMTP">test@example.invalid</CommunicationAddress></EDIFACTDetails>',
  ).join('')
  return `<Company><Name>Example ${id}</Name><Identifiers><Key Type="EdielId">${id}</Key>` +
    `<Key Type="OrgNo">${owner ? '123456-7890' : '123456-7891'}</Key></Identifiers>` +
    (owner ? '<Roles><Role>Netowner</Role></Roles>' : '<Roles><Role>PowerSupplier</Role></Roles>') + routes + '</Company>'
}
const xml = '<Market Code="EL" Country="SE">' +
  Array.from({ length: 205 }, (_, i) => company(String(40000 + i))).join('') +
  company(conflicts[0], 2) + company(conflicts[1]) + company('33333', 2, true) + '</Market>'

beforeEach(() => {
  vi.resetAllMocks()
  io.owners.mockResolvedValue([])
  io.rpc.mockImplementation(async (name: string) => {
    if (name === 'ediel_read_actor_registry_batch_v1') return { data: null }
    if (name !== 'ediel_read_registry_preview_snapshot_v1') throw Error('Unexpected RPC: ' + name)
    const actors = conflicts.map(edielId => ({
      actorId: 'legal-' + edielId, edielId, orgNumber: '223456-7890',
      roles: [], routes: [], market: 'EL', name: 'Example ' + edielId,
    }))
    return { data: { snapshotHash: 'a'.repeat(64), actors } }
  })
  io.run.mockImplementation(() => ({
    select: () => ({ single: async () => ({ data: { id: 'preview' } }) }),
  }))
  io.issue.mockResolvedValue({ error: null })
})

it.each(['preview', 'apply'])('prioritizes both late identity conflicts without applying any data in %s', async mode => {
  const { importPlatformActorsAction } = await import('@/app/admin/ediel/actors/actions')
  const form = new FormData()
  form.set('actorImportFile', new File([xml], 'companies.xml'))
  form.set('importMode', mode)
  form.set('syncGridOwners', 'on')
  form.set('confirmApply', 'IMPORTERA')
  if (mode === 'apply') await expect(importPlatformActorsAction(form)).rejects.toThrow('konflikt')
  else await importPlatformActorsAction(form)

  expect(io.rpc.mock.calls.map(([name]) => name)).not.toContain('ediel_apply_actor_registry_v1')
  expect(io.updateOwner).not.toHaveBeenCalled()
  expect(io.insertOwner).not.toHaveBeenCalled()
  expect(io.run).toHaveBeenCalledTimes(1)
  expect(io.rpc.mock.calls.filter(([name]) => name === 'ediel_read_registry_preview_snapshot_v1')).toHaveLength(1)
  const run = io.run.mock.calls[0][0]
  expect(run.metadata.nextStep).not.toContain('IMPORTERA')
  expect(run).toMatchObject({
    safe: false, records_upserted: 0, records_seen: 208,
    metadata: { mode: 'preview', preview: { conflicts: 2, routesSeen: 4, gridOwners: 1 } },
  })
  if (mode === 'preview') expect(run.metadata.gridOwnerPlan.creates).toMatchObject([{ edielId: '33333' }])
  type Diagnostic = { issueType: string; metadata?: { edielId?: string } }
  const log: Diagnostic[] = run.error_log
  expect(log.filter(d => d.issueType === 'actor_registry_declared_route_source_required')).toHaveLength(206)
  expect(log.filter(d => d.issueType === 'identifier_conflict').map(d => d.metadata?.edielId).sort()).toEqual(conflicts)

  // The full audit remains on the run. The separate, bounded list is read newest first.
  const stored = io.issue.mock.calls.flatMap(([value]) => Array.isArray(value) ? value : [value])
  expect(stored).toHaveLength(200)
  const saved = stored.filter(row => row.issue_type === 'identifier_conflict')
  expect(saved.map(row => row.metadata.edielId).sort()).toEqual(conflicts)
  for (const row of saved) {
    expect(row).toMatchObject({ import_run_id: 'preview', severity: 'blocking', status: 'open', metadata: { previewOnly: true } })
    expect(stored.slice(-6)).toContain(row)
  }
})

const conflict = (edielId: string) => ({
  issueType: 'identifier_conflict', severity: 'blocking', recordName: 'Example <demo>',
  metadata: { edielId, actorIds: ['internal-id'] },
})
const metadata = { mode: 'preview', preview: { issues: [
  ...Array.from({ length: 205 }, () => ({ issueType: 'missing_route', recordName: 'unrelated' })),
  conflict('11111'), conflict('22222'),
] } }
function render(data: unknown) {
  return renderToStaticMarkup(React.createElement(PreviewConflicts, { metadata: data }))
}
it('shows both late conflicts from this preview without internal metadata or unrelated issues', () => {
  const html = render(metadata)
  expect(html).toContain('Importen är spärrad')
  expect(html).toContain('11111')
  expect(html).toContain('22222')
  expect(html).toContain('Example &lt;demo&gt;')
  expect(html).not.toContain('internal-id')
  expect(html).not.toContain('unrelated')
})
it('does not present malformed data or another mode as a blocked preview', () => {
  for (const data of [null, {}, { ...metadata, mode: 'apply' }, { mode: 'preview', preview: { issues: [null, 1, {}] } }])
    expect(render(data)).toBe('')
})

it('rechecks current legal ownership before syncing grid owners on replay of an old XML batch', async () => {
  const { importPlatformActorsAction } = await import('@/app/admin/ediel/actors/actions')
  io.rpc.mockResolvedValueOnce({ data: {
    importRunId: 'old', uiRunId: 'old-ui', totalRecords: 208, created: 208, updated: 0,
    unchanged: 0, conflicts: 0, errors: 0, routeIds: ['route'], activation: 'held', reusedExistingRun: true,
  }, error: null })
  const form = new FormData()
  form.set('actorImportFile', new File([xml], 'companies.xml'))
  form.set('importMode', 'apply')
  form.set('syncGridOwners', 'on')
  form.set('confirmApply', 'IMPORTERA')
  await expect(importPlatformActorsAction(form)).rejects.toThrow('konflikt')
  expect(io.rpc.mock.calls.map(([name]) => name)).toEqual([
    'ediel_read_actor_registry_batch_v1', 'ediel_read_registry_preview_snapshot_v1',
  ])
  expect(io.run.mock.calls[0][0]).toMatchObject({ safe: false, records_upserted: 0 })
  expect(io.owners).not.toHaveBeenCalled()
  expect(io.updateOwner).not.toHaveBeenCalled()
  expect(io.insertOwner).not.toHaveBeenCalled()
})
