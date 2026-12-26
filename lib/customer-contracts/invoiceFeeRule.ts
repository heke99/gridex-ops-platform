/**
 * Fakturaavgift på elavtal, elmarknadslagen (2026:1281) 12 kap. 28 §, i sak samma regel som 9 kap. 27 § ellagen (25.18).
 * En elanvändare betalar inget för att få sin faktura. Det gäller konsumenter, företag och föreningar, och både
 * elektronisk faktura och pappersfaktura. Produktionsavtal, påminnelse- och kravavgifter och övriga avgifter berörs inte.
 * Nya avtal med avgift nekas, och databasen har samma spärr (gridex_guard_consumer_invoice_fee_v1). Äldre avtal ändras
 * inte, men nya fakturor får ingen rad för avgiften. Ren modul utan databas.
 */
export const INVOICE_FEE_REFUSAL_CODE = 'consumer_contract_invoice_fee_not_allowed'

export const INVOICE_FEE_REFUSED_MESSAGE =
  'Fakturaavgiften ska vara 0 kr. En elanvändare får inte betala för att få sin faktura, inte heller på papper (12 kap. 28 § elmarknadslagen).'
export const OFFER_INVOICE_FEE_REFUSED_MESSAGE =
  'Avtalsmallen har en avgift för fakturan och kan inte tecknas. Publicera en version utan avgiften eller välj en annan mall.'
export const INVOICE_FEE_NOTICE =
  'Fakturaavgiften är 0 kr för alla elavtal, även för företag och för faktura på papper (12 kap. 28 § elmarknadslagen). Äldre avtal ändras inte, men avgiften tas inte med på nya fakturor. Påminnelse- och kravavgifter berörs inte.'
export const OFFER_INVOICE_FEE_MESSAGE =
  'Mallen har en fakturaavgift och kan inte tecknas. Publicera en version med 0 kr i fakturaavgift.'
/** Står i fakturaunderlaget när avtalet har en avgift som inte tas ut. */
export const INVOICE_FEE_WAIVED_NOTICE = 'Fakturaavgift 0 kr enligt lag'

type Fields = Record<string, unknown>
const fields = (value: unknown): Fields => value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {}
const FEE_CODES = ['invoice_fee', 'invoice_administration_fee']
// Samma mönster finns i gridex_is_invoice_fee_component_v1, senast i 20270120676101. Ändra båda.
// "Faktureras" och "på slutfakturan" säger hur avgiften tas ut, inte vad den gäller: "Startavgift för ny kund faktureras en gång" är tillåten.
// En fras får löpa över flera fält fram till första fakturaordet. Stanna där även vid
// "kopia på faktura", så att en separat avgift i nästa fält inte försvinner med det som ingår.
const FEE_NAME = /pappersfaktur[a-zåäö]*|pappers[ _\n-]?avgift|paper[ _\n-]?invoice|invoice[ _\n-]?(administration[ _\n-]?)?fee|faktur[a-zåäö]*[ _-]?(administrations?[ _\n-]?)?avgift|avi(serings)?[ _\n-]?avgift/
const FEE_ACTION = /((avgift|tillägg|kostnad|porto)\s(för|per)|utskick\sav)\s((?!faktur|(\s(på|med|utan)\s((den|din|er|en|nästa|första|sista|kommande|samma|varje|vanliga|ordinarie|månadens|elektronisk)\s)*(e-|[a-zåäö]*)|\s(i|till|vid|via)\sslut)faktur)[a-zåäö \n])*(e-)?faktur(?!er(as|ad|at|ade|ades|ats)(?![a-zåäö]))[a-zåäö]*|(avgift|tillägg|kostnad|porto)\sför\s((?![a-zåäö]*faktur)[a-zåäö]+[ \n])*(kopi|utskrift|utskick|specifikation|papper)[a-zåäö]*[ \n]på[ \n]((?!faktur)[a-zåäö \n])*faktur(?!er(as|ad|at|ade|ades|ats)(?![a-zåäö]))[a-zåäö]*/
const FEE_WORDS = new RegExp(`${FEE_NAME.source}|${FEE_ACTION.source}`)
const DELIVERY_FEE_WORDS = /(avgift|tillägg|kostnad|porto)\sför\s(att\s(e-?)?faktureras(?![a-zåäö])|(betalning|att\sbetala)\s(på|med)\s((en|din|er|vår|elektronisk)\s)*(e-?|pappers)?faktur(a|an|or|orna)(?![a-zåäö]))/
// Blanksteg och fältgränser betyder samma sak inne i en fras. Ett nytt namn börjar i ett eget fält
// eller efter plus eller semikolon. Håll isär "Rad på fakturan" och "Avgift för flytt".
const SPLIT_FEE_WORDS = /((den|din|er|vår|dina|era|våra|varje|elektronisk|elektroniska)[ \n])*(e-?)?faktur[a-zåäö]*([ _-]?|\n(?!avgift\sför\s))(administrations?[ _\n-]?)?avgift/
// Ett undantag avser bara den tjänst som följer direkt. Tillåt en delad beskrivning av
// fakturan men låt inte exempelvis "utan avgift för flytt" nå nästa avgift på samma rad.
const INCLUDED_PREFIX = /(?<![a-zåäö])(inkl(\.|usive|uderar|uderas|uderad|uderat|uderade)?|utan|ingen|inga|(?<!(ingår|inkludera[dts])\s)(ej|inte))\s(extra\s)?/
const INCLUDED_SERVICE = /((administrations)?(avgift|tillägg|kostnad|porto)\s(för|per)\s)?((en|ett|den|de|din|er|vår|dina|era|våra|alla|varje|extra|elektronisk|elektroniska|månatlig|månatliga|att|få|skicka|(kopi[a-zåäö]*|utskrift|utskick|specifikation|papper)\s(av|på)|skickad|skickade|utskickad|utskickade)\s)*/
const INCLUDED_BILLING = new RegExp(
  `${INCLUDED_PREFIX.source}(${DELIVERY_FEE_WORDS.source}|${INCLUDED_SERVICE.source}(${FEE_NAME.source}|(e-?|slut)?faktur[a-zåäö]+))`, 'g',
)
const FEE_START = /(^|\n|[+;]) ?(?<![:(–-]\s)(extra\s|administrations|m[åa]nads)?/
// Pröva vad som ingår även på tillägg utan känd kod. "Inkl. moms" är inte en fri faktura.
const FEE_END = /(?![a-zåäö])(?!(\s(på|via|per|med|som)\s[a-zåäö-]+)?[\s,:(–-]*(är\s)?(ingår(?!\s*(ej|inte|icke|moms))|inkludera[dts](?!\s*(ej|inte|icke|moms))|inkl(\.|usive)?(?=\s*($|[,;)–-])|\si\s|\sm[åa]nadsavgift)|utan\s([a-zåäö]+\s)?(kostnad|avgift|tillägg)|gratis|kostnadsfri|0([,.]0+)?\s?(kr|sek)))/
const EXPLICIT_FEE_WORDS = new RegExp(
  `${FEE_START.source}(${FEE_WORDS.source}|${DELIVERY_FEE_WORDS.source}|${SPLIT_FEE_WORDS.source})${FEE_END.source}`,
)
const ADDON_FEE_WORDS = new RegExp(`(${FEE_WORDS.source}|${DELIVERY_FEE_WORDS.source})${FEE_END.source}`)
const OTHER_FEE_WORDS = /påminn|paminn|krav|inkass|dröjsm|drojsm|reminder|collection|dunning|overdue|late[ _\n-]?(fee|payment)/
// En påminnelse om en faktura kan vara delad över fält. Avsluta vid fakturan så att
// ett eget avgiftsnamn efter den fortfarande bedöms för sig.
const REMINDER_INVOICE = /(\s(om|av)\s((en|den|de|din|dina|er|era|vår|våra|elektronisk|elektroniska|obetald|obetalda|förfallen|förfallna)\s)*(e-?|pappers)?faktur(a|an|or|orna)(?![a-zåäö]))?/
const OTHER_FEE_TERM = new RegExp(String.raw`(?<![a-zåäö])([a-zåäö-]+\s(för|vid)\s((en|ett)\s)?)?[a-zåäö]*(${OTHER_FEE_WORDS.source})[a-zåäö]*${REMINDER_INVOICE.source}`, 'g')
// En negation i parentes ska inte skilja avgiften från exempelvis "ingår" eller "0 kr".
const OTHER_FEE_NOTE = / ?\((ej|inte|ingen|inga|utan)\s((en|ett)\s)?@\)/g

// Andra kända avgifter. Administrationsavgiften är inte med: vad den avser framgår bara av namnet.
const OTHER_FEE_CODES = ['monthly_fee', 'fixed_monthly_fee', 'start_fee', 'break_fee', 'variable_fee', 'spot_markup', 'fixed_markup', 'markup_ore_per_kwh',
  'fixed_price', 'green_energy_fee', 'green_fee', 'elcertificate_fee', 'balancing_fee', 'environmental_fee']
const MONTHLY_FEE_WORDS = /månadsavgift|manadsavgift/
// En månadsavgift för själva pappersfakturan. "Månadsavgift, pappersfaktura ingår" är däremot en vanlig månadsavgift.
// "Inkl." och "utan" räknas bara när de gäller fakturan: "(inkl. moms)" och "(utan moms)" säger inget om den, och "ingår ej" är en avgift.
// Detsamma gäller en avgift för fakturan i sig: "Månadsavgift för e-faktura", "för varje faktura" (25.23d). "Månadsavgift, faktureras månadsvis" är vanlig.
// Står fakturan i en egen sats efter månadsavgiften, "Månadsavgift (pappersfaktura ingår ej)", gäller avgiften elavtalet.
const PAPER_MONTHLY_WORDS = /m[åa]nadsavgift( för (att (få|skicka) )?((en|ett|din|dina|er|era|den|de|alla|varje|månatlig|månatliga|skickad|skickade|utskickad|utskickade) )*| )(pappersfaktur[a-zåäö]*|faktura på papper)(?![a-zåäö]*[ ,:(–-]*(är )?(ingår(?! *(ej|inte|icke|moms))|inkludera[dts](?! *(ej|inte|icke|moms))|inkl(\.|usive)?(?= *($|[,;)–-])| i | m[åa]nadsavgift)|utan ([a-zåäö]+ )?(kostnad|avgift|tillägg)|gratis|kostnadsfri|0([,.]0+)? ?(kr|sek)))|m[åa]nadsavgift ?[:(–-] ?(pappersfaktur[a-zåäö]*|faktura på papper)(?![a-zåäö]*[ ,:(–-]*((är )?(ingår(?! *(ej|inte|icke|moms))|inkludera[dts](?! *(ej|inte|icke|moms))|inkl(\.|usive)?(?= *($|[,;)–-])| i | m[åa]nadsavgift)|utan ([a-zåäö]+ )?(kostnad|avgift|tillägg)|gratis|kostnadsfri|0([,.]0+)? ?(kr|sek))|(är )?(ingår|inte |ej |icke )))|m[åa]nadsavgift( för (att (få|skicka) )?((en|ett|din|dina|er|era|den|de|alla|varje|månatlig|månatliga|skickad|skickade|utskickad|utskickade) )*)(e-?|elektronisk |elektroniska )?faktur(a|an|or|orna)(?![a-zåäö])(?!( (på|via|per|med|som) [a-zåäö-]+)?[ ,:(–-]*(är )?(ingår(?! *(ej|inte|icke|moms))|inkludera[dts](?! *(ej|inte|icke|moms))|inkl(\.|usive)?(?= *($|[,;)–-])| i | m[åa]nadsavgift)|utan ([a-zåäö]+ )?(kostnad|avgift|tillägg)|gratis|kostnadsfri|0([,.]0+)? ?(kr|sek)))|pappersfaktur[a-zåäö]*[ ,:(–-]+m[åa]nadsavgift/

/**
 * Är priskomponenten en avgift för fakturan, på papper eller elektroniskt? Läser både sparade rader och prismotorns.
 * Koden och villkoren går före namnet: en månadsavgift som nämner fakturan i sitt namn är fortfarande en månadsavgift,
 * utom när namnet säger att avgiften gäller själva fakturan.
 */
export function isInvoiceFeeComponent(value: unknown): boolean {
  const row = fields(value), metadata = fields(row.metadata)
  // Samma blanktecken i namn och koder som i SQL, även hårda mellanslag och radbrytningar.
  const normalize = (text: string) => text.replace(/[\s\u0085]+/g, ' ').trim().toLowerCase()
  const texts = (values: unknown[]) => values.filter((item): item is string => typeof item === 'string').map(normalize).filter(Boolean)
  const codes = texts([row.component_code, row.componentCode, row.component_type, row.componentType, metadata.component_code, metadata.component_key])
  if (codes.some(code => code.includes('discount')) || normalize(String(row.calculation_type ?? row.calculationType ?? '')).startsWith('discount')) return false
  if (codes.some(code => FEE_CODES.includes(code))) return true
  const codeText = codes.join(' ')
  // Prismotorn sätter name till en kopia av fakturatexten. Behåll originalens ordning i metadata.
  const labels = [row.name, row.label, row.customer_name, row.invoice_line_name, metadata.customer_name, metadata.invoice_line_name]
  const lines = texts(labels.flatMap(value => typeof value === 'string' ? value.split(/[\r\n\u0085\u2028\u2029]+/) : []))
    .filter((name, i, all) => all.lastIndexOf(name) === i)
  const rawNames = lines.join('\n')
  const otherFee = OTHER_FEE_WORDS.test(`${codeText} ${rawNames}`)
  const charges = rawNames.replace(INCLUDED_BILLING, '#')
  const separateNames = otherFee ? charges.replace(OTHER_FEE_TERM, '@').replace(OTHER_FEE_NOTE, '') : charges
  const names = separateNames.replaceAll('\n', ' ')
  // Ett eget namn ska prövas även när andra delar av raden nämner påminnelser.
  if (EXPLICIT_FEE_WORDS.test(separateNames) || PAPER_MONTHLY_WORDS.test(names)) return true
  if (otherFee) return false
  // Ett tillägg som bara gäller den som får sin faktura på papper är en avgift för pappersfaktura, vad det än heter.
  const methods = fields(row.conditions ?? metadata.conditions).invoice_delivery_methods
  if ((Array.isArray(methods) && methods.length === 1 && methods[0] === 'paper') || FEE_WORDS.test(codeText)) return true
  if (MONTHLY_FEE_WORDS.test(names)) return false
  if (codes.some(code => OTHER_FEE_CODES.includes(code))) return false
  return ADDON_FEE_WORDS.test(separateNames)
}

/** Beloppet för den högsta avgiften för fakturan bland raderna. Rader som inte är valda i avtalet räknas inte. */
export const invoiceFeeAmount = (rows: unknown): number => (Array.isArray(rows) ? rows : []).reduce((highest: number, value) => {
  const row = fields(value)
  if (row.selected === false || row.eligible === false || (row.calculation_inclusion ?? row.calculationInclusion) === 'excluded') return highest
  const amount = Number(row.amount ?? row.value ?? 0)
  return amount > highest && isInvoiceFeeComponent(row) ? amount : highest
}, 0)
export const hasInvoiceFeeComponent = (rows: unknown): boolean => invoiceFeeAmount(rows) > 0

/** Finns avgiften bland raderna i ett låst pris? Läser både sparade rader och prismotorns. En krediterad avgift räknas inte. */
export const lockedLinesHaveInvoiceFee = (lines: unknown): boolean => hasInvoiceFeeComponent((Array.isArray(lines) ? lines : []).map(value => {
  const line = fields(value)
  return { component_type: line.line_type ?? line.componentType, name: line.description ?? line.componentLabel, amount: line.amount_ex_vat ?? line.amountSekExVat, metadata: line.metadata }
}))
export const LOCKED_INVOICE_FEE_MESSAGE =
  'Priset är låst med en avgift för fakturan, och den får inte tas ut (12 kap. 28 § elmarknadslagen). Fakturan stoppas. Rätta underlaget så att priset räknas om utan avgiften.'

type Offer = { energy_direction?: string | null; invoice_fee_sek?: number | string | null; optional_fee_lines?: unknown; commercial_snapshot?: unknown }
const rows = (value: unknown): unknown[] => Array.isArray(value) ? value : []
/** Mallens övriga avgifter och dess egna tillägg med sina villkor. */
export const offerFeeRows = (offer: Pick<Offer, 'optional_fee_lines' | 'commercial_snapshot'>): unknown[] => {
  const snapshot = fields(offer.commercial_snapshot)
  return [...rows(offer.optional_fee_lines), ...rows(snapshot.commercial_components), ...rows(snapshot.price_components)]
}
/** Den högsta fakturaavgiften i en mall för uttag, annars 0. */
export const offerInvoiceFee = (offer: Offer): number =>
  offer.energy_direction === 'production' ? 0 : Math.max(Number(offer.invoice_fee_sek ?? 0), invoiceFeeAmount(offerFeeRows(offer)))
export const offerHasInvoiceFee = (offer: Offer): boolean => offerInvoiceFee(offer) > 0

/** Öppnar mallen med fakturaavgiften satt till 0 kr och allt annat oförändrat. Sparandet skapar versionen. */
export const zeroInvoiceFeeVersionHref = (companyId: string, offerId: string): string =>
  `/admin/contracts?company_id=${encodeURIComponent(companyId)}&edit_offer=${encodeURIComponent(offerId)}&invoice_fee=0#create-contract`

/** Dagen i svensk tid. */
export const swedishDay = (now: Date = new Date()): string => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(now)

export function invoiceFeeRefused(input: {
  energyDirection?: string | null
  invoiceFeeSek: number | string | null | undefined
  /** Övriga avgiftsrader i avtalet eller mallen. */
  components?: unknown
  /** Dagen avtalet tecknades, ÅÅÅÅ-MM-DD. Ett avtal från en tidigare dag kan läsas in som det är. Utan värde gäller i dag. */
  agreedOn?: string | null
}): boolean {
  return input.energyDirection !== 'production'
    && (Number(input.invoiceFeeSek ?? 0) > 0 || hasInvoiceFeeComponent(input.components))
    && (input.agreedOn ?? swedishDay()) >= swedishDay()
}

export const isInvoiceFeeRefusal = (error: unknown): boolean =>
  Boolean(error && typeof error === 'object' && 'message' in error && String(error.message).includes(INVOICE_FEE_REFUSAL_CODE))
