const texts: Record<string, string> = {
  'mejl-godkant': 'Mejlet är godkänt och ligger i kö för att skickas.',
  'mejl-sparat': 'Ditt godkännande är sparat. Nedan ser du om mejlet har skickats.',
  'mejl-stoppat': 'Mejlet är godkänt men stoppat av något annat. Kontrollera bolagets driftstatus.',
  'mejl-oklart': 'Godkännandet kunde inte bekräftas. Läs mejlet nedan och försök igen.',
  'utsedd-sparad': 'Valet är sparat och gäller tills du ändrar det.',
  'utsedd-samma': 'Personen är redan utsedd. Inget ändrades.',
  'utsedd-oklar': 'Valet kunde inte sparas. Nedan ser du vem som är utsedd.',
  'svarslarm-sparat': 'Valet är sparat. Nedan ser du vem som får mejlen.',
  'svarslarm-samma': 'Valet är oförändrat.',
  'svarslarm-oklart': 'Det gick inte att bekräfta valet. Kontrollera vem som får mejlen nedan innan du försöker igen.',
  'anmalan-godkand': 'Ditt beslut är sparat. Inget skickades när du godkände.',
  'anmalan-oklar': 'Beslutet kunde inte bekräftas. Se vad som gäller nedan.',
  'automatik-sparad': 'Inställningen är sparad. Inget skickades av ändringen.',
  'matmejl-pa': 'Mejl till nätägaren är på. Väntande mejl skickas vid nästa körning.',
  'matmejl-av': 'Mejl till nätägaren är av. Inga fler mejl om mätvärden skickas.',
  'matmejl-oklart': 'Ändringen kunde inte bekräftas. Se vad som gäller nedan.',
  'automatik-oklar': 'Ändringen kunde inte bekräftas. Se vad som gäller nedan.',
}
/** Svaret efter ägarens beslut. Okända värden i adressen visas inte. */
export function OwnerDecisionNotice({ code }: { code: string | string[] | undefined }) {
  if (typeof code !== 'string' || !Object.hasOwn(texts, code)) return null
  const saved = ['mejl-godkant', 'mejl-sparat', 'utsedd-sparad', 'utsedd-samma', 'anmalan-godkand', 'automatik-sparad', 'svarslarm-sparat', 'svarslarm-samma', 'matmejl-pa', 'matmejl-av'].includes(code)
  return <p role="status" className={`rounded-xl border p-4 text-sm font-semibold ${saved ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>{texts[code]}</p>
}
