// Den som tar ett avtal i bruk ska före trycket se vad som saknas för bolaget, och aldrig få en teknisk spärrtext.
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ error: null as unknown, row: null as Record<string, boolean> | null, company: '' }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: (company: string) => { io.company = company; return { maybeSingle: async () => ({ data: io.row, error: io.error }) } } }))

import CompanyReadinessNotice from '@/components/admin/contracts/CompanyReadinessNotice'
import { companyGoLiveGaps, readCompanyGoLiveGaps } from '@/lib/contracts/companyReadiness'
import { CONTRACT_LIFECYCLE_REASON_MESSAGES, contractBlockerMessage, contractDatabaseErrorMessage, contractLifecycleError } from '@/lib/contracts/lifecycleErrors'
import { toSafeContractError } from '@/lib/errors/safeActionErrors'

const JARGON = /tenant|routing|canonical|immutable|snapshot|lifecycle|readiness|\bBRP\b|\bRPC\b|backfill|\bdraft\b|consumption|hourly|juridikmodul|_/i
const schema = readFileSync('supabase/schema.sql', 'utf8')
/** Alla koder som databasens funktioner för publicering kan ge, hämtade ur databasbilden. */
function codes(names: string[]) {
  const found = new Set<string>()
  for (const name of names) {
    const start = schema.indexOf(`CREATE FUNCTION public.${name}(`)
    expect(start, name).toBeGreaterThan(0)
    const open = schema.indexOf('$', start), tag = /^\$\w*\$/.exec(schema.slice(open, open + 60))![0]
    const body = schema.slice(open, schema.indexOf(tag, open + tag.length))
    for (const match of body.matchAll(/raise exception\s+'([^':]+)|'code'\s*,\s*'([^']+)'|blocker_v2\(\s*'([^']+)'|message\s*=\s*'([^']+)'|when '(\w+)' then '[^']* /gi)) {
      found.add((match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5]).split(':')[0].trim())
    }
  }
  return [...found]
}
const CODES = codes(['gridex_validate_contract_readiness_v2', 'gridex_contract_readiness_blocker_details_v1', 'gridex_publish_internal_contract_version',
  'gridex_publish_contract_channel', 'gridex_materialize_publication_price_options_v1', 'gridex_finalize_contract_publication_v1',
  'gridex_materialize_legal_bundle_version', 'gridex_required_legal_modules', 'gridex_sync_internal_offer_to_canonical', 'gridex_assert_contract_permission'])
  .filter(code => !['contract_ready', 'contract_version_published', 'contract_channel_published'].includes(code))

describe('Spärrar vid publicering', () => {
  it('hittar databasens koder', () => {
    expect(CODES.length).toBeGreaterThan(50)
    expect(CODES).toEqual(expect.arrayContaining(['tenant_go_live_not_ready', 'required_legal_module_missing', 'canonical_product_version_missing', 'PUBLICATION_TENANT_NOT_READY']))
  })
  it.each(CODES)('%s blir vanlig svenska på varje väg till användaren', code => {
    const text = contractBlockerMessage({ code, message: 'Tenantens immutable snapshot saknas.' })
    expect(Object.hasOwn(CONTRACT_LIFECYCLE_REASON_MESSAGES, code), code).toBe(true)
    expect(text).not.toMatch(JARGON)
    expect(text).toMatch(/^[A-ZÅÄÖ].*\.$/)
    const denial = contractLifecycleError({ ok: false, code: 'contract_version_not_publishable', blockers: [{ code, message: 'Tenantens immutable snapshot saknas.' }] }, 'Fel')
    for (const error of [denial, { code: 'P0001', message: code }, { code: 'P0001', message: `${code}:detalj` }, new Error(code)]) {
      const shown = toSafeContractError(error, { action: 'publish_contract_version' })
      expect(shown).toContain(text)
      expect(shown).not.toMatch(JARGON)
    }
  })
  it('alla texter som kan visas är fria från tekniska ord', () => {
    for (const [code, text] of Object.entries(CONTRACT_LIFECYCLE_REASON_MESSAGES)) expect(text, code).not.toMatch(JARGON)
    for (const code of ['42702', '42703', '23502', '23503', '23505', '23514', '42501', '55000', 'P0002']) expect(contractDatabaseErrorMessage({ code, message: 'x' }), code).not.toMatch(JARGON)
  })
  it('visar flera skäl, men aldrig en okänd teknisk text', () => {
    const many = contractLifecycleError({ ok: false, code: 'contract_version_not_publishable', blockers: [{ code: 'price_plan_missing', message: '' }, { code: 'name_missing', message: '' }] }, 'Fel')
    expect(contractDatabaseErrorMessage(many)).toContain('Prisplan saknas. Avtalets interna namn saknas.')
    expect(contractBlockerMessage({ code: 'ny_kod', message: 'Canonical tenanttilldelning saknas.' })).toContain('Kontakta plattformens support')
    expect(contractBlockerMessage({ code: 'ny_kod', message: 'Slutdatum saknas för avtalet.' })).toBe('Slutdatum saknas för avtalet.')
    for (const message of ['ny_okand_kod', 'Canonical avtalsversion krävs.', 'contract_closed_by_other_reason']) {
      expect(toSafeContractError({ code: 'P0001', message }, { action: 'x' })).toMatch(/^Avtalet kunde inte behandlas på grund av ett internt fel/)
    }
    expect(toSafeContractError(new Error('Avtal: ny drift är blockerad för bolaget. Historik kan fortfarande läsas.'), { action: 'x' })).toContain('pausat eller stängt')
  })
})

describe('Bolaget före knappen', () => {
  const ready = { has_actor_setting: true, has_brp: true, has_prodat_route: true, has_utilts_route: true, has_sender_identity: true }
  const cases = [
    ['has_actor_setting', 'actor', 'uppgifter för produktion', '/admin/companies/bolag#ediel-actor'],
    ['has_brp', 'balance', 'Balansansvarig för produktion saknas', '/admin/companies/bolag#brp'],
    ['has_prodat_route', 'approval', 'Bolaget behöver godkännas för produktion först', '/admin/platform/go-live/bolag#godkann-for-produktion-rubrik'],
    ['has_utilts_route', 'metering', 'Vägarna för mätvärden öppnas just nu. Vänta några minuter', '/admin/platform/go-live/bolag#godkann-for-produktion-rubrik'],
    ['has_sender_identity', 'sender', 'avsändare för e-post är inte bekräftad', '/admin/companies/bolag#email-domänverifiering'],
  ] as const
  const show = (gaps: ReturnType<typeof companyGoLiveGaps> | null) => renderToStaticMarkup(CompanyReadinessNotice({ gaps }))
  it('säger inget när allt är klart', () => {
    expect(companyGoLiveGaps('bolag', ready, true)).toEqual([])
    expect(show([])).toBe('')
  })
  it.each(cases)('%s har ett eget besked med länk för plattformen och utan stängd länk för bolaget', (column, key, text, href) => {
    const row = { ...ready, [column]: false }
    const platform = companyGoLiveGaps('bolag', row, true), company = companyGoLiveGaps('bolag', row, false)
    expect(platform.map(gap => gap.key)).toEqual([key])
    expect(show(platform)).toContain(text); expect(show(platform)).toContain(`href="${href}"`)
    expect(show(company)).toContain(text); expect(show(company)).not.toContain('href='); expect(show(company)).toContain('support')
    for (const html of [show(platform), show(company)]) expect(html.replace(/<[^>]*>/g, '')).not.toMatch(/tenant|routing|PRODAT|UTILTS|BRP|Ediel/i)
    expect(show(platform)).toContain(key === 'metering' ? 'Avtal kan tas i bruk om några minuter' : 'Avtal kan inte tas i bruk ännu')
  })
  it('ber ingen vänta på mätvärdesvägen förrän bolaget är godkänt', () => {
    const keys = companyGoLiveGaps('bolag', { ...ready, has_prodat_route: false, has_utilts_route: false }, true).map(gap => gap.key)
    expect(keys).toEqual(['approval'])
  })
  it('läser bara det valda bolaget och gissar inte när läsningen misslyckas', async () => {
    io.row = { ...ready, has_brp: false }
    expect((await readCompanyGoLiveGaps('bolag', true))!.map(gap => gap.key)).toEqual(['balance'])
    expect(io.company).toBe('bolag')
    io.error = { code: '08006' }
    expect(await readCompanyGoLiveGaps('bolag', true)).toBeNull()
    expect(show(null)).toContain('Det gick inte att läsa')
    io.error = null; io.row = null
    expect((await readCompanyGoLiveGaps('bolag', true))!.length).toBe(4)
  })
  it.each(cases)('databasens kontroll frågar efter %s', column => {
    const start = schema.indexOf('CREATE FUNCTION public.gridex_validate_contract_readiness_v2(')
    expect(schema.slice(start, schema.indexOf("'tenant_go_live_not_ready'", start))).toContain(`readiness.${column}`)
  })
})
