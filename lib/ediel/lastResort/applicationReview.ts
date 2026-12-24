// r4456: 13.2b, SV.02, VA.26, NY.35, AV06, SV.08, J04
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { canonicalProdatProfiles } from '@/lib/ediel/rulebook/canonicalEdielFacade'
import { prodatCharacteristicValues } from '@/lib/ediel/prodat/prodatCharacteristicFields'
import { supplyReceptionPeriod, type SupplyReceptionNotice } from './supplyReception'
import { receivedAreaDecisions } from './receivedArea'
import { getEdielMessageById } from '@/lib/ediel/db'

/** Enbart underlag för granskning. Ändrar aldrig originalet eller väljer ett svar. */
export function applicationReview(raw: string) {
  const { segments, una } = tokenizeEdifact(raw)
  const header = segments.slice(0, segments.findIndex(t => t.tag === 'LIN'))
  const one = (tag: string) => {
    const matches = header.filter(t => t.tag === tag)
    return matches.length === 1 ? matches[0] : null
  }
  if (!one('UNB') || segments.filter(t => t.tag === 'UNH').length !== 1 ||
      segmentComposite(one('UNH'), 2, una)[0] !== 'PRODAT' || segmentComposite(one('BGM'), 1, una).join(':') !== 'Z04') return null
  const reasons = prodatCharacteristicValues('223', segments, una)
  if (!reasons.length || reasons.some(reason => reason !== 'Z26')) return null
  const application = segmentComposite(one('UNB'), 7, una).join(':')
  const profile = canonicalProdatProfiles().find(p => p.messageCode === 'Z04' && p.direction === 'portal_to_actor')
  if (!profile || application === profile.applicationReference) return null
  const party = (role: string) => {
    const matches = header.filter(t => t.tag === 'NAD' && segmentComposite(t, 1, una)[0] === role)
    const value = segmentComposite(matches[0], 2, una)[0]
    return matches.length === 1 && /^\d{5}$/.test(value) ? value : 'inte entydig'
  }
  const problem = application.trim() ? 'är fel' : 'saknas'
  const market = application.startsWith(profile.applicationReference.slice(0, 3))
    ? 'Fält 311 anger elmarknaden.' : 'Elmarknaden kan inte styrkas av fält 311.'
  return { problem, market, sender: party('FR'), receiver: party('DO') }
}

export async function reviewTask(input: { companyId: string; messageId: string; rawPayload: string },
  notice: SupplyReceptionNotice, dueAt: string) {
  const facts = applicationReview(input.rawPayload)
  if (!facts) return null
  const message = await getEdielMessageById(input.messageId, { companyId: input.companyId })
  if (message?.company_id !== input.companyId || message.raw_payload !== input.rawPayload || message.direction !== 'inbound' ||
    message.message_code !== 'Z04' || message.message_family !== 'PRODAT') throw new Error('prodat_311_review_source_mismatch')
  const periods = new Set(notice.startDays.map(day => supplyReceptionPeriod('A', notice.documentDay, day)))
  const dates = [
    periods.has('before_2027') && 'Före 2027 gäller den tidigare anvisningsprocessen (AV06).',
    periods.has('transition') && '1 januari–30 juni 2027 gäller anvisning enligt NY.35 och AV06. Utgåvebytet i april avgör inte vem som är utsedd.',
    periods.has('last_resort') && 'Från 1 juli 2027 gäller SV.08 och NY.48. Kontrollera balansansvaret och vem som är utsedd för området.',
    periods.has('crosses_2027_07_01') && 'Meddelandet och leveransstarten ligger på var sin sida om 1 juli 2027. Utred övergången enligt NY.35 och J04.',
    periods.has('undetermined') && 'Datumen räcker inte för att välja regel. Kontrollera dem med nätföretaget.',
  ].filter(Boolean)
  const areas = await receivedAreaDecisions(message)
  const decided = areas.filter(a => a.decision !== 'pending')
  const status = !areas.length ? 'Inget beslut om nätområde har kunnat styrkas här.'
    : `Beslut om nätområde vid granskningen finns för ${decided.length} av ${areas.length} poster. För ${decided.filter(a => a.decision === 'negative').length} av dem är bolaget inte utsett.`
  const deadline = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', dateStyle: 'short', timeStyle: 'medium' }).format(new Date(dueAt))
  return { dueAt, title: `Granska Z04A där fält 311 ${facts.problem}`, description: [
    `Z04A med orsak Z26. Fält 311 ${facts.problem} (SV.02 och VA.26). ${facts.market}`,
    `Originalet anger avsändare (FR) ${facts.sender} och mottagare (DO) ${facts.receiver}.`,
    `Meddelandets datum är ${notice.documentDay ?? 'okänt'}. ${status}`, ...dates,
    `Fristen för APERAK går ut ${deadline} svensk tid. Kontrollera uppgifterna och kontakta nätföretaget i dag. Avgör svaret manuellt.`,
  ].join('\n') }
}
