// Den automatiska certifikatkontrollens slinga, orsaker, behörighet och sida. Databasen och katalogen är utbytta.
import { NextRequest } from 'next/server'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ rpc: vi.fn(), login: vi.fn(), execute: vi.fn(), load: vi.fn(), review: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: io.login, requirePlatformAdminAccess: io.login }))
vi.mock('@/lib/ediel/security/publishedRecipientExecution', () => ({ executePublishedRecipients: io.execute }))
vi.mock('@/lib/ediel/security/publishedRecipientPreview', () => ({ loadPublishedRecipient: io.load }))
vi.mock('@/lib/ediel/security/publishedRecipientBatchReview', () => ({ reviewPublishedRecipientBatch: io.review }))
vi.mock('@/lib/ediel/security/publishedRecipientBatch', () => ({ planPublishedLookups: () => [[{}]] }))
vi.mock('@/app/admin/ediel/certificate-trust/platform/recipient-check-actions', () => ({ runRecipientChecksNowAction: async () => undefined }))
const openssl = vi.hoisted(() => ({ status: vi.fn() }))
vi.mock('@/lib/ediel/security/opensslRuntime', () => ({ opensslRuntimeStatus: openssl.status }))
import { runRecipientChecks } from '@/lib/ediel/security/publishedRecipientRun'
import { requireRecipientReviewer } from '@/lib/ediel/security/recipientReviewer'
import RecipientCheckPanel from '@/app/admin/ediel/certificate-trust/platform/RecipientCheckPanel'
import { GET } from '@/app/api/cron/ediel/recipient-checks/route'

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const actor = id(1), company = id(2)
let queue: string[], finished: unknown[], valid: boolean
beforeEach(() => {
  vi.resetAllMocks()
  openssl.status.mockResolvedValue({ available: true, version: 'OpenSSL 3' })
  queue = ['34001']; finished = []; valid = true
  io.login.mockRejectedValue(Error('login_required'))
  io.load.mockImplementation(async (_a, _c, receiver) => ({ batch: { companyId: company, routes: [{ receiverEdielId: receiver }] }, rootsDigest: '' }))
  io.review.mockResolvedValue({ rows: [{}] })
  io.execute.mockImplementation(async (_company, port) => {
    const who = await requireRecipientReviewer()
    const { batch } = await port.load(who.userId, company)
    await port.reviewPublishedRecipientBatch(batch, () => undefined)
    return { status: 'complete', attempted: true, rows: [{ receiverEdielId: batch.routes[0].receiverEdielId, status: 'checked' }] }
  })
  io.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (name === 'ediel_recipient_check_next_v1') { const receiver = queue.shift(); return { data: receiver ? { status: 'claimed', checkId: id(9), receiver, companyId: company, actorUserId: actor } : { status: 'idle' }, error: null } }
    if (name === 'ediel_recipient_check_scope_v1') return { data: valid && args.p_check === id(9) ? { actorUserId: actor, companyId: company } : null, error: null }
    if (name === 'ediel_recipient_check_finish_v1') { finished.push([args.p_outcome, args.p_reason]); return { data: true, error: null } }
    throw Error(name)
  })
})
afterEach(() => vi.unstubAllEnvs())

it('kontrollerar utan inloggning, men bara inom den kontroll databasen har öppnat', async () => {
  expect(await runRecipientChecks()).toEqual({ checked: 1, held: 0, unclear: 0, stopped: 'idle' })
  expect(finished).toEqual([['checked', null]])
  await expect(requireRecipientReviewer()).rejects.toThrow('login_required')
})
it('avbryter när personen inte längre är superadmin', async () => {
  valid = false
  expect(await runRecipientChecks()).toMatchObject({ checked: 0, unclear: 1 })
  expect(io.load).not.toHaveBeenCalled()
})
it('sparar varför certifikatet inte godtogs', async () => {
  io.review.mockImplementation(async (_batch, _observe, explain) => { explain('34001', 'weak_key'); return { rows: [{ reason: 'comparison' }] } })
  io.execute.mockImplementation(async (_company, port) => { const { batch } = await port.load(actor, company); await port.reviewPublishedRecipientBatch(batch, () => undefined); return { status: 'complete', attempted: false, rows: [{ receiverEdielId: '34001', status: 'held' }] } })
  await runRecipientChecks()
  expect(finished).toEqual([['held', 'weak_key']])
})
it('stannar efter tre oklara försök i rad och tar högst tolv per körning', async () => {
  queue = Array.from({ length: 20 }, (_, n) => String(34001 + n))
  io.execute.mockRejectedValueOnce(Error()).mockRejectedValueOnce(Error()).mockRejectedValueOnce(Error())
  expect(await runRecipientChecks()).toEqual({ checked: 0, held: 0, unclear: 3, stopped: 'unclear' })
  expect(await runRecipientChecks()).toMatchObject({ checked: 12, stopped: 'enough' })
})
it('utan kontrollprogram prövas ingen nätägare, och jobbet svarar med fel så att vakten larmar', async () => {
  openssl.status.mockResolvedValue({ available: false, code: 'openssl_runtime_missing' })
  expect(await runRecipientChecks()).toEqual({ checked: 0, held: 0, unclear: 0, stopped: 'check_unavailable' })
  expect([io.rpc.mock.calls.length, finished]).toEqual([0, []])
  vi.stubEnv('CRON_SECRET', 'ratt'); vi.stubEnv('EDIEL_CRL_REFRESH_CRON_SECRET', '')
  expect((await GET(new NextRequest('http://localhost/api/cron/ediel/recipient-checks', { headers: { authorization: 'Bearer ratt' } }))).status).toBe(503)
})
it('ett avbrott i kontrollprogrammet under körningen sparas som vårt fel, avslutar omgången och larmar', async () => {
  io.review.mockImplementation(async (_batch, _observe, explain) => { explain('34001', 'check_unavailable'); return { rows: [{ reason: 'comparison' }] } })
  io.execute.mockImplementation(async (_company, port) => { const { batch } = await port.load(actor, company); await port.reviewPublishedRecipientBatch(batch, () => undefined); return { status: 'complete', attempted: false, rows: [{ receiverEdielId: '34001', status: 'held' }] } })
  queue = ['34001', '34002']
  expect(await runRecipientChecks()).toEqual({ checked: 0, held: 0, unclear: 1, stopped: 'check_unavailable' })
  expect(finished).toEqual([['unclear', 'check_unavailable']])
})
it('cronjobbet kräver rätt hemlighet', async () => {
  vi.stubEnv('CRON_SECRET', 'rätt'.replace('ä', 'a')); vi.stubEnv('EDIEL_CRL_REFRESH_CRON_SECRET', '')
  const ask = (token: string) => GET(new NextRequest('http://localhost/api/cron/ediel/recipient-checks', { headers: { authorization: 'Bearer ' + token } }))
  expect((await ask('fel')).status).toBe(401); expect(io.rpc).not.toHaveBeenCalled()
  expect((await ask('ratt')).status).toBe(200)
})
it('sidan visar läget och orsaken på vanlig svenska', async () => {
  io.login.mockResolvedValue({ userId: actor })
  io.rpc.mockResolvedValue({ error: null, data: { total: 54, done: 51, waiting: 1, issuer: true, reviewer: true, running: false, lastAt: '2027-01-01T10:00:00+00:00',
    attention: [{ receiver: '34001', name: 'Elnät', reason: 'weak_key', retry: false, checkedAt: null }, { receiver: '34002', name: null, reason: 'not_finished', retry: true, checkedAt: null }] } })
  const html = renderToStaticMarkup(await RecipientCheckPanel({}))
  for (const text of ['Klara', '51', 'Behöver åtgärd', 'för svag nyckel', 'Systemet försöker igen automatiskt', 'Kör nu']) expect(html).toContain(text)
  expect(html).not.toMatch(/weak_key|not_finished|CRL|PRODAT/)
  io.rpc.mockResolvedValue({ error: { message: 'nej' }, data: null })
  expect(renderToStaticMarkup(await RecipientCheckPanel({}))).toContain('Det gick inte att läsa läget')
})
it('räknar tiden från jobbets start, så att registret och kontrollerna ryms tillsammans', async () => {
  vi.stubEnv('CRON_SECRET', 'ratt'); vi.stubEnv('EDIEL_CRL_REFRESH_CRON_SECRET', '')
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    queue = Array.from({ length: 20 }, (_, n) => String(34001 + n))
    const usual = io.rpc.getMockImplementation()!, calls: string[] = []
    let seconds = 50
    io.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      calls.push(name)
      if (name !== 'ediel_settle_registry_grid_owners_v1') return usual(name, args)
      vi.setSystemTime(Date.now() + seconds * 1000)
      return { data: { status: 'done', retired: 0, contacts: 0, verified: 2, held: 0, more: true }, error: null }
    })
    const execute = io.execute.getMockImplementation()!
    io.execute.mockImplementation(async (...args: unknown[]) => { vi.setSystemTime(Date.now() + 30_000); return execute(...args) })
    const run = async () => (await GET(new NextRequest('http://localhost/api/cron/ediel/recipient-checks', { headers: { authorization: 'Bearer ratt' } }))).json()
    // Registret tog 100 s. Då hinner två kontroller börja före 150 s.
    expect(await run()).toMatchObject({ registry: { verified: 4, stopped: 'time' }, rechecked: { stopped: 'time' }, result: { checked: 2, stopped: 'time' } })
    expect(calls).not.toContain('ediel_recheck_registry_grid_owners_v1')
    // Tog registret hela tiden börjar ingen kontroll alls.
    seconds = 160; calls.length = 0
    expect(await run()).toMatchObject({ registry: { stopped: 'time' }, result: { checked: 0, stopped: 'time' } })
    expect(calls).toEqual(['ediel_apply_grid_owner_addresses_v1', 'ediel_settle_registry_grid_owners_v1'])
  } finally { vi.useRealTimers() }
})
