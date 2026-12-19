import { InvoiceProviderConfigError } from '@/lib/billing/providers/registry'
import type { CapwayConnectionConfig } from '@/lib/integrations/billing/capway/types'

/**
 * FK-11, owner decision B1b (2026-12-19): Capway prints the seller's legal name, organisation
 * number, VAT number and F-tax statement from what we send. They come from the issuing legal
 * entity (the owner for a workspace, see resolveCapwayIssuer) and are checked before anything is
 * sent. The company UUID is never used as creditor reference.
 *
 * The repository has no column for F-tax approval. The statement is sent only when the Capway
 * connection settings say `seller_f_tax_approved: true`; it is never assumed.
 */
export const CAPWAY_F_TAX_STATEMENT = 'Godkänd för F-skatt'

export type CapwaySeller = {
  legalName: string
  orgNumber: string
  creditorReference: string
  vatNumber: string
  street: string
  postalCode: string
  city: string
  country: string
  fTaxStatement: string | null
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function stop(code: string, message: string): never {
  throw new InvoiceProviderConfigError(code, message)
}

export function capwaySeller(issuer: Record<string, unknown> | null, config: CapwayConnectionConfig): CapwaySeller {
  if (!issuer) stop('capway_seller_missing', 'Fakturautställaren saknas.')
  const legalName = text(issuer.legal_name) ?? stop('capway_seller_legal_name_missing',
    'Fakturautställarens juridiska namn saknas. Fyll i det under bolagsinställningarna innan fakturor skickas.')
  const orgNumber = (text(issuer.normalized_org_number) ?? text(issuer.org_number) ?? '').replace(/[- ]/g, '')
  if (!/^[0-9]{10}$/.test(orgNumber)) {
    stop('capway_seller_org_number_missing', 'Fakturautställarens organisationsnummer saknas eller är ogiltigt.')
  }
  const configuredReference = text(config.rawSettings?.creditor_reference)
  const vatNumber = (text(issuer.vat_number) ?? '').replace(/\s+/g, '').toUpperCase()
  if (!/^SE[0-9]{12}$/.test(vatNumber)) {
    stop('capway_seller_vat_number_missing', 'Fakturautställarens momsregistreringsnummer saknas eller är ogiltigt.')
  }
  // The billing address set is used as a whole when it is filled in, otherwise the main address.
  const billing = text(issuer.billing_address_line_1)
  const street = billing ?? text(issuer.address_line_1)
  const postalCode = billing ? text(issuer.billing_postal_code) : text(issuer.postal_code)
  const city = billing ? text(issuer.billing_city) : text(issuer.city)
  const country = (billing ? text(issuer.billing_country_code) : text(issuer.country_code)) ?? 'SE'
  if (!street || !postalCode || !city) {
    stop('capway_seller_address_missing', 'Fakturautställarens adress är ofullständig.')
  }
  return {
    legalName,
    orgNumber,
    creditorReference: configuredReference ?? orgNumber,
    vatNumber,
    street,
    postalCode,
    city,
    country,
    fTaxStatement: config.rawSettings?.seller_f_tax_approved === true ? CAPWAY_F_TAX_STATEMENT : null,
  }
}
