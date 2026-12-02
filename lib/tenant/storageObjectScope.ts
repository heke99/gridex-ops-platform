const SAFE_OBJECT_NAME = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/**
 * Storage locators read from tenant-writable rows (file_path, storage_bucket)
 * are steering input for the service-role Storage client. Only a locator whose
 * object name sits in the row company's own prefix may be signed or downloaded;
 * a row in company A can otherwise point the signer at company B's object.
 */

/** Exact object name of literal [A-Za-z0-9._-] segments only (no leading slash, empty/dot segments, percent escapes, ?, #, spaces or non-ASCII). */
export function normalizedStorageObjectName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const name = raw
  if (!name || name !== name.trim() || name.length > 1024 || name.startsWith('/') || name.includes('\\') || /[\u0000-\u001f\u007f]/.test(name)) return null
  // Strict allow-list: Storage and fetch() decode percent escapes and resolve dot segments after
  // this check (e.g. %2e%2e), so only literal [A-Za-z0-9._-] segments are accepted.
  if (!SAFE_OBJECT_NAME.test(name)) return null
  if (name.split('/').some(segment => segment === '.' || segment === '..')) return null
  return name
}

/** Object names under the company's canonical prefixes (companies/<id>/ and partner-api/<id>/). */
export function isCompanyPrefixedStorageObject(name: string, companyId: string): boolean {
  if (!UUID.test(companyId)) return false
  const company = companyId.toLowerCase()
  return name.startsWith(`companies/${company}/`) || name.startsWith(`partner-api/${company}/`)
}

/** The first path segment when it is a customer UUID (legacy <customer_id>/... layout). */
export function legacyCustomerRootSegment(name: string): string | null {
  const [first, ...rest] = name.split('/')
  return rest.length > 0 && UUID.test(first) ? first.toLowerCase() : null
}
