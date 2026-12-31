'use server'

import { redirect } from 'next/navigation'
import {
  LOGIN_MISSING_FIELDS_MESSAGE,
  LOGIN_TEMPORARILY_UNAVAILABLE_MESSAGE,
  loginErrorMessage,
} from '@/lib/auth/loginError'
import { logLoginUnavailable } from '@/lib/auth/loginFailureLog'
import { getSafeNextPath } from '@/lib/auth/urls'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { decidePostLoginPath, userHasStaffAccess } from '@/lib/auth/postLoginDestination'

function normalizeEmail(value: string) {
  return value.trim().toLowerCase()
}

export async function loginAction(formData: FormData) {
  const email = normalizeEmail(String(formData.get('email') ?? ''))
  const password = String(formData.get('password') ?? '')
  const next = getSafeNextPath(String(formData.get('next') ?? '/dashboard'))

  if (!email || !password) {
    redirect(
      `/login?error=${encodeURIComponent(
        LOGIN_MISSING_FIELDS_MESSAGE
      )}&next=${encodeURIComponent(next)}`
    )
  }

  const authResult = await (async () => {
    try {
      const supabase = await createSupabaseServerClient()
      const result = await supabase.auth.signInWithPassword({ email, password })
      return { supabase, result }
    } catch (error) {
      logLoginUnavailable(error)
      return null
    }
  })()

  if (!authResult) {
    redirect(
      `/login?error=${encodeURIComponent(
        LOGIN_TEMPORARILY_UNAVAILABLE_MESSAGE
      )}&next=${encodeURIComponent(next)}`
    )
  }

  const { supabase, result: { data, error } } = authResult

  if (error) {
    const message = loginErrorMessage(error)
    if (message === LOGIN_TEMPORARILY_UNAVAILABLE_MESSAGE) logLoginUnavailable(error)
    redirect(
      `/login?error=${encodeURIComponent(
        message
      )}&next=${encodeURIComponent(next)}`
    )
  }

  // Customer-only accounts (no staff membership) land in the portal instead
  // of the staff dashboard; explicit deep links are kept as requested.
  const destination =
    next === '/dashboard' && data.user?.id
      ? decidePostLoginPath({ next, hasStaffAccess: await userHasStaffAccess(data.user.id, supabase) })
      : next

  const mustChangePassword = data.user?.user_metadata?.must_change_password === true
  if (mustChangePassword) {
    redirect(`/login/update-password?next=${encodeURIComponent(destination)}`)
  }

  redirect(destination)
}
