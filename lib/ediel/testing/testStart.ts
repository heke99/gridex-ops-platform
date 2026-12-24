// r4456: NY.33. Utgångsläget i provmiljön intygas separat från kundernas verkliga avtal.
const permission = 'Jag har kontrollerat att provets anläggning har ett aktivt tillstånd i testsystemet.'
const setup = new Map([
  ['2.1.1', 'Jag har kontrollerat att anläggningen har profilmätning, rapporteringsfrekvens M och månadsavräkning.'],
  ['2.1.3', 'Jag har jämfört startvärdena för testkund 11 med filen och bekräftar att uppgifterna skiljer sig.'],
  ['9.1.1', permission], ['9.2.1', permission],
])

const advice = new Map([
  ['2.3.1', 'Kör gärna 2.4.2 först.'],
  ['2.4.1', 'Slutför 2.1.1 för samma bolag först. Mätarnumret ska vara oförändrat.'],
  ['8.1.1', 'Kontrollera båda anläggningarna och jämför testkund 71 med testkund 10.'],
  ['8.1.2', 'Skilj kvittensen för mottagandet från beslutet om tillgång.'],
  ['L7', 'L7 avser Z09F eller Z09G. Kontrollera vilken variant testprofilen använder.'],
])

export function testStartGuidance(code: string) {
  return { confirmation: setup.get(code), advice: advice.get(code) }
}

export function requiresTestSetup(code: string) {
  return code === '2.4.1' || setup.has(code)
}

// null stoppar start. Övriga svar är anteckningar till körningen.
export async function checkTestStart(code: string, company: string, form: FormData): Promise<string | null> {
  if (code === '2.4.1') {
    const { tenantSelect } = await import('@/lib/supabase/tenantQuery')
    const { data, error } = await tenantSelect(company, 'ediel_test_runs', 'id')
      .eq('environment', 'test').eq('environment_type', 'tgt_test').eq('test_suite', 'PRODAT')
      .eq('role_code', 'supplier').eq('test_case_code', '2.1.1').in('status', ['completed', 'passed'])
      .order('created_at', { ascending: false }).limit(1).maybeSingle()
    if (error) throw error
    const prior = data as unknown as { id: string } | null
    return prior?.id ? 'Föregående prov 2.1.1, körning ' + prior.id : null
  }
  const confirmation = setup.get(code)
  if (!confirmation) return ''
  const evidence = form.get('testEvidence')
  if (form.get('testSetup') !== code || typeof evidence !== 'string' || !evidence.trim() ||
      evidence.length > 200 || /[\r\n]/.test(evidence)) return null
  return confirmation + ' Provreferens ' + evidence.trim()
}
