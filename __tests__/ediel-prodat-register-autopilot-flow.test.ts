// r4456: V03
import { tgtCompany, tgtOtherCompany, tgtActor, tgtRun, tgtDraftInput, tgtSourcePort } from './fixtures/ediel-tgt-orchestration-source-port'
import { msg } from './fixtures/prodat-prior-flow'
import { getEdielTgtTestCaseByCode, originalZ14Variant } from '@/lib/ediel/testing/tgtRegistry.part-4'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EdielMessageRow, EdielTestRunRow } from '@/lib/ediel/types'
import type { EdielTgtExpectedStep, EdielTgtRunEvaluation, EdielTgtTestCaseDefinition } from '@/lib/ediel/testing/tgtRegistry'
const io = vi.hoisted(() => ({ from: vi.fn(), runs: vi.fn(), messages: vi.fn(), links: vi.fn(), byIds: vi.fn(),
  create: vi.fn(), attach: vi.fn(), evaluate: vi.fn(), next: vi.fn(), runtime: vi.fn(), source: vi.fn(),
  staticSource: vi.fn(), readFacts: vi.fn(), build: vi.fn(), canonical: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from, rpc: io.rpc } }))
vi.mock('@/lib/ediel/core/kernel', () => ({ createCanonicalOutboundMessage: io.canonical }))
vi.mock('@/lib/ediel/db', () => ({ listEdielTestRuns: io.runs, listEdielMessages: io.messages,
  listEdielTestRunMessages: io.links, listEdielMessagesByIds: io.byIds,
  createEdielMessage: io.create, attachEdielMessageToTestRun: io.attach }))
vi.mock('@/lib/ediel/testing/tgtRegistry', () => ({ evaluateEdielTgtRun: io.evaluate, getEdielTgtNextAction: io.next, getEdielTgtTestCaseByCode: vi.fn() }))
vi.mock('@/lib/ediel/systemTestSettings', () => ({ requireEdielSystemTestRuntimeContext: io.runtime }))
vi.mock('@/lib/ediel/testing/tgtTestDataStore', () => ({ getEdielTgtDynamicTestDataForCase: io.source }))
vi.mock('@/lib/ediel/testing/tgtTestData', () => ({ getEdielTgtTestDataForCase: io.staticSource }))
vi.mock('@/lib/ediel/testing/tgtRegisterFacts', async (importOriginal) => ({...(await importOriginal<typeof import('@/lib/ediel/testing/tgtRegisterFacts')>()), readTgtRegisterFacts: io.readFacts }))
vi.mock('@/lib/ediel/testing/tgtEdifact', () => ({ buildEdielTgtDraft: io.build }))
import { runTgtAutopilotForRun, createMockPortalMessageForNextStep, autoAttachImportedMessageToActiveTgtRun } from '@/lib/ediel/testing/tgtAutopilot'

const args = { actorUserId: tgtActor, companyId: tgtCompany, testRunId: tgtRun }
const step: EdielTgtExpectedStep = { stepNo: 4, actor: 'gridex', direction: 'outbound', family: 'PRODAT', code: 'Z04', required: true, title: 'Register exchange', description: 'Synthetic register workflow' }
let run: EdielTestRunRow
let evaluation: EdielTgtRunEvaluation
let draft: { step: EdielTgtExpectedStep; validationIssues: Array<{ severity: string; title: string; description: string }>; messageInput: Record<string, unknown> }
let route: { data: Record<string, unknown> | null; error: Error | null }
let sourcePort: ReturnType<typeof tgtSourcePort>
let filters: Array<[string, unknown]>
const incoming = (overrides: Partial<EdielMessageRow> = {}) => ({ id: 'inbound', company_id: tgtCompany, environment: 'test', test_flag: 1,
  direction: 'inbound', message_family: 'PRODAT', message_code: 'Z04', status: 'received', ack_outcome: null, ...overrides }) as EdielMessageRow

beforeEach(() => {
  vi.resetAllMocks()
  sourcePort = tgtSourcePort(); io.rpc.mockImplementation(sourcePort.rpc)
  io.canonical.mockImplementation(async (input) => { sourcePort.assertOpaqueCanonicalInput(input); return io.create(input.baseInput) })
  run = { id: tgtRun, company_id: tgtCompany, test_suite: 'PRODAT', role_code: 'supplier', test_case_code: '1.2.5', status: 'running', notes: 'source-bound' } as EdielTestRunRow
  evaluation = { testRun: run, definition: { suite: 'PRODAT', roleCode: 'supplier', testCaseCode: '1.2.5', expectedSteps: [step] } as EdielTgtTestCaseDefinition,
    matches: [], passedSteps: 0, requiredSteps: 1, missingRequiredSteps: 1, hasMismatch: false, definitionChanged: false, computedStatus: 'in_progress' }
  draft = { step, validationIssues: [], messageInput: tgtDraftInput({ mailbox: 'test-mail', validationReport: { preserved: true } }) }
  io.runs.mockResolvedValue([run]); io.messages.mockResolvedValue([]); io.links.mockResolvedValue([]); io.byIds.mockResolvedValue([])
  io.evaluate.mockImplementation(() => evaluation); io.next.mockReturnValue({ kind: 'create_file', stepNo: 4, description: 'next' })
  io.source.mockResolvedValue(null); io.staticSource.mockReturnValue({ sourceNote: 'fixture' }); io.readFacts.mockReturnValue({ market: 'electricity', registerObjects: [] })
  io.runtime.mockResolvedValue({ companyId: tgtCompany, actorEdielId: '92825', testPortalEdielId: '10000', senderSubaddress: 'DDQ', defaultReceiverSubaddress: 'DDQ', testPortalEmail: 'test@example.invalid' })
  io.build.mockImplementation(() => draft); io.create.mockResolvedValue({ id: 'draft-a' }); io.attach.mockResolvedValue(undefined)
  route = { data: null, error: null }; filters = []
  const query = { select: vi.fn(() => query), eq: vi.fn((key: string, value: unknown) => { filters.push([key, value]); return query }), maybeSingle: vi.fn(async () => route) }
  io.from.mockImplementation((table) => sourcePort.actorQuery(table) ?? query)
})

// Real orchestration with external DB/source/builder boundaries mocked. No
// network send or live database call is available from these tests.
describe('register autopilot orchestration and transport boundary', () => {
  it.each(['missing', 'other-tenant'])('rejects a %s run before runtime or draft construction', async (kind) => {
    io.runs.mockResolvedValue(kind === 'missing' ? [] : [{ ...run, company_id: tgtOtherCompany }])
    await expect(runTgtAutopilotForRun(args)).rejects.toThrow('TGT-run saknas')
    expect(io.runtime).not.toHaveBeenCalled(); expect(io.create).not.toHaveBeenCalled()
  })
  it('loads older linked evidence with a company scope, deduplicates it and supplies explicit IDs', async () => {
    const stale = incoming({ id: 'linked', status: 'draft' })
    const current = { ...stale, status: 'received' }
    io.messages.mockResolvedValue([stale, incoming({ id: 'other' })]); io.links.mockResolvedValue([{ ediel_message_id: 'linked' }]); io.byIds.mockResolvedValue([current])
    await runTgtAutopilotForRun(args)
    expect(io.runs).toHaveBeenCalledWith({ scope: 'tenant', companyId: tgtCompany })
    expect(io.byIds).toHaveBeenCalledWith(['linked'], { companyId: tgtCompany })
    expect(io.evaluate).toHaveBeenCalledWith(run, [current, expect.objectContaining({ id: 'other' })], { explicitMessageIds: ['linked'] })
  })
  it.each(['membership','permission','original'])('holds absent current %s evidence before canonical persistence', async kind => {
    if(kind==='membership')sourcePort.state.activeMembership=false
    if(kind==='permission')sourcePort.state.writePermission=false
    if(kind==='original')sourcePort.state.hasOriginal=false
    await expect(runTgtAutopilotForRun(args)).rejects.toThrow(kind==='membership'?'ediel_tenant_actor_forbidden':kind==='permission'?'ediel_tenant_permission_forbidden':'ediel_positive_fixture_original_required')
    expect(io.canonical).not.toHaveBeenCalled();expect(io.create).not.toHaveBeenCalled()
  })
  it('does not construct drafts for unmapped, completed or actionless runs', async () => {
    evaluation.definition = null
    expect((await runTgtAutopilotForRun(args)).action).toBe('blocked')
    evaluation.definition = { expectedSteps: [step] } as EdielTgtTestCaseDefinition
    // Klart först när alla steg är godkända, och då sparas resultatet genom databasens kontroll.
    evaluation.computedStatus = 'passed'
    io.next.mockReturnValue({ kind: 'complete', stepNo: null })
    io.rpc.mockResolvedValueOnce({ data: {}, error: null })
    expect((await runTgtAutopilotForRun(args)).action).toBe('complete')
    expect(io.rpc).toHaveBeenCalledWith('canonical_record_actor_test_evidence', { p_command: expect.objectContaining({ company_id: tgtCompany, test_run_id: tgtRun }) })
    evaluation.computedStatus = 'in_progress'
    io.next.mockReturnValue({ kind: 'not_mapped', stepNo: null, description: 'Blocked source' })
    expect(await runTgtAutopilotForRun(args)).toMatchObject({ action: 'blocked', description: 'Blocked source' })
    expect(io.build).not.toHaveBeenCalled(); expect(io.create).not.toHaveBeenCalled()
  })
  it('treats an inconsistent next step as an error, not successful completion', async () => {
    io.next.mockReturnValue({ stepNo: 99 })
    await expect(runTgtAutopilotForRun(args)).rejects.toThrow('Steg 99')
    expect(io.create).not.toHaveBeenCalled()
  })
  it('waits for real portal evidence instead of creating a simulated response automatically', async () => {
    evaluation.definition!.expectedSteps = [{ ...step, actor: 'portal', direction: 'inbound' }]
    expect(await runTgtAutopilotForRun(args)).toMatchObject({ action: 'waiting_for_portal_file', stepNo: 4, messageId: null })
    expect(io.create).not.toHaveBeenCalled(); expect(io.runtime).not.toHaveBeenCalled()
  })
  it('locks a draft to its tenant-owned run route and preserves existing validation evidence', async () => {
    run.route_profile_id = 'profile-a'; run.encryption_mode = 'none'
    route.data = { communication_route_id: 'route-a', mailbox: 'bound-mail', encryption_mode: 'none', certificate_id: 'cert-a' }
    expect((await runTgtAutopilotForRun(args)).action).toBe('created_gridex_draft')
    expect(filters).toEqual([['id', 'profile-a'], ['company_id', tgtCompany]])
    expect(io.create).toHaveBeenCalledWith(expect.objectContaining({ communicationRouteId: 'route-a', mailbox: 'bound-mail', validationReport: {
      preserved: true, lockedSendContext: expect.objectContaining({ testRunId: tgtRun, routeProfileId: 'profile-a', communicationRouteId: 'route-a', certificateId: 'cert-a' }),
    } }))
    expect(io.attach).toHaveBeenCalledWith({ companyId: tgtCompany, testRunId: tgtRun, edielMessageId: 'draft-a', stepNo: 4, expectedDirection: 'outbound', expectedFamily: 'PRODAT', expectedCode: 'Z04' })
  })
  it('propagates route lookup errors before persistence', async () => {
    run.route_profile_id = 'profile-a'; route.error = new Error('route lookup failed')
    await expect(runTgtAutopilotForRun(args)).rejects.toThrow('route lookup failed')
    expect(io.create).not.toHaveBeenCalled(); expect(io.attach).not.toHaveBeenCalled()
  })
  it('does not invent route bindings for an absent route row', async () => {
    run.route_profile_id = 'profile-a'
    await runTgtAutopilotForRun(args)
    expect(io.create.mock.calls[0][0]).not.toHaveProperty('communicationRouteId')
    expect(io.create.mock.calls[0][0].validationReport).toEqual({ preserved: true })
  })
  it('holds an unregistered builder error; an independently registered warning fixture preserves dynamic source facts', async () => {
    draft.validationIssues = [{ severity: 'error', title: 'Missing register evidence', description: 'Unknown readings' }]
    expect(await runTgtAutopilotForRun(args)).toMatchObject({action:'blocked',description:expect.stringContaining('TGT-utkastet är blockerat: Missing register evidence')})
    expect(io.create).not.toHaveBeenCalled()
    expect(io.readFacts).toHaveBeenCalledWith(expect.objectContaining({ testData: { sourceNote: 'fixture' } }))
    draft.validationIssues[0].severity = 'warning'
    io.source.mockResolvedValue({ sourceNote: 'imported' }); io.staticSource.mockClear()
    expect((await runTgtAutopilotForRun(args)).action).toBe('created_gridex_draft')
    expect(io.staticSource).not.toHaveBeenCalled()
    expect(io.readFacts).toHaveBeenLastCalledWith(expect.objectContaining({ testData: { sourceNote: 'imported' } }))
  })
  it.each(['PRODAT_REGISTER_FACTS_INVALID', 'prodat_register_condition_undetermined'])('blocks %s without creating a transport record', async (failure) => {
    io.readFacts.mockImplementation(() => { throw failure })
    expect(await runTgtAutopilotForRun(args)).toMatchObject({ action: 'blocked', description: expect.stringContaining(failure) })
    expect(io.create).not.toHaveBeenCalled()
  })
  it('does not turn unexpected storage or runtime failures into a harmless register warning', async () => {
    io.runtime.mockRejectedValueOnce(new Error('runtime unavailable'))
    await expect(runTgtAutopilotForRun(args)).rejects.toThrow('runtime unavailable')
    io.create.mockRejectedValueOnce(new Error('storage unavailable'))
    await expect(runTgtAutopilotForRun(args)).rejects.toThrow('storage unavailable')
    expect(io.attach).not.toHaveBeenCalled()
  })
  it('does not attempt PRODAT register-fact extraction for a CONTRL step', async () => {
    evaluation.definition!.expectedSteps = [{ ...step, family: 'CONTRL', code: 'CONTRL' }]
    draft.messageInput = { ...draft.messageInput, messageFamily: 'CONTRL', messageCode: 'CONTRL' }
    await runTgtAutopilotForRun(args)
    expect(io.readFacts).not.toHaveBeenCalled()
    expect(io.build).toHaveBeenCalledWith(expect.objectContaining({ registerFacts: undefined }))
  })
})

describe('explicit internal simulation of register-flow portal steps', () => {
  it('rejects simulation when no portal step is available', async () => {
    expect((await createMockPortalMessageForNextStep(args)).action).toBe('blocked')
    evaluation.definition = null
    expect((await createMockPortalMessageForNextStep(args)).action).toBe('blocked')
    expect(io.create).not.toHaveBeenCalled()
  })
  it('rejects a nonexistent step before making synthetic evidence', async () => {
    io.next.mockReturnValue({ stepNo: 99 })
    await expect(createMockPortalMessageForNextStep(args)).rejects.toThrow('Steg 99')
    expect(io.create).not.toHaveBeenCalled()
  })
  it.each(['PRODAT', 'CONTRL', 'APERAK'] as const)('marks simulated %s as inbound test-only and binds it to the prior message', async family => {
    const portalStep: EdielTgtExpectedStep = { ...step, actor: 'portal', direction: 'inbound', family, code: family === 'PRODAT' ? 'Z04' : family, outcome: family === 'PRODAT' ? undefined : 'positive' }
    evaluation.definition!.expectedSteps = [portalStep]
    evaluation.matches = [{ step: { ...step, stepNo: 1 }, status: 'passed', issues: [], message: incoming({ id: 'prior', interchange_reference: 'prior-interchange' }) }]
    const result = await createMockPortalMessageForNextStep(args)
    expect(result).toMatchObject({ action: 'created_mock_portal_message', messageId: 'draft-a', stepNo: 4 })
    const input = io.create.mock.calls[0][0]
    expect(input).toMatchObject({ companyId: tgtCompany, actorUserId: tgtActor, direction: 'inbound', environment: 'test', testFlag: 1, transportType: 'manual_upload',
      mailbox: 'tgt-mock-portal', status: 'received', relatedMessageId: 'prior', requiresContrl: false, requiresAperak: false,
      parsedPayload: expect.objectContaining({ mockOnly: true, testRunId: tgtRun }), validationReport: expect.objectContaining({ mockOnly: true, warning: expect.stringContaining('inte skickas') }),
    })
    expect(input.rawPayload).toContain('UNZ+1+'); expect(input.subject).toContain('[MOCK]')
    expect(io.attach).toHaveBeenCalledWith(expect.objectContaining({ companyId: tgtCompany, expectedFamily: family, expectedDirection: 'inbound' }))
    expect(io.create).toHaveBeenCalledTimes(1)
  })
  it('retains negative outcome and no fabricated related record when there is no previous message', async () => {
    evaluation.definition!.expectedSteps = [{ ...step, actor: 'portal', direction: 'inbound', family: 'APERAK', code: 'APERAK', outcome: 'negative' }]
    io.runtime.mockResolvedValue({ actorEdielId: '92825', testPortalEdielId: '10000' })
    await createMockPortalMessageForNextStep(args)
    expect(io.create).toHaveBeenCalledWith(expect.objectContaining({ ackOutcome: 'negative', relatedMessageId: null, parsedPayload: expect.objectContaining({ ackOutcome: 'negative', mockOnly: true }) }))
    expect(io.build).not.toHaveBeenCalled()
  })
})

describe('linking imported register messages to tenant-owned test runs', () => {
  it.each([{ company_id: tgtOtherCompany }, { environment: 'production' }, { test_flag: 0 }])('rejects out-of-scope evidence %j before a database lookup', async overrides => {
    await expect(autoAttachImportedMessageToActiveTgtRun({ companyId: tgtCompany, edielMessage: incoming(overrides as Partial<EdielMessageRow>) })).rejects.toThrow()
    expect(io.runs).not.toHaveBeenCalled(); expect(io.attach).not.toHaveBeenCalled()
  })
  it('links only a matching inbound portal step on the explicit active case', async () => {
    const portal = { ...step, actor: 'portal', direction: 'inbound' }
    evaluation.definition!.expectedSteps = [step, portal] as EdielTgtExpectedStep[]
    const other = { ...run, id: 'other-run', test_case_code: '1.2.6' }
    io.runs.mockResolvedValue([other, { ...run, id: 'closed', status: 'passed' }, run])
    const result = await autoAttachImportedMessageToActiveTgtRun({ companyId: tgtCompany, edielMessage: incoming(), explicitTestCaseCode: ' 1.2.5 ' })
    expect(result).toMatchObject({ action: 'linked_imported_message', testRunId: tgtRun, messageId: 'inbound' })
    expect(io.attach).toHaveBeenCalledTimes(1)
    expect(io.attach).toHaveBeenCalledWith(expect.objectContaining({ companyId: tgtCompany, testRunId: tgtRun, expectedCode: 'Z04' }))
  })
  it.each([{ direction: 'outbound' }, { message_family: 'CONTRL' }, { message_code: 'Z06' }])('does not link a mismatched message %j', async overrides => {
    evaluation.definition!.expectedSteps = [{ ...step, actor: 'portal', direction: 'inbound' }]
    expect(await autoAttachImportedMessageToActiveTgtRun({ companyId: tgtCompany, edielMessage: incoming(overrides as Partial<EdielMessageRow>) })).toBeNull()
    expect(io.attach).not.toHaveBeenCalled()
  })
  it('does not fall back to another case when explicit source identity has no matching run', async () => {
    evaluation.definition!.expectedSteps = [{ ...step, actor: 'portal', direction: 'inbound' }]
    expect(await autoAttachImportedMessageToActiveTgtRun({ companyId: tgtCompany, edielMessage: incoming(), explicitTestCaseCode: '2.1.1' })).toBeNull()
    expect(io.attach).not.toHaveBeenCalled()
    evaluation.definition = null
    expect(await autoAttachImportedMessageToActiveTgtRun({ companyId: tgtCompany, edielMessage: incoming() })).toBeNull()
  })
  it('does not attach an explicitly wrong ACK outcome to a portal step', async () => {
    evaluation.definition!.expectedSteps = [{ ...step, actor: 'portal', direction: 'inbound', family: 'APERAK', code: 'APERAK', outcome: 'positive' }]
    expect(await autoAttachImportedMessageToActiveTgtRun({ companyId: tgtCompany, edielMessage: incoming({ message_family: 'APERAK', message_code: 'APERAK', ack_outcome: 'negative' }) })).toBeNull()
    expect(io.attach).not.toHaveBeenCalled()
  })
})

describe('eligibility before automatic portal linkage', () => {
  it.each([{company_id: tgtOtherCompany}, {environment: 'production'}, {environment_type: 'production'}])('skips an out-of-scope active run %j', async patch => {
    evaluation.definition!.expectedSteps = [{ ...step, actor: 'portal', direction: 'inbound' }]
    io.runs.mockResolvedValue([{ ...run, ...patch, id: 'excluded' }, run])
    const result = await autoAttachImportedMessageToActiveTgtRun({ companyId: tgtCompany, edielMessage: incoming() })
    expect(result?.testRunId).toBe(run.id)
    expect(io.evaluate).toHaveBeenCalledTimes(1)
    expect(io.evaluate).toHaveBeenCalledWith(run, expect.any(Array))
  })
  it.each([{resolved_company_id: tgtOtherCompany}, {tenant_resolution_status: 'tenant_ambiguous'}, {tenant_resolution_status: 'tenant_not_found'}])('does not persist unresolved evidence %j', async patch => {
    evaluation.definition!.expectedSteps = [{ ...step, actor: 'portal', direction: 'inbound' }]
    const edielMessage = { ...incoming(), ...patch } as EdielMessageRow
    expect(await autoAttachImportedMessageToActiveTgtRun({ companyId: tgtCompany, edielMessage })).toBeNull()
    expect(io.attach).not.toHaveBeenCalled()
  })
})

it('links only the matching F223 variant for the explicit E6 portal step', async () => {
  const esco = { ...run, role_code: 'esco', test_case_code: 'E6' }
  io.runs.mockResolvedValue([esco])
  evaluation.definition = getEdielTgtTestCaseByCode('PRODAT', 'esco', 'E6')
  for (const reason of ['S17', 'S18', 'Z96']) {
    const edielMessage = incoming({ message_code: 'Z14', raw_payload: msg('Z14', reason).raw_payload })
    const result = await autoAttachImportedMessageToActiveTgtRun({ companyId: tgtCompany, edielMessage, explicitTestCaseCode: 'E6' })
    if (reason === 'Z96') expect(result?.action).toBe('linked_imported_message')
    else expect(result).toBeNull()
  }
  expect(io.attach).toHaveBeenCalledTimes(1)
})

it('requires a case choice if active Z14 runs share a variant with opposite ACK expectations', async () => {
  const runs = ['8.1.2', 'E6'].map(code => ({ ...run, role_code: 'esco', test_case_code: code, id: code }))
  io.evaluate.mockImplementation((testRun: EdielTestRunRow) => ({
    ...evaluation, definition: getEdielTgtTestCaseByCode('PRODAT', 'esco', testRun.test_case_code),
  }))
  const edielMessage = incoming({ message_code: 'Z14', raw_payload: msg('Z14', 'Z96').raw_payload })
  for (const order of [runs, [...runs].reverse()]) {
    io.runs.mockResolvedValue(order)
    expect(await autoAttachImportedMessageToActiveTgtRun({ companyId: tgtCompany, edielMessage })).toBeNull()
  }
  expect(io.attach).not.toHaveBeenCalled()
  expect(await autoAttachImportedMessageToActiveTgtRun({ companyId: tgtCompany, edielMessage, explicitTestCaseCode: 'E6' })).toMatchObject({ testRunId: 'E6' })
  expect(io.attach).toHaveBeenCalledTimes(1)
})

it('skips cancelled evidence before linking', async () => {
  evaluation.definition!.expectedSteps = [{ ...step, actor: 'portal', direction: 'inbound' }]
  expect(await autoAttachImportedMessageToActiveTgtRun({ companyId: tgtCompany, edielMessage: incoming({status: 'cancelled'}) })).toBeNull()
  expect(io.attach).not.toHaveBeenCalled()
})

it('does not store a Z14 mock when the actual run is for a different case', async () => {
  evaluation.definition = getEdielTgtTestCaseByCode('PRODAT', 'esco', '8.1.2')
  expect(await createMockPortalMessageForNextStep(args)).toMatchObject({ action: 'blocked' })
  expect(io.create).not.toHaveBeenCalled()
  expect(io.attach).not.toHaveBeenCalled()
})

async function simulateZ14(code: string) {
  const esco = { ...run, role_code: 'esco', test_case_code: code } as EdielTestRunRow
  io.runs.mockResolvedValue([esco])
  evaluation.testRun = esco
  evaluation.definition = getEdielTgtTestCaseByCode('PRODAT', 'esco', code)
  const portal = evaluation.definition!.expectedSteps.find(s => s.code === 'Z14')!
  io.next.mockReturnValue({ kind: 'wait_for_portal', stepNo: portal.stepNo })
  await createMockPortalMessageForNextStep(args)
  expect(io.create).toHaveBeenCalledTimes(1)
  const input = io.create.mock.calls[0][0]
  return input
}

it.each([
  ['2027-03-31T21:59:59Z', '26A', 'E2SE6A'],
  ['2027-03-31T22:00:00Z', '27A', 'E2SE7A'],
])('the simulated portal uses the current Swedish guide at %s', async (instant, guide, association) => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(instant) })
  try {
    const input = await simulateZ14('8.1.2')
    expect(input.messageVersion).toBe(guide)
    expect(input.rawPayload).toContain(`+PRODAT:D:97A:UN:${association}'`)
  } finally { vi.useRealTimers() }
})

it.each([['E5', 'Z14V'], ['E6', 'Z14N'], ['8.1.2', 'Z14N'], ['8.1.3', 'Z14VH']])('qualifies the synthetic %s portal response from the registered step', async (code, expected) => {
  const input = await simulateZ14(code)
  expect(input.parsedPayload.mockOnly).toBe(true)
  expect(originalZ14Variant(incoming({ message_code: 'Z14', raw_payload: input.rawPayload }))).toBe(expected)
  expect(io.attach).toHaveBeenCalledTimes(1)
})

it('cannot import another active run’s synthetic Z14N even with an explicit destination', async () => {
  const runs = ['8.1.2', 'E6'].map(code => ({ ...run, role_code: 'esco', test_case_code: code, id: code }))
  io.runs.mockResolvedValue(runs)
  io.evaluate.mockImplementation((testRun: EdielTestRunRow) => ({
    ...evaluation, definition: getEdielTgtTestCaseByCode('PRODAT', 'esco', testRun.test_case_code),
  }))
  const edielMessage = incoming({ message_code: 'Z14', raw_payload: msg('Z14', 'Z96').raw_payload,
    parsed_payload: { mockOnly: true, testRunId: 'E6', testCaseCode: 'E6', stepNo: 1 } })
  expect(await autoAttachImportedMessageToActiveTgtRun({ companyId: tgtCompany, edielMessage, explicitTestCaseCode: '8.1.2' })).toBeNull()
  expect(io.attach).not.toHaveBeenCalled()
  expect(await autoAttachImportedMessageToActiveTgtRun({ companyId: tgtCompany, edielMessage })).toMatchObject({ testRunId: 'E6' })
})

it('links the simulated APERAK to the outbound PRODAT instead of the previous CONTRL', async () => {
  const portal: EdielTgtExpectedStep = { ...step, stepNo: 3, actor: 'portal', direction: 'inbound', family: 'APERAK', code: 'APERAK', outcome: 'positive' }
  const first = { ...step, stepNo: 1 }
  const second = { ...portal, stepNo: 2, family: 'CONTRL' as const, code: 'CONTRL' }
  evaluation.definition!.expectedSteps = [first, second, portal]
  evaluation.matches = [
    { step: first, status: 'passed', issues: [], message: incoming({ id: 'source', direction: 'outbound', status: 'sent', sender_ediel_id: '92825', receiver_ediel_id: '10000' }) },
    { step: second, status: 'passed', issues: [], message: incoming({ id: 'previous', message_family: 'CONTRL', related_message_id: 'source' }) },
  ]
  io.next.mockReturnValue({ kind: 'wait_for_portal', stepNo: 3 })
  await createMockPortalMessageForNextStep(args)
  expect(io.create.mock.calls[0][0]).toMatchObject({ relatedMessageId: 'source', parsedPayload: { relatedMessageId: 'source' } })
})

it('does not autoattach an inbound APERAK for a different outbound PRODAT', async () => {
  const first = { ...step, stepNo: 1 }
  const ack: EdielTgtExpectedStep = { ...step, stepNo: 2, actor: 'portal', direction: 'inbound', family: 'APERAK', code: 'APERAK', outcome: 'positive' }
  evaluation.definition!.expectedSteps = [first, ack]
  evaluation.matches = [{ step: first, status: 'passed', issues: [], message: incoming({ id: 'source', direction: 'outbound', status: 'sent', sender_ediel_id: '92825', receiver_ediel_id: '10000' }) }]
  const receipt = incoming({ message_family: 'APERAK', message_code: 'APERAK', ack_outcome: 'positive', related_message_id: 'other', sender_ediel_id: '10000', receiver_ediel_id: '92825' })
  expect(await autoAttachImportedMessageToActiveTgtRun({ companyId: tgtCompany, edielMessage: receipt })).toBeNull()
  expect(io.attach).not.toHaveBeenCalled()
  receipt.related_message_id = 'source'
  io.links.mockResolvedValue([{ ediel_message_id: 'another-run' }])
  expect(await autoAttachImportedMessageToActiveTgtRun({ companyId: tgtCompany, edielMessage: receipt })).toBeNull()
  expect(io.attach).not.toHaveBeenCalled()
  io.links.mockResolvedValue([{ ediel_message_id: 'source' }])
  io.byIds.mockResolvedValue([evaluation.matches[0].message])
  expect(await autoAttachImportedMessageToActiveTgtRun({ companyId: tgtCompany, edielMessage: receipt })).toMatchObject({ testRunId: tgtRun })
})
