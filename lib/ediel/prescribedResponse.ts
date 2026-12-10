import type { EdielMessageRow } from '@/lib/ediel/types'

/** Föreskrivna kvittenser (CONTRL, APERAK, UTILTS-ERR) spärras aldrig av
 * beredskap eller pilotläge (rättningsplanen steg 4). Wire-, bolags- och
 * källvalidering körs ändå i sändvägen. */
export function isPrescribedEdielResponse(message: Pick<EdielMessageRow, 'message_family' | 'message_code'>): boolean {
  return ['CONTRL', 'APERAK', 'UTILTS_ERR'].includes(message.message_family) ||
    (message.message_family === 'UTILTS' && message.message_code === 'ERR')
}
