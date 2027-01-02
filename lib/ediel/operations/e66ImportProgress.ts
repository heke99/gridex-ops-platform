import { z } from 'zod'
import { readListRows } from '@/lib/db/readListRows'
import type { SupabaseClient } from '@supabase/supabase-js'

type E66ImportProgress = {
  company_id: string
  request_id: string
  customer_id: string
  customer_label: string
  started_at: string
  environment: 'test' | 'production'
  retry_required: boolean
}

const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i

export async function readE66ImportProgress(supabase: SupabaseClient, companyId: string, requestId?: string): Promise<E66ImportProgress[]> {
  const { data, error } = await supabase.rpc('gridex_read_staff_e66_import_progress_v1', {
    p_company: companyId, ...(requestId === undefined ? {} : { p_request: requestId }),
  })
  if (error) throw error
  if (!Array.isArray(data) || data.length > (requestId === undefined ? 250 : 2)) {
    throw new Error('e66_staff_import_progress_invalid_response')
  }
  return readListRows<E66ImportProgress>('ediel_e66_staff_import_progress', data, z.object({
    company_id: z.literal(companyId),
    request_id: z.string().regex(UUID).refine(id => requestId === undefined || id === requestId),
    customer_id: z.string().regex(UUID),
    customer_label: z.string(),
    started_at: z.string().refine(value => Number.isFinite(Date.parse(value))),
    environment: z.enum(['test', 'production']),
    retry_required: z.boolean(),
  }))
}

export function formatE66ImportProgress(row: E66ImportProgress): string {
  const description = row.retry_required
    ? 'Mätvärdesimporten behöver fortsätta efter ett avbrutet försök'
    : 'Mätvärdesimporten pågår eller väntar på fortsatt bearbetning'
  return description + (row.environment === 'test' ? ' (TEST)' : ' (PRODUKTION)')
}
