/**
 * The one definition of consumer (1 kap. ellagen 1997:857 and elmarknadslagen 2026:1281): a natural person who gets the
 * electricity mainly for purposes outside business. An association is a legal person, so never a consumer. An unknown
 * customer type keeps the consumer's protection. Database twin: gridex_customer_type_is_consumer_v1 (20261224996000).
 */
export function isConsumerCustomerType(customerType: unknown): boolean {
  return customerType !== 'business' && customerType !== 'association'
}
