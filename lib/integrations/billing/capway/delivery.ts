import { InvoiceProviderConfigError } from '@/lib/billing/providers/registry'
import type { FrozenInvoiceDelivery, InvoiceDeliveryMethod } from '@/lib/billing/invoiceDistribution'
import type { CapwayConnectionConfig } from '@/lib/integrations/billing/capway/types'

/**
 * FK-01, owner decision B1c (2026-12-19): the customer's chosen delivery method selects Capway's
 * channel, using Capway's own channel codes. The only code the repository knows is `Email` (the
 * connection default). Codes for other methods are read from the connection settings
 * (`channel_codes.{email,paper,e_invoice}`) and are never invented: a paper or e-invoice delivery
 * without a configured code stops before anything is sent.
 */
export const CAPWAY_EMAIL_CHANNEL_CODE = 'Email'

export type CapwayInvoiceDelivery = {
  recipient: string | null
  email: string | null
  reference: string | null
  street: string | null
  postalCode: string | null
  city: string | null
  country: string | null
  channelCode: string
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function configuredCode(config: CapwayConnectionConfig, method: InvoiceDeliveryMethod): string | null {
  const codes = config.rawSettings?.channel_codes
  if (!codes || typeof codes !== 'object' || Array.isArray(codes)) return null
  return text((codes as Record<string, unknown>)[method])
}

export function capwayChannelCode(config: CapwayConnectionConfig, method: InvoiceDeliveryMethod | null): string {
  // A historical draft without a frozen choice keeps the connection default as before.
  if (method === null) return text(config.defaultPreferredChannel) ?? CAPWAY_EMAIL_CHANNEL_CODE
  if (method === 'email') return configuredCode(config, 'email') ?? CAPWAY_EMAIL_CHANNEL_CODE
  const code = configuredCode(config, method)
  if (!code) {
    throw new InvoiceProviderConfigError('capway_channel_code_missing',
      method === 'paper'
        ? 'Kunden har valt pappersfaktura men Capways kanalkod för papper saknas i anslutningen.'
        : 'Kunden har valt e-faktura men Capways kanalkod för e-faktura saknas i anslutningen.')
  }
  return code
}

/** Validates the frozen delivery against the chosen method and maps it to Capway's fields. */
export function capwayInvoiceDelivery(config: CapwayConnectionConfig, frozen: FrozenInvoiceDelivery): CapwayInvoiceDelivery {
  if (!frozen.recipient) {
    throw new InvoiceProviderConfigError('invoice_distribution_recipient_missing', 'Fakturan saknar fryst fakturamottagare.')
  }
  if (frozen.deliveryMethod === 'paper' && !frozen.completePostalAddress) {
    throw new InvoiceProviderConfigError('invoice_distribution_paper_address_missing', 'Pappersfaktura har valts men den frysta fakturaadressen är ofullständig.')
  }
  if (frozen.deliveryMethod === 'email' && !frozen.email) {
    throw new InvoiceProviderConfigError('invoice_distribution_email_missing', 'Faktura via e-post har valts men en bekräftad fryst faktura-e-post saknas.')
  }
  if (!frozen.deliveryMethod && !frozen.email && !frozen.completePostalAddress) {
    throw new InvoiceProviderConfigError('invoice_distribution_missing', 'Fakturan saknar bekräftad faktura-e-post eller komplett fryst fakturaadress.')
  }
  const channelCode = capwayChannelCode(config, frozen.deliveryMethod)
  return {
    recipient: frozen.recipient,
    email: frozen.email,
    reference: frozen.reference,
    street: frozen.street,
    postalCode: frozen.postalCode,
    city: frozen.city,
    country: frozen.country,
    channelCode,
  }
}
