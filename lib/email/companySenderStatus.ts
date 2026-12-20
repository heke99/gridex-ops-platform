import type { CompanyEmailSettings, EffectiveSender } from './companyEmailSettings'
import type { CompanyEmailDnsRecord } from './dnsRecords'

/**
 * QB7 (owner decision 2026-12-19): plain-Swedish status for the company sender page. Display only;
 * whether the company's own sender is used is decided server-side by getEffectiveSender and
 * re-checked at dispatch. Owner decision 2026-12-20 ("Alla kundmejl"): customer mail goes only
 * from the company's own verified sender; until the domain is verified it waits.
 */
export type CompanySenderStatusKey = 'not_started' | 'pending_dns' | 'verified' | 'failed' | 'disabled'

export const COMPANY_SENDER_STATUS_LABEL: Record<CompanySenderStatusKey, string> = {
  not_started: 'Ej påbörjad',
  pending_dns: 'Väntar på DNS',
  verified: 'Verifierad',
  failed: 'Misslyckad',
  disabled: 'Avstängd',
}

const EXPLANATION: Record<CompanySenderStatusKey, string> = {
  not_started: 'Domänen har inte börjat verifieras. Kundmejl väntar tills domänen är verifierad. Följ stegen nedan.',
  pending_dns: 'DNS-posterna är framtagna. När de finns hos er domänleverantör klickar ni på Kontrollera. Kundmejl väntar tills domänen är verifierad.',
  verified: 'Domänen är verifierad. Kundmejl skickas från bolagets egen avsändare.',
  failed: 'Verifieringen gick inte igenom. Kundmejl väntar tills domänen är verifierad. Rätta det som står nedan och klicka på Kontrollera igen.',
  disabled: 'Bolagets e-postavsändare är avstängd. Inga kundmejl skickas. Kontakta Gridex för att aktivera den.',
}

export const DNS_RECORD_STATUS_LABEL: Record<CompanyEmailDnsRecord['status'], string> = {
  pending: 'Väntar',
  verified: 'Verifierad',
  failed: 'Misslyckad',
}

type StatusSettings = Pick<CompanyEmailSettings, 'verification_status' | 'domain'> & { readiness_notes?: unknown }
type StatusRecord = Pick<CompanyEmailDnsRecord, 'record_type' | 'name' | 'status'>

export function describeCompanySenderStatus(settings: StatusSettings | null, records: StatusRecord[]) {
  const raw = settings?.domain ? settings.verification_status : 'not_started'
  const key: CompanySenderStatusKey = raw in COMPANY_SENDER_STATUS_LABEL ? raw as CompanySenderStatusKey : 'not_started'
  const reasons: string[] = []
  if (key === 'failed') {
    const notes = Array.isArray(settings?.readiness_notes) ? settings.readiness_notes : []
    for (const note of notes) if (typeof note === 'string' && note.trim()) reasons.push(note.trim())
    for (const record of records) {
      if (record.status === 'failed') reasons.push(`${record.record_type}-posten ${record.name} hittades inte eller har fel värde.`)
    }
    if (reasons.length === 0) reasons.push('Leverantören angav ingen orsak. Kontrollera att DNS-posterna är inlagda exakt som de visas och försök igen.')
  }
  return { key, label: COMPANY_SENDER_STATUS_LABEL[key], explanation: EXPLANATION[key], reasons }
}

/** Text when the company has no verified sender: customer mail is held, never sent from the platform sender. */
export const NO_CUSTOMER_SENDER_TEXT = 'Ingen avsändare för kundmejl ännu. Kundmejlen väntar och skickas när domänen är verifierad.'

export function describeSenderInUse(sender: Pick<EffectiveSender, 'from' | 'mode' | 'replyTo'>) {
  if (sender.mode === 'verified_domain') {
    return { from: sender.from, kind: 'Bolagets egen avsändare', replyTo: sender.replyTo ?? null }
  }
  // Owner decision 2026-12-20: the platform sender is used only for internal mail (for example the
  // test mail to staff), never for a customer, so it is not shown as the customer sender.
  return { from: null, kind: NO_CUSTOMER_SENDER_TEXT, replyTo: sender.replyTo ?? null }
}
