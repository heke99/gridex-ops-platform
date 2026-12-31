import type { OutboundRequestRow } from '@/lib/cis/types'
import type { EdielMessageRow } from '@/lib/ediel/types'
import type { SupplierSwitchRequestRow } from '@/lib/operations/types'

type Message = Pick<EdielMessageRow, 'id' | 'direction' | 'message_family' | 'message_code' | 'status'>
  & Partial<Pick<EdielMessageRow, 'message_version' | 'external_reference' | 'interchange_reference' | 'transaction_reference' | 'sender_ediel_id' | 'receiver_ediel_id' | 'ack_status'>>
type Event = { id: string; event_type: string; event_status: string; message: string | null }

/** Koder och id för superadmins felsökning. Hopfälld, och ritas aldrig upp för leverantörens personal. */
export function SwitchTechnicalDetail({ request, outbound, messages, events }: {
  request: Pick<SupplierSwitchRequestRow, 'id' | 'status' | 'request_type' | 'failure_reason'>
  outbound: Pick<OutboundRequestRow, 'id' | 'status' | 'request_type' | 'channel_type' | 'communication_route_id' | 'failure_reason'> | null
  messages: Message[]; events: Event[]
}) {
  const line = (values: Array<string | number | null | undefined>) => values.filter(Boolean).join(' · ')
  const rows: Array<[string, string[]]> = [
    ['Ärende', [line([request.id, request.request_type, request.status]), ...(request.failure_reason ? [request.failure_reason] : [])]],
    ['Utskick', outbound ? [line([outbound.id, outbound.request_type, outbound.channel_type, outbound.status]),
      line(['Sändningsväg', outbound.communication_route_id ?? 'saknas']), ...(outbound.failure_reason ? [outbound.failure_reason] : [])] : []],
    ['Meddelanden', messages.map(message => line([message.message_family, message.message_code, message.message_version, message.direction, message.status, message.ack_status,
      message.id, message.external_reference, message.interchange_reference, message.transaction_reference, message.sender_ediel_id && `${message.sender_ediel_id} till ${message.receiver_ediel_id ?? 'okänd'}`]))],
    ['Händelser', events.map(event => line([event.event_type, event.event_status, event.message]))],
  ]
  return <details className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
    <summary className="cursor-pointer font-semibold text-slate-950">Teknisk detalj</summary>
    <dl className="mt-3 space-y-3">
      {rows.filter(([, values]) => values.length).map(([label, values]) => <div key={label}><dt className="font-semibold">{label}</dt>
        {values.map((value, index) => <dd key={index} className="mt-1 break-all font-mono text-xs">{value}</dd>)}</div>)}
    </dl>
  </details>
}
