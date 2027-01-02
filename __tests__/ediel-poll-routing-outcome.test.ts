import React from 'react'
import { NextRequest } from 'next/server'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ports = vi.hoisted(() => ({
  insertFailure: vi.fn(), queue: vi.fn(),
  rpc: vi.fn(), qualify: vi.fn(), mailboxes: vi.fn(),
  processMessage: vi.fn(),
  diagnosticMessageIds: vi.fn(),
  poll: vi.fn(),
  recent: vi.fn(),
  originalMail: vi.fn(),
  selected: [] as Array<{id: string; environment: string; company_id: string | null}>,
  history: [] as Array<Record<string, unknown>>,
}))

vi.mock('@/lib/ediel/automationActor', () => ({ resolveConfiguredEdielAutomationActorId: async () => actorUserId }))
vi.mock('@/lib/inbound-mail/readyDurableE66', () => ({ readyNextDurableE66: async () => ({ state: 'idle' }) }))
vi.mock('@/lib/inbound-mail/normalizeDurableE66', () => ({ normalizeNextDurableE66: async () => ({ state: 'idle' }) }))
vi.mock('@/lib/inbound-mail/draftDurableE66Aperak', () => ({ draftNextDurableE66Aperak: async () => ({ state: 'idle' }) }))
vi.mock('@/lib/inbound-mail/runMixedDurableE66', () => ({ runNextMixedDurableE66: async () => ({ state: 'idle' }) }))
vi.mock('@/lib/inbound-mail/qualifyDurableE66', () => ({ qualifyNextDurableE66: ports.qualify }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: ports.rpc,
    from(table: string) {
      if (table === 'inbound_email_messages' && ports.originalMail.getMockImplementation()) return ports.originalMail()
      if (table === 'inbound_ediel_parse_results' && ports.recent.getMockImplementation()) return ports.recent()
      const query = {
        select: () => query,
        eq: () => query,
        not: () => query,
        lte: () => query,
        is: () => query,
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
  selectDueEdielMailboxes: () => ({ selected: ports.selected, due: ports.selected, skippedLocked: [], skippedNotDue: [] }),
}))
vi.mock('@/lib/inbound-mail/edielMailboxPoller.part-2', async original => ({
  ...await original<typeof import('@/lib/inbound-mail/edielMailboxPoller.part-2')>(),
  processQueuedInboundProcessingJobs: ports.queue,
  pollEdielMailbox: ports.poll,
  ensureDiagnosticEdielMessagesForInboundEmails: ports.diagnosticMessageIds,
  listSplitPartEdielMessageIds: async () => [],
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

import { GET as pollCron } from '@/app/api/internal/inbound-mail/cron/route'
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
  ports.selected.length = 0
  ports.poll.mockReset()
  ports.queue.mockReset().mockResolvedValue({ processed: 0, failed: 0 })
  ports.recent.mockReset()
  ports.originalMail.mockReset()
  ports.mailboxes.mockReset().mockResolvedValue([])
  ports.insertFailure.mockReset()
  ports.rpc.mockReset()
  ports.qualify.mockReset()
  ports.processMessage.mockReset()
  ports.diagnosticMessageIds.mockReset()
  vi.stubGlobal('React', React)
})
afterEach(() => vi.unstubAllGlobals())

describe('scheduled test mailbox with no active shared configuration', () => {
  const path = '/api/internal/inbound-mail/cron?environment=test'
  const poll = () => pollCron(new NextRequest('https://unit.invalid' + path, {
    headers: { authorization: 'Bearer fixture-cron', 'user-agent': 'vercel-cron/1.0' },
  }))
  beforeEach(() => {
    vi.stubEnv('CRON_SECRET', 'fixture-cron')
    ports.rpc.mockResolvedValue({ data: [], error: null })
    ports.mailboxes.mockImplementation(async ({ onTestMailboxAbsent }) => {
      onTestMailboxAbsent?.()
      return []
    })
  })
  afterEach(() => vi.unstubAllEnvs())

  it('records a healthy receipt and renders disabled polling, without polling or skipping queued work', async () => {
    const response = await poll()
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, mailboxStatus: 'disabled', reason: 'test_mailbox_not_configured',
      result: { configuredMailboxes: 0, debug: { mailboxStatus: 'disabled', configurationError: null } } })
    expect(ports.queue).toHaveBeenCalledTimes(1)
    expect(ports.poll).not.toHaveBeenCalled()
    expect(ports.rpc).toHaveBeenCalledWith('gridex_record_scheduled_outcome_v1', expect.objectContaining({ p_job: path, p_ok: true }))
    const html = renderToStaticMarkup(await InboundMailPage())
    expect(html).toContain('>Avstängd</td>')
    expect(html).toContain('Det saknas en aktiv delad testbrevlåda.')
    expect(html).not.toContain('Inställningarna kunde inte användas')
  })

  it('still alerts for an empty selection when absence was not proven', async () => {
    ports.mailboxes.mockResolvedValueOnce([])
    const body = await (await poll()).json()
    expect(body.mailboxStatus).toBeUndefined()
    expect(body.result.debug.configurationError).toBeTruthy()
    expect(ports.rpc).toHaveBeenCalledWith('gridex_record_scheduled_outcome_v1', expect.objectContaining({ p_job: path, p_ok: false }))
  })

  it('does not mask a queue failure when mailbox polling is disabled', async () => {
    ports.queue.mockResolvedValueOnce({ processed: 0, failed: 1 })
    await poll()
    expect(ports.rpc).toHaveBeenCalledWith('gridex_record_scheduled_outcome_v1', expect.objectContaining({ p_job: path, p_ok: false }))
    expect(renderToStaticMarkup(await InboundMailPage())).toContain('>Varning</td>')
  })
})

describe('inbound Ediel routing outcomes in poll history', () => {
  it('reports a mail whose case could not be saved and still processes the others', async () => {
    ports.diagnosticMessageIds.mockImplementation(async (_ids, _history, onFailure) => {
      onFailure(`${errorId}: unreadable_mail_case_not_saved`)
      return [acceptedId]
    })
    ports.processMessage.mockResolvedValue(accepted)
    const result = await run()
    expect(result.debug).toMatchObject({ autoProcessedEdielMessages: 1, autoProcessErrors: [`${errorId}: unreadable_mail_case_not_saved`] })
    expect(ports.history).toEqual([expect.objectContaining({ status: 'warning' })])
  })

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
    expect(historyPage).toContain('>Varning</td>')
    expect(historyPage).toMatch(/Fel vid automatisk behandling:\s*1/)
    expect(historyPage).not.toContain('Inga hämtningar har registrerats ännu.')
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
    // Each run asks for work, and asks again after the round. By then every file has had its turn.
    let asked = 0
    ports.rpc.mockImplementation(async name => {
      if (name === 'gridex_prepare_e66_scheduler_v1') return { data: { scopes: asked++ % 2 === 0 ? scopes : [], ownedSources: [heldId] }, error: null }
      if (name === 'gridex_drain_sealed_e66_request_v1') return { data: null, error: null }
      if (name === 'gridex_set_e66_stop_v1') return { data: null, error: null }
      if (name === 'gridex_e66_without_contrl_v1') return { data: [], error: null }
      if (name === 'gridex_e66_waiting_replies_v1') return { data: [], error: null }
      if (name === 'gridex_pending_e66_replies_v1') return { data: [], error: null }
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
    expect(html).not.toContain('Fel vid automatisk behandling')
  })

  it('shows a confirmed large-file case as a review without an engine failure', async () => {
    ports.qualify.mockResolvedValue({ state: 'idle' }).mockResolvedValueOnce({ state: 'file_size_review', sourceId: heldId })
    const result = await resume()
    expect(result.debug.autoProcessErrors).toEqual([])
    expect(ports.history).toMatchObject([{ status: 'warning', failed_jobs: 0, metadata: {
      e66QualificationReviews: { file_size_review: 1 },
    } }])
    const html = renderToStaticMarkup(await InboundMailPage())
    expect(html).toContain('E66-filer över 1 MB som behöver delas upp: 1')
    expect(html).not.toContain('Fel vid automatisk behandling')
  })

  it('includes reviews from later rounds and checks the recorded total', async () => {
    const original = ports.rpc.getMockImplementation()!
    let round = 0
    const scopes = [6, 7, 8, 9].map(n => ({ companyId, mailboxId: `00000000-0000-4000-8000-00000000000${n}` }))
    ports.rpc.mockImplementation(async (name, ...args) => name === 'gridex_prepare_e66_scheduler_v1'
      ? { data: { scopes: ++round <= 2 ? scopes : [], ownedSources: [heldId] }, error: null }
      : original(name, ...args))
    ports.qualify.mockResolvedValue({ state: 'request_review', sourceId: heldId })
      .mockResolvedValueOnce({ state: 'file_size_review', sourceId: heldId })
    await resume()
    expect(ports.history[0].metadata).toMatchObject({
      e66QualificationReviews: { request_review: 7, file_size_review: 1 }, e66QualificationReviewCount: 8,
    })
    const html = renderToStaticMarkup(await InboundMailPage())
    expect(html).toContain('Kontrollera kopplingen till E73-begäran: 7')
    expect(html).toContain('E66-filer över 1 MB som behöver delas upp: 1')
    ports.history[0].metadata = { e66QualificationReviews: { request_review: 7 }, e66QualificationReviewCount: 8 }
    expect(renderToStaticMarkup(await InboundMailPage())).not.toContain('Kontrollera kopplingen till E73-begäran')
  })

  it('shows waiting answers without displaying identifiers from the warning', async () => {
    ports.history.push({ id: 'old', metadata: { answerQueueWarning: {
      waiting: 302, oldestSeconds: 661, reason: 'waiting_ten_minutes', extra: 'DO-NOT-DISPLAY',
    } } })
    const html = renderToStaticMarkup(await InboundMailPage())
    expect(html).toContain('Risk för försenade svar.')
    expect(html).toContain('Äldsta väntetid var 11 min.')
    expect(html).not.toContain('DO-NOT-DISPLAY')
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

describe('historical inbound diagnostics', () => {
  const box = { id: '00000000-0000-4000-8000-000000000101', environment: 'test',
    company_id: null, is_shared_platform_mailbox: true }
  const input = { actorUserId, environment: 'test', sharedOnly: true,
    createDiagnosticMessagesForUnresolved: true, replayPlatformHistory: true, processLimit: 2 }
  const poll = { mailboxId: box.id, environment: box.environment, outcome: 'complete',
    errors: [], inboundEmailMessageIds: ['fresh'], dedupedInboundEmailMessageIds: ['duplicate'],
    fetched: 2, stored: 1, deduped: 1 }
  const row = { inbound_email_message_id: 'prior',
    inbound_email_messages: { id: 'prior', mailbox_id: box.id, environment: box.environment } }
  function history(rows: unknown[]) {
    const query = { select: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), not: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({ data: rows, error: null }) }
    ports.recent.mockReturnValue(query)
    return query
  }
  beforeEach(() => {
    ports.mailboxes.mockResolvedValue([box])
    ports.selected.push(box)
    ports.poll.mockResolvedValue(poll)
    ports.diagnosticMessageIds.mockResolvedValue([])
    history([row])
  })
  it('retains the current batch without looking up older mail during a normal shared test poll', async () => {
    await runInboundEdielMailEngine({ ...input, replayPlatformHistory: false })
    expect(ports.recent).not.toHaveBeenCalled()
    expect(ports.diagnosticMessageIds.mock.calls[0][0]).toEqual(['fresh', 'duplicate'])
  })
  it.each(['partial', 'failed', 'skipped_locked'])('does not recover history after %s', async outcome => {
    ports.poll.mockResolvedValue({ ...poll, outcome })
    await runInboundEdielMailEngine(input)
    expect(ports.recent).not.toHaveBeenCalled()
  })
  it('does not search outside the selected mailboxes when none completed', async () => {
    ports.selected.length = 0
    await runInboundEdielMailEngine(input)
    expect(ports.recent).not.toHaveBeenCalled()
    expect(ports.diagnosticMessageIds.mock.calls[0][0]).toEqual([])
  })
  it.each([{ environment: 'production' }, { mailbox_id: heldId }, { environment: null }])('rechecks the original before diagnostic creation %j', async change => {
    const actual = await vi.importActual<typeof import('@/lib/inbound-mail/edielMailboxPoller.part-2')>(
      '@/lib/inbound-mail/edielMailboxPoller.part-2')
    const original = { ...row.inbound_email_messages, ediel_mailboxes: { environment: 'test' }, ...change }
    ports.originalMail.mockReturnValue({ select: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({ data: [original], error: null }) })
    await expect(actual.ensureDiagnosticEdielMessagesForInboundEmails(['prior'],
      new Map([['prior', { mailboxId: box.id, environment: 'test' as const }]])))
      .rejects.toThrow('inbound_diagnostic_history_scope_mismatch')
    expect(ports.recent).not.toHaveBeenCalled()
  })
  it('does not allow a company poll to request platform history', async () => {
    await runInboundEdielMailEngine({ ...input, companyId: acceptedId })
    expect(ports.recent).not.toHaveBeenCalled()
  })
  it('restricts history at the database before the limit and preserves the physical mailbox', async () => {
    const query = history([row, row])
    await runInboundEdielMailEngine(input)
    expect(query.select).toHaveBeenCalledWith(expect.stringContaining('inbound_email_messages!inner'))
    expect(query.in).toHaveBeenCalledWith('inbound_email_messages.mailbox_id', [box.id])
    expect(query.eq).toHaveBeenCalledWith('inbound_email_messages.environment', 'test')
    expect(query.limit).toHaveBeenCalledWith(2)
    expect(ports.diagnosticMessageIds.mock.calls[0][0]).toEqual(['fresh', 'duplicate', 'prior'])
    expect(ports.diagnosticMessageIds.mock.calls[0][1].get('prior')).toEqual({ mailboxId: box.id, environment: 'test' })
  })
  it('rejects an ambiguous parent join', async () => {
    history([{ ...row, inbound_email_messages: [row.inbound_email_messages, row.inbound_email_messages] }])
    await expect(runInboundEdielMailEngine(input)).rejects.toThrow('inbound_diagnostic_history_scope_mismatch')
    expect(ports.diagnosticMessageIds).not.toHaveBeenCalled()
  })
  it.each([{ environment: 'production' }, { mailbox_id: heldId }, { id: errorId }])('refuses mismatched stored mail %j', async change => {
    history([{ ...row, inbound_email_messages: { ...row.inbound_email_messages, ...change } }])
    await expect(runInboundEdielMailEngine(input)).rejects.toThrow('inbound_diagnostic_history_scope_mismatch')
    expect(ports.diagnosticMessageIds).not.toHaveBeenCalled()
    expect(ports.processMessage).not.toHaveBeenCalled()
  })
})
