import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ports = vi.hoisted(() => ({
  insertFailure: vi.fn(),
  rpc: vi.fn(), qualify: vi.fn(), mailboxes: vi.fn(),
  processMessage: vi.fn(),
  diagnosticMessageIds: vi.fn(),
  history: [] as Array<Record<string, unknown>>,
}))

vi.mock('@/lib/inbound-mail/readyDurableE66', () => ({ readyNextDurableE66: async () => ({ state: 'idle' }) }))
vi.mock('@/lib/inbound-mail/normalizeDurableE66', () => ({ normalizeNextDurableE66: async () => ({ state: 'idle' }) }))
vi.mock('@/lib/inbound-mail/draftDurableE66Aperak', () => ({ draftNextDurableE66Aperak: async () => ({ state: 'idle' }) }))
vi.mock('@/lib/inbound-mail/runMixedDurableE66', () => ({ runNextMixedDurableE66: async () => ({ state: 'idle' }) }))
vi.mock('@/lib/inbound-mail/qualifyDurableE66', () => ({ qualifyNextDurableE66: ports.qualify }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: ports.rpc,
    from(table: string) {
      const query = {
        select: () => query,
        eq: () => query,
        or: () => query,
        order: () => query,
        limit: () => query,
        then: (resolve: (read: { data: unknown[]; count: number; error: null }) => unknown) =>
          Promise.resolve({ data: table === 'ediel_inbound_poll_runs' ? ports.history : [], count: 0, error: null }).then(resolve),
        insert: async (row: Record<string, unknown>) => {
          expect(table).toBe('ediel_inbound_poll_runs')
          if (ports.insertFailure()) return { error: { message: "sensitive-details" } }
          ports.history.push({ ...row, id: 'synthetic-run' })
          return { error: null }
        },
      }
      return query
    },
  },
}))
vi.mock('@/lib/inbound-mail/edielMailboxPoller.part-1', async original => ({
  ...await original<typeof import('@/lib/inbound-mail/edielMailboxPoller.part-1')>(),
  listConfiguredEdielMailboxes: ports.mailboxes,
  selectDueEdielMailboxes: () => ({ selected: [], due: [], skippedLocked: [], skippedNotDue: [] }),
}))
vi.mock('@/lib/inbound-mail/edielMailboxPoller.part-2', async original => ({
  ...await original<typeof import('@/lib/inbound-mail/edielMailboxPoller.part-2')>(),
  processQueuedInboundProcessingJobs: async () => ({ processed: 0, failed: 0 }),
  listRecentParsedInboundEmailIds: async () => ['local-fixture-email'],
  ensureDiagnosticEdielMessagesForInboundEmails: ports.diagnosticMessageIds,
}))
vi.mock('@/lib/ediel/flows/inboundProcessing', () => ({ processInboundEdielMessage: ports.processMessage }))
vi.mock('@/lib/inbound-mail/inboundOverdueMonitor', () => ({ createInboundOverdueTasks: async () => 0 }))
vi.mock('@/lib/customer-operations/automation', () => ({ processCustomerOperationJobs: async () => null }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: async () => ({ email: 'fixture@example.invalid' }) }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/app/admin/inbound-mail/actions', () => ({
  deactivateSharedMailboxProfileAction: vi.fn(),
  deleteSharedMailboxProfileAction: vi.fn(),
  processInboundMailQueueAction: vi.fn(),
  runInboundMailEngineAction: vi.fn(),
  saveSharedMailboxProfileAction: vi.fn(),
}))

import InboundMailPage from '@/app/admin/inbound-mail/page'
import { runInboundEdielMailEngine } from '@/lib/inbound-mail/edielMailboxPoller'

const actorUserId = '00000000-0000-4000-8000-000000000001'
const heldId = '00000000-0000-4000-8000-000000000002'
const acceptedId = '00000000-0000-4000-8000-000000000003'
const errorId = '00000000-0000-4000-8000-000000000004'
const accepted = { id: acceptedId, message_family: 'CONTRL', tenant_resolution_status: 'tenant_resolved', processing_status: 'processed' }
const run = () => runInboundEdielMailEngine({ actorUserId, environment: 'test', allowMissingMailboxConfig: true, createDiagnosticMessagesForUnresolved: true })

beforeEach(() => {
  ports.history.length = 0
  ports.mailboxes.mockReset().mockResolvedValue([])
  ports.insertFailure.mockReset()
  ports.rpc.mockReset()
  ports.qualify.mockReset()
  ports.processMessage.mockReset()
  ports.diagnosticMessageIds.mockReset()
  vi.stubGlobal('React', React)
})
afterEach(() => vi.unstubAllGlobals())

describe('inbound Ediel routing outcomes in poll history', () => {
  it('reports a routing hold with the source ID while counting a qualified ACK', async () => {
    ports.diagnosticMessageIds.mockResolvedValue([heldId, acceptedId])
    ports.processMessage.mockImplementation(async ({ edielMessageId }) => edielMessageId === heldId ? {
      id: heldId,
      message_family: 'CONTRL',
      tenant_resolution_status: 'tenant_not_found',
      business_match_status: 'business_blocked',
      processing_status: 'routing_unresolved',
    } : accepted)

    const result = await run()
    const warning = `${heldId}: routing_unresolved`
    const summary = { autoProcessedEdielMessages: 1, autoProcessErrors: [warning] }
    expect(ports.processMessage.mock.calls).toEqual([[{ actorUserId, edielMessageId: heldId }], [{ actorUserId, edielMessageId: acceptedId }]])
    expect(result.debug).toMatchObject(summary)
    expect(result.failedJobs).toBe(0)
    expect(ports.history).toEqual([expect.objectContaining({ status: 'warning', environment: 'test', failed_jobs: 0,
      metadata: expect.objectContaining({ ...summary, edielMessageIds: [heldId, acceptedId] }),
    })])

    const historyPage = renderToStaticMarkup(await InboundMailPage())
    expect(historyPage).toContain('>warning</td>')
    expect(historyPage).toMatch(/Auto-processfel:\s*1/)
    expect(historyPage).not.toContain('Inga poll-körningar loggade ännu.')
  })

  it('keeps the accepted result and genuine exception in their existing categories', async () => {
    ports.diagnosticMessageIds.mockResolvedValueOnce([acceptedId]).mockResolvedValueOnce([errorId])
    ports.processMessage.mockResolvedValueOnce(accepted).mockRejectedValueOnce(new Error('fixture_read_unavailable'))

    await expect(run()).resolves.toMatchObject({ debug: { autoProcessedEdielMessages: 1, autoProcessErrors: [] } })
    await expect(run()).resolves.toMatchObject({ debug: { autoProcessedEdielMessages: 0, autoProcessErrors: [`${errorId}: fixture_read_unavailable`] } })
    expect(ports.history.map(row => row.status)).toEqual(['success', 'warning'])
  })
})

describe('durable E66 peak review in platform history', () => {
  const companyId = '00000000-0000-4000-8000-000000000005'
  const resume = () => runInboundEdielMailEngine({
    actorUserId, companyId, environment: 'test', allowTestEnvironmentBusinessEffects: true,
    createDiagnosticMessagesForUnresolved: true, resumeDurableE66: true,
  })
  beforeEach(() => {
    const scopes = [6, 7, 8, 9].map(n => ({ companyId, mailboxId: `00000000-0000-4000-8000-00000000000${n}` }))
    ports.mailboxes.mockResolvedValue(scopes.map(({ mailboxId }) => ({ id: mailboxId, environment: 'test' })))
    ports.diagnosticMessageIds.mockResolvedValue([heldId])
    ports.rpc.mockImplementation(async name => {
      if (name === 'gridex_prepare_e66_scheduler_v1') return { data: { scopes, ownedSources: [heldId] }, error: null }
      if (name === 'gridex_drain_sealed_e66_request_v1') return { data: null, error: null }
      throw new Error(name)
    })
  })

  it('distinguishes held and saved energy without retry, legacy processing or leaking meter IDs', async () => {
    const states = ['missing_peak_review', 'peak_energy_review', 'separate_peak_review', 'separate_energy_review']
    for (const state of states) ports.qualify.mockResolvedValueOnce({ state, sourceId: heldId,
      ...(state === 'separate_energy_review' ? { meterValueId: errorId } : {}) })
    const result = await resume()
    expect(ports.qualify).toHaveBeenCalledTimes(4)
    expect(ports.processMessage).not.toHaveBeenCalled()
    expect(result.debug.autoProcessErrors).toEqual([])
    expect(ports.history).toMatchObject([{ status: 'warning', failed_jobs: 0, metadata: {
      e66QualificationReviews: { missing_peak_review: 1, peak_energy_review: 1, separate_peak_review: 1, separate_energy_review: 1 },
    } }])
    expect(JSON.stringify(ports.history)).not.toContain(errorId)
    const html = renderToStaticMarkup(await InboundMailPage())
    for (const label of ['Maxeffekt saknas', 'Maxeffekt och energi i samma transaktion',
      'Separat energi kvarhållen', 'Separat energi sparad']) expect(html).toContain(label + ': 1')
    expect(html).not.toContain('Auto-processfel')
  })

  it('distinguishes E73, SG11 and mixed reviews from peak reviews in the same poll', async () => {
    for (const state of ['request_review', 'sg11_format_review', 'mixed_prelinked_review', 'missing_peak_review']) {
      ports.qualify.mockResolvedValueOnce({ state, sourceId: heldId })
    }
    const result = await resume()
    expect(result.debug.autoProcessErrors).toEqual([])
    expect(ports.processMessage).not.toHaveBeenCalled()
    expect(ports.history).toMatchObject([{ status: 'warning', failed_jobs: 0, metadata: {
      e66QualificationReviews: { request_review: 1, sg11_format_review: 1, mixed_prelinked_review: 1, missing_peak_review: 1 },
    } }])
    const html = renderToStaticMarkup(await InboundMailPage())
    for (const label of ['Kontrollera kopplingen till E73-begäran', 'DTM+597 är inte tillåten för mängdtypen i SG11',
      'Blandat meddelande med tidigare koppling', 'Maxeffekt saknas']) expect(html).toContain(label + ': 1')
  })

  it('reports an E73 hold independently of terminal rejections and qualification errors', async () => {
    ports.qualify.mockResolvedValue({ state: 'idle' })
    for (let i = 0; i < 2; i++) {
      for (const state of ['technical_rejected', 'registration_rejected', 'mixed_qualified', i ? 'request_review' : 'qualified']) {
        ports.qualify.mockResolvedValueOnce({ state, sourceId: heldId })
      }
      await resume()
    }
    ports.qualify.mockRejectedValueOnce(new Error('e66_sg11_format_review_receipt_invalid'))
    await resume()
    expect(ports.history.map(row => row.status)).toEqual(['success', 'warning', 'warning'])
    expect(ports.history[0].metadata).not.toHaveProperty('e66QualificationReviews')
    expect(ports.history[1].metadata).toMatchObject({ e66QualificationReviews: { request_review: 1 }, autoProcessErrors: [] })
    expect(ports.history[2].metadata).not.toHaveProperty('e66QualificationReviews')
    expect(ports.history[2].metadata).toMatchObject({ autoProcessErrors: ['qualification: e66_sg11_format_review_receipt_invalid'] })
    expect(ports.processMessage).not.toHaveBeenCalled()
    const html = renderToStaticMarkup(await InboundMailPage())
    expect(html).toContain('Kontrollera kopplingen till E73-begäran: 1')
    expect(html).not.toContain('Maxeffekt saknas')
    expect(html).not.toContain('DTM+597')
  })

  it('continues to display earlier peak-only history', async () => {
    ports.history.push({ id: 'old', metadata: { e66PeakReviews: { separate_energy_review: 1 } } })
    expect(renderToStaticMarkup(await InboundMailPage())).toContain('Separat energi sparad: 1')
  })

  it('counts repeated outcomes per run and ignores malformed historical counts', async () => {
    ports.qualify.mockResolvedValue({ state: 'idle' })
    for (let i = 0; i < 2; i++) ports.qualify.mockResolvedValueOnce({ state: 'missing_peak_review', sourceId: heldId })
    await resume()
    await resume()
    expect(ports.history.map(row => row.status)).toEqual(['warning', 'success'])
    expect(ports.history[0].metadata).toMatchObject({ e66QualificationReviews: { missing_peak_review: 2 } })
    expect(ports.history[1].metadata).not.toHaveProperty('e66QualificationReviews')
    ports.history[1].metadata = { e66QualificationReviews: { missing_peak_review: 'bad', separate_peak_review: -1, unknown: 1 } }
    const html = renderToStaticMarkup(await InboundMailPage())
    expect(html.match(/Maxeffekt saknas/g)).toHaveLength(1)
    expect(html).toContain('Maxeffekt saknas: 2')
    expect(html).not.toContain('Separat energi kvarhållen')
  })

  it('does not display impossible totals across the four scheduled scopes', async () => {
    ports.history.push({ id: 'old', metadata: { e66QualificationReviews: { missing_peak_review: 3, separate_energy_review: 2 } } })
    expect(renderToStaticMarkup(await InboundMailPage())).not.toContain('Maxeffekt saknas')
  })

  it.each(['returned', 'thrown'])('signals a %s history failure without logging database details or replaying work', async mode => {
    ports.qualify.mockResolvedValue({ state: 'idle' })
    ports.insertFailure.mockImplementationOnce(() => {
      if (mode === 'thrown') throw new Error('sensitive-details')
      return true
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await expect(resume()).resolves.toMatchObject({ failedJobs: 0 })
      expect(warn).toHaveBeenCalledWith('[inbound-mail] Kunde inte spara körhistorik')
      expect(JSON.stringify(warn.mock.calls)).not.toContain('sensitive-details')
      expect(ports.qualify).toHaveBeenCalledTimes(4)
      expect(ports.history).toEqual([])
    } finally {
      warn.mockRestore()
    }
  })
})
