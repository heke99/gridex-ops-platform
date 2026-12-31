// Shared only by the public signing URL resolver and the server-side binding.
// No request headers, browser state, form inputs or URL parameters are trusted here.
export function cleanSigningOrigin(input: string | null | undefined): string {
  const fail = () => { throw new Error('public_signing_origin_invalid') }
  if (typeof input !== 'string' || input.length > 270 ||
      !/^https:\/\/[a-z0-9.-]+(?::[0-9]{1,5})?\/?$/i.test(input)) return fail()
  try {
    const url = new URL(input)
    const host = url.hostname
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' ||
        url.search || url.hash || !host.includes('.') || host.length > 253 ||
        host.split('.').some(s => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(s)) ||
        !/[a-z]/i.test(host.split('.').at(-1)!) || host.endsWith('.localhost') || url.port === '0') return fail()
    return url.origin
  } catch {
    return fail()
  }
}

export function configuredSigningOrigin(): string {
  const explicit = process.env.PUBLIC_SIGNING_BASE_URL
  if (explicit) return cleanSigningOrigin(explicit)
  // Same priority as getBaseAppUrl. Validate the original bytes before any
  // normalization, including for the app fallback. No implicit localhost.
  return cleanSigningOrigin(process.env.NEXT_PUBLIC_APP_URL ?? process.env.NEXT_PUBLIC_SITE_URL ??
    process.env.NEXT_PUBLIC_BASE_URL ?? process.env.SITE_URL ??
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null))
}
