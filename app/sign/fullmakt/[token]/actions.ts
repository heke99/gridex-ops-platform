'use server'

import { headers } from 'next/headers'
import { redirect, unstable_rethrow } from 'next/navigation'
import { acceptPoaSigningLink, POA_SIGNING_LINK_TOKEN_PATTERN } from '@/lib/customers/poaSigningLink'

function firstForwardedIp(value: string | null): string | null {
  const first = value?.split(',')[0]?.trim()
  return first || null
}

/** Accepts the fullmakt shown on the page. A double submit returns the same
 * fullmakt; a refused link is reported with its reason, never as accepted. */
export async function acceptFullmaktAction(formData: FormData) {
  const token = String(formData.get('token') ?? '').trim().toLowerCase()
  // Never echo an arbitrary value into the redirect path.
  if (!POA_SIGNING_LINK_TOKEN_PATTERN.test(token)) redirect('/sign/fullmakt/invalid?error=not_found')
  const target = `/sign/fullmakt/${token}`
  if (formData.get('consent') !== 'yes') redirect(`${target}?error=consent_required`)
  const requestHeaders = await headers()
  let outcome: string
  try {
    const { read } = await acceptPoaSigningLink({
      token,
      termsSha256: String(formData.get('terms_sha256') ?? ''),
      ipAddress: firstForwardedIp(requestHeaders.get('x-forwarded-for')) ?? requestHeaders.get('x-real-ip')?.trim() ?? null,
      userAgent: requestHeaders.get('user-agent'),
    })
    outcome = read.ok ? 'accepted=1' : `error=${read.code}`
  } catch (error) {
    unstable_rethrow(error)
    console.error('[poa-signing-link] accept_outcome_unknown')
    outcome = 'error=outcome_unknown'
  }
  redirect(`${target}?${outcome}`)
}
