import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { PRODAT_APERAK_APPLICATION_TEXTS, PRODAT_APERAK_FIELD_NAMES } from '@/lib/ediel/prodat/prodatAperakText'

export const refusalTitle = 'Nätägaren nekade meddelandet'
export const missingReason = 'Orsaken kunde inte fastställas.'
export const checkWithOwner = 'Kontakta nätägaren och kontrollera orsaken innan något skickas om.'

// T-30 i PRODAT 26.A. Koden efter ERC 40 är ett applikationsfel.
// Efter 41 och 42 är den i stället numret på en saknad eller felaktig uppgift.
const applicationSteps: Record<string, string> = {
  '103': 'Kontrollera det tidigare ärendet innan något skickas om.',
  '104': 'Kontrollera det tidigare ärendet innan något skickas om.',
  '105': 'Kontrollera anläggningsnumret och nätägaren på kundkortet.',
  '106': 'Fråga nätägaren om det redan finns ett ärende för anläggningen.',
  '107': 'Kontrollera med nätägaren vilket bolag som hör till anläggningen.',
  '108': 'Kontrollera det befintliga avtalet på kundkortet innan något skickas om.',
  '109': 'Kontrollera att bara ett datum har angetts.',
}
const platformStep = 'Be plattformsansvarig kontrollera hur meddelandet skapades innan något skickas om.'
function correction(field: string) {
  if (field === '227') return 'Kontrollera personnummer eller organisationsnummer på kundkortet och rätta det vid behov.'
  if (['228','229','231','232','316','249'].includes(field)) return 'Rätta kundens uppgifter på kundkortet.'
  if (['250','251','252','253','317','318'].includes(field)) return 'Rätta fakturamottagaren på kundkortet.'
  if (['209','233','234','235','236','237','260'].includes(field)) return 'Kontrollera anläggningens uppgifter på kundkortet och rätta dem vid behov.'
  if (field === '210') return 'Kontrollera startdagen i ärendet.'
  if (field === '211') return 'Kontrollera slutdagen i ärendet.'
  if (field === '262') return 'Be plattformsansvarig kontrollera vem som är bolagets balansansvariga.'
  return platformStep
}

function rejectionAdvice(code: string, field: string) {
  if (code === '40' && Object.hasOwn(PRODAT_APERAK_APPLICATION_TEXTS, field)) {
    const reason = field === '105' ? 'Nätägaren känner inte igen anläggningen.' : PRODAT_APERAK_APPLICATION_TEXTS[field] + '.'
    return { reason, step: applicationSteps[field] ?? platformStep }
  }
  if ((code !== '41' && code !== '42') || !Object.hasOwn(PRODAT_APERAK_FIELD_NAMES, field)) return null
  const label = field === '314' ? 'Numrering av uppgifterna i meddelandet'
    : field === '311' ? 'Hänvisning till ärendet' : PRODAT_APERAK_FIELD_NAMES[field]
  const reason = code === '41' ? label + ' saknas.'
    : field === '227' ? 'Kund-id är felaktigt.' : 'Nätägaren hittade ett fel i uppgiften ”' + label + '”.'
  return { reason, step: field === '314' ? 'Be plattformsansvarig kontrollera ordningen i meddelandet.' : correction(field) }
}

/** Enbart bestämda betydelser. Fritext kan innehålla personnummer och hör inte hemma i uppgiften. */
export function rejectionEvidence(raw: string | null | undefined) {
  const reasons = new Set<string>(), steps = new Set<string>(), codes = new Set<string>()
  const objects = new Map<string, string>()
  let ambiguous = false, errors = 0
  try {
    const wire = tokenizeEdifact(raw ?? '')
    for (const [i, segment] of wire.segments.entries()) {
      if (segment.tag === 'BGM') {
        const bgm = segmentComposite(segment, 3, wire.una)[0]
        if (bgm === '27' || bgm === '34') codes.add('BGM ' + bgm)
      }
      if (segment.tag === 'RFF') {
        const [type, value] = segmentComposite(segment, 1, wire.una)
        if ((type === 'Z07' || type === 'LI') && value) {
          if (objects.has(type) && objects.get(type) !== value) ambiguous = true
          objects.set(type, value)
        }
      }
      if (segment.tag !== 'ERC') continue
      const code = segmentComposite(segment, 1, wire.una)[0]
      if (code === '100') continue
      errors++
      const text = wire.segments[i + 1]
      const field = text?.tag === 'FTX' ? segmentComposite(text, 3, wire.una)[0] : ''
      const advice = rejectionAdvice(code, field)
      if (!advice) { ambiguous = true; continue }
      codes.add('ERC ' + code + ' · ' + field)
      reasons.add(advice.reason)
      steps.add(advice.step)
    }
  } catch {
    ambiguous = true
  }
  return {
    errors, reason: !ambiguous && reasons.size ? [...reasons].join(' ') : null,
    step: !ambiguous && steps.size ? [...steps].join(' ') : checkWithOwner,
    rejectionCodes: [...codes].join(' · '),
  }
}

export function rejectionNotice(raw: string | null | undefined, keepDecision?: string) {
  const { reason, step, rejectionCodes } = rejectionEvidence(raw)
  return { description: (reason ?? missingReason) + '\n' + (keepDecision ?? step), rejectionCodes }
}
