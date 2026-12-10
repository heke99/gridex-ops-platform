// G2-UTILTS-DOKID-UNIK: dokument-id (BGM/C106/1004, fält 203) i mottagen UTILTS ska vara unikt över tid
// för avsändarens samtliga UTILTS (U 25.A-5 s. 50, 122). Historiken läses för meddelandets eget bolag
// och miljö först efter att källan kvalificerats strukturellt (ingen läsning för ett okvalificerat
// original), och regeln UTILTS-MOTT-203-UNIK (läge logg) mäts mot den. Mätningen ändrar ingen kvittens.

import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { evaluateRule } from '@/lib/ediel/rules/registry'
import { supabaseService } from '@/lib/supabase/service'
import { resolveUtiltsHeaderGuideIssues } from '@/lib/ediel/utilts/headerGuide'
import type { UtiltsRegelMatning } from '@/lib/ediel/utilts/registerKontroll'

const REGEL = 'UTILTS-MOTT-203-UNIK'
const MAX = 500
const GRANS = 50

type Meddelande = {
  readonly id: string
  readonly company_id?: string | null
  readonly environment?: string | null
  readonly raw_payload?: string | null
  readonly message_code?: string | null
  readonly message_received_at?: string | null
  readonly created_at?: string | null
}
type Klient = Pick<typeof supabaseService, 'from'>

const forhamtade = new Map<string, number>()
const nyckel = (m: Meddelande) => `${m.company_id ?? ''}:${m.environment ?? ''}:${m.id}`

/** Dokument-id (BGM/C106/1004) och juridisk avsändare (NAD+MS) ur ett UTILTS-original. */
export function utiltsDokumentIdentitet(raw: string | null | undefined): { dokumentId: string; avsandare: string } | null {
  if (!raw) return null
  let source: ReturnType<typeof tokenizeEdifact>
  try { source = tokenizeEdifact(raw) } catch { return null }
  const bgm = source.segments.filter(segment => segment.tag === 'BGM')
  const ms = source.segments.filter(segment => segment.tag === 'NAD' && segmentComposite(segment, 1, source.una)[0] === 'MS')
  const dokumentId = bgm.length === 1 ? segmentComposite(bgm[0], 2, source.una)[0]?.trim() ?? '' : ''
  const avsandare = ms.length === 1 ? segmentComposite(ms[0], 2, source.una)[0]?.trim() ?? '' : ''
  return dokumentId && avsandare ? { dokumentId, avsandare } : null
}

/** Räknar tidigare mottagna UTILTS hos samma bolag och miljö med samma dokument-id från samma
 * juridiska avsändare. En byteidentisk omsändning är en protokolldubblett och räknas inte. */
export async function forhamtaUtiltsDokumentIdHistorik(message: Meddelande, klient: Klient = supabaseService): Promise<number | null> {
  const egen = utiltsDokumentIdentitet(message.raw_payload)
  if (!message.company_id || !message.environment || !egen) return null
  // A source whose own header (sender/receiver NAD, BGM) is not guide-valid reads no history.
  if (resolveUtiltsHeaderGuideIssues({ raw_payload: message.raw_payload ?? null, message_received_at: message.message_received_at ?? null,
    created_at: message.created_at ?? null }, message.message_code ?? null).length) return null
  const redan = forhamtade.get(nyckel(message))
  if (redan !== undefined) return redan
  const svar = await klient.from('ediel_messages').select('id,raw_payload')
    .eq('company_id', message.company_id).eq('environment', message.environment)
    .eq('direction', 'inbound').eq('message_family', 'UTILTS')
    .eq('external_reference', egen.dokumentId).neq('id', message.id).limit(GRANS)
  if (svar.error) throw svar.error
  const tidigare = ((svar.data ?? []) as { id: string; raw_payload: string | null }[]).filter(rad => {
    if (rad.raw_payload === message.raw_payload) return false
    const annan = utiltsDokumentIdentitet(rad.raw_payload)
    return annan?.dokumentId === egen.dokumentId && annan.avsandare === egen.avsandare
  }).length
  if (forhamtade.size >= MAX) forhamtade.delete(forhamtade.keys().next().value as string)
  forhamtade.set(nyckel(message), tidigare)
  return tidigare
}

/** Mätningen för regeln UTILTS-MOTT-203-UNIK, eller inget när ingen förhämtning gjorts. */
export function utiltsDokumentIdUnikMatning(message: Meddelande, at: string): UtiltsRegelMatning[] {
  const tidigare = forhamtade.get(nyckel(message))
  const egen = utiltsDokumentIdentitet(message.raw_payload)
  if (tidigare === undefined || !egen) return []
  const resultat = evaluateRule(REGEL, { antal: tidigare + 1 }, at)
  if (resultat.utfall.status !== 'fail') return []
  return [{ ruleId: REGEL, editionHash: resultat.editionHash, falt: '203', erc: resultat.vidFel.kod ?? null,
    vidFel: [resultat.vidFel.typ, resultat.vidFel.kod].filter(Boolean).join(' '),
    orsak: 'dokument_id_ateranvant', varde: egen.dokumentId, transaktion: null }]
}

/** Läser historiken (en gång per meddelande) och ger mätningen. Ett läsfel stoppar inte mottagningen. */
export async function matUtiltsDokumentIdUnik(message: Meddelande, at: string, klient: Klient = supabaseService): Promise<UtiltsRegelMatning[]> {
  const tidigare = await forhamtaUtiltsDokumentIdHistorik(message, klient).catch(() => null)
  return tidigare === null ? [] : utiltsDokumentIdUnikMatning(message, at)
}
