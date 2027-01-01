// local/075: real async page/registry; read and action ports replaced. No AGT run or transport.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
const io = vi.hoisted(() => ({ guard: vi.fn(), runtime: vi.fn(), gate: vi.fn(), runs: vi.fn(), messages: vi.fn(), byIds: vi.fn(), links: vi.fn(), acks: vi.fn(), start: vi.fn(), draft: vi.fn(), poll: vi.fn(), attach: vi.fn(), cleanup: vi.fn(), raw: vi.fn(), send: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: io.guard }))
vi.mock('@/lib/ediel/testing/agtBoundRuntime', () => ({ getBoundEdielAgtSupplierRuntime: io.runtime }))
vi.mock('@/lib/ediel/testing/environmentGate', () => ({ evaluateEdielEnvironmentGate: io.gate }))
vi.mock('@/lib/ediel/db', () => ({ listEdielTestRuns: io.runs, listEdielMessages: io.messages, listEdielMessagesByIds: io.byIds, listEdielTestRunMessages: io.links, listAckMessagesForSource: io.acks }))
vi.mock('@/app/admin/ediel/agt/actions', () => ({ createAgtSupplierTestRunAction: io.start, createAgtSupplierOutboundCommandAction: io.draft, pollAgtMailboxForCaseAction: io.poll, attachAgtInboundAndCreateResponsesAction: io.attach, cleanupAgtCaseUnsentMessagesAction: io.cleanup, importAgtRawInboundForCaseAction: io.raw }))
vi.mock('@/app/admin/ediel/actions', () => ({ sendEdielMessageAction: io.send }))
import Page from '@/app/admin/ediel/agt/[testCaseCode]/page'
import { getEdielAgtSupplier2026ACase } from '@/lib/ediel/testing/agtRegistry'
type Props = { children?: React.ReactNode; action?: unknown; name?: string; value?: unknown; disabled?: boolean; dangerouslySetInnerHTML?: unknown }
function nodes(node: React.ReactNode): React.ReactElement<Props>[] { return React.isValidElement<Props>(node) ? [node, ...React.Children.toArray(node.props.children).flatMap(nodes)] : [] }
function text(node: React.ReactNode): string { return typeof node === 'string' || typeof node === 'number' ? String(node) : React.isValidElement<Props>(node) ? React.Children.toArray(node.props.children).map(text).join(' ') : '' }
const page = (code = 'L1', company: string | null = 'selected-company') => Page({ params: Promise.resolve({ testCaseCode: code }), searchParams: Promise.resolve({ companyId: company ?? undefined }) })
function button(tree: React.ReactNode, action: unknown) { const form = nodes(tree).find(n => n.type === 'form' && n.props.action === action); expect(form).toBeDefined(); const found = nodes(form).find(n => n.type === 'button'); expect(found).toBeDefined(); return found! }
function existingRun(code = 'L1') { const c = getEdielAgtSupplier2026ACase(code)!; io.runs.mockResolvedValue([{ id: 'synthetic-run', company_id: 'selected-company', role_code: c.roleCode, test_suite: c.suite, test_case_code: c.testCaseCode, approval_version: c.approvalVersion, status: 'running' }]) }
beforeEach(() => { vi.stubGlobal('React', React); vi.clearAllMocks(); io.guard.mockResolvedValue({ userId: 'synthetic-root', email: 'root@example.invalid' }); for (const port of [io.runs, io.messages, io.byIds, io.links, io.acks]) port.mockResolvedValue([]); io.runtime.mockResolvedValue({ actor: {}, isReady: true, issues: [], prodat: { route: null, profile: null }, utilts: { route: null, profile: null } }); io.gate.mockImplementation(async input => ({ ok: false, environmentType: input.environmentType, blockingIssues: ['actual blocker ' + input.messageFamily], warnings: [] })) })
it.each([['L1', 'PRODAT'], ['UL1', 'UTILTS']])('evaluates the actual %s family gate for the selected company', async (code, family) => { const tree = await page(code); expect(io.gate).toHaveBeenCalledExactlyOnceWith({ companyId: 'selected-company', actorRole: 'supplier', messageFamily: family, environmentType: 'agt_test', ...(family === 'UTILTS' ? { setupPackage: 'agt_ddq_utilts_s03' } : {}) }); expect(text(tree)).toContain('actual blocker ' + family); expect(button(tree, io.start).props.disabled).toBe(true) })
it('denies draft even with an existing run when environment eligibility fails', async () => { existingRun(); const tree = await page(); expect(button(tree, io.draft).props.disabled).toBe(true); expect(button(tree, io.start).props.disabled).toBe(true) })
it('allows qualified controls only when their own existing-run condition holds', async () => { existingRun(); io.gate.mockResolvedValue({ ok: true, blockingIssues: [], warnings: [] }); const tree = await page(); expect(button(tree, io.start).props.disabled).not.toBe(true); expect(button(tree, io.draft).props.disabled).not.toBe(true); expect(text(tree)).toContain('inte certifiering') })
it('keeps draft unavailable without an existing run', async () => { io.gate.mockResolvedValue({ ok: true, blockingIssues: [], warnings: [] }); const tree = await page(); expect(button(tree, io.start).props.disabled).not.toBe(true); expect(button(tree, io.draft).props.disabled).toBe(true) })
it('requires complete runtime in addition to an allowed environment gate', async () => { existingRun(); io.gate.mockResolvedValue({ ok: true, blockingIssues: [], warnings: [] }); const runtime = await io.runtime(); io.runtime.mockResolvedValue({ ...runtime, isReady: false, issues: [{ severity: 'error', code: 'synthetic_runtime_issue', title: 'Synthetic runtime issue', description: 'Synthetic detail' }] }); const tree = await page(); const markup = renderToStaticMarkup(tree); expect(button(tree, io.start).props.disabled).toBe(true); expect(button(tree, io.draft).props.disabled).toBe(true); expect(markup).toContain('Synthetic runtime issue'); expect(markup).toContain('Synthetic detail') })
it('requires a selected company without evaluating an unscoped gate', async () => { const tree = await page('L1', null); expect(io.gate).not.toHaveBeenCalled(); expect(button(tree, io.start).props.disabled).toBe(true); expect(button(tree, io.draft).props.disabled).toBe(true); expect(text(tree)).toContain('Välj bolag') })
it('propagates unexpected gate errors', async () => { const error = new Error('synthetic unexpected gate read'); io.gate.mockRejectedValue(error); await expect(page()).rejects.toBe(error) })
it('authorizes before reading runtime or gates', async () => { io.guard.mockRejectedValue(new Error('synthetic forbidden')); await expect(page()).rejects.toThrow('synthetic forbidden'); expect(io.runtime).not.toHaveBeenCalled(); expect(io.gate).not.toHaveBeenCalled() })
it('does not evaluate a gate for an unknown registry case', async () => { const tree = await page('UNKNOWN'); expect(text(tree)).toContain('Okänt testfall'); expect(io.gate).not.toHaveBeenCalled(); expect(io.runtime).not.toHaveBeenCalled() })
it('keeps tenant-scoped reads and company context on execution forms', async () => { const tree = await page(); expect(io.runs).toHaveBeenCalledWith({ scope: 'tenant', companyId: 'selected-company' }); expect(io.messages).toHaveBeenCalledWith({ direction: 'inbound', companyId: 'selected-company', limit: 80 }); for (const form of nodes(tree).filter(n => n.type === 'form' && [io.start, io.draft].includes(n.props.action as typeof io.start))) expect(nodes(form).filter(n => n.type === 'input' && n.props.name === 'company_id').map(n => n.props.value)).toEqual(['selected-company']); for (const action of [io.start, io.draft, io.poll, io.attach, io.cleanup, io.raw, io.send]) expect(action).not.toHaveBeenCalled() })
it('renders returned warnings as text without manufacturing readiness', async () => { io.gate.mockResolvedValue({ ok: false, blockingIssues: ['actual blocker'], warnings: ['<synthetic-warning>'] }); const tree = await page(); expect(text(tree)).toContain('<synthetic-warning>'); expect(nodes(tree).some(n => n.props.dangerouslySetInnerHTML)).toBe(false); expect(button(tree, io.start).props.disabled).toBe(true) })

it('shows a fixed pending notice without disclosing mailbox details', async () => {
  const tree = await Page({ params: Promise.resolve({ testCaseCode: 'L1' }),
    searchParams: Promise.resolve({ companyId: 'selected-company', mailboxSync: 'pending' }) })
  expect(text(tree)).toContain('Synka igen')
  expect(text(await page())).not.toContain('Synka igen')
})

it.each([['draft', 'Utkast'], ['running', 'Pågår']])('visar körningen på svenska vid %s', async (status, label) => {
  existingRun()
  const [run] = await io.runs()
  io.runs.mockResolvedValue([{ ...run, status }])
  const html = renderToStaticMarkup(await page())
  expect(html).toContain(label)
  expect(html).not.toContain('run ' + status)
  expect(html).not.toContain('>' + status + '<')
})
