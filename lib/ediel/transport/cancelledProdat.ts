// r4456: 12.6
import type { EdielMessageRow } from '@/lib/ediel/types'

type TransportMessage = Pick<EdielMessageRow, 'direction' | 'message_family' | 'message_code' | 'status'>
export const CANCELLED_PRODAT_TRANSPORT = 'ediel_transport_prodat_cancelled'

function usesProdatGuard(message: TransportMessage): boolean {
  return message.direction === 'outbound' && message.message_family === 'PRODAT'
    && message.message_code !== 'Z13' && message.message_code !== 'Z18'
}

export function cancelledOutboundProdat(message: TransportMessage): boolean {
  return message.status === 'cancelled' && usesProdatGuard(message)
}

// Only this exact database refusal proves the entry transaction rolled back.
export function isCancelledProdatTransport(error: unknown, message: TransportMessage): boolean {
  return usesProdatGuard(message) && typeof error === 'object' && error !== null
    && 'code' in error && error.code === '23514'
    && 'message' in error && error.message === CANCELLED_PRODAT_TRANSPORT
}
