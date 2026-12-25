import { supabaseService } from '@/lib/supabase/service'

export async function mailChecksSummary(companyId: string, messageId: string) {
  try {
    const { data, error } = await supabaseService.rpc('gridex_read_utilts_issuer_identity_authority_v1', {
      p_company_id: companyId, p_message_id: messageId,
    })
    if (error) return 'Mejlkontrollerna kunde inte läsas.'
    const checks = data && typeof data === 'object' && 'mailChecks' in data ? data.mailChecks : null
    const verdict = (key: string) => {
      const value = (checks as Record<string, unknown> | null)?.[key]
      if (key === 'smime') return value === 'verified' ? 'verifierad' : value === 'failed' ? 'underkänd' : 'okänd'
      return value === 'pass' ? 'godkänd' : value === 'fail' ? 'underkänd' : 'okänd'
    }
    return ['SPF ' + verdict('spf'), 'DKIM ' + verdict('dkim'), 'DMARC ' + verdict('dmarc'), 'S/MIME ' + verdict('smime')].join(' · ')
  } catch {
    return 'Mejlkontrollerna kunde inte läsas.'
  }
}
