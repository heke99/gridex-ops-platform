// The legal party is the one responsible in this case, not necessarily
// the technical sender. Bind evidence before interpreting its timestamp.
export type ReviewScope = {
  companyId: string
  environment: 'test' | 'production'
  caseId: string
  legalPartyId: string
  objectId: string
}

const keys = ['companyId', 'environment', 'caseId', 'legalPartyId', 'objectId'] as const
export function present(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value
}
export function validScope(scope: ReviewScope): boolean {
  return (scope?.environment === 'test' || scope?.environment === 'production') && keys.every(k => present(scope[k]))
}
