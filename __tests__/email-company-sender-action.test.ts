// Owner decision B (2026-12-19): only staff with company settings rights change the company's own
// sender, and only for the company they are working in. Two companies.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  admin: { userId: 'user-a', companyId: 'company-a', isPlatformAdmin: false } as Row,
  guardError: null as Error | null,
  guardCalls: [] as unknown[][],
  saved: [] as unknown[][],
  verifications: [] as string[],
  audits: [] as Row[],
  checkStatus: 'verified' as string,
  heldMailRelease: null as { released: number } | null,
}))

vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('next/navigation', () => ({ unstable_rethrow: () => undefined }))
vi.mock('@/lib/admin/guards', () => ({
  isPlatformAdminContext: (admin: Row) => admin.isPlatformAdmin === true,
  requireCompanyScopedActionAccess: async (...args: unknown[]) => {
    io.guardCalls.push(args)
    if (io.guardError) throw io.guardError
    return io.admin
  },
}))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: async (input: Row) => { io.audits.push(input) } }))
vi.mock('@/lib/tenant/companyFTax', () => ({ CompanyFTaxError: class extends Error {}, parseCompanyFTaxForm: () => ({}), saveCompanyFTax: async () => ({}) }))
vi.mock('@/lib/email/domainVerification', () => ({
  startDomainVerification: async (companyId: string) => { io.verifications.push(`start:${companyId}`); return { status: 'pending_dns' } },
  checkDomainVerification: async (companyId: string) => { io.verifications.push(`check:${companyId}`); return { status: io.checkStatus, heldMailRelease: io.heldMailRelease } },
}))
vi.mock('@/lib/email/companyEmailSettings', async (original) => {
  const actual = await original<typeof import('@/lib/email/companyEmailSettings')>()
  return {
    ...actual,
    saveCompanySenderSettings: async (...args: unknown[]) => {
      io.saved.push(args)
      return { before: null, after: { sender_name: 'A', sender_email: 'kundtjanst@bolaget-a.se', domain: 'bolaget-a.se', verification_status: 'not_started' }, verificationReset: true }
    },
  }
})

function form(values: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}

async function actions() {
  return import('@/app/admin/company-settings/avsandare-och-f-skatt/actions')
}

const senderForm = { sender_name: 'Kundtjänst A', sender_email: 'kundtjanst@bolaget-a.se', domain: 'bolaget-a.se', reply_to_email: 'svar@bolaget-a.se' }

beforeEach(() => {
  io.admin = { userId: 'user-a', companyId: 'company-a', isPlatformAdmin: false }
  io.guardError = null
  io.guardCalls = []
  io.saved = []
  io.verifications = []
  io.audits = []
  io.checkStatus = 'verified'
  io.heldMailRelease = null
})

describe('bolagets avsändare i bolagsinställningarna', () => {
  it('bolagets administratör sparar avsändaren för sitt eget bolag, med revisionsspår', async () => {
    const { saveCompanySenderAction } = await actions()
    const result = await saveCompanySenderAction({ ok: false, message: '' }, form({ company_id: 'company-a', ...senderForm }))
    expect(result.ok).toBe(true)
    expect(io.guardCalls[0]).toEqual(['company-a', { anyOf: ['tenants.invite', 'users.write'] }])
    expect(io.saved).toEqual([['company-a', { senderName: 'Kundtjänst A', senderEmail: 'kundtjanst@bolaget-a.se', replyToEmail: 'svar@bolaget-a.se', supportEmail: null, domain: 'bolaget-a.se' }]])
    expect(io.audits[0]).toMatchObject({ companyId: 'company-a', action: 'company_email_sender_saved' })
  })

  it('en användare i bolag A kan inte spara eller verifiera bolag B:s avsändare', async () => {
    const { saveCompanySenderAction, startCompanySenderVerificationAction, checkCompanySenderVerificationAction } = await actions()
    const posted = form({ company_id: 'company-b', ...senderForm })
    for (const action of [saveCompanySenderAction, startCompanySenderVerificationAction, checkCompanySenderVerificationAction]) {
      expect(await action({ ok: false, message: '' }, posted)).toEqual({ ok: false, message: 'Du saknar behörighet att ändra bolagets inställningar.' })
    }
    expect(io.saved).toEqual([])
    expect(io.verifications).toEqual([])
  })

  it('utan bolagsinställningsbehörighet startas ingen verifiering', async () => {
    io.guardError = new Error('Forbidden')
    const { startCompanySenderVerificationAction } = await actions()
    expect((await startCompanySenderVerificationAction({ ok: false, message: '' }, form({ company_id: 'company-a' }))).ok).toBe(false)
    expect(io.verifications).toEqual([])
  })

  it('verifieringen körs bara för det egna bolaget', async () => {
    const { startCompanySenderVerificationAction, checkCompanySenderVerificationAction } = await actions()
    await startCompanySenderVerificationAction({ ok: false, message: '' }, form({ company_id: 'company-a' }))
    const checked = await checkCompanySenderVerificationAction({ ok: false, message: '' }, form({ company_id: 'company-a' }))
    expect(checked.message).toMatch(/verifierad/)
    expect(io.verifications).toEqual(['start:company-a', 'check:company-a'])
  })

  it('ogiltig avsändare stoppas innan något sparas', async () => {
    const { saveCompanySenderAction } = await actions()
    const result = await saveCompanySenderAction({ ok: false, message: '' }, form({ company_id: 'company-a', ...senderForm, sender_email: 'kundtjanst@annan.se' }))
    expect(result).toEqual({ ok: false, message: 'Avsändaradressen måste ligga på domänen som verifieras.' })
    expect(io.saved).toEqual([])
  })

  // Owner decision 2026-12-20 ("Alla kundmejl"): customer mail waits for the verified domain; the
  // platform sender is never promised for it.
  it('QB23: meddelandena säger att kundmejlen väntar tills domänen är verifierad', async () => {
    const { startCompanySenderVerificationAction, checkCompanySenderVerificationAction } = await actions()
    const started = await startCompanySenderVerificationAction({ ok: false, message: '' }, form({ company_id: 'company-a' }))
    expect(started).toMatchObject({ ok: true, message: expect.stringMatching(/steg 2[\s\S]*Kontrollera[\s\S]*väntar kundmejlen/) })
    expect(started.message).not.toMatch(/plattformens avsändare/)
    io.checkStatus = 'pending_dns'
    expect(await checkCompanySenderVerificationAction({ ok: false, message: '' }, form({ company_id: 'company-a' })))
      .toMatchObject({ ok: true, message: expect.stringMatching(/syns inte ännu[\s\S]*väntar kundmejlen/) })
    io.checkStatus = 'failed'
    expect(await checkCompanySenderVerificationAction({ ok: false, message: '' }, form({ company_id: 'company-a' })))
      .toMatchObject({ ok: false, message: expect.stringMatching(/misslyckades[\s\S]*Domänstatus/) })
  })

  it('QB23: verifierad domän säger hur många väntande kundmejl som skickas', async () => {
    const { checkCompanySenderVerificationAction } = await actions()
    io.heldMailRelease = { released: 3 }
    expect(await checkCompanySenderVerificationAction({ ok: false, message: '' }, form({ company_id: 'company-a' })))
      .toEqual({ ok: true, message: 'Domänen är verifierad. Kundmejl skickas nu från bolagets avsändare. 3 väntande mejl skickas.' })
    io.heldMailRelease = { released: 0 }
    expect(await checkCompanySenderVerificationAction({ ok: false, message: '' }, form({ company_id: 'company-a' })))
      .toEqual({ ok: true, message: 'Domänen är verifierad. Kundmejl skickas nu från bolagets avsändare.' })
  })
})
