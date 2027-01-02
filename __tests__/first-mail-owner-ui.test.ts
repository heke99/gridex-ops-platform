import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ session: vi.fn(), service: vi.fn(), scope: vi.fn(), platform: vi.fn(), path: vi.fn(), tables: {} as Record<string, unknown> }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/tenantQuery', () => ({
  tenantSelect: vi.fn(() => ({ eq: () => ({ in: () => ({ order: () => ({ limit: () => ({ data: [], count: 0 }) }) }) }) })),
}))
vi.mock('@/lib/supabase/tenantDb', () => ({
  tenantDb: () => ({ unscoped: () => ({ from: () => ({ select: () => ({ in: () => ({ data: [] }) }) }) }) }),
}))
vi.mock('next/cache', () => ({ revalidatePath: io.path }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Error(url) } }))
vi.mock('@/lib/admin/guards', () => ({ requireCompanyScopedActionAccess: io.scope, requirePlatformAdminActionAccess: io.platform }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc: io.session }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.service, from: vi.fn() } }))
import { approveFirstMailAction, assignFirstSendOwnerAction } from '@/app/admin/platform/go-live/first-mail-actions'
import { FirstMailConsent } from '@/components/admin/go-live/FirstMailConsent'
import { FirstSendOwner } from '@/components/admin/go-live/FirstSendOwner'
import { OwnerDecisionNotice } from '@/components/admin/go-live/OwnerDecisionNotice'
import { mailPreview, ownerMailCount, readFirstMailView, type FirstMailView } from '@/lib/email/firstMailApproval'
import { operationTaskLabel, taskResponsibility } from '@/lib/operations/taskGuide'

const id = (n: number) => 'c0000000-0000-4000-8000-00000000000' + n
const company = id(1), basis = 'a'.repeat(64)
const item = { id: id(2), stoppedAt: null, channel: 'customer_email' as const, kind: 'Avtal att signera', recipientName: 'Provkund', recipientAddress: 'kund@example.invalid', sender: 'Provbolaget',
  subject: 'Ditt elavtal', content: 'Hej! Signera avtalet.', attachments: ['avtal.pdf'], approval: { binding: id(3), basis }, obstacle: null }
const view = { globallyFrozen: false, waiting: 1, isOwner: true, ownerName: 'Provägaren', items: [item], decisions: [] } as unknown as FirstMailView
const render = (value: FirstMailView | null) => renderToStaticMarkup(createElement(FirstMailConsent, { companyId: company, view: value }))
const form = (...values: string[]) => { const data = new FormData(); values.forEach(value => data.append('first_mail', value)); return data }
const act = (data: FormData) => approveFirstMailAction(company, 'customer_email', item.id, id(3), basis, data)
beforeEach(() => {
  vi.clearAllMocks()
  io.scope.mockResolvedValue({ companyId: company, userId: id(5), isPlatformAdmin: false })
  io.service.mockResolvedValue({ data: { ownerUserId: null, decisions: [] }, error: null })
  io.session.mockResolvedValue({ data: 'queued', error: null, status: 200 })
})

it('ägaren ser mottagare, avsändare, innehåll och en knapp', () => {
  const html = render(view)
  for (const text of ['Godkänn första mejlet till kund', 'Avtal att signera', 'Provkund', 'kund@example.invalid', 'Provbolaget', 'Ditt elavtal', 'Signera avtalet', 'avtal.pdf']) expect(html).toContain(text)
  expect(html.match(/<button/g)).toHaveLength(1)
  expect(html).not.toContain('checked')
})
it('övrig personal ser vem som kan godkänna, men varken innehåll eller knapp', () => {
  const html = render({ ...view, isOwner: false, items: [] })
  expect(html).toContain('Provägaren kan godkänna')
  expect(html).not.toContain('<button')
  expect(render({ ...view, isOwner: false, items: [], ownerName: null })).toContain('Kontakta support')
})
it('visar efteråt vem som godkände och när, och inget alls när inget finns', () => {
  const html = render({ ...view, waiting: 0, items: [], decisions: [{ kind: 'Avtal att signera', actorName: 'Provägaren', approvedAt: '2026-12-31T10:00:00Z', state: 'queued', id: '1' }, { kind: 'Avtal att signera', actorName: 'Provägaren', approvedAt: '2026-12-31T10:00:00Z', state: 'unclear', id: '2' }] } as unknown as FirstMailView)
  expect(html).toMatch(/godkänt av Provägaren .*2026.*Ligger i kö och skickas automatiskt.*Leveransen är oklar\. Mejlet kan ha skickats/)
  expect(render({ ...view, waiting: 0, items: [], decisions: [] })).toBe('')
  expect(render(null)).toContain('Det gick inte att läsa')
})
it('godkänner genom ägarens egen session', async () => {
  await expect(act(form('approve'))).rejects.toThrow('/admin/operations/switches?beslut=mejl-godkant')
  expect(io.session).toHaveBeenCalledExactlyOnceWith('gridex_approve_first_mail_v1', { p_company: company, p_channel: 'customer_email', p_id: item.id, p_binding: id(3), p_basis: basis, p_confirm: true })
  expect(io.service).not.toHaveBeenCalled()
})
it('utan kryss, med dubbla svar, vid fel och i annat bolag godkänns inget', async () => {
  await expect(act(form())).rejects.toThrow('beslut=mejl-oklart')
  await expect(act(form('approve', 'approve'))).rejects.toThrow('beslut=mejl-oklart')
  expect(io.session.mock.calls.every(([, args]) => args.p_confirm === false)).toBe(true)
  io.session.mockResolvedValue({ data: null, error: { message: 'first_mail_owner_required' }, status: 400 })
  await expect(act(form('approve'))).rejects.toThrow('beslut=mejl-oklart')
  io.session.mockClear(); io.scope.mockResolvedValue({ companyId: id(9), isPlatformAdmin: false })
  await expect(act(form('approve'))).rejects.toThrow('first_mail_access_denied')
  expect(io.session).not.toHaveBeenCalled()
})
it('förhandsvisningen lämnar inte ut kundens personliga länk', () => {
  const text = mailPreview('<style>x{}</style><p>Hej</p><a href="https://example.invalid/sign/HEMLIG">Signera</a> https://example.invalid/sign/HEMLIG<script>1</script>')
  expect(text).toContain('Hej')
  expect(text).toContain('Signera')
  expect(text).not.toMatch(/HEMLIG|https?:|<|x\{\}/)
})
it('ärendet och svaret har klarspråk, okända koder visas inte', () => {
  expect(operationTaskLabel('first_mail_approval')).toBe('Första mejlet väntar på godkännande')
  expect(taskResponsibility).toBeTypeOf('function')
  expect(renderToStaticMarkup(createElement(OwnerDecisionNotice, { code: 'mejl-godkant' }))).toContain('ligger i kö')
  expect(renderToStaticMarkup(createElement(OwnerDecisionNotice, { code: '<b>x' }))).toBe('')
})

it('krockar klicket med kön frågas det igen, och är ja:et redan sparat säger sidan det', async () => {
  const busy = { data: null, error: { code: '55P03', message: 'could not obtain lock' }, status: 400 }
  io.session.mockResolvedValueOnce(busy)
  await expect(act(form('approve'))).rejects.toThrow('beslut=mejl-godkant')
  io.session.mockResolvedValue({ data: null, error: { message: 'first_mail_already_reserved' }, status: 400 })
  const decision = { channel: 'customer_email', purpose: 'x', outboxId: item.id, actorUserId: id(5), approvedAt: 'x', acceptedAt: null, first: true, state: 'queued' }
  io.service.mockResolvedValue({ data: { ownerUserId: id(5), decisions: [decision] }, error: null })
  await expect(act(form('approve'))).rejects.toThrow('beslut=mejl-sparat')
  for (const other of [{ ...decision, actorUserId: id(6) }, { ...decision, outboxId: id(7) }, { ...decision, state: 'stopped' }]) {
    io.service.mockResolvedValue({ data: { ownerUserId: id(5), decisions: [other] }, error: null })
    await expect(act(form('approve'))).rejects.toThrow('beslut=mejl-oklart')
  }
})
it('en superadmin utser med ett val och ett klick', async () => {
  const candidates = [{ membershipId: id(3), name: 'Provägaren', self: true }]
  const show = (value: Parameters<typeof FirstSendOwner>[0]['view']) => renderToStaticMarkup(createElement(FirstSendOwner, { companyId: company, view: value }))
  const html = show({ currentMembershipId: null, currentName: null, startsOver: false, candidates })
  expect(html).toContain('Ingen är utsedd'); expect(html).toContain('Provägaren (du)'); expect(html.match(/<button/g)).toHaveLength(1)
  expect(html).not.toContain('inga nya elavtal signeras')
  expect(show({ currentMembershipId: id(3), currentName: 'Provägaren', startsOver: true, candidates })).toContain('inga nya elavtal signeras')
  expect(show({ currentMembershipId: null, currentName: null, startsOver: false, candidates: [] })).not.toContain('<button')
  const data = new FormData(); data.set('owner_membership', id(3))
  io.session.mockResolvedValue({ data: 'assigned', error: null })
  await expect(assignFirstSendOwnerAction(company, data)).rejects.toThrow('beslut=utsedd-sparad')
  expect(io.platform).toHaveBeenCalled()
  expect(io.session).toHaveBeenLastCalledWith('gridex_assign_first_send_owner_v1', { p_company: company, p_membership: id(3), p_confirm: true })
  await expect(assignFirstSendOwnerAction(company, new FormData())).rejects.toThrow('beslut=utsedd-oklar')
  io.session.mockResolvedValue({ data: null, error: { message: 'first_send_owner_superadmin_required' } })
  await expect(assignFirstSendOwnerAction(company, data)).rejects.toThrow('beslut=utsedd-oklar')
})
it('saknas nyckeln till leverantören stannar mejlet innan ägarens ja reserveras', async () => {
  const { mailTransportBlocker } = await import('@/lib/email/firstMailGate')
  vi.stubEnv('VERCEL_ENV', 'production'); vi.stubEnv('GRIDEX_E2E_TARGET', undefined); vi.stubEnv('GRIDEX_E2E_ALLOW_OUTBOUND', undefined); vi.stubEnv('RESEND_API_KEY', '')
  const mail = { channel: 'customer_email' as const, id: item.id, lock: id(4), to: 'a@example.invalid', from: 'b@example.invalid', subject: 'x', html: 'x', attachments: [] }
  try {
    io.service.mockClear()
    await expect(mailTransportBlocker(company, mail)).rejects.toThrow('nyckel saknas')
    expect(io.service).not.toHaveBeenCalled()
    vi.stubEnv('RESEND_API_KEY', 'prov'); io.service.mockResolvedValue({ data: 'allowed', error: null, status: 200 })
    expect(await mailTransportBlocker(company, mail)).toBeNull()
  } finally { vi.unstubAllEnvs() }
})

it('visar avvisning bara när kontrollen medger ett nytt godkännande', () => {
  const refused = 'Mejlet kunde inte skickas.'
  expect(render({ ...view, items: [{ ...item, refused }] })).toContain(refused)
  const unclear = render({ ...view, items: [{ ...item, refused, approval: null, obstacle: 'Leveransen är oklar.' }] })
  expect(unclear).toContain('Leveransen är oklar.')
  expect(unclear).not.toContain(refused)
})

it('visar plattformsstoppet för godkännaren även innan första mejlet har nått ägarens kö', () => {
  const empty = { ...view, globallyFrozen: true, waiting: 0, items: [] }
  expect(render(empty)).toContain('Utskick av mejl är stoppade för hela plattformen')
  expect(render(empty)).toContain('första mejlet av varje slag')
  expect(render({ ...empty, isOwner: false })).toBe('')
  expect(render({ ...empty, globallyFrozen: false })).toBe('')
})

it('lovar inte utskick av godkända mejl vid stopp eller okänt läge', () => {
  const queued = { ...view, waiting: 0, items: [], decisions: [
    { kind: 'Mejl till nätägaren', actorName: 'Provägaren', approvedAt: '2026-12-31T10:00:00Z', state: 'queued' as const, id: '1' },
  ] }
  const stopped = render({ ...queued, globallyFrozen: true })
  expect(stopped).toContain('Ligger i kö')
  expect(stopped).toContain('Utskick av mejl är stoppade')
  expect(stopped).not.toContain('skickas automatiskt')
  const unknown = render({ ...queued, globallyFrozen: null })
  expect(unknown).toContain('Det gick inte att kontrollera')
  expect(unknown).not.toContain('skickas automatiskt')
  expect(render(queued)).toContain('skickas automatiskt')
})

it('hämtar spärren ur det valda bolagets översikt och tolkar aldrig saknat besked som öppet', async () => {
  for (const [raw, expected] of [[true, true], [false, false], [undefined, null], ['false', null]] as const) {
    io.service.mockResolvedValueOnce({ data: { globallyFrozen: raw, ownerUserId: id(5), decisions: [] }, error: null })
    const current = await readFirstMailView(company, id(5))
    expect(io.service).toHaveBeenLastCalledWith('gridex_first_mail_overview_v1', { p_company: company })
    expect(current).toMatchObject({ isOwner: true, globallyFrozen: expected, waiting: 0, items: [] })
  }
})

it('114 – läser stoppade mejl för den utsedda ägaren utan mottagare eller innehåll', async () => {
  const { tenantSelect } = await import('@/lib/supabase/tenantQuery')
  io.service.mockResolvedValue({ data: { ownerUserId: id(5), decisions: [] }, error: null })
  expect(await ownerMailCount(company, id(6))).toEqual({ assigned: false, waiting: null })
  expect(tenantSelect).not.toHaveBeenCalled()
  expect(await ownerMailCount(company, id(5))).toEqual({ assigned: true, waiting: 0 })
  expect(vi.mocked(tenantSelect).mock.calls).toEqual(['tenant_email_outbox', 'manual_email_outbox']
    .map(table => [company, table, 'id,blocked_at', { count: 'exact' }]))
  io.service.mockResolvedValue({ data: null, error: { code: '08006' } })
  await expect(ownerMailCount(company, id(5))).rejects.toThrow('first_mail_overview_unavailable')
})
