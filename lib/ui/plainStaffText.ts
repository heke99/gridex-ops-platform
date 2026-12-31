// Text som skapas i databasen eller i bakgrundsjobb kan innehålla koder. Här byts de mot vanliga ord när
// texten visas för leverantörens personal. Det som är sparat ändras aldrig.

/** Ord som leverantörens personal inte ska behöva förstå. Samma lista används av provet som ritar upp sidorna. */
export const TECHNICAL_WORDS = /(?<![\p{L}\p{N}_-])(?:Z\d{2}[A-Z]{0,2}|PRODAT|UTILTS(?:_ERR)?|APERAK|CONTRL|E(?:66|73|90|97)|EDIFACT|tenants?|readiness|payload|routes?|rutt(?:en|er|erna)?|canonical|fallback|runtime|outbounds?|mailbox(?:es)?|switch(?!\p{L}*mail)\p{L}*|queued|drafts?|scopes?|backend|SMTP|JSON|hash|snapshots?|UUID|RPC|[a-z][a-z0-9]*(?:_[a-z0-9]+)+)(?![\p{L}\p{N}_])/iu

type Rule = readonly [RegExp, string]
// Hela uttryck först, så att meningen blir läsbar. Därefter enstaka ord.
const RULES: readonly Rule[] = [
  [/\bPRODAT Z03[A-Z]? stoppades:/g, 'Anmälan stoppades:'],
  [/\bInget Z03\b/g, 'Ingen anmälan'],
  [/\bden valda rutten\b/gi, 'den valda kopplingen till nätägaren'],
  [/\bMotstridigt (?:APERAK|CONTRL)\b/g, 'Motstridig kvittens'],
  [/\bnegativ(?:t|a)? (?:APERAK|UTILTS[-_ ]?ERR)\b/gi, 'besked om fel från mottagaren'],
  [/\b(?:PRODAT|EDIFACT)[- ]?(?:meddelande)/gi, 'meddelande'],
  [/\bUTILTS[- ]?meddelandet\b/gi, 'meddelandet med mätvärden'],
  [/\bUTILTS[- ]?meddelanden\b/gi, 'meddelanden med mätvärden'],
  [/\bUTILTS[- ]?meddelande\b/gi, 'meddelande med mätvärden'],
  [/\b(?:APERAK|CONTRL)[- ]?kvittens/gi, 'kvittens'],
  [/\b(?:PRODAT )?Z03[A-Z]{0,2}[- ]?(?:meddelandet|anmälan)\b/gi, 'anmälan till nätägaren'],
  [/\b(?:PRODAT )?Z04[A-Z]{0,2}[- ]?(?:svaret|bekräftelsen|meddelandet)\b/gi, 'nätägarens svar'],
  [/\bE73[- ]?(?:begäran|meddelandet)\b/gi, 'begäran om mätvärden'],
  [/\bE66[- ]?(?:mätvärden|meddelandet)\b/gi, 'mätvärden'],
  [/\b(?:PRODAT )?Z03[A-Z]{0,2}\b/g, 'anmälan till nätägaren'],
  [/\b(?:PRODAT )?Z04[A-Z]{0,2}\b/g, 'nätägarens svar'],
  [/\b(?:PRODAT )?Z05[A-Z]{0,2}\b/g, 'besked om att leveransen upphör'],
  [/\b(?:PRODAT )?(?:Z06|Z10)[A-Z]{0,2}\b/g, 'ändrade uppgifter från nätägaren'],
  [/\b(?:PRODAT )?Z09[A-Z]{0,2}\b/g, 'ändrade uppgifter till nätägaren'],
  [/\b(?:PRODAT )?Z08[A-Z]{0,2}\b/g, 'uppsägning till nätägaren'],
  [/\b(?:PRODAT )?Z(?:13|14|15|18)[A-Z]{0,2}\b/g, 'uppgifter om energitjänst'],
  [/\b(?:UTILTS )?E66\b/g, 'mätvärden'],
  [/\b(?:UTILTS )?E73\b/g, 'begäran om mätvärden'],
  [/\bUTILTS[-_ ]?ERR\b/g, 'besked om fel i mätvärden'],
  [/\b(?:APERAK|CONTRL)\b/g, 'kvittens'],
  [/\bUTILTS\b/g, 'mätvärden'],
  [/\bPRODAT\b/g, 'meddelande'],
  [/\b(?:communication[ _]route|route|rutt)\b/gi, 'koppling till nätägaren'],
  [/\b(?:rutten)\b/gi, 'kopplingen till nätägaren'],
  [/\b(?:mailbox)\b/gi, 'e-postlåda'],
  [/\btenant\b/gi, 'bolag'],
]

export const PLAIN_FALLBACK = 'Uppgiften behöver kontrolleras. Öppna ärendet för att se vad som saknas.'

/** Texten med vanliga ord. Går den inte att skriva om visas `fallback` i stället för koder. */
export function plainStaffText(value: string | null | undefined, fallback: string = PLAIN_FALLBACK): string {
  const text = value?.trim() ?? ''
  if (!text) return ''
  if (!TECHNICAL_WORDS.test(text)) return text
  const plain = RULES.reduce((current, [pattern, words]) => current.replace(pattern, words), text)
  if (TECHNICAL_WORDS.test(plain)) return fallback
  return plain.charAt(0).toUpperCase() + plain.slice(1)
}
