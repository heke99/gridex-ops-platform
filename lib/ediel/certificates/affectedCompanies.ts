import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import 'server-only'
import { X509Certificate } from 'node:crypto'
import { tenantDb } from '@/lib/supabase/tenantDb'

export type AffectedCompany = { companyId: string; name: string; responsible: string | null }
export type CertificateImpact = {
  companies: AffectedCompany[]
  /** The addresses in use, when the certificate was issued to none of them. */
  addressMismatch: string[]
}

/** Own certificates that are in use or have to be replaced. */
export const IN_USE_STATUSES = ['active', 'renewal_available', 'expiring', 'critical', 'expired']
const OWN_USAGES = ['inbound_private', 'sender_signing']

type Mailbox = { company_id: string | null; environment: string; email_address: string | null }
type AffectedRow = { company_id: string; company_name: string; responsible_name: string | null }

const address = (value: string | null) => {
  const trimmed = value?.trim().toLowerCase() ?? ''
  return /^[^\s@<>]+@[^\s@<>]+$/.test(trimmed) ? trimmed : null
}

/** Case does not tell two mailboxes apart here, while checkEmail compares the part before @ exactly. */
const issuedTo = (certificate: X509Certificate, value: string) => certificate.checkEmail(value, { subject: 'always' }) !== undefined ||
  [...`${certificate.subjectAltName ?? ''}\n${certificate.subject}`.toLowerCase().matchAll(/[^\s:=,<>"]+@[^\s,<>"]+/g)].some(found => found[0] === value)

/** NY.55, C07: which companies each own certificate concerns, who is responsible there, and whether the
 * certificate was issued to the mailbox address in use. Reads the selected company and shared rows only. */
export async function readCertificateImpact(companyId: string): Promise<Map<string, CertificateImpact>> {
  // The company's own rows and the shared ones: the filter below names both.
  const db = tenantDb(companyId).unscoped()
  const [certificates, mailboxes] = await Promise.all([
    db.from('ediel_certificates').select('id,company_id,environment,public_certificate_pem')
      .or(`company_id.eq.${companyId},and(company_id.is.null,scope.eq.platform_shared)`)
      .in('usage', OWN_USAGES).in('status', IN_USE_STATUSES).limit(200),
    db.from('ediel_mailboxes').select('company_id,environment,email_address')
      .or(`company_id.eq.${companyId},and(company_id.is.null,is_shared_platform_mailbox.eq.true)`).eq('is_active', true),
  ])
  if (certificates.error) throw certificates.error
  if (mailboxes.error) throw mailboxes.error
  const call = db.rpc.bind(db) as unknown as (name: 'gridex_certificate_affected_companies_v1', args: { p_certificate_id: string }) => PromiseLike<{ data: AffectedRow[] | null; error: unknown }>
  return new Map(await mapWithConcurrency((certificates.data ?? []), 6, async (row): Promise<[string, CertificateImpact]> => {
    const { data, error } = await call('gridex_certificate_affected_companies_v1', { p_certificate_id: row.id })
    if (error) throw error
    const addresses = (owner: string | null) => [...new Set((mailboxes.data as Mailbox[]).filter(box => box.company_id === owner && box.environment === row.environment).flatMap(box => address(box.email_address) ?? []))]
    // A company without a mailbox of its own uses the shared address, as when sending.
    const own = row.company_id === null ? [] : addresses(row.company_id)
    const used = own.length > 0 ? own : addresses(null)
    let certificate: X509Certificate | null = null
    try { certificate = row.public_certificate_pem ? new X509Certificate(row.public_certificate_pem) : null } catch { /* The page already says that the public part cannot be read. */ }
    return [row.id, {
      companies: (data ?? []).map(company => ({ companyId: company.company_id, name: company.company_name, responsible: company.responsible_name })),
      addressMismatch: certificate && !used.some(value => issuedTo(certificate, value)) ? used : [],
    }]
  }))
}
