import { supabaseService } from '@/lib/supabase/service'
import type {
  CapwayAuthMode,
  CapwayConnectionConfig,
  CapwayEnvironment,
  CapwayTokenResponse,
} from '@/lib/integrations/billing/capway/types'

// Default OAuth2 env names:
// CAPWAY_APTIC_TEST_TOKEN_URL, CAPWAY_APTIC_TEST_BASE_URL,
// CAPWAY_APTIC_TEST_CLIENT_ID, CAPWAY_APTIC_TEST_CLIENT_SECRET.
// Production equivalents use CAPWAY_APTIC_PROD_*.
// API-key connections use CAPWAY_APTIC_<ENV>_API_KEY and must explicitly
// configure settings.api_key_header; we do not guess provider header names.

type CachedToken = {
  accessToken: string
  expiresAt: number
}

type OAuthCacheEntry = {
  requestFingerprint: string
  token?: CachedToken
}

const tokenCache = new Map<string, OAuthCacheEntry>()

function stringValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function envSecret(name: string | null | undefined): string | null {
  if (!name) return null
  return process.env[name] ?? null
}

function defaultEnvPrefix(environment: CapwayEnvironment): string {
  return environment === 'production' ? 'CAPWAY_APTIC_PROD' : 'CAPWAY_APTIC_TEST'
}

function missingRelation(error: unknown): boolean {
  const maybe = error as { code?: string; message?: string } | null
  return Boolean(
    maybe &&
      (maybe.code === '42P01' ||
        maybe.code === 'PGRST205' ||
        /does not exist|schema cache/i.test(maybe.message ?? '')),
  )
}

function normalizeAuthMode(value: unknown): CapwayAuthMode {
  return stringValue(value)?.toLowerCase() === 'apikey' ? 'apikey' : 'oauth2'
}

export class CapwayConnectionChangedError extends Error {
  constructor() {
    super('Capway/Aptic-kopplingen ändrades innan anslutningstestet kunde starta.')
    this.name = 'CapwayConnectionChangedError'
  }
}

export async function resolveCapwayConnectionConfig(input: {
  companyId: string
  environment?: CapwayEnvironment
  allowIncompleteStatus?: boolean
  expectedConnection?: { id: string; status: string; updatedAt: string }
}): Promise<CapwayConnectionConfig> {
  const environment = input.environment ?? 'test'
  let settings: Record<string, unknown> = {}
  let secretReference: Record<string, unknown> = {}
  let connectionStatus: string | null = null

  const { data, error } = await supabaseService
    .from('billing_provider_connections')
    .select('*')
    .eq('company_id', input.companyId)
    .eq('provider', 'capway_aptic')
    .eq('environment', environment)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error && !missingRelation(error)) throw error
  const expected = input.expectedConnection
  if (expected && (
    !data || data.id !== expected.id || data.status !== expected.status || data.updated_at !== expected.updatedAt
  )) {
    throw new CapwayConnectionChangedError()
  }
  if (data) {
    const row = data as Record<string, unknown>
    connectionStatus = stringValue(row.status)
    settings = isObject(row.settings) ? row.settings : {}
    secretReference = isObject(row.secret_reference) ? row.secret_reference : {}
  }

  if (
    data &&
    !input.allowIncompleteStatus &&
    connectionStatus &&
    !['ready', 'active'].includes(connectionStatus)
  ) {
    throw new Error(`Capway/Aptic-kopplingen är ${connectionStatus} och får inte användas för export.`)
  }

  const prefix = defaultEnvPrefix(environment)
  const authMode = normalizeAuthMode(settings.auth_mode)
  const baseUrl =
    stringValue(settings.base_url) ??
    envSecret(stringValue(secretReference.base_url_env)) ??
    process.env[`${prefix}_BASE_URL`]

  const tokenUrl =
    stringValue(settings.token_url) ??
    envSecret(stringValue(secretReference.token_url_env)) ??
    process.env[`${prefix}_TOKEN_URL`] ??
    null
  const clientId =
    envSecret(stringValue(secretReference.client_id_env)) ??
    process.env[`${prefix}_CLIENT_ID`] ??
    null
  const clientSecret =
    envSecret(stringValue(secretReference.client_secret_env)) ??
    process.env[`${prefix}_CLIENT_SECRET`] ??
    null
  const apiKey =
    envSecret(stringValue(secretReference.api_key_env)) ??
    process.env[`${prefix}_API_KEY`] ??
    null
  const apiKeyHeader = stringValue(settings.api_key_header)

  const missing = [!baseUrl ? 'base_url' : null]
  if (authMode === 'oauth2') {
    missing.push(
      !tokenUrl ? 'token_url' : null,
      !clientId ? 'client_id' : null,
      !clientSecret ? 'client_secret' : null,
    )
  } else {
    missing.push(!apiKey ? 'api_key' : null, !apiKeyHeader ? 'api_key_header' : null)
  }
  const missingFields = missing.filter((value): value is string => Boolean(value))

  if (missingFields.length > 0) {
    throw new Error(
      `Capway/Aptic är inte färdigkonfigurerad (${missingFields.join(', ')} saknas).`,
    )
  }

  return {
    companyId: input.companyId,
    environment,
    provider: 'capway_aptic',
    baseUrl: baseUrl!.replace(/\/+$/, ''),
    authMode,
    tokenUrl,
    clientId,
    clientSecret,
    apiKey,
    apiKeyHeader,
    defaultService: stringValue(settings.default_service),
    defaultPaymentCode: settings.default_payment_code === null ? null : stringValue(settings.default_payment_code) ?? undefined,
    defaultPrintCode: settings.default_print_code === null ? null : stringValue(settings.default_print_code) ?? undefined,
    defaultFormCode: settings.default_form_code === null ? null : stringValue(settings.default_form_code) ?? undefined,
    defaultPaymentProductCode:
      stringValue(settings.default_payment_product_code),
    defaultPreferredChannel:
      stringValue(settings.default_preferred_channel),
    defaultFinancingMode:
      (stringValue(settings.default_financing_mode) as CapwayConnectionConfig['defaultFinancingMode']) ??
      'invoice_service',
    rawSettings: settings,
  }
}

export async function getCapwayAccessToken(
  config: CapwayConnectionConfig,
): Promise<string> {
  if (config.authMode !== 'oauth2') {
    throw new Error('Capway OAuth-token begärdes för en API-key-konfiguration.')
  }
  if (!config.tokenUrl || !config.clientId || !config.clientSecret) {
    throw new Error(
      'Capway/Aptic är inte färdigkonfigurerad (OAuth token_url/client_id/client_secret saknas).',
    )
  }

  const body = new URLSearchParams()
  body.set('grant_type', String(config.rawSettings?.grant_type ?? 'client_credentials'))
  body.set('client_id', config.clientId)
  body.set('client_secret', config.clientSecret)
  const scope = stringValue(config.rawSettings?.scope)
  if (scope) body.set('scope', scope)
  const audience = stringValue(config.rawSettings?.audience)
  if (audience) body.set('audience', audience)

  const cacheKey = `${config.companyId}:${config.environment}`
  // Exact in-process request identity (no password hashing): a changed endpoint, client or secret starts a new
  // cache entry. It lives only in this process's memory, like the loaded configuration itself.
  const requestFingerprint = JSON.stringify([config.baseUrl, config.tokenUrl, body.toString()])
  const current = tokenCache.get(cacheKey)
  const entry: OAuthCacheEntry = current?.requestFingerprint === requestFingerprint
    ? current
    : { requestFingerprint }
  if (entry !== current) tokenCache.set(cacheKey, entry)
  const cached = entry.token
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.accessToken

  const controller = new AbortController()
  const timeout = setTimeout(
    () => controller.abort(new Error('Capway token timeout')),
    15_000,
  )
  try {
    const response = await fetch(config.tokenUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body,
      cache: 'no-store',
      signal: controller.signal,
    })

    const payload = (await response.json().catch(() => ({}))) as Partial<CapwayTokenResponse> & {
      error?: string
      error_description?: string
    }
    // A body abort must not become an invalid-token response or populate the cache.
    controller.signal.throwIfAborted()
    if (!response.ok || !payload.access_token) {
      throw new Error(
        `Capway token kunde inte hämtas (${response.status}): ${payload.error_description ?? payload.error ?? 'okänt fel'}`,
      )
    }

    const expiresIn = typeof payload.expires_in === 'number' ? payload.expires_in : 3300
    // A late response cannot refill an entry replaced by rotation or explicit clearing.
    if (tokenCache.get(cacheKey) === entry) {
      entry.token = {
        accessToken: payload.access_token,
        expiresAt: Date.now() + expiresIn * 1000,
      }
    }
    return payload.access_token
  } finally {
    clearTimeout(timeout)
  }
}

export function clearCapwayTokenCache(companyId?: string) {
  if (!companyId) return tokenCache.clear()
  for (const key of tokenCache.keys()) {
    if (key.startsWith(`${companyId}:`)) tokenCache.delete(key)
  }
}
