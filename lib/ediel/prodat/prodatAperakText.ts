import type {ProdatDiagnostic} from './prodatFieldDiagnostic'

/** PRODAT26.A r3 §2.2 pp16–23, Swedish column; suffix rows share A904.
 * Source spelling is retained, including field253's published spelling. */
export const PRODAT_APERAK_FIELD_NAMES: Readonly<Record<string,string>> = Object.freeze({
  '311':'Application Reference','312':'Version','202':'Meddelandenamn','203':'Meddelandeidentifikation',
  '204':'Meddelandefunktion','313':'Kvittensbegäran','205':'Meddelandedatum','206':'Tidszon',
  '301':'Fritext (huvud)','207':'Avsändare (Ediel-ID)','315':'Avsändarens org.nr','208':'Mottagare (Ediel-ID)',
  '314':'Sekvensnummer','209':'Anläggnings-id','258':'Sekvensnummer','210':'Avtal, startdatum',
  '211':'Avtal, slutdatum','302':'Rapportstartdatum','321':'Rapportslutdatum','216':'Giltighetsdatum – giltig from',
  '212':'Datum för första mätaravläsning','249':'Födelsedatum','508':'Tidslängd (tidsperiod)',
  '326':'Tillståndets tidstämpel','327':'Tjänsten/rapporteringen upphör','303':'Fritext (per anläggning)',
  '213':'Uppskattad årsenergi','214':'Konstant för mätare','215':'Konstant, gammal mätare','217':'Mätmetod',
  '218':'Antal siffror, mätare','219':'Antal siffror, gammal mätare','306':'Installationsstatus','307':'Tariffkod',
  '220':'Prioritet','222':'Rapporteringsfrekvens','223':'Transaktionstyp (undertyp)',
  '259':'Mätare, tidsintervall (räkneverkskod)','254':'Avräkningsmetod (dygns/månads)','242':'Produktkod',
  '506':'Produkt id (Energiprodukt)','310':'Kundstatus','513':'Riktning (Typ av anläggning)',
  '322':'Tillståndets status','323':'Tillståndets syfte','324':'Orsak till tillståndets upphörande',
  '224':'Mätarnummer','225':'Gammalt mätarnummer','308':'Leverantörens avtalsnr','260':'Nätområdesid',
  '320':'Värmevärdesområde','240':'Serie-id','319':'Referens till anläggning','261':'Referens till avtal/fullmakt',
  '226':'Ärendereferens','325':'Tillståndets id','227':'Kund-id','228':'Namn-elanvändare','229':'Adress-elanvändare',
  '231':'Postnr-elanvändare','232':'Postort-elanvändare','316':'Land-elanvändare','233':'Anläggnings-id',
  '234':'Adress-anläggning','235':'Postnr-anläggning','236':'Postort-anläggning','237':'Land-anläggning',
  '250':'Fakturamottagare ID','251':'Namn-fakturamottagare','252':'Adress-fakturamottagare',
  '253':'Postnr-fakturamottgare','317':'Postort-fakturamottagare','318':'Land-fakturamottagare','262':'Balansansvarig',
})
/** The frozen PDF display spelling is retained above. A905 is transported as
 * UNOC/ISO8859-1: the published typographic dash in the field216 label has the
 * explicit wire spelling '-', preserving its words and A904 field identity.
 * This projection never changes caller data, identifiers or failure evidence. */
export function prodatAperakFieldWireLabel(fieldNumber: string): string | undefined {
  return PRODAT_APERAK_FIELD_NAMES[fieldNumber]?.replaceAll('\u2013', '-')
}
/** TGT 6.0.6 (E-A905-KUNDID): 42/227 lyder "Felaktigt kund-id <värde>". */
export function prodatAperakInvalidPrefix(fieldNumber: string): string | undefined {
  const label = prodatAperakFieldWireLabel(fieldNumber)
  return label ? `Felaktigt ${fieldNumber === '227' ? 'kund-id' : label}` : undefined
}
/** P26.A r3 §3.3 p93, authenticated original-page transcription retained in
 * quality/audits/ediel-masterplan-v2/permission-ack-source-20260920/.
 * These are A903 under ERC40; A903=100 is distinct from positive ERC100. */
export const PRODAT_APERAK_APPLICATION_TEXTS:Readonly<Record<string,string>>=Object.freeze({
  '100':'Meddelandetyp/funktion är inte implementerad i applikationen',
  '102':'Meddelandehuvudet kunde inte läsas',
  '103':'Dubblett av meddelandet',
  '104':'Liknande meddelande mottaget tidigare',
  '105':'Anläggningen kan inte identifieras',
  '106':'Liknande meddelande mottaget från annan aktör',
  '107':'Aktören är inte knuten till aktuell anläggning',
  '108':'Aktören är redan knuten till aktuell anläggning',
  '109':'En period anges där endast en dag/tidpunkt förväntas',
  '110':'Okänd eller ogiltig avsändare',
})
/** Den föreskrivna texten, ensam eller följd av kund-id (NY.24). Samma prövning som i databasen, 20270103300000. */
export function prodatApplicationTextAllowed(literal: string, prescribed: string | undefined): boolean {
  if (!prescribed) return false
  const named = `${prescribed}, kundid=`
  return literal === prescribed || (literal.startsWith(named) && literal.slice(named.length).trim() !== '')
}
export type ProdatAperakText =
  | {kind:'ready';text:string;fallback:'not_needed'|'included'|'unavailable'}
  | {kind:'unready';reason:'capacity'|'failure_evidence_unavailable'|'label_unavailable'}

/** P93–94 ingredients, P104 decoded capacity. Punctuation/recovery are the
 * approved bounded design conventions; no national identity is decided here. */
export function composeProdatAperakText(diagnostic: ProdatDiagnostic): ProdatAperakText {
  let text: string
  let fallback: Extract<ProdatAperakText,{kind:'ready'}>['fallback'] = 'not_needed'
  if (diagnostic.kind === 'application') {
    text = PRODAT_APERAK_APPLICATION_TEXTS[diagnostic.applicationCode]
    // NY.24/R5.24: saknas 209 eller 226 anges kund-id. Ryms det inte går svaret i väg utan, det stoppas aldrig.
    const own = diagnostic.occurrence.ownReferences
    if (text && own && (own.objectId.kind === 'absent' || own.lineItemReference.kind === 'absent')) {
      const customer = own.customerId.kind === 'present' ? own.customerId.value.trim() : ''
      const named = `${text}, kundid=${customer}`
      if (customer && Array.from(named).length <= 70) {text = named;fallback = 'included'}
      else fallback = 'unavailable'
    }
  } else if (diagnostic.kind === 'field') {
    const label = prodatAperakFieldWireLabel(diagnostic.fieldNumber)
    if (!label) return {kind:'unready',reason:'label_unavailable'}
    if (diagnostic.errorKind === 'missing') {
      text = `${label} saknas`
      const own = diagnostic.occurrence.ownReferences
      if(!own || ![own.objectId,own.lineItemReference,own.customerId].every(v=>v&&(['absent','unavailable'].includes(v.kind)||v.kind==='present'&&typeof v.value==='string'&&v.value.length>0))) return {kind:'unready',reason:'failure_evidence_unavailable'}
      if (own && (own.objectId.kind === 'absent' || own.lineItemReference.kind === 'absent')) {
        if (own.customerId.kind === 'present' && own.customerId.value.trim()) {text += `, kundid=${own.customerId.value}`;fallback = 'included'}
        else fallback = 'unavailable'
      }
    } else {
      const evidence = diagnostic.failureEvidence
      if (!Array.isArray(evidence) || !evidence.length || evidence.some(e => !e || typeof e.content !== 'string' || !e.content.length || !e.raw || !e.locator)) return {kind:'unready',reason:'failure_evidence_unavailable'}
      const prefix = prodatAperakInvalidPrefix(diagnostic.fieldNumber) ?? `Felaktigt ${label}`
      // Beslut E6 / P 26.A r4 §3.5 s. 106 (G2-E6-A905-KAPNING): citatet kortas så att
      // texten ryms i an..70; det utelämnas bara när inget säkert citat ryms.
      const room = 70 - Array.from(prefix).length - 1
      const quoted = (content: string) => Array.from(content).slice(0, Math.max(room, 0)).join('').trimEnd()
      const received = evidence.map(e=>e.content).join(' / ')
      // Ett värde av bara blanksteg syns inte i ett citat; då återges segmentet som det kom.
      const quote = evidence.some(e=>e.content.trim())
        ? quoted(received) || quoted(received.trimStart()) : quoted(evidence.map(e=>e.raw).join(' / '))
      text = quote ? `${prefix} ${quote}` : prefix
    }
  } else return {kind:'unready',reason:'failure_evidence_unavailable'}
  // R5.22: ett blanksteg före segmentslut gör svaret oläsbart i databasens kontroll, och då sänds inget.
  text = text.trimEnd()
  return Array.from(text).length > 70 ? {kind:'unready',reason:'capacity'} : {kind:'ready',text,fallback}
}
