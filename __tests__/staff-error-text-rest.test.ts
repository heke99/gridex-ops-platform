// H58/H65: personal ser aldrig databasens eller biblioteks egen text, men våra egna svenska fel visas.
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ rpcError: null as unknown, url: '' }))
class Redirect extends Error { digest = 'NEXT_REDIRECT;replace' }
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { io.url = decodeURIComponent(url); throw new Redirect('redirect') } }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: 'u' }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async () => ({ data: null, error: io.rpcError }) } }))
vi.mock('@/lib/legal/platformLegalTemplates', () => ({ copyPublishedTemplatesToCompanies: vi.fn(), listLegalTemplateCompanies: vi.fn(), summarizeCopyResults: vi.fn() }))

import { createPlatformLegalTemplateAction } from '@/app/admin/platform/legal-templates/actions'
import { CANONICAL_LEGAL_MODULES } from '@/lib/legal/canonicalModules'
import { userFacingMessage } from '@/lib/http/userMessage'

const show = (error: unknown) => userFacingMessage(error, { fallback: 'Försök igen.', context: 'test' })
beforeEach(() => { io.url = ''; vi.spyOn(console, 'error').mockImplementation(() => undefined) })

describe('våra egna fel med en maskinkod', () => {
  it('visar den svenska texten', () => {
    expect(show(Object.assign(new Error('Avtalet är redan signerat.'), { code: 'contract_already_signed' }))).toBe('Avtalet är redan signerat.')
  })
  it('döljer fel från databasen, nätverket och Supabase', () => {
    expect(show(Object.assign(new Error('Okänd kolumn kund'), { code: '42703' }))).toBe('Försök igen.')
    expect(show(Object.assign(new Error('Something odd'), { code: 'PGRST301' }))).toBe('Försök igen.')
    expect(show(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }))).toBe('Försök igen.')
    const auth = Object.assign(new Error('User not found'), { code: 'user_not_found' }); auth.name = 'AuthApiError'
    expect(show(auth)).toBe('Försök igen.')
    expect(show(Object.assign(new Error('contract_already_signed'), { code: 'contract_already_signed' }))).toBe('Försök igen.')
  })
})

describe('gemensamma avtalsmallar', () => {
  async function create(fields: Record<string, string>) {
    const form = new FormData()
    for (const [key, value] of Object.entries({ type: CANONICAL_LEGAL_MODULES[0], version: 'v1', title: 'Rubrik', body: 'Text', ...fields })) form.set(key, value)
    await createPlatformLegalTemplateAction(form).catch((error) => { if (!(error instanceof Redirect)) throw error })
    return io.url
  }
  it('visar svensk hjälp när ett fält saknas', async () => {
    expect(await create({ version: '' })).toContain('Ange version.')
  })
  it('döljer databasens text', async () => {
    io.rpcError = Object.assign(new Error('duplicate key value violates unique constraint "legal_template_versions_key"'), { code: '23505' })
    const url = await create({})
    expect(url).toContain('Mallen kunde inte skapas.')
    expect(url).not.toContain('constraint')
  })
})

it('statusval för nätägarärenden och mätvärden är på svenska', () => {
  for (const file of ['app/admin/metering/_components.tsx', 'app/admin/operations/grid-owner-requests/[id]/page.tsx', 'components/admin/masterdata/MeteringPointForm.tsx']) {
    expect(readFileSync(file, 'utf8')).not.toMatch(/<option value="[a-z_]+">(Pending|Sent|Received|Failed|Cancelled|Queued|Prepared|Draft|Consumption|Production|Estimated|Adjustment|Mixed)/)
  }
})
