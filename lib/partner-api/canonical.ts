import type { NextRequest, NextResponse } from 'next/server'
import { handlePartnerApi } from './core'

type CanonicalMethod = 'GET' | 'POST' | 'DELETE'

/**
 * Singular compatibility paths that the public `simple` handler does not serve.
 * Each one is translated to its plural `core` path. All other singular paths are
 * answered by `business` or `simple` before this handler is reached, so they are
 * not repeated here. These paths are undocumented and deprecated.
 */
export async function handleCanonicalPartnerApi(
  request: NextRequest,
  method: CanonicalMethod,
  path: string[] | undefined,
): Promise<NextResponse | null> {
  const segments = (path ?? []).filter(Boolean)

  if (method === 'GET' && segments.length === 2 && segments[0] === 'contract') {
    return handlePartnerApi(request, 'GET', ['contracts', segments[1]])
  }

  if (segments[0] === 'webhook' && segments[1] === 'subscription') {
    if (method === 'GET' && segments.length === 2) return handlePartnerApi(request, 'GET', ['webhooks', 'subscriptions'])
    if (method === 'DELETE' && segments.length === 3) return handlePartnerApi(request, 'DELETE', ['webhooks', 'subscriptions', segments[2]])
  }

  return null
}
