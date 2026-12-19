import 'server-only'
import type { PermissionRequirement } from '@/lib/admin/accessModel'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { poaCountsForSigningLink, poaSigningLinkSignerKind } from './poaSigningLinkModel'
import { poaValidityStaffLabel, storedPoaValidityChoice } from './poaValidity'
import { poaValidityStatus, type PoaValidityStatus } from './poaValidityStatus'

/** Starting or revoking a fullmakt signing link (owner decision 3). */
export const POA_SIGNING_LINK_PERMISSIONS: PermissionRequirement = { allOf: ['poa.write', 'customers.read'] }

type Row = Record<string, unknown>
const clean = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null

export type PoaSigningLinkCardContract = {
  id: string
  label: string
  siteId: string | null
  hasValidPoa: boolean
}

export type PoaSigningLinkCardLink = {
  id: string
  contractId: string
  status: string
  signerKind: string
  recipientEmail: string
  createdAt: string
  expiresAt: string
  openedAt: string | null
  acceptedAt: string | null
  powerOfAttorneyId: string | null
  delivery: string | null
  /** The fullmakt validity frozen in the link terms, as a short label; null when unreadable. */
  validityLabel: string | null
  /** A pending link past its expiry: refused by the database, shown as expired. */
  expired: boolean
  /** The fullmakt the accepted link created: its first and last day and status, from the one display rule. */
  poaValidity: PoaValidityStatus | null
}

export type PoaSigningLinkCard = {
  customerName: string
  signerKind: 'customer' | 'authorized_representative'
  customerEmail: string | null
  contracts: PoaSigningLinkCardContract[]
  links: PoaSigningLinkCardLink[]
}

function validityLabel(value: unknown): string | null {
  const choice = storedPoaValidityChoice(value)
  return choice ? poaValidityStaffLabel(choice) : null
}

/** Everything the customer card needs, read only within companyId. */
export async function loadPoaSigningLinkCard(companyId: string, customerId: string, now = new Date()): Promise<PoaSigningLinkCard | null> {
  const customer = await tenantSelect(companyId, 'customers', 'id,customer_type,full_name,company_name,first_name,last_name,org_number,organization_number,email')
    .eq('id', customerId).maybeSingle()
  if (customer.error) throw customer.error
  const row = customer.data as Row | null
  if (!row) return null
  const [contracts, poas, links] = await Promise.all([
    tenantSelect(companyId, 'customer_contracts', 'id,contract_number,contract_name,status,signed_at,customer_site_id,site_id')
      .eq('customer_id', customerId).in('status', ['signed', 'active']).order('signed_at', { ascending: false }),
    tenantSelect(companyId, 'powers_of_attorney', 'id,company_id,customer_id,status,source,revoked_at,accepted_at,signed_at,expires_at,'
      + 'valid_from,valid_to,valid_until,customer_site_id,site_id,metering_point_id,document_id,document_path,metadata,evidence_payload')
      .eq('customer_id', customerId),
    tenantSelect(companyId, 'power_of_attorney_signing_links',
      'id,customer_contract_id,status,signer_kind,recipient_email,created_at,expires_at,opened_at,accepted_at,power_of_attorney_id,delivery,terms_snapshot')
      .eq('customer_id', customerId).order('created_at', { ascending: false }).limit(10),
  ])
  for (const result of [contracts, poas, links]) if (result.error) throw result.error
  // A site-bound fullmakt for this site or a valid, archived customer-wide one (same company and customer).
  const poaRows = (poas.data ?? []) as Row[]
  const poaById = new Map(poaRows.map((poa) => [String(poa.id), poa]))
  const hasValidPoa = (siteId: string | null) => Boolean(siteId)
    && poaRows.some((poa) => poaCountsForSigningLink(poa, { companyId, customerId, siteId: siteId as string }, now))
  return {
    customerName: clean(row.company_name) ?? clean(row.full_name) ?? [clean(row.first_name), clean(row.last_name)].filter(Boolean).join(' '),
    signerKind: poaSigningLinkSignerKind(row as { customer_type?: string | null; org_number?: string | null }),
    customerEmail: clean(row.email),
    contracts: ((contracts.data ?? []) as Row[]).map((contract) => {
      const siteId = clean(contract.customer_site_id) ?? clean(contract.site_id)
      return {
        id: String(contract.id),
        label: [clean(contract.contract_number), clean(contract.contract_name)].filter(Boolean).join(' · ') || String(contract.id),
        siteId,
        hasValidPoa: hasValidPoa(siteId),
      }
    }),
    links: ((links.data ?? []) as Row[]).map((link) => ({
      id: String(link.id), contractId: String(link.customer_contract_id), status: String(link.status),
      signerKind: String(link.signer_kind), recipientEmail: String(link.recipient_email), createdAt: String(link.created_at),
      expiresAt: String(link.expires_at), openedAt: clean(link.opened_at), acceptedAt: clean(link.accepted_at),
      powerOfAttorneyId: clean(link.power_of_attorney_id),
      delivery: clean((link.delivery as Row | null)?.outcome),
      validityLabel: validityLabel((link.terms_snapshot as Row | null)?.validity),
      expired: link.status === 'pending' && Date.parse(String(link.expires_at)) <= now.getTime(),
      poaValidity: poaById.has(String(link.power_of_attorney_id)) ? poaValidityStatus(poaById.get(String(link.power_of_attorney_id)), now) : null,
    })),
  }
}
