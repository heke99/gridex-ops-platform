// Text som skapas i databasen eller i bakgrundsjobb kan innehålla koder. Här byts de mot vanliga ord när
// texten visas för leverantörens personal. Det som är sparat ändras aldrig.

import { formatStatusLabel } from './format'

/** Ord som leverantörens personal inte ska behöva förstå. Samma lista används av provet som ritar upp sidorna. */
export const TECHNICAL_WORDS = /(?<![\p{L}\p{N}_-])(?:Z\d{2}[A-Z]{0,2}|PRODAT|UTILTS(?:_ERR)?|APERAK|CONTRL|E(?:66|73|90|97)|EDIFACT|tenants?|readiness|payload|routes?|rutt(?:en|er|erna)?|canonical|fallback|runtime|outbounds?|mailbox(?:es)?|switch(?!\p{L}*mail)\p{L}*|queued|drafts?|scopes?|backend|SMTP|JSON|hash|snapshots?|UUID|RPC|[a-z][a-z0-9]*(?:_[a-z0-9]+)+)(?![\p{L}\p{N}_])/iu

type Rule = readonly [RegExp, string]
// Vad varje meddelande betyder. Undertyper med egen betydelse står före den allmänna koden.
const MESSAGES: readonly (readonly [code: string, words: string])[] = [
  ['Z01[A-Z]{0,2}', 'frågan till nätägaren om nätavtalet'],
  ['Z02[A-Z]{0,2}', 'nätägarens svar om nätavtalet'],
  ['Z03C', 'återtaget av anmälan till nätägaren'],
  ['Z03[A-Z]{0,2}', 'anmälan till nätägaren'],
  ['Z04A', 'nätägarens anmälan om anvisad leverans eller sistahandsleverans'],
  ['Z04D', 'nätägarens anmälan om mottagning av el'],
  ['Z04C', 'nätägarens återtag av sitt tidigare besked'],
  ['Z04[A-Z]{0,2}', 'nätägarens svar'],
  ['Z05C', 'återtaget av beskedet om att leveransen upphör'],
  ['Z05[A-Z]{0,2}', 'beskedet om att leveransen upphör'],
  ['(?:Z06|Z10)[A-Z]{0,2}', 'meddelandet om ändrade uppgifter från nätägaren'],
  ['Z09[A-Z]{0,2}', 'meddelandet om ändrade uppgifter till nätägaren'],
  ['Z08[A-Z]{0,2}', 'uppsägningen till nätägaren'],
  ['Z(?:13|14|15|18)[A-Z]{0,2}', 'meddelandet om energitjänst'],
  ['E66', 'meddelandet med mätvärden'],
  ['E73', 'begäran om mätvärden'],
]
const FAMILY = '(?:PRODAT |UTILTS )?'
const END = '(?![\\p{L}\\p{N}_])'
// Händelser som redan är sparade med äldre ord. Nya skrivs på vanlig svenska där de skapas.
const SAVED: readonly Rule[] = [
  [/\bSwitchärende skapat men väntar på komplettering:/g, 'Ärendet är skapat men behöver kompletteras:'],
  [/\bSwitchärende skapat och köat för vidare handläggning\./g, 'Ärendet är skapat och väntar på handläggning.'],
  [/\bSwitchen slutfördes (?:från bulk-kön för ready-to-execute|manuellt från operations)\./g, 'Bytet är slutfört.'],
  [/\bLeveransen aktiverades automatiskt efter inbound PRODAT Z04 och uppnått startdatum\./g, 'Leveransen startade automatiskt på startdagen, efter nätägarens svar.'],
  [/\bSwitch markerad som failed\./g, 'Bytet är markerat som misslyckat.'],
  [/\bEdiel-kvittens mottagen\. Switch är skickad och tekniskt\/applikationsmässigt kvitterad\./g, 'Anmälan är skickad och mottagen.'],
  [/\bSwitch readiness snapshot uppdaterad för Ediel-automation\./g, 'Uppgifterna för anmälan är kontrollerade.'],
  [/\bInitial switch automation körd och Z03 förberedd\/köad\./g, 'Anmälan till nätägaren är förberedd.'],
  [/\bSwitch automation fortsatte med [^.]*\./g, 'Nästa steg i bytet är påbörjat.'],
  [/\bSwitch-?ärendet\b/g, 'Ärendet'], [/\bswitch-?ärendet\b/g, 'ärendet'],
  [/\bSwitch-?ärende\b/g, 'Ärende'], [/\bswitch-?ärende\b/g, 'ärende'],
  [/\bSwitchen\b/g, 'Bytet'], [/\bswitchen\b/g, 'bytet'],
]
// Hela uttryck först, så att meningen blir läsbar. Därefter enstaka ord.
const RULES: readonly Rule[] = [
  // Äldre sparade aviseringar innehåller ibland samma meddelandetyp två gånger.
  [/\bSvaret på APERAK APERAK ska vara sänt senast\b/gi, 'Svaret ska skickas senast'],
  [/\bSvaret på APERAK APERAK\b/gi, 'Svaret på kvittensen'],
  [/\b(APERAK|CONTRL)(?:[ \t]+\1)+\b/gi, '$1'],
  ...SAVED,
  // En kod inom parentes upprepar bara det som redan står.
  [/ \((?:PRODAT |UTILTS )?(?:Z\d{2}[A-Z]{0,2}|E\d{2}|PRODAT|UTILTS|APERAK|CONTRL)\)/g, ''],
  [/\bPRODAT Z03[A-Z]? stoppades:/g, 'Anmälan stoppades:'],
  [/\bInget (?:PRODAT )?Z03[A-Z]{0,2}\b/g, 'Ingen anmälan'], [/\binget (?:PRODAT )?Z03[A-Z]{0,2}\b/g, 'ingen anmälan'],
  [/\b(ett|något|det) (?:PRODAT )?Z03[A-Z]{0,2}\b/gi, 'en anmälan till nätägaren'],
  [/\b(negativt|positivt|inget|ett|något) (?:APERAK|CONTRL|UTILTS[-_ ]?ERR)\b/gi, '$1 svar'],
  [/\b(inget|ett|något) (?:PRODAT |UTILTS )?(?:Z\d{2}[A-Z]{0,2}|E\d{2}|PRODAT|UTILTS)(?![\p{L}\p{N}_-])/giu, '$1 meddelande'],
  [/\bnegativa? (?:APERAK|UTILTS[-_ ]?ERR)\b/gi, 'besked om fel från mottagaren'],
  [/\bden valda rutten\b/gi, 'den valda kopplingen till nätägaren'],
  [/\bMotstridigt (?:APERAK|CONTRL)\b/g, 'Motstridig kvittens'],
  [/\b(?:PRODAT|EDIFACT)[- ]?(?:meddelande)/gi, 'meddelande'],
  [/\bUTILTS[- ]?meddelandet\b/gi, 'meddelandet med mätvärden'],
  [/\bUTILTS[- ]?meddelanden\b/gi, 'meddelanden med mätvärden'],
  [/\bUTILTS[- ]?meddelande\b/gi, 'meddelande med mätvärden'],
  [/\b(?:APERAK|CONTRL)[- ]?kvittens/gi, 'kvittens'],
  ...MESSAGES.flatMap(([code, words]): Rule[] => [
    [new RegExp(`\\b${FAMILY}${code}[- ]?(?:svaret|bekräftelsen|meddelandet|anmälan|begäran|mätvärden)${END}`, 'giu'), words],
    // "Z04-fristen" blir "fristen för nätägarens svar".
    [new RegExp(`\\b${FAMILY}${code}-(\\p{Ll}{3,})${END}`, 'gu'), `$1 för ${words}`],
    [new RegExp(`\\b${FAMILY}${code}${END}`, 'gu'), words],
  ]),
  [/\b(nätägarens) nätägarens\b/gi, '$1'], [/\b(positivt|negativt) nätägarens svar\b/gi, '$1 svar från nätägaren'],
  [/\bUTILTS[-_ ]?ERR\b/g, 'besked om fel i mätvärden'],
  [/\b(?:APERAK|CONTRL)-(\p{Ll}{3,})(?![\p{L}\p{N}_])/gu, '$1 för kvittensen'],
  [/\b(?:APERAK|CONTRL)\b/g, 'kvittens'],
  [/\bUTILTS\b/g, 'mätvärden'],
  [/\bPRODAT\b/g, 'meddelande'],
  [/\b(?:communication[ _]route|route|rutt)\b/gi, 'koppling till nätägaren'],
  [/\brutten\b/gi, 'kopplingen till nätägaren'],
  [/\b(?:mailbox)\b/gi, 'e-postlåda'],
  [/\ben annan tenant\b/gi, 'ett annat bolag'], [/\ben tenant\b/gi, 'ett bolag'], [/\bingen tenant\b/gi, 'inget bolag'],
  [/\btenanten\b/gi, 'bolaget'], [/\btenants?\b/gi, 'bolag'],
]

export const PLAIN_FALLBACK = 'Uppgiften behöver kontrolleras. Öppna ärendet för att se vad som saknas.'
/** När inget i texten tyder på fel. En lyckad händelse får aldrig visas som att något saknas. */
export const PLAIN_NEUTRAL = 'Mer information finns i ärendet.'
const TROUBLE = /saknas|fel|stopp|block|avvis|neka|negativ|misslyck|kunde inte|kan inte|går inte|måste|behöver|failed|missing|error|rejected|invalid/i

const capital = (text: string) => text.replace(/^(\s*["”(]?)(\p{Ll})/u, (_, before: string, letter: string) => before + letter.toUpperCase())

function plainSentence(sentence: string, fallback: string | undefined): string {
  if (!TECHNICAL_WORDS.test(sentence)) return sentence
  const status = /^(Switchärende uppdaterat till status) ([a-z_]+)\.$/.exec(sentence)
  if (status) return `Ärendet är uppdaterat. Ny status: ${formatStatusLabel(status[2])}.`
  const plain = RULES.reduce((current, [pattern, words]) => current.replace(pattern, words), sentence)
  const shown = /^\s*["”(]?\p{Lu}/u.test(sentence) ? capital(plain) : plain
  if (!TECHNICAL_WORDS.test(shown)) return shown
  // Skälet efter kolon är ofta skrivet för handläggaren även när början är teknisk.
  const colon = shown.lastIndexOf(': ')
  const reason = colon < 0 ? '' : shown.slice(colon + 2).trim()
  if (/\s/.test(reason) && !TECHNICAL_WORDS.test(reason)) return capital(reason)
  return fallback ?? (TROUBLE.test(sentence) ? PLAIN_FALLBACK : PLAIN_NEUTRAL)
}

/**
 * Texten med vanliga ord. Bara den mening som inte går att skriva om byts mot `fallback`, resten står kvar.
 * E-postadresser, länkar och filnamn är uppgifter och ändras aldrig.
 */
export function plainStaffText(value: string | null | undefined, fallback?: string): string {
  const text = value?.trim() ?? ''
  if (!text) return ''
  const kept: string[] = []
  const guarded = text.replace(/https?:\/\/\S+|[^\s@<>()]+@[^\s@<>()]+\.[\p{L}\d]+|[\p{L}\d_][\p{L}\d_.-]*\.(?:pdf|csv|xml|xlsx?|docx?|edi|txt|zip|png|jpe?g|eml)\b/giu,
    found => `\uE000${kept.push(found) - 1}\uE001`)
  if (!TECHNICAL_WORDS.test(guarded)) return text
  // Avskiljarna sparas, så att numrerade steg och stycken behåller sin form.
  const parts = guarded.split(/((?<=[.!?])\s+(?=["”(]?[\p{Lu}\d\uE000])|\s*\n\s*)/u)
  const used = new Set<string>()
  const plain = parts.map((part, index) => {
    if (index % 2) return part
    const sentence = plainSentence(part, fallback)
    // Samma reservtext en gång räcker.
    if (sentence !== part && [fallback, PLAIN_FALLBACK, PLAIN_NEUTRAL].includes(sentence)) {
      if (used.has(sentence)) return ''
      used.add(sentence)
    }
    return sentence
  }).join('').replace(/ {2,}/g, ' ').trim()
  return plain.replace(/\uE000(\d+)\uE001/g, (_, index: string) => kept[Number(index)])
}
