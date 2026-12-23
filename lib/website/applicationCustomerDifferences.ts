/**
 * What an applicant wrote compared with what is stored on the linked customer.
 * An application never overwrites an existing customer (migration
 * 20261231830000), so staff compare the two here and change the customer card
 * themselves after checking with the customer. The same comparison rules as
 * public.gridex_application_customer_differences_v1.
 */
type JsonRecord = Record<string, unknown>

export type ApplicationCustomerDifference = { label: string; submitted: string; stored: string | null }

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().replace(/\s+/g, ' ') : null
}

function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : {}
}

const key = (value: string | null) => value?.toLocaleLowerCase('sv-SE') ?? null
const phoneKey = (value: string | null) => value?.replace(/[^0-9+]/g, '').replace(/^(\+|00)46/, '0') || null
const addressKey = (parts: Array<string | null>) => parts.map((part, index) => (index === 1 ? part?.replace(/\s/g, '') : key(part)) ?? null)

function joinName(first: unknown, last: unknown): string | null {
  return text([text(first), text(last)].filter(Boolean).join(' '))
}

export function applicationCustomerDifferences(payload: unknown, customer: JsonRecord | null | undefined): ApplicationCustomerDifference[] {
  if (!customer) return []
  const application = record(payload)
  // Website applications nest the customer; the public contract form is flat.
  const submitted = Object.keys(record(application.customer)).length ? record(application.customer) : application
  const pick = (...names: string[]) => names.map((name) => text(submitted[name])).find(Boolean) ?? null
  const differences: ApplicationCustomerDifference[] = []

  const business = ['business', 'association', 'company'].includes(pick('customer_type', 'customerType') ?? text(customer.customer_type) ?? '')
  const name = business
    ? pick('company_name', 'companyName', 'full_name')
    : joinName(submitted.first_name ?? submitted.firstName, submitted.last_name ?? submitted.lastName) ?? pick('full_name')
  const storedNames = [text(customer.full_name), joinName(customer.first_name, customer.last_name), text(customer.company_name)].filter((value): value is string => Boolean(value))
  if (name && !storedNames.some((stored) => key(stored) === key(name))) {
    differences.push({ label: 'Namn', submitted: name, stored: (business ? text(customer.company_name) : null) ?? storedNames[0] ?? null })
  }

  const email = pick('email')
  const storedEmail = text(customer.email)
  if (email && key(email) !== key(storedEmail)) differences.push({ label: 'E-post', submitted: email, stored: storedEmail })

  const phone = pick('phone')
  const storedPhone = text(customer.phone)
  if (phone && phoneKey(phone) !== phoneKey(storedPhone)) differences.push({ label: 'Telefon', submitted: phone, stored: storedPhone })

  const invoiceEmail = pick('invoice_email', 'invoiceEmail')
  const storedInvoiceEmail = text(customer.invoice_email) ?? storedEmail
  if (invoiceEmail && key(invoiceEmail) !== key(email) && key(invoiceEmail) !== key(storedInvoiceEmail)) {
    differences.push({ label: 'Faktura-e-post', submitted: invoiceEmail, stored: storedInvoiceEmail })
  }

  const address = [pick('billing_street'), pick('billing_postal_code'), pick('billing_city')]
  const storedAddress = [text(customer.billing_street), text(customer.billing_postal_code), text(customer.billing_city)]
  const submittedKeys = addressKey(address)
  const storedKeys = addressKey(storedAddress)
  if (submittedKeys.some((part, index) => part && part !== storedKeys[index])) {
    const format = (parts: Array<string | null>) => [parts[0], [parts[1], parts[2]].filter(Boolean).join(' ')].filter(Boolean).join(', ')
    differences.push({ label: 'Fakturaadress', submitted: format(address), stored: format(storedAddress) || null })
  }
  return differences
}
