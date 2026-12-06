import { supabaseService } from '@/lib/supabase/service'

// Delad bolagslista för de schemalagda lagringsjobben (kunddatagallring och
// portal-/ansökningslagring). Avsiktligt bolagsövergripande: varje bolag körs
// sedan separat med exakt ett p_company_id. Sidhämtning på id, strikt stigande.
const COMPANY_PAGE_SIZE = 250
const POSTGRES_UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

export async function listRetentionCronCompanyIds(invalidSelectionError: string): Promise<string[]> {
  const ids: string[] = []
  let after: string | undefined
  for (;;) {
    let query = supabaseService.from('companies').select('id').neq('status', 'deleted_test_only').order('id').limit(COMPANY_PAGE_SIZE)
    if (after !== undefined) query = query.gt('id', after)
    const { data, error } = await query
    if (error) throw error
    if (!Array.isArray(data) || data.length === 0) return ids
    for (const row of data) {
      const id = row?.id
      if (typeof id !== 'string' || !POSTGRES_UUID.test(id) || (after !== undefined && id <= after)) {
        throw new Error(invalidSelectionError)
      }
      ids.push(id)
      after = id
    }
  }
}
