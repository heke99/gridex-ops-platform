import { lookup } from 'node:dns/promises'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'

const MAX_WEBHOOK_RESPONSE_BYTES = 64 * 1024

type PublicAddress = { address: string; family: 4 | 6 }

/**
 * `target_not_public`: the guard rejected the target itself (scheme, host name,
 * literal or resolved non-public address). Retrying cannot succeed without a
 * configuration change, so dispatch dead-letters at once.
 * `target_dns_unresolved`: the DNS lookup itself failed or returned nothing;
 * this can be transient and stays retryable.
 */
export type PublicWebhookTargetErrorCode = 'target_not_public' | 'target_dns_unresolved'

export class PublicWebhookTargetError extends Error {
  readonly code: PublicWebhookTargetErrorCode
  readonly permanent: boolean
  constructor(
    message = 'Webhook target must be a publicly routable HTTPS endpoint.',
    code: PublicWebhookTargetErrorCode = 'target_not_public',
  ) {
    super(message)
    this.name = 'PublicWebhookTargetError'
    this.code = code
    this.permanent = code === 'target_not_public'
  }
}

/** Structural check so callers work across module boundaries and test doubles. */
export function isPermanentWebhookTargetRejection(error: unknown): error is PublicWebhookTargetError {
  return error instanceof Error
    && error.name === 'PublicWebhookTargetError'
    && (error as Partial<PublicWebhookTargetError>).code === 'target_not_public'
}

function normalizeHost(hostname: string): string {
  return hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '')
}

function ipv4Bytes(address: string): number[] | null {
  if (isIP(address) !== 4) return null
  const bytes = address.split('.').map(Number)
  return bytes.length === 4 && bytes.every((value) => Number.isInteger(value) && value >= 0 && value <= 255)
    ? bytes
    : null
}

export function isDisallowedWebhookAddress(address: string): boolean {
  const normalized = normalizeHost(address.trim().split('%')[0])
  const mappedIpv4 = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)?.[1]
  if (mappedIpv4) return isDisallowedWebhookAddress(mappedIpv4)

  const v4 = ipv4Bytes(normalized)
  if (v4) {
    const [a, b, c] = v4
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 0 && c === 0) ||
      (a === 192 && b === 0 && c === 2) ||
      (a === 192 && b === 88 && c === 99) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113) ||
      a >= 224
    )
  }

  if (isIP(normalized) === 6) {
    // Fail closed to the current global-unicast allocation (2000::/3). This
    // excludes loopback, link-local, ULA, multicast, NAT64 and other local-use
    // prefixes before any connection is attempted.
    const [firstPart, secondPart = '0'] = normalized.split(':')
    const firstHextet = Number.parseInt(firstPart, 16)
    const secondHextet = Number.parseInt(secondPart || '0', 16)
    if (!Number.isFinite(firstHextet) || firstHextet < 0x2000 || firstHextet > 0x3fff) {
      return true
    }
    return (
      (firstHextet === 0x2001 && Number.isFinite(secondHextet) && secondHextet <= 0x01ff) || // IETF special-purpose block
      /^2001:db8(?::|$)/.test(normalized) || // documentation
      /^2002(?::|$)/.test(normalized) || // 6to4 embeds an IPv4 target
      /^3fff:/.test(normalized) // documentation allocation 3fff::/20
    )
  }

  return true
}

export function parsePublicWebhookUrl(raw: string): URL {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new PublicWebhookTargetError()
  }

  const hostname = normalizeHost(url.hostname)
  if (
    url.protocol !== 'https:' ||
    !hostname ||
    url.username ||
    url.password ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new PublicWebhookTargetError()
  }

  if (isIP(hostname) && isDisallowedWebhookAddress(hostname)) {
    throw new PublicWebhookTargetError()
  }

  return url
}

async function resolvePublicAddresses(url: URL): Promise<PublicAddress[]> {
  const hostname = normalizeHost(url.hostname)
  const family = isIP(hostname)
  if (family) {
    if (isDisallowedWebhookAddress(hostname)) throw new PublicWebhookTargetError()
    return [{ address: hostname, family: family as 4 | 6 }]
  }

  let addresses: PublicAddress[]
  try {
    addresses = await lookup(hostname, { all: true, verbatim: true }) as PublicAddress[]
  } catch {
    throw new PublicWebhookTargetError('Webhook target hostname could not be resolved.', 'target_dns_unresolved')
  }

  if (!addresses.length) {
    throw new PublicWebhookTargetError('Webhook target hostname could not be resolved.', 'target_dns_unresolved')
  }
  if (addresses.some((item) => isDisallowedWebhookAddress(item.address))) {
    throw new PublicWebhookTargetError()
  }
  return addresses
}

export async function assertPublicWebhookTarget(raw: string): Promise<URL> {
  const url = parsePublicWebhookUrl(raw)
  await resolvePublicAddresses(url)
  return url
}

/**
 * DNS lookup pinned to the already validated public address. Node 22 calls
 * lookup with `{ all: true }` (autoSelectFamily) and then expects an array;
 * answering with a single address made every hostname webhook fail with
 * ERR_INVALID_IP_ADDRESS.
 */
export function pinnedLookup(pinned: { address: string; family: number }) {
  return (
    _hostname: string,
    options: { all?: boolean } | number | undefined,
    callback: (error: NodeJS.ErrnoException | null, address: string | Array<{ address: string; family: number }>, family?: number) => void,
  ) => {
    if (typeof options === 'object' && options?.all) {
      callback(null, [{ address: pinned.address, family: pinned.family }])
      return
    }
    callback(null, pinned.address, pinned.family)
  }
}

type WebhookResponseBodyError = 'webhook_response_body_incomplete' | 'webhook_response_too_large'

export async function postPublicWebhook(input: {
  url: string
  headers: Headers
  body: string
  signal: AbortSignal
}): Promise<{ status: number; ok: boolean; body: string; bodyReadError?: WebhookResponseBodyError }> {
  const url = parsePublicWebhookUrl(input.url)
  const addresses = await resolvePublicAddresses(url)
  const pinned = addresses[0]

  return await new Promise((resolve, reject) => {
    let status: number | null = null
    let settled = false

    function finish(body: string, bodyReadError?: WebhookResponseBodyError) {
      if (settled) return
      settled = true
      const responseStatus = status ?? 0
      resolve({
        status: responseStatus,
        ok: responseStatus >= 200 && responseStatus < 300,
        body,
        ...(bodyReadError ? { bodyReadError } : {}),
      })
    }

    function fail(error: unknown, bodyReadError: WebhookResponseBodyError = 'webhook_response_body_incomplete') {
      if (settled) return
      if (status !== null) {
        finish('', bodyReadError)
        return
      }
      settled = true
      reject(error)
    }

    const req = httpsRequest(
      url,
      {
        method: 'POST',
        headers: Object.fromEntries(input.headers.entries()),
        signal: input.signal,
        lookup: pinnedLookup(pinned),
      },
      (response) => {
        status = response.statusCode ?? null
        const chunks: Buffer[] = []
        let size = 0
        const incomplete = () => fail(new Error('webhook_response_body_incomplete'))

        response.on('data', (chunk: Buffer | string) => {
          if (settled) return
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
          size += buffer.length
          if (size > MAX_WEBHOOK_RESPONSE_BYTES) {
            const error = new Error('webhook_response_too_large')
            fail(error, 'webhook_response_too_large')
            response.destroy(error)
            return
          }
          chunks.push(buffer)
        })
        response.on('end', () => {
          if (!response.complete) incomplete()
          else if (!settled) finish(Buffer.concat(chunks).toString('utf8'))
        })
        response.on('aborted', incomplete)
        response.on('close', () => { if (!settled) incomplete() })
        response.on('error', fail)
      },
    )
    req.on('error', fail)
    req.end(input.body)
  })
}
