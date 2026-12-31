import type { SupplierSwitchRequestRow } from '@/lib/operations/types'

type Request = Pick<SupplierSwitchRequestRow, 'status'> & Partial<Pick<SupplierSwitchRequestRow,
  'paused_at' | 'lifecycle_blocked' | 'confirmed_start_date' | 'inbound_z04_message_id' | 'completed_at'>>
type Message = { direction: string; message_code: string; status: string; message_sent_at?: string | null }

export const switchNoticeLabel = (type: string) =>
  type === 'move_in' || type === 'move_out_takeover' ? 'Anmäl inflyttning' : 'Anmäl leverantörsbyte'

const OPEN = new Set(['draft', 'queued', 'prepared', 'manual_followup_required'])
const NOT_SENT = new Set(['draft', 'prepared', 'queued', 'failed', 'validation_failed', 'cancelled'])

/** Anmälan kan bara göras medan ärendet är öppet, inte är stoppat och inget redan har gått till nätägaren. */
export function canGiveSwitchNotice(request: Request, messages: Message[]): boolean {
  return OPEN.has(request.status) && !request.paused_at && !request.lifecycle_blocked
    && !request.confirmed_start_date && !request.inbound_z04_message_id && !request.completed_at
    && !messages.some(message => message.direction === 'outbound' && message.message_code.toUpperCase() === 'Z03'
      && (Boolean(message.message_sent_at) || !NOT_SENT.has(message.status)))
}

/** Ändrade uppgifter skickas bara för en leverans som nätägaren har bekräftat och som inte är stoppad. */
export function canSendChangedDetails(request: Request): boolean {
  return ['accepted', 'completed'].includes(request.status) && Boolean(request.confirmed_start_date || request.inbound_z04_message_id)
    && !request.paused_at && !request.lifecycle_blocked
}
/** Ändringen har en egen sida med underlag och kontroll. Från bytesärendet går den inte att skapa. */
export const CHANGED_DETAILS_HREF = '/admin/ediel/requested-customer-changes'

const names: Record<string, string> = {
  Z03: 'Anmälan till nätägaren', Z04: 'Nätägarens svar på anmälan', Z05: 'Besked om att leveransen upphör',
  Z06: 'Ändrade uppgifter från nätägaren', Z09: 'Ändrade uppgifter till nätägaren', Z10: 'Ändrade mätaruppgifter från nätägaren',
}
/** Vad meddelandet betyder, utan kod. */
export function plainMessageName(message: { message_family: string; message_code: string }): string {
  const family = message.message_family.toUpperCase()
  if (family === 'CONTRL') return 'Kvittens på filen'
  if (family === 'APERAK' || family === 'UTILTS_ERR') return 'Kvittens på innehållet'
  if (family === 'UTILTS') return 'Mätvärden'
  return names[message.message_code.toUpperCase()] ?? 'Meddelande'
}
export const plainDirection = (direction: string) => direction === 'outbound' ? 'Från oss' : 'Till oss'
