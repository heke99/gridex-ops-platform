// r4456: 19.4
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import ReadinessPage from '@/app/admin/ediel/auto-readiness/page'

vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: async () => ({}) }))
vi.mock('@/app/admin/ediel/auto-readiness/actions', () => ({
  applyActorAutoSendReadinessAction: vi.fn(), confirmSafeBlankSubaddressesAction: vi.fn(),
  refreshActorCertificatesAction: vi.fn(), runActorReadinessBackfillAction: vi.fn(),
}))
const route = Object.freeze({
  actor_id: 'a', actor_name: 'Testel', actor_roles: ['electricity_supplier'], route_id: 'r',
  message_family: 'PRODAT', environment: 'production', readiness_status: 'blocked',
  blocking_reasons: ['party_id_mismatch', 'route_not_verified', 'private_detail'],
  warnings: ['certificate_check_due'], certificate_status: 'expires_soon',
})
vi.mock('@/lib/ediel/operations/actorAutoReadiness', () => ({
  listActorSendReadiness: async () => [route],
}))
const history = vi.hoisted(() => ({ runs: [] as string[], page: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from(table: string) {
    if (table === 'platform_actor_readiness_checks') {
      const filters: Record<string, string> = {}
      const checks = {
        select: (fields: string, options: unknown) => { Object.assign(filters, { fields, options }); return checks },
        eq: (field: string, value: string) => { filters[field] = value; return checks },
        order: (key: string) => { filters.order = key; return checks },
        range: (start: number, end: number) => history.page(filters, start, end),
      }
      return checks
    }
    const query = {
      select: () => query, limit: () => query, order: () => query, not: () => query, is: () => query, eq: () => query, in: () => query, or: () => query,
      then: (resolve: (result: unknown) => void) => resolve(table === 'platform_actor_readiness_runs'
        ? { data: [...history.runs.map(id => ({ id, run_type: 'auto_send_apply', status: id === 'issues' ? 'completed_with_issues' : 'completed', finished_at: id === 'incomplete' ? null : '2026-12-01',
          checked_actor_count: 0, checked_route_count: 0, auto_enabled_count: 1, auto_disabled_count: 0 })), { id: 'check', run_type: 'certificate_refresh', status: 'completed_with_issues' }] }
        : { error: { message: 'permission denied private_detail' } }),
    }
    return query
  },
} }))

it('anger svenska kontrollsteg per hinder och skiljer på ofullständig läsning och varningar', async () => {
  const html = renderToStaticMarkup(await ReadinessPage({}))
  expect(html).toContain('Kontrollera aktörens Ediel-ID')
  expect(html).toContain('Verifiera sändningsvägen')
  expect(html).toContain('Kontrollera certifikatet nu')
  expect(html).toContain('Kontrollera underlaget för sändningsvägen')
  expect(html).toContain('Certifikatkontroll · Klar med avvikelser')
  expect(html).toContain('Certifikatkontrollerna kunde inte läsas')
  expect(html).not.toMatch(/permission denied|private_detail|route_not_verified|certificate_check_due|party_id_mismatch|completed_with_issues/)
  expect(route.blocking_reasons).toEqual(['party_id_mismatch', 'route_not_verified', 'private_detail'])
})

vi.mock('@/lib/tenant/scope', () => ({ getOperationalCompanyScope: async () => ({ companyId: null }) }))
vi.mock('@/app/admin/ediel/certificates/actions', () => ({
  archiveEdielCertificateAction: vi.fn(), deleteEdielCertificateAction: vi.fn(),
  importEdielP12CertificateAction: vi.fn(), validateEdielP12EnvCertificateAction: vi.fn(),
}))
vi.mock('@/app/admin/ediel/test-center/actions', () => ({
  prepareEdielTestCenterRunAction: vi.fn(), releaseEdielTestRunLockAction: vi.fn(),
}))

it('visar svenska val på certifikatsidan med ursprungliga formulärvärden', async () => {
  const { default: Certificates } = await import('@/app/admin/ediel/certificates/page')
  const html = renderToStaticMarkup(await Certificates({
    searchParams: Promise.resolve({ certStatus: 'error', certMessage: 'sql_error private_detail' }),
  }))
  expect(html).toContain('Certifikaten kunde inte läsas')
  expect(html).toContain('Kontrollera certifikatets uppgifter')
  expect(html).toContain('<option value="platform_shared" selected="">Delat på plattformen</option>')
  expect(html).toContain('<option value="tenant_owned">Bolagets eget</option>')
  expect(html).toContain('<option value="route_specific">För en sändningsväg</option>')
  expect(html).toContain('<option value="inbound_private" selected="">Vårt privata certifikat</option>')
  const purpose = /<select[^>]* name="certificatePurpose"[^>]*>(.*?)<\/select>/.exec(html)?.[1]
  expect(purpose).toContain('<option value="encryption" selected="">Kryptering</option>')
  expect(purpose).toContain('<option value="both">Kryptering och signering</option>')
  expect(purpose).toContain('<option value="signing">Signering</option>')
  expect(html).not.toMatch(/permission denied|private_detail|>production<|>platform_shared</)
})

it('lämnar inte ut databasfel från testmiljön vid saknade lås eller körningshistorik', async () => {
  const { default: TestCenter } = await import('@/app/admin/ediel/test-center/page')
  const html = renderToStaticMarkup(await TestCenter({
    searchParams: Promise.resolve({ runStatus: 'error', runMessage: 'sql_error private_detail' }),
  }))
  expect(html).toContain('Testkörningarna kunde inte läsas')
  expect(html).toContain('Testlåsen kunde inte läsas')
  expect(html).toContain('Kontrollera testunderlaget')
  expect(html).not.toMatch(/permission denied|private_detail|Inga testkörningar ännu/)
})

it.each([
  ['Secret reference måste börja med env:, till exempel env:EDIEL_PRODUCTION_SMIME_P12_BASE64.', 'Börja hänvisningen med env:'],
  ['P12 secret reference pekar på PRIVATE_DETAIL, men env-värdet finns inte i runtime. Lägg in variabeln i Vercel Production och redeploya.', 'Miljövariabeln för P12 saknas'],
  ['Både P12 secret reference och password secret reference krävs för env-baserad inbound-dekryptering.', 'både P12 och lösenordet'],
  ['PIN/lösenord krävs när inklistrat innehåll är base64-kodad .p12/.pfx.', 'Ange PIN eller lösenord'],
  ['P12-certifikatet kunde inte öppnas med angiven PIN. Kontrollera PIN och att filen är en giltig .p12/.pfx. PRIVATE_DETAIL', 'Kontrollera PIN och att filen'],
  ['Certifikatuppladdning stöder .p12/.pfx för privata certifikat och .pem/.cer/.crt för mottagarens publika certifikat.', 'Välj .p12 eller .pfx'],
  ['P12/PFX med privat nyckel får inte importeras som mottagarcertifikat. Importera mottagarens publika .cer/.pem som outbound_recipient i stället.', 'Välj mottagarens publika certifikat'],
])('ger nästa steg för certifikat utan att visa tekniska detaljer (%s)', async (certMessage, expected) => {
  const { default: Certificates } = await import('@/app/admin/ediel/certificates/page')
  const html = renderToStaticMarkup(await Certificates({ searchParams: Promise.resolve({ certStatus: 'error', certMessage }) }))
  expect(html).toContain(expected)
  expect(html).not.toMatch(/PRIVATE_DETAIL|secret reference|outbound_recipient i stället/)
})

it('visar vilka uppgifter som saknas för testet', async () => {
  const { default: TestCenter } = await import('@/app/admin/ediel/test-center/page')
  const runMessage = 'Bolag, testkund, Ediel-meddelande och fakturamånad krävs.'
  const html = renderToStaticMarkup(await TestCenter({ searchParams: Promise.resolve({ runStatus: 'error', runMessage }) }))
  expect(html).toContain(runMessage)
})

it.each([
  ['Ett AGT-test är redan aktivt. Avsluta eller markera det som misslyckat innan du startar ett nytt.', 'Ett AGT-test är redan aktivt.'],
  ['Fakturatest blockerad: billing-underlaget innehåller mätvärdesluckor.', 'Mätvärden saknas'],
  ['Test Center fakturamånad måste anges som YYYY-MM.', 'Ange fakturamånaden som ÅÅÅÅ-MM.'],
  ['ambiguous_active_ediel_mailbox_binding', 'Flera aktiva brevlådor'],
  ['Okänt Ediel-testfall: PRIVATE_DETAIL', 'Välj ett känt testfall'],
])('förklarar teststoppet %s', async (runMessage, expected) => {
  const { default: TestCenter } = await import('@/app/admin/ediel/test-center/page')
  const html = renderToStaticMarkup(await TestCenter({ searchParams: Promise.resolve({ runStatus: 'error', runMessage }) }))
  expect(html).toContain(expected)
  expect(html).not.toContain('PRIVATE_DETAIL')
})


async function runHistory(id?: string, runs = ['recent', 'earlier']) {
  history.runs = runs
  try {
    return renderToStaticMarkup(await ReadinessPage({ searchParams: Promise.resolve({ autoRun: id }) }))
  } finally { history.runs = []; history.page.mockReset() }
}

it('räknar hela kontrolljournalen utan att blanda ihop ändringar och kontroller', async () => {
  const rows = Array.from({ length: 1160 }, (_, i) => ({
    id: 'check-' + i, run_id: 'earlier', actor_id: 'actor-' + (i % 528), route_id: 'route-' + i,
  }))
  const calls: unknown[] = []
  history.page.mockImplementation((filters, start, end) => {
    calls.push([filters, start, end])
    return { data: rows.slice(start, end + 1), count: rows.length, error: null }
  })
  const html = await runHistory('earlier')
  const expected = { fields: 'id,run_id,actor_id,route_id', options: { count: 'exact' }, run_id: 'earlier', check_type: 'auto_send', order: 'id' }
  expect(calls).toEqual([[expected, 0, 999], [expected, 1000, 1999]])
  expect(html).toContain('sparad kontrolljournal för hela plattformen, alla miljöer och meddelandetyper')
  expect(html).toContain('Kontrollerade aktörer 528')
  expect(html).toContain('Kontrollerade sändningsvägar 1160')
  expect(html).toContain('Automatiska utskick på 1')
  expect(html).toContain('autoRun=recent')
  expect(html).not.toContain('actor-527')
})

it('räknar unika vägar och väljer senaste avslutade körning vid främmande id', async () => {
  const row = { actor_id: 'a', route_id: 'r', run_id: 'recent' }
  let read = ''
  history.page.mockImplementation(filters => {
    read = filters.run_id
    return { data: [{ ...row, id: '1' }, { ...row, id: '2' }], count: 2, error: null }
  })
  const html = await runHistory('foreign')
  expect(read).toBe('recent')
  expect(html).toContain('Kontrollerade sändningsvägar 1')
  expect(html).toContain('Kontrollerade aktörer 1')
})

it('visar en tom kontrolljournal utan att ange att vägarna är klara', async () => {
  history.page.mockResolvedValue({ data: [], count: 0, error: null })
  const html = await runHistory()
  expect(html).toContain('Inga kontrollerade sändningsvägar finns i historiken')
  expect(html).not.toMatch(/Kontrollerade aktörer 0|Kontrollerade sändningsvägar 0/)
  expect(html).toContain('Automatiska utskick på 1')
  expect(html).not.toContain('Kontroll av automatiska utskick · Klar')
})

it.each(['partial', 'duplicate', 'foreign', 'count', 'missing', 'error', 'throw'])('visar inga missvisande kontrollantal vid %s', async fault => {
  const row = { id: '1', run_id: 'recent', actor_id: 'a', route_id: 'r' }
  history.page.mockResolvedValueOnce({ data: [row], count: 2, error: null })
  history.page.mockImplementation(() => {
    if (fault === 'throw') throw Error('private_detail')
    return {
      data: fault === 'partial' ? [] : [{ ...row, id: fault === 'duplicate' ? '1' : '2',
        run_id: fault === 'foreign' ? 'other' : 'recent', route_id: fault === 'missing' ? null : 'r2' }],
      count: fault === 'count' ? 3 : 2, error: fault === 'error' ? { message: 'private_detail' } : null,
    }
  })
  const html = await runHistory()
  expect(html).toContain('Kontrollunderlaget kunde inte bekräftas')
  expect(html).not.toMatch(/Kontrollerade sändningsvägar|private_detail|Kontroll av automatiska utskick · Klar/)
  expect(html).toContain('Certifikatkontroll · Klar med avvikelser')
})

it('bekräftar aldrig en körning som saknar sluttid', async () => {
  let reads = 0
  history.page.mockImplementation(() => { reads++; return { data: [], count: 0, error: null } })
  const html = await runHistory('incomplete', ['incomplete'])
  expect(reads).toBe(0)
  expect(html).toContain('Sluttid saknas')
  expect(html).not.toMatch(/Kontroll av automatiska utskick · Klar|Kontrollerade aktörer|Kontrollerade sändningsvägar/)
})

it.each(['issues', 'recent'])('behåller tidigare avvikelser när valet är %s', async selection => {
  history.page.mockResolvedValue({ data: [], count: 0, error: null })
  const html = await runHistory(selection, ['recent', 'issues'])
  expect(html).toContain('Kontroll av automatiska utskick · Avslutad med avvikelser')
  expect(html).not.toContain('Kontroll av automatiska utskick · Klar')
})
