import { supabaseService } from '@/lib/supabase/service'

export const SIGNATURE_EMAIL_NOT_READY =
  'Signeringslänken kan inte skickas. Bolagets e-postavsändare är inte klar för avtalsmejl. Kontrollera bolagets e-postinställningar.'

type Readiness = {
  enabled: boolean | null
  template_active: boolean | null
  can_send: boolean | null
  domain_status: string | null
  sender_email: string | null
}

/**
 * Samma villkor som databasen prövar när signeringslänken sparas. Svaret säger vad som saknas,
 * eller null när utskicket kan göras. Databasspärren finns kvar och har sista ordet.
 */
export async function signatureEmailBlocker(companyId: string): Promise<string | null> {
  const { data, error } = await supabaseService
    .from('gridex_tenant_email_dispatch_readiness_v')
    .select('enabled,template_active,can_send,domain_status,sender_email')
    .eq('company_id', companyId)
    .eq('event_key', 'contract.confirmation_sent')
    .limit(1)
    .maybeSingle()
  if (error) throw error
  const row = data as Readiness | null
  if (!row) return SIGNATURE_EMAIL_NOT_READY

  const missing: string[] = []
  if (!row.sender_email?.trim()) missing.push('en avsändaradress')
  if (row.domain_status !== 'verified') missing.push('en verifierad domän')
  if (!row.template_active) missing.push('en aktiv mall för avtalsbekräftelse')
  if (!row.enabled) missing.push('att avtalsbekräftelsen är påslagen')
  if (missing.length > 0) return `Signeringslänken kan inte skickas. Bolagets e-postinställningar saknar ${missing.join(', ')}.`
  return row.can_send ? null : SIGNATURE_EMAIL_NOT_READY
}

/** Översätter databasens nekande till text för handläggaren. */
export function signatureEmailErrorMessage(error: unknown): string | null {
  const message = error && typeof error === 'object' ? String((error as { message?: unknown }).message ?? '') : ''
  return message.includes('online_signature_tenant_legal_email_not_ready') ? SIGNATURE_EMAIL_NOT_READY : null
}
