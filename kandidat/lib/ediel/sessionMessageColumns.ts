import type { EdielMessageRow } from '@/lib/ediel/types'

// Keep session projections separate from the complete server-side Ediel message.
type ColumnNames<S extends string> = S extends `${infer First},${infer Rest}` ? First | ColumnNames<Rest> : S

const timeline = 'id,company_id,direction,message_family,message_code,status,message_version,outbound_request_id,sender_ediel_id,receiver_ediel_id,external_reference,transaction_reference,interchange_reference,created_at,message_received_at,message_sent_at,acknowledged_at,failed_at'
export const switchMessageColumns = `${timeline},switch_request_id` as const
export const requestMessageColumns = `${timeline},grid_owner_data_request_id,environment` as const
export const aiMessageColumns = 'id,company_id,message_family,created_at,message_code,subject,file_name,external_reference,transaction_reference,status,message_version,environment'

export type TimelineMessage = Pick<EdielMessageRow, ColumnNames<typeof timeline>>
export type RequestMessage = Pick<EdielMessageRow, ColumnNames<typeof requestMessageColumns>>
export type AiMessage = Pick<EdielMessageRow, ColumnNames<typeof aiMessageColumns>>
