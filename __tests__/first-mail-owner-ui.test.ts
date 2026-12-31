import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ session: vi.fn(), service: vi.fn(), scope: vi.fn(), platform: vi.fn(), path: vi.fn(), tables: {} as Record<string, unknown> }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: io.path }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Error(url) } }))
vi.mock('@/lib/admin/guards', () => ({ requireCompanyScopedActionAccess: io.scope, requirePlatformAdminActionAccess: io.platform }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc: io.session }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.service, from: vi.fn() } }))
import { approveFirstMailAction } from '@/app/admin/platform/go-live/first-mail-actions'
import { FirstMailConsent } from '@/components/admin/go-live/FirstMailConsent'
import { OwnerDecisionNotice } from '@/components/admin/go-live/OwnerDecisionNotice'
import { mailPreview, type FirstMailView } from '@/lib/email/firstMailApproval'
import { operationTaskLabel, taskResponsibility } from '@/lib/operations/taskGuide'

const id = (n: number) => 'c0000000-0000-4000-8000-00000000000' + n
const company = id(1), basis = 'a'.repeat(64)
const item = { id: id(2), channel: 'customer_email' as const, kind: 'Avtal att signera', recipientName: 'Provkund', recipientAddress: 'kund@example.invalid', sender: 'Provbolaget',
  subject: 'Ditt elavtal', content: 'Hej! Signera avtalet.', attachments: ['avtal.pdf'], approval: { binding: id(3), basis }, obstacle: null }
const view = { waiting: 1, isOwner: true, ownerName: 'Provägaren', items: [item], decisions: [] } as unknown as FirstMailView
const render = (value: FirstMailView | null) => renderToStaticMarkup(createElement(FirstMailConsent, { companyId: company, view: value }))
const form = (...values: string[]) => { const data = new FormData(); values.forEach(value => data.append('first_mail', value)); return data }
const act = (data: FormData) => approveFirstMailAction(company, 'customer_email', item.id, id(3), basis, data)
beforeEach(() => {
  vi.clearAllMocks()
  io.scope.mockResolvedValue({ companyId: company, isPlatformAdmin: false })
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
  const html = render({ ...view, waiting: 0, items: [], decisions: [{ kind: 'Avtal att signera', actorName: 'Provägaren', approvedAt: '2026-12-31T10:00:00Z', sent: false }] } as unknown as FirstMailView)
  expect(html).toMatch(/godkänt av Provägaren .*2026.*Inte skickat ännu/)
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
