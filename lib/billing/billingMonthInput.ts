export const billingMonthAliasConflictMessage = 'billing_month och billingMonth måste ange samma fakturamånad.'

export function hasConflictingBillingMonthAliases(body: Record<string, unknown>): boolean {
  const { billing_month: snakeCase, billingMonth: camelCase } = body
  return typeof snakeCase === 'string' && typeof camelCase === 'string' && snakeCase.trim() !== camelCase.trim()
}
